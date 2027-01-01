import { assertRetainedSnapshotIntact, assertStoredCheckpointEvidence, readPreviousDraftBytes } from '../src/job-source.ts';
import {seedHistoricalVerdictAsk} from './helpers/historical-verdict-ask.ts';
import {afterEach, expect, test} from 'bun:test';
import {Database} from 'bun:sqlite';
import {readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {partsIssueComments, type PartsIssue} from '../src/parts-comment.ts';
import {createJobHostPorts, jobHash, parseCommentOnlyAct} from '../src/job-api.ts';
import historicalParts from './fixtures/job-decision-1233/parts.json';
import {JOB_COMMENTS_ACT_SCHEMA, JOB_COMMENT_CONTEXT_ACT_SCHEMA, JOB_PREVIOUS_DRAFT_SCHEMA, parseCommentsAct, parseContextCommentsAct} from '../src/job-host.ts';
import {JobSession} from '../src/job-session.ts';
import {loadJobReview} from '../src/manifest.ts';
import {partsDifferenceJobFixture} from './helpers/parts-difference-job-fixture.ts';
import {createSyntheticPlanRecordWorkspace, createSyntheticRecordReader, makeSyntheticPngBytes} from './helpers/job-record-fixture.ts';
import {cleanups, fixture, type Fixture} from './job-previous-draft-fixture.ts';
import {registerPreviousDraftAdmission} from './job-previous-draft-admission.ts';

afterEach(async () => { for (const f of cleanups.splice(0)) await f.close(); });
registerPreviousDraftAdmission();

for (const phase of ['inventory', 'retained'] as const) {
  test(`record publish refuses previousDraft returned by the ${phase} reader`, async () => {
    const {f, previousDraft} = await fixture();
    const root = join(f.scratch, 'plan');
    const record = createSyntheticPlanRecordWorkspace(root);
    const {reader, calls} = createSyntheticRecordReader({onPlan: input =>
      input.phase === phase ? {...record.context, previousDraft} : record.context});
    let packageReads = 0;
    const session = new JobSession({root, stateDir: join(f.scratch, 'record-state'), fingerprint: 'synthetic-record',
      reviewer: {id: 'owner', role: 'owner'}, readRecordPublished: reader, readPublished: async () => {
        packageReads++;
        return {...f.getContext(), previousDraft};
      }});
    try {
      const ports = createJobHostPorts(session, f.origin);
      const publish = {schema: 'rig-review/job-api@3', jobId: session.jobId, requestId: 'publish', verb: 'publish',
        expectedGeneration: 0, idempotencyKey: 'publish', result: record.result,
        freeze: {kind: 'producer-held', holdId: 'synthetic', record: record.record}};
      const send = async (body: unknown) => (await ports.handleJobApi(new Request(f.origin + `/jobs/${session.jobId}/api`, {
        method: 'POST', headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + session.hostCredentials().agent},
        body: JSON.stringify(body),
      }))).json();
      for (const invalid of [{...publish, previousDraft}, {...publish, result: {...publish.result, previousDraft}},
        {...publish, freeze: {...publish.freeze, previousDraft}}]) {
        expect(await send(invalid)).toMatchObject({ok: false, error: {code: 'JOB_REQUEST_INVALID', message: 'JOB_REQUEST_INVALID'}});
      }
      expect(calls).toHaveLength(0);
      expect(await send(publish)).toMatchObject({ok: false, error: {code: 'JOB_SOURCE_MISMATCH', message: 'PREVIOUS_DRAFT_SELECTOR'}});
      expect(calls.map(call => call.phase)).toEqual(phase === 'inventory' ? ['inventory'] : ['inventory', 'retained']);
      expect(packageReads).toBe(0);
      expect(session.status().generation).toBe(0);
    } finally { session.dispose(); }
  });
}

test('previous draft identity is declared, digested and retained with the same file seals', async () => {
  const {f, context, previousDraft} = await fixture();
  expect(JOB_PREVIOUS_DRAFT_SCHEMA).toBe('rig-review-previous-draft/1');
  const first = await f.publish(), retained = f.session.retainedSource(first.publicationId);
  const review = await loadJobReview(retained.manifestPath, f.root);
  const preimage = {schema: 'rig-review-job-source/2', packageSourceHash: review.sourceHash, record: retained.record,
    selector: first.source.selector, plan: first.source.plan, parts: first.source.parts, files: retained.seals};
  expect(first.source.previousDraft).toEqual(previousDraft);
  expect(first.source.sourceHash).toBe(jobHash(JSON.stringify({...preimage, previousDraft})));
  const {previousDraft: _removed, ...legacyContext} = context;
  f.setContext(legacyContext);
  const legacy = await f.publish();
  expect(legacy.source).not.toHaveProperty('previousDraft');
  expect(legacy.source.sourceHash).toBe(jobHash(JSON.stringify(preimage)));
  const changed = {...previousDraft, draft: {...previousDraft.draft, revision: 'c'.repeat(64)}};
  f.setContext({...context, previousDraft: changed});
  const revised = await f.publish();
  expect(revised.source.sourceHash).toBe(jobHash(JSON.stringify({...preimage, previousDraft: changed})));
  expect(revised.instanceKey).not.toBe(first.instanceKey);
  expect(f.session.retainedSource(revised.publicationId).seals).toEqual(retained.seals);
  expect(() => assertStoredCheckpointEvidence({...retained, source: {...retained.source, previousDraft: changed}})).toThrow();
  for (const operand of ['current', 'previous'] as const) {
    const file = previousDraft.composites[operand];
    expect(retained.seals).toContainEqual(file);
    expect(readPreviousDraftBytes(retained.snapshotRoot, file, operand)).toEqual(readFileSync(join(f.root, file.path)));
  }
  const file = previousDraft.composites.previous;
  writeFileSync(join(retained.snapshotRoot, file.path), makeSyntheticPngBytes(12));
  expect(() => readPreviousDraftBytes(retained.snapshotRoot, file, 'previous')).toThrow('PREVIOUS_DRAFT_HASH_MISMATCH operand=previous');
});

async function partsDecoderCase(f: Fixture) {
  const publication = await f.publish();
  const crop = makeSyntheticPngBytes(), sha256 = jobHash(crop);
  const issue: PartsIssue = {schema: 'rig-review-parts-comment/2', id: 'diff-pin', summary: '  한글\nexact  ',
    parts: [{name: 'body', imageHash: publication.source.parts!.images.find(image => image.path === 'parts/body.png')!.sha256}],
    sourceHash: publication.source.sourceHash, imageRegion: null, rigRegion: {x: 0, y: 0, width: 2, height: 2},
    view: {mode: 'assembled', camera: {zoom: 1, center: {x: 1, y: 1}, viewport: {width: 2, height: 2}},
      cameraSync: false, referenceCamera: null, background: 'checker', alpha: false, footprints: false, mesh: false},
    crop: {path: `comment-crops/${sha256}.png`, sha256, width: 2, height: 2}, nativeCrop: null};
  return (comparison: NonNullable<PartsIssue['view']['comparison']>) => ({...historicalParts.receipt.value,
    schema: JOB_COMMENTS_ACT_SCHEMA, kind: 'parts-verdict' as const,
    publicationId: publication.publicationId, source: publication.source,
    value: {verdict: 'changes-requested' as const, comments: partsIssueComments([{...issue, view: {...issue.view, comparison}}])}});
}

test('legacy and previous-draft comments round-trip through both historical act decoders', async () => {
  const {f, context, previousDraft} = await fixture();
  const painting = {mode: 'difference', opacity: 0.5, threshold: 2} as const;
  const comparison = {...painting, operand: 'previous-draft'} as const;
  const current = await partsDecoderCase(f);
  const act = parseCommentsAct(current(comparison));
  if (act.kind !== 'parts-verdict' || 'record' in act.source) throw new Error('Expected Parts comments act');
  expect(act.source.previousDraft).toEqual(previousDraft);
  expect(act.value.comments[0]).toMatchObject({text: '  한글\nexact  ', anchor: {view: {comparison}}});
  const contextAct = parseContextCommentsAct({...act, schema: JOB_COMMENT_CONTEXT_ACT_SCHEMA});
  const {previousDraft: _removed, ...legacySource} = act.source;
  expect(() => parseCommentsAct({...act, source: legacySource})).toThrow('JOB_ACT_INVALID');
  expect(() => parseContextCommentsAct({...contextAct, source: legacySource})).toThrow('JOB_ACT_INVALID');
  const {previousDraft: _unused, ...legacyContext} = context;
  f.setContext(legacyContext);
  const legacy = await partsDecoderCase(f), old = legacy(painting);
  expect(JSON.stringify(parseCommentsAct(old))).toBe(JSON.stringify(old));
  expect(old.source).not.toHaveProperty('previousDraft');
  expect(old.value).toMatchObject({comments: [{anchor: {view: {comparison: painting}}}]});
  expect(() => parseCommentsAct(legacy(comparison))).toThrow('JOB_ACT_INVALID');
});

test('standing owner prepares and commits a previous-draft pin without painting in rig and preserves durable copies', async () => {
  const f = await partsDifferenceJobFixture({declared: false, previousDraft: true});
  const previousState = process.env.RIG_REVIEW_STATE_DIR;
  process.env.RIG_REVIEW_STATE_DIR = join(f.input.scratch, 'crop-state');
  try {
    const {publication, host} = f, {session} = host;
    const subject = {kind: 'parts-verdict', draftId: 'synthetic-parts'} as const;
    const ask = seedHistoricalVerdictAsk(session, publication.publicationId, subject);
    const response = await f.ui('displayed', {publicationId: publication.publicationId, sourceHash: publication.source.sourceHash,
      pageId: 'previous-draft-page'});
    expect(response.status).toBe(200);
    const page = (await response.json()).value;
    const comparison = {mode: 'difference', opacity: 0.5, threshold: 0, operand: 'previous-draft'};
    const crop = makeSyntheticPngBytes(), sha256 = jobHash(crop);
    const prepare = await fetch(f.api + 'stage-parts/comment', {method: 'POST', headers: {'Content-Type': 'application/json',
      Origin: host.origin, 'X-Review-Capability': f.credentials.ui}, body: JSON.stringify({
      schema: 'rig-review-parts-comment/2', id: 'retained-pin', summary: '  changed edge\n', sourceHash: publication.source.sourceHash,
      parts: [{name: 'body', imageHash: publication.source.parts!.images.find(file => file.path === 'parts/body.png')!.sha256}],
      imageRegion: null, rigRegion: {x: f.source.body.x, y: f.source.body.y, width: 2, height: 2},
      view: {mode: 'assembled', comparison, camera: {zoom: 1, center: {x: 16, y: 12}, viewport: {width: 32, height: 24}},
        referenceCamera: null, cameraSync: false, background: 'checker', alpha: false, footprints: false, mesh: false},
      crop: {path: `comment-crops/${sha256}.png`, sha256, width: 2, height: 2, png: `data:image/png;base64,${crop.toString('base64')}`},
      nativeCrop: null,
    })});
    expect(prepare.status).toBe(200);
    const prepared = await prepare.json();
    const submission = {...page, expectedGeneration: session.status().generation, submissionId: 'pinned-act',
      kind: 'comments', value: {comments: partsIssueComments([prepared.comment])}};
    const committed = await f.ui('acts', submission);
    expect(committed.status).toBe(200);
    const act = parseCommentOnlyAct((await committed.json()).value);
    expect(act.source).toMatchObject({previousDraft: f.previousDraft});
    expect(session.status().pending.map(item => item.askId)).toContain(ask.askId);
    expect(act.value.comments[0]).toMatchObject({text: '  changed edge\n', anchor: {view: {comparison}}});
    const reopened = JobSession.openReadOnly(f.hostOptions, session.jobId);
    try {
      expect(await reopened.commitUIAct(submission)).toEqual(act);
      expect(JSON.parse(reopened.readActExport(act.actId, false).toString())).toEqual(act);
    } finally { reopened.dispose(); }
    assertPreviousDraftCopiesRejectTampering(f.input.state, session, publication.publicationId, ask.askId, act.actId);
    const route = f.api + 'stage-parts/difference/0?threshold=0&footprints=false&operand=previous-draft';
    const raster = await fetch(route);
    expect(raster.status).toBe(200);
    expect(raster.headers.has('X-Difference-Count')).toBe(false);
    await raster.arrayBuffer();
    const retained = session.retainedSource(publication.publicationId);
    const previous = f.previousDraft!.composites.previous;
    writeFileSync(join(retained.snapshotRoot, previous.path), makeSyntheticPngBytes());
    const denied = await fetch(route);
    expect(denied.status).toBe(409);
    expect((await denied.json()).error).toMatchObject({message: 'PREVIOUS_DRAFT_HASH_MISMATCH operand=previous'});
    expect(await session.commitUIAct(submission)).toEqual(act);
    expect(() => assertRetainedSnapshotIntact(retained.snapshotRoot, retained.seals,
      retained.snapshotIdentity, 'JOB_SOURCE_UNRETAINABLE')).toThrow('JOB_SOURCE_UNRETAINABLE');
  } finally {
    if (previousState === undefined) delete process.env.RIG_REVIEW_STATE_DIR;
    else process.env.RIG_REVIEW_STATE_DIR = previousState;
    await f.close();
  }
});

function assertPreviousDraftCopiesRejectTampering(state: string, session: JobSession, publicationId: string, askId: string, actId: string) {
  const db = new Database(join(state, 'jobs.sqlite'));
  try {
    const row = db.query<{document: string}, [string]>('SELECT document FROM jobs WHERE job_id=?').get(session.jobId)!;
    const update = db.query('UPDATE jobs SET document=? WHERE job_id=?');
    const stored = JSON.parse(row.document);
    const copies = [stored.publications[publicationId].retained, stored.publications[publicationId].publication,
      stored.asks[askId], stored.acts[actId], ...stored.events.map((event: any) => event.publication ?? event.ask ?? event.act),
      ...Object.values(stored.replays).map((replay: any) => replay.value)];
    for (const copy of copies) {
      expect(copy.source.previousDraft).toEqual(stored.publications[publicationId].retained.source.previousDraft);
      const declaration = copy.source.previousDraft;
      delete copy.source.previousDraft;
      try {
        update.run(JSON.stringify(stored), session.jobId);
        expect(() => session.status()).toThrow('JOB_SOURCE_MISMATCH');
        expect(() => session.readActExport(actId, false)).toThrow('JOB_SOURCE_MISMATCH');
      } finally {
        copy.source.previousDraft = declaration;
        update.run(row.document, session.jobId);
      }
    }
  } finally { db.close(); }
}
