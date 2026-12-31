import {afterEach, expect, spyOn, test} from 'bun:test';
import {Database} from 'bun:sqlite';
import {randomUUID} from 'node:crypto';
import {mkdir, readFile, rename, rm, utimes, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {JobError, JobStore} from '../src/job-store.ts';
import {JobSession} from '../src/job-session.ts';
import {jobSnapshotHash} from '../src/job-source.ts';
import {createJobRequestContext, jobHostIdentity} from '../src/job-front.ts';
import {closeRequest, createLifecycleFixtures} from './helpers/job-snapshot-lifecycle.ts';

const {fixture, cleanup} = createLifecycleFixtures();
afterEach(cleanup);

function deferred<Value>() {
  let resolve!: (value: Value) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<Value>((yes, no) => {resolve = yes; reject = no;});
  return {promise, resolve, reject};
}
function readCount(f: Awaited<ReturnType<typeof fixture>>): number {
  const database = new Database(join(f.state, 'jobs.sqlite'));
  try {
    return database.query<{count: number}, [string]>(
      'SELECT count(*) AS count FROM job_snapshot_reads WHERE job_id=?').get(f.session.jobId)!.count;
  } finally { database.close(); }
}

for (const ending of ['eof', 'cancel', 'dispose-eof', 'dispose-cancel']) {
  test(`stage3 stream ${ending} succeeds while unrelated ownership cleanup stays observable and retryable`, async () => {
    const f = await fixture(), a = await f.publish();
    const retainedA = f.session.retainedSource(a.publicationId);
    const bytes = await readFile(join(retainedA.snapshotRoot, 'out/rigid.png'));
    const options = {root: f.root, stateDir: f.state, fingerprint: 'f'.repeat(64),
      reviewer: {id: 'declared-owner', role: 'owner' as const}};
    const context = createJobRequestContext(f.session, options, f.origin, jobHostIdentity(options), async () => '');
    const display = f.session.displayPublication(a.publicationId);
    const response = await context.fetch(new Request(f.origin + display.routes.assetsBase + 'rigid.png'));
    expect(response.status).toBe(200);
    const b = await f.publish(), retainedB = f.session.retainedSource(b.publicationId);
    const originalB = await readFile(retainedB.manifestPath), parked = retainedB.snapshotRoot + '-stage3';
    const closer = new JobSession(options), request = closeRequest(f);
    const close = () => closer.execute(request, new AbortController().signal).then(
      value => ({value}), error => ({code: error.code, message: error.message}));
    await rename(retainedB.snapshotRoot, parked);
    await mkdir(retainedB.snapshotRoot, {mode: 0o700});
    await writeFile(join(retainedB.snapshotRoot, 'preserve'), 'replacement bytes');
    try {
      const closed = await close();
      expect('code' in closed && closed.code).toBe('JOB_SOURCE_UNRETAINABLE');
      if (ending.startsWith('dispose')) f.session.dispose();
      const body = await (ending.endsWith('cancel') ? response.body!.cancel().then(() => Buffer.alloc(0)) : response.arrayBuffer().then(value => Buffer.from(value)))
        .then(value => ({value, code: null}), error => ({value: null, code: error.code, message: error.message}));
      const retried = await close();
      console.log(JSON.stringify({control: 'STAGE3_EOF_UNRELATED', ending,
        close: closed, body: {code: body.code, bytes: body.value?.length}, retry: retried}));
      expect(body.code).toBeNull();
      if (!ending.endsWith('cancel')) expect(body.value).toEqual(bytes);
      expect(readCount(f)).toBe(0);
      expect('code' in retried && retried.code).toBe('JOB_SOURCE_UNRETAINABLE');
      expect(await readFile(join(parked, 'out/review.json'))).toEqual(originalB);
      expect(await readFile(join(retainedB.snapshotRoot, 'preserve'), 'utf8')).toBe('replacement bytes');
      await rm(retainedB.snapshotRoot, {recursive: true});
      await rename(parked, retainedB.snapshotRoot);
      expect('code' in await close()).toBe(false);
      await expect(readFile(retainedB.manifestPath)).rejects.toMatchObject({code: 'ENOENT'});
    } finally {
      await response.body?.cancel().catch(() => {});
      context.stop(); closer.dispose();
      try {
        await readFile(join(parked, 'out/review.json'));
        await rm(retainedB.snapshotRoot, {recursive: true, force: true});
        await rename(parked, retainedB.snapshotRoot);
      } catch (error) {if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;}
    }
  });
}

test('stage3 count bookkeeping failure stays visible and preserves bytes after proven file EOF', async () => {
  const f = await fixture(), publication = await f.publish();
  const retained = f.session.retainedSource(publication.publicationId);
  const response = await f.session.readPublicationResponse(publication.publicationId, async () => new Response('valid bytes'));
  expect((await (await f.call(closeRequest(f))).json()).ok).toBe(true);
  const fault = spyOn(JobStore.prototype, 'endSnapshotRead').mockImplementation(() => {
    throw new JobError('JOB_STORAGE_FAILED', 'CONTROL_COUNT_WRITE_FAILED');
  });
  try {
    await expect(response.text()).rejects.toMatchObject({code: 'JOB_STORAGE_FAILED', message: 'CONTROL_COUNT_WRITE_FAILED'});
    expect(readCount(f)).toBe(1);
    expect(await readFile(retained.manifestPath)).toBeInstanceOf(Buffer);
  } finally {fault.mockRestore();}
});

test('stage3 real stream failure stays visible and an unproven cancellation preserves its count', async () => {
  const f = await fixture(), publication = await f.publish();
  const response = await f.session.readPublicationResponse(publication.publicationId, async () =>
    new Response(new ReadableStream<Uint8Array>({start(controller) {controller.error(new Error('CONTROL_READ_FAILED'));}})));
  await expect(response.arrayBuffer()).rejects.toThrow('CONTROL_READ_FAILED');
  expect(readCount(f)).toBe(1);
});

for (const rejected of [false, true]) {
  test(`stage2 P1 ${rejected ? 'rejected' : 'delayed'} cancellation preserves the durable read until proven completion`, async () => {
    const f = await fixture(), publication = await f.publish();
    const retained = f.session.retainedSource(publication.publicationId);
    const entered = deferred<void>(), gate = deferred<void>(), pulling = deferred<void>();
    const response = await f.session.readPublicationResponse(publication.publicationId, async () =>
      new Response(new ReadableStream<Uint8Array>({
        pull() {pulling.resolve();},
        cancel() {entered.resolve(); return gate.promise;},
      }, {highWaterMark: 0})));
    const reader = response.body!.getReader(), pending = reader.read();
    await pulling.promise;
    expect((await (await f.call(closeRequest(f))).json()).ok).toBe(true);
    const cancellation = reader.cancel('controlled pending cancellation').then(
      () => ({error: null}), error => ({error: String(error)}));
    await entered.promise;
    expect((await pending).done).toBe(true);
    await Promise.resolve();
    const beforeCount = readCount(f);
    const beforeBytes = await readFile(retained.manifestPath).then(() => true, () => false);
    if (rejected) gate.reject(new Error('CONTROL_CANCEL_UNPROVEN'));
    else gate.resolve();
    const result = await cancellation;
    const afterCount = readCount(f);
    const afterBytes = await readFile(retained.manifestPath).then(() => true, () => false);
    console.log(JSON.stringify({control: rejected ? 'STAGE2_CANCEL_REJECT' : 'STAGE2_CANCEL_DELAY',
      beforeCount, beforeBytes, afterCount, afterBytes, result}));
    if (rejected) {
      expect(result.error).toContain('CONTROL_CANCEL_UNPROVEN');
      expect(afterCount).toBe(1);
      expect(afterBytes).toBe(true);
    } else {
      expect(beforeCount).toBe(1);
      expect(beforeBytes).toBe(true);
      expect(result.error).toBeNull();
      expect(afterCount).toBe(0);
      expect(afterBytes).toBe(false);
    }
  });
}

test('an actual front file response pins bytes across a second session close until its complete body is consumed', async () => {
  const f = await fixture(), publication = await f.publish();
  const retained = f.session.retainedSource(publication.publicationId);
  const file = join(retained.snapshotRoot, 'out/rigid.png'), before = await readFile(file);
  const options = {root: f.root, stateDir: f.state, fingerprint: 'f'.repeat(64),
    reviewer: {id: 'declared-owner', role: 'owner' as const}};
  const context = createJobRequestContext(f.session, options, f.origin, jobHostIdentity(options), async () => '');
  const display = f.session.displayPublication(publication.publicationId);
  const response = await context.fetch(new Request(f.origin + display.routes.assetsBase + 'rigid.png'));
  expect(response.status).toBe(200);
  const second = new JobSession(options);
  const request = closeRequest(f);
  try {
    await second.execute({...request, verb: 'close'}, new AbortController().signal);
    expect(await readFile(file)).toEqual(before);
    expect(f.session.busy).toBe(true);
    expect(Buffer.from(await response.arrayBuffer())).toEqual(before);
    expect(f.session.busy).toBe(false);
    await expect(readFile(file)).rejects.toMatchObject({code: 'ENOENT'});
    const store = new JobStore(f.state);
    try {
      const tombstone = store.snapshotTombstone(f.session.jobId, publication.publicationId)!;
      expect(tombstone).toMatchObject({publicationId: publication.publicationId,
        snapshotHash: jobSnapshotHash(retained.seals), reason: 'closed'});
      expect(Number.isFinite(Date.parse(tombstone.reclaimedAt))).toBe(true);
      expect(() => store.beginSnapshotRead(f.session.jobId, publication.publicationId,
        tombstone.snapshotHash, retained.snapshotRoot)).toThrow('JOB_SNAPSHOT_RECLAIMED');
      await second.execute({...request, verb: 'close'}, new AbortController().signal);
      expect(store.snapshotTombstone(f.session.jobId, publication.publicationId)).toEqual(tombstone);
    } finally { store.close(); }
  } finally { context.stop(); second.dispose(); }
});

test('cancel explicitly drains a response and permits reclamation, including disposal during the read', async () => {
  const f = await fixture(), publication = await f.publish();
  const retained = f.session.retainedSource(publication.publicationId);
  let cancelled = false;
  const response = await f.session.readPublicationResponse(publication.publicationId, async () =>
    new Response(new ReadableStream<Uint8Array>({cancel() {cancelled = true;}})));
  expect((await (await f.call(closeRequest(f))).json()).ok).toBe(true);
  f.session.dispose();
  expect(await readFile(retained.manifestPath)).toBeInstanceOf(Buffer);
  await response.body!.cancel();
  expect(cancelled).toBe(true);
  await expect(readFile(retained.manifestPath)).rejects.toMatchObject({code: 'ENOENT'});
});

test('only explicit read completion drains a durable count and unknown old preparations never expire', async () => {
  const f = await fixture(), publication = await f.publish();
  const retained = f.session.retainedSource(publication.publicationId), store = new JobStore(f.state);
  const orphan = join(f.state, 'snapshots', randomUUID());
  await mkdir(orphan, {mode: 0o700});
  await writeFile(join(orphan, 'unclaimed'), 'unknown preparation');
  await utimes(orphan, new Date(0), new Date(0));
  const readId = store.beginSnapshotRead(f.session.jobId, publication.publicationId,
    jobSnapshotHash(retained.seals), retained.snapshotRoot);
  const request = closeRequest(f);
  try {
    expect((await (await f.call(request)).json()).ok).toBe(true);
    expect(await readFile(retained.manifestPath)).toBeInstanceOf(Buffer);
    await expect(f.session.reclaimSnapshot(publication.publicationId, jobSnapshotHash(retained.seals)))
      .rejects.toMatchObject({code: 'JOB_SOURCE_UNRETAINABLE', message: 'JOB_SNAPSHOT_PINNED'});
    expect(await readFile(join(orphan, 'unclaimed'), 'utf8')).toBe('unknown preparation');
    store.endSnapshotRead(readId);
    expect((await (await f.call(request)).json()).ok).toBe(true);
    await expect(readFile(retained.manifestPath)).rejects.toMatchObject({code: 'ENOENT'});
    expect(await readFile(join(orphan, 'unclaimed'), 'utf8')).toBe('unknown preparation');
  } finally { store.close(); }
});
