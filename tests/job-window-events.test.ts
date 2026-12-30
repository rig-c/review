import { describe, expect, test } from 'bun:test';
import { createJobWindow, prepareJobForms, jobPublicationRoutes, jobWindowAccess, jobWindowEvents, startJobWindowEvents, jobWindowRefusal, jobSubmissionRefusal, type JobPreparedInspection } from '../web/job-session.ts';
import { type JobProgressLineV3, type PendingAskV3 } from '../src/job-contract.ts';
import { createJobWindowFixture, fixturePublication, fixtureAct, frontHarness } from './helpers/job-window-fixture.ts';
import { t } from '../web/i18n.ts';
import { readFile } from 'node:fs/promises';
import { createJobRigScreen } from '../web/job-rig-screen.ts';
import { rigHost, setRigHost } from '../web/rig-host.ts';
import { enCatalog } from '../web/catalog-en.ts';
import { koCatalog } from '../web/catalog-ko.ts';

describe('standalone event subscription lifetime', () => {
    const at = '2026-11-20T00:00:00.000Z';
    function progressLine(jobId: string, seq: number, generation: number): JobProgressLineV3 {
        return {type: 'progress', jobId, now: at, progress: {seq, generation, at, phase: 'build', text: '빌드 😀', step: {i: 1, n: 2}}};
    }
    async function settled(predicate: () => boolean) {
        for (let attempt = 0; attempt < 100; attempt++) {
            if (predicate()) return;
            await Bun.sleep(5);
        }
        throw new Error('event lifetime did not settle');
    }
    test('standalone reconnect drains the old reader and partial lines never advance the resume cursor', async () => {
        const fixture = createJobWindowFixture();
        fixture.publish(fixturePublication(1)); fixture.publish(fixturePublication(2));
        const act = {...fixtureAct('checkpoint'), publicationId: 'publication-2'};
        fixture.pending({askId: act.askId, publicationId: act.publicationId, source: act.source,
            status: 'pending', subject: {kind: 'checkpoint', checkpointId: 'inspect-body'}}, 3);
        fixture.events.push({jobId: fixture.jobId, generation: 4, cursor: '4', type: 'act', act});
        fixture.close(5);
        const stop = new AbortController(), access = jobWindowAccess('http://127.0.0.1:4318/jobs/window-fixture/', null, () => {});
        const requests: (string | null)[] = [], received: string[] = [], failures: unknown[] = [], progress: unknown[] = [];
        const progressAfter: (string | undefined)[] = [];
        let active = 0, maximumActive = 0, disconnected = 0;
        const encoder = new TextEncoder();
        const fetcher = (async (input: RequestInfo | URL, _init?: RequestInit) => {
            requests.push(new URL(String(input), 'http://127.0.0.1:4318').searchParams.get('after'));
            active++; maximumActive = Math.max(maximumActive, active);
            const first = requests.length === 1;
            let finished = false;
            const finish = () => {if (!finished) {finished = true; active--;}};
            return new Response(new ReadableStream<Uint8Array>({
                start(controller) {
                    if (first) {
                        const build = progressLine(fixture.jobId, 1, 1);
                        const rows = [{...build, progress: null}, fixture.events[0], build]
                            .map(value => JSON.stringify(value) + '\n').join('');
                        controller.enqueue(encoder.encode(rows + JSON.stringify(progressLine(fixture.jobId, 2, 1)).slice(0, 30)));
                        setTimeout(() => {disconnected++; controller.close(); finish();}, 0);
                    } else {
                        const [, published, pending, answered, closed] = fixture.events;
                        const latest = progressLine(fixture.jobId, 3, 3), next = progressLine(fixture.jobId, 4, 4);
                        const rows = [latest, published, pending, answered, progressLine(fixture.jobId, 2, 1),
                            {...latest, progress: null}, next, closed];
                        controller.enqueue(encoder.encode(rows.map(value => JSON.stringify(value) + '\n').join('')));
                        controller.close(); finish();
                    }
                },
                cancel() {finish();},
            }));
        }) as typeof fetch;
        const subscription = startJobWindowEvents({access, signal: stop.signal, fetcher,
            event: event => received.push(event.cursor), progress: value => {progress.push(value);progressAfter.push(received.at(-1));},
            refused: error => failures.push(error)});
        try {
            await settled(() => received.length === 1);
            await subscription.done;
            expect(requests).toEqual([null, '1']);
            expect(received).toEqual(['1', '2', '3', '4', '5']);
            // The first connection delivers its empty snapshot. Replay then clears the old build before publication 2.
            expect(progress).toEqual([null, progressLine(fixture.jobId, 1, 1).progress,
                null, progressLine(fixture.jobId, 3, 3).progress,
                null, progressLine(fixture.jobId, 4, 4).progress, null]);
            expect(progressAfter).toEqual([undefined, '1', '1', '3', '4', '4', '4']);
            expect(fixture.events.map(event => event.type)).toEqual(['published', 'published', 'pending', 'act', 'closed']);
            expect(maximumActive).toBe(1); expect(active).toBe(0);
            expect(disconnected).toBe(1);
            expect(failures.map(error => (error as Error).message)).toEqual(['JOB_STREAM_INCOMPLETE']);
        } finally {stop.abort(); await subscription.done;}
    });
    test('#987 accepts cursorless snapshots and refuses malformed snapshots through the existing stream error', async () => {
        const access = jobWindowAccess('http://127.0.0.1:4318/jobs/window-fixture/', null, () => {});
        const line = progressLine(access.jobId, 1, 0), events = createJobWindowFixture(access.jobId);
        events.close(1);
        const read = (rows: readonly unknown[], onProgress?: (line: JobProgressLineV3) => void) => {
            const fetcher: typeof fetch = Object.assign(async () => new Response(rows.map(row => JSON.stringify(row) + '\n').join('')),
                {preconnect() {}});
            return jobWindowEvents(access, null, new AbortController().signal, fetcher, undefined, onProgress);
        };
        const observed: JobProgressLineV3[] = [], clear = {...line, progress: null};
        const reader = read([line, clear, events.events[0]], value => observed.push(value));
        expect((await reader.next()).value).toEqual(events.events[0]);
        expect((await reader.next()).done).toBe(true);
        expect(observed).toEqual([line, clear]);
        for (const invalid of [
            {...line, cursor: '1'}, {...line, jobId: 'wrong-job'}, {...line, progress: undefined}, {...line, now: 'invalid'},
            {...line, progress: {...line.progress, at: 'invalid'}}, {...line, progress: {...line.progress, phase: 'invalid'}},
            {...line, progress: {...line.progress, text: 'two\nlines'}}, {...line, progress: {...line.progress, step: {i: 3, n: 2}}},
        ]) await expect(read([invalid]).next()).rejects.toThrow('JOB_STREAM_FAILED');
    });
    test('standalone keeps its persistent stream until the window stops', async () => {
        const h = frontHarness(), stop = new AbortController();
        const requests: AbortSignal[] = [];
        const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
            const request = new Request(new URL(String(input), 'http://127.0.0.1:4318'), init);
            requests.push(request.signal); return (await h.front.fetch(request))!;
        }) as typeof fetch;
        const subscription = startJobWindowEvents({access: jobWindowAccess('http://127.0.0.1:4318/jobs/window-fixture/', null, () => {}),
            signal: stop.signal, fetcher, event: () => {}, refused: error => {throw error;}});
        try {
            await settled(() => requests.length === 1);
            await Bun.sleep(10);
            expect(requests).toHaveLength(1); expect(requests[0]!.aborted).toBe(false);
        } finally {stop.abort(); await subscription.done; h.front.stop();}
        expect(requests[0]!.aborted).toBe(true);
    });
    test('#906 stream notice stays while reconnects fail and clears once a reconnect reader opens with no new event', async () => {
        const source = await readFile(new URL('../web/job-session-mount.ts', import.meta.url), 'utf8');
        const start = source.indexOf('export async function mountJobScreen(');
        const body = source.slice(start).replace('export async function mountJobScreen', 'async function mountJobScreen').replace("await import('./i18n.ts')", 'i18nDouble');
        const run = new Function('environment', `with(environment){${new Bun.Transpiler({loader: 'ts'}).transformSync(body)};return mountJobScreen;}`);
        for (const surface of ['bootstrap', 'rig', 'record'] as const) {
            const originalFetch = globalThis.fetch, originalDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
            let attempts = 0, delivered = 0, down = true, notice: any = null;
            const snapshot = progressLine('window-fixture', 1, 0);
            // jscpd:ignore-start -- isolated #906 reconnect DOM/createJobRigScreen stub setup kept self-contained per reconnect scenario
            const progress: JobProgressLineV3['progress'][] = [];
            const hostChildren: any[] = [];
            const makeNode = (initial = '') => {
                const classes = new Set<string>();
                const el: any = {
                    textContent: initial, title: initial, dataset: {},
                    setAttribute(name: string, value: string) { if (name === "title") this.title = value; }, getAttribute(name: string) { return name === "title" ? this.title : null; },
                    classList: {
                        contains: (name: string) => classes.has(name),
                        toggle: (name: string, force?: boolean) => {
                            const on = force ?? !classes.has(name);
                            if (on) classes.add(name); else classes.delete(name);
                            return on;
                        },
                    },
                    remove() { const idx = hostChildren.indexOf(el); if (idx >= 0) hostChildren.splice(idx, 1); },
                };
                return el;
            };
            const footer = makeNode(surface === 'record' ? 'Not submitted' : surface === 'rig' ? 'Rig 1' : '');
            const header = makeNode(surface === 'rig' ? 'Rig 1' : '');
            const doc = {
                createElement: () => { notice = makeNode(); return notice; },
                getElementById: (id: string) => surface === 'bootstrap' ? null : id === 'message' ? footer : id === 'review-message' ? header : null,
            };
            Object.defineProperty(globalThis, 'document', {configurable: true, writable: true, value: doc});
            globalThis.fetch = (async () => {
                attempts++;
                if (down) {
                    if (attempts === 2) throw new Error('network down');
                    return new Response('unavailable', {status: 503});
                }
                return new Response(new ReadableStream<Uint8Array>({
                    start(controller) {controller.enqueue(new TextEncoder().encode(JSON.stringify(snapshot) + '\n'));},
                }));
            }) as unknown as typeof fetch;
            let stop: (() => void) | undefined;
            try {
                const screen = createJobRigScreen({
                    host: {replaceChildren() {}} as unknown as HTMLElement,
                    pageId: 'page-906', access: {capability: 'cap', headers: () => new Headers()},
                    window: {state: () => ({pending: [], receipt: null, generation: 1, preparing: false, closed: false}), submit: async () => ({ok: false, error: {code: 'JOB_ACT_INVALID', message: 'JOB_ACT_INVALID'}})},
                    routes: display => jobPublicationRoutes(display, 'http://127.0.0.1'),
                    translate: key => key, refusal: jobWindowRefusal,
                    async load() {
                        const host = rigHost()!;
                        host.attach({
                            message(value, error = false, diagnostic) {
                                if (!error) {footer.textContent = value; footer.title = value;}
                                header.textContent = value; header.title = diagnostic ?? value; header.classList.toggle('error', error);
                            },
                        });
                        host.displayed();
                    },
                });
                // jscpd:ignore-end
                if (surface !== 'bootstrap') {
                    const display = fixturePublication(1), pub = display.publication;
                    const prepared = {jobRigScreen: true as const, display, entry: 'http://127.0.0.1' + display.routes.entry, checkpoints: new Set<string>(), ...(surface === 'record' ? {record: {inspection: {display, dispose() {}} as unknown as JobPreparedInspection, forms: new Map(), picture: null}} : {review: {manifest: {id: 'pkg', title: 'Pkg', revision: '1', references: [], checkpoints: [], authoring: []}, reviewedSource: {runtimeVersion: '1'}, sourceHash: pub.source.sourceHash}})} as unknown as import('../web/job-rig-screen.ts').JobRigScreenPrepared;
                    screen.commit(prepared);
                    await screen.painted(prepared, new AbortController().signal);
                    if (surface === 'rig') screen.changed({pending: [], closed: false, preparing: false, displayed: display});
                    else { footer.textContent = 'Not submitted'; footer.title = 'Not submitted'; footer.classList.toggle('error', false); header.textContent = ''; header.classList.toggle('error', false); }
                }
                const environment = {
                    enCatalog, koCatalog, document: doc, sessionStorage: {}, localStorage: {},
                    location: {href: 'http://127.0.0.1/jobs/window-fixture/', origin: 'http://127.0.0.1'},
                    history: {replaceState() {}}, crypto, AbortController, URL,
                    jobWindowAccess: () => jobWindowAccess('http://127.0.0.1/jobs/window-fixture/', null, () => {}),
                    i18nDouble: {onLanguageChange: () => () => {}, t: (key: string) => key},
                    t: (key: string) => key, createJobFormHelpers: () => ({}), createJobFormDrafts: () => ({saveDraft() {}}),
                    createJobWindowTransport: () => ({}),
                    createJobRigScreen: () => ({...screen, waiting: async () => {},
                        progress(value: JobProgressLineV3['progress']) {progress.push(value);screen.progress(value);}}),
                    createJobWindow: () => ({stop() {}, state: () => ({}), event() { delivered++; }}),
                    startJobWindowEvents, assertJobAskSource() {}, jobPublicationRoutes,
                    jobWindowRefusal, globalThis: {addEventListener() {}, removeEventListener() {}},
                };
                stop = await run(environment)({
                    prepend(node: any) { if (!hostChildren.includes(node)) hostChildren.unshift(node); },
                    querySelectorAll: () => [],
                });
                for (const expectedAttempt of [1, 2, 3]) {
                    await settled(() => attempts >= expectedAttempt);
                    if (surface === 'bootstrap') {
                        expect(hostChildren).toHaveLength(1);
                        expect(notice.textContent).toBe('JOB_STREAM_FAILED');
                        expect(notice.title).toBe('JOB_STREAM_FAILED');
                    } else {
                        expect(footer.textContent).toBe(surface === 'record' ? 'Not submitted' : 'Rig 1');
                        expect(footer.title).toBe(footer.textContent);
                        expect(footer.classList.contains('error')).toBe(false);
                        expect(header.textContent).toBe('JOB_STREAM_FAILED');
                        expect(header.classList.contains('error')).toBe(true);
                    }
                }
                down = false;
                const beforeRestore = attempts;
                await settled(() => attempts > beforeRestore && progress.length > 0);
                expect(delivered).toBe(0);
                expect(progress).toEqual([snapshot.progress]);
                if (surface === 'bootstrap') {
                    expect(hostChildren).toHaveLength(0);
                    expect(notice.textContent).toBe('');
                    expect(notice.title).toBe('');
                } else if (surface === 'rig') {
                    expect(footer.textContent).toBe('Rig 1');
                    expect(footer.classList.contains('error')).toBe(false);
                    expect(header.textContent).toBe('Rig 1');
                    expect(header.classList.contains('error')).toBe(false);
                } else {
                    expect(footer.textContent).toBe('Not submitted');
                    expect(footer.classList.contains('error')).toBe(false);
                    expect(header.textContent).toBe('');
                    expect(header.classList.contains('error')).toBe(false);
                }
            } finally {
                stop?.();
                setRigHost(null);
                globalThis.fetch = originalFetch;
                if (originalDoc) Object.defineProperty(globalThis, 'document', originalDoc);
                else delete (globalThis as {document?: unknown}).document;
            }
        }
    }, 10_000);
    test('#906 reconnect never clears a non-stream notice from a transaction error or submit refusal', async () => {
        const source = await readFile(new URL('../web/job-session-mount.ts', import.meta.url), 'utf8');
        const start = source.indexOf('export async function mountJobScreen(');
        const body = source.slice(start).replace('export async function mountJobScreen', 'async function mountJobScreen').replace("await import('./i18n.ts')", 'i18nDouble');
        const run = new Function('environment', `with(environment){${new Bun.Transpiler({loader: 'ts'}).transformSync(body)};return mountJobScreen;}`);
        for (const kind of ['bootstrap-tx-during', 'bootstrap-tx-before', 'rig-tx', 'record-tx', 'submit-during', 'submit-before'] as const) {
            const originalFetch = globalThis.fetch, originalDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
            // jscpd:ignore-start -- isolated #906 non-stream notice DOM/createJobRigScreen stub setup kept self-contained per transaction scenario
            let attempts = 0, down = true, notice: any = null, adapter: any = null;
            const hostChildren: any[] = [];
            const makeNode = (initial = '') => {
                const classes = new Set<string>();
                const el: any = {
                    textContent: initial, title: initial, dataset: {},
                    setAttribute(name: string, value: string) { if (name === "title") this.title = value; }, getAttribute(name: string) { return name === "title" ? this.title : null; },
                    classList: {
                        contains: (name: string) => classes.has(name),
                        toggle: (name: string, force?: boolean) => {
                            const on = force ?? !classes.has(name);
                            if (on) classes.add(name); else classes.delete(name);
                            return on;
                        },
                    },
                    remove() { const idx = hostChildren.indexOf(el); if (idx >= 0) hostChildren.splice(idx, 1); },
                };
                return el;
            };
            const isBootstrap = kind.startsWith('bootstrap');
            const footer = makeNode('Publication 1'), header = makeNode('Publication 1');
            const doc = {
                createElement: () => { notice = makeNode(); return notice; },
                getElementById: (id: string) => isBootstrap ? null : id === 'message' ? footer : id === 'review-message' ? header : null,
            };
            Object.defineProperty(globalThis, 'document', {configurable: true, writable: true, value: doc});
            let gate!: () => void;
            const firstAttemptHold = new Promise<void>(resolve => { gate = resolve; });
            globalThis.fetch = (async () => {
                attempts++;
                if (attempts === 1 && (kind === 'bootstrap-tx-before' || kind === 'submit-before')) await firstAttemptHold;
                if (down) return new Response('unavailable', {status: 503});
                return new Response(new ReadableStream<Uint8Array>({start() {}}));
            }) as unknown as typeof fetch;
            let stop: (() => void) | undefined;
            try {
                const screen = createJobRigScreen({
                    host: {replaceChildren() {}} as unknown as HTMLElement,
                    pageId: 'page-906', access: {capability: 'cap', headers: () => new Headers()},
                    window: {state: () => ({pending: [], receipt: null, generation: 1, preparing: false, closed: false}), submit: async () => ({ok: false, error: {code: 'JOB_ACT_INVALID', message: 'JOB_ACT_INVALID'}})},
                    routes: display => jobPublicationRoutes(display, 'http://127.0.0.1'),
                    translate: key => key, refusal: jobWindowRefusal,
                    async load() {
                        const host = rigHost()!;
                        host.attach({
                            message(value, error = false, diagnostic) {
                                if (!error) {footer.textContent = value; footer.title = value;}
                                header.textContent = value; header.title = diagnostic ?? value; header.classList.toggle('error', error);
                            },
                        });
                        host.displayed();
                    },
                });
                const display = fixturePublication(1), pub = display.publication;
                // jscpd:ignore-end
                if (!isBootstrap) {
                    const prepared = {jobRigScreen: true as const, display, entry: 'http://127.0.0.1' + display.routes.entry, checkpoints: new Set<string>(), ...(kind === 'record-tx' ? {record: {inspection: {display, dispose() {}} as unknown as JobPreparedInspection, forms: new Map(), picture: null}} : {review: {manifest: {id: 'pkg', title: 'Pkg', revision: '1', references: [], checkpoints: [], authoring: []}, reviewedSource: {runtimeVersion: '1'}, sourceHash: pub.source.sourceHash}})} as unknown as import('../web/job-rig-screen.ts').JobRigScreenPrepared;
                    screen.commit(prepared);
                    await screen.painted(prepared, new AbortController().signal);
                    screen.changed({pending: [], closed: false, preparing: false, displayed: display});
                }
                const environment = {
                    enCatalog, koCatalog, document: doc, sessionStorage: {}, localStorage: {},
                    location: {href: 'http://127.0.0.1/jobs/window-fixture/', origin: 'http://127.0.0.1'},
                    history: {replaceState() {}}, crypto, AbortController, URL,
                    jobWindowAccess: () => jobWindowAccess('http://127.0.0.1/jobs/window-fixture/#cap=' + 'a'.repeat(64), null, () => {}),
                    i18nDouble: {onLanguageChange: () => () => {}, t: (key: string) => key},
                    t: (key: string) => key, createJobFormHelpers: () => ({}), createJobFormDrafts: () => ({saveDraft() {}}),
                    createJobWindowTransport: () => ({}),
                    createJobRigScreen: () => ({...screen, waiting: async () => {}}),
                    createJobWindow: (options: any) => { adapter = options.adapter; return {stop() {}, state: () => ({}), event() {}}; },
                    startJobWindowEvents, assertJobAskSource() {}, jobPublicationRoutes,
                    jobWindowRefusal, globalThis: {addEventListener() {}, removeEventListener() {}},
                };
                stop = await run(environment)({
                    prepend(node: any) { if (!hostChildren.includes(node)) hostChildren.unshift(node); },
                    querySelectorAll: () => [],
                });
                if (kind === 'bootstrap-tx-before') {
                    adapter.changed({error: new Error('JOB_CAPABILITY_REQUIRED')});
                    expect(notice.title).toBe('JOB_CAPABILITY_REQUIRED');
                    gate();
                    await settled(() => attempts >= 1 && notice.title === 'JOB_STREAM_FAILED');
                } else if (kind === 'submit-before') {
                    header.textContent = 'Review was not submitted: stale';
                    header.title = 'JOB_ACT_SOURCE_STALE · client: submission';
                    header.classList.toggle('error', true);
                    gate();
                    await settled(() => attempts >= 1 && header.textContent === 'JOB_STREAM_FAILED');
                } else {
                    await settled(() => attempts >= 1);
                    if (kind === 'bootstrap-tx-during') {
                        adapter.changed({error: new Error('JOB_CAPABILITY_REQUIRED')});
                    } else if (kind === 'rig-tx') {
                        adapter.changed({pending: [], closed: false, error: 'JOB_VISUAL_UNAVAILABLE', errorOrigin: 'client: prepare'});
                    } else if (kind === 'record-tx') {
                        adapter.changed({pending: [], closed: false, error: 'JOB_CAPABILITY_REQUIRED'});
                    } else if (kind === 'submit-during') {
                        header.textContent = 'Review was not submitted: stale';
                        header.title = 'JOB_ACT_SOURCE_STALE · client: submission';
                        header.classList.toggle('error', true);
                    }
                }
                down = false;
                const beforeRestore = attempts;
                await settled(() => attempts > beforeRestore);
                await Bun.sleep(10);
                if (isBootstrap) {
                    expect(hostChildren).toHaveLength(1);
                    expect(notice.title).toBe('JOB_CAPABILITY_REQUIRED');
                    expect(notice.textContent).toBe(jobWindowRefusal(new Error('JOB_CAPABILITY_REQUIRED')));
                } else if (kind === 'rig-tx') {
                    expect(header.textContent).toContain('job.failed');
                    expect(footer.classList.contains('error')).toBe(false);
                    expect(header.classList.contains('error')).toBe(true);
                } else if (kind === 'record-tx') {
                    expect(header.textContent).toBe(jobWindowRefusal('JOB_CAPABILITY_REQUIRED'));
                    expect(footer.classList.contains('error')).toBe(false);
                    expect(header.classList.contains('error')).toBe(true);
                } else {
                    expect(footer.title).toBe(footer.textContent);
                    expect(footer.classList.contains('error')).toBe(false);
                    expect(header.title).toBe('JOB_ACT_SOURCE_STALE · client: submission');
                    expect(header.textContent).toBe('Review was not submitted: stale');
                    expect(header.classList.contains('error')).toBe(true);
                }
            } finally {
                stop?.();
                setRigHost(null);
                globalThis.fetch = originalFetch;
                if (originalDoc) Object.defineProperty(globalThis, 'document', originalDoc);
                else delete (globalThis as {document?: unknown}).document;
            }
        }
    }, 10_000);
    test('#941 uncatalogued errors log once with [job-window], fallback code and the Error instance across bootstrap report, mounted rig/record screen and formFor submit', async () => {
        const source = await readFile(new URL('../web/job-session-mount.ts', import.meta.url), 'utf8');
        const start = source.indexOf('export async function mountJobScreen(');
        const body = source.slice(start).replace('export async function mountJobScreen', 'async function mountJobScreen').replace("await import('./i18n.ts')", 'i18nDouble');
        const run = new Function('environment', `with(environment){${new Bun.Transpiler({loader: 'ts'}).transformSync(body)};return mountJobScreen;}`);
        const originalError = console.error;
        const calls: unknown[][] = [];
        console.error = (...args: unknown[]) => { calls.push(args); };
        try {
            for (const surface of ['bootstrap', 'rig', 'record'] as const) {
                const originalDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
                let notice: any = null;
                const hostChildren: any[] = [];
                const makeNode = (initial = '') => {
                    const classes = new Set<string>();
                    const el: any = {
                        textContent: initial, title: initial, dataset: {},
                        setAttribute(name: string, value: string) { if (name === "title") this.title = value; }, getAttribute(name: string) { return name === "title" ? this.title : null; },
                        classList: {
                            contains: (name: string) => classes.has(name),
                            toggle: (name: string, force?: boolean) => {
                                const on = force ?? !classes.has(name);
                                if (on) classes.add(name); else classes.delete(name);
                                return on;
                            },
                        },
                        remove() { const idx = hostChildren.indexOf(el); if (idx >= 0) hostChildren.splice(idx, 1); },
                    };
                    return el;
                };
                const footer = makeNode('Publication 1'), header = makeNode('Publication 1');
                const doc = {
                    createElement: () => { notice = makeNode(); return notice; },
                    getElementById: (id: string) => surface === 'bootstrap' ? null : id === 'message' ? footer : id === 'review-message' ? header : null,
                };
                Object.defineProperty(globalThis, 'document', {configurable: true, writable: true, value: doc});
                const fixture = createJobWindowFixture();
                let nextPrepareError: Error | null = null;
                let stop: (() => void) | undefined;
                try {
                    const screen = createJobRigScreen({
                        host: {replaceChildren() {}} as unknown as HTMLElement,
                        pageId: 'page-941', access: {capability: 'cap', headers: () => new Headers()},
                        window: {state: () => ({pending: [], receipt: null, generation: 1, preparing: false, closed: false}), submit: async () => ({ok: false, error: {code: 'JOB_ACT_INVALID', message: 'JOB_ACT_INVALID'}})},
                        routes: display => jobPublicationRoutes(display, 'http://127.0.0.1'),
                        translate: key => key, refusal: jobWindowRefusal,
                        async load() {
                            const host = rigHost()!;
                            host.attach({
                                message(value, error = false, diagnostic) {
                                    if (!error) {footer.textContent = value; footer.title = value;}
                                    header.textContent = value; header.title = diagnostic ?? value; header.classList.toggle('error', error);
                                },
                            });
                            host.displayed();
                        },
                    });
                    const display1 = fixturePublication(1), pub1 = display1.publication;
                    if (surface !== 'bootstrap') {
                        const prepared = {jobRigScreen: true as const, display: display1, entry: 'http://127.0.0.1' + display1.routes.entry, checkpoints: new Set<string>(), ...(surface === 'record' ? {record: {inspection: {display: display1, dispose() {}} as unknown as JobPreparedInspection, forms: new Map(), picture: null}} : {review: {manifest: {id: 'pkg', title: 'Pkg', revision: '1', references: [], checkpoints: [], authoring: []}, reviewedSource: {runtimeVersion: '1'}, sourceHash: pub1.source.sourceHash}})} as unknown as import('../web/job-rig-screen.ts').JobRigScreenPrepared;
                        screen.commit(prepared);
                        await screen.painted(prepared, new AbortController().signal);
                        screen.changed({pending: [], closed: false, preparing: false, displayed: display1});
                    }
                    let activeWindow: ReturnType<typeof createJobWindow> | undefined;
                    const request = (reqBody: unknown) => new Request('http://127.0.0.1:4318/jobs/window-fixture/ui/displayed', {
                        method: 'POST', headers: {'content-type': 'application/json', origin: 'http://127.0.0.1:4318'},
                        body: JSON.stringify(reqBody),
                    });
                    const transport = {
                        readPublication: (publicationId: string) => fixture.ports.readPublication(fixture.jobId, publicationId),
                        acknowledge: (reqBody: unknown) => fixture.ports.ackDisplayed(fixture.jobId, request(reqBody)),
                        submit: (reqBody: unknown) => fixture.ports.commitUIAct(fixture.jobId, request(reqBody)),
                    };
                    const environment = {
                        enCatalog, koCatalog, document: doc, sessionStorage: {}, localStorage: {},
                        location: {href: 'http://127.0.0.1/jobs/window-fixture/', origin: 'http://127.0.0.1'},
                        history: {replaceState() {}}, crypto, AbortController, URL,
                        jobWindowAccess: () => jobWindowAccess('http://127.0.0.1/jobs/window-fixture/#cap=' + 'a'.repeat(64), null, () => {}),
                        i18nDouble: {onLanguageChange: () => () => {}, t: (key: string) => key},
                        t, createJobFormHelpers: () => ({}), createJobFormDrafts: () => ({saveDraft() {}}),
                        createJobWindowTransport: () => transport,
                        createJobRigScreen: () => ({
                            ...screen, waiting: async () => {},
                            async prepare() { if (nextPrepareError) throw nextPrepareError; return null; },
                        }),
                        createJobWindow: (opts: any) => { activeWindow = createJobWindow(opts); return activeWindow; },
                        startJobWindowEvents: () => ({done: Promise.resolve()}),
                        assertJobAskSource() {}, jobPublicationRoutes,
                        jobWindowRefusal, globalThis: {addEventListener() {}, removeEventListener() {}},
                    };
                    stop = await run(environment)({
                        prepend(node: any) { if (!hostChildren.includes(node)) hostChildren.unshift(node); },
                        querySelectorAll: () => [],
                    });

                    calls.length = 0;
                    const uncatalogued = new TypeError('boom-' + surface);
                    nextPrepareError = uncatalogued;
                    const display2 = fixturePublication(2);
                    fixture.publish(display2);
                    activeWindow!.event(fixture.events.at(-1)!);
                    await activeWindow!.settled();

                    expect(activeWindow!.state().error).toBe('boom-' + surface);
                    expect(activeWindow!.state().failure).toBe(uncatalogued);
                    expect(calls).toEqual([['[job-window]', 'JOB_WINDOW_FAILED', uncatalogued]]);
                    expect((calls[0]![2] as Error).name).toBe('TypeError');
                    expect((calls[0]![2] as Error).message).toBe('boom-' + surface);
                    expect(typeof (calls[0]![2] as Error).stack).toBe('string');
                    if (surface === 'bootstrap') {
                        expect(notice.textContent).toBe(t('JOB_WINDOW_FAILED'));
                        expect(notice.title).toBe('JOB_WINDOW_FAILED');
                    } else if (surface === 'rig') {
                        expect(header.textContent).toBe('job.failed · ' + t('JOB_WINDOW_FAILED'));
                    } else {
                        expect(header.textContent).toBe(t('JOB_WINDOW_FAILED'));
                    }

                    calls.length = 0;
                    nextPrepareError = new Error('JOB_CAPABILITY_REQUIRED');
                    const display3 = fixturePublication(3);
                    fixture.publish(display3);
                    activeWindow!.event(fixture.events.at(-1)!);
                    await activeWindow!.settled();
                    expect(calls).toEqual([]);
                    if (surface === 'bootstrap') {
                        expect(notice.textContent).toBe(t('JOB_CAPABILITY_REQUIRED'));
                        expect(notice.title).toBe('JOB_CAPABILITY_REQUIRED');
                    } else if (surface === 'rig') {
                        expect(header.textContent).toBe('job.failed · ' + t('JOB_CAPABILITY_REQUIRED'));
                    } else {
                        expect(header.textContent).toBe(t('JOB_CAPABILITY_REQUIRED'));
                    }
                } finally {
                    stop?.();
                    setRigHost(null);
                    if (originalDoc) Object.defineProperty(globalThis, 'document', originalDoc);
                    else delete (globalThis as {document?: unknown}).document;
                }
            }

            // #1229 / #1230: all formFor kinds are disabled; verify refusal on signoff, checkpoint and interview-picks plus submission fallback formatting.
            const display = fixturePublication(1);
            const act = fixtureAct('interview-picks');
            Object.assign(display, {publication: {...display.publication, source: act.source}});
            const ask: PendingAskV3 = {
                askId: act.askId, publicationId: display.publication.publicationId,
                source: act.source, status: 'pending',
                subject: {kind: 'interview-picks', questionId: 'framing', setId: 'set-1'},
            };
            const makeEl = (tag: string, key?: string): any => ({
                tagName: tag.toUpperCase(), dataset: key ? {jobText: key} : {}, textContent: key ? t(key) : '',
                title: '', value: '', checked: true, type: '', name: '', htmlFor: '', id: '', hidden: false,
                disabled: false, classList: {add() {}, toggle() {}}, style: {},
                setAttribute() {}, removeAttribute() {}, getAttribute() { return null; }, addEventListener() {}, dispatchEvent() { return true; },
                reportValidity() { return true; }, append() {}, prepend() {}, replaceChildren() {},
                querySelector() { return null; }, querySelectorAll() { return []; }, children: [],
            });
            const helpers = prepareJobForms.helpers(makeEl, t);
            const inspection = {display, metadata: {}} as unknown as JobPreparedInspection;
            const formDeps = {
                node: makeEl, translate: t,
                helpers: {...helpers, assertJobAskSource() {}},
                draftStorage: () => ({getItem: () => null}),
                localDraftKey: () => 'draft', saveDraft() {},
                access: {capability: 'cap'}, pageId: 'page-941',
                window: {
                    state: () => ({
                        receipt: {publicationId: display.publication.publicationId, pageId: 'page-941', displayedNonce: 'nonce'},
                        preparing: false, closed: false, generation: 1, pending: [ask],
                    }),
                    submit: async () => ({ok: false as const, error: {code: 'JOB_ACT_INVALID' as const, message: 'JOB_ACT_INVALID'}}),
                },
            };
            for (const disabledSubject of [
                {kind: 'signoff' as const, stage: 'plan-approved' as const},
                {kind: 'checkpoint' as const, checkpointId: 'silhouette'},
                ask.subject,
            ]) {
                expect(() => prepareJobForms.formFor({...ask, subject: disabledSubject}, inspection, formDeps)).toThrow('JOB_ACT_KIND_DISABLED');
            }
            const submitFailure = new RangeError('boom-submit');
            calls.length = 0;
            expect(jobWindowRefusal(submitFailure, 'JOB_ACT_INVALID')).toBe(t('JOB_ACT_INVALID'));
            expect(calls).toEqual([['[job-window]', 'JOB_ACT_INVALID', submitFailure]]);
            expect((calls[0]![2] as Error).name).toBe('RangeError');
            expect((calls[0]![2] as Error).message).toBe('boom-submit');
            expect(jobSubmissionRefusal(submitFailure)).toMatchObject({
                code: 'JOB_ACT_INVALID',
                text: t('Review was not submitted: {0}', [t('job.submit.refused')]),
            });

            calls.length = 0;
            const movedFailure = new Error('JOB_RECORD_MOVED');
            expect(jobWindowRefusal(movedFailure, 'JOB_ACT_INVALID')).toBe(t('JOB_RECORD_MOVED'));
            expect(calls).toEqual([]);
            expect(jobSubmissionRefusal(movedFailure).title).toContain('JOB_RECORD_MOVED');
        } finally {
            console.error = originalError;
        }
    });
});
