import { describe, expect, test } from 'bun:test';
import { prepareJobInspection } from '../web/job-session.ts';
import { type PendingAskV3, type ActV3, type JobPartsVerdictAct } from '../src/job-contract.ts';
import { fixturePublication, fixtureAct, scriptedJobWindowFixture, harness } from './helpers/job-window-fixture.ts';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { jobInputHashes } from './helpers/job-api-fixture.ts';
import { join } from 'node:path';
import { parseManifest } from '../src/manifest.ts';

describe('C4 shared parts host', () => {
    function partsAct(verdict: 'approved' | 'changes-requested' = 'approved') {
        const base = fixtureAct('parts-verdict', '  source words\n');
        return {...base, schema: 'rig-review/act@5', value: {verdict, words: '  source words\n',
            issues: verdict === 'approved' ? [] : [{id: 'spatial-issue'}]}} as unknown as JobPartsVerdictAct;
    }
    async function partsHarness() {
        const h = harness();
        const act = partsAct();
        await h.publish(1, act.source);
        const verdict = {askId: act.askId, publicationId: act.publicationId,
            subject: {kind: 'parts-verdict', draftId: 'draft-one'}, source: act.source, status: 'pending'} as PendingAskV3;
        const signoff = {...verdict, askId: 'parts-signoff', subject: {kind: 'signoff', stage: 'parts-review'}} as PendingAskV3;
        h.window.event({type: 'pending', jobId: 'window-fixture', generation: 2, cursor: '2', ask: verdict});
        h.window.event({type: 'pending', jobId: 'window-fixture', generation: 3, cursor: '3', ask: signoff});
        return {...h, act, verdict, signoff};
    }
    const actEvent = (act: ActV3, generation = 4) => ({type: 'act' as const, jobId: 'window-fixture',
        generation, cursor: String(generation), act});

    test('C4 act events and reconnect replay retain the finalized value and never fabricate a signoff', async () => {
        const h = await partsHarness();
        h.window.event(actEvent(h.act));
        h.window.event({type: 'pending', jobId: 'window-fixture', generation: 3, cursor: '3', ask: h.verdict});
        expect(h.window.state().pending.find(ask => ask.askId === h.act.askId)?.act).toEqual(h.act);
        expect(h.window.state().pending.find(ask => ask.askId === h.signoff.askId)).toEqual(h.signoff);
        const reload = await partsHarness();
        reload.window.event(actEvent(h.act));
        expect(reload.window.state().pending.find(ask => ask.askId === h.act.askId))
            .toEqual({...h.verdict, act: h.act, status: 'answered'});
        expect(reload.window.state().pending.find(ask => ask.askId === h.signoff.askId)).toEqual(h.signoff);
        const signoff = {...fixtureAct('signoff'), askId: h.signoff.askId, source: h.act.source,
            value: {stage: 'parts-review', decision: 'approved', words: ''}} as ActV3;
        reload.window.event(actEvent(signoff, 5));
        expect(reload.window.state().pending.find(ask => ask.askId === h.signoff.askId))
            .toEqual({...h.signoff, status: 'answered', act: signoff});
        expect(reload.window.state().pending.filter(ask => ask.publicationId === 'publication-2')).toEqual([]);
        const legacy: ActV3 = {...h.act, schema: 'rig-review/act@2', value: {
            verdict: 'approved', words: h.act.value.words,
            parts: [{partId: 'body', part: {outcome: 'clean', note: ''}, mesh: {outcome: 'clean', note: ''}}],
        }};
        const legacyReload = await partsHarness();
        legacyReload.window.event(actEvent(legacy));
        expect(legacyReload.window.state().pending.find(ask => ask.askId === legacy.askId))
            .toEqual({...h.verdict, status: 'answered', act: legacy});
    });

    test('C4 source mounts one workspace and removes duplicate parts controls', async () => {
        const web = new URL('../web/', import.meta.url);
        const files = (await readdir(web)).filter(name => /^job-session(?:-.+)?\.ts$/.test(name)).sort();
        const source = (await Promise.all(files.map(name => Bun.file(new URL(name, web)).text()))).join('\n');
        expect(source.match(/mountPartsWorkspace\(panel\.slots/g)).toBeNull();
        expect(source).not.toContain("images.className = 'job-part-images'");
        expect(source).not.toContain("partOutcome.name = 'parts.'");
        expect(source).not.toContain("panels.id = 'job-panel'");
        expect(source).not.toContain("import('./parts.ts')");
        expect(source).not.toContain('return {...panel.output.value(), words: note.value}');
    });
});

test('C4 retained crop host enforces capability, instance, current publication, source and body bounds', async () => {
    const fixture = await scriptedJobWindowFixture();
    try {
        const publication = await fixture.publish('parts');
        const descriptor = await (await fetch(fixture.locator + '/publications/' + publication.publicationId)).json();
        const endpoint = fixture.host.origin + descriptor.value.routes.apiBase + 'stage-parts/comment';
        const capability = fixture.host.session.hostCredentials().ui;
        const post = (body: string, origin: string | null, token: string | null, contentType = 'application/json', url = endpoint) => fetch(url, {
            method: 'POST', headers: {'Content-Type': contentType,
                ...(origin === null ? {} : {Origin: origin}), ...(token === null ? {} : {'X-Review-Capability': token})}, body,
        });
        const denied = await post('{}', null, null);
        expect(denied.status).toBe(403);
        expect((await denied.json()).error.code).toBe('JOB_CAPABILITY_REQUIRED');
        expect((await post('{}', fixture.host.origin, fixture.host.session.hostCredentials().agent)).status).toBe(403);
        const stale = await post(JSON.stringify({sourceHash: 'f'.repeat(64)}), 'https://foreign.invalid', capability);
        expect(stale.status).toBe(409);
        expect((await stale.json()).error.code).toBe('JOB_ACT_SOURCE_STALE');
        expect((await post('{}', fixture.host.origin, capability, 'text/plain')).status).toBe(400);
        expect((await post(JSON.stringify({padding: 'x'.repeat(256 * 1024)}), fixture.host.origin, capability)).status).toBe(413);
        expect((await fetch(endpoint)).status).toBe(404);
        const otherKey = publication.instanceKey === '0'.repeat(64) ? '1'.repeat(64) : '0'.repeat(64);
        const mismatchedInstance = await post('{}', fixture.host.origin, capability, 'application/json',
            endpoint.replace('/instances/' + publication.instanceKey + '/', '/instances/' + otherKey + '/'));
        expect(mismatchedInstance.status).toBe(409);
        expect((await mismatchedInstance.json()).error.code).toBe('JOB_DISPLAY_MISMATCH');
        const unknownPublication = await post('{}', fixture.host.origin, capability, 'application/json',
            endpoint.replace('/publications/' + publication.publicationId + '/', '/publications/missing-publication/'));
        expect(unknownPublication.status).toBe(404);
        expect((await unknownPublication.json()).error.code).toBe('JOB_PUBLICATION_UNKNOWN');
        await fixture.publish('parts', 'parts-new-current');
        const oldPublication = await post(JSON.stringify({sourceHash: publication.source.sourceHash}), fixture.host.origin, capability);
        expect(oldPublication.status).toBe(409);
        expect((await oldPublication.json()).error.code).toBe('JOB_ACT_SOURCE_STALE');
        // Read-only access to the prior immutable publication remains supported.
        expect((await fetch(fixture.host.origin + descriptor.value.routes.apiBase + 'review')).status).toBe(200);
    } finally {await fixture.close();}
});

test('C4 declared source painting preloads from its pinned route without fetching the synthetic manifest asset', async () => {
    const display = fixturePublication();
    Object.assign(display.publication, {source: {...display.publication.source, model: null}});
    const bytes = Uint8Array.from([1, 2, 3]);
    const hash = new Bun.CryptoHasher('sha256').update(bytes).digest('hex');
    const metadata = {
        manifest: parseManifest({schema: 'rig-review/1', id: 'window-fixture', revision: '1', title: 'Painting',
            references: [{id: 'source-painting', label: 'Original painting', type: 'image', path: '__review_source_painting__.png'}]}),
        sourceHash: display.publication.source.sourceHash,
        reviewedSource: {rig: null},
        sourcePainting: {id: 'source-painting', path: 'original.png', sha256: hash, url: '/review-painting'},
        capabilities: {playback: false}, feedbackCatalog: {slots: null},
    };
    const names = ['document', 'location', 'Image', 'fetch'] as const;
    const saved = names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
    const requested: string[] = [];
    class PreparedImage {
        naturalWidth = 1;
        naturalHeight = 1;
        src = '';
        async decode() {}
    }
    try {
        Object.defineProperty(globalThis, 'document', {configurable: true, value: {createElement: () => ({})}});
        Object.defineProperty(globalThis, 'location', {configurable: true, value: {origin: 'http://127.0.0.1:4318'}});
        Object.defineProperty(globalThis, 'Image', {configurable: true, value: PreparedImage});
        Object.defineProperty(globalThis, 'fetch', {configurable: true, value: async (url: string) => {
            requested.push(url);
            if (url.endsWith('/api/review')) return Response.json(metadata);
            if (url.endsWith('/review-painting')) return new Response(bytes);
            throw new Error('Unexpected asset route');
        }});
        const prepared = await prepareJobInspection(display, new AbortController().signal);
        expect(prepared.references.map(reference => reference.id)).toEqual(['source-painting']);
        expect(requested.filter(url => url.endsWith('/review-painting'))).toHaveLength(1);
        expect(requested.some(url => url.includes('__review_source_painting__'))).toBe(false);
        prepared.dispose();
    } finally {
        for (const [name, descriptor] of saved) {
            if (descriptor) Object.defineProperty(globalThis, name, descriptor);
            else Reflect.deleteProperty(globalThis, name);
        }
    }
});

test('C4 native crop host retains the job source identity through the trusted server context', async () => {
    const {loadPartsView, verdictSource} = await import('../src/parts-view.ts');
    const {candidate} = await import('./helpers/parts-comments-package.ts');
    const {readPngCrop} = await import('../src/comment-crops.ts');
    const {PNG} = await import('pngjs');
    const fixture = await scriptedJobWindowFixture();
    const previousState = process.env.RIG_REVIEW_STATE_DIR;
    process.env.RIG_REVIEW_STATE_DIR = join(fixture.input.state, 'comment-state');
    try {
        const publication = await fixture.publish('parts');
        const descriptor = await (await fetch(fixture.locator + '/publications/' + publication.publicationId)).json();
        const endpoint = fixture.host.origin + descriptor.value.routes.apiBase + 'stage-parts/comment';
        const pkg = await loadPartsView(fixture.packageRoot);
        const part = pkg.items[0]!;
        const original = PNG.sync.read(await readFile(pkg.imagePaths[part.index]!));
        const sample = candidate(pkg);
        const issue = {...sample, sourceHash: publication.source.sourceHash,
            parts: [{name: part.name, imageHash: sample.parts[0]!.imageHash}],
            imageRegion: {x: 0, y: 0, width: 1, height: 1},
            rigRegion: {x: part.x, y: part.y, width: 1, height: 1},
        };
        const post = (value: unknown) => fetch(endpoint, {method: 'POST',
            headers: {'Content-Type': 'application/json', Origin: fixture.host.origin,
                'X-Review-Capability': fixture.host.session.hostCredentials().ui}, body: JSON.stringify(value)});
        expect(verdictSource(pkg).sha256).not.toBe(publication.source.sourceHash);
        const before = await jobInputHashes(fixture.input.root);
        const response = await post(issue);
        expect(response.status).toBe(200);
        const {comment} = await response.json();
        expect(comment.sourceHash).toBe(publication.source.sourceHash);
        expect(comment.parts).toEqual(issue.parts);
        expect(comment.crop).toEqual(issue.crop);
        const native = PNG.sync.read(await readPngCrop(comment.nativeCrop));
        expect([native.width, native.height]).toEqual([1, 1]);
        expect([...native.data]).toEqual([...original.data.subarray(0, 4)]);
        const refused = await post({...issue, sourceHash: verdictSource(pkg).sha256});
        expect(refused.status).toBe(409);
        expect((await refused.json()).error.code).toBe('JOB_ACT_SOURCE_STALE');
        const retained = fixture.host.session.retainedSourceV3(publication.publicationId);
        const record = retained.seals.find(file => file.path === 'project.json')!;
        const recordPath = join(retained.snapshotRoot, record.path);
        const recordBytes = await readFile(recordPath);
        try {
            // This disposable retained-record mutant must be caught even after the parts view is cached.
            await writeFile(recordPath, Buffer.concat([recordBytes, Buffer.from('\n')]));
            const changed = await post(issue);
            expect(changed.status).toBe(409);
            expect((await changed.json()).error.code).toBe('JOB_SOURCE_UNRETAINABLE');
        } finally {
            await writeFile(recordPath, recordBytes);
            const restoredHash = new Bun.CryptoHasher('sha256').update(await readFile(recordPath)).digest('hex');
            expect(restoredHash).toBe(record.sha256);
            console.log('C4_SNAPSHOT_CONTROL ' + JSON.stringify({before: record.sha256, restored: restoredHash}));
        }
        expect(await jobInputHashes(fixture.input.root)).toEqual(before);
    } finally {
        if (previousState === undefined) delete process.env.RIG_REVIEW_STATE_DIR;
        else process.env.RIG_REVIEW_STATE_DIR = previousState;
        await fixture.close();
    }
});

for (const c5Parts of ['mesh', 'no-mesh'] as const) test('C5 ordinary job fixture retains public ' + c5Parts + ' assembly geometry and source painting', async () => {
    const fixture = await scriptedJobWindowFixture({c5Parts});
    try {
        const publication = await fixture.publish('parts', 'c5-' + c5Parts);
        const before = await jobInputHashes(fixture.input.root);
        const descriptor = await (await fetch(fixture.locator + '/publications/' + publication.publicationId)).json();
        expect(descriptor.ok).toBe(true);
        const response = await fetch(fixture.host.origin + descriptor.value.routes.apiBase + 'stage-parts');
        expect(response.status).toBe(200);
        const inventory = await response.json();
        expect(inventory.sourceHash).toBe(publication.source.sourceHash);
        expect(inventory.rigSize).toEqual([32, 24]);
        expect(inventory.items.map((item: {name: string}) => item.name)).toEqual(['body', 'front']);
        expect(inventory.items.map((item: {mesh?: unknown}) => Boolean(item.mesh))).toEqual([c5Parts === 'mesh', false]);
        expect(inventory.painting).toMatchObject({width: 32, height: 24});
        const review = await (await fetch(fixture.host.origin + descriptor.value.routes.apiBase + 'review')).json();
        expect(review.sourcePainting.sha256).toBe(inventory.painting.sha256);
        expect(publication.source.parts!.images.map(image => image.role)).toEqual(['part', 'part', 'painting']);
        const retained = fixture.host.session.retainedSourceV3(publication.publicationId);
        expect(retained.seals.some(file => file.path === 'out/rig.json')).toBe(c5Parts === 'mesh');
        expect(await jobInputHashes(fixture.input.root)).toEqual(before);
        console.log('C5_JOB_FIXTURE_SOURCE ' + JSON.stringify({fixture: c5Parts, files: before}));
    } finally {await fixture.close();}
});
