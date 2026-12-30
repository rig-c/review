import { describe, expect, test } from 'bun:test';
import { JOB_RECORD_ACT_SCHEMA, type JobReviewerBinding, type JobUISubmission, type RecordSubject } from '../src/job-contract.ts';
import { parseRecordAct } from '../src/job-api.ts';
import { bindJobRecordAsk, prepareJobRecordAct } from '../src/job-act.ts';
import { assertRetainedSnapshotIntact, captureJobRoot, prepareJobRecordSource } from '../src/job-source.ts';
import { createSyntheticOptionRecordWorkspace, createSyntheticPlanRecordWorkspace, createSyntheticRecordReader } from './helpers/job-record-fixture.ts';
import { buildPendingRecordAsk, useRecordActTempDirs } from './helpers/job-record-act-fixture.ts';

const makeTempDir = useRecordActTempDirs();

describe('Review #561 model-free record ask binding and act@4 preparation (SYNTHETIC reader fixtures)', () => {
  test('[SYNTHETIC] refuses fresh checkpoint and signoff record submissions while historical rig-review/act@4 checkpoint and signoff acts read byte-exact', async () => {
    const workRoot = makeTempDir('review-561-plan-act-root-');
    const stateRoot = makeTempDir('review-561-plan-act-state-');
    const fixture = createSyntheticPlanRecordWorkspace(workRoot);
    const { reader } = createSyntheticRecordReader({
      onPlan: () => structuredClone(fixture.context),
    });

    const retained = await prepareJobRecordSource({
      root: captureJobRoot(workRoot),
      stateRoot,
      fingerprint: 'fp-plan-act',
      request: {
        freeze: { kind: 'producer-held', holdId: 'hold_plan_act', record: fixture.record },
        result: fixture.result,
      },
      readRecordPublished: reader,
    });

    const checkpointSubject: RecordSubject = { kind: 'checkpoint', checkpointId: 'step_layout' };
    const checkpointAsk = buildPendingRecordAsk(
      'pub_plan_1',
      'ask_cp_1',
      checkpointSubject,
      retained.source,
    );
    const reviewer: JobReviewerBinding = { id: 'reviewer_1', role: 'owner' };
    const { directionReview: _directionReview, ...actSource } = retained.source;

    for (const outcome of ['pass', 'fail'] as const) {
      const submission: JobUISubmission = {
        publicationId: 'pub_plan_1',
        askId: 'ask_cp_1',
        pageId: 'page_1',
        displayedNonce: 'nonce_1',
        expectedGeneration: 2,
        submissionId: `sub_${outcome}`,
        kind: 'checkpoint',
        value: {
          checkpointId: 'step_layout',
          outcome,
          words: outcome === 'fail' ? '   Needs joint placement adjustment   ' : '',
        },
      };
      expect(() =>
        prepareJobRecordAct({
          jobId: 'job_plan_1',
          submission,
          ask: checkpointAsk,
          retained,
          reviewer,
          actId: `act_cp_${outcome}`,
          at: '2026-11-08T12:00:00.000Z',
        }),
      ).toThrow(expect.objectContaining({ code: 'JOB_ACT_KIND_DISABLED' }));
      const storedCheckpointAct = {
        schema: JOB_RECORD_ACT_SCHEMA,
        actId: `act_cp_${outcome}`,
        jobId: 'job_plan_1',
        askId: 'ask_cp_1',
        publicationId: 'pub_plan_1',
        kind: 'checkpoint' as const,
        authority: { actor: 'human' as const, channel: 'review-ui' as const, reviewer },
        at: '2026-11-08T12:00:00.000Z',
        source: actSource,
        value: {
          checkpointId: 'step_layout',
          planStepId: 'step_layout',
          outcome,
          words: outcome === 'fail' ? '   Needs joint placement adjustment   ' : '',
        },
      };
      expect(JSON.stringify(parseRecordAct(storedCheckpointAct))).toBe(JSON.stringify(storedCheckpointAct));
    }

    // Pending outcome on stored checkpoint act refuses JOB_ACT_INVALID
    expect(() =>
      parseRecordAct({
        schema: JOB_RECORD_ACT_SCHEMA,
        actId: 'act_cp_pending',
        jobId: 'job_plan_1',
        askId: 'ask_cp_1',
        publicationId: 'pub_plan_1',
        kind: 'checkpoint',
        authority: { actor: 'human', channel: 'review-ui', reviewer },
        at: '2026-11-08T12:00:00.000Z',
        source: actSource,
        value: {
          checkpointId: 'step_layout',
          planStepId: 'step_layout',
          outcome: 'pending',
          words: '',
        },
      }),
    ).toThrow(expect.objectContaining({ code: 'JOB_ACT_INVALID' }));

    for (const stage of ['plan-approved', 'rigging-interview', 'post-interview'] as const) {
      const signoffSubject: RecordSubject = { kind: 'signoff', stage };
      const signoffAsk = buildPendingRecordAsk(
        'pub_plan_1',
        `ask_${stage}`,
        signoffSubject,
        retained.source,
      );
      expect(() =>
        prepareJobRecordAct({
          jobId: 'job_plan_1',
          submission: {
            publicationId: 'pub_plan_1',
            askId: `ask_${stage}`,
            pageId: 'page_1',
            displayedNonce: 'nonce_1',
            expectedGeneration: 2,
            submissionId: `sub_${stage}`,
            kind: 'signoff',
            value: {
              stage,
              decision: 'approved',
              words: `Approved ${stage}`,
            },
          },
          ask: signoffAsk,
          retained,
          reviewer: { id: 'delegate_reviewer', role: 'delegate' },
          actId: `act_${stage}`,
          at: '2026-11-08T12:10:00.000Z',
        }),
      ).toThrow(expect.objectContaining({ code: 'JOB_ACT_KIND_DISABLED' }));

      const { directionReview: _directionReview, ...actSource } = retained.source;
      const storedSignoffAct = {
        schema: JOB_RECORD_ACT_SCHEMA,
        actId: `act_${stage}`,
        jobId: 'job_plan_1',
        askId: `ask_${stage}`,
        publicationId: 'pub_plan_1',
        kind: 'signoff' as const,
        authority: {
          actor: 'human' as const,
          channel: 'review-ui' as const,
          reviewer: { id: 'delegate_reviewer', role: 'delegate' as const },
        },
        at: '2026-11-08T12:10:00.000Z',
        source: actSource,
        value: {
          stage,
          decision: 'approved' as const,
          words: `Approved ${stage}`,
        },
      };
      expect(JSON.stringify(parseRecordAct(storedSignoffAct))).toBe(JSON.stringify(storedSignoffAct));
    }
  });

  test('#586 / #989 refuses declared reopen asks and submissions while decoding stored rig-review/act@4 reopen acts with verbatim words', async () => {
    const workspaceRoot = makeTempDir('rig-review-rec-reopen-ws-');
    const stateRoot = makeTempDir('rig-review-rec-reopen-state-');
    const ws = createSyntheticPlanRecordWorkspace(workspaceRoot, {
      subjects: [
        { kind: 'checkpoint', checkpointId: 'step_layout' },
        { kind: 'signoff', stage: 'plan-approved' },
        { kind: 'reopen', stage: 'plan-approved' },
        { kind: 'reopen', stage: 'design-interview' },
      ],
    });
    const optWsRoot = makeTempDir('rig-review-rec-reopen-opt-ws-');
    const optWs = createSyntheticOptionRecordWorkspace(optWsRoot);
    const { reader } = createSyntheticRecordReader({
      onOption: () => structuredClone(optWs.context),
      onPlan: () => structuredClone(ws.context),
    });
    const retained = await prepareJobRecordSource({
      root: captureJobRoot(workspaceRoot),
      stateRoot,
      fingerprint: 'fp-reopen-plan',
      request: {
        freeze: { kind: 'producer-held', holdId: 'hold_reopen_plan', record: ws.record },
        result: ws.result,
      },
      readRecordPublished: reader,
    });

    const reopenSubject: RecordSubject = {
      kind: 'reopen',
      stage: 'plan-approved',
    };
    if (retained.source.subject !== 'plan') {
      throw new Error('Expected plan record source');
    }
    expect(retained.source.subjects).toContainEqual(reopenSubject);

    // #989 Bar 2: declared reopen stage refuses with JOB_ASK_INVALID
    expect(() => bindJobRecordAsk(reopenSubject, retained)).toThrow(
      expect.objectContaining({ code: 'JOB_ASK_INVALID' }),
    );

    // Undeclared reopen stage refuses with JOB_ASK_INVALID
    expect(() =>
      bindJobRecordAsk({ kind: 'reopen', stage: 'post-interview' }, retained),
    ).toThrow(expect.objectContaining({ code: 'JOB_ASK_INVALID' }));

    // Option-set retained source refuses reopen subject
    const optRetained = await prepareJobRecordSource({
      root: captureJobRoot(optWsRoot),
      stateRoot,
      fingerprint: 'fp-reopen-opt',
      request: {
        freeze: { kind: 'producer-held', holdId: 'hold_reopen_opt', record: optWs.record },
        result: optWs.result,
      },
      readRecordPublished: reader,
    });
    expect(() =>
      bindJobRecordAsk(reopenSubject, optRetained),
    ).toThrow(expect.objectContaining({ code: 'JOB_ASK_INVALID' }));

    // Decoding a stored reopen act@4 preserves empty string, whitespace-only, and non-empty words verbatim
    for (const verbatimWords of ['', '  \n\t  ', '  reopen note with surrounding spaces\n']) {
      const storedAct = {
        schema: JOB_RECORD_ACT_SCHEMA,
        actId: 'act_reopen_1',
        jobId: 'job_1',
        askId: 'ask_reopen_1',
        publicationId: 'pub_plan_reopen',
        kind: 'reopen' as const,
        authority: {
          actor: 'human' as const,
          channel: 'review-ui' as const,
          reviewer: { id: 'rev_delegate', role: 'delegate' as const },
        },
        at: '2026-11-09T09:30:00.000Z',
        source: retained.source,
        value: {
          stage: 'plan-approved',
          words: verbatimWords,
        },
      };
      expect(parseRecordAct(storedAct)).toEqual(storedAct);
    }

    assertRetainedSnapshotIntact(retained.snapshotRoot, retained.seals, retained.snapshotIdentity);
  });
});
