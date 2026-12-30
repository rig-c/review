import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {PNG} from 'pngjs';
import {differencePixels} from '../../src/parts-comparison.ts';
import {type Feedback} from '../../src/session.ts';
import {type StageComment} from '../../src/stage-comment.ts';
import {type InputCdpSession} from '../parts-explorer-browser.ts';
import {clickPartsViewControl as click} from './parts-view-shots.ts';
import {width, height, createEvidence, type Language, sha256, catalogs, openFixture, type Fixture} from './job-checkpoint-pair-fixture.ts';

const viewport = '#stage-layout .viewport';
const visible = `node => {
    const box = node.getBoundingClientRect(), pane = node.closest('.viewport')?.getBoundingClientRect();
    return node.checkVisibility({checkVisibilityCSS: true, checkOpacity: true}) && box.width > 0 && box.height > 0 &&
        (!pane || box.right > pane.left && box.left < pane.right && box.bottom > pane.top && box.top < pane.bottom);
}`;
const differenceCanvas = `canvas => /difference/i.test(canvas.id + ' ' + canvas.className) ||
    canvas.width === ${width} && canvas.height === ${height}`;
export type ViewObservation = {
    language: string;
    controls: {id: string; disabled: boolean; text: string}[];
    menu: {id: string; disabled: boolean; text: string; reason: string; pressed: boolean}[];
    panes: {id: string; shown: boolean; images: number; canvases: number}[];
    tiles: {id: string; pane: string; width: number; height: number}[];
    differenceCanvases: number;
    differenceEnabled: boolean;
    evidenceCount: number;
};

export async function observe(page: InputCdpSession, evidence: ReturnType<typeof createEvidence>, language: Language): Promise<ViewObservation> {
    const tiles = (['before', 'after', 'spare'] as const).map(kind => {
        const png = PNG.sync.read(evidence.bytes[kind]);
        return {id: 'tile-' + kind, width: png.width, height: png.height, pixels: sha256(png.data)};
    });
    return page.evaluate<ViewObservation>(`(async () => {
        const shown = ${visible};
        const q = selector => [...document.querySelectorAll(selector)];
        const evidence = ${JSON.stringify(tiles)};
        const menu = q('#view-menu [data-view]').map(option => ({
            id: option.dataset.view, disabled: option.disabled, text: option.textContent.trim(),
            reason: option.getAttribute('aria-description') || option.title, pressed: option.getAttribute('aria-pressed') === 'true',
        }));
        const tiles = [];
        for (const img of q('${viewport} img').filter(img => shown(img) && img.complete && img.naturalWidth)) {
            const width = img.naturalWidth, height = img.naturalHeight;
            if (!evidence.some(tile => tile.width === width && tile.height === height)) continue;
            const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
            const context = canvas.getContext('2d'); context.drawImage(img, 0, 0);
            const {data} = context.getImageData(0, 0, width, height);
            const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
            const hash = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
            const tile = evidence.find(tile => tile.pixels === hash);
            if (tile) tiles.push({id: tile.id, pane: img.closest('.viewport').id, width: img.naturalWidth, height: img.naturalHeight});
        }
        const isDifference = ${differenceCanvas};
        return {language: document.documentElement.lang,
            controls: q('#zoom-in, #zoom-out, #fit, #native-one, #view-menu').map(node =>
                ({id: node.id, disabled: node.disabled ?? node.getAttribute('aria-disabled') === 'true', text: node.id === 'view-menu'
                    ? node.querySelector('summary').getAttribute('aria-label') : node.textContent.trim()})),
            menu,
            panes: q('#stage-layout .stage-pane').map(node => ({id: node.id, shown: !node.hidden,
                images: q('#' + node.id + ' .viewport img').filter(shown).length,
                canvases: q('#' + node.id + ' .viewport canvas').filter(shown).length})),
            tiles,
            differenceCanvases: q('${viewport} canvas').filter(node => shown(node) && isDifference(node)).length,
            differenceEnabled: menu.some(option => option.text === ${JSON.stringify(catalogs[language].Difference)} && !option.disabled),
            evidenceCount: q('[data-job-checkpoint-evidence]').length,
        };
    })()`);
}

export async function waitFor<T>(label: string, check: () => Promise<T | false | undefined>, timeoutMs = 25_000): Promise<T> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        const value = await check();
        if (value) return value;
        await Bun.sleep(50);
    }
    throw new Error('CHECKPOINT_PAIR_WAIT ' + label);
}

export async function settle(page: InputCdpSession) {
    await page.evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
}

export async function showFixture(page: InputCdpSession, fixture: Awaited<ReturnType<typeof openFixture>>, language: Language, _hasAsk = false) {
    const owner = new URL(fixture.host.ownerUrl);
    owner.searchParams.set('lang', language);
    await page.goto(owner.href, language);
    // #1229: neither records nor packages mount a checkpoint Pass/Fail form; wait for the shared workspace ready state.
    await waitFor('ready without checkpoint form', () => page.evaluate<boolean>(`document.body.dataset.ready === 'true'`));
    await settle(page);
}

export let command: ((method: string, params?: Record<string, unknown>) => Promise<unknown>) | undefined;
export function bindCommand(send: NonNullable<typeof command>) { command = send; }

export async function showSeededDraft(page: InputCdpSession, fixture: Fixture, key: string, draft: unknown, hasAsk = true) {
    assert.ok(command);
    const origin = new URL(fixture.host.ownerUrl).origin;
    const source = `if(location.origin===${JSON.stringify(origin)})localStorage.setItem(${JSON.stringify(key)},${JSON.stringify(JSON.stringify(draft))});`;
    const {identifier} = await command('Page.addScriptToEvaluateOnNewDocument', {source}) as {identifier: string};
    try {
        await page.goto('about:blank');
        await showFixture(page, fixture, 'en', hasAsk);
    } finally {
        await command('Page.removeScriptToEvaluateOnNewDocument', {identifier});
    }
}

export type PairView = 'before' | 'after' | 'compare' | 'difference';
export const composer = '.stage-comment-composer';
export const summary = '#stage-comment-list .stage-comment-summary';
const errors = '#message.error, #review-message.error';
const viewOrder = ['compare', 'before', 'after', 'difference'];
const controls = ['zoom-in', 'zoom-out', 'fit', 'native-one', 'view-menu'];
export const alignment = 'PARTS_DIFFERENCE_ALIGNMENT: integer native placement and exact PNG dimensions required';

export async function capture(page: InputCdpSession, directory: string, name: string, size = [1440, 900]) {
    await settle(page);
    const bytes = await page.screenshot();
    const {width, height} = PNG.sync.read(bytes);
    assert.deepEqual([width, height], size, name);
    await writeFile(join(directory, name + '.png'), bytes);
}

export async function chooseView(page: InputCdpSession, mode: string) {
    if (!(await page.evaluate<boolean>("document.querySelector('#view-menu').open"))) {
        await click(page, '#view-menu summary');
    }
    await click(page, '#view-menu [data-view="' + mode + '"]');
}

export async function pairView(page: InputCdpSession, fixture: Pick<Fixture, 'evidence'>, language: Language, mode: PairView,
    enabled = true, timeoutMs = 25_000, selectedPair?: string) {
    const {before, after, bytes} = fixture.evidence;
    const tile = (side: 'before' | 'after', pane: string) => {
        const png = PNG.sync.read(bytes[side]);
        return {id: (side === 'before' ? before : after).id, pane, width: png.width, height: png.height};
    };
    const expected = mode === 'compare' ? [tile('before', 'reference-viewport'), tile('after', 'rig-viewport')] :
        mode === 'difference' ? [] : [tile(mode, 'reference-viewport')];
    const view = await waitFor(language + ' ' + mode + ' painted', async () => {
        const view = await observe(page, fixture.evidence, language);
        const selected = view.menu.filter(option => option.pressed).map(option => option.id);
        return selected.join() === [mode, selectedPair].filter(Boolean).join() && view.tiles.length === expected.length &&
            view.differenceCanvases === Number(mode === 'difference') && view;
    }, timeoutMs);
    assert.deepEqual(view.tiles, expected, mode + ' draws the declared native tiles in order');
    assert.equal(view.panes.reduce((count, pane) => count + pane.images, 0), expected.length,
        mode + ' has only the intended native images');
    assert.deepEqual(view.controls.map(control => control.id), controls, 'shared controls appear once and in order');
    assert.ok(view.controls.every(control => !control.disabled), 'shared controls remain available');
    const layoutMenu = selectedPair ? view.menu.slice(0, viewOrder.length) : view.menu;
    assert.deepEqual(layoutMenu.map(option => option.id), viewOrder);
    assert.deepEqual(layoutMenu.map(option => option.text), [catalogs[language]['Side by side'],
        language === 'en' ? 'Before' : '이전', language === 'en' ? 'After' : '이후', catalogs[language].Difference]);
    assert.equal(view.differenceEnabled, enabled);
    assert.equal(view.evidenceCount, 0, 'retired evidence grid stays absent');
    if (mode === 'compare') {
        assert.ok(await page.evaluate<boolean>(`document.querySelector('#reference-viewport').getBoundingClientRect().right <=
            document.querySelector('#rig-viewport').getBoundingClientRect().left + 1`), 'Before sits to the left of After');
    } else {
        assert.deepEqual(view.panes.filter(pane => pane.shown).map(pane => pane.id), ['reference-pane'], mode + ' is a single pane');
    }
    return view;
}

export async function differenceBytes(page: InputCdpSession, evidence: Fixture['evidence']) {
    const before = PNG.sync.read(evidence.bytes.before), after = PNG.sync.read(evidence.bytes.after);
    const expected = differencePixels(after, {x: 0, y: 0, w: after.width, h: after.height}, before, [], 0, false, 'previous-draft');
    const actual = await page.evaluate<{width: number; height: number; rgba: string}>(`(() => {
        const canvas = document.querySelector('#checkpoint-difference-canvas');
        const {width, height} = canvas;
        const rgba = canvas.getContext('2d').getImageData(0, 0, width, height).data;
        return {width, height, rgba: btoa(String.fromCharCode(...rgba))};
    })()`);
    const rgba = Buffer.from(actual.rgba, 'base64');
    const digest = sha256(rgba), expectedDigest = sha256(Buffer.from(expected.data));
    assert.deepEqual([actual.width, actual.height], [expected.width, expected.height], 'Difference canvas native grid');
    assert.ok(rgba.equals(Buffer.from(expected.data)), 'Difference byte mismatch: actual ' + digest + ', expected ' + expectedDigest);
    return {width: actual.width, height: actual.height, bytes: rgba.length, sha256: digest};
}

export async function pointAt(page: InputCdpSession, selector: string, fraction: number) {
    const {x, y} = await page.evaluate<{x: number; y: number}>(`(() => {
        const image = document.querySelector(${JSON.stringify(selector)}), pane = image.closest('.viewport');
        const rect = image.getBoundingClientRect();
        const x = rect.left + rect.width * ${fraction}, y = rect.top + rect.height * 0.47;
        if (!pane.contains(document.elementFromPoint(x, y))) throw new Error('Pin coordinate outside target pane');
        return {x, y};
    })()`);
    await page.mouse('mouseMoved', x, y);
    await page.mouse('mousePressed', x, y);
    await page.mouse('mouseReleased', x, y);
}

export async function startCapture(page: InputCdpSession) {
    const active = "!!document.querySelector('#reference-viewport.stage-comment-mode')";
    if (!(await page.evaluate<boolean>(active))) await click(page, '#stage-comment');
    await waitFor('reference capture enabled', () => page.evaluate<boolean>(active));
    await settle(page);
}

export async function placePin(page: InputCdpSession, text: string, mode: PairView, fraction: number) {
    const operand = mode === 'difference' ? '#checkpoint-difference-canvas' : '#reference-content img';
    await pointAt(page, operand, fraction);
    const hasComposer = '!!document.querySelector(' + JSON.stringify(composer + ' input') + ')';
    await waitFor(text + ' composer', () => page.evaluate<boolean>(hasComposer));
    await page.evaluate(`(() => {
        const form = document.querySelector(${JSON.stringify(composer)});
        form.querySelector('input').value = ${JSON.stringify(text)};
        form.requestSubmit();
    })()`);
    await waitFor(text + ' saved', () => page.evaluate<boolean>('!' + hasComposer));
    return page.evaluate<{id: string; text: string}>(`(() => {
        const row = [...document.querySelectorAll(${JSON.stringify(summary)})].find(node =>
            node.textContent.endsWith(${JSON.stringify(text)}));
        if (!row) throw new Error('Saved comment row missing');
        return {id: row.closest('[data-comment-id]').dataset.commentId, text: row.textContent};
    })()`);
}

type PinRow = Feedback & {context: {comment: StageComment}};
export type DraftEntry = {key: string; draft: {schema?: string; comments?: PinRow[]; session?: {feedback: PinRow[]}}};
export async function savedDraft(page: InputCdpSession, ids: string[]): Promise<DraftEntry | undefined> {
    return page.evaluate<DraftEntry | undefined>(`(() => {
        for (const [key, value] of Object.entries(localStorage)) {
            if (!key.startsWith('rig-review-record-comments/1:') && !key.startsWith('rig-review-draft/1:')) continue;
            const draft = JSON.parse(value), rows = draft.comments ?? draft.session?.feedback;
            if (rows && ${JSON.stringify(ids)}.every(id => rows.some(row => row.id === id))) return {key, draft};
        }
    })()`);
}

export function feedbackRows(entry: DraftEntry) {
    return entry.draft.comments ?? entry.draft.session?.feedback ?? [];
}

export async function verifyReplay(page: InputCdpSession, id: string, text: string) {
    const selector = `[data-comment-id="${id}"] .stage-comment-summary`;
    await waitFor(text + ' recovered row', () => page.evaluate<boolean>('!!document.querySelector(' + JSON.stringify(selector) + ')'));
    await page.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
    await waitFor(text + ' replayed composer', () => page.evaluate<boolean>(`document.querySelector(${JSON.stringify(composer + ' input')})?.value === ${JSON.stringify(text)}`));
    assert.deepEqual(await inspectionErrors(page), [], text + ' replays without an inspection error');
}

export async function inspectionErrors(page: InputCdpSession) {
    return page.evaluate<string[]>(`[...document.querySelectorAll(${JSON.stringify(errors)})].map(node => node.textContent).filter(Boolean)`);
}

export async function clickScrolled(page: InputCdpSession, selector: string) {
    await page.evaluate(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'center',inline:'nearest'})`);
    await settle(page);
    await click(page, selector);
}

// #1229: converted from submitCheckpoint (removed Pass/Fail form) to Send comments (act@10) on the paired record.
