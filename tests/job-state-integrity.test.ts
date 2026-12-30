import {expect, test} from 'bun:test';
import {Database} from 'bun:sqlite';
import {join} from 'node:path';
import {JobStore} from '../src/job-store.ts';
import {jobWindowAccess, jobWindowEvents} from '../web/job-session.ts';
import {setupJobFixtures} from './helpers/job-api-support.ts';

const fixture = setupJobFixtures();

test('a publication invalidates a second writer before its callback can change the stored document', async () => {
  const f = await fixture(), id = f.session.jobId;
  const peer = new JobStore(f.state);
  try {
    const revision = peer.revision(id);
    await f.publish();
    const published = peer.get(id);
    expect(published.revision).toBeGreaterThan(revision);
    expect(() => peer.update(id, revision, () => { throw new Error('stale callback ran'); }))
      .toThrow('JOB_GENERATION_STALE');
    expect(peer.get(id)).toEqual(published);
    expect(peer.update(id, published.revision, ({data}) => ({data})).revision).toBe(published.revision + 1);
  } finally { peer.close(); }
});

test('failure of the final job write rolls back the preceding snapshot owner insert', async () => {
  const f = await fixture(), id = f.session.jobId;
  const store = new JobStore(f.state), db = new Database(join(f.state, 'jobs.sqlite'));
  try {
    const before = store.get(id);
    const snapshot = {publicationId: 'probe', snapshotHash: 'a'.repeat(64), snapshotRoot: 'probe', dev: 1, ino: 2};
    const write = () => store.update(id, before.revision, ({data}) => ({data, snapshot}));
    db.exec(`CREATE TRIGGER fail_final BEFORE UPDATE ON jobs
      WHEN EXISTS (SELECT 1 FROM job_snapshot_owners WHERE job_id = NEW.job_id)
      BEGIN SELECT RAISE(ABORT, 'final write failed'); END`);
    expect(write).toThrow('Job transaction could not be committed');
    expect(store.get(id)).toEqual(before);
    expect(store.snapshotOwner(id, snapshot.publicationId)).toBeNull();
    db.exec('DROP TRIGGER fail_final');
    expect(write().revision).toBe(before.revision + 1);
    expect(store.snapshotOwner(id, snapshot.publicationId)).toEqual(snapshot);
  } finally { db.close(); store.close(); }
});

test('a stored closure must bind its event and replay to the same job and cursor', async () => {
  const f = await fixture(), id = f.session.jobId;
  const store = new JobStore(f.state), db = new Database(join(f.state, 'jobs.sqlite'));
  try {
    const before = store.get(id);
    expect(before.closure).toBeUndefined();
    const close = {...f.base(), verb: 'close', expectedGeneration: f.session.status().generation,
      idempotencyKey: 'seal', reason: 'finished'};
    expect((await f.call(close)).ok).toBe(true);
    const sealed = store.get(id), closure = sealed.closure!;
    expect(closure.event.type).toBe('closed');
    const replace = db.query('UPDATE job_closures SET document=? WHERE job_id=?');
    for (const invalid of ['', 'null', '{}',
      JSON.stringify({...closure, event: {...closure.event, jobId: 'other'}}),
      JSON.stringify({...closure, event: {...closure.event, cursor: 'different'}})]) {
      replace.run(invalid, id);
      expect(() => store.get(id)).toThrow('Stored job state is invalid');
    }
    replace.run(JSON.stringify(closure), id);
    expect(store.get(id)).toEqual(sealed);
    expect((await f.call(close)).ok).toBe(true);
  } finally { db.close(); store.close(); }
});

test('a complete wire event cannot advance replay to a cursor the front refuses', async () => {
  const access = jobWindowAccess('http://127.0.0.1:4318/jobs/window-fixture/', null, () => {});
  const read = (cursor: string) => {
    const event = {jobId: access.jobId, generation: 1, type: 'closed', cursor, reason: 'done'};
    const fetcher = Object.assign(async () => new Response(JSON.stringify(event) + '\n'), {preconnect() {}});
    return jobWindowEvents(access, null, new AbortController().signal, fetcher);
  };
  for (const cursor of ['', 'x'.repeat(257)]) await expect(read(cursor).next()).rejects.toThrow('JOB_STREAM_FAILED');
  for (const cursor of ['x', 'x'.repeat(256)]) {
    const reader = read(cursor);
    expect((await reader.next()).value.cursor).toBe(cursor);
    expect((await reader.next()).done).toBe(true);
  }
});
