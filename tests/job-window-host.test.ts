import { describe, expect, test, afterEach } from 'bun:test';
import { prepareJobForms, jobPublicationRoutes } from '../web/job-session.ts';
import { scriptedJobWindowFixture, realJobWindowFixture, trackRealWindows } from './helpers/job-window-fixture.ts';
import { seedHistoricalVerdictAsk } from './helpers/historical-verdict-ask.ts';
import { startJobHost, type JobHostOptions } from '../src/job-front.ts';
import { readFile, writeFile } from 'node:fs/promises';
import { jobFixture, jobInputHashes } from './helpers/job-api-fixture.ts';
import { join } from 'node:path';
import { joinedVerdictFixture } from './helpers/joined-verdict-fixture.ts';
import { readProject } from '../src/interview-project.ts';

const realWindow = trackRealWindows(afterEach);

describe('the real standing owner host', () => {
    test('the actual owner document serves default, English and Korean links before app boot', async () => {
        const f = await realWindow();
        const owner = new URL(f.host.ownerUrl);
        for (const language of ['', 'en', 'ko']) {
            owner.search = language ? '?lang=' + language : '';
            const response = await fetch(owner);
            expect(response.status).toBe(200);
            expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
            expect(await response.text()).toContain('<div id="app"></div>');
        }
    });
    test('serves pinned retained metadata/assets at the actual origin and keeps the old publication readable', async () => {
        const f = await realWindow();
        const first = await f.publish();
        const descriptor = await (await fetch(f.locator + '/publications/' + first.publicationId)).json();
        expect(descriptor.ok).toBe(true);
        const paths = jobPublicationRoutes(descriptor.value, f.host.origin);
        const before = await jobInputHashes(f.input.root);
        const metadata = await (await fetch(paths.api('review'))).json();
        expect(metadata.sourceHash).toBe(first.source.sourceHash);
        expect(metadata.manifest.revision).toBe('1');
        const modelResponse = await fetch(paths.asset(metadata.manifest.model));
        expect(modelResponse.status).toBe(200);
        const bytes = await modelResponse.arrayBuffer();
        const expected = await readFile(join(f.input.root, 'out', metadata.manifest.model));
        expect(new Uint8Array(bytes)).toEqual(new Uint8Array(expected));
        expect(await jobInputHashes(f.input.root)).toEqual(before);
        const manifestPath = join(f.input.root, 'out/review.json');
        const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
        await writeFile(manifestPath, JSON.stringify({...manifest, revision: '2'}));
        const second = await f.publish();
        expect(second.source.sourceHash).not.toBe(first.source.sourceHash);
        expect((await (await fetch(paths.api('review'))).json()).manifest.revision).toBe('1');
        expect(await (await fetch(paths.asset(metadata.manifest.model))).arrayBuffer()).toEqual(bytes);
    });

    // #1229: converted from committing a package checkpoint act to verifying fresh checkpoint ask/act refusals and committing a comment-only act@10 on the real UI paths.
    test('authenticates the unmodified UI Request on the real UI paths, refuses fresh checkpoint asks/acts, and commits a comment-only act', async () => {
        const f = await realWindow();
        const publication = await f.publish();
        const asked = await (await f.call({...f.input.base(), verb: 'ask', expectedGeneration: f.host.session.status().generation,
            idempotencyKey: 'real-checkpoint', publicationId: publication.publicationId,
            subject: {kind: 'checkpoint', checkpointId: 'step-one'}})).json();
        expect(asked).toMatchObject({ok: false, error: {code: 'JOB_REQUEST_INVALID', message: 'Unknown job verb: ask'}});
        const body = {publicationId: publication.publicationId, pageId: 'real-page', sourceHash: publication.source.sourceHash};
        const denied = await f.ui('displayed', body, f.host.origin, f.credentials.agent);
        expect(denied.status).toBe(403);
        expect((await denied.json()).error.code).toBe('JOB_CAPABILITY_REQUIRED');
        const ack = await (await f.ui('displayed', body, 'http://127.0.0.1:1')).json();
        expect(ack.ok).toBe(true);
        const original = await jobInputHashes(f.input.root);
        const refusedCheckpointAct = await (await f.ui('acts', {...ack.value, askId: '00000000-0000-4000-8000-000000001229',
            expectedGeneration: f.host.session.status().generation, submissionId: 'real-refused-cp', kind: 'checkpoint',
            value: {checkpointId: 'step-one', outcome: 'pass', words: ''}})).json();
        expect(refusedCheckpointAct).toMatchObject({ok: false, error: {code: 'JOB_ACT_KIND_DISABLED'}});
        const saved = await (await f.ui('acts', {...ack.value,
            expectedGeneration: f.host.session.status().generation, submissionId: 'real-save', kind: 'comments',
            value: {comments: [{text: 'real owner comment'}]}})).json();
        expect(saved.ok).toBe(true);
        expect(saved.value.schema).toBe('rig-review/act@10');
        expect(saved.value.value).toEqual({comments: [{text: 'real owner comment'}]});
        expect(saved.value.authority.reviewer).toEqual({id: 'declared-owner', role: 'owner'});
        const files = f.host.session.retainedSource(publication.publicationId).seals.map(({path, sha256}) => ({path, sha256}));
        expect(saved.value.source).toEqual({...publication.source, files});
        expect(await jobInputHashes(f.input.root)).toEqual(original);
    });

    test('a producer record movement refuses publication and keeps the old retained view live', async () => {
        const f = await realWindow();
        const publication = await f.publish();
        const pending = await f.input.publishRequest();
        await writeFile(join(f.input.root, 'record.json'), '{"syntheticPublication":2}\n');
        const refused = await (await f.call(pending)).json();
        expect(refused.error.code).toBe('JOB_RECORD_MOVED');
        const next = await (await f.call({...f.input.base(), verb: 'next', after: null, waitMs: 0})).json();
        const published = next.value.events.filter((event: {type: string}) => event.type === 'published');
        expect(published).toHaveLength(1);
        expect(published[0].publication.publicationId).toBe(publication.publicationId);
        const descriptor = await (await fetch(f.locator + '/publications/' + publication.publicationId)).json();
        const metadata = await (await fetch(f.host.origin + descriptor.value.routes.apiBase + 'review')).json();
        expect(metadata.sourceHash).toBe(publication.source.sourceHash);
        expect((await fetch(f.host.ownerUrl)).status).toBe(200);
    });

    test('reopening the same active root returns the same standing owner link', async () => {
        const f = await realWindow();
        const reopened = await startJobHost(f.hostOptions);
        try {
            expect(reopened.reused).toBe(true);
            expect(reopened.ownerUrl).toBe(f.host.ownerUrl);
            expect(reopened.session.jobId).toBe(f.host.session.jobId);
            expect((await fetch(f.host.ownerUrl)).status).toBe(200);
        } finally {reopened.stop();}
        expect((await fetch(f.host.ownerUrl)).status).toBe(200);
    });

    test('managed startup installs the private writer binding at the owner origin on start and reuse', async () => {
        const bindings: {jobId: string; origin: string; fetchCapability: string}[] = [];
        const f = await realWindow({installWriterBinding: binding => {bindings.push(binding);}});
        expect(bindings).toHaveLength(1);
        expect(bindings[0].jobId).toBe(f.host.session.jobId);
        expect(bindings[0].origin).toBe(new URL(f.host.ownerUrl).origin);
        expect(bindings[0].fetchCapability).toMatch(/^[a-f0-9]{64}$/);
        expect(bindings[0].fetchCapability).not.toBe(f.credentials.agent);
        expect(bindings[0].fetchCapability).not.toBe(f.credentials.ui);
        const reopened = await startJobHost(f.hostOptions);
        try {
            expect(reopened.ownerUrl).toBe(f.host.ownerUrl);
            expect(bindings).toHaveLength(2);
            expect(bindings[1]).toEqual(bindings[0]);
            const response = await fetch(bindings[0].origin + '/jobs/' + bindings[0].jobId + '/api', {
                method: 'POST', headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + bindings[0].fetchCapability},
                body: JSON.stringify({...f.input.base(), verb: 'fetch-act', actId: 'unknown-act'}),
            });
            expect((await response.json()).error.code).toBe('JOB_ACT_UNKNOWN');
        } finally {reopened.stop();}
    });

    test('a refused writer installation is named and a refused reuse preserves the running owner host', async () => {
        const rejected = () => {throw new Error('private writer callback detail');};
        await expect(realJobWindowFixture({installWriterBinding: rejected})).rejects.toMatchObject({code: 'JOB_AUTHORITY_REFUSED'});
        const f = await realWindow({installWriterBinding: () => {}});
        await expect(startJobHost({...f.hostOptions, installWriterBinding: rejected})).rejects.toMatchObject({code: 'JOB_AUTHORITY_REFUSED'});
        expect((await fetch(f.host.ownerUrl)).status).toBe(200);
    });

    test('a Create project without the producer reader keeps the named refusal at the real entry', async () => {
        const f = await realWindow({reader: false});
        await writeFile(join(f.input.root, 'project.json'), '{"schema":"rig-create/project@0","interview":{}}\n');
        f.input.setRecordPath('project.json');
        const response = await (await f.call(await f.input.publishRequest())).json();
        expect(response.ok).toBe(false);
        expect(response.error.code).toBe('JOB_SOURCE_UNRETAINABLE');
        expect(response.error.message).toContain('CREATE_PUBLICATION_CONTRACT_UNAVAILABLE');
        expect(f.host.session.status().publication).toBe(null);
    });
});

describe('declared managed host hook identities', () => {
    async function startDeclared() {
        const input = await jobFixture();
        const options: JobHostOptions = {root: input.root, stateDir: input.state,
            fingerprint: 'f'.repeat(64), reviewer: {id: 'declared-owner', role: 'owner'},
            readPublished: async () => input.getContext(), readerId: 'window-reader/1',
            installWriterBinding: () => {}, bindingId: 'window-binding/1'};
        try {
            const host = await startJobHost(options);
            return {input, options, host, async close() {host.stop(); await input.close();}};
        } catch (error) {await input.close(); throw error;}
    }

    test('equal declared IDs reuse even when both function objects differ', async () => {
        const f = await startDeclared();
        let installed = false;
        try {
            const reused = await startJobHost({...f.options,
                readPublished: async () => f.input.getContext(),
                installWriterBinding: () => {installed = true;}});
            try {
                expect(reused.reused).toBe(true);
                expect(reused.ownerUrl).toBe(f.host.ownerUrl);
                expect(installed).toBe(true);
            } finally {reused.stop();}
        } finally {await f.close();}
    });

    test('different IDs and omitted hook pairs refuse by option and both IDs', async () => {
        const f = await startDeclared();
        let installed = false;
        try {
            for (const change of [
                {options: {readerId: 'window-reader/2'}, option: 'readPublished', listenerId: 'window-reader/1', requestedId: 'window-reader/2'},
                {options: {bindingId: 'window-binding/2'}, option: 'installWriterBinding', listenerId: 'window-binding/1', requestedId: 'window-binding/2'},
                {options: {readPublished: undefined, readerId: undefined}, option: 'readPublished', listenerId: 'window-reader/1', requestedId: null},
                {options: {installWriterBinding: undefined, bindingId: undefined}, option: 'installWriterBinding', listenerId: 'window-binding/1', requestedId: null},
            ]) {
                await expect(startJobHost({...f.options, installWriterBinding: () => {installed = true;}, ...change.options}))
                    .rejects.toMatchObject({code: 'JOB_HOST_REUSE_MISMATCH', option: change.option,
                        listenerId: change.listenerId, requestedId: change.requestedId});
                expect(installed).toBe(false);
            }
            expect((await fetch(f.host.ownerUrl)).status).toBe(200);
        } finally {await f.close();}
    });

    test('a hook requires its own nonempty declared ID and an ID requires its hook', async () => {
        const input = await jobFixture();
        const base = {root: input.root, stateDir: input.state, fingerprint: 'f'.repeat(64),
            reviewer: {id: 'declared-owner', role: 'owner' as const}};
        try {
            for (const change of [
                {options: {readPublished: async () => input.getContext()}, option: 'readPublished'},
                {options: {installWriterBinding: () => {}}, option: 'installWriterBinding'},
                {options: {readPublished: async () => input.getContext(), readerId: ''}, option: 'readPublished'},
                {options: {installWriterBinding: () => {}, bindingId: ''}, option: 'installWriterBinding'},
                {options: {readerId: 'orphan-reader'}, option: 'readPublished'},
                {options: {bindingId: 'orphan-binding'}, option: 'installWriterBinding'},
            ]) {
                await expect(startJobHost({...base, ...change.options})).rejects.toMatchObject({
                    code: 'JOB_HOST_OPTION_ID_INVALID', option: change.option,
                });
            }
            const plain = await startJobHost(base);
            try {
                const reused = await startJobHost(base);
                try {expect(reused.ownerUrl).toBe(plain.ownerUrl);}
                finally {reused.stop();}
                await expect(startJobHost({...base, readPublished: async () => input.getContext(), readerId: 'new-reader'}))
                    .rejects.toMatchObject({code: 'JOB_HOST_REUSE_MISMATCH', option: 'readPublished', listenerId: null, requestedId: 'new-reader'});
                await expect(startJobHost({...base, installWriterBinding: () => {}, bindingId: 'new-binding'}))
                    .rejects.toMatchObject({code: 'JOB_HOST_REUSE_MISMATCH', option: 'installWriterBinding', listenerId: null, requestedId: 'new-binding'});
            } finally {plain.stop();}
        } finally {await input.close();}
    });

    test('a separate process reuses equal declared IDs and refuses either changed ID', async () => {
        const f = await startDeclared();
        try {
            const {readPublished: _readPublished, installWriterBinding: _installWriterBinding, ...data} = f.options;
            for (const changed of [{}, {readerId: 'cross-process-reader/2'}, {bindingId: 'cross-process-binding/2'}]) {
                const options = {...data, ...changed};
                const program = `import {startJobHost} from ${JSON.stringify(new URL('../src/job-front.ts', import.meta.url).href)};
                    try {
                        const host = await startJobHost({...${JSON.stringify(options)},
                            readPublished: async () => (${JSON.stringify(f.input.getContext())}), installWriterBinding: () => {}});
                        console.log(JSON.stringify({reused: host.reused, origin: host.origin, jobId: host.session.jobId}));
                        host.stop();
                    } catch (error) {
                        console.log(JSON.stringify({code: error.code, option: error.option,
                            listenerId: error.listenerId, requestedId: error.requestedId, message: error.message}));
                        process.exitCode = 1;
                    }`;
                const child = Bun.spawn([process.execPath, '-e', program], {stdout: 'pipe', stderr: 'pipe'});
                const [stdout, stderr, exit] = await Promise.all([
                    new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited,
                ]);
                const value = JSON.parse(stdout);
                expect(stderr).toBe('');
                if ('readerId' in changed || 'bindingId' in changed) {
                    expect(exit).toBe(1);
                    expect(value.code).toBe('JOB_HOST_REUSE_MISMATCH');
                    expect(value.option).toBe('readerId' in changed ? 'readPublished' : 'installWriterBinding');
                    expect(value.listenerId).toBe('readerId' in changed ? f.options.readerId : f.options.bindingId);
                    expect(value.requestedId).toBe('readerId' in changed ? changed.readerId : changed.bindingId);
                    expect(value.message).toContain(JSON.stringify(value.listenerId));
                    expect(value.message).toContain(JSON.stringify(value.requestedId));
                } else {
                    expect(exit).toBe(0);
                    expect(value).toEqual({reused: true, origin: f.host.origin, jobId: f.host.session.jobId});
                }
            }
            expect((await fetch(f.host.ownerUrl)).status).toBe(200);
        } finally {await f.close();}
    });
});

test('#1230 the real host carries a genuine retained pending question; a fresh picks ask and act refuse by name', async () => {
    const f = await realWindow();
    await joinedVerdictFixture(f.input.root, '2-rigging-answers');
    const question = readProject(f.input.root).questions.find(item => item.editable)!;
    f.input.setRecordPath('project.json');
    const publication = await f.publish();
    const descriptor = await (await fetch(f.locator + '/publications/' + publication.publicationId)).json();
    const routes = jobPublicationRoutes(descriptor.value, f.host.origin);
    const metadata = await (await fetch(routes.api('interview'))).json();
    const shown = metadata.questions.find((item: {set: {id: string}}) => item.set.id === question.set.id);
    expect(shown).toBeDefined();
    expect(Object.hasOwn(shown, 'answer')).toBe(false);
    const generation = f.host.session.status().generation;
    const asked = await (await f.call({...f.input.base(), verb: 'ask', expectedGeneration: generation,
        idempotencyKey: 'actual-interview', publicationId: publication.publicationId,
        subject: {kind: 'interview-picks', questionId: question.set.question, setId: question.set.id}})).json();
    expect(asked).toMatchObject({ok: false, error: {code: 'JOB_REQUEST_INVALID', message: 'Unknown job verb: ask'}});
    expect(f.host.session.status()).toMatchObject({generation, pending: []});
    // A pending picks ask stored before the refusal, with the removed binder's ask-specific option binding, still prepares.
    const historical = {askId: '00000000-0000-4000-8000-000000001230', publicationId: publication.publicationId, status: 'pending' as const,
        subject: {kind: 'interview-picks' as const, questionId: question.set.question, setId: question.set.id},
        source: {...publication.source, optionSet: {id: question.set.id, sha256: question.ref.sha256}}};
    expect(prepareJobForms(descriptor.value, [historical], ask => ask.askId).size).toBe(1);
    const ack = await (await f.ui('displayed', {publicationId: publication.publicationId,
        pageId: 'interview-page', sourceHash: publication.source.sourceHash})).json();
    const before = await jobInputHashes(f.input.root);
    const selections = question.set.asks.map(item => ({itemId: item.id,
        optionId: item.options.find(option => option.kind === 'value' && option.recommended)!.id, otherText: null}));
    const saved = await (await f.ui('acts', {...ack.value, askId: historical.askId, expectedGeneration: f.host.session.status().generation,
        submissionId: 'actual-interview-save', kind: 'interview-picks', value: {questionId: question.set.question, selections, note: '  원문\n'}})).json();
    expect(saved).toMatchObject({ok: false, error: {code: 'JOB_ACT_KIND_DISABLED'}});
    expect(await jobInputHashes(f.input.root)).toEqual(before);
});

test('explicit close ends the real job and a later open starts a fresh incarnation', async () => {
    const f = await realWindow();
    await f.publish();
    const closed = await (await f.call({...f.input.base(), verb: 'close', expectedGeneration: f.host.session.status().generation,
        idempotencyKey: 'explicit-finish', reason: 'finished'})).json();
    expect(closed.ok).toBe(true);
    expect(f.host.session.status().status).toBe('closed');
    const fetchAct = await (await f.call({...f.input.base(), verb: 'fetch-act', actId: 'none'})).json();
    expect(fetchAct.error.code).toBe('JOB_CLOSED');
    const next = await startJobHost(f.hostOptions);
    try {
        expect(next.reused).toBe(false);
        expect(next.session.jobId).not.toBe(f.host.session.jobId);
        expect(next.ownerUrl).not.toBe(f.host.ownerUrl);
    } finally {next.stop();}
});

test('the real UI act stays valid across an unrelated ask while future generations refuse', async () => {
    const f = await realWindow();
    const publication = await f.publish();
    // #1235: the captured sample is the comment-only act@10; the unrelated ask is the rig verdict.
    const displayed = await (await f.ui('displayed', {publicationId: publication.publicationId,
        pageId: 'generation-page', sourceHash: publication.source.sourceHash})).json();
    const captured = {...displayed.value, expectedGeneration: f.host.session.status().generation,
        submissionId: 'generation-save', kind: 'comments', value: {comments: [{text: 'generation save'}]}};
    const unrelated = seedHistoricalVerdictAsk(f.host.session, publication.publicationId, {kind: 'review-verdict', stage: 'rig-review'});
    expect(f.host.session.status().pending).toContainEqual(unrelated);
    const saved = await (await f.ui('acts', captured)).json();
    expect(saved.ok).toBe(true);
    const files = f.host.session.retainedSource(publication.publicationId).seals.map(({path, sha256}) => ({path, sha256}));
    expect(saved.value.source).toEqual({...publication.source, files});
    const future = await (await f.ui('acts', {...captured, submissionId: 'future-generation',
        expectedGeneration: f.host.session.status().generation + 1})).json();
    expect(future.error.code).toBe('JOB_GENERATION_STALE');
});

test('two actual owner event streams can cancel while the managed host remains available', async () => {
    const f = await realWindow();
    await f.publish();
    for (let attempt = 0; attempt < 2; attempt++) {
        const abort = new AbortController();
        const response = await fetch(f.locator + '/events', {signal: abort.signal});
        const reader = response.body!.getReader();
        expect((await reader.read()).done).toBe(false);
        abort.abort();
        await reader.cancel().catch(() => {});
    }
    await Bun.sleep(25);
    expect((await fetch(f.host.ownerUrl)).status).toBe(200);
    const next = await (await f.call({...f.input.base(), verb: 'next', after: null, waitMs: 0})).json();
    expect(next.ok).toBe(true);
});

test('the declared browser inputs publish parts, rig and direction through the real managed host', async () => {
    const f = await scriptedJobWindowFixture();
    try {
        const parts = await f.publish('parts');
        expect(parts.source.selector?.kind).toBe('draft');
        expect(parts.source.parts?.images).toHaveLength(1);
        const partsAsk = seedHistoricalVerdictAsk(f.host.session, parts.publicationId, {kind: 'parts-verdict', draftId: 'synthetic-parts'});
        expect(partsAsk.status).toBe('pending');
        expect(f.host.session.status().pending).toContainEqual(partsAsk);
        const rig = await f.publish('rig');
        expect(rig.source.selector).toEqual({kind: 'rig', version: 2});
        // #1235: the rig sample ask is the rig verdict; the interview binding has its own retained-question test.
        const verdict = seedHistoricalVerdictAsk(f.host.session, rig.publicationId, {kind: 'review-verdict', stage: 'rig-review'});
        expect(verdict.status).toBe('pending');
        expect(f.host.session.status().pending).toContainEqual(verdict);
        const direction = await f.publish('direction');
        expect(direction.source.direction?.sha256).toMatch(/^[a-f0-9]{64}$/);
        const descriptor = await (await fetch(f.locator + '/publications/' + direction.publicationId)).json();
        const metadata = await (await fetch(f.host.origin + descriptor.value.routes.apiBase + 'review')).json();
        expect(metadata.direction.camera.space).toBe('rig-world-y-up');
        expect(metadata.capabilities.audio).toBe(false);
        expect(metadata.sourceHash).toBe(direction.source.sourceHash);
    } finally {await f.close();}
});
