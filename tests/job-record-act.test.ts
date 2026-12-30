import { expect, test } from 'bun:test';
import { JOB_API_V3_SCHEMA, JOB_RECORD_ACT_SCHEMA } from '../src/job-contract.ts';
import { parseRecordAct, buildRecordSource, createJobHostPorts } from '../src/job-api.ts';
import { parseCommentsAct, projectComments } from '../src/job-host.ts';
import commentsLegacy from './fixtures/comments-contract-legacy.json';
import { createSyntheticOptionRecordWorkspace, createSyntheticPlanRecordWorkspace, createSyntheticRecordReader } from './helpers/job-record-fixture.ts';
import { seedHistoricalCheckpointAct, seedHistoricalCheckpointAsk } from './helpers/historical-checkpoint-act.ts';
import { JobSession } from '../src/job-session.ts';
import { useRecordActTempDirs } from './helpers/job-record-act-fixture.ts';

const makeTempDir = useRecordActTempDirs();

test('#1229 fresh record checkpoint asks refuse JOB_REQUEST_INVALID, fresh submissions refuse JOB_ACT_KIND_DISABLED, and stored act@4 replays byte-for-byte', async () => {
  const workRoot = makeTempDir('review-1229-plan-root-');
  const stateRoot = makeTempDir('review-1229-plan-state-');
  const ws = createSyntheticPlanRecordWorkspace(workRoot);
  const { reader } = createSyntheticRecordReader({ onPlan: () => structuredClone(ws.context) });
  const session = new JobSession({
    root: workRoot,
    stateDir: stateRoot,
    fingerprint: 'a'.repeat(64),
    reviewer: { id: 'synthetic-owner', role: 'owner' },
    publicationMode: 'record-and-package',
    readRecordPublished: reader,
  });
  try {
    const origin = 'http://127.0.0.1:19129';
    const ports = createJobHostPorts(session, origin);
    const agent = session.hostCredentials().agent;
    const ui = session.hostCredentials().ui;
    const call = async (body: object) => (await ports.handleJobApi(new Request(origin + `/jobs/${session.jobId}/api`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + agent },
      body: JSON.stringify({ schema: JOB_API_V3_SCHEMA, jobId: session.jobId, requestId: 'req-1229', ...body }),
    }))).json();
    const uiPost = (body: object) => new Request(origin + `/jobs/${session.jobId}/ui/acts`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json', 'X-Review-Capability': ui },
      body: JSON.stringify(body),
    });

    const pubRes = await call({
      verb: 'publish',
      expectedGeneration: 0,
      idempotencyKey: 'pub-1229',
      result: ws.result,
      freeze: { kind: 'producer-held', holdId: 'hold-1229', record: ws.record },
    });
    expect(pubRes.ok).toBe(true);
    const publicationId = pubRes.value.publicationId as string;
    expect(pubRes.value.source.subjects).toContainEqual({ kind: 'checkpoint', checkpointId: 'step_layout' });

    const askRes = await call({
      verb: 'ask',
      expectedGeneration: session.status().generation,
      idempotencyKey: 'ask-1229',
      publicationId,
      subject: { kind: 'checkpoint', checkpointId: 'step_layout' },
    });
    expect(askRes).toMatchObject({ ok: false, error: { code: 'JOB_REQUEST_INVALID', message: 'Unknown job verb: ask' } });

    const batchRes = await call({
      verb: 'ask-batch',
      expectedGeneration: session.status().generation,
      idempotencyKey: 'batch-1229',
      publicationId,
      subjects: [{ kind: 'checkpoint', checkpointId: 'step_layout' }],
    });
    expect(batchRes).toMatchObject({ ok: false, error: { code: 'JOB_REQUEST_INVALID', message: 'Unknown job verb: ask-batch' } });

    const ackRes = await ports.ackDisplayed(session.jobId, new Request(origin + `/jobs/${session.jobId}/ui/displayed`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json', 'X-Review-Capability': ui },
      body: JSON.stringify({ publicationId, pageId: 'page-1229', sourceHash: pubRes.value.source.sourceHash }),
    }));
    expect(ackRes.ok).toBe(true);
    if (!ackRes.ok) throw new Error(ackRes.error.code);
    const displayedNonce = ackRes.value.displayedNonce;

    const legacyAsk = seedHistoricalCheckpointAsk(session, publicationId, { kind: 'checkpoint', checkpointId: 'step_layout' });
    const freshSubmit = await ports.commitUIAct(session.jobId, uiPost({
      publicationId,
      askId: legacyAsk.askId,
      pageId: 'page-1229',
      displayedNonce,
      expectedGeneration: session.status().generation,
      submissionId: 'fresh-rec-cp',
      kind: 'checkpoint',
      value: { checkpointId: 'step_layout', outcome: 'pass', words: '' },
    }));
    expect(freshSubmit).toMatchObject({ ok: false, error: { code: 'JOB_ACT_KIND_DISABLED' } });

    const replayGeneration = session.status().generation;
    const stored = seedHistoricalCheckpointAct(session, {
      publicationId,
      pageId: 'page-1229',
      displayedNonce,
      expectedGeneration: replayGeneration,
      submissionId: 'replay-rec-cp',
      checkpointId: 'step_layout',
      value: { checkpointId: 'step_layout', outcome: 'fail', words: '  Needs repair  ' },
    });
    expect(stored.schema).toBe(JOB_RECORD_ACT_SCHEMA);
    const replayBody = {
      publicationId,
      askId: stored.askId,
      pageId: 'page-1229',
      displayedNonce,
      expectedGeneration: replayGeneration,
      submissionId: 'replay-rec-cp',
      kind: 'checkpoint',
      value: { checkpointId: 'step_layout', outcome: 'fail', words: '  Needs repair  ' },
    };
    const replayed = await ports.commitUIAct(session.jobId, uiPost(replayBody));
    expect(replayed).toEqual({ ok: true, value: stored });
    expect(session.readActExport(stored.actId, false).toString()).toBe(JSON.stringify(stored));
  } finally {
    session.dispose();
  }
});

test('#646 record-plan @6 reuses declared checkpoint/signoff/reopen subjects and refuses option-set sources', () => {
  const root = makeTempDir('646-record-plan-'), workspace = createSyntheticPlanRecordWorkspace(root, {subjects: [
    {kind: 'checkpoint', checkpointId: 'step_layout'}, {kind: 'signoff', stage: 'plan-approved'}, {kind: 'reopen', stage: 'plan-approved'},
  ]});
  const source = buildRecordSource({record: workspace.record, selection: workspace.result, context: workspace.context});
  const old = JSON.parse(commentsLegacy.records['@4'].raw);
  for (const subject of source.subjects) {
    const value = subject.kind === 'checkpoint' ? {checkpointId: subject.checkpointId, planStepId: subject.checkpointId, outcome: 'pass', comments: [{text: 'Review plan'}]} :
      {stage: subject.stage, ...(subject.kind === 'signoff' ? {decision: 'approved'} : {}), comments: [{text: 'Review plan'}]};
    const parsed = parseCommentsAct({...old, schema: 'rig-review/act@6', source, kind: subject.kind, value});
    expect(parsed.source).toEqual(source);
    expect(projectComments(parsed.value.comments)).toBe('[general]\nReview plan');
  }
  const options = createSyntheticOptionRecordWorkspace(makeTempDir('646-record-options-'));
  const optionSource = buildRecordSource({record: options.record, selection: options.result, context: options.context, optionSetFile: options.optionSetFile});
  expect(() => parseCommentsAct({...old, schema: 'rig-review/act@6', source: optionSource,
    kind: 'signoff', value: {stage: 'plan-approved', decision: 'approved', comments: []}})).toThrow('JOB_ACT_INVALID');
});

test('#646 act@6 decodes record picks using the existing option-set binding', () => {
  const options = createSyntheticOptionRecordWorkspace(makeTempDir('646-record-picks-'));
  const source = buildRecordSource({record: options.record, selection: options.result, context: options.context, optionSetFile: options.optionSetFile});
  const old = JSON.parse(commentsLegacy.records['@4'].raw);
  const input = {...old, schema: 'rig-review/act@6', kind: 'interview-picks', source, value: {
    questionId: options.result.questionId, selections: [], note: '원문', comments: [{text: '  Keep this\n', anchor: {name: 'reference.png'}}],
  }};
  const historical = parseRecordAct({...input, schema: JOB_RECORD_ACT_SCHEMA, value: {
    questionId: input.value.questionId, selections: input.value.selections, note: input.value.note,
  }});
  expect(JSON.stringify(parseCommentsAct(input))).toBe(JSON.stringify({
    ...historical, schema: 'rig-review/act@6', value: input.value,
  }));
  expect(() => parseCommentsAct({...input, value: {...input.value, questionId: 'wrong-question'}})).toThrow('JOB_ACT_INVALID');
});
