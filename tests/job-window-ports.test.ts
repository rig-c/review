import { describe, expect, test } from 'bun:test';
import { JOB_COMMENT_ONLY_ACT_SCHEMA, type JobDisplayReceipt, type JobResult, type JobModelSourceBinding } from '../src/job-contract.ts';
import { createJobWindowFixture, fixturePublication, fixtureAct, harness } from './helpers/job-window-fixture.ts';

function deferred<Value>() {
    let resolve!: (value: Value) => void;
    const promise = new Promise<Value>(done => { resolve = done; });
    return { promise, resolve };
}

test('#1233 comment retry stays receipt-bound and leaves a historical verdict ask pending', async () => {
    const h = harness(), verdict = fixtureAct('review-verdict');
    const display = await h.publish(1, verdict.source);
    const ask = {askId: verdict.askId, publicationId: display.publication.publicationId,
        subject: {kind: 'review-verdict' as const, stage: 'rig-review' as const}, source: verdict.source, status: 'pending' as const};
    h.fixture.pending(ask, 2);
    h.window.event(h.fixture.events.at(-1)!);
    const {askId: _askId, ...identity} = verdict;
    const act = {...identity, schema: JOB_COMMENT_ONLY_ACT_SCHEMA, kind: 'comments', value: {comments: [{text: 'original words'}]}} as const;
    h.fixture.returnAct(act);
    const input = {...h.window.state().receipt!, expectedGeneration: 2, submissionId: 'comment-attempt',
        kind: 'comments', value: act.value} as const;
    expect(await h.window.submit(input)).toEqual({ok: true, value: act});
    h.window.event({type: 'act', jobId: h.fixture.jobId, cursor: 'comment-finalized', generation: 3, act});
    expect(await h.window.submit(input)).toEqual({ok: true, value: act});
    expect(h.fixture.submissions).toHaveLength(2);
    expect(h.fixture.submissions[0]!.body).toEqual(h.fixture.submissions[1]!.body);
    expect(h.window.state().pending).toEqual([ask]);

    await h.publish(2);
    const stale = await h.window.submit(input);
    expect(stale).toMatchObject({ok: false, error: {code: 'JOB_ACT_SOURCE_STALE'}});
    expect(h.fixture.submissions).toHaveLength(2);
});
describe('job window on the frozen host ports', () => {
    test('the fake implements replay and abort through subscribeJob', async () => {
        const f = createJobWindowFixture();
        f.publish(fixturePublication(1));
        f.publish(fixturePublication(2));
        const controller = new AbortController();
        const stream = f.ports.subscribeJob({ jobId: f.jobId, after: '1', signal: controller.signal })[Symbol.asyncIterator]();
        expect((await stream.next()).value?.cursor).toBe('2');
        const waiting = stream.next();
        controller.abort();
        expect((await waiting).done).toBe(true);
        expect(await f.ports.jobLiveness(f.jobId)).toEqual({ ok: true, value: { active: true, busy: false } });
        f.close(3);
        expect(await f.ports.jobLiveness(f.jobId)).toEqual({ ok: true, value: { active: false, busy: false } });
    });
    test('three pinned publications commit and retire each old view after acknowledgment', async () => {
        const h = harness();
        await h.publish(1);
        await h.publish(2);
        await h.publish(3);
        expect(h.window.state().displayed?.publication.publicationId).toBe('publication-3');
        expect(h.window.state().previousLabel).toBe('Rig 2');
        expect(h.fixture.acknowledgments).toHaveLength(3);
        expect(h.disposed).toEqual(['publication-1', 'publication-2']);
        h.window.stop();
    });
    test('all preparation finishes before commit and display acknowledgment', async () => {
        const h = harness();
        await h.publish(1);
        const ready = deferred<void>();
        const entered = deferred<void>();
        h.prepareWith(async () => { entered.resolve(); await ready.promise; });
        const publishing = h.publish(2);
        await entered.promise;
        expect(h.live()?.display.publication.publicationId).toBe('publication-1');
        expect(h.fixture.acknowledgments).toHaveLength(1);
        // Capture is at commit, after these edits made while assets were preparing.
        h.live()!.draft.words = '  새 결과 준비 중에도 쓴 원문\n';
        ready.resolve();
        await publishing;
        expect(h.window.state().retainedDrafts).toEqual([{
                publicationId: 'publication-1', sourceHash: fixturePublication(1).publication.source.sourceHash,
                source: fixturePublication(1).publication.source,
                label: 'Rig 1', value: { words: '  새 결과 준비 중에도 쓴 원문\n' },
            }]);
    });
    test('a preparation failure keeps the old form, source and nonce', async () => {
        const h = harness();
        await h.publish(1);
        h.live()!.draft.words = 'original';
        const before = h.live();
        const receipt = h.window.state().receipt;
        h.prepareWith(async () => { throw new Error('ASSET_LOAD_FAILED'); });
        await h.publish(2);
        expect(h.live()).toBe(before);
        expect(h.window.state().receipt).toBe(receipt);
        expect(h.window.state().error).toBe('ASSET_LOAD_FAILED');
        expect(h.fixture.acknowledgments).toHaveLength(1);
        expect(h.window.state().retainedDrafts).toHaveLength(0);
    });
    test('a failed display acknowledgment rolls back atomically', async () => {
        const h = harness();
        await h.publish(1);
        const old = h.live();
        h.fixture.failAcknowledgment({ ok: false, error: { code: 'JOB_DISPLAY_MISMATCH', message: 'refused' } });
        await h.publish(2);
        expect(h.live()).toBe(old);
        expect(h.window.state().displayed?.publication.publicationId).toBe('publication-1');
        expect(h.window.state().receipt?.publicationId).toBe('publication-1');
        expect(h.rollbacks).toEqual(['publication-2']);
        expect(h.disposed).toEqual(['publication-2']);
    });
    test('a foreign page receipt cannot acknowledge the displayed source', async () => {
        const h = harness();
        h.acknowledgeWith(async () => ({ ok: true, value: {
                publicationId: 'publication-1', pageId: 'another-page', displayedNonce: 'foreign',
            } }));
        await h.publish(1);
        expect(h.live()).toBe(null);
        expect(h.window.state().receipt).toBe(null);
        expect(h.window.state().error).toBe('JOB_DISPLAY_MISMATCH');
    });
    test('#774 a model-less publication reaches empty preparation and display acknowledgment without rewriting its visual status',async()=>{
        const h=harness(),candidate=fixturePublication();

        const empty={...candidate,publication:{...candidate.publication,source:{...candidate.publication.source,model:null,selector:null},visual:{status:'unavailable' as const,code:'MODEL_UNAVAILABLE'}}};
        h.fixture.publish(empty);h.window.event(h.fixture.events.at(-1)!);await h.window.settled();
        expect(h.window.state().error).toBeNull();expect(h.fixture.acknowledgments).toHaveLength(1);
        expect(h.live()!.display.publication.visual).toEqual({status:'unavailable',code:'MODEL_UNAVAILABLE'});
        expect(h.live()!.display.publication.source).toEqual(empty.publication.source);h.window.stop();
    });
    test('an unavailable visual stops before preparing or acknowledging it', async () => {
        const h = harness();
        await h.publish(1);
        const candidate = fixturePublication(2);
        h.fixture.publish({ ...candidate, publication: { ...candidate.publication, visual: {
                    status: 'unavailable', code: 'REQUIRED_VISUAL_UNAVAILABLE',
                } } });
        h.window.event(h.fixture.events.at(-1)!);
        await h.window.settled();
        expect(h.live()?.display.publication.publicationId).toBe('publication-1');
        expect(h.window.state().error).toBe('REQUIRED_VISUAL_UNAVAILABLE');
        expect(h.fixture.acknowledgments).toHaveLength(1);
    });
    test('superseding a candidate during prepare discards it without acknowledgment', async () => {
        const h = harness();
        await h.publish(1);
        const entered = deferred<void>();
        h.prepareWith(async (display, signal) => {
            if (display.publication.publicationId !== 'publication-2')
                return;
            entered.resolve();
            await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }));
        });
        const second = h.publish(2);
        await entered.promise;
        const third = h.publish(3);
        await Promise.all([second, third]);
        expect(h.fixture.acknowledgments.map(row => (row.body as {
            publicationId: string;
        }).publicationId)).toEqual(['publication-1', 'publication-3']);
        expect(h.live()?.display.publication.publicationId).toBe('publication-3');
        expect(h.disposed).toContain('publication-2');
    });
    test('pending questions arrive without replacing the document or current forms', async () => {
        const h = harness();
        const display = await h.publish(1);
        const live = h.live();
        h.fixture.pending({ askId: 'checkpoint-ask', publicationId: display.publication.publicationId,
            subject: { kind: 'checkpoint', checkpointId: 'silhouette' }, source: display.publication.source,
            status: 'pending' }, 2);
        h.window.event(h.fixture.events.at(-1)!);
        expect(h.live()).toBe(live);
        expect(h.window.state().generation).toBe(2);
        expect(h.window.state().pending[0]?.askId).toBe('checkpoint-ask');
        expect(h.fixture.acknowledgments).toHaveLength(1);
    });
    test('an old captured submission is refused before transport after a swap', async () => {
        const h = harness();
        await h.publish(1);
        const old = h.window.state().receipt!;
        await h.publish(2);
        const result = await h.window.submit({
            kind: 'checkpoint', publicationId: old.publicationId, pageId: old.pageId,
            displayedNonce: old.displayedNonce, expectedGeneration: 1, askId: 'old-ask',
            submissionId: 'one', value: { checkpointId: 'silhouette', outcome: 'pass', words: 'exact' },
        });
        expect(result.ok).toBe(false);
        if (!result.ok)
            expect(result.error.code).toBe('JOB_ACT_SOURCE_STALE');
        expect(h.fixture.submissions).toHaveLength(0);
    });
});

test('superseding while an acknowledgment is in flight rolls back before the next commit', async () => {
    const h = harness();
    await h.publish(1);
    h.live()!.draft.words = 'old draft';
    const acknowledged = deferred<JobResult<JobDisplayReceipt>>();
    const entered = deferred<void>();
    h.acknowledgeWith(() => { entered.resolve(); return acknowledged.promise; });
    const second = h.publish(2);
    await entered.promise;
    expect(h.live()?.display.publication.publicationId).toBe('publication-2');
    expect(h.window.state().receipt?.publicationId).toBe('publication-1');
    const third = h.publish(3);
    h.acknowledgeWith(null);
    acknowledged.resolve({ ok: true, value: { publicationId: 'publication-2', pageId: 'page-one', displayedNonce: 'obsolete' } });
    await Promise.all([second, third]);
    expect(h.rollbacks).toEqual(['publication-2']);
    expect(h.window.state().displayed?.publication.publicationId).toBe('publication-3');
    expect(h.window.state().receipt?.publicationId).toBe('publication-3');
    expect(h.window.state().retainedDrafts[0]?.value).toEqual({ words: 'old draft' });
});
describe('C2 semantic fixture coverage', () => {
    for (const kind of ['interview-picks', 'checkpoint', 'parts-verdict', 'review-verdict', 'signoff'] as const) {
        test(kind + ' keeps the displayed plan/parts binding and accepts empty words', async () => {
            const h = harness();
            const act = fixtureAct(kind, '');
            await h.publish(1, act.source);
            h.fixture.returnAct(act);
            const receipt = h.window.state().receipt!;
            // The host resolves checkpoint planStepId from its validated ask, never from browser data.
            const value = act.kind === 'checkpoint' ? {
                checkpointId: act.value.checkpointId, outcome: act.value.outcome, words: act.value.words,
            } : act.value;
            const submission = {
                publicationId: receipt.publicationId, pageId: receipt.pageId, displayedNonce: receipt.displayedNonce,
                askId: act.askId, expectedGeneration: h.window.state().generation, submissionId: 'submission-' + kind,
                kind, value,
            } as import('../src/job-contract.ts').JobUISubmission;
            const result = await h.window.submit(submission);
            expect(result).toEqual({ ok: true, value: act });
            const sent = h.fixture.submissions[0]!.body as Record<string, unknown>;
            expect(sent).not.toHaveProperty('source');
            expect(sent).not.toHaveProperty('authority');
            expect(sent).not.toHaveProperty('reviewer');
            if (act.kind === 'checkpoint') {
                expect(sent.value).not.toHaveProperty('planStepId');
                expect(sent.value).not.toHaveProperty('stage');
                expect(act.value.words).toBe('');
            }
            else if (act.kind === 'interview-picks')
                expect(act.value.note).toBe('');
            else
                expect(act.value.words).toBe('');
            expect(act.authority.reviewer).toEqual({ id: 'fixture-owner', role: 'owner' });
            expect(act.source.plan).toEqual({ steps: [{ id: 'inspect-body', hash: 'b'.repeat(64) }] });
            expect(act.source.plan).not.toHaveProperty('revision');
            expect(act.source.parts!.images.map(image => image.path)).toEqual([
                'parts/alternate.png', 'parts/attachment.png', 'parts/base.png', 'parts/depth.png',
            ]);
        });
    }
    test('whitespace-only words and Other text remain byte-for-byte human text', () => {
        const words = '  \n\t ';
        const act = fixtureAct('interview-picks', words);
        if (act.kind !== 'interview-picks')
            throw new Error('fixture kind');
        expect(act.value.note).toBe(words);
        expect(act.value.selections[0]?.otherText).toBe('  원래 표현\n');
        const signoff = fixtureAct('signoff', words);
        if (signoff.kind !== 'signoff')
            throw new Error('fixture kind');
        expect(signoff.value.decision).toBe('approved');
        expect(signoff.value.words).toBe(words);
    });
});
test('a route descriptor with changed plan or referenced parts refuses despite equal model bytes', async () => {
    for (const component of ['plan', 'parts'] as const) {
        const h = harness();
        await h.publish(1);
        const display = fixturePublication(2);
        const source = fixtureAct('signoff').source;
        const published = { ...display, publication: { ...display.publication, source } };
        h.fixture.publish(published);
        const moved = structuredClone(published);
        if (component === 'plan') {
            Object.assign(moved.publication.source, { plan: { steps: [{ id: 'another-step', hash: '7'.repeat(64) }] } });
        }
        else {
            Object.assign(moved.publication.source, { parts: { ...source.parts!, images: source.parts!.images.slice(1) } });
        }
        h.fixture.publications.set(display.publication.publicationId, moved);
        h.window.event(h.fixture.events.at(-1)!);
        await h.window.settled();
        expect(h.window.state().error).toBe('JOB_DISPLAY_MISMATCH');
        expect(h.window.state().displayed?.publication.publicationId).toBe('publication-1');
        expect(h.fixture.acknowledgments).toHaveLength(1);
    }
});

test('a cleanup failure after acknowledgment cannot roll the screen back under the new nonce', async () => {
    const h = harness();
    await h.publish(1);
    h.failCleanup();
    await h.publish(2);
    expect(h.live()?.display.publication.publicationId).toBe('publication-2');
    expect(h.window.state().displayed?.publication.publicationId).toBe('publication-2');
    expect(h.window.state().receipt?.publicationId).toBe('publication-2');
    expect(h.window.state().error).toBe('JOB_WINDOW_CLEANUP_FAILED');
    expect(h.rollbacks).toEqual([]);
});
test('the new displayed source accepts comments while the old draft keeps its full binding', async () => {
    const h = harness();
    const fixtureSource = fixtureAct('review-verdict').source;
    const first: JobModelSourceBinding = fixtureSource;
    await h.publish(1, first);
    h.live()!.draft.words = '  original words\n';
    const second = { ...first, sourceHash: '6'.repeat(64), package: { ...first.package, revision: '2' },
        selector: { kind: 'rig' as const, version: 2 }, plan: { steps: [{ id: 'inspect-rebuild', hash: '5'.repeat(64) }] } };
    await h.publish(2, second);
    const old = h.window.state().retainedDrafts[0]!;
    expect(old.publicationId).toBe('publication-1');
    expect(old.sourceHash).toBe(first.sourceHash);
    expect(old.source).toEqual(first);
    expect(old.value).toEqual({ words: '  original words\n' });
    const {askId: _askId, ...identity} = fixtureAct('review-verdict');
    const act = {...identity, schema: JOB_COMMENT_ONLY_ACT_SCHEMA, kind: 'comments', publicationId: 'publication-2',
        source: second, value: {comments: [{text: 'New source comment'}]}} as const;
    h.fixture.returnAct(act);
    const receipt = h.window.state().receipt!;
    const result = await h.window.submit({kind: 'comments', ...receipt,
        expectedGeneration: h.window.state().generation, submissionId: 'new-source-comments', value: act.value});
    expect(result).toEqual({ ok: true, value: act });
    expect(h.fixture.submissions[0]!.body).toMatchObject({ publicationId: 'publication-2', displayedNonce: receipt.displayedNonce });
    expect(h.window.state().retainedDrafts[0]).toEqual(old);
});

test('an unrelated ask cannot locally stale a captured submission for the same displayed pending ask', async () => {
    const h = harness();
    const act = fixtureAct('checkpoint');
    await h.publish(1, act.source);
    h.fixture.returnAct(act);
    const original = {askId: act.askId, publicationId: act.publicationId, source: act.source,
        subject: {kind: 'checkpoint' as const, checkpointId: 'inspect-body'}, status: 'pending' as const};
    h.fixture.pending(original, 2);
    h.window.event(h.fixture.events.at(-1)!);
    const receipt = h.window.state().receipt!;
    const captured = {...receipt, askId: act.askId, expectedGeneration: 2, submissionId: 'captured-still-current',
        kind: 'checkpoint' as const, value: {checkpointId: 'inspect-body', outcome: 'pass' as const, words: ''}};
    h.fixture.pending({...original, askId: 'unrelated-question'}, 3);
    h.window.event(h.fixture.events.at(-1)!);
    expect(await h.window.submit(captured)).toEqual({ok: true, value: act});
    expect(h.fixture.submissions).toHaveLength(1);
    const future = await h.window.submit({...captured, expectedGeneration: 4, submissionId: 'future'});
    expect(future.ok).toBe(false);
    expect(h.fixture.submissions).toHaveLength(1);
});
