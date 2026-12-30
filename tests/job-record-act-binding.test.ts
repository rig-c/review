import { describe, expect, test } from 'bun:test';
import { type JobReviewerBinding, type JobUISubmission, type RecordSubject } from '../src/job-contract.ts';
import { bindJobRecordAsk, prepareJobRecordAct } from '../src/job-act.ts';
import { captureJobRoot, prepareJobRecordSource } from '../src/job-source.ts';
import { createSyntheticOptionRecordWorkspace, createSyntheticPlanRecordWorkspace, createSyntheticRecordReader } from './helpers/job-record-fixture.ts';
import { buildPendingRecordAsk, useRecordActTempDirs } from './helpers/job-record-act-fixture.ts';

const makeTempDir = useRecordActTempDirs();

describe('Review #561 model-free record ask binding and act@4 preparation (SYNTHETIC reader fixtures)', () => {
  test('[SYNTHETIC] binds declared record asks and refuses undeclared, ineligible, disabled, or aliased subjects', async () => {
    const optWorkRoot = makeTempDir('review-561-act-opt-root-');
    const planWorkRoot = makeTempDir('review-561-act-plan-root-');
    const stateRoot = makeTempDir('review-561-act-state-');

    const optFixture = createSyntheticOptionRecordWorkspace(optWorkRoot);
    const planFixture = createSyntheticPlanRecordWorkspace(planWorkRoot);
    const { reader } = createSyntheticRecordReader({
      onOption: () => structuredClone(optFixture.context),
      onPlan: () => structuredClone(planFixture.context),
    });

    const optRetained = await prepareJobRecordSource({
      root: captureJobRoot(optWorkRoot),
      stateRoot,
      fingerprint: 'fp-opt',
      request: {
        freeze: { kind: 'producer-held', holdId: 'hold_opt', record: optFixture.record },
        result: optFixture.result,
      },
      readRecordPublished: reader,
    });

    const planRetained = await prepareJobRecordSource({
      root: captureJobRoot(planWorkRoot),
      stateRoot,
      fingerprint: 'fp-plan',
      request: {
        freeze: { kind: 'producer-held', holdId: 'hold_plan', record: planFixture.record },
        result: planFixture.result,
      },
      readRecordPublished: reader,
    });

    // #1230: a declared picks subject still parses on the source but refuses a fresh ask
    expect(optRetained.source.subjects).toContainEqual({ kind: 'interview-picks', questionId: 'rig_type', setId: 'set_rig_type_01' });
    expect(() =>
      bindJobRecordAsk({ kind: 'interview-picks', questionId: 'rig_type', setId: 'set_rig_type_01' }, optRetained),
    ).toThrow(expect.objectContaining({ code: 'JOB_ASK_INVALID' }));

    // Refuses wrong questionId/setId or plan/package subjects on option-set source
    expect(() =>
      bindJobRecordAsk({ kind: 'interview-picks', questionId: 'other_q', setId: 'set_rig_type_01' }, optRetained),
    ).toThrow(expect.objectContaining({ code: 'JOB_ASK_INVALID' }));
    expect(() =>
      bindJobRecordAsk({ kind: 'checkpoint', checkpointId: 'step_layout' }, optRetained),
    ).toThrow(expect.objectContaining({ code: 'JOB_ASK_INVALID' }));
    expect(() =>
      bindJobRecordAsk({ kind: 'signoff', stage: 'plan-approved' }, optRetained),
    ).toThrow(expect.objectContaining({ code: 'JOB_ASK_INVALID' }));
    expect(() =>
      bindJobRecordAsk({ kind: 'parts-verdict', draftId: 'draft_1' }, optRetained),
    ).toThrow(expect.objectContaining({ code: 'JOB_ASK_INVALID' }));
    expect(() =>
      bindJobRecordAsk({ kind: 'review-verdict', stage: 'rig-review' }, optRetained),
    ).toThrow(expect.objectContaining({ code: 'JOB_ASK_INVALID' }));
    expect(() =>
      bindJobRecordAsk({ kind: 'mesh-edit' }, optRetained),
    ).toThrow(expect.objectContaining({ code: 'JOB_ACT_KIND_DISABLED' }));

    // Declared checkpoints (#1229) and signoffs (#1227) still parse on the source, while the historical binders refuse JOB_ASK_INVALID
    expect(planRetained.source.subjects).toContainEqual({ kind: 'checkpoint', checkpointId: 'step_layout' });
    expect(() => bindJobRecordAsk({ kind: 'checkpoint', checkpointId: 'step_layout' }, planRetained)).toThrow(
      expect.objectContaining({ code: 'JOB_ASK_INVALID' }),
    );
    for (const stage of ['plan-approved', 'rigging-interview', 'post-interview'] as const) {
      expect(planRetained.source.subjects).toContainEqual({ kind: 'signoff', stage });
      expect(() => bindJobRecordAsk({ kind: 'signoff', stage }, planRetained)).toThrow(
        expect.objectContaining({ code: 'JOB_ASK_INVALID' }),
      );
    }

    // Refuses checkpoint planStepId alias and non-record signoff stages
    expect(() =>
      bindJobRecordAsk(
        { kind: 'checkpoint', checkpointId: 'step_layout', planStepId: 'step_layout' },
        planRetained,
      ),
    ).toThrow(expect.objectContaining({ code: 'JOB_REQUEST_INVALID' }));
    expect(() =>
      bindJobRecordAsk({ kind: 'checkpoint', checkpointId: 'undeclared_step' }, planRetained),
    ).toThrow(expect.objectContaining({ code: 'JOB_ASK_INVALID' }));
    expect(() =>
      bindJobRecordAsk({ kind: 'signoff', stage: 'parts-review' }, planRetained),
    ).toThrow(expect.objectContaining({ code: 'JOB_ASK_INVALID' }));
    expect(() =>
      bindJobRecordAsk({ kind: 'interview-picks', questionId: 'rig_type', setId: 'set_rig_type_01' }, planRetained),
    ).toThrow(expect.objectContaining({ code: 'JOB_ASK_INVALID' }));

    // Empty plan inspection source refuses signoff and checkpoint asks with JOB_ASK_INVALID
    const emptyPlanWorkRoot = makeTempDir('review-561-act-empty-plan-root-');
    const emptyPlanFixture = createSyntheticPlanRecordWorkspace(emptyPlanWorkRoot, {
      steps: [],
      subjects: [],
    });
    const emptyPlanReader = createSyntheticRecordReader({
      onPlan: () => structuredClone(emptyPlanFixture.context),
    });
    const emptyPlanRetained = await prepareJobRecordSource({
      root: captureJobRoot(emptyPlanWorkRoot),
      stateRoot,
      fingerprint: 'fp-empty-plan',
      request: {
        freeze: { kind: 'producer-held', holdId: 'hold_empty_plan', record: emptyPlanFixture.record },
        result: emptyPlanFixture.result,
      },
      readRecordPublished: emptyPlanReader.reader,
    });
    expect(() =>
      bindJobRecordAsk({ kind: 'signoff', stage: 'plan-approved' }, emptyPlanRetained),
    ).toThrow(expect.objectContaining({ code: 'JOB_ASK_INVALID' }));
    expect(() =>
      bindJobRecordAsk({ kind: 'checkpoint', checkpointId: 'step_layout' }, emptyPlanRetained),
    ).toThrow(expect.objectContaining({ code: 'JOB_ASK_INVALID' }));
  });

  test('[SYNTHETIC] refuses capture/still, extra submission authority/source fields, retired record ask kinds, and invalid comment-act reviewer bindings', async () => {
    const { finalizeCommentOnlyAct } = await import('../src/job-act.ts');
    const workRoot = makeTempDir('review-561-guards-root-');
    const stateRoot = makeTempDir('review-561-guards-state-');
    // #1229 / #1230: all record ask kinds are retired; prepareJobRecordAct still rejects envelope injections first and then JOB_ACT_KIND_DISABLED, while finalizeCommentOnlyAct enforces reviewer and carrier guards on live record acts.
    const fixture = createSyntheticOptionRecordWorkspace(workRoot);
    const { reader } = createSyntheticRecordReader({
      onOption: () => structuredClone(fixture.context),
    });

    const retained = await prepareJobRecordSource({
      root: captureJobRoot(workRoot),
      stateRoot,
      fingerprint: 'fp-guards',
      request: {
        freeze: { kind: 'producer-held', holdId: 'hold_guards', record: fixture.record },
        result: fixture.result,
      },
      readRecordPublished: reader,
    });

    const subject: RecordSubject = { kind: 'interview-picks', questionId: 'rig_type', setId: 'set_rig_type_01' };
    expect(() => bindJobRecordAsk(subject, retained)).toThrow(expect.objectContaining({ code: 'JOB_ASK_INVALID' }));
    const ask = buildPendingRecordAsk('pub_1', 'ask_1', subject, retained.source);
    const baseSubmission: JobUISubmission = {
      publicationId: 'pub_1',
      askId: 'ask_1',
      pageId: 'page_1',
      displayedNonce: 'nonce_1',
      expectedGeneration: 1,
      submissionId: 'sub_1',
      kind: 'interview-picks',
      value: {
        questionId: 'rig_type',
        selections: [
          { itemId: 'topology', optionId: 'biped_std', otherText: null },
          { itemId: 'detail_level', optionId: 'density_high', otherText: null },
        ],
        note: 'ok',
      },
    };
    const validReviewer: JobReviewerBinding = { id: 'rev_1', role: 'owner' };

    // Rejects capture or still or injected authority/source on submission before kind refusal
    expect(() =>
      prepareJobRecordAct({
        jobId: 'job_1',
        submission: { ...baseSubmission, capture: {} as never },
        ask,
        retained,
        reviewer: validReviewer,
      }),
    ).toThrow(expect.objectContaining({ code: 'JOB_REQUEST_INVALID' }));

    expect(() =>
      prepareJobRecordAct({
        jobId: 'job_1',
        submission: baseSubmission,
        ask,
        retained,
        reviewer: validReviewer,
        still: { path: 'a.png', sha256: '0'.repeat(64), camera: 'fixed', frame: 'setup' },
      }),
    ).toThrow(expect.objectContaining({ code: 'JOB_REQUEST_INVALID' }));

    expect(() =>
      prepareJobRecordAct({
        jobId: 'job_1',
        submission: { ...baseSubmission, authority: { actor: 'human' } } as unknown as JobUISubmission,
        ask,
        retained,
        reviewer: validReviewer,
      }),
    ).toThrow(expect.objectContaining({ code: 'JOB_REQUEST_INVALID' }));

    expect(() =>
      prepareJobRecordAct({
        jobId: 'job_1',
        submission: { ...baseSubmission, source: retained.source } as unknown as JobUISubmission,
        ask,
        retained,
        reviewer: validReviewer,
      }),
    ).toThrow(expect.objectContaining({ code: 'JOB_REQUEST_INVALID' }));

    // Retired record ask kinds refuse with JOB_ACT_KIND_DISABLED
    for (const disabledKind of ['interview-picks', 'checkpoint', 'signoff'] as const) {
      expect(() =>
        prepareJobRecordAct({
          jobId: 'job_1',
          submission: { ...baseSubmission, kind: disabledKind } as unknown as import('../src/job-contract.ts').UISubmissionV3,
          ask,
          retained,
          reviewer: validReviewer,
        }),
      ).toThrow(expect.objectContaining({ code: 'JOB_ACT_KIND_DISABLED' }));
    }

    // Live record comment-only acts reject invalid reviewer bindings and model carriers
    const commentSubmission: Extract<import('../src/job-contract.ts').UISubmissionV3, { kind: 'comments' }> = {
      publicationId: 'pub_1',
      pageId: 'page_1',
      displayedNonce: 'nonce_1',
      expectedGeneration: 1,
      submissionId: 'sub_comments_1',
      kind: 'comments',
      value: { comments: [{ text: 'ok' }] },
    };
    expect(() =>
      finalizeCommentOnlyAct({
        jobId: 'job_1',
        submission: commentSubmission,
        retained,
        reviewer: { id: '', role: 'owner' },
      }),
    ).toThrow(expect.objectContaining({ code: 'JOB_AUTHORITY_REFUSED' }));

    expect(() =>
      finalizeCommentOnlyAct({
        jobId: 'job_1',
        submission: commentSubmission,
        retained,
        reviewer: { id: 'rev_1', role: 'admin' as unknown as 'owner' },
      }),
    ).toThrow(expect.objectContaining({ code: 'JOB_AUTHORITY_REFUSED' }));

    expect(() =>
      finalizeCommentOnlyAct({
        jobId: 'job_1',
        submission: { ...commentSubmission, value: { comments: [{ text: 'ok' }], carriers: [] } },
        retained,
        reviewer: validReviewer,
      }),
    ).toThrow(expect.objectContaining({ code: 'JOB_ACT_INVALID' }));
  });
});
