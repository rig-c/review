import {seedHistoricalVerdictAsk} from './helpers/historical-verdict-ask.ts';
import {afterEach, expect, test} from 'bun:test';
import {Database} from 'bun:sqlite';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {JobStore} from '../src/job-store.ts';
import {jobSnapshotHash} from '../src/job-source.ts';
import {closeRequest, createLifecycleFixtures, stored} from './helpers/job-snapshot-lifecycle.ts';

const {fixture, cleanup} = createLifecycleFixtures();
afterEach(cleanup);

test('private snapshot hash preserves ordered seals, fixed keys and literal Unicode', () => {
  const a = 'a'.repeat(64), b = 'b'.repeat(64);
  const seals = [{sha256: a, path: '각/é.png'}, {path: 'é.png', sha256: b}];
  const literal = `[{"path":"각/é.png","sha256":"${a}"},{"path":"é.png","sha256":"${b}"}]`;
  expect(jobSnapshotHash(seals)).toBe(createHash('sha256').update(literal, 'utf8').digest('hex'));
  expect(jobSnapshotHash([...seals].reverse())).not.toBe(jobSnapshotHash(seals));
  expect(jobSnapshotHash([{path: '각/é.png', sha256: a}, seals[1]])).not.toBe(jobSnapshotHash(seals));
});

test('planted reclaim refuses every open publication including superseded, pending and displayed roots without changing bytes', async () => {
  const f = await fixture(), first = await f.publish();
  const retained = f.session.retainedSource(first.publicationId);
  const before = await readFile(retained.manifestPath);
  seedHistoricalVerdictAsk(f.session, first.publicationId, {kind: 'review-verdict', stage: 'rig-review'});
  await f.display(first);
  await expect(f.session.reclaimSnapshot(first.publicationId, jobSnapshotHash(retained.seals)))
    .rejects.toMatchObject({code: 'JOB_SOURCE_UNRETAINABLE', message: 'JOB_SNAPSHOT_PINNED'});
  await f.publish();
  await expect(f.session.reclaimSnapshot(first.publicationId, jobSnapshotHash(retained.seals)))
    .rejects.toMatchObject({code: 'JOB_SOURCE_UNRETAINABLE', message: 'JOB_SNAPSHOT_PINNED'});
  expect(await readFile(retained.manifestPath)).toEqual(before);
  const store = new JobStore(f.state);
  try { expect(store.snapshotTombstone(f.session.jobId, first.publicationId)).toBeNull(); }
  finally { store.close(); }
});

test('finalized consumer acts permanently pin exact sealed bytes and original replay values through close', async () => {
  const f = await fixture(), publication = await f.publish();
  const retained = f.session.retainedSource(publication.publicationId);
  const before = await Promise.all(retained.seals.map(seal => readFile(join(retained.snapshotRoot, seal.path))));
  // #1235: the finalized sample act is the comment-only act@10.
  const page = await f.display(publication);
  const submission = {...page, expectedGeneration: f.session.status().generation,
    submissionId: 'preserved-act', kind: 'comments', value: {comments: [{text: '  exact\nwords  '}]}};
  const saved = await f.ports.commitUIAct(f.session.jobId, f.uiRequest(submission));
  expect(saved.ok).toBe(true);
  if (!saved.ok) throw new Error('Expected finalized act');
  const grant = f.session.writerGrant();
  const fetched = await (await f.call({...f.base(), verb: 'fetch-act', actId: saved.value.actId}, grant.fetchCapability)).json();
  expect(JSON.stringify(fetched.value)).toBe(JSON.stringify(saved.value));
  const original = stored(f).document;
  const request = closeRequest(f);
  expect((await (await f.call(request)).json()).ok).toBe(true);
  expect(stored(f).document).toBe(original);
  await expect(f.session.reclaimSnapshot(publication.publicationId, jobSnapshotHash(retained.seals)))
    .rejects.toMatchObject({code: 'JOB_SOURCE_UNRETAINABLE', message: 'JOB_SNAPSHOT_PINNED'});
  for (const [index, seal] of retained.seals.entries()) {
    expect(await readFile(join(retained.snapshotRoot, seal.path))).toEqual(before[index]);
  }
  const replay = await f.session.commitUIAct(submission);
  expect(JSON.stringify(replay)).toBe(JSON.stringify(saved.value));
  const revoked = await (await f.call({...f.base(), verb: 'fetch-act', actId: saved.value.actId}, grant.fetchCapability)).json();
  expect(revoked.error.code).toBe('JOB_CLOSED');
  expect(() => f.session.retainedSource(publication.publicationId)).toThrow('JOB_CLOSED');
  expect(() => f.session.displayPublication(publication.publicationId)).toThrow('JOB_CLOSED');
  expect((await (await f.call(request)).json()).ok).toBe(true);
  const next = await (await f.call({...f.base(), verb: 'next', after: null, waitMs: 0})).json();
  expect(next.value.events.filter((event: {type: string}) => event.type === 'closed')).toHaveLength(1);
});

test('exactly 16MiB historical document closes atomically, revokes capability and invalidates asks/pages without rewriting history', async () => {
  const f = await fixture(), publication = await f.publish();
  seedHistoricalVerdictAsk(f.session, publication.publicationId, {kind: 'review-verdict', stage: 'rig-review'});
  const page = await f.display(publication), grant = f.session.writerGrant();
  const database = new Database(join(f.state, 'jobs.sqlite'));
  const data = {...JSON.parse(stored(f).document), lifecyclePadding: ''};
  data.lifecyclePadding = 'x'.repeat(16 * 1024 * 1024 - Buffer.byteLength(JSON.stringify(data)));
  const full = JSON.stringify(data);
  expect(Buffer.byteLength(full)).toBe(16 * 1024 * 1024);
  database.query('UPDATE jobs SET document=? WHERE job_id=?').run(full, f.session.jobId);
  const before = stored(f), request = closeRequest(f);
  try {
    const closed = await (await f.call(request)).json();
    expect(closed.ok).toBe(true);
    const after = stored(f);
    expect(after.document).toBe(full);
    expect(after.active).toBe(0);
    expect(after.revision).toBe(before.revision + 1);
    expect(database.query<{count: number}, [string]>(
      'SELECT count(*) AS count FROM job_closures WHERE job_id=?').get(f.session.jobId)!.count).toBe(1);
    expect(f.session.status().pending).toEqual([]);
    expect(() => f.session.ackDisplayed({...page, sourceHash: publication.source.sourceHash})).toThrow('JOB_CLOSED');
    const revoked = await (await f.call({...f.base(), verb: 'fetch-act', actId: 'any'}, grant.fetchCapability)).json();
    expect(revoked.error.code).toBe('JOB_CLOSED');
    const replay = await (await f.call(request)).json();
    expect(replay.value).toEqual(closed.value);
    expect(stored(f).document).toBe(full);
  } finally { database.close(); }
});

test('legacy documents and publication replay remain byte-identical while unknown legacy ownership preserves snapshots', async () => {
  const f = await fixture(), publish = await f.publishRequest('legacy-publication');
  const published = await (await f.call(publish)).json();
  expect(published.ok).toBe(true);
  const publication = published.value, retained = f.session.retainedSource(publication.publicationId);
  const database = new Database(join(f.state, 'jobs.sqlite'));
  try {
    const data = JSON.parse(stored(f).document);
    delete data.publications[publication.publicationId].retained.snapshotIdentity;
    const legacy = JSON.stringify(data), replays = JSON.stringify(data.replays);
    database.query('UPDATE jobs SET document=? WHERE job_id=?').run(legacy, f.session.jobId);
    database.query('DELETE FROM job_snapshot_owners WHERE job_id=?').run(f.session.jobId);
    expect((await (await f.call(closeRequest(f))).json()).ok).toBe(true);
    expect(stored(f).document).toBe(legacy);
    expect(JSON.stringify(JSON.parse(stored(f).document).replays)).toBe(replays);
    const replay = await (await f.call(publish)).json();
    expect(JSON.stringify(replay.value)).toBe(JSON.stringify(publication));
    expect(await readFile(retained.manifestPath)).toBeInstanceOf(Buffer);
    const store = new JobStore(f.state);
    try { expect(store.snapshotTombstone(f.session.jobId, publication.publicationId)).toBeNull(); }
    finally { store.close(); }
  } finally { database.close(); }
});
