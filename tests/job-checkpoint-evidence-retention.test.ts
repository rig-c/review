import { expect, test } from 'bun:test';
import { writeFileSync, symlinkSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { type PublicationV3 } from '../src/job-contract.ts';
import { buildRecordSource, jobHash, serializeRecordSourceDigestPayload } from '../src/job-api.ts';
import { retainedPublicationRoutes } from '../src/job-front.ts';
import { JobSession } from '../src/job-session.ts';
import { loadReview } from '../src/manifest.ts';
import { seedHistoricalCheckpointAct } from './helpers/historical-checkpoint-act.ts';
import { createSyntheticOptionRecordWorkspace, makeSyntheticPngBytes, writeWorkspaceFile } from './helpers/job-record-fixture.ts';
import { checkpointFixtures } from './helpers/job-checkpoint-evidence-fixtures.ts';

const { cleanups, temp, packageFixture, contextWithEvidence, recordFixture, metadata, tamper } = checkpointFixtures();

test('API@3 package path keeps optional evidence and literal absent package source', async () => {
  const f = await packageFixture(), {packet} = contextWithEvidence(f);
  const options = {root: f.root, stateDir: temp(), fingerprint: 'mode3', reviewer: {id: 'owner', role: 'owner' as const},
    publicationMode: 'record-and-package' as const, readPublished: async () => f.getContext()};
  const session = new JobSession(options); cleanups.push(() => session.dispose());
  const original: any = await f.publishRequest();
  const request = {...original, schema: 'rig-review/job-api@3' as const, jobId: session.jobId,
    expectedGeneration: 0, result: {...original.result, kind: 'package' as const}};
  const publication = await session.execute(request, new AbortController().signal) as PublicationV3;
  expect(publication.source.checkpointEvidence).toEqual([packet]);
  const body = await (await metadata(session, publication)).json();
  expect(body.checkpointEvidence[0].table.rows.length).toBe(103);
  const context = f.getContext(); delete (context as any).checkpointEvidence; f.setContext(context);
  const absent = await session.execute({...request, requestId: 'absent', idempotencyKey: 'absent', expectedGeneration: 1},
    new AbortController().signal) as PublicationV3;
  expect(Object.hasOwn(absent.source, 'checkpointEvidence')).toBe(false);
  const retained = session.retainedSource(absent.publicationId), review = await loadReview(retained.manifestPath);
  const historical = jobHash(JSON.stringify({schema: 'rig-review-job-source/2', packageSourceHash: review.sourceHash,
    record: retained.record, selector: retained.source.selector, plan: retained.source.plan, parts: null, files: retained.seals}));
  expect(absent.source.sourceHash).toBe(historical);
});

test('legacy record option source retains literal historical source and digest serialization', () => {
  const f = createSyntheticOptionRecordWorkspace(temp());
  const source = buildRecordSource({record: f.record, selection: f.result, context: f.context, optionSetFile: f.optionSetFile});
  const historical = JSON.stringify({schema: 'rig-review-job-record-source/1', record: f.record, selection: f.result,
    inputs: f.context.inputs, optionSet: {id: f.result.setId, sha256: f.optionSetFile.sha256}, optionSetFile: f.optionSetFile,
    plan: null, subjects: f.context.subjects, files: f.context.files});
  expect(serializeRecordSourceDigestPayload(source)).toBe(historical);
  expect(JSON.stringify(source)).toBe(JSON.stringify({sourceHash: jobHash(historical), projectHash: f.record.sha256, record: f.record,
    inputs: f.context.inputs, files: f.context.files, subject: 'option-set', selection: f.result,
    optionSet: {id: f.result.setId, sha256: f.optionSetFile.sha256}, optionSetFile: f.optionSetFile, plan: null, subjects: f.context.subjects}));
});

test('legacy reopen omits evidence when the live reader later offers it', async () => {
  const f = await packageFixture(), legacy = await f.publish(); contextWithEvidence(f);
  const options = {root: f.root, stateDir: f.state, fingerprint: 'f'.repeat(64), reviewer: {id: 'declared-owner', role: 'owner' as const},
    readPublished: async () => f.getContext()};
  const reopened = new JobSession(options); cleanups.push(() => reopened.dispose());
  expect(reopened.status().publication).toEqual(legacy);
  expect(Object.hasOwn(await (await metadata(reopened, legacy)).json(), 'checkpointEvidence')).toBe(false);
});

test('fresh package finalization refuses corrupted retained evidence while historical act retry stays pinned', async () => {
  const f = await packageFixture(); contextWithEvidence(f);
  const request = await f.publishRequest('publication-retry'), first: any = await (await f.call(request)).json();
  expect(first.ok).toBe(true); const publication = first.value;
  const page = await f.display(publication);
  const replayGen = f.session.status().generation;
  const act = seedHistoricalCheckpointAct(f.session, {...page, expectedGeneration: replayGen, submissionId: 'package-act',
    checkpointId: 'step-one', value: {checkpointId: 'step-one', outcome: 'pass', words: ''}});
  const submission = {...page, askId: act.askId, expectedGeneration: replayGen, submissionId: 'package-act',
    kind: 'checkpoint', value: {checkpointId: 'step-one', outcome: 'pass', words: ''}};
  const retained = f.session.retainedSource(publication.publicationId);
  writeFileSync(join(retained.snapshotRoot, 'evidence/table.json'), '{}');
  expect(await f.session.commitUIAct(submission)).toEqual(act);
  expect((await (await f.call(request)).json()).value).toEqual(publication);
  const result = await (await f.call({...f.base(), verb: 'ask', expectedGeneration: f.session.status().generation,
    idempotencyKey: 'fresh-ask', publicationId: publication.publicationId, subject: {kind: 'review-verdict', stage: 'rig-review'}})).json();
  expect(result).toMatchObject({ok: false, error: {code: 'JOB_REQUEST_INVALID', message: 'Unknown job verb: ask'}});
  await expect(f.session.commitUIAct({...page, expectedGeneration: f.session.status().generation,
    submissionId: 'fresh-act', kind: 'comments', value: {comments: [{text: 'corrupt'}]}})).rejects.toThrow();
});

test('all durable record copies losing evidence cannot preserve the old sealed identity', async () => {
  const f = recordFixture(), publication: any = await f.session.execute(f.request, new AbortController().signal);
  tamper(f.state, f.session.jobId, data => {
    delete data.publications[publication.publicationId].retained.context.checkpointEvidence;
    delete data.publications[publication.publicationId].retained.source.checkpointEvidence;
    delete data.publications[publication.publicationId].publication.source.checkpointEvidence;
    delete data.replays['agent:publish'].value.source.checkpointEvidence;
    delete data.events[0].publication.source.checkpointEvidence;
  });
  expect(() => f.session.status()).toThrow();
});

for (const kind of ['package', 'record'] as const) test(`consistent metadata tampering across every ${kind} copy still refuses the old hash`, async () => {
  let session: JobSession, state: string;
  if (kind === 'package') {
    const f = await packageFixture(); contextWithEvidence(f); await f.publish(); session = f.session; state = f.state;
  } else {
    const f = recordFixture(); await f.session.execute(f.request, new AbortController().signal); session = f.session; state = f.state;
  }
  tamper(state, session.jobId, data => {
    for (const stored of Object.values(data.publications) as any[]) {
      stored.retained.source.checkpointEvidence[0].recommendationText = 'consistently changed';
      stored.publication.source.checkpointEvidence[0].recommendationText = 'consistently changed';
      if (stored.retained.context) stored.retained.context.checkpointEvidence[0].recommendationText = 'consistently changed';
    }
    data.events[0].publication.source.checkpointEvidence[0].recommendationText = 'consistently changed';
    data.replays['agent:publish' in data.replays ? 'agent:publish' : Object.keys(data.replays)[0]].value.source.checkpointEvidence[0].recommendationText = 'consistently changed';
  });
  expect(() => session.status()).toThrow();
});

test('pinned tile route rejects retained symlink replacement even when target bytes match the seal', async () => {
  const f = await packageFixture(), {packet} = contextWithEvidence(f), publication = await f.publish();
  const retained = f.session.retainedSource(publication.publicationId), tile = packet.tiles[0]!;
  const same = join(retained.snapshotRoot, 'same.png');
  writeFileSync(same, makeSyntheticPngBytes(0, 100, 200));
  expect(jobHash(makeSyntheticPngBytes(0, 100, 200))).toBe(tile.sha256);
  unlinkSync(join(retained.snapshotRoot, tile.path)); symlinkSync(same, join(retained.snapshotRoot, tile.path));
  const response = await metadata(f.session, publication, 'api/checkpoint-evidence/step-one/tiles/0');
  expect(response.status).toBe(409); await response.text();
  const meta = await metadata(f.session, publication); expect(meta.status).toBe(409); await meta.text();
});

test('publication and pinned reads expose named evidence seal and table refusals', async () => {
  const f = await packageFixture(), {packet, context} = contextWithEvidence(f), publication = await f.publish();
  const retained = f.session.retainedSource(publication.publicationId);
  writeFileSync(join(retained.snapshotRoot, packet.table.path), '{}');
  const response = await metadata(f.session, publication);
  expect(await response.json()).toMatchObject({ok: false, error: {code: 'JOB_SOURCE_MISMATCH', message: 'CHECKPOINT_EVIDENCE_HASH_MISMATCH'}});
  const bad = writeWorkspaceFile(f.root, packet.table.path, '{}');
  f.setContext({...context, files: context.files.map(file => file.path === bad.path ? bad : file),
    checkpointEvidence: [{...packet, table: bad}]});
  const refused = await (await f.call(await f.publishRequest())).json();
  expect(refused).toMatchObject({ok: false, error: {code: 'JOB_SOURCE_MISMATCH', message: 'CHECKPOINT_EVIDENCE_TABLE_INVALID'}});
  expect(f.session.status().publication).toEqual(publication);
  writeFileSync(join(retained.snapshotRoot, packet.tiles[0]!.path), 'wrong');
  const tile = await metadata(f.session, publication, 'api/checkpoint-evidence/step-one/tiles/0');
  expect(await tile.json()).toMatchObject({error: {message: 'CHECKPOINT_EVIDENCE_HASH_MISMATCH'}});
});

test('model-free record tile route is pinned, member-only and instance-bound', async () => {
  const f = recordFixture(), publication = await f.session.execute(f.request, new AbortController().signal) as PublicationV3;
  const routes = retainedPublicationRoutes(f.session), path = 'api/checkpoint-evidence/step_layout/tiles/0';
  const valid = await metadata(f.session, publication, path);
  expect(jobHash(new Uint8Array(await valid.arrayBuffer()))).toBe(f.packet.packet.tiles[0]!.sha256);
  const wrong = await routes(f.session.jobId, publication.publicationId, '0'.repeat(64), path, new Request('http://127.0.0.1/' + path));
  expect(wrong.status).toBe(409); await wrong.text();
  for (const path of ['api/checkpoint-evidence/step_weights/tiles/0', 'api/checkpoint-evidence/step_layout/tiles/-1',
    'api/checkpoint-evidence/step_layout/tiles/0/../../project.json',
    'api/checkpoint-evidence/step_layout/tiles/%30']) {
    const response = await metadata(f.session, publication, path); expect(response.status).toBe(404); await response.text();
  }
});

test('record legacy absence survives reopen with a newly enriched live reader', async () => {
  const f = recordFixture(), {checkpointEvidence, ...legacy} = f.context(); f.setContext(legacy);
  const publication = await f.session.execute(f.request, new AbortController().signal) as PublicationV3;
  f.setContext({...legacy, checkpointEvidence});
  const reopened = new JobSession(f.options); cleanups.push(() => reopened.dispose());
  expect(reopened.status().publication).toEqual(publication);
  const body = await (await metadata(reopened, publication)).json();
  expect(Object.hasOwn(body, 'checkpointEvidence')).toBe(false);
  expect(Object.hasOwn(body.recordSource, 'checkpointEvidence')).toBe(false);
});
