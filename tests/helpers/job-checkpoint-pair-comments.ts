import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {PNG} from 'pngjs';
import {JOB_API_SCHEMA, JOB_API_V3_SCHEMA, JOB_COMMENT_ONLY_ACT_SCHEMA, type JobCheckpointEvidence, type JobComment, type NextValueV3} from '../../src/job-contract.ts';
import {parseCommentOnlyAct} from '../../src/job-api.ts';
import {parseFeedback, validatePackageFeedback} from '../../src/session.ts';
import {feedbackItemComments, parsePictureCommentLabel, projectComments, timeOnlyBasis, type StageComment} from '../../src/stage-comment.ts';
import {loadRetainedJobReview} from '../../src/job-source.ts';
import type {InspectionBookmark} from '../../web/inspection-persistence.ts';
import {type InputCdpSession} from '../parts-explorer-browser.ts';
import {clickPartsViewControl as click} from './parts-view-shots.ts';
import legacy from '../fixtures/comments-contract-legacy.json';
import {type Fixture, type Route, call, type Language, catalogs, width, height, sha256, checkpointId, openFixture} from './job-checkpoint-pair-fixture.ts';
import {waitFor, clickScrolled, inspectionErrors, observe, composer, type PairView, type ViewObservation, pairView, capture, chooseView, differenceBytes, startCapture, pointAt, settle, placePin, savedDraft, feedbackRows, showFixture, verifyReplay, showSeededDraft, summary, type DraftEntry} from './job-checkpoint-pair-view.ts';

export async function submitPairComments(page: InputCdpSession, fixture: Fixture, route: Route, expectedComments: readonly JobComment[], expectedWords: string) {
    const {host, publication} = fixture;
    await waitFor('Send comments enabled', () => page.evaluate<boolean>(
        `!!document.getElementById('send-comments') && !document.getElementById('send-comments').hidden && !document.getElementById('send-comments').disabled`));
    await click(page, '#send-comments');
    const schema = route === 'plan' ? JOB_API_V3_SCHEMA : JOB_API_SCHEMA;
    const event = await waitFor('finalized comment-only act', async () => {
        const next = await call<NextValueV3>(host, schema, {verb: 'next', after: null, waitMs: 0});
        return next.events.find(item => item.type === 'act' && item.act.publicationId === publication.publicationId && item.act.kind === 'comments');
    });
    assert.equal(event.type, 'act');
    assert.equal(event.act.schema, JOB_COMMENT_ONLY_ACT_SCHEMA);
    const parsed = parseCommentOnlyAct(event.act);
    const plain = parsed.value.comments.map(({context: _context, ...comment}) => comment);
    assert.deepEqual(plain, expectedComments);
    assert.equal(projectComments(plain, [fixture.evidence.before, fixture.evidence.after]), expectedWords);
    return {actId: parsed.actId};
}

type TileSeal = Pick<JobCheckpointEvidence['tiles'][number], 'id' | 'path' | 'sha256'>;
type ReplayPin = {id: string; text: string; tile: TileSeal};

async function replaySubmittedPin(page: InputCdpSession, fixture: Fixture, language: Language, pin: ReplayPin) {
    const selector = `[data-comment-id="${pin.id}"] .stage-comment-summary`;
    await waitFor(pin.text + ' saved row', () => page.evaluate<boolean>(`!!document.querySelector(${JSON.stringify(selector)})`));
    await clickScrolled(page, selector);
    const state = await waitFor(pin.text + ' replay after submission', async () => {
        const refusals = await inspectionErrors(page);
        const view = await observe(page, fixture.evidence, language);
        const tiles = view.tiles.filter(tile => tile.pane === 'reference-viewport');
        return refusals.length || tiles.some(tile => tile.id === pin.tile.id) ? {tiles, refusals} : false;
    });
    assert.deepEqual(state.refusals, [], pin.text + ' replays without refusal after submission');
    await waitFor(pin.text + ' reopened comment', () => page.evaluate<boolean>(
        `document.querySelector(${JSON.stringify('#reference-viewport ' + composer + ' input')})?.value === ${JSON.stringify(pin.text)}`));
    // The fixture verifies encoded bytes from the sealed routes. Match the visible pixels
    // to the same fixture tiles without fetching a blob URL under the page's CSP.
    const tiles = state.tiles.map(({id}) => {
        const tile = fixture.evidence.packet.tiles.find(candidate => candidate.id === id);
        assert.ok(tile);
        return {id, path: tile.path, sha256: tile.sha256};
    });
    assert.deepEqual(tiles, [pin.tile], pin.text + ' restores the exact sealed tile after submission');
    assert.deepEqual(await inspectionErrors(page), [], pin.text + ' remains free of refusal after paint');
    return tiles[0];
}

export async function runRecordPair(page: InputCdpSession, fixture: Fixture, language: Language, captures: string) {
    const route: Route = 'plan';
    const observations = {} as Record<PairView, ViewObservation>;
    const pins: {mode: PairView; id: string; text: string; tile: Fixture['evidence']['after']}[] = [];
    await pairView(page, fixture, language, 'after');
    await capture(page, captures, route + '-opening-' + language);
    await chooseView(page, 'compare');
    await pairView(page, fixture, language, 'compare');
    await capture(page, captures, route + '-side-by-side-' + language);
    await chooseView(page, 'difference');
    await pairView(page, fixture, language, 'difference');
    await capture(page, captures, route + '-difference-' + language);
    const rgba = await differenceBytes(page, fixture.evidence);
    await chooseView(page, 'after');
    for (const [index, mode] of (['after', 'compare', 'before', 'difference'] as const).entries()) {
        if (index) await chooseView(page, mode);
        observations[mode] = await pairView(page, fixture, language, mode);
        await startCapture(page);
        if (mode === 'compare') {
            await pointAt(page, '#rig-root img', 0.53);
            await settle(page);
            assert.equal(await page.evaluate<boolean>('!!document.querySelector(' + JSON.stringify(composer) + ')'), false,
                'the right After pane cannot receive a side-by-side pin');
        }
        const label = 'Checkpoint pin ' + mode;
        const row = await placePin(page, label, mode, 0.22 + index * 0.17);
        const tile = mode === 'after' || mode === 'difference' ? fixture.evidence.after : fixture.evidence.before;
        if (mode === 'difference') {
            const onAfter = catalogs[language][' on {0}']!.replace('{0}', language === 'en' ? 'After' : '이후');
            assert.ok(row.text.includes(onAfter), 'Difference pin row says ' + onAfter + ': ' + row.text);
        }
        pins.push({mode, ...row, tile});
    }
    const ids = pins.map(pin => pin.id);
    const entry = await waitFor('four pins persisted', () => savedDraft(page, ids));
    assert.ok(entry.key.startsWith('rig-review-record-comments/1:'), 'pins persist through the record draft store');
    const rows = feedbackRows(entry);
    const anchors = pins.map(({id, mode, text, tile}) => {
        const row = rows.find(item => item.id === id);
        assert.ok(row);
        const {viewport, referenceId, referenceHash, world, bookmark, sourceHash} = row.context.comment;
        assert.equal(viewport, 'reference', mode);
        assert.equal(referenceId, tile.path, mode + ' sealed path');
        assert.equal(referenceHash, tile.sha256, mode + ' sealed hash');
        assert.equal(sourceHash, fixture.sourceHash, mode + ' inspected source');
        assert.equal((bookmark as InspectionBookmark).selection.reference, tile.path, mode + ' replay selection');
        assert.ok(world.x >= 0 && world.x < width && world.y >= 0 && world.y < height, mode + ' native pixels');
        return {mode, id, text, tileId: tile.id, referenceId, referenceHash, sourceHash, world, bookmark};
    });
    const expectedComments = feedbackItemComments(rows);
    const words = projectComments(expectedComments, [fixture.evidence.before, fixture.evidence.after]);
    const labels = words.split('\n\n').map(block => parsePictureCommentLabel(block.split('\n')[0]!.slice(1, -1)));
    assert.deepEqual(labels.map(row => ({path: row.referenceId, sha256: row.referenceHash})),
        pins.map(pin => ({path: pin.tile.path, sha256: pin.tile.sha256})), 'pair pin comments carry sealed labels');
    await page.goto('about:blank');
    await showFixture(page, fixture, language);
    const restored = await waitFor('draft survives reload', () => savedDraft(page, ids));
    assert.deepEqual(feedbackRows(restored), rows, 'saved pin bytes survive reload');
    await waitFor('four restored pin rows', () => page.evaluate<boolean>(
        `${JSON.stringify(ids)}.every(id => !!document.querySelector('[data-comment-id="' + id + '"] .stage-comment-summary'))`));
    await chooseView(page, 'before');
    await pairView(page, fixture, language, 'before');
    await verifyReplay(page, pins[3]!.id, 'Checkpoint pin difference');
    await pairView(page, fixture, language, 'after');
    await page.evaluate(`document.querySelector('.stage-comment-composer input')?.dispatchEvent(
        new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
    const {actId: submittedAct} = await submitPairComments(page, fixture, route, expectedComments, words);
    const postSubmitReplay = {released: false, pins: [] as {
        mode: 'after' | 'before'; id: string; expected: TileSeal; observed?: Awaited<ReturnType<typeof replaySubmittedPin>>;
        error?: string; refusals: string[];
    }[], releaseError: ''};
    try {
        await pairView(page, fixture, language, 'after');
        postSubmitReplay.released = true;
        // Replay Before first while After is shown, then After, proving pin clicks switch and restore each sealed tile.
        for (const mode of ['before', 'after'] as const) {
            const {id} = pins.find(pin => pin.mode === mode)!;
            const {id: tileId, path, sha256} = fixture.evidence[mode];
            const expected = {id: tileId, path, sha256};
            try {
                const observed = await replaySubmittedPin(page, fixture, language, {id, text: 'Checkpoint pin ' + mode, tile: expected});
                postSubmitReplay.pins.push({mode, id, expected, observed, refusals: []});
            } catch (error) {
                postSubmitReplay.pins.push({mode, id, expected, error: String(error), refusals: await inspectionErrors(page)});
            }
        }
    } catch (error) {
        postSubmitReplay.releaseError = String(error);
    }
    const counts = {tiles: observations.compare.tiles.length, canvases: observations.difference.differenceCanvases,
        differenceEnabled: observations.after.differenceEnabled};
    return {counts, views: observations, rgba, anchors, labels, rightPaneRefused: true, replayedAfterNative: true, submittedAct, postSubmitReplay};
}

/** #1229 owner ruling 11-25: converted package-pair case — packages keep their rig/reference screen without mounting
 * the tile pair view, while retaining tile-bound pin labels and pin replay through host.checkpointPairs. */
export async function verifyPackageTilePinReplay(page: InputCdpSession, fixture: Fixture) {
    const {host, publication, sourceHash, evidence} = fixture;
    const retained = host.session.retainedSource(publication.publicationId);
    const review = await loadRetainedJobReview(retained, host.session.attestation().fingerprint);
    const camera: StageComment['camera'] = {space: 'image', center: {x: 32, y: 24}, zoom: 1,
        viewport: {width: 64, height: 48}, visible: {x: 0, y: 0, width: 64, height: 48}};
    const cropHash = sha256(Buffer.from(legacy.stillPng, 'base64'));
    const region = {x: 22, y: 19, width: 0, height: 0};
    const makeRow = (side: 'before' | 'after') => {
        const tile = evidence[side];
        const bookmark: InspectionBookmark = {schema: 'rig-review-inspection/1',
            binding: {mode: 'single', sourceHash, rigs: [review.reviewedSource.rig?.sha256 ?? null]},
            animation: null, time: 0, theme: 'system', layers: {images: true, meshes: false, bones: false},
            view: {schema: 'rig-review-view/1', cameraSync: false, activeCamera: 'reference',
                cameras: {reference: camera, rig: null, a: null, b: null}},
            selection: {view: 'reference', part: null, checkpoint: checkpointId, reference: tile.path, inspector: 'rig'}};
        const mark: StageComment = {schema: 'rig-review-comment/1', mode: 'setup', viewport: 'reference',
            frame: null, timeBasis: timeOnlyBasis, time: 0, animation: null, sourceHash, modelHash: null,
            referenceHash: tile.sha256, referenceId: tile.path, camera, screen: region, world: region, slots: [],
            crop: {path: 'comment-crops/' + cropHash + '.png', sha256: cropHash, png: 'data:image/png;base64,' + legacy.stillPng,
                width: 1, height: 1}, bookmark};
        return {id: 'historical-package-tile-' + side, frameStart: null, frameEnd: null,
            target: {kind: 'rig' as const, name: 'viewport-387-public'}, category: 'defect' as const,
            summary: 'Saved package tile ' + side,
            context: {animation: null, time: 0, frame: null, interval: null, comment: mark}};
    };
    const beforeRow = makeRow('before'), afterRow = makeRow('after');
    const key = `rig-review-draft/1:single:${review.manifest.id}:${sourceHash}:${sourceHash}`;
    const current = JSON.parse(await waitFor('current package draft envelope for tile replay', async () =>
        await page.evaluate<string | null>(`localStorage.getItem(${JSON.stringify(key)})`) ?? false));
    const draft = {...current, schema: 'rig-review-local-draft/1', reviewDirty: true,
        session: {...current.session, feedback: [beforeRow, afterRow]}};
    await showSeededDraft(page, fixture, key, draft);
    // Opening with saved tile pins still keeps the package's normal rig/reference view until a pin is replayed.
    const initial = await observe(page, evidence, 'en');
    assert.equal(initial.tiles.length, 0, 'saved tile pins do not mount the pair view on package load');
    const summaries = await waitFor('tile labels rendered on package comment list', async () => {
        const list = await page.evaluate<string[]>(`[...document.querySelectorAll(${JSON.stringify(summary)})].map(n => n.textContent ?? '')`);
        return list.length === 2 ? list : false;
    });
    assert.ok(summaries.some(text => text.includes(' on Before') && text.endsWith('Saved package tile before')),
        'Before tile label bound via checkpointPairTile: ' + JSON.stringify(summaries));
    assert.ok(summaries.some(text => text.includes(' on After') && text.endsWith('Saved package tile after')),
        'After tile label bound via checkpointPairTile: ' + JSON.stringify(summaries));
    const replayedBefore = await replaySubmittedPin(page, fixture, 'en', {
        id: beforeRow.id, text: beforeRow.summary, tile: {id: evidence.before.id, path: evidence.before.path, sha256: evidence.before.sha256},
    });
    const replayedAfter = await replaySubmittedPin(page, fixture, 'en', {
        id: afterRow.id, text: afterRow.summary, tile: {id: evidence.after.id, path: evidence.after.path, sha256: evidence.after.sha256},
    });
    // Clicking an inspector mode leaves the replayed tile and returns to the package rig view.
    await click(page, '[data-mode="rig"]');
    await waitFor('package rig view restored after pin replay', async () =>
        (await observe(page, evidence, 'en')).tiles.length === 0);
    return {replayedBefore, replayedAfter};
}

/** A correctly sealed third tile is still neither a manifest reference nor a member of the pair. */
async function refuseOutsidePair(page: InputCdpSession, fixture: Fixture, entry: DraftEntry, id: string) {
    const draft = structuredClone(entry.draft);
    const row = feedbackRows({key: entry.key, draft}).find(item => item.id === id);
    const spare = fixture.evidence.packet.tiles.find(tile => tile.id === 'tile-spare');
    assert.ok(row && spare);
    row.context.comment.referenceId = spare.path;
    row.context.comment.referenceHash = spare.sha256;
    (row.context.comment.bookmark as InspectionBookmark).selection.reference = spare.path;
    await showSeededDraft(page, fixture, entry.key, draft, false);
    if (!(await inspectionErrors(page)).some(error => error.includes('COMMENT_REFERENCE_MISMATCH'))) {
        const selector = `[data-comment-id="${id}"] .stage-comment-summary`;
        await waitFor('planted record row restored', () => page.evaluate<boolean>('!!document.querySelector(' + JSON.stringify(selector) + ')'));
        await page.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
    }
    await waitFor('outside-pair path refuses by name', async () =>
        (await inspectionErrors(page)).some(error => error.includes('COMMENT_REFERENCE_MISMATCH')));
    assert.equal(await page.evaluate<boolean>('!!document.querySelector(' + JSON.stringify(composer) + ')'), false);
    await pairView(page, fixture, 'en', 'after');
    const refusal = await inspectionErrors(page);
    return {path: spare.path, sha256: spare.sha256, refusal};
}

// #1229 owner ruling 11-25: converted outside-pair pin refusal control from package to plan record (with no ask)
// because packages no longer mount the checkpoint tile pair view for placing new tile pins.
export async function runOutsidePairControl(page: InputCdpSession, scratch: string) {
    const fixture = await openFixture(scratch, 'plan', 'pair', 'en', true);
    try {
        await showFixture(page, fixture, 'en', false);
        await chooseView(page, 'difference');
        await pairView(page, fixture, 'en', 'difference');
        await startCapture(page);
        const {id} = await placePin(page, 'Checkpoint pin difference', 'difference', 0.73);
        const draft = await waitFor('outside-pair control draft', () => savedDraft(page, [id]));
        const result = await refuseOutsidePair(page, fixture, draft, id);
        await page.goto('about:blank');
        return result;
    } finally {
        await fixture.close();
    }
}

/** The pre-step-3 viewport-387 public package declares the raster by manifest ID. Replay a
 * historical-format row against that package, with only the active source identity filled in. */
export async function historicalReference(page: InputCdpSession, fixture: Fixture) {
    const {host, publication, sourceHash} = fixture;
    const retained = host.session.retainedSource(publication.publicationId);
    const review = await loadRetainedJobReview(retained, host.session.attestation().fingerprint);
    const referenceId = 'raster';
    const referenceHash = review.referenceHashes?.[referenceId];
    assert.ok(referenceHash);
    const original = PNG.sync.read(await readFile(join(retained.snapshotRoot, 'out', 'rigid.png')));
    const camera: StageComment['camera'] = {space: 'image', center: {x: 32, y: 24}, zoom: 1,
        viewport: {width: 64, height: 48}, visible: {x: 0, y: 0, width: 64, height: 48}};
    const bookmark: InspectionBookmark = {schema: 'rig-review-inspection/1',
        binding: {mode: 'single', sourceHash, rigs: [review.reviewedSource.rig?.sha256 ?? null]},
        animation: 'inspect', time: 0, theme: 'system', layers: {images: true, meshes: false, bones: false},
        view: {schema: 'rig-review-view/1', cameras: {reference: camera, rig: null, a: null, b: null}},
        selection: {view: 'reference', reference: referenceId, inspector: 'playback'}};
    const cropHash = sha256(Buffer.from(legacy.stillPng, 'base64'));
    const region = {x: 22, y: 19, width: 0, height: 0};
    const mark: StageComment = {schema: 'rig-review-comment/1', mode: 'animate', viewport: 'reference',
        frame: {index: 0, basis: 'producer'}, time: 0, animation: 'inspect', sourceHash, modelHash: null,
        referenceHash, referenceId, camera, screen: region, world: region, slots: [],
        crop: {path: 'comment-crops/' + cropHash + '.png', sha256: cropHash, png: 'data:image/png;base64,' + legacy.stillPng,
            width: 1, height: 1}, bookmark};
    const prior = {id: 'historical-raster-pin', frameStart: 0, frameEnd: 0,
        target: {kind: 'rig', name: 'viewport-387-public'}, category: 'defect', summary: 'Historical manifest reference',
        context: {animation: 'inspect', time: 0, frame: 0, interval: {frameStart: 0, frameEnd: 0, inclusive: true}, comment: mark}};
    const bytes = JSON.stringify(prior);
    const row = parseFeedback(JSON.parse(bytes));
    assert.equal(JSON.stringify(row), bytes, 'historical package parser preserves bytes');
    assert.equal(JSON.stringify(validatePackageFeedback(row, {...review, sourceHash})), bytes, 'historical package validation preserves bytes');
    const golden = '[["rig-review-comment/1","animate","reference","rig","viewport-387-public",0,0]]\nHistorical manifest reference';
    assert.equal(projectComments(feedbackItemComments([row])), golden);
    const key = `rig-review-draft/1:single:${review.manifest.id}:${sourceHash}:${sourceHash}`;
    const current = JSON.parse(await waitFor('current package draft envelope', async () =>
        await page.evaluate<string | null>(`localStorage.getItem(${JSON.stringify(key)})`) ?? false));
    const draft = {...current, schema: 'rig-review-local-draft/1', reviewDirty: true, bookmark,
        session: {...current.session, feedback: [row]}};
    await showSeededDraft(page, fixture, key, draft);
    const restored = feedbackRows(await waitFor('historical draft survives reload', () => savedDraft(page, [row.id])))[0];
    assert.ok(restored);
    if (restored.context.comment.crop.png === 'draft-crop:' + cropHash) restored.context.comment.crop.png = mark.crop.png;
    assert.equal(JSON.stringify(restored), bytes, 'historical manifest reference persists byte for byte');
    await chooseView(page, 'rig');
    await verifyReplay(page, row.id, row.summary);
    const actual = await page.evaluate<{width: number; height: number; selected: string}>(`(() => {
        const image = document.querySelector('#reference-content img');
        return {width: image?.naturalWidth, height: image?.naturalHeight, selected: document.querySelector('#reference-select').value};
    })()`);
    assert.deepEqual(actual, {width: original.width, height: original.height, selected: referenceId});
    return {referenceId, referenceHash, golden, feedbackSha256: sha256(Buffer.from(bytes)), replayedNative: actual};
}
