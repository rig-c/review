import { describe, expect, test } from 'bun:test';
import { prepareJobInspection, createJobWindow, type JobPreparedInspection } from '../web/job-session.ts';
import { type DisplayPublicationV3, type JobModelSourceBinding } from '../src/job-contract.ts';
import { buildRecordSource } from '../src/job-api.ts';
import { fixturePublication } from './helpers/job-window-fixture.ts';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { syntheticCheckpointEvidence } from './job-checkpoint-evidence-browser.ts';
import { createSyntheticPlanRecordWorkspace } from './helpers/job-record-fixture.ts';
import { join } from 'node:path';
import { parseManifest } from '../src/manifest.ts';

describe('#629 sealed checkpoint preparation without browser or raster execution', () => {
    async function setup(kind: 'plan' | 'package' = 'plan', absent = false) {
        const root = await mkdtemp(join(tmpdir(), 'review629-prepare-'));
        const workspace = createSyntheticPlanRecordWorkspace(root);
        const evidence = syntheticCheckpointEvidence(root);
        const context = {...workspace.context, files: [...workspace.files, ...evidence.files].sort((a, b) => a.path < b.path ? -1 : 1),
            ...(absent ? {} : {checkpointEvidence: [evidence.packet]})};
        const recordSource = buildRecordSource({record: workspace.record, selection: workspace.result, context});
        const display: DisplayPublicationV3 = fixturePublication();
        const source = kind === 'plan' ? recordSource : {...display.publication.source, model: null,
            plan: context.plan, ...(absent ? {} : {checkpointEvidence: [evidence.packet]})} as JobModelSourceBinding;
        Object.assign(display, {publication: {...display.publication, source}});
        const projection = {...evidence.packet, tiles: evidence.packet.tiles.map((tile, index) => ({...tile,
            url: `/api/checkpoint-evidence/${evidence.packet.checkpointId}/tiles/${index}`})),
            table: {...evidence.packet.table, ...evidence.table, url: `/api/checkpoint-evidence/${evidence.packet.checkpointId}/table`}};
        const metadata: any = {sourceHash: source.sourceHash, capabilities: {playback: false}, feedbackCatalog: {slots: null},
            ...(kind === 'plan' ? {recordSource: source} : {
                manifest: parseManifest({schema: 'rig-review/1', id: 'window-fixture', revision: '1', title: 'Synthetic evidence'}),
                reviewedSource: {rig: null, motion: null, packageRevision: '1', viewerVersion: 'synthetic', runtimeVersion: 'synthetic'}}),
            ...(absent ? {} : {checkpointEvidence: [projection]})};
        const saved = new Map<string, PropertyDescriptor | undefined>();
        function replace(key: string, value: unknown) {
            saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
            Object.defineProperty(globalThis, key, {value, configurable: true, writable: true});
        }
        const images: FakeImage[] = [], created: string[] = [], revoked: string[] = [], requests: string[] = [];
        let hold = false;
        class FakeImage {
            src = ''; alt = ''; naturalWidth = 2; naturalHeight = 2;
            resolve!: () => void; reject!: (error: Error) => void;
            constructor() {images.push(this);}
            decode() {return hold ? new Promise<void>((resolve, reject) => {this.resolve = resolve; this.reject = reject;}) : Promise.resolve();}
        }
        const bytes = new Map<string, Uint8Array>();
        for (const [index, tile] of evidence.packet.tiles.entries()) bytes.set('/tiles/' + index, await readFile(join(root, tile.path)));
        bytes.set('/table', await readFile(join(root, evidence.packet.table.path)));
        replace('location', {origin: 'http://127.0.0.1:19484'});
        replace('document', {createElement: () => ({id: ''})});
        replace('Image', FakeImage);
        replace('fetch', async (input: string) => {
            requests.push(input);
            if (input.endsWith('/api/review')) return Response.json(metadata);
            const suffix = [...bytes.keys()].find(key => input.endsWith(key));
            if (!suffix) throw new Error('Unexpected synthetic asset request');
            return new Response(bytes.get(suffix)!.slice().buffer as ArrayBuffer);
        });
        const originalCreate = URL.createObjectURL, originalRevoke = URL.revokeObjectURL;
        URL.createObjectURL = blob => {const url = originalCreate(blob); created.push(url); return url;};
        URL.revokeObjectURL = url => {revoked.push(url); originalRevoke(url);};
        return {display, source, metadata, evidence, bytes, requests, images, created, revoked,
            hold() {hold = true;},
            async close() {
                URL.createObjectURL = originalCreate; URL.revokeObjectURL = originalRevoke;
                for (const [key, descriptor] of saved) {
                    if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key);
                }
                await rm(root, {recursive: true, force: true});
            }};
    }
    async function until(check: () => boolean) {
        const deadline = Date.now() + 1000;
        while (!check() && Date.now() < deadline) await Bun.sleep(1);
        expect(check()).toBe(true);
    }
    for (const kind of ['plan', 'package'] as const) test('#629 ' + kind + ' authenticates ordered four tiles and all 103 rows before ready, disposal is idempotent', async () => {
        const f = await setup(kind); f.hold();
        try {
            let returned = false;
            const pending = prepareJobInspection(f.display, new AbortController().signal).then(value => {returned = true; return value;});
            await until(() => f.images.length === 4);
            for (const image of [...f.images].reverse().slice(0, 3)) image.resolve();
            await Bun.sleep(1); expect(returned).toBe(false);
            f.images[0]!.resolve();
            const ready = await pending;
            expect(ready.checkpointEvidence?.[0]?.images.map(image => image.alt)).toEqual(f.evidence.packet.tiles.map(tile => tile.label));
            expect(ready.checkpointEvidence?.[0]?.table).toEqual(f.evidence.table);
            expect(ready.checkpointEvidence?.[0]?.table.rows).toHaveLength(103);
            console.log('CHECKPOINT_EVIDENCE_SYNTHETIC_SEALS', JSON.stringify({kind, sourceHash: f.source.sourceHash, files: f.evidence.files, rows: 103}));
            expect(f.requests.every(url => url.startsWith('http://127.0.0.1:19484' + f.display.routes.apiBase))).toBe(true);
            ready.dispose(); ready.dispose();
            expect(f.revoked).toEqual(f.created);
        } finally {await f.close();}
    });
    test('#813 modal-only preparation still authenticates checkpoint tables and tiles', async () => {
        const f = await setup('package');
        try {
            const ready = await prepareJobInspection(f.display, new AbortController().signal, true, false);
            expect(ready.checkpointEvidence?.[0]?.table.rows).toHaveLength(103);
            expect(ready.checkpointEvidence?.[0]?.images).toHaveLength(4);
            expect(f.requests).toHaveLength(6);
            ready.dispose();
            f.bytes.set('/tiles/0', new Uint8Array([1]));
            await expect(prepareJobInspection(f.display, new AbortController().signal, true, false)).rejects.toThrow('CHECKPOINT_EVIDENCE_HASH_MISMATCH');
        } finally {await f.close();}
    });
    for (const kind of ['plan','package'] as const) test('#606 '+kind+' real preparation checks plan metadata association while trusting daemon strings',async()=>{
        const f=await setup(kind);
        try {
            const rows=f.source.plan!.steps.map(step=>({...step,does:'exact\r\n',produces:'',bar:'bar',rests_on:['a','a'],issues:[]}));
            const projection:any={schema:'rig-review/job-plan-text@1',record:{path:'project.json',sha256:f.source.projectHash},status:'projected',steps:rows};
            (f.metadata as any).planText=projection;
            const ready=await prepareJobInspection(f.display,new AbortController().signal);
            expect(ready.metadata.planText).toEqual(projection);ready.dispose();
            projection.steps[0].bar='post-server type-valid mutation';
            const trusted=await prepareJobInspection(f.display,new AbortController().signal);
            expect(trusted.metadata.planText?.status).toBe('projected');trusted.dispose();
            for (const mutate of [
                (p:any)=>{p.record.sha256='0'.repeat(64);},
                (p:any)=>{p.steps.reverse();},
                (p:any)=>{p.steps[0].hash='0'.repeat(64);},
            ]) {
                const changed=structuredClone(projection);mutate(changed);(f.metadata as any).planText=changed;
                await expect(prepareJobInspection(f.display,new AbortController().signal)).rejects.toThrow('PLAN_TEXT_SOURCE_MISMATCH');
            }
            (f.metadata as any).planText={...projection,extra:true};
            await expect(prepareJobInspection(f.display,new AbortController().signal)).rejects.toThrow('PLAN_TEXT_METADATA_INVALID');
        } finally {await f.close();}
    });

    test('#629 missing evidence keeps legacy record preparation manifest-free without evidence fetch', async () => {
        const f = await setup('plan', true);
        try {
            const ready = await prepareJobInspection(f.display, new AbortController().signal);
            expect(ready.metadata.manifest).toBeUndefined();
            expect(ready.checkpointEvidence).toEqual([]);
            expect(f.requests).toHaveLength(1); ready.dispose();
        } finally {await f.close();}
    });
    test('#629 declaration metadata mutants refuse under unchanged publication sourceHash in both branches', async () => {
        for (const kind of ['plan', 'package'] as const) {
            const f = await setup(kind);
            const original = structuredClone(f.metadata.checkpointEvidence);
            try {
                for (const mutate of [
                    (p: any) => {p[0].tiles[0].label += '!';}, (p: any) => {p[0].tiles.reverse();},
                    (p: any) => {p[0].routesText += '!';}, (p: any) => {p[0].recommendationText += '!';},
                    (p: any) => {p[0].table.label += '!';}, (p: any) => {p[0].table.path += '!';},
                    (p: any) => {p[0].tiles[0].url = 'https://example.invalid/tile.png';},
                    (p: any) => {p[0].table.url = '/api/checkpoint-evidence/other/table';},
                    (p: any) => {p[0].planStepId = 'other';}, (p: any) => {p[0].checkpointId = 'other';},
                ]) {
                    f.metadata.checkpointEvidence = structuredClone(original); mutate(f.metadata.checkpointEvidence);
                    await expect(prepareJobInspection(f.display, new AbortController().signal)).rejects.toThrow('CHECKPOINT_EVIDENCE_INVALID');
                }
                delete f.metadata.checkpointEvidence;
                await expect(prepareJobInspection(f.display, new AbortController().signal)).rejects.toThrow('CHECKPOINT_EVIDENCE_INVALID');
                expect(f.images).toHaveLength(0);
            } finally {await f.close();}
        }
    });
    test('#629 undeclared injected metadata refuses instead of showing attachments', async () => {
        const f = await setup('plan', true);
        try {
            f.metadata.checkpointEvidence = [];
            await expect(prepareJobInspection(f.display, new AbortController().signal)).rejects.toThrow('CHECKPOINT_EVIDENCE_INVALID');
        } finally {await f.close();}
    });
    test('#629 raw-table projection mutants refuse without changed sourceHash or raw bytes', async () => {
        const f = await setup(); const original = structuredClone(f.metadata.checkpointEvidence);
        try {
            for (const mutate of [
                (table: any) => {table.rows[0][2] = 'forged PASS';}, (table: any) => {table.rows.reverse();},
                (table: any) => {table.columns.reverse();}, (table: any) => {table.rows.pop();},
                (table: any) => {table.schema = 'changed';},
            ]) {
                f.metadata.checkpointEvidence = structuredClone(original); mutate(f.metadata.checkpointEvidence[0].table);
                await expect(prepareJobInspection(f.display, new AbortController().signal)).rejects.toThrow('CHECKPOINT_EVIDENCE_TABLE_INVALID');
            }
            expect(f.images).toHaveLength(0);
        } finally {await f.close();}
    });
    for (const suffix of ['/table', '/tiles/0']) test('#629 raw seal mismatch refuses by name for ' + suffix, async () => {
        const f = await setup();
        try {
            f.bytes.set(suffix, new Uint8Array([1, 2, 3]));
            await expect(prepareJobInspection(f.display, new AbortController().signal)).rejects.toThrow('CHECKPOINT_EVIDENCE_HASH_MISMATCH');
            await Bun.sleep(1); expect([...f.revoked].sort()).toEqual([...f.created].sort());
        } finally {await f.close();}
    });
    test('#629 legacy image path preserves the original decoder rejection identity and message', async () => {
        const f = await setup('package', true); f.hold();
        const decoderError = new Error('Legacy decoder rejected the original image');
        decoderError.name = 'EncodingError';
        f.metadata.manifest.references = [{id: 'legacy-image', type: 'image',
            path: 'legacy/tiles/0', label: 'Legacy reference'}];
        try {
            const pending = prepareJobInspection(f.display, new AbortController().signal);
            const rejection = pending.then(() => null, error => error as Error);
            await until(() => f.images.length === 1);
            f.images[0]!.reject(decoderError);
            const error = await rejection;
            expect(error).toBe(decoderError);
            expect(error?.message).toBe(decoderError.message);
            expect(error?.name).toBe('EncodingError');
            expect(f.requests.some(url => url.includes('/checkpoint-evidence/'))).toBe(false);
            expect(f.revoked).toEqual(f.created);
        } finally {await f.close();}
    });
    test('#629 image decode failure and cancellation dispose every allocated URL', async () => {
        for (const cancel of [false, true]) {
            const f = await setup(); f.hold();
            try {
                const abort = new AbortController();
                const pending = prepareJobInspection(f.display, abort.signal);
                const refusal = pending.then(() => null, error => error as Error);
                await until(() => f.images.length === 4);
                if (cancel) abort.abort();
                else {f.images[0]!.reject(new Error('decoder refusal')); for (const image of f.images.slice(1)) image.resolve();}
                expect((await refusal)?.message).toBe(cancel ? 'JOB_PRELOAD_CANCELLED' : 'CHECKPOINT_EVIDENCE_PNG_INVALID');
                for (const image of f.images) image.resolve();
                await Bun.sleep(1); expect([...f.revoked].sort()).toEqual([...f.created].sort());
            } finally {await f.close();}
        }
    });
    test('#629 superseded real preparation never acknowledges stale tiles or leaks their URLs', async () => {
        const f = await setup(); f.hold();
        const acknowledged: string[] = [];
        let active: JobPreparedInspection | undefined;
        const next: DisplayPublicationV3 = {...f.display, publication: {...f.display.publication,
            publicationId: 'publication-2', generation: 2, previousPublicationId: f.display.publication.publicationId},
            routes: {entry: f.display.routes.entry.replace('publication-1', 'publication-2'),
                apiBase: f.display.routes.apiBase.replace('publication-1', 'publication-2'),
                assetsBase: f.display.routes.assetsBase.replace('publication-1', 'publication-2')}};
        const window = createJobWindow({jobId: 'window-fixture', pageId: 'evidence-page',
            transport: {readPublication: async id => ({ok: true, value: id === next.publication.publicationId ? next : f.display}),
                async acknowledge(input) {acknowledged.push(input.publicationId); return {ok: true, value: {...input, displayedNonce: 'nonce'}};},
                async submit() {throw new Error('Unused ordinary fixture submission');}},
            adapter: {prepare: prepareJobInspection, captureDraft: () => null,
                commit(prepared) {
                    const previous = active; active = prepared;
                    return {rollback() {active = previous;}, finalize() {previous?.dispose();}};
                }, painted: async () => {},
                discard: prepared => prepared.dispose(), changed() {}}});
        try {
            window.event({type: 'published', jobId: 'window-fixture', generation: 1, cursor: '1', publication: f.display.publication});
            await until(() => f.images.length === 4);
            window.event({type: 'published', jobId: 'window-fixture', generation: 2, cursor: '2', publication: next.publication});
            await until(() => f.images.length === 8);
            for (const image of f.images.slice(4)) image.resolve();
            await window.settled();
            expect(acknowledged).toEqual(['publication-2']);
            expect(window.state().displayed?.publication.publicationId).toBe('publication-2');
            for (const image of f.images.slice(0, 4)) image.resolve();
            await Bun.sleep(1);
            expect([...f.revoked].sort()).toEqual(f.created.slice(0, 4).sort());
            window.stop(); active?.dispose();
            expect([...f.revoked].sort()).toEqual([...f.created].sort());
        } finally {window.stop(); active?.dispose(); await f.close();}
    });
});

test('#813 first paint does not wait on interview image preload', async () => {
    const display = fixturePublication();
    const source = {...display.publication.source, model: null} as JobModelSourceBinding;
    Object.assign(display, {publication: {...display.publication, source}});
    const saved = new Map<string, PropertyDescriptor | undefined>();
    const requests: string[] = [];
    let release!: () => void;
    const held = new Promise<void>(resolve => {release = resolve;});
    for (const [key, value] of Object.entries({
        location: {origin: 'http://127.0.0.1:19484'},
        document: {createElement: () => ({id: ''})},
        Image: class {src = ''; alt = ''; naturalWidth = 1; naturalHeight = 1; decode() {return Promise.resolve();}},
        fetch: async (input: string) => {
            requests.push(input);
            if (input.endsWith('/api/review')) return Response.json({sourceHash: source.sourceHash,
                manifest: {...source.package, checkpoints: [], references: []}, reviewedSource: {rig: null},
                capabilities: {interview: true}, feedbackCatalog: {slots: null}});
            if (input.endsWith('/api/interview')) return Response.json({questions: [{images: [{name: 'Option image', url: '/api/interview/image/test/0'}]}]});
            await held;
            return new Response(new Uint8Array([1]));
        },
    })) {
        saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
        Object.defineProperty(globalThis, key, {value, configurable: true, writable: true});
    }
    let prepared: Awaited<ReturnType<typeof prepareJobInspection>> | undefined;
    const pending = prepareJobInspection(display, new AbortController().signal, true).then(value => {prepared = value;});
    try {
        await Promise.race([pending, Bun.sleep(50)]);
        expect(prepared).toBeDefined();
        expect(requests.filter(url => url.includes('/api/interview/image/'))).toHaveLength(0);
        expect(prepared!.interview?.questions[0]?.images).toHaveLength(1);
    } finally {
        release(); await pending; prepared?.dispose();
        for (const [key, descriptor] of saved) {
            if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key);
        }
    }
});

test('#813 modal-only preparation skips 60 workspace visual requests while defaults retain them', async () => {
    const display = fixturePublication();
    const source = {...display.publication.source, model: null,
        parts: {enumeratorVersion: '2.25.1', manifest: {path: 'parts.json', sha256: '1'.repeat(64)}, images: []}} as JobModelSourceBinding;
    Object.assign(display, {publication: {...display.publication, source}});
    const bytes = new Uint8Array([1, 2, 3]);
    const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(value => value.toString(16).padStart(2, '0')).join('');
    const references = Array.from({length: 35}, (_, index) => ({id: 'reference-' + index, type: 'image', label: 'Reference ' + index, path: 'reference-' + index + '.png'}));
    const metadata = {sourceHash: source.sourceHash, manifest: {...source.package, checkpoints: [], references},
        reviewedSource: {rig: null}, capabilities: {interview: true, preRig: true}, feedbackCatalog: {slots: null},
        sourcePainting: {id: 'painting', path: 'painting.png', url: '/review-painting', sha256: hash}};
    const inventory = {sourceHash: source.sourceHash, mode: 'parts', pages: [] as {index: number}[],
        items: Array.from({length: 24}, (_, index) => ({index, name: 'part-' + index, imageHash: hash}))};
    const saved = new Map<string, PropertyDescriptor | undefined>(), requests: string[] = [];
    for (const [key, value] of Object.entries({location: {origin: 'http://127.0.0.1:19484'},
        document: {createElement: () => ({id: ''})},
        Image: class {src = ''; alt = ''; naturalWidth = 2; naturalHeight = 2; decode() {return Promise.resolve();}},
        fetch: async (input: string) => {
            requests.push(input);
            if (input.endsWith('/api/review')) return Response.json(metadata);
            if (input.endsWith('/api/interview')) return Response.json({questions: []});
            if (input.endsWith('/api/stage-parts')) return Response.json(inventory);
            return new Response(bytes);
        },
    })) {
        saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
        Object.defineProperty(globalThis, key, {value, configurable: true, writable: true});
    }
    try {
        const modal = await prepareJobInspection(display, new AbortController().signal, true, false);
        try {
            expect(requests).toHaveLength(3);
            expect(modal.metadata.sourceHash).toBe(source.sourceHash);
            expect(modal.interview?.questions).toEqual([]);
            expect(modal.parts?.items).toHaveLength(24);
            expect(modal.references).toEqual([]);
            expect(modal.partImages.size).toBe(0);
        } finally {modal.dispose();}
        requests.length = 0;
        const legacy = await prepareJobInspection(display, new AbortController().signal, true);
        try {
            expect(requests).toHaveLength(63);
            expect(legacy.references).toHaveLength(36);
            expect(legacy.partImages.size).toBe(24);
        } finally {legacy.dispose();}
        inventory.pages.push({index: 0}); requests.length = 0;
        const modalWithPage = await prepareJobInspection(display, new AbortController().signal, true, false);
        try {expect(requests).toHaveLength(3); expect(modalWithPage.partPages?.size).toBe(0);} finally {modalWithPage.dispose();}
        requests.length = 0;
        const legacyWithPage = await prepareJobInspection(display, new AbortController().signal, true);
        try {expect(requests).toHaveLength(64); expect(legacyWithPage.partPages?.size).toBe(1);} finally {legacyWithPage.dispose();}
        metadata.sourceHash = '0'.repeat(64);
        await expect(prepareJobInspection(display, new AbortController().signal, true, false)).rejects.toThrow('JOB_SOURCE_MISMATCH');
    } finally {
        for (const [key, descriptor] of saved) {
            if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key);
        }
    }
});
