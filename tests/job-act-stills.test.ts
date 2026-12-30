import type {JobStore} from '../src/job-store.ts';
import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { jobFixture } from './helpers/job-api-fixture.ts';
import { rigStillInput } from './helpers/job-rig-still.ts';
import historicalRig from './fixtures/job-decision-1233/rig.json';
import { Database } from 'bun:sqlite';
import { jobSnapshotHash } from '../src/job-source.ts';
import { jobHash } from '../src/job-api.ts';
import { parseCommentsAct } from '../src/job-host.ts';
import legacyComments from './fixtures/comments-contract-legacy.json';
import { useActFixture } from './helpers/job-act-fixture.ts';

const fixture = useActFixture();

type StillRows = {acts: Record<string, unknown>; replays: Record<string, {digest: string; value: unknown}>};

function seedHistoricalRigStill(f: Awaited<ReturnType<typeof jobFixture>>, publication?: Awaited<ReturnType<typeof f.publish>>) {
  const {store} = f.session as unknown as {store: JobStore<StillRows>};
  const fixture = historicalRig;
  const act = publication ? {...fixture.receipt.value, jobId: f.session.jobId, publicationId: publication.publicationId, source: publication.source}
    : fixture.receipt.value;
  const actBytes = Buffer.from(publication ? JSON.stringify(act) : fixture.still.actBytes);
  const png = Buffer.from(fixture.still.png, 'base64');
  store.update(f.session.jobId, null, ({data}) => {
    data.acts[act.actId] = act;
    if (!publication) data.replays[fixture.key] = fixture.receipt;
    return {data, still: {actId: act.actId, pageId: fixture.request.pageId, submissionId: fixture.request.submissionId,
      sha256: fixture.still.sha256, binding: fixture.still.binding, png, actBytes}};
  });
  return {act, actBytes, png};
}

test('#557 historical rig still exports with original act and PNG bytes through the consumer port', async () => {
  const f = await fixture();
  const {act, actBytes, png} = seedHistoricalRigStill(f);
  expect(actBytes.toString()).toBe(historicalRig.bytes);
  expect(jobHash(actBytes)).toBe(historicalRig.sha256);
  expect(JSON.stringify(parseCommentsAct(JSON.parse(actBytes.toString())))).toBe(historicalRig.bytes);
  for (const [accept, bytes, contentType] of [
    ['image/png', png, 'image/png'],
    ['application/vnd.rig-review.act+json', actBytes, 'application/vnd.rig-review.act+json'],
  ] as const) {
    const response = await f.ports.handleJobApi(new Request(f.origin + '/jobs/' + f.session.jobId + '/api', {
      method: 'POST', headers: {'Content-Type': 'application/json', Accept: accept,
        Authorization: 'Bearer ' + f.session.writerGrant().fetchCapability},
      body: JSON.stringify({...f.base(), verb: 'fetch-act', actId: act.actId}),
    }));
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')?.split(';')[0]).toBe(contentType);
    expect(Buffer.from(await response.arrayBuffer())).toEqual(bytes);
  }
});

test('#557 historical rig motion stills preserve exact seconds and animation in the decoder', () => {
  for (const [frame, animation] of [[0, 'still'], [0.375, 'inspect']] as const) {
    const still = {...historicalRig.receipt.value.still, frame, animation};
    const act = {...historicalRig.receipt.value, still};
    expect(JSON.stringify(parseCommentsAct(act))).toBe(JSON.stringify(act));
    const {animation: _animation, ...withoutAnimation} = still;
    expect(() => parseCommentsAct({...act, still: withoutAnimation})).toThrow('JOB_ACT_INVALID');
  }
});

test('#1233 rig capture and parts payloads refuse on replay miss without writing an act or still', async () => {
  const f = await fixture();
  const {input} = await rigStillInput(f);
  const {capture, ...withoutCapture} = input;
  const before = f.session.status();
  for (const submission of [input, withoutCapture,
    {...input, capture: {...capture, png: 'data:image/png;base64,YmFk'}},
    {...withoutCapture, kind: 'parts-verdict', value: {verdict: 'approved', issues: [], words: ''}},
  ]) {
    expect(await f.ports.commitUIAct(f.session.jobId, f.uiRequest(submission)))
      .toMatchObject({ok: false, error: {code: 'JOB_ACT_KIND_DISABLED'}});
    expect(f.session.status()).toEqual(before);
  }
  expect(before.pending.map(ask => ask.askId)).toContain(input.askId);
  const db = new Database(join(f.state, 'jobs.sqlite'), {readonly: true});
  try { expect(db.query('SELECT * FROM job_act_stills').all()).toHaveLength(0); }
  finally { db.close(); }
});

for (const boundary of ['attachment-insert', 'job-update']) {
  test('#557 retained still transaction rolls back the BLOB and document on ' + boundary + ' failure', async () => {
    const f = await fixture();
    const db = new Database(join(f.state, 'jobs.sqlite'));
    try {
      const storedJob = () => db.query<{revision: number; document: string}, [string]>(
        'SELECT revision, document FROM jobs WHERE job_id=?',
      ).get(f.session.jobId)!;
      const before = storedJob();
      const fixtureActId = historicalRig.receipt.value.actId;
      const target = boundary === 'attachment-insert'
        ? `INSERT ON job_act_stills WHEN NEW.act_id = '${fixtureActId}'`
        : `UPDATE ON jobs WHEN EXISTS (
            SELECT 1 FROM job_act_stills WHERE job_id = NEW.job_id AND act_id = '${fixtureActId}'
          )`;
      db.exec(`CREATE TRIGGER fail_still_commit BEFORE ${target}
        BEGIN SELECT RAISE(ABORT, '557 planted storage fault'); END`);
      expect(() => seedHistoricalRigStill(f)).toThrow(expect.objectContaining({
        code: 'JOB_STORAGE_FAILED', message: 'Job transaction could not be committed',
      }));
      expect(db.query('SELECT * FROM job_act_stills').all()).toHaveLength(0);
      expect(storedJob()).toEqual(before);
      db.exec('DROP TRIGGER fail_still_commit');
      const {act, actBytes, png} = seedHistoricalRigStill(f);
      expect(storedJob().revision).toBe(before.revision + 1);
      expect(f.session.readActExport(act.actId, false)).toEqual(actBytes);
      expect(f.session.readActExport(act.actId, true)).toEqual(png);
    } finally { db.close(); }
  });
}

test('#557 historical still survives close and blocks publication snapshot reclaim', async () => {
  const f = await fixture(), publication = await f.publish();
  const {act, actBytes, png} = seedHistoricalRigStill(f, publication);
  const retained = f.session.retainedSource(publication.publicationId);
  const grant = f.session.writerGrant().fetchCapability;
  const snapshotHash = jobSnapshotHash(retained.seals);
  await f.session.execute({...f.base(), verb: 'close', expectedGeneration: f.session.status().generation,
    idempotencyKey: '557-close', reason: 'synthetic close'}, new AbortController().signal);
  for (const accept of ['image/png', 'application/vnd.rig-review.act+json']) {
    const response = await f.ports.handleJobApi(new Request(f.origin + '/jobs/' + f.session.jobId + '/api', {
      method: 'POST', headers: {'Content-Type': 'application/json', Accept: accept, Authorization: 'Bearer ' + grant},
      body: JSON.stringify({...f.base(), verb: 'fetch-act', actId: act.actId}),
    }));
    expect(response.status).toBe(409);
    expect((await response.json()).error.code).toBe('JOB_CLOSED');
  }
  await expect(f.session.reclaimSnapshot(publication.publicationId, snapshotHash)).rejects.toThrow('JOB_SNAPSHOT_PINNED');
  const db = new Database(join(f.state, 'jobs.sqlite'), {readonly: true});
  try {
    const row = db.query<{png: Uint8Array; act_bytes: Uint8Array}, []>('SELECT png,act_bytes FROM job_act_stills').get()!;
    expect(Buffer.from(row.png)).toEqual(png);
    expect(Buffer.from(row.act_bytes)).toEqual(actBytes);
  } finally { db.close(); }
});

test('#557 backend exact @2 historical rig act remains readable without a PNG backfill', async () => {
  const f = await fixture();
  // The @3 fixture has the same legacy verdict value and adds only the still.
  const {still: _still, ...envelope} = JSON.parse(legacyComments.records['@3'].raw);
  const legacy = {...envelope, schema: 'rig-review/act@2'};
  const {store} = f.session as unknown as {store: JobStore<StillRows>};
  store.update(f.session.jobId, null, ({data}) => {
    data.acts[legacy.actId] = legacy;
    return {data};
  });
  const fetched = await (await f.call({...f.base(), verb: 'fetch-act', actId: legacy.actId}, f.session.writerGrant().fetchCapability)).json();
  expect(JSON.stringify(fetched.value)).toBe(JSON.stringify(legacy));
  expect(f.session.readActExport(legacy.actId, false).toString()).toBe(JSON.stringify(legacy));
  expect(() => f.session.readActExport(legacy.actId, true)).toThrow('JOB_STILL_UNAVAILABLE');
});
