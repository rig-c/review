import { expect, test } from 'bun:test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type PublicationV3 } from '../src/job-contract.ts';
import { assertEqualRecordContexts, buildRecordSource, createJobHostPorts, jobHash, parseRecordPublishedContext, parseRecordSource, serializeRecordSourceDigestPayload, parseRecordAct } from '../src/job-api.ts';
import { assertStoredCheckpointEvidence, captureJobRoot, prepareJobRecordSource, verifyJobRecordSourceFresh } from '../src/job-source.ts';
import { JobSession } from '../src/job-session.ts';
import { seedHistoricalCheckpointAct, seedHistoricalCheckpointAsk } from './helpers/historical-checkpoint-act.ts';
import { createSyntheticOptionRecordWorkspace, createSyntheticRecordReader } from './helpers/job-record-fixture.ts';
import { checkpointFixtures } from './helpers/job-checkpoint-evidence-fixtures.ts';

const { cleanups, temp, packageFixture, evidence, contextWithEvidence, recordFixture, metadata, tamper } = checkpointFixtures();

// #1229: fresh checkpoint asks/submissions refuse; historical act@6 checkpoint aliases retain their planStepId mapping and replay.
test('package checkpoint aliases follow admitted subject mapping on historical act@6 while fresh asks and submissions refuse', async () => {
  const f = await packageFixture(), packet = evidence(f.root, 'motion-card', 'step-one');
  const {context} = contextWithEvidence(f, packet);
  f.setContext({...context, subjects: [{kind: 'checkpoint', checkpointId: 'motion-card', planStepId: 'step-one'}]});
  const publication = await f.publish();
  const refusedAsk = await (await f.call({...f.base(), verb: 'ask', expectedGeneration: f.session.status().generation,
    idempotencyKey: 'alias-ask', publicationId: publication.publicationId,
    subject: {kind: 'checkpoint', checkpointId: 'motion-card', planStepId: 'step-one'}})).json();
  expect(refusedAsk).toMatchObject({ok: false, error: {code: 'JOB_REQUEST_INVALID', message: 'Unknown job verb: ask'}});
  const page = await f.display(publication);
  const replayGen = f.session.status().generation;
  const stored = seedHistoricalCheckpointAct(f.session, {...page, expectedGeneration: replayGen, submissionId: 'alias',
    checkpointId: 'motion-card', planStepId: 'step-one',
    value: {checkpointId: 'motion-card', outcome: 'fail', words: '  (iii)\nverbatim 한글  '}});
  const submission = {...page, askId: stored.askId, expectedGeneration: replayGen, submissionId: 'alias',
    kind: 'checkpoint', value: {checkpointId: 'motion-card', outcome: 'fail' as const, words: '  (iii)\nverbatim 한글  '}};
  const result = await f.ports.commitUIAct(f.session.jobId, f.uiRequest(submission));
  expect(result).toEqual({ok: true, value: stored});
  expect(stored.value).toEqual({checkpointId: 'motion-card', planStepId: 'step-one', outcome: 'fail',
    comments: [{text: submission.value.words, anchor: {checkpointId: 'motion-card', planStepId: 'step-one'}}]});
  expect(await f.ports.commitUIAct(f.session.jobId, f.uiRequest({...submission, submissionId: 'forged',
    value: {...submission.value, planStepId: 'step-one'}}))).toMatchObject({ok: false, error: {code: 'JOB_ACT_KIND_DISABLED'}});
});

test('retained metadata delivers all 103 rows and four exact pinned tiles after live drift', async () => {
  const f = await packageFixture(), {packet, document, context} = contextWithEvidence(f), publication = await f.publish();
  writeFileSync(join(f.root, packet.table.path), '{}');
  f.setContext({...context, checkpointEvidence: [{...packet, recommendationText: 'new live text'}]});
  const response = await metadata(f.session, publication), body = await response.json();
  expect(response.status).toBe(200);
  expect(body.checkpointEvidence[0].table.rows).toEqual(document.rows);
  expect(body.checkpointEvidence[0].table.columns).toEqual(document.columns);
  expect(body.checkpointEvidence[0].table.rows.length).toBe(103);
  expect(body.checkpointEvidence[0].routesText).toBe(packet.routesText);
  expect(body.checkpointEvidence[0].recommendationText).toBe(packet.recommendationText);
  for (let index = 0; index < 4; index++) {
    const tile = body.checkpointEvidence[0].tiles[index];
    const image = await metadata(f.session, publication, tile.url.slice(1));
    expect(image.status).toBe(200);
    expect(jobHash(new Uint8Array(await image.arrayBuffer()))).toBe(packet.tiles[index]!.sha256);
  }
  for (const path of ['api/checkpoint-evidence/other/tiles/0', 'api/checkpoint-evidence/step-one/tiles/4',
    'api/checkpoint-evidence/step-one/tiles/00', 'api/checkpoint-evidence/step-one/tiles/999999999999999999999']) {
    const refusal = await metadata(f.session, publication, path); expect(refusal.status).toBe(404); await refusal.text();
  }
});

test('record normalization, source parser and digest retain declaration and reject metadata drift and aliases', () => {
  const f = recordFixture(), context = f.context();
  const parsed = parseRecordPublishedContext(context, f.fixture.result, f.fixture.record);
  const source = buildRecordSource({record: f.fixture.record, selection: f.fixture.result, context: parsed});
  expect(parseRecordSource(source)).toEqual(source);
  expect(parsed.checkpointEvidence).toEqual(context.checkpointEvidence);
  const changed = {...context, checkpointEvidence: [{...f.packet.packet, routesText: 'different routes'}]};
  const next = buildRecordSource({record: f.fixture.record, selection: f.fixture.result, context: changed});
  expect(next.sourceHash).not.toBe(source.sourceHash);
  expect(() => assertEqualRecordContexts(context, changed)).toThrow();
  expect(() => parseRecordSource({...source, checkpointEvidence: changed.checkpointEvidence})).toThrow();
  expect(() => parseRecordPublishedContext({...context, checkpointEvidence: [{...f.packet.packet, checkpointId: 'alias'}]}, f.fixture.result)).toThrow();
  for (const key of Object.keys(context)) {
    if (key === 'checkpointEvidence') continue;
    const copy: any = {...context}; delete copy[key];
    expect(() => parseRecordPublishedContext(copy, f.fixture.result)).toThrow();
  }
  for (const value of [undefined, null, []]) {
    expect(() => parseRecordPublishedContext({...context, checkpointEvidence: value}, f.fixture.result)).toThrow();
    expect(() => parseRecordSource({...source, checkpointEvidence: value})).toThrow();
    expect(() => serializeRecordSourceDigestPayload({...source, checkpointEvidence: value} as any)).toThrow();
  }
  const option = createSyntheticOptionRecordWorkspace(temp());
  expect(() => parseRecordPublishedContext({...option.context, checkpointEvidence: [f.packet.packet]}, option.result)).toThrow();
});

test('record two-phase evidence mismatch refuses and fresh mutations detect metadata-only changes', async () => {
  const f = recordFixture();
  const mismatched = createSyntheticRecordReader({onPlan: input => ({...f.context(), checkpointEvidence: [{...f.packet.packet,
    recommendationText: input.phase === 'inventory' ? 'first' : 'second'}]})}).reader;
  await expect(prepareJobRecordSource({root: captureJobRoot(f.root), stateRoot: f.state, fingerprint: 'f',
    request: f.request, readRecordPublished: mismatched})).rejects.toThrow();
  const publication = await f.session.execute(f.request, new AbortController().signal) as PublicationV3;
  const retained = f.session.retainedSourceV3(publication.publicationId);
  if (!('kind' in retained)) throw new Error('record expected');
  f.setContext({...f.context(), checkpointEvidence: [{...f.packet.packet, recommendationText: 'changed live metadata'}]});
  for (const phase of ['ask', 'finalize'] as const) {
    await expect(verifyJobRecordSourceFresh({retained, readRecordPublished: f.reader, phase,
      subject: {kind: 'checkpoint', checkpointId: 'step_layout'}})).rejects.toThrow(
        phase === 'ask' ? 'JOB_SOURCE_MISMATCH' : 'JOB_ACT_SOURCE_STALE');
  }
});

// #1229: historical record act@4 checkpoint acts reopen and retry byte-for-byte after live output drift while fresh submissions refuse.
for (const outcome of ['pass', 'fail'] as const) test(`record ${outcome} historical act@4 reopens and retries exact act after live output drift`, async () => {
  const f = recordFixture(), signal = new AbortController().signal;
  const publication = await f.session.execute(f.request, signal) as PublicationV3;
  const ports = createJobHostPorts(f.session, 'http://127.0.0.1:19484');
  const ack = await ports.ackDisplayed(f.session.jobId, new Request(`http://127.0.0.1:19484/jobs/${f.session.jobId}/ui/displayed`, {
    method: 'POST', headers: {'Content-Type': 'application/json', Origin: 'http://127.0.0.1:19484', 'X-Review-Capability': f.session.hostCredentials().ui},
    body: JSON.stringify({publicationId: publication.publicationId, pageId: 'page', sourceHash: publication.source.sourceHash})}));
  if (!ack.ok) throw new Error(JSON.stringify(ack));
  const replayGen = f.session.status().generation;
  const act = seedHistoricalCheckpointAct(f.session, {...ack.value, expectedGeneration: replayGen,
    submissionId: `owner-${outcome}`, checkpointId: 'step_layout',
    value: {checkpointId: 'step_layout', outcome, words: '  owner 한글\nunchanged  '}});
  const submission = {...ack.value, askId: act.askId, expectedGeneration: replayGen, submissionId: `owner-${outcome}`,
    kind: 'checkpoint', value: {checkpointId: 'step_layout', outcome, words: '  owner 한글\nunchanged  '}};
  expect(act.value).toEqual({...submission.value, planStepId: 'step_layout'});
  if (act.schema !== 'rig-review/act@4') throw new Error('record act expected');
  expect(parseRecordAct(act)).toEqual(act);
  const body = await (await metadata(f.session, publication)).json();
  expect(body.checkpointEvidence[0].table.rows).toEqual(f.packet.document.rows);
  expect(body.recordSource.checkpointEvidence).toEqual([f.packet.packet]);
  writeFileSync(join(f.root, f.packet.packet.table.path), '{}');
  f.setContext({...f.context(), checkpointEvidence: [{...f.packet.packet, recommendationText: 'new live text'}]});
  const reopened = new JobSession(f.options), readonly = JobSession.openReadOnly(f.options, f.session.jobId);
  cleanups.push(() => reopened.dispose(), () => readonly.dispose());
  expect(await reopened.commitUIAct(submission)).toEqual(act);
  expect(await readonly.commitUIAct(submission)).toEqual(act);
  expect(await reopened.execute({...f.request, requestId: 'retry-publication'}, signal)).toEqual(publication);
  expect(await reopened.execute({schema: 'rig-review/job-api@3', jobId: f.session.jobId, requestId: 'fetch', verb: 'fetch-act', actId: act.actId}, signal)).toEqual(act);
  expect(JSON.parse(reopened.readActExport(act.actId, false).toString())).toEqual(act);
  const events = await reopened.execute({schema: 'rig-review/job-api@3', jobId: f.session.jobId, requestId: 'next', verb: 'next', after: null, waitMs: 0}, signal) as any;
  expect(events.events.find((event: any) => event.type === 'act').act).toEqual(act);
  await expect(reopened.commitUIAct({...submission, submissionId: 'fresh'})).rejects.toThrow('JOB_ACT_KIND_DISABLED');
});

for (const target of ['retained', 'publication', 'context', 'event', 'replay', 'ask', 'act'] as const) {
  test(`stored record evidence corruption in ${target} refuses reads and exact retry`, async () => {
    const f = recordFixture(), signal = new AbortController().signal;
    const publication = await f.session.execute(f.request, signal) as PublicationV3;
    const ask = seedHistoricalCheckpointAsk(f.session, publication.publicationId, {kind: 'checkpoint', checkpointId: 'step_layout'});
    // Only ordinary tests construct deliberate persisted-corruption controls.
    tamper(f.state, f.session.jobId, data => {
      const stored = data.publications[publication.publicationId];
      if (target === 'retained') stored.retained.source.checkpointEvidence[0].routesText = 'tampered';
      if (target === 'publication') delete stored.publication.source.checkpointEvidence;
      if (target === 'context') stored.retained.context.checkpointEvidence[0].routesText = 'tampered';
      if (target === 'event') data.events[0].publication.source.checkpointEvidence[0].routesText = 'tampered';
      if (target === 'replay') data.replays['agent:publish'].value.source.checkpointEvidence[0].routesText = 'tampered';
      if (target === 'ask') data.asks[ask.askId].source.checkpointEvidence[0].routesText = 'tampered';
      if (target === 'act') data.acts.corrupt = {publicationId: publication.publicationId,
        source: {...stored.retained.source, checkpointEvidence: []}};
    });
    expect(() => f.session.status()).toThrow();
    await expect(f.session.execute(f.request, signal)).rejects.toThrow();
    expect(() => JobSession.openReadOnly(f.options, f.session.jobId)).toThrow();
  });
}

test('package retained evidence and base preimage cannot silently change or disappear on reopen', async () => {
  const f = await packageFixture(); contextWithEvidence(f);
  const publication = await f.publish(), retained = f.session.retainedSource(publication.publicationId);
  assertStoredCheckpointEvidence(retained);
  const changed = structuredClone(retained); (changed.source.checkpointEvidence![0] as any).recommendationText = 'tampered';
  expect(() => assertStoredCheckpointEvidence(changed)).toThrow();
  const missing: any = structuredClone(retained); delete missing.source.checkpointEvidence;
  expect(() => assertStoredCheckpointEvidence(missing)).toThrow();
  tamper(f.state, f.session.jobId, data => {data.publications[publication.publicationId].retained.checkpointEvidencePackageHash = '0'.repeat(64);});
  expect(() => f.session.status()).toThrow();
});
