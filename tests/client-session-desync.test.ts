import {expect, test} from 'bun:test';
import {createJobWindowTransport, jobWindowAccess, startJobWindowEvents} from '../web/job-session.ts';
import {runRebuild, type RebuildJobView} from '../web/rebuild-client.ts';
import {fixturePublication, harness} from './helpers/job-window-fixture.ts';

const access = jobWindowAccess('http://127.0.0.1/jobs/window-fixture/', null, () => {});

test('a late display receipt rolls back after the window switches publication', async () => {
    const h = harness();
    await h.publish(1);
    const stale = fixturePublication(2).publication.publicationId;
    let entered!: () => void, release!: () => void;
    const waiting = new Promise<void>(resolve => { entered = resolve; });
    const pending = new Promise<void>(resolve => { release = resolve; });
    h.acknowledgeWith(async () => {
        entered();
        await pending;
        return {ok: true, value: {pageId: 'page-one', publicationId: stale, displayedNonce: 'late'}};
    });
    const second = h.publish(2);
    await waiting;
    h.acknowledgeWith(null);
    const third = h.publish(3);
    release();
    const [, current] = await Promise.all([second, third]);
    expect(h.rollbacks).toEqual([stale]);
    expect(h.window.state().receipt?.publicationId).toBe(current.publication.publicationId);
    expect(h.live()?.display.publication.publicationId).toBe(current.publication.publicationId);
    expect(h.notices.some(state => state.receipt?.displayedNonce === 'late')).toBe(false);
});

function poll(snapshots: Partial<RebuildJobView>[], seen: string[]) {
    const job: RebuildJobView = {
        id: 'a'.repeat(64), lines: ['start'], status: 'running', reused: false,
        producerLine: null, exitCode: null, wallMs: {remesh: null, compile: null}, build: null,
        producer: {package: '@rig-c/parts', version: '1.0.0'}, compiler: {package: 'rig-c', version: '1.0.0'},
        request: {part: 'part', regions: [], configHash: 'b'.repeat(64), entrySha256: 'c'.repeat(64)},
    };
    return runRebuild(job.request, {
        post: async () => job,
        get: async id => {
            expect(id).toBe(job.id);
            if (!snapshots.length) throw new Error('unexpected poll');
            return {...job, ...snapshots.shift()};
        },
        sleep: async () => {},
        onLine: line => seen.push(line),
    });
}

test('duplicate rebuild snapshots deliver each line once', async () => {
    const seen: string[] = [];
    const result = await poll([{}, {}, {status: 'failed', lines: ['start', 'stop']}], seen);
    expect(result.status).toBe('failed');
    expect(seen).toEqual(['start', 'stop']);
});

test('a different rebuild cannot acknowledge the polled job', async () => {
    const seen: string[] = [];
    await expect(poll([{id: 'd'.repeat(64), status: 'built', lines: ['start', 'foreign']}], seen))
        .rejects.toThrow('REBUILD_JOB_MISMATCH');
    expect(seen).toEqual(['start']);
});

test('reordered cumulative rebuild lines cannot silently replace earlier progress', async () => {
    const seen: string[] = [];
    await expect(poll([{lines: ['start', 'compile']}, {status: 'failed', lines: ['compile', 'start']}], seen))
        .rejects.toThrow('REBUILD_JOB_MISMATCH');
    expect(seen).toEqual(['start', 'compile']);
});

test('malformed session success and failure envelopes are refused by name', async () => {
    for (const payload of [{ok: true}, {ok: true, value: null}, {ok: false}, {ok: false, error: {}}]) {
        const transport = createJobWindowTransport(access, Object.assign(async () => Response.json(payload), {preconnect: fetch.preconnect}));
        await expect(transport.readPublication('missing')).rejects.toThrow('JOB_REQUEST_INVALID');
    }
});

test('disconnect racing abort releases the event reader without reconnect or refusal', async () => {
    const stop = new AbortController();
    const calls: unknown[] = [];
    const body = new ReadableStream<Uint8Array>({
        pull(controller) {
            controller.error(new Error('disconnected'));
            stop.abort();
        },
    }, {highWaterMark: 0});
    const subscription = startJobWindowEvents({
        access, signal: stop.signal,
        fetcher: Object.assign(async () => { calls.push('connect'); return new Response(body); }, {preconnect: fetch.preconnect}),
        event: event => calls.push(event), refused: error => calls.push(error),
    });
    await subscription.done;
    expect(stop.signal.aborted).toBe(true);
    expect(body.locked).toBe(false);
    expect(calls).toEqual(['connect']);
});
