import { seedHistoricalVerdictAsk } from './helpers/historical-verdict-ask.ts';
import { expect, test } from 'bun:test';
import { seedHistoricalCheckpointAct, seedHistoricalCheckpointAsk } from './helpers/historical-checkpoint-act.ts';
import { parseCommentsAct } from '../src/job-host.ts';
import { commentsAct, packagePicksCommentsAct, useActFixture } from './helpers/job-act-fixture.ts';

const fixture = useActFixture();

test('#1229 fresh package checkpoint asks refuse JOB_REQUEST_INVALID, fresh submissions refuse JOB_ACT_KIND_DISABLED, and stored acts replay byte-for-byte', async () => {
  const f = await fixture(), publication = await f.publish(), page = await f.display(publication);
  const asked = await (await f.call({ ...f.base(), verb: 'ask', expectedGeneration: f.session.status().generation,
    idempotencyKey: 'refused-checkpoint', publicationId: publication.publicationId,
    subject: { kind: 'checkpoint', checkpointId: 'step-one' } })).json();
  expect(asked).toMatchObject({ ok: false, error: { code: 'JOB_REQUEST_INVALID', message: 'Unknown job verb: ask' } });

  const legacyAsk = seedHistoricalCheckpointAsk(f.session, publication.publicationId, { kind: 'checkpoint', checkpointId: 'step-one' });
  const freshSubmit = await f.ports.commitUIAct(f.session.jobId, f.uiRequest({ ...page, askId: legacyAsk.askId,
    expectedGeneration: f.session.status().generation, submissionId: 'fresh-checkpoint', kind: 'checkpoint',
    value: { checkpointId: 'step-one', outcome: 'pass', words: 'fresh' } }));
  expect(freshSubmit).toMatchObject({ ok: false, error: { code: 'JOB_ACT_KIND_DISABLED' } });

  const replayGeneration = f.session.status().generation;
  const stored = seedHistoricalCheckpointAct(f.session, {
    ...page, expectedGeneration: replayGeneration, submissionId: 'replayed-checkpoint',
    checkpointId: 'step-one', value: { checkpointId: 'step-one', outcome: 'pass', words: 'one\ntwo' },
  });
  const replayInput = { ...page, askId: stored.askId, expectedGeneration: replayGeneration,
    submissionId: 'replayed-checkpoint', kind: 'checkpoint', value: { checkpointId: 'step-one', outcome: 'pass', words: 'one\ntwo' } };
  const replayed = await f.ports.commitUIAct(f.session.jobId, f.uiRequest(replayInput));
  expect(replayed).toEqual({ ok: true, value: stored });
  expect(f.session.readActExport(stored.actId, false).toString()).toBe(JSON.stringify(stored));
  const conflict = await f.ports.commitUIAct(f.session.jobId, f.uiRequest({ ...replayInput,
    value: { checkpointId: 'step-one', outcome: 'fail', words: 'one\ntwo' } }));
  expect(conflict).toMatchObject({ ok: false, error: { code: 'JOB_IDEMPOTENCY_CONFLICT' } });
});

test('#1227 fresh package sign-off asks refuse JOB_REQUEST_INVALID and page submissions refuse JOB_ACT_KIND_DISABLED while historical act@2 plan bounds stay', async () => {
  const f = await fixture(), publication = await f.publish(), page = await f.display(publication);
  const verdictAsk = seedHistoricalVerdictAsk(f.session, publication.publicationId, { kind: 'review-verdict', stage: 'rig-review' });
  for (const stage of ['plan-approved', 'rigging-interview', 'post-interview']) {
    const asked = await (await f.call({ ...f.base(), verb: 'ask', expectedGeneration: f.session.status().generation,
      idempotencyKey: 'refused-' + stage, publicationId: publication.publicationId, subject: { kind: 'signoff', stage } })).json();
    expect(asked).toMatchObject({ ok: false, error: { code: 'JOB_REQUEST_INVALID', message: 'Unknown job verb: ask' } });
    const submitted = await f.ports.commitUIAct(f.session.jobId, f.uiRequest({ ...page, askId: verdictAsk.askId,
      expectedGeneration: f.session.status().generation, submissionId: stage, kind: 'signoff',
      value: { stage, decision: 'approved', words: '' } }));
    expect(submitted).toMatchObject({ ok: false, error: { code: 'JOB_ACT_KIND_DISABLED' } });
    const historical = commentsAct();
    historical.kind = 'signoff';
    historical.value = { stage, decision: 'approved', comments: [] };
    expect(parseCommentsAct(historical).source.plan?.steps).toEqual([{ id: 'step-one', hash: '1'.repeat(64) }]);
    expect(() => parseCommentsAct({ ...historical, source: { ...historical.source, plan: null } })).toThrow('JOB_ACT_INVALID');
  }
  const missing = f.getContext();
  f.setContext({ ...missing, plan: null });
  const newer = await f.publish();
  for (const stage of ['plan-approved', 'rigging-interview', 'post-interview']) {
    const response = await (await f.call({ ...f.base(), verb: 'ask', expectedGeneration: f.session.status().generation,
      idempotencyKey: 'missing-' + stage, publicationId: newer.publicationId, subject: { kind: 'signoff', stage } })).json();
    expect(response.error).toEqual({code: 'JOB_REQUEST_INVALID', message: 'Unknown job verb: ask'});
  }
});

test('#1230 fresh package interview-picks asks refuse JOB_REQUEST_INVALID and submissions refuse JOB_ACT_KIND_DISABLED while historical picks acts decode byte-identically', async () => {
  const f = await fixture(), publication = await f.publish(), page = await f.display(publication);
  const asked = await (await f.call({ ...f.base(), verb: 'ask', expectedGeneration: f.session.status().generation,
    idempotencyKey: 'refused-picks', publicationId: publication.publicationId,
    subject: { kind: 'interview-picks', questionId: 'question-one', setId: 'set-one' } })).json();
  expect(asked).toMatchObject({ ok: false, error: { code: 'JOB_REQUEST_INVALID', message: 'Unknown job verb: ask' } });
  const verdictAsk = seedHistoricalVerdictAsk(f.session, publication.publicationId, { kind: 'review-verdict', stage: 'rig-review' });
  const value = { questionId: 'question-one', selections: [{ itemId: 'item-one', optionId: 'value-one', otherText: null }], note: '원문' };
  const submitted = await f.ports.commitUIAct(f.session.jobId, f.uiRequest({ ...page, askId: verdictAsk.askId,
    expectedGeneration: f.session.status().generation, submissionId: 'refused-picks', kind: 'interview-picks', value }));
  expect(submitted).toMatchObject({ ok: false, error: { code: 'JOB_ACT_KIND_DISABLED' } });
  // Stored bytes in the removed writer's key order (questionId, selections, note, comments).
  const bytes = JSON.stringify(parseCommentsAct(packagePicksCommentsAct()));
  expect(JSON.parse(bytes).value).toMatchObject({ questionId: 'question-one', note: '  Survey note\r\n' });
  expect(JSON.stringify(parseCommentsAct(JSON.parse(bytes)))).toBe(bytes);
});

test('#794 / #1227 package direction signoff still parses on publish and historical acts while fresh asks and submissions refuse', async () => {
  const f = await fixture(), context = f.getContext();
  f.setContext({...context, plan: null, subjects: [{kind: 'signoff', stage: 'direction-review'}]});
  const publication = await f.publish(), page = await f.display(publication);
  expect(publication.source.plan).toBeNull();
  const asked = await (await f.call({...f.base(), verb: 'ask', expectedGeneration: f.session.status().generation,
    idempotencyKey: 'direction-signoff-ask', publicationId: publication.publicationId, subject: {kind: 'signoff', stage: 'direction-review'}})).json();
  expect(asked).toMatchObject({ok: false, error: {code: 'JOB_REQUEST_INVALID', message: 'Unknown job verb: ask'}});
  const saved = await f.ports.commitUIAct(f.session.jobId, f.uiRequest({...page, askId: '00000000-0000-4000-8000-000000000001',
    expectedGeneration: f.session.status().generation, submissionId: 'direction-signoff', kind: 'signoff',
    value: {stage: 'direction-review', decision: 'approved', words: '  Original direction approval\n'}}));
  expect(saved).toMatchObject({ok: false, error: {code: 'JOB_ACT_KIND_DISABLED'}});

  // A pre-existing act@6 package signoff is independent of the new record allowlist and still parses byte-identically.
  const historical = {...commentsAct(), kind: 'signoff',
    value: {stage: 'direction-review', decision: 'approved', comments: [{text: '  Original direction approval\n'}]}};
  historical.source.plan = null;
  const historicalBytes = JSON.stringify(historical);
  expect(JSON.stringify(parseCommentsAct(JSON.parse(historicalBytes)))).toBe(historicalBytes);
});

test('#800 / #1227 package interview signoff still parses on publish and historical acts while fresh asks and submissions refuse', async () => {
  const f = await fixture(), context = f.getContext();
  f.setContext({...context, plan: null, subjects: [{kind: 'signoff', stage: 'interview'}]});
  const publication = await f.publish(), page = await f.display(publication);
  expect(publication.source.plan).toBeNull();
  const asked = await (await f.call({...f.base(), verb: 'ask', expectedGeneration: f.session.status().generation,
    idempotencyKey: 'interview-signoff-ask', publicationId: publication.publicationId, subject: {kind: 'signoff', stage: 'interview'}})).json();
  expect(asked).toMatchObject({ok: false, error: {code: 'JOB_REQUEST_INVALID', message: 'Unknown job verb: ask'}});
  const saved = await f.ports.commitUIAct(f.session.jobId, f.uiRequest({...page, askId: '00000000-0000-4000-8000-000000000002',
    expectedGeneration: f.session.status().generation, submissionId: 'interview-signoff', kind: 'signoff',
    value: {stage: 'interview', decision: 'approved', words: '  Original interview approval\n'}}));
  expect(saved).toMatchObject({ok: false, error: {code: 'JOB_ACT_KIND_DISABLED'}});

  // A pre-existing act@6 package signoff is independent of the new record allowlist and still parses byte-identically.
  const historical = {...commentsAct(), kind: 'signoff',
    value: {stage: 'interview', decision: 'approved', comments: [{text: '  Original interview approval\n'}]}};
  historical.source.plan = null;
  const historicalBytes = JSON.stringify(historical);
  expect(JSON.stringify(parseCommentsAct(JSON.parse(historicalBytes)))).toBe(historicalBytes);
});
