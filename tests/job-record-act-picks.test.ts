import { describe, expect, test } from 'bun:test';
import { readdirSync } from 'node:fs';
import { JOB_RECORD_ACT_SCHEMA, type JobReviewerBinding, type JobUISubmission, type RecordSubject } from '../src/job-contract.ts';
import { parseRecordAct, parseRecordSource, jobHash } from '../src/job-api.ts';
import { parseCommentsAct, projectComments } from '../src/job-host.ts';
import { prepareJobRecordAct } from '../src/job-act.ts';
import { assertRetainedSnapshotIntact, captureJobRoot, prepareJobRecordSource } from '../src/job-source.ts';
import { createSyntheticOptionRecordWorkspace, createSyntheticRecordReader } from './helpers/job-record-fixture.ts';
import { buildPendingRecordAsk, useRecordActTempDirs } from './helpers/job-record-act-fixture.ts';

const makeTempDir = useRecordActTempDirs();

/** #1048: JSON bytes of the synthetic interview-picks act below, as 285a59f's writer emitted them. */
const PICKS_ACT_SHA256_285A59F = 'a7840d56090451e06143b4c5496e43338de57d387a255849ccb282f1776162e1';

describe('Review #561 model-free record ask binding and act@4 preparation (SYNTHETIC reader fixtures)', () => {
  test('[SYNTHETIC] #1230 refuses interview-picks record submissions JOB_ACT_KIND_DISABLED with zero disk writes while historical act@4 picks bytes decode', async () => {
    const workRoot = makeTempDir('review-561-picks-root-');
    const stateRoot = makeTempDir('review-561-picks-state-');
    const fixture = createSyntheticOptionRecordWorkspace(workRoot);
    const { reader } = createSyntheticRecordReader({
      onOption: () => structuredClone(fixture.context),
    });

    const retained = await prepareJobRecordSource({
      root: captureJobRoot(workRoot),
      stateRoot,
      fingerprint: 'fp-picks',
      request: {
        freeze: { kind: 'producer-held', holdId: 'hold_picks', record: fixture.record },
        result: fixture.result,
      },
      readRecordPublished: reader,
    });

    const subject: RecordSubject = {
      kind: 'interview-picks',
      questionId: 'rig_type',
      setId: 'set_rig_type_01',
    };
    // A pending picks ask stored by an earlier Review, bound to the retained source as the removed binder did.
    const boundSource = parseRecordSource(retained.source);
    const ask = buildPendingRecordAsk('pub_opt_1', 'ask_opt_1', subject, boundSource);

    const reviewer: JobReviewerBinding = {
      id: 'reviewer-owner-\u0007-' + 'r'.repeat(180),
      role: 'owner',
    };
    const verbatimNote = '   \n\t  한국어 노트 & English   🚀  ';
    const verbatimOther = '  custom quadruped-biped hybrid  ';
    const submission: JobUISubmission = {
      publicationId: 'pub_opt_1',
      askId: 'ask_opt_1',
      pageId: 'page_1',
      displayedNonce: 'nonce_1',
      expectedGeneration: 1,
      submissionId: 'sub_1',
      kind: 'interview-picks',
      value: {
        questionId: 'rig_type',
        selections: [
          { itemId: 'topology', optionId: 'topology_other', otherText: verbatimOther },
          { itemId: 'detail_level', optionId: 'density_high', otherText: null },
        ],
        note: verbatimNote,
      },
    };

    const beforeSubmission = structuredClone(submission);
    const beforeAsk = structuredClone(ask);
    const beforeRetained = structuredClone(retained);
    const workEntriesBefore = readdirSync(workRoot);

    expect(() =>
      prepareJobRecordAct({
        jobId: 'job_1', submission, ask, retained, reviewer, actId: 'act_picks_1', at: '2026-11-08T12:00:00.000Z',
      }),
    ).toThrow(expect.objectContaining({ code: 'JOB_ACT_KIND_DISABLED' }));
    // The act@4 picks bytes 285a59f's writer emitted for this submission still decode byte-identically.
    const survey = { questionId: 'rig_type', selections: submission.value.selections, note: verbatimNote };
    const historical = {
      schema: JOB_RECORD_ACT_SCHEMA, actId: 'act_picks_1', jobId: 'job_1', askId: 'ask_opt_1', publicationId: 'pub_opt_1',
      kind: 'interview-picks', authority: { actor: 'human', channel: 'review-ui', reviewer }, at: '2026-11-08T12:00:00.000Z',
      source: boundSource, value: survey,
    };
    const bytes = JSON.stringify(historical);
    expect(jobHash(bytes)).toBe(PICKS_ACT_SHA256_285A59F);
    expect(JSON.stringify(parseRecordAct(JSON.parse(bytes)))).toBe(bytes);
    const words = projectComments([{text: 'general'}]);
    const historicalWords = {...historical, value: {...survey, words}};
    expect(JSON.stringify(parseRecordAct(historicalWords))).toBe(JSON.stringify(historicalWords));
    // And the act@6 form the writer emitted before the refusal.
    const act6 = {...historical, schema: 'rig-review/act@6', value: {...survey, comments: []}};
    expect(JSON.stringify(parseCommentsAct(act6))).toBe(JSON.stringify(act6));

    // Inputs and filesystem are completely untouched
    expect(submission).toEqual(beforeSubmission);
    expect(ask).toEqual(beforeAsk);
    expect(retained).toEqual(beforeRetained);
    expect(readdirSync(workRoot)).toEqual(workEntriesBefore);
    assertRetainedSnapshotIntact(retained.snapshotRoot, retained.seals, retained.snapshotIdentity);
  });
});
