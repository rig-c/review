import {expect, test} from 'bun:test';
import {Database} from 'bun:sqlite';
import {readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {JobSession, type JobSessionOptions} from '../src/job-session.ts';
import type {JobDisplayReceipt} from '../src/job-contract.ts';
import {setupJobFixtures} from './helpers/job-api-support.ts';

const fixture = setupJobFixtures();
type Fixture = Awaited<ReturnType<typeof fixture>>;
const signal = new AbortController().signal;

function options(f: Fixture) {
  const {fingerprint, reviewer} = f.session.attestation();
  return {root: f.root, stateDir: f.state, fingerprint, reviewer, readPublished: async () => f.getContext()};
}

function submission(page: JobDisplayReceipt, expectedGeneration: number) {
  return {...page, expectedGeneration, submissionId: 'send', kind: 'comments', value: {comments: [{text: 'original'}]}};
}

function closeRequest(f: Fixture) {
  return {...f.base(), verb: 'close' as const, expectedGeneration: f.session.status().generation,
    idempotencyKey: 'finish', reason: 'complete'};
}

test('dictionary lookups require an owned publication or act even for valid identifier spellings', async () => {
  const f = await fixture();
  for (const id of ['constructor', 'toString', '__proto__']) {
    expect(() => f.session.retainedSourceV3(id)).toThrow('JOB_PUBLICATION_UNKNOWN');
    expect(() => f.session.displayPublication(id)).toThrow('JOB_PUBLICATION_UNKNOWN');
    expect(() => f.session.readActExport(id, false)).toThrow('JOB_ACT_UNKNOWN');
    const result = await f.ports.readPublication(f.session.jobId, id);
    expect(result).toMatchObject({ok: false, error: {code: 'JOB_PUBLICATION_UNKNOWN'}});
    await expect(f.session.execute({...f.base(), verb: 'fetch-act', actId: id}, signal))
      .rejects.toMatchObject({code: id === '__proto__' ? 'JOB_REQUEST_INVALID' : 'JOB_ACT_UNKNOWN'});
  }
  const publication = await f.publish();
  const page = f.session.ackDisplayed({publicationId: publication.publicationId, pageId: 'constructor',
    sourceHash: publication.source.sourceHash});
  expect((await f.session.commitUIAct(submission(page, publication.generation))).kind).toBe('comments');
});

test('malformed and inherited requests cannot write a page, act or closure', async () => {
  const f = await fixture(), publication = await f.publish(), page = await f.display(publication);
  const ack = {publicationId: publication.publicationId, pageId: page.pageId, sourceHash: publication.source.sourceHash};
  const input = submission(page, publication.generation), close = closeRequest(f);
  const revision = f.session.attestation().revision;
  const extra: unknown[] = [null, [], Object.create(close), {...close, reason: 4},
    {...close, constructor: 'unexpected'}, {...close, ['__proto__']: {verb: 'close'}}];
  for (const raw of extra) {
    await expect(f.session.execute(raw as typeof close, signal)).rejects.toMatchObject({code: 'JOB_REQUEST_INVALID'});
  }
  for (const raw of [Object.create(ack) as typeof ack, {...ack, pageId: '__proto__'}, {...ack, constructor: 1}]) {
    expect(() => f.session.ackDisplayed(raw)).toThrow('JOB_REQUEST_INVALID');
  }
  const cyclic: Record<string, unknown> = {};
  cyclic.self = cyclic;
  const malformed: unknown[] = [Object.create(input), {...input, ['__proto__']: {}}, {...input, constructor: {}},
    {...input, value: Object.create(input.value)}, {...input, value: cyclic}, {...input, displayedNonce: undefined}, null];
  for (const raw of malformed) {
    await expect(f.session.commitUIAct(raw)).rejects.toMatchObject({code: 'JOB_REQUEST_INVALID'});
  }
  expect(f.session.attestation().revision).toBe(revision);
  expect((await f.session.commitUIAct(input)).kind).toBe('comments');
});

test('agent, page and writer grants cannot cross scopes, jobs or incarnations', async () => {
  const f = await fixture(), other = await fixture(), {session, credentials} = f;
  const agent = 'Bearer ' + credentials.agent, writer = 'Bearer ' + session.writerGrant().fetchCapability;
  session.authorize('agent', agent);
  session.authorize('ui', credentials.ui);
  session.authorize('consumer', writer);
  for (const role of ['agent', 'ui', 'consumer', 'ui-evidence'] as const) {
    expect(() => session.authorize(role, null)).toThrow('JOB_CAPABILITY_REQUIRED');
    expect(() => session.authorize(role, role === 'consumer' ? agent : writer)).toThrow('JOB_CAPABILITY_REQUIRED');
  }
  expect(() => session.authorize('unknown' as 'consumer', writer)).toThrow('JOB_CAPABILITY_REQUIRED');
  expect(() => session.authorize('agent', Buffer.from(agent) as unknown as string)).toThrow('JOB_CAPABILITY_REQUIRED');
  expect(() => other.session.authorize('ui', credentials.ui)).toThrow('JOB_CAPABILITY_REQUIRED');
  await expect(other.session.execute(closeRequest(f), signal)).rejects.toMatchObject({code: 'JOB_UNKNOWN'});
  const original = options(f);
  await session.execute(closeRequest(f), signal);
  expect(() => session.authorize('consumer', writer)).toThrow('JOB_CLOSED');
  expect(() => session.authorize('ui', credentials.ui)).toThrow('JOB_CLOSED');
  session.authorize('ui-evidence', credentials.ui);
  const next = new JobSession(original);
  try {
    expect(next.jobId).not.toBe(session.jobId);
    expect(() => next.authorize('agent', agent)).toThrow('JOB_CAPABILITY_REQUIRED');
    expect(() => next.authorize('consumer', writer)).toThrow('JOB_CAPABILITY_REQUIRED');
    expect(() => next.authorize('ui', credentials.ui)).toThrow('JOB_CAPABILITY_REQUIRED');
  } finally { next.dispose(); }
});

test('binding snapshots reject inherited reviewers, cross-job reassignment and replaced writer grants', async () => {
  const f = await fixture(), original = options(f);
  const inherited = Object.create(original.reviewer) as JobSessionOptions['reviewer'];
  expect(() => new JobSession({...original, reviewer: inherited})).toThrow('JOB_REQUEST_INVALID');
  expect(() => JobSession.openReadOnly({...original, reviewer: {...original.reviewer, id: 'other'}}, f.session.jobId))
    .toThrow('Active window reviewer binding differs');
  const attached = JobSession.openReadOnly(original, f.session.jobId);
  const db = new Database(join(f.state, 'jobs.sqlite'));
  try {
    expect(Reflect.set(attached, 'jobId', 'foreign')).toBe(false);
    const request = closeRequest(f);
    db.query("UPDATE jobs SET document=json_set(document,'$.fetchCapability',?) WHERE job_id=?")
      .run('0'.repeat(64), f.session.jobId);
    expect(() => f.session.writerGrant()).toThrow('JOB_STORAGE_FAILED');
    await expect(attached.execute(request, signal)).rejects.toMatchObject({code: 'JOB_STORAGE_FAILED'});
    expect(db.query('SELECT active FROM jobs').get()).toEqual({active: 1});
    db.exec("UPDATE jobs SET document=json_set(document,'$.fetchCapability',json_extract(document,'$.agentCapability'))");
    expect(() => new JobSession(original)).toThrow('JOB_STORAGE_FAILED');
    db.query("UPDATE jobs SET document=json_remove(json_set(document,'$.fetchCapability',?),'$.uiCapability')")
      .run('1'.repeat(64));
    expect(() => new JobSession(original)).toThrow('JOB_STORAGE_FAILED');
  } finally { db.close(); attached.dispose(); }
});

test('concurrent retries commit one detached payload and preserve the original replay digest', async () => {
  const f = await fixture(), published = await f.publish(), page = await f.display(published);
  const input = submission(page, published.generation), saved = structuredClone(input);
  const pending = f.session.commitUIAct(input);
  input.value.comments[0]!.text = 'changed during validation';
  input.submissionId = 'different';
  const [first, second] = await Promise.all([pending, f.session.commitUIAct(saved)]);
  expect(first).toEqual(second);
  expect(first.value).toEqual(saved.value);
  expect(f.session.status().generation).toBe(published.generation + 1);
  await expect(f.session.commitUIAct({...saved, value: input.value})).rejects.toMatchObject({code: 'JOB_IDEMPOTENCY_CONFLICT'});
  expect(await f.session.commitUIAct(saved)).toEqual(first);
});

test('page rotation wins during validation and a nonce cannot migrate to a second page', async () => {
  const f = await fixture(), publication = await f.publish(), page = await f.display(publication);
  const input = submission(page, publication.generation);
  const pending = f.session.commitUIAct(input);
  const acknowledge = (pageId: string) => f.session.ackDisplayed({pageId, publicationId: publication.publicationId,
    sourceHash: publication.source.sourceHash});
  const fresh = acknowledge(page.pageId);
  const other = acknowledge('second-page');
  await expect(pending).rejects.toMatchObject({code: 'JOB_DISPLAY_MISMATCH'});
  for (const stale of [page, {...fresh, pageId: other.pageId}]) {
    await expect(f.session.commitUIAct({...input, ...stale})).rejects.toMatchObject({code: 'JOB_DISPLAY_MISMATCH'});
  }
  expect(f.session.status().generation).toBe(publication.generation);
  expect((await f.session.commitUIAct({...input, ...fresh})).kind).toBe('comments');
});

test('disposal cancels an uncommitted act and pending waits while a prior stream drains', async () => {
  const f = await fixture(), publication = await f.publish(), page = await f.display(publication);
  const observer = JobSession.openReadOnly(options(f), f.session.jobId);
  const stream = await f.session.readPublicationResponse(publication.publicationId, async () => new Response('body'));
  try {
    const before = observer.attestation().revision, after = observer.status().cursor;
    const waiting = f.session.execute({...f.base(), verb: 'next', after, waitMs: 3000}, signal);
    const act = f.session.commitUIAct(submission(page, publication.generation));
    // Bun 1.4.5 can run the act rejection inside the first .rejects matcher,
    // starting fixture teardown before the stream releases its SQLite read.
    const pending = Promise.allSettled([waiting, act]);
    f.session.dispose();
    f.session.dispose();
    for (const result of await pending) {
      expect(result).toMatchObject({status: 'rejected', reason: {code: 'JOB_CLOSED'}});
    }
    expect(() => f.session.hostCredentials()).toThrow('JOB_CLOSED');
    expect(f.session.busy).toBe(true);
    expect(await stream.text()).toBe('body');
    expect(f.session.busy).toBe(false);
    expect(observer.attestation().revision).toBe(before);
  } finally {
    try { if (!stream.bodyUsed) await stream.body?.cancel(); }
    finally { observer.dispose(); }
  }
});

test('disposal during a pending stream read reports a failed snapshot release to the reader', async () => {
  const f = await fixture(), {publicationId} = await f.publish();
  const db = new Database(join(f.state, 'jobs.sqlite'));
  try {
    db.exec(`CREATE TRIGGER fail_release BEFORE DELETE ON job_snapshot_reads
      BEGIN SELECT RAISE(ABORT, 'planted release failure'); END`);
    const source = new TransformStream<Uint8Array, Uint8Array>();
    const stream = await f.session.readPublicationResponse(publicationId, async () => new Response(source.readable));
    const drain = stream.text();
    f.session.dispose();
    expect(f.session.busy).toBe(true);
    const pending = Promise.allSettled([drain, source.writable.close()]);
    const [read, closed] = await pending;
    expect(closed.status).toBe('fulfilled');
    expect(read).toMatchObject({status: 'rejected', reason: {code: 'JOB_STORAGE_FAILED'}});
    expect(f.session.busy).toBe(false);
    expect(db.query('SELECT read_id FROM job_snapshot_reads').all()).toHaveLength(1);
  } finally { db.close(); }
});

test('a disposed subscriber cannot drain buffered events under a different job binding', async () => {
  const f = await fixture(), publication = await f.publish(), page = await f.display(publication);
  await f.session.commitUIAct(submission(page, publication.generation));
  const input = {jobId: f.session.jobId, after: null, signal};
  const reader = f.session.subscribe(input)[Symbol.asyncIterator]();
  input.jobId = 'changed';
  expect((await reader.next()).value?.type).toBe('published');
  f.session.dispose();
  await expect(reader.next()).rejects.toMatchObject({code: 'JOB_CLOSED'});
});

test('publish snapshots request and host callbacks, then refuses disposal before commit', async () => {
  const f = await fixture();
  const request = await f.publishRequest();
  if (request.verb !== 'publish') throw new Error('Expected publish');
  const original = structuredClone(request);
  const config = {...options(f), afterSnapshot: () => { Object.assign(request, {expectedGeneration: 99}); }};
  const writer = new JobSession(config);
  try {
    config.readPublished = async () => { throw new Error('replaced reader'); };
    const published = await writer.execute(request, signal);
    expect(await writer.execute(original, signal)).toEqual(published);
  } finally { writer.dispose(); }
  const before = f.session.attestation().revision;
  const cancelling: JobSession = new JobSession({...options(f), afterSnapshot: () => cancelling.dispose()});
  try {
    await expect(cancelling.execute(await f.publishRequest(), signal)).rejects.toMatchObject({code: 'JOB_CLOSED'});
    expect(cancelling.busy).toBe(false);
    expect(f.session.attestation().revision).toBe(before);
    expect(await readdir(join(f.state, 'snapshots'))).toHaveLength(1);
  } finally { cancelling.dispose(); }
});

test('a failure after inserting snapshot ownership or closure rolls back the entire mutation', async () => {
  const f = await fixture(), db = new Database(join(f.state, 'jobs.sqlite'));
  const publish = await f.publishRequest(), close = closeRequest(f), before = f.session.attestation().revision;
  try {
    db.exec(`CREATE TRIGGER fail_session_write BEFORE UPDATE ON jobs
      WHEN EXISTS (SELECT 1 FROM job_snapshot_owners) OR EXISTS (SELECT 1 FROM job_closures)
      BEGIN SELECT RAISE(ABORT, 'planted partial write'); END`);
    for (const request of [publish, close]) {
      await expect(f.session.execute(request, signal)).rejects.toMatchObject({code: 'JOB_STORAGE_FAILED'});
      expect(f.session.attestation().revision).toBe(before);
      expect(f.session.status()).toMatchObject({status: 'active', generation: 0, cursor: null, publication: null});
      expect(db.query('SELECT publication_id FROM job_snapshot_owners').all()).toHaveLength(0);
      expect(db.query('SELECT job_id FROM job_closures').all()).toHaveLength(0);
    }
    expect(await readdir(join(f.state, 'snapshots'))).toEqual([]);
    db.exec('DROP TRIGGER fail_session_write');
    await f.session.execute(publish, signal);
    expect(f.session.status().generation).toBe(1);
  } finally { db.close(); }
});
