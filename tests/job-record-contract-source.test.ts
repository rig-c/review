import { createHash } from 'node:crypto';
import { expect, test } from 'bun:test';
import {
  assertEqualRecordContexts,
  buildRecordSource,
  isRecordSource,
  parseRecordPublishedContext,
  parseRecordResult,
  parseRecordSource,
  recordInstanceKey,
  recordSourceDigest,
  serializeRecordSourceDigestPayload,
  validateRecordAskSubject,
} from '../src/job-api.ts';
import {
  type OptionContext,
  type OptionSource,
  type PlanContext,
  type PlanSource,
  type RecordOptionResult,
  type SourceV3,
} from '../src/job-contract.ts';
import {
  sha,
  recordIdentity,
  optionSelection,
  planSelection,
  optionFile,
  inputFileA,
  inputFileB,
  closureFiles,
  sealedParts,
} from './helpers/job-record-contract-fixture.ts';

test('CP1 parseRecordPublishedContext requires exact six keys (including A1 parts), removes CP0 kind, and enforces closure/subject invariants', () => {
  const validOptionContext: OptionContext = {
    label: '프로젝트 인터뷰 — 한글🙂',
    parts: sealedParts,
    inputs: [inputFileA, inputFileB],
    files: closureFiles,
    plan: null,
    subjects: [{ kind: 'interview-picks', questionId: optionSelection.questionId, setId: optionSelection.setId }],
  };
  const parsedOptionContext = parseRecordPublishedContext(validOptionContext, optionSelection, recordIdentity);
  expect(parsedOptionContext).toEqual(validOptionContext);
  expect(Object.keys(parsedOptionContext)).toEqual(['label', 'parts', 'inputs', 'files', 'plan', 'subjects']);
  expect(Object.keys(parsedOptionContext.parts)).toEqual(['name', 'version', 'integrity']);

  const validPlanContext: PlanContext = {
    label: '프로젝트 플랜 — 한글🙂',
    parts: sealedParts,
    inputs: [inputFileA, inputFileB],
    files: [inputFileB, inputFileA, recordIdentity],
    plan: {
      steps: [
        { id: 'step-2', hash: sha('2') },
        { id: 'step-1', hash: sha('1') },
      ],
    },
    subjects: [
      { kind: 'checkpoint', checkpointId: 'step-1' },
      { kind: 'signoff', stage: 'plan-approved' },
    ],
  };
  expect(parseRecordPublishedContext(validPlanContext, planSelection, recordIdentity)).toEqual(validPlanContext);

  // Former five-key context without parts or malformed parts refuses JOB_SOURCE_MISMATCH
  const { parts: _omittedParts, ...fiveKeyOptionContext } = validOptionContext;
  expect(() =>
    parseRecordPublishedContext(fiveKeyOptionContext, optionSelection, recordIdentity),
  ).toThrow('JOB_SOURCE_MISMATCH');
  expect(() =>
    parseRecordPublishedContext(
      { ...validOptionContext, parts: { ...sealedParts, extra: '1' } },
      optionSelection,
      recordIdentity,
    ),
  ).toThrow('JOB_SOURCE_MISMATCH');
  expect(() =>
    parseRecordPublishedContext(
      { ...validOptionContext, parts: { ...sealedParts, integrity: '' } },
      optionSelection,
      recordIdentity,
    ),
  ).toThrow('JOB_SOURCE_MISMATCH');

  // Inspection-only plan with empty subjects is allowed
  const inspectOnlyPlan: PlanContext = {
    ...validPlanContext,
    subjects: [],
  };
  expect(parseRecordPublishedContext(inspectOnlyPlan, planSelection, recordIdentity)).toEqual(inspectOnlyPlan);

  // Equal normalized contexts pass; any difference between inventory and retained fails JOB_SOURCE_MISMATCH
  expect(() =>
    assertEqualRecordContexts(
      parseRecordPublishedContext(validPlanContext, planSelection, recordIdentity),
      parseRecordPublishedContext(structuredClone(validPlanContext), planSelection, recordIdentity),
    ),
  ).not.toThrow();
  expect(() =>
    assertEqualRecordContexts(validPlanContext, { ...validPlanContext, label: 'Changed' }),
  ).toThrow('JOB_SOURCE_MISMATCH');
  expect(() =>
    assertEqualRecordContexts(validPlanContext, {
      ...validPlanContext,
      parts: { ...sealedParts, version: '2.25.2' },
    }),
  ).toThrow('JOB_SOURCE_MISMATCH');
  expect(() =>
    assertEqualRecordContexts(validPlanContext, {
      ...validPlanContext,
      parts: { ...sealedParts, integrity: 'sha512-different-integrity' },
    }),
  ).toThrow('JOB_SOURCE_MISMATCH');

  // Old CP0 kind field on context is rejected
  expect(() =>
    parseRecordPublishedContext(
      { ...validOptionContext, kind: 'option-set' },
      optionSelection,
      recordIdentity,
    ),
  ).toThrow('JOB_SOURCE_MISMATCH');

  // Mismatched OptionContext.subjects[0] questionId/setId or non-null plan refuses JOB_SOURCE_MISMATCH
  expect(() =>
    parseRecordPublishedContext(
      {
        ...validOptionContext,
        subjects: [{ kind: 'interview-picks', questionId: 'other_q', setId: optionSelection.setId }],
      },
      optionSelection,
      recordIdentity,
    ),
  ).toThrow('JOB_SOURCE_MISMATCH');
  expect(() =>
    parseRecordPublishedContext(
      { ...validOptionContext, plan: { steps: [{ id: 's1', hash: sha('1') }] } },
      optionSelection,
      recordIdentity,
    ),
  ).toThrow('JOB_SOURCE_MISMATCH');

  // Unsorted or duplicate closure files refuse JOB_SOURCE_MISMATCH
  expect(() =>
    parseRecordPublishedContext(
      {
        ...validPlanContext,
        files: [recordIdentity, inputFileB, inputFileA],
      },
      planSelection,
      recordIdentity,
    ),
  ).toThrow('JOB_SOURCE_MISMATCH');
  expect(() =>
    parseRecordPublishedContext(
      {
        ...validPlanContext,
        files: [inputFileB, inputFileB, inputFileA, recordIdentity],
      },
      planSelection,
      recordIdentity,
    ),
  ).toThrow('JOB_SOURCE_MISMATCH');

  // Duplicate step IDs, unknown checkpoint step ID, duplicate subjects, orcheckpoint with planStepId refuse
  expect(() =>
    parseRecordPublishedContext(
      {
        ...validPlanContext,
        plan: {
          steps: [
            { id: 'step-1', hash: sha('1') },
            { id: 'step-1', hash: sha('2') },
          ],
        },
      },
      planSelection,
      recordIdentity,
    ),
  ).toThrow('JOB_SOURCE_MISMATCH');
  expect(() =>
    parseRecordPublishedContext(
      {
        ...validPlanContext,
        subjects: [{ kind: 'checkpoint', checkpointId: 'missing-step' }],
      },
      planSelection,
      recordIdentity,
    ),
  ).toThrow('JOB_SOURCE_MISMATCH');
  expect(() =>
    parseRecordPublishedContext(
      {
        ...validPlanContext,
        subjects: [
          { kind: 'signoff', stage: 'plan-approved' },
          { kind: 'signoff', stage: 'plan-approved' },
        ],
      },
      planSelection,
      recordIdentity,
    ),
  ).toThrow('JOB_SOURCE_MISMATCH');
  expect(() =>
    parseRecordPublishedContext(
      {
        ...validPlanContext,
        subjects: [{ kind: 'checkpoint', checkpointId: 'step-1', planStepId: 'step-1' } as unknown as PlanContext['subjects'][number]],
      },
      planSelection,
      recordIdentity,
    ),
  ).toThrow('JOB_SOURCE_MISMATCH');
});

test('CP1 public digest, instance key and RecordSource enforce exact key order, Unicode preservation, and hash/closure matching', () => {
  const optionContext: OptionContext = {
    label: '옵션 세트 e\u0301 vs \u00e9',
    parts: sealedParts,
    inputs: [inputFileA, inputFileB],
    files: closureFiles,
    plan: null,
    subjects: [{ kind: 'interview-picks', questionId: optionSelection.questionId, setId: optionSelection.setId }],
  };
  const optionSource: OptionSource = buildRecordSource({
    record: recordIdentity,
    selection: optionSelection,
    context: optionContext,
    optionSetFile: optionFile,
  });

  // Verify exact top-level and nested key order in serialized digest payload
  const reversedDigestInput = {
    files: closureFiles.map(f => ({ sha256: f.sha256, path: f.path })),
    subjects: [{ setId: optionSelection.setId, questionId: optionSelection.questionId, kind: 'interview-picks' as const }],
    plan: null,
    optionSetFile: { sha256: optionFile.sha256, path: optionFile.path },
    optionSet: { sha256: optionFile.sha256, id: optionSelection.setId },
    inputs: [
      { sha256: inputFileA.sha256, path: inputFileA.path },
      { sha256: inputFileB.sha256, path: inputFileB.path },
    ],
    selection: { setId: optionSelection.setId, questionId: optionSelection.questionId, kind: 'option-set' as const },
    record: { sha256: recordIdentity.sha256, path: 'project.json' as const },
  };
  const serializedOption = serializeRecordSourceDigestPayload(reversedDigestInput);
  const parsedDigestObj = JSON.parse(serializedOption);
  expect(Object.keys(parsedDigestObj)).toEqual([
    'schema',
    'record',
    'selection',
    'inputs',
    'optionSet',
    'optionSetFile',
    'plan',
    'subjects',
    'files',
  ]);
  expect(Object.keys(parsedDigestObj.record)).toEqual(['path', 'sha256']);
  expect(Object.keys(parsedDigestObj.selection)).toEqual(['kind', 'questionId', 'setId']);
  expect(Object.keys(parsedDigestObj.optionSet)).toEqual(['id', 'sha256']);
  expect(Object.keys(parsedDigestObj.optionSetFile)).toEqual(['path', 'sha256']);
  expect(Object.keys(parsedDigestObj.subjects[0])).toEqual(['kind', 'questionId', 'setId']);
  expect(Object.keys(parsedDigestObj.files[0])).toEqual(['path', 'sha256']);

  const expectedOptionHash = createHash('sha256').update(serializedOption, 'utf8').digest('hex');
  expect(recordSourceDigest(reversedDigestInput)).toBe(expectedOptionHash);
  expect(optionSource.sourceHash).toBe(expectedOptionHash);
  expect(optionSource.projectHash).toBe(recordIdentity.sha256);
  expect(isRecordSource(optionSource)).toBe(true);
  expect(parseRecordSource(optionSource)).toEqual(optionSource);

  const planContext: PlanContext = {
    label: '플랜 컨텍스트',
    parts: sealedParts,
    inputs: [inputFileA, inputFileB],
    files: [inputFileB, inputFileA, recordIdentity],
    plan: {
      steps: [
        { id: 'step_z', hash: sha('9') },
        { id: 'step_a', hash: sha('8') },
      ],
    },
    subjects: [
      { kind: 'checkpoint', checkpointId: 'step_z' },
      { kind: 'signoff', stage: 'rigging-interview' },
    ],
  };
  const planSource: PlanSource = buildRecordSource({
    record: recordIdentity,
    selection: planSelection,
    context: planContext,
  });
  const serializedPlan = serializeRecordSourceDigestPayload(planSource);
  const parsedPlanDigestObj = JSON.parse(serializedPlan);
  expect(Object.keys(parsedPlanDigestObj.selection)).toEqual(['kind']);
  expect(parsedPlanDigestObj.optionSet).toBeNull();
  expect(parsedPlanDigestObj.optionSetFile).toBeNull();
  expect(Object.keys(parsedPlanDigestObj.plan)).toEqual(['steps']);
  expect(Object.keys(parsedPlanDigestObj.plan.steps[0])).toEqual(['id', 'hash']);
  expect(Object.keys(parsedPlanDigestObj.subjects[0])).toEqual(['kind', 'checkpointId']);
  expect(Object.keys(parsedPlanDigestObj.subjects[1])).toEqual(['kind', 'stage']);
  expect(planSource.sourceHash).toBe(createHash('sha256').update(serializedPlan, 'utf8').digest('hex'));
  expect(parseRecordSource(planSource)).toEqual(planSource);

  // Unicode code units are preserved without normalization and array order affects the digest
  const nfcSelection: RecordOptionResult = { kind: 'option-set', questionId: 'q_\u00e9', setId: 'set_1' };
  const nfdSelection: RecordOptionResult = { kind: 'option-set', questionId: 'q_e\u0301', setId: 'set_1' };
  // Wait: jobId restricts to ASCII [A-Za-z0-9._-], while paths in files/inputs/optionSetFile can carry Unicode!
  expect(() => parseRecordResult(nfcSelection)).toThrow('JOB_REQUEST_INVALID');
  expect(() => parseRecordResult(nfdSelection)).toThrow('JOB_REQUEST_INVALID');

  const nfcFile = { path: 'inputs/참고_\u00e9.png', sha256: sha('e') };
  const nfdFile = { path: 'inputs/참고_e\u0301.png', sha256: sha('e') };
  const nfcDigest = recordSourceDigest({
    ...planSource,
    inputs: [nfcFile],
    files: [nfcFile, recordIdentity],
  });
  const nfdDigest = recordSourceDigest({
    ...planSource,
    inputs: [nfdFile],
    files: [nfdFile, recordIdentity],
  });
  expect(nfcDigest).not.toBe(nfdDigest);

  // Reordering inputs or plan.steps changes the digest
  const reorderedInputsDigest = recordSourceDigest({
    ...planSource,
    inputs: [inputFileB, inputFileA],
  });
  expect(reorderedInputsDigest).not.toBe(planSource.sourceHash);

  const reorderedStepsDigest = recordSourceDigest({
    ...planSource,
    plan: {
      steps: [
        { id: 'step_a', hash: sha('8') },
        { id: 'step_z', hash: sha('9') },
      ],
    },
  });
  expect(reorderedStepsDigest).not.toBe(planSource.sourceHash);

  // Instance key uses exact key order {schema, fingerprint, sourceHash} and accepts raw string fingerprints (long, Unicode, opaque, empty)
  for (const fp of [
    sha('f'),
    'fp-' + 'a'.repeat(256),
    'fp-한글-🧪-' + 'x'.repeat(200),
    'opaque\tfp\nline2\u0000 ',
    '',
  ]) {
    const expectedInstanceKey = createHash('sha256')
      .update(
        JSON.stringify({
          schema: 'rig-review-job-record-instance/1',
          fingerprint: fp,
          sourceHash: planSource.sourceHash,
        }),
        'utf8',
      )
      .digest('hex');
    expect(recordInstanceKey(fp, planSource.sourceHash)).toBe(expectedInstanceKey);
  }
  expect(() => recordInstanceKey(null, planSource.sourceHash)).toThrow('JOB_REQUEST_INVALID');
  expect(() => recordInstanceKey(123, planSource.sourceHash)).toThrow('JOB_REQUEST_INVALID');

  // Structural source mismatches refuse JOB_SOURCE_MISMATCH
  expect(() => parseRecordSource({ ...optionSource, sourceHash: sha('0') })).toThrow('JOB_SOURCE_MISMATCH');
  expect(() => parseRecordSource({ ...optionSource, projectHash: sha('0') })).toThrow('JOB_SOURCE_MISMATCH');
  expect(() =>
    parseRecordSource({
      ...optionSource,
      optionSet: { id: 'wrong_set', sha256: optionFile.sha256 },
    }),
  ).toThrow('JOB_SOURCE_MISMATCH');
  expect(() =>
    parseRecordSource({
      ...optionSource,
      optionSet: { id: optionSelection.setId, sha256: sha('9') },
    }),
  ).toThrow('JOB_SOURCE_MISMATCH');
  expect(() =>
    parseRecordSource({
      ...optionSource,
      package: { id: 'pkg', revision: '1' },
    }),
  ).toThrow('JOB_SOURCE_MISMATCH');

  const sourceUnionCheck: readonly SourceV3[] = [optionSource, planSource];
  expect(sourceUnionCheck).toHaveLength(2);

  // Ask validation against RecordSource
  expect(
    validateRecordAskSubject(
      { kind: 'interview-picks', questionId: optionSelection.questionId, setId: optionSelection.setId },
      optionSource,
    ),
  ).toEqual({
    kind: 'interview-picks',
    questionId: optionSelection.questionId,
    setId: optionSelection.setId,
  });
  expect(() =>
    validateRecordAskSubject({ kind: 'checkpoint', checkpointId: 'step_z' }, optionSource),
  ).toThrow('JOB_ASK_INVALID');
  expect(validateRecordAskSubject({ kind: 'checkpoint', checkpointId: 'step_z' }, planSource)).toEqual({
    kind: 'checkpoint',
    checkpointId: 'step_z',
  });
  expect(() =>
    validateRecordAskSubject({ kind: 'checkpoint', checkpointId: 'step_a' }, planSource),
  ).toThrow('JOB_ASK_INVALID');
});
