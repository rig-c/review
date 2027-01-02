import {afterEach, expect, test} from 'bun:test';
import type {DisplayPublicationV3} from '../src/job-contract.ts';
import {prepareJobInspection} from '../web/job-session-inspection.ts';

const ORIGIN = 'http://127.0.0.1:4321';
const PUB_ID = 'pub-1';
const INSTANCE_KEY = 'a'.repeat(64);
const SOURCE_HASH = 'b'.repeat(64);
const MODEL_HASH = 'c'.repeat(64);
const ENTRY = `/jobs/job-1/publications/${PUB_ID}/instances/${INSTANCE_KEY}/`;

function makeDisplay(overrides: Record<string, unknown> = {}): DisplayPublicationV3 {
    return {
        routes: {
            entry: ENTRY,
            apiBase: `${ENTRY}api/`,
            assetsBase: `${ENTRY}assets/`,
        },
        publication: {
            publicationId: PUB_ID,
            previousPublicationId: null,
            generation: 1,
            instanceKey: INSTANCE_KEY,
            source: {
                subject: 'rig-review',
                sourceHash: SOURCE_HASH,
                package: {id: 'pkg-1', revision: 'rev-1'},
                model: {path: 'build/skeleton.model.json', sha256: MODEL_HASH},
                ...overrides,
            },
        },
    } as unknown as DisplayPublicationV3;
}

function makeRecordDisplay(): DisplayPublicationV3 {
    return {
        routes: {
            entry: ENTRY,
            apiBase: `${ENTRY}api/`,
            assetsBase: `${ENTRY}assets/`,
        },
        publication: {
            publicationId: PUB_ID,
            previousPublicationId: null,
            generation: 1,
            instanceKey: INSTANCE_KEY,
            source: {
                subject: 'plan',
                sourceHash: SOURCE_HASH,
                projectHash: 'd'.repeat(64),
                record: {path: 'project.json', sha256: 'd'.repeat(64)},
                plan: {steps: [{id: 'step-1', hash: 'e'.repeat(64)}]},
                files: [{path: 'project.json', sha256: 'd'.repeat(64)}],
            },
        },
    } as unknown as DisplayPublicationV3;
}

function makeMetadata(overrides: Record<string, unknown> = {}) {
    return {
        manifest: {
            id: 'pkg-1',
            revision: 'rev-1',
            model: 'build/skeleton.model.json',
            references: [],
        },
        reviewedSource: {
            packageRevision: 'rev-1',
            rig: {path: 'build/skeleton.model.json', sha256: MODEL_HASH},
        },
        sourceHash: SOURCE_HASH,
        capabilities: {playback: true},
        feedbackCatalog: {slots: []},
        ...overrides,
    };
}

interface EnvOptions {
    onVideoLoad?: (index: number) => void;
    onRevoke?: (url: string) => void;
}

interface EnvState {
    revoked: string[];
    created: string[];
    videos: {paused: number; removed: string[]; loaded: number}[];
    canvasCalls: string[];
    clearCount: number;
    restore(): void;
}

const activeRestores: (() => void)[] = [];
afterEach(() => {
    while (activeRestores.length) activeRestores.pop()!();
});

function installDomEnv(
    handler: (url: string) => Response | Promise<Response>,
    options: EnvOptions = {},
): EnvState {
    const saved = {
        location: globalThis.location,
        fetch: globalThis.fetch,
        document: globalThis.document,
        Image: globalThis.Image,
        getComputedStyle: globalThis.getComputedStyle,
        createObjectURL: URL.createObjectURL,
        revokeObjectURL: URL.revokeObjectURL,
    };
    const revoked: string[] = [];
    const created: string[] = [];
    const videos: {paused: number; removed: string[]; loaded: number}[] = [];
    const canvasCalls: string[] = [];
    let clearCount = 0;
    let urlCounter = 0;

    Object.defineProperty(globalThis, 'location', {value: {origin: ORIGIN}, configurable: true, writable: true});
    Object.defineProperty(globalThis, 'fetch', {
        value: async (input: RequestInfo | URL) => handler(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url),
        configurable: true,
        writable: true,
    });
    Object.defineProperty(globalThis, 'getComputedStyle', {
        value: () => ({getPropertyValue: () => '#ffffff'}),
        configurable: true,
        writable: true,
    });
    URL.createObjectURL = () => {
        const id = `blob:wave-b-${++urlCounter}`;
        created.push(id);
        return id;
    };
    URL.revokeObjectURL = (url: string) => {
        revoked.push(url);
        options.onRevoke?.(url);
    };

    Object.defineProperty(globalThis, 'Image', {
        value: class MockImage {
            src = '';
            alt = '';
            naturalWidth = 16;
            naturalHeight = 16;
            async decode() {}
        },
        configurable: true,
        writable: true,
    });

    Object.defineProperty(globalThis, 'document', {
        value: {
            documentElement: {},
            createElement(tag: string) {
                if (tag === 'canvas') {
                    const context = {
                        fillStyle: '',
                        clearRect: () => {
                            clearCount++;
                            canvasCalls.length = 0;
                            canvasCalls.push('clear');
                        },
                        beginPath: () => { canvasCalls.push('begin'); },
                        arc: (x: number, y: number) => { canvasCalls.push(`arc:${x},${y}`); },
                        fill: () => { canvasCalls.push('fill'); },
                        fillText: (label: string) => { canvasCalls.push(`text:${label}`); },
                    };
                    return {width: 0, height: 0, getContext: () => context};
                }
                if (tag === 'video') {
                    const index = videos.length;
                    const record = {paused: 0, removed: [] as string[], loaded: 0};
                    videos.push(record);
                    const listeners = new Map<string, Set<() => void>>();
                    const video = {
                        preload: '',
                        muted: false,
                        playsInline: false,
                        duration: 2,
                        videoWidth: 32,
                        videoHeight: 32,
                        readyState: 4,
                        seeking: false,
                        currentTime: 0,
                        addEventListener(name: string, fn: () => void) {
                            let set = listeners.get(name);
                            if (!set) listeners.set(name, set = new Set());
                            set.add(fn);
                        },
                        removeEventListener(name: string, fn: () => void) {
                            listeners.get(name)?.delete(fn);
                        },
                        pause() { record.paused++; },
                        removeAttribute(name: string) { record.removed.push(name); },
                        load() {
                            record.loaded++;
                            options.onVideoLoad?.(index);
                        },
                        set src(_value: string) {
                            queueMicrotask(() => {
                                for (const fn of [...(listeners.get('loadeddata') ?? [])]) fn();
                            });
                        },
                    };
                    return video;
                }
                return {id: ''};
            },
        },
        configurable: true,
        writable: true,
    });

    const restore = () => {
        Object.defineProperty(globalThis, 'location', {value: saved.location, configurable: true, writable: true});
        Object.defineProperty(globalThis, 'fetch', {value: saved.fetch, configurable: true, writable: true});
        Object.defineProperty(globalThis, 'document', {value: saved.document, configurable: true, writable: true});
        Object.defineProperty(globalThis, 'Image', {value: saved.Image, configurable: true, writable: true});
        Object.defineProperty(globalThis, 'getComputedStyle', {value: saved.getComputedStyle, configurable: true, writable: true});
        URL.createObjectURL = saved.createObjectURL;
        URL.revokeObjectURL = saved.revokeObjectURL;
    };
    activeRestores.push(restore);
    return {
        revoked,
        created,
        videos,
        canvasCalls,
        get clearCount() { return clearCount; },
        restore,
    };
}

function jsonResponse(value: unknown): Response {
    return new Response(JSON.stringify(value), {status: 200, headers: {'Content-Type': 'application/json'}});
}

async function sha256Hex(text: string): Promise<string> {
    const bytes = new TextEncoder().encode(text);
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return [...new Uint8Array(digest)].map(v => v.toString(16).padStart(2, '0')).join('');
}

test('malformed metadata payloads and missing capabilities refuse with JOB_DISPLAY_MISMATCH', async () => {
    const payloads: unknown[] = [
        null,
        [],
        'invalid',
        42,
        makeMetadata({capabilities: undefined}),
        makeMetadata({capabilities: null}),
        makeMetadata({capabilities: []}),
        makeMetadata({capabilities: 'yes'}),
        makeMetadata({manifest: 'not-an-object'}),
        makeMetadata({reviewedSource: []}),
    ];
    for (const payload of payloads) {
        installDomEnv(() => jsonResponse(payload));
        await expect(prepareJobInspection(makeDisplay(), new AbortController().signal, true)).rejects.toThrow('JOB_DISPLAY_MISMATCH');
        activeRestores.pop()!();
    }
});

test('record metadata without own manifest or reviewedSource does not trigger recordRig', async () => {
    const display = makeRecordDisplay();
    installDomEnv(() => jsonResponse({
        recordSource: display.publication.source,
        sourceHash: SOURCE_HASH,
        capabilities: {playback: false},
        feedbackCatalog: {slots: []},
    }));
    const prepared = await prepareJobInspection(display, new AbortController().signal, true);
    expect(prepared.metadata.manifest).toBeUndefined();
    prepared.dispose();
});

test('already-aborted signal rejects with JOB_PRELOAD_CANCELLED even after cached review fetch resolves', async () => {
    const controller = new AbortController();
    installDomEnv(() => jsonResponse(makeMetadata()));
    const prepared = await prepareJobInspection(makeDisplay(), controller.signal, true);
    prepared.dispose();
    controller.abort();
    await expect(prepareJobInspection(makeDisplay(), controller.signal, true)).rejects.toThrow('JOB_PRELOAD_CANCELLED');
});

test('empty-string referenceHash fails closed instead of bypassing digest verification', async () => {
    const poseJson = JSON.stringify({
        schema: 'rig-review-pose/1',
        coordinateSystem: 'image-pixels-y-down',
        width: 32,
        height: 32,
        joints: [{id: 'root', x: 1, y: 2}],
    });
    const metadata = makeMetadata({
        manifest: {
            id: 'pkg-1',
            revision: 'rev-1',
            references: [{id: 'pose-1', label: 'Pose', type: 'pose', path: 'pose.json'}],
        },
        referenceHashes: {'pose-1': ''},
    });
    installDomEnv(url => url.endsWith('/api/review') ? jsonResponse(metadata) : new Response(poseJson));
    await expect(prepareJobInspection(makeDisplay(), new AbortController().signal, true)).rejects.toThrow('JOB_SOURCE_MISMATCH');
});

test('inherited referenceHashes prototype keys are ignored and not read as digests', async () => {
    const poseJson = JSON.stringify({
        schema: 'rig-review-pose/1',
        coordinateSystem: 'image-pixels-y-down',
        width: 32,
        height: 32,
        joints: [{id: 'root', x: 1, y: 2}],
    });
    const metadata = makeMetadata({
        manifest: {
            id: 'pkg-1',
            revision: 'rev-1',
            references: [{id: 'toString', label: 'Pose', type: 'pose', path: 'pose.json'}],
        },
        referenceHashes: {},
    });
    installDomEnv(url => url.endsWith('/api/review') ? jsonResponse(metadata) : new Response(poseJson));
    const prepared = await prepareJobInspection(makeDisplay(), new AbortController().signal, true);
    expect(prepared.references).toHaveLength(1);
    prepared.dispose();
});

test('dispose runs every video and object URL cleanup even when an earlier video load throws, and stays idempotent', async () => {
    const videoBytes = new Uint8Array([1, 2, 3, 4]);
    const videoHash = await sha256Hex('\x01\x02\x03\x04');
    const metadata = makeMetadata({
        manifest: {
            id: 'pkg-1',
            revision: 'rev-1',
            references: [
                {id: 'v1', label: 'Video 1', type: 'video', path: 'v1.mp4'},
                {id: 'v2', label: 'Video 2', type: 'video', path: 'v2.mp4'},
            ],
        },
        referenceHashes: {v1: videoHash, v2: videoHash},
    });
    const env = installDomEnv(
        url => url.endsWith('/api/review') ? jsonResponse(metadata) : new Response(videoBytes),
        {
            onVideoLoad(index) {
                if (index === 0) throw new Error('VIDEO_LOAD_BOOM');
            },
        },
    );
    const prepared = await prepareJobInspection(makeDisplay(), new AbortController().signal, true);
    expect(env.created).toHaveLength(2);
    expect(() => prepared.dispose()).toThrow('VIDEO_LOAD_BOOM');
    expect(env.videos[0]!.paused).toBe(1);
    expect(env.videos[0]!.removed).toEqual(['src']);
    expect(env.videos[1]!.paused).toBe(1);
    expect(env.videos[1]!.removed).toEqual(['src']);
    expect(env.videos[1]!.loaded).toBe(1);
    expect(env.revoked).toEqual(env.created);
    // Second dispose is a no-op and does not re-throw or double-revoke.
    prepared.dispose();
    expect(env.revoked).toEqual(env.created);
});

test('dispose aggregates multiple cleanup errors without skipping URL revocation', async () => {
    const videoBytes = new Uint8Array([1, 2, 3, 4]);
    const videoHash = await sha256Hex('\x01\x02\x03\x04');
    const metadata = makeMetadata({
        manifest: {
            id: 'pkg-1',
            revision: 'rev-1',
            references: [{id: 'v1', label: 'Video 1', type: 'video', path: 'v1.mp4'}],
        },
        referenceHashes: {v1: videoHash},
    });
    const env = installDomEnv(
        url => url.endsWith('/api/review') ? jsonResponse(metadata) : new Response(videoBytes),
        {
            onVideoLoad() { throw new Error('LOAD_ERR'); },
            onRevoke() { throw new Error('REVOKE_ERR'); },
        },
    );
    const prepared = await prepareJobInspection(makeDisplay(), new AbortController().signal, true);
    let caught: unknown;
    try {
        prepared.dispose();
    } catch (error) {
        caught = error;
    }
    expect(caught).toBeInstanceOf(AggregateError);
    expect((caught as AggregateError).message).toBe('JOB_DISPOSE_FAILED');
    expect((caught as AggregateError).errors).toHaveLength(2);
    expect(env.revoked).toEqual(env.created);
});

test('preload failure is preserved when dispose throws during catch cleanup', async () => {
    const videoBytes = new Uint8Array([1, 2, 3, 4]);
    const videoHash = await sha256Hex('\x01\x02\x03\x04');
    const metadata = makeMetadata({
        manifest: {
            id: 'pkg-1',
            revision: 'rev-1',
            references: [
                {id: 'v1', label: 'Video 1', type: 'video', path: 'v1.mp4'},
                {id: 'img-bad', label: 'Bad', type: 'image', path: 'missing.png'},
            ],
        },
        referenceHashes: {v1: videoHash, 'img-bad': 'f'.repeat(64)},
    });
    const env = installDomEnv(
        url => {
            if (url.endsWith('/api/review')) return jsonResponse(metadata);
            if (url.endsWith('v1.mp4')) return new Response(videoBytes);
            return new Response('wrong-bytes');
        },
        {
            onVideoLoad() { throw new Error('DISPOSE_BOOM'); },
        },
    );
    await expect(prepareJobInspection(makeDisplay(), new AbortController().signal, true)).rejects.toThrow('JOB_SOURCE_MISMATCH');
    expect(env.revoked).toEqual(env.created);
});

test('checkpointEvidence rejects non-array source list, missing tiles, and sparse tiles with CHECKPOINT_EVIDENCE_INVALID', async () => {
    const badSources = [
        {checkpointEvidence: 'bad'},
        {checkpointEvidence: [{schema: 'rig-review-checkpoint-evidence/1', checkpointId: 'cp-1', planStepId: 'step-1', table: {path: 't.json', sha256: '1'.repeat(64)}, routesText: 'r', recommendationText: 'rec'}]},
        {checkpointEvidence: [{schema: 'rig-review-checkpoint-evidence/1', checkpointId: 'cp-1', planStepId: 'step-1', tiles: new Array(1), table: {path: 't.json', sha256: '1'.repeat(64)}, routesText: 'r', recommendationText: 'rec'}]},
    ];
    for (const sourceExtra of badSources) {
        const display = makeDisplay(sourceExtra);
        const metadata = makeMetadata({checkpointEvidence: []});
        installDomEnv(() => jsonResponse(metadata));
        await expect(prepareJobInspection(display, new AbortController().signal, true)).rejects.toThrow('CHECKPOINT_EVIDENCE_INVALID');
        activeRestores.pop()!();
    }
});

test('rig-pose-sequence/1 rejects malformed, sparse, and non-finite inputs and preserves prior canvas frame on failed seek', async () => {
    const validPose = '{"spec":"rig-pose-sequence/1","width":64,"height":64,"frames":[{"t":0,"people":[{"id":"p1","joints":{"constructor":{"at":[4,5]},"__proto__":{"at":[1,2]},"skipped":{"state":"missing"}}}]},{"t":1,"people":[{"id":"p1","joints":{"tip":{"at":[20,30]}}}]}]}';
    const hash = await sha256Hex(validPose);
    const metadata = makeMetadata({
        manifest: {
            id: 'pkg-1',
            revision: 'rev-1',
            references: [{id: 'pose-seq', label: 'Seq', type: 'pose', path: 'seq.json'}],
        },
        referenceHashes: {'pose-seq': hash},
    });
    const env = installDomEnv(url => url.endsWith('/api/review') ? jsonResponse(metadata) : new Response(validPose));
    const prepared = await prepareJobInspection(makeDisplay(), new AbortController().signal, true);
    const view = prepared.references[0]!;
    const drawnAtZero = [...env.canvasCalls];
    expect(drawnAtZero).toContain('arc:4,5');
    expect(drawnAtZero).toContain('text:constructor');
    expect(drawnAtZero).toContain('arc:1,2');
    expect(drawnAtZero).toContain('text:__proto__');
    expect(env.clearCount).toBe(1);

    const activeAbort = new AbortController().signal;
    for (const badTime of [-0.1, 1.5, NaN, Infinity, -Infinity]) {
        await expect(view.seek(badTime, activeAbort)).rejects.toThrow('REFERENCE_OUT_OF_DOMAIN');
        expect(env.clearCount).toBe(1);
        expect(env.canvasCalls).toEqual(drawnAtZero);
    }

    const cancelled = new AbortController();
    cancelled.abort();
    await expect(view.seek(1, cancelled.signal)).rejects.toThrow('JOB_PRELOAD_CANCELLED');
    expect(env.clearCount).toBe(1);

    await view.seek(1, activeAbort);
    expect(env.clearCount).toBe(2);
    expect(env.canvasCalls).toContain('arc:20,30');

    prepared.dispose();
    await expect(view.seek(0, activeAbort)).rejects.toThrow('JOB_PRELOAD_CANCELLED');
    expect(env.clearCount).toBe(2);
});

test('malformed pose payloads and sparse or non-finite frame/joint fields refuse with JOB_VISUAL_UNAVAILABLE', async () => {
    const invalidBodies = [
        '{broken',
        'null',
        '[]',
        JSON.stringify({spec: 'rig-pose-sequence/1', width: 32, height: 32, frames: 'not-array'}),
        JSON.stringify({spec: 'rig-pose-sequence/1', width: 32, height: 32, frames: [null]}),
        JSON.stringify({spec: 'rig-pose-sequence/1', width: 32, height: 32, frames: [{t: 0, people: []}, {t: null, people: []}]}),
        JSON.stringify({spec: 'rig-pose-sequence/1', width: 32, height: 32, frames: [{t: 0, people: []}, {t: '1', people: []}]}),
        JSON.stringify({spec: 'rig-pose-sequence/1', width: 32, height: 32, frames: [{t: 0, people: 'bad'}]}),
        JSON.stringify({spec: 'rig-pose-sequence/1', width: 32, height: 32, frames: [{t: 0, people: [{joints: {a: {at: [NaN, 1]}}}]}]}),
        JSON.stringify({spec: 'rig-pose-sequence/1', width: 32, height: 32, frames: [{t: 0, people: [{joints: {a: {at: ['bad', 1]}}}]}]}),
        JSON.stringify({schema: 'rig-review-pose/1', width: 32, height: 32, joints: [null]}),
        JSON.stringify({schema: 'rig-review-pose/1', width: 32, height: 32, joints: [{id: 123, x: 1, y: 2}]}),
        JSON.stringify({schema: 'rig-review-pose/1', width: 32, height: 32, joints: [{id: 'a', x: 'bad', y: 2}]}),
    ];
    for (const body of invalidBodies) {
        const hash = await sha256Hex(body);
        const metadata = makeMetadata({
            manifest: {
                id: 'pkg-1',
                revision: 'rev-1',
                references: [{id: 'pose', label: 'Pose', type: 'pose', path: 'pose.json'}],
            },
            referenceHashes: {pose: hash},
        });
        installDomEnv(url => url.endsWith('/api/review') ? jsonResponse(metadata) : new Response(body));
        await expect(prepareJobInspection(makeDisplay(), new AbortController().signal, true)).rejects.toThrow('JOB_VISUAL_UNAVAILABLE');
        activeRestores.pop()!();
    }
});

test('rig-review-pose/1 rejects non-finite seek times without clearing canvas', async () => {
    const body = JSON.stringify({
        schema: 'rig-review-pose/1',
        width: 32,
        height: 32,
        joints: [{id: 'hip', x: 7, y: 9}],
    });
    const hash = await sha256Hex(body);
    const metadata = makeMetadata({
        manifest: {
            id: 'pkg-1',
            revision: 'rev-1',
            references: [{id: 'pose', label: 'Pose', type: 'pose', path: 'pose.json'}],
        },
        referenceHashes: {pose: hash},
    });
    const env = installDomEnv(url => url.endsWith('/api/review') ? jsonResponse(metadata) : new Response(body));
    const prepared = await prepareJobInspection(makeDisplay(), new AbortController().signal, true);
    const view = prepared.references[0]!;
    expect(env.clearCount).toBe(1);
    for (const badTime of [NaN, Infinity, -Infinity]) {
        await expect(view.seek(badTime, new AbortController().signal)).rejects.toThrow('REFERENCE_OUT_OF_DOMAIN');
        expect(env.clearCount).toBe(1);
    }
    prepared.dispose();
});

test('manifest without references succeeds and sparse references refuse with JOB_VISUAL_UNAVAILABLE', async () => {
    installDomEnv(() => jsonResponse(makeMetadata({manifest: {id: 'pkg-1', revision: 'rev-1'}})));
    const prepared = await prepareJobInspection(makeDisplay(), new AbortController().signal, true);
    expect(prepared.references).toEqual([]);
    prepared.dispose();
    activeRestores.pop()!();

    const sparseRefs = new Array(1);
    installDomEnv(() => jsonResponse(makeMetadata({manifest: {id: 'pkg-1', revision: 'rev-1', references: sparseRefs}})));
    // JSON.stringify turns sparse holes into null; verify non-object entries refuse cleanly.
    await expect(prepareJobInspection(makeDisplay(), new AbortController().signal, true)).rejects.toThrow('JOB_VISUAL_UNAVAILABLE');
});

test('manifest.model with missing reviewedSource.rig refuses with JOB_DISPLAY_MISMATCH', async () => {
    const display = makeDisplay({model: undefined});
    const metadata = makeMetadata({
        reviewedSource: {packageRevision: 'rev-1'},
    });
    installDomEnv(() => jsonResponse(metadata));
    await expect(prepareJobInspection(display, new AbortController().signal, false)).rejects.toThrow('JOB_DISPLAY_MISMATCH');
});
