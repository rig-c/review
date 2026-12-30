import { test, expect } from 'bun:test';
import { setupJobFixtures, seedHistoricalRigStill } from './helpers/job-api-support.ts';
import historicalImage from './fixtures/job-image-set/act-at-2-replay.json';
import { type JobLegacyAct, JOB_ACT_SCHEMA, jobRawActMediaType } from '../src/job-contract.ts';
import { requestDigest, jobHash } from '../src/job-api.ts';
import { JobStore } from '../src/job-store.ts';
import { createJobFront } from '../src/job-front.ts';
import { legacyActComments } from '../src/feedback-export.ts';
import { type JobComment, projectComments, parseCommentsAct } from '../src/job-host.ts';
import { Database } from 'bun:sqlite';
import { join } from 'node:path';
import { jobCommand } from '../src/job-cli.ts';
import { mkdir, readFile } from 'node:fs/promises';
import commentsLegacy from './fixtures/comments-contract-legacy.json';

const fixture = setupJobFixtures();

test('#1104 stored act@2 image-review exports and replays the historical writer bytes', async () => {
  const f = await fixture();
  const {actBytes, submission, submissionDigest, askReceipt, askRequest} = historicalImage;
  const act = JSON.parse(actBytes) as Extract<JobLegacyAct, {kind: 'review-verdict'}>;
  expect(act.schema).toBe(JOB_ACT_SCHEMA);
  expect(act.value.stage).toBe('image-review');
  expect(requestDigest(submission)).toBe(submissionDigest);
  expect(requestDigest(askRequest)).toBe(askReceipt.digest);
  // The disposable host has a new job ID. Only the lookup digest is rebound.
  const ask = {...askRequest, jobId: f.session.jobId};
  const store = new JobStore<{
    asks: Record<string, unknown>; acts: Record<string, unknown>;
    generation: number;
    events: {type: string; cursor: string; generation: number; jobId: string; act: JobLegacyAct}[];
    replays: Record<string, {digest: string; value: unknown}>;
  }>(f.state);
  try {
    store.update(f.session.jobId, null, ({data}) => ({data: {
      ...data,
      generation: data.generation + 1,
      acts: {...data.acts, [act.actId]: act},
      events: [...data.events, {type: 'act', cursor: 'historical-image-act', generation: data.generation + 1, jobId: f.session.jobId, act}],
      asks: {...data.asks, [act.askId]: {...askReceipt.value, status: 'answered'}},
      replays: {...data.replays,
        ['agent:' + ask.idempotencyKey]: {digest: requestDigest(ask), value: askReceipt.value},
        [`ui:${submission.pageId}:${submission.submissionId}`]: {digest: submissionDigest, value: act}},
    }}));
  } finally {
    store.close();
  }

  const refusedReplay = await f.call({...f.base(), ...ask});
  expect(refusedReplay.status).toBe(400);
  expect(await refusedReplay.json()).toMatchObject({ok: false, error: {code: 'JOB_REQUEST_INVALID', message: 'Unknown job verb: ask'}});
  const next = await (await f.call({...f.base(), verb: 'next', after: null, waitMs: 0})).json();
  expect(next.ok).toBe(true);
  expect(JSON.stringify(next.value.events.find((event: {type: string}) => event.type === 'act')?.act)).toBe(actBytes);
  const replayedAct = await f.ports.commitUIAct(f.session.jobId, f.uiRequest(submission));
  if (!replayedAct.ok) throw new Error(replayedAct.error.code);
  expect(JSON.stringify(replayedAct.value)).toBe(actBytes);

  const publication = await f.publish();
  const refusedAsk = await f.call({...f.base(), ...ask, publicationId: publication.publicationId,
    idempotencyKey: 'fresh-image-ask', expectedGeneration: f.session.status().generation});
  expect(refusedAsk.status).toBe(400);
  expect(await refusedAsk.json()).toMatchObject({ok: false, error: {code: 'JOB_REQUEST_INVALID', message: 'Unknown job verb: ask'}});
  const refusedAct = await f.ports.commitUIAct(f.session.jobId,
    f.uiRequest({...submission, submissionId: 'fresh-image-act'}));
  expect(refusedAct).toMatchObject({ok: false, error: {code: 'JOB_ACT_KIND_DISABLED'}});

  const front = createJobFront({origin: f.origin, ports: f.ports, resource: async () => ''});
  try {
    const response = await front.fetch(new Request(f.origin + `/jobs/${f.session.jobId}/api`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', Accept: jobRawActMediaType,
        Authorization: 'Bearer ' + f.session.writerGrant().fetchCapability},
      body: JSON.stringify({...f.base(), verb: 'fetch-act', actId: act.actId}),
    }));
    expect(response?.status).toBe(200);
    expect(response!.headers.get('content-type')).toBe(jobRawActMediaType);
    const fetched = Buffer.from(await response!.arrayBuffer());
    expect(fetched.toString('utf8')).toBe(actBytes);
    expect(legacyActComments(JSON.parse(fetched.toString('utf8')) as JobLegacyAct))
      .toEqual([{text: '  exact human words  '}, {text: '  image note  '}]);
    console.log(`#1104 stored/exported SHA-256 ${jobHash(actBytes)} ${jobHash(fetched)}`);
  } finally {
    front.stop();
  }
});

const permutedFeedbackComment = (): JobComment => ({
  anchor: {category: 'defect', target: {name: 'sleeve', kind: 'slot'}, frameEnd: 3, frameStart: 3, id: 'permuted-feedback'},
  text: 'Inspect this',
});

test('#653 P1 raw non-still export validates comments but retains original entry and Feedback anchor key order', async () => {
  // #1235: the committed sample is the comment-only act@10; the planted row is a historical act@6 checkpoint.
  const f = await fixture(), publication = await f.publish(), page = await f.display(publication);
  const saved = await f.ports.commitUIAct(f.session.jobId, f.uiRequest({...page,
    expectedGeneration: f.session.status().generation, submissionId: '653-order', kind: 'comments',
    value: {comments: [{text: 'old comment'}]}}));
  if (!saved.ok) throw new Error(saved.error.code);
  const fresh = {...saved.value, schema: 'rig-review/act@6', kind: 'checkpoint', askId: 'historical-ask',
    source: publication.source, value: {
      checkpointId: 'step-one', planStepId: 'step-one', outcome: 'pass', comments: [permutedFeedbackComment()],
    }};
  const raw = JSON.stringify(fresh), db = new Database(join(f.state, 'jobs.sqlite'));
  try {
    const row = db.query<{document: string}, [string]>('SELECT document FROM jobs WHERE job_id=?').get(f.session.jobId)!;
    const document = JSON.parse(row.document); document.acts[fresh.actId] = fresh;
    const storedDocument = JSON.stringify(document);
    db.query('UPDATE jobs SET document=? WHERE job_id=?').run(storedDocument, f.session.jobId);
    expect(f.session.readActExport(fresh.actId, false).toString()).toBe(raw);
    expect(() => f.session.readActExport(fresh.actId, true)).toThrow('JOB_STILL_UNAVAILABLE');
    const chunks: Buffer[] = [];
    await jobCommand(['fetch-act', f.origin + '/jobs/' + f.session.jobId, '--act', fresh.actId], {
      consumerCapability: f.session.writerGrant().fetchCapability,
      fetch: ((url, init) => f.ports.handleJobApi(new Request(url, init))) as typeof fetch,
      writeBytes(chunk) {chunks.push(Buffer.from(chunk)); return chunk.length;}});
    expect(Buffer.concat(chunks).toString()).toBe(raw);
    expect(db.query<{document: string}, [string]>('SELECT document FROM jobs WHERE job_id=?').get(f.session.jobId)!.document).toBe(storedDocument);
    document.acts[fresh.actId].value.words = 'forged extra field';
    db.query('UPDATE jobs SET document=? WHERE job_id=?').run(JSON.stringify(document), f.session.jobId);
    expect(() => f.session.readActExport(fresh.actId, false)).toThrow('JOB_ACT_INVALID');
  } finally {db.close();}
});

test('#646 new-raw-replay: consumer CLI keeps exact @6 and old @2/@3/@5 bytes, without synthetic downgrade', async () => {
  const f = await fixture(), directory = join(f.scratch, '646-consumer');
  await mkdir(directory);
  const old = JSON.parse(commentsLegacy.records['@2'].raw), {words, ...outcome} = old.value;
  const fresh = {...old, schema: 'rig-review/act@6', value: {...outcome, comments: [{text: words}, {text: 'second'}]}};
  const raw = JSON.stringify(fresh, null, 3) + '\n';
  for (const bytes of [raw, commentsLegacy.records['@2'].raw, commentsLegacy.records['@3'].raw, commentsLegacy.records['@5'].raw]) {
    const value = JSON.parse(bytes), chunks: Buffer[] = [], png = Buffer.from(commentsLegacy.stillPng, 'base64');
    await jobCommand(['fetch-act', f.origin + '/jobs/' + value.jobId, '--act', value.actId,
      ...(value.still ? ['--still-out', directory] : [])], {consumerCapability: 'c'.repeat(64),
      fetch: (async (_url, init) => {
        const accept = new Headers(init?.headers).get('accept');
        return new Response(accept === 'image/png' ? png : bytes, {headers: {'content-type': accept!}});
      }) as typeof fetch,
      writeBytes(chunk) {chunks.push(Buffer.from(chunk)); return chunk.length;}});
    expect(Buffer.concat(chunks).toString()).toBe(bytes);
  }
  expect(projectComments(parseCommentsAct(JSON.parse(raw)).value.comments)).toBe('[general]\n  old\n\n\n[general]\nsecond');
  expect(projectComments(parseCommentsAct(JSON.parse(raw)).value.comments)).toBe(projectComments(fresh.value.comments));
});

test('#646 rig still raw reader and CLI preserve original act key order and validate retained bytes', async () => {
  const f = await fixture(), {act, bytes, sha256} = seedHistoricalRigStill(f);
  const fresh = {...act, value: {...act.value, comments: [permutedFeedbackComment()]}};
  const raw = JSON.stringify(fresh), db = new Database(join(f.state, 'jobs.sqlite'));
  try {
    // Plant a noncanonical anchor order in both persisted representations.
    const row = db.query<{document: string}, [string]>('SELECT document FROM jobs WHERE job_id=?').get(f.session.jobId)!;
    const document = JSON.parse(row.document);
    document.acts[fresh.actId] = fresh;
    db.query('UPDATE jobs SET document=? WHERE job_id=?').run(JSON.stringify(document), f.session.jobId);
    db.query('UPDATE job_act_stills SET act_bytes=? WHERE job_id=? AND act_id=?').run(Buffer.from(raw), f.session.jobId, fresh.actId);
    expect(f.session.readActExport(fresh.actId, false).toString()).toBe(raw);
    expect(f.session.readActExport(fresh.actId, true)).toEqual(bytes);
    const directory = join(f.scratch, '646-rig'); await mkdir(directory);
    const chunks: Buffer[] = [];
    await jobCommand(['fetch-act', f.origin + '/jobs/' + f.session.jobId, '--act', fresh.actId, '--still-out', directory], {
      consumerCapability: f.session.writerGrant().fetchCapability,
      fetch: ((url, init) => f.ports.handleJobApi(new Request(url, init))) as typeof fetch,
      writeBytes(chunk) {chunks.push(Buffer.from(chunk)); return chunk.length;}});
    expect(Buffer.concat(chunks).toString()).toBe(raw);
    expect((await readFile(join(directory, sha256 + '.png'))).equals(bytes)).toBe(true);
    db.query('UPDATE job_act_stills SET act_bytes=? WHERE job_id=? AND act_id=?').run(Buffer.from(JSON.stringify(fresh, null, 2)), f.session.jobId, fresh.actId);
    expect(() => f.session.readActExport(fresh.actId, false)).toThrow('JOB_STILL_CAPTURE_FAILED');
    db.query('UPDATE job_act_stills SET act_bytes=? WHERE job_id=? AND act_id=?').run(Buffer.from(raw), f.session.jobId, fresh.actId);
    db.query('UPDATE job_act_stills SET png=? WHERE job_id=? AND act_id=?').run(Buffer.from('forged'), f.session.jobId, fresh.actId);
    expect(() => f.session.readActExport(fresh.actId, true)).toThrow('JOB_STILL_CAPTURE_FAILED');
  } finally {db.close();}
});
