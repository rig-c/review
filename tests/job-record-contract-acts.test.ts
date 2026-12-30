import { realpathSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'bun:test';
import { JobSession } from '../src/job-session.ts';
import {
  createJobHostPorts,
  buildRecordSource,
  parseRecordAct,
  validateRecordAskSubject,
} from '../src/job-api.ts';
import {
  createSyntheticPlanRecordWorkspace,
  createSyntheticRecordReader,
} from './helpers/job-record-fixture.ts';
import { JOB_RECORD_ACT_SCHEMA as HOST_JOB_RECORD_ACT_SCHEMA } from '@rig-c/review/job-host';
import {
  JOB_ACT_SCHEMA,
  JOB_API_V3_SCHEMA,
  JOB_RECORD_ACT_SCHEMA,
  type ActV3,
  type RecordAct,
} from '../src/job-contract.ts';
import {
  sha,
  recordIdentity,
  optionSelection,
  planSelection,
  optionFile,
  inputFileA,
  sealedParts,
} from './helpers/job-record-contract-fixture.ts';

test('CP1 RecordAct (rig-review/act@4) validates interview-picks, checkpoint and signoff acts and refuses malformed variants', () => {
  const optionSource = buildRecordSource({
    record: recordIdentity,
    selection: optionSelection,
    context: {
      label: 'Interview',
      parts: sealedParts,
      inputs: [inputFileA],
      files: [optionFile, inputFileA, recordIdentity],
      plan: null,
      subjects: [{ kind: 'interview-picks', questionId: optionSelection.questionId, setId: optionSelection.setId }],
    },
    optionSetFile: optionFile,
  });

  const planSource = buildRecordSource({
    record: recordIdentity,
    selection: planSelection,
    context: {
      label: 'Plan',
      parts: sealedParts,
      inputs: [inputFileA],
      files: [inputFileA, recordIdentity],
      plan: { steps: [{ id: 'step-1', hash: sha('1') }] },
      subjects: [
        { kind: 'checkpoint', checkpointId: 'step-1' },
        { kind: 'signoff', stage: 'post-interview' },
      ],
    },
  });

  const baseEnvelope = {
    schema: JOB_RECORD_ACT_SCHEMA,
    actId: 'act-record-1',
    jobId: 'job-record-1',
    askId: 'ask-record-1',
    publicationId: 'pub-record-1',
    authority: {
      actor: 'human' as const,
      channel: 'review-ui' as const,
      reviewer: { id: 'reviewer-1', role: 'owner' as const },
    },
    at: '2026-11-08T14:30:00.000Z',
  };

  const picksAct: RecordAct = {
    ...baseEnvelope,
    kind: 'interview-picks',
    source: optionSource,
    value: {
      questionId: optionSelection.questionId,
      selections: [
        { itemId: 'ask_1', optionId: 'opt_a', otherText: null },
        { itemId: 'ask_2', optionId: 'opt_other', otherText: '직접 입력한 의견 🙂' },
      ],
      note: ' \n원문 노트 그대로\t ',
    },
  };
  expect(parseRecordAct(picksAct)).toEqual(picksAct);
  // #1048 HQ ruling 3: optional additive `words`, checked as checkpoint and signoff words are; unknown keys still refuse.
  const picksWithWords: RecordAct = {...picksAct, value: {...picksAct.value,
    words: '[["rig-review-comment/1","setup","reference","inputs/reference.png","' + 'a'.repeat(64) + '",80,60,0,0]]\nFix this\n\n[general]\nAlso this'}};
  expect(parseRecordAct(picksWithWords)).toEqual(picksWithWords);
  expect('words' in parseRecordAct(picksAct).value).toBe(false);
  for (const words of [42, null, ['x'], 'x'.repeat(10_001)]) {
    expect(() => parseRecordAct({...picksAct, value: {...picksAct.value, words}})).toThrow('JOB_ACT_INVALID');
  }
  expect(() => parseRecordAct({...picksAct, value: {...picksAct.value, comments: 'x'}})).toThrow('JOB_ACT_INVALID');

  for (const outcome of ['pass', 'fail'] as const) {
    const checkpointAct: RecordAct = {
      ...baseEnvelope,
      kind: 'checkpoint',
      source: planSource,
      value: {
        checkpointId: 'step-1',
        planStepId: 'step-1',
        outcome,
        words: '',
      },
    };
    expect(parseRecordAct(checkpointAct)).toEqual(checkpointAct);
  }

  const signoffAct: RecordAct = {
    ...baseEnvelope,
    kind: 'signoff',
    source: planSource,
    value: {
      stage: 'post-interview',
      decision: 'approved',
      words: '   ',
    },
  };
  expect(parseRecordAct(signoffAct)).toEqual(signoffAct);

  const actUnionCheck: readonly ActV3[] = [picksAct, signoffAct];
  expect(actUnionCheck).toHaveLength(2);

  // Rejects mismatched checkpointId !== planStepId on RecordAct
  expect(() =>
    parseRecordAct({
      ...baseEnvelope,
      kind: 'checkpoint',
      source: planSource,
      value: {
        checkpointId: 'step-1',
        planStepId: 'alias-not-allowed',
        outcome: 'pass',
        words: '',
      },
    }),
  ).toThrow('JOB_ACT_INVALID');

  // Rejects wrong schema, attached still, wrong source branch, or non-CP1 signoff stage
  expect(() => parseRecordAct({ ...signoffAct, schema: JOB_ACT_SCHEMA })).toThrow('JOB_ACT_INVALID');
  expect(() => parseRecordAct({ ...signoffAct, still: { path: 'x.png', sha256: sha('1'), camera: 'fixed', frame: 'setup' } })).toThrow(
    'JOB_ACT_INVALID',
  );
  expect(() =>
    parseRecordAct({
      ...picksAct,
      source: planSource,
    }),
  ).toThrow('JOB_ACT_INVALID');
  expect(() =>
    parseRecordAct({
      ...signoffAct,
      value: { stage: 'custom-stage', decision: 'approved', words: '' },
    }),
  ).toThrow('JOB_ACT_INVALID');

  // Bootstrap human authority accepts any non-empty reviewer.id (long, Unicode, opaque) while keeping ID domains 128 ASCII
  for (const reviewerId of [
    'reviewer-' + 'r'.repeat(200),
    '리뷰어-유니코드-🧪-' + '가'.repeat(140),
    ' opaque\treviewer\nid\u0000 ',
  ]) {
    const actWithOpaqueReviewer: RecordAct = {
      ...signoffAct,
      authority: {
        actor: 'human',
        channel: 'review-ui',
        reviewer: { id: reviewerId, role: 'delegate' },
      },
    };
    expect(parseRecordAct(actWithOpaqueReviewer)).toEqual(actWithOpaqueReviewer);
  }
  expect(() =>
    parseRecordAct({
      ...signoffAct,
      authority: {
        actor: 'human',
        channel: 'review-ui',
        reviewer: { id: '', role: 'owner' },
      },
    }),
  ).toThrow('JOB_ACT_INVALID');
  expect(() =>
    parseRecordAct({
      ...signoffAct,
      authority: {
        actor: 'human',
        channel: 'review-ui',
        reviewer: { id: 42, role: 'owner' },
      },
    }),
  ).toThrow('JOB_ACT_INVALID');
  expect(() =>
    parseRecordAct({
      ...signoffAct,
      actId: 'act-' + 'x'.repeat(125),
    }),
  ).toThrow('JOB_ACT_INVALID');
});

// Review-side synthetic reader only; no installed Create consumer conformance claim.
test('#800 / #1227 all five record signoffs still parse on publications and historical acts while fresh asks and submissions refuse', async () => {
  const scratch = await mkdtemp(join(realpathSync(tmpdir()), 'review-direction-signoff-'));
  const root = join(scratch, 'input');
  await mkdir(root);
  const stages = ['plan-approved', 'rigging-interview', 'post-interview', 'direction-review', 'interview'] as const;
  const workspace = createSyntheticPlanRecordWorkspace(root, {
    subjects: stages.map(stage => ({kind: 'signoff', stage})),
  });
  const emptyPlanSource = buildRecordSource({record: workspace.record, selection: workspace.result,
    context: {...workspace.context, plan: {steps: []}, subjects: []}});
  const undeclaredSource = buildRecordSource({record: workspace.record, selection: workspace.result,
    context: {...workspace.context, subjects: []}});
  const reader = createSyntheticRecordReader({onPlan: () => workspace.context});
  const session = new JobSession({root, stateDir: join(scratch, 'state'), fingerprint: 'a'.repeat(64),
    reviewer: {id: 'synthetic-owner', role: 'owner'}, publicationMode: 'record-and-package', readRecordPublished: reader.reader});
  const origin = 'http://127.0.0.1:19484', ports = createJobHostPorts(session, origin), credentials = session.hostCredentials();
  let sequence = 0;
  const call = (body: object, token = credentials.agent, accept?: string) => ports.handleJobApi(new Request(origin + `/jobs/${session.jobId}/api`, {
    method: 'POST', headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + token, ...(accept ? {Accept: accept} : {})},
    body: JSON.stringify({schema: JOB_API_V3_SCHEMA, jobId: session.jobId, requestId: 'request-' + (++sequence), ...body}),
  }));
  try {
    const published = await (await call({verb: 'publish', expectedGeneration: 0, idempotencyKey: 'publish',
      result: workspace.result, freeze: {kind: 'producer-held', holdId: 'synthetic', record: workspace.record}})).json();
    expect(published.ok).toBe(true);
    const publication = published.value;
    expect(publication.source.subjects).toEqual(stages.map(stage => ({kind: 'signoff', stage})));
    const unknown = await (await call({verb: 'ask', expectedGeneration: session.status().generation, idempotencyKey: 'unknown',
      publicationId: publication.publicationId, subject: {kind: 'signoff', stage: 'unknown-stage'}})).json();
    expect(unknown).toMatchObject({ok: false, error: {code: 'JOB_REQUEST_INVALID', message: 'Unknown job verb: ask'}});
    for (const stage of stages) {
      const askedRes = await call({verb: 'ask', expectedGeneration: session.status().generation, idempotencyKey: stage,
        publicationId: publication.publicationId, subject: {kind: 'signoff', stage}});
      expect(askedRes.status).toBe(400);
      expect(await askedRes.json()).toMatchObject({ok: false, error: {code: 'JOB_REQUEST_INVALID', message: 'Unknown job verb: ask'}});
      const receipt = await ports.ackDisplayed(session.jobId, new Request(origin + `/jobs/${session.jobId}/ui/displayed`, {
        method: 'POST', headers: {'Content-Type': 'application/json', Origin: origin, 'X-Review-Capability': credentials.ui},
        body: JSON.stringify({publicationId: publication.publicationId, pageId: stage, sourceHash: publication.source.sourceHash}),
      }));
      expect(receipt.ok).toBe(true);
      if (!receipt.ok) throw new Error(receipt.error.code);
      const value = {stage, decision: 'approved' as const, words: '  Original approval · 원문\n'};
      const committed = await ports.commitUIAct(session.jobId, new Request(origin + `/jobs/${session.jobId}/ui/acts`, {
        method: 'POST', headers: {'Content-Type': 'application/json', Origin: origin, 'X-Review-Capability': credentials.ui},
        body: JSON.stringify({kind: 'signoff', publicationId: publication.publicationId, askId: '00000000-0000-4000-8000-000000000001',
          pageId: stage, displayedNonce: receipt.value.displayedNonce, expectedGeneration: session.status().generation, submissionId: stage, value}),
      }));
      expect(committed).toEqual({ok: false, error: {code: 'JOB_ACT_KIND_DISABLED', message: 'JOB_ACT_KIND_DISABLED'}});
      const storedAct = {
        schema: HOST_JOB_RECORD_ACT_SCHEMA,
        actId: `act-${stage}`,
        jobId: session.jobId,
        askId: `ask-${stage}`,
        publicationId: publication.publicationId,
        kind: 'signoff' as const,
        authority: {actor: 'human' as const, channel: 'review-ui' as const, reviewer: {id: 'synthetic-owner', role: 'owner' as const}},
        at: '2026-11-25T00:00:00.000Z',
        source: publication.source,
        value,
      };
      const act = parseRecordAct(storedAct), source = act.source;
      expect(JSON.stringify(act)).toBe(JSON.stringify(storedAct));
      if (source.subject !== 'plan') throw new Error('Expected plan-bound signoff');
      expect(act.source.projectHash).toBe(workspace.record.sha256);
      expect(act.source.selection).toEqual({kind: 'plan'});
      expect('selector' in act.source).toBe(false);
      expect(() => parseRecordAct({...act, value: {...value, stage: 'unknown-stage'}})).toThrow('JOB_ACT_INVALID');
      expect(() => parseRecordAct({...act, source: emptyPlanSource})).toThrow('JOB_ACT_INVALID');
      expect(() => validateRecordAskSubject({kind: 'signoff', stage}, emptyPlanSource)).toThrow('JOB_ASK_INVALID');
      expect(() => parseRecordAct({...act, source: undeclaredSource})).toThrow('JOB_ACT_INVALID');
    }
    expect(await readFile(join(root, 'project.json'), 'utf8')).toBe(await readFile(join(session.retainedSourceV3(publication.publicationId).root.path, 'project.json'), 'utf8'));
  } finally {session.dispose(); await rm(scratch, {recursive: true, force: true});}
});
