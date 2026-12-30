import { describe, expect, test } from 'bun:test';
import { prepareJobForms, type JobPreparedInspection } from '../web/job-session.ts';
import { type PendingAskV3 } from '../src/job-contract.ts';
import { fixturePublication, fixtureAct, harness } from './helpers/job-window-fixture.ts';
import { t } from '../web/i18n.ts';

describe('required forms before the visible commit', () => {
    test('a missing required form dependency preserves the old screen, nonce and editable draft', async () => {
        const h = harness();
        await h.publish(1);
        h.live()!.draft.words = '  original draft\n';
        const oldScreen = h.live();
        const oldReceipt = h.window.state().receipt;
        const source = fixtureAct('checkpoint').source;
        const ask: import('../src/job-contract.ts').JobPendingAsk = {
            askId: 'new-checkpoint', publicationId: 'publication-2', source, status: 'pending',
            subject: {kind: 'checkpoint', checkpointId: 'inspect-body'},
        };
        h.prepareWith(async display => {
            prepareJobForms(display, [ask], () => {
                throw new Error('JOB_VISUAL_UNAVAILABLE');
            });
        });
        await h.publish(2, source);
        expect(h.window.state().error).toBe('JOB_VISUAL_UNAVAILABLE');
        expect(h.live()).toBe(oldScreen);
        expect(h.live()!.draft.words).toBe('  original draft\n');
        expect(h.window.state().receipt).toBe(oldReceipt);
        expect(h.fixture.acknowledgments).toHaveLength(1);
        expect(h.window.state().retainedDrafts).toEqual([]);
        expect(h.rollbacks).toEqual([]);
    });

    test('the preflight validates every required pending form and the exact source binding', () => {
        const display = fixturePublication(1);
        const source = fixtureAct('interview-picks').source;
        const candidate = {...display, publication: {...display.publication, source}};
        const ask: import('../src/job-contract.ts').JobPendingAsk = {
            askId: 'picks', publicationId: candidate.publication.publicationId,
            source, status: 'pending', subject: {kind: 'interview-picks', questionId: 'framing', setId: source.optionSet!.id},
        };
        const calls: string[] = [];
        const prepared = prepareJobForms(candidate, [ask, {...ask, askId: 'answered', status: 'answered'}], item => {
            calls.push(item.askId);
            return item.subject;
        });
        expect(calls).toEqual(['picks']);
        expect(prepared.get('picks')).toEqual(ask.subject);
        expect(() => prepareJobForms(candidate, [{...ask, source: {...source, optionSet: null}}], () => null))
            .toThrow('JOB_ACT_SOURCE_STALE');
    });
});

// #1229: C2 jobCheckpointContext presentation helper retired with the checkpoint Pass/Fail form;
// formFor('checkpoint') now refuses JOB_ACT_KIND_DISABLED alongside signoff and reopen.
describe('C2 and #1229 retired checkpoint form refusal', () => {
    const display = fixturePublication(1);
    const source = fixtureAct('checkpoint').source;
    const ask: PendingAskV3 = {
        askId: 'checkpoint', publicationId: display.publication.publicationId, source, status: 'pending',
        subject: {kind: 'checkpoint', checkpointId: 'inspect-body'},
    };
    test('formFor refuses checkpoint asks with JOB_ACT_KIND_DISABLED', () => {
        const makeEl = (tag: string, key?: string): any => ({
            tagName: tag.toUpperCase(), dataset: key ? {jobText: key} : {}, textContent: key ? t(key) : '',
            title: '', disabled: false, classList: {add() {}}, style: {},
            setAttribute() {}, removeAttribute() {}, addEventListener() {}, append() {}, prepend() {},
            querySelector() { return null; }, querySelectorAll() { return []; },
        });
        const helpers = prepareJobForms.helpers(makeEl, t);
        const inspection = {display: {...display, publication: {...display.publication, source}}, metadata: {}} as unknown as import('../web/job-session.ts').JobPreparedInspection;
        expect(() => prepareJobForms.formFor(ask, inspection, {
            node: makeEl, translate: t, helpers: {...helpers, assertJobAskSource() {}},
            draftStorage: () => ({getItem: () => null}), localDraftKey: () => 'draft', saveDraft() {},
            access: {capability: 'cap'}, pageId: 'page',
            window: {state: () => ({receipt: null, preparing: false, closed: false, generation: 1, pending: [ask]}), submit: async () => ({ok: false, error: {code: 'JOB_ACT_KIND_DISABLED', message: 'disabled'}})},
        })).toThrow('JOB_ACT_KIND_DISABLED');
    });
});

describe('#559 continuous Rig motion transport and job forms', () => {
    // @ts-expect-error Extracted from source text by tests/helpers/job-record-screen-fixture.ts:162
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- Extracted from source text by tests/helpers/job-record-screen-fixture.ts:162
    class RuntimeDomNode {
        id = '';
        className = '';
        title = '';
        hidden = false;
        disabled = false;
        checked = false;
        /** #708: the job interview opens in the shared `<dialog>` modal. */
        open = false;
        showModal() { this.open = true; }
        close() { this.open = false; for (const listener of [...(this.listeners.get('close') ?? [])]) listener({type: 'close', target: this}); }
        required = false;
        value = '';
        type = '';
        name = '';
        min = '';
        step = '';
        clientWidth = 640;
        clientHeight = 480;
        width = 64;
        height = 64;
        dataset: Record<string, string> = {};
        style: Record<string, string> = {};
        children: RuntimeDomNode[] = [];
        parentElement: RuntimeDomNode | null = null;
        canvasOps: string[] = [];
        onchange?: (event?: unknown) => unknown;
        onclick?: (event?: unknown) => unknown;
        oninput?: (event?: unknown) => unknown;
        onsubmit?: (event?: unknown) => unknown;
        commentWords?: () => string;
        private attributes = new Map<string, string>();
        private listeners = new Map<string, Set<(event: any) => void>>();
        private text = '';
        private pixels = new Uint8ClampedArray(64 * 64 * 4);
        readonly classList = {
            add: (...tokens: string[]) => {
                const set = new Set(this.className.split(/\s+/).filter(Boolean));
                for (const token of tokens) set.add(token);
                this.className = [...set].join(' ');
            },
        };
        constructor(readonly tagName: string) {
            this.pixels.fill(120);
        }
        get isConnected(): boolean { return true; }
        get firstElementChild(): RuntimeDomNode | null {
            return this.children.find(child => child.tagName !== '#text') ?? null;
        }
        get textContent(): string {
            return this.text + this.children.map(child => child.textContent).join('');
        }
        set textContent(value: string) {
            this.text = String(value);
            this.children = [];
        }
        append(...nodes: (RuntimeDomNode|string)[]) {
            for (const value of nodes) {
                const node=typeof value==='string'?new RuntimeDomNode('#text'):value;
                if(typeof value==='string')node.textContent=value;
                if (node.parentElement) node.remove();
                node.parentElement = this;
                this.children.push(node);
            }
        }
        prepend(...nodes: RuntimeDomNode[]) {
            for (const node of nodes) {
                if (node.parentElement) node.remove();
                node.parentElement = this;
            }
            this.children.unshift(...nodes);
        }
        replaceChildren(...nodes: RuntimeDomNode[]) {
            for (const child of this.children) child.parentElement = null;
            this.children = [];
            this.append(...nodes);
        }
        replaceWith(node: RuntimeDomNode) {
            const parent = this.parentElement;
            if (!parent) return;
            const index = parent.children.indexOf(this);
            if (index >= 0) {
                node.parentElement = parent;
                parent.children.splice(index, 1, node);
            }
            this.parentElement = null;
        }
        remove() {
            if (this.parentElement) {
                this.parentElement.children = this.parentElement.children.filter(child => child !== this);
                this.parentElement = null;
            }
        }
        cloneNode(): RuntimeDomNode {
            const copy = new RuntimeDomNode(this.tagName);
            copy.id = this.id;
            copy.className = this.className;
            copy.text = this.text;
            return copy;
        }
        setAttribute(name: string, value: string) {
            this.attributes.set(name, value);
            if (name === 'id') this.id = value;
            else if (name === 'class') this.className = value;
            else if (name === 'title') this.title = value;
            else if (name === 'style') this.style.cssText = value;
            else if (name.startsWith('data-')) {
                const camel = name.slice(5).replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
                this.dataset[camel] = value;
            }
        }
        getAttribute(name: string): string | null {
            if (name === 'id') return this.id || null;
            if (name === 'class') return this.className || null;
            if (name === 'title') return this.title || this.attributes.get('title') || null;
            if (name === 'style') return this.attributes.get('style') ?? 'left: 0px; top: 0px; width: 64px; height: 64px;';
            return this.attributes.get(name) ?? null;
        }
        removeAttribute(name: string) {
            this.attributes.delete(name);
            if (name === 'title') this.title = '';
            if (name.startsWith('data-')) {
                const camel = name.slice(5).replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
                delete this.dataset[camel];
            }
        }
        hasAttribute(name: string): boolean {
            return this.getAttribute(name) !== null;
        }
        addEventListener(type: string, listener: (event: any) => void) {
            let set = this.listeners.get(type);
            if (!set) { set = new Set(); this.listeners.set(type, set); }
            set.add(listener);
        }
        removeEventListener(type: string, listener: (event: any) => void) {
            this.listeners.get(type)?.delete(listener);
        }
        dispatchEvent(event: {type: string; [key: string]: unknown}): boolean {
            for (const listener of [...(this.listeners.get(event.type) ?? [])]) listener(event);
            if (event.type === 'change') this.onchange?.(event);
            if (event.type === 'input') this.oninput?.(event);
            if (event.type === 'click') this.onclick?.(event);
            if (event.type === 'submit') this.onsubmit?.(event);
            return true;
        }
        click() {
            if (this.disabled) return;
            if (this.tagName === 'input' && this.type === 'radio' && !this.checked) {
                this.checked = true;
                this.onchange?.({type: 'change', target: this, preventDefault() {}});
            }
            if (this.tagName === 'input' && this.type === 'checkbox') {
                this.checked = !this.checked;
                this.onchange?.({type: 'change', target: this, preventDefault() {}});
                for (const listener of [...(this.listeners.get('change') ?? [])]) {
                    listener({type: 'change', target: this, preventDefault() {}});
                }
            }
            this.onclick?.({type: 'click', target: this, preventDefault() {}});
            for (const listener of [...(this.listeners.get('click') ?? [])]) {
                listener({type: 'click', target: this, preventDefault() {}});
            }
        }
        reportValidity(): boolean { return true; }
        pause() {}
        toJSON() { return {}; }
        getBoundingClientRect() {
            return {left: 0, top: 0, right: 64, bottom: 64, width: 64, height: 64, x: 0, y: 0};
        }
        getContext(kind: string) {
            if (kind !== '2d') return null;
            const owner = this;
            return {
                strokeStyle: '',
                fillStyle: '',
                lineWidth: 1,
                globalAlpha: 1,
                save() {},
                restore() {},
                setLineDash() {},
                setTransform() { owner.canvasOps.push('setTransform'); },
                clearRect(x: number, y: number, w: number, h: number) { owner.canvasOps.push(`clearRect:${x},${y},${w},${h}`); },
                beginPath() { owner.canvasOps.push('beginPath'); },
                moveTo(x: number, y: number) { owner.canvasOps.push(`moveTo:${Math.round(x * 100) / 100},${Math.round(y * 100) / 100}`); },
                lineTo(x: number, y: number) { owner.canvasOps.push(`lineTo:${Math.round(x * 100) / 100},${Math.round(y * 100) / 100}`); },
                stroke() { owner.canvasOps.push(`stroke:${this.strokeStyle}`); },
                arc(x: number, y: number, r: number) { owner.canvasOps.push(`arc:${Math.round(x * 100) / 100},${Math.round(y * 100) / 100},${r}`); },
                fill() { owner.canvasOps.push(`fill:${this.fillStyle}`); },
                getImageData(_x: number, _y: number, width: number, height: number) {
                    return {width, height, data: owner.pixels.slice(0, width * height * 4)};
                },
                putImageData(image: {data: Uint8ClampedArray}, _x: number, _y: number) {
                    owner.pixels.set(image.data.subarray(0, owner.pixels.length));
                },
            };
        }
        toBlob(callback: (blob: {size: number; png: string} | null) => void) {
            const tag = Buffer.from(`${this.pixels[0]}-${this.pixels[1]}-${this.width}x${this.height}`).toString('base64');
            callback({size: tag.length, png: 'data:image/png;base64,' + tag});
        }
        private matchesSingle(selector: string): boolean {
            if (selector.startsWith('#')) return this.id === selector.slice(1);
            if (selector.startsWith('.')) return this.className.split(/\s+/).includes(selector.slice(1));
            const attrMatch = selector.match(/^([a-z0-9]*)\[([a-zA-Z0-9_-]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]$/);
            if (attrMatch) {
                const [, tag, attr, dq, sq, raw] = attrMatch;
                if (tag && this.tagName !== tag) return false;
                const expected = dq ?? sq ?? raw;
                const actual = attr === 'name' ? (this.name || this.getAttribute('name'))
                    : attr === 'type' ? (this.type || this.getAttribute('type'))
                    : attr === 'role' ? this.getAttribute('role')
                    : attr!.startsWith('data-') ? this.dataset[attr!.slice(5).replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase())]
                    : this.getAttribute(attr!);
                return expected === undefined ? actual !== undefined && actual !== null : actual === expected;
            }
            return this.tagName === selector;
        }
        matches(selector: string): boolean {
            return selector.split(',').some(part => this.matchesSingle(part.trim()));
        }
        closest(selector: string): RuntimeDomNode | null {
            for (let node: RuntimeDomNode | null = this; node; node = node.parentElement) {
                if (node.matches(selector)) return node;
            }
            return null;
        }
        querySelector(selector: string): RuntimeDomNode | null {
            return this.querySelectorAll(selector)[0] ?? null;
        }
        querySelectorAll(selector: string): RuntimeDomNode[] {
            const groups = selector.split(',').map(part => part.trim()).filter(Boolean);
            if (groups.length > 1) {
                const seen = new Set<RuntimeDomNode>();
                for (const group of groups) {
                    for (const item of this.querySelectorAll(group)) seen.add(item);
                }
                return [...seen];
            }
            const parts = selector.trim().split(/\s+/);
            const result: RuntimeDomNode[] = [];
            const walk = (root: RuntimeDomNode, index: number) => {
                for (const child of root.children) {
                    if (child.matchesSingle(parts[index]!)) {
                        if (index === parts.length - 1) result.push(child);
                        else walk(child, index + 1);
                    }
                    walk(child, index);
                }
            };
            walk(this, 0);
            return result;
        }
        set innerHTML(markup: string) {
            this.children = [];
            this.text = '';
            const stack: RuntimeDomNode[] = [this];
            for (const token of markup.matchAll(/<\/?([a-z][a-z0-9]*)([^>]*)>|([^<]+)/g)) {
                if (token[3]) {
                    const textNode = new RuntimeDomNode('#text');
                    textNode.textContent = token[3];
                    stack.at(-1)!.append(textNode);
                } else if (token[0].startsWith('</')) {
                    stack.pop();
                } else {
                    const element = new RuntimeDomNode(token[1]!);
                    for (const attribute of token[2]!.matchAll(/([a-z-]+)="([^"]*)"/g)) {
                        element.setAttribute(attribute[1]!, attribute[2]!);
                    }
                    element.hidden = /\bhidden\b/.test(token[2]!);
                    if (element.tagName === 'input') { element.type = element.getAttribute('type') ?? ''; element.checked = /\bchecked\b/.test(token[2]!); element.disabled = /\bdisabled\b/.test(token[2]!); }
                    stack.at(-1)!.append(element);
                    if (element.tagName.toLowerCase() !== 'input') stack.push(element);
                }
            }
        }
        setPixelSeed(seed: number) {
            this.pixels[0] = seed & 0xff;
            this.pixels[1] = (seed >> 8) & 0xff;
        }
    }

});
