import { expect, test } from 'bun:test';
import {
  assertJobApiSchema,
  jobApiSchemaForMode,
  parseJobRequest,
  parseJobSubject,
  parseProjectRecord,
  parsePublishResultV3,
  parseRecordFreeze,
  parseRecordResult,
  parseRecordSubject,
  stripPackageResultKind,
} from '../src/job-api.ts';
import { parseJobRequestV3 } from './helpers/job-api-fixture.ts';
import {
  JOB_ACT_SCHEMA,
  JOB_API_SCHEMA,
  JOB_API_V3_SCHEMA,
  JOB_CAPABILITIES,
  JOB_CAPABILITIES_V3,
  JOB_PUBLICATION_MODES,
  JOB_RECORD_ACT_SCHEMA,
  JOB_RECORD_INSTANCE_SCHEMA,
  JOB_RECORD_READER_ID,
  JOB_RECORD_SOURCE_SCHEMA,
  JOB_RIG_REVIEW_ACT_SCHEMA,
  type PublishRequestV3,
} from '../src/job-contract.ts';
import {
  sha,
  recordIdentity,
  optionSelection,
  planSelection,
} from './helpers/job-record-contract-fixture.ts';

test('CP1 schema constants and capabilities preserve API@2 defaults alongside opt-in API@3 / act@4', () => {
  expect(JOB_API_SCHEMA).toBe('rig-review/job-api@2');
  expect(JOB_ACT_SCHEMA).toBe('rig-review/act@2');
  expect(JOB_RIG_REVIEW_ACT_SCHEMA).toBe('rig-review/act@3');
  expect(JOB_API_V3_SCHEMA).toBe('rig-review/job-api@3');
  expect(JOB_RECORD_ACT_SCHEMA).toBe('rig-review/act@4');
  expect(JOB_RECORD_READER_ID).toBe('rig-create/publication-reader/2');
  expect(JOB_RECORD_SOURCE_SCHEMA).toBe('rig-review-job-record-source/1');
  expect(JOB_RECORD_INSTANCE_SCHEMA).toBe('rig-review-job-record-instance/1');
  expect(JOB_PUBLICATION_MODES).toEqual(['package-only', 'record-and-package']);
  expect(JOB_CAPABILITIES).toEqual({});
  expect(JOB_CAPABILITIES_V3).toEqual({
    recordPublication: true,
    recordActSchema: 'rig-review/act@4',
    progress: true,
  });
  expect(jobApiSchemaForMode()).toBe(JOB_API_SCHEMA);
  expect(jobApiSchemaForMode('package-only')).toBe(JOB_API_SCHEMA);
  expect(jobApiSchemaForMode('record-and-package')).toBe(JOB_API_V3_SCHEMA);
  expect(() => assertJobApiSchema(JOB_API_SCHEMA)).not.toThrow();
  expect(() => assertJobApiSchema(JOB_API_V3_SCHEMA)).toThrow('JOB_API_SCHEMA_MISMATCH');
  expect(() => assertJobApiSchema(JOB_API_V3_SCHEMA, JOB_API_V3_SCHEMA)).not.toThrow();
  expect(() => assertJobApiSchema(JOB_API_V3_SCHEMA, 'record-and-package')).not.toThrow();
  expect(() => assertJobApiSchema(JOB_API_SCHEMA, 'record-and-package')).toThrow('JOB_API_SCHEMA_MISMATCH');
});

test('CP1 API@2 parseJobRequest default remains closed and refuses API@3 schemas or tagged results', () => {
  const v2Publish = {
    schema: JOB_API_SCHEMA,
    jobId: 'job-1',
    requestId: 'req-1',
    verb: 'publish' as const,
    expectedGeneration: 0,
    idempotencyKey: 'key-1',
    result: { path: 'out/pkg', selector: { kind: 'rig' as const, version: 1 } },
    freeze: { kind: 'producer-held' as const, holdId: 'hold-1', record: recordIdentity },
  };
  expect(parseJobRequest(v2Publish)).toEqual(v2Publish);
  expect(parseJobRequest(v2Publish, 'package-only')).toEqual(v2Publish);

  expect(() => parseJobRequest({ ...v2Publish, schema: JOB_API_V3_SCHEMA })).toThrow('JOB_API_SCHEMA_MISMATCH');
  expect(() =>
    parseJobRequest({
      ...v2Publish,
      result: { kind: 'package', path: 'out/pkg', selector: null },
    }),
  ).toThrow('JOB_REQUEST_INVALID');
  expect(() =>
    parseJobRequest({
      ...v2Publish,
      result: optionSelection,
    }),
  ).toThrow('JOB_REQUEST_INVALID');
  expect(() =>
    parseJobRequest({
      ...v2Publish,
      result: planSelection,
    }),
  ).toThrow('JOB_REQUEST_INVALID');

  // Legacy package/API@2 subject parser still permits explicit planStepId alias and arbitrary signoff stage ID.
  expect(parseJobSubject({ kind: 'checkpoint', checkpointId: 'cp-1', planStepId: 'step-1' })).toEqual({
    kind: 'checkpoint',
    checkpointId: 'cp-1',
    planStepId: 'step-1',
  });
  expect(parseJobSubject({ kind: 'signoff', stage: 'custom-legacy-stage' })).toEqual({
    kind: 'signoff',
    stage: 'custom-legacy-stage',
  });
});

test('CP1 opt-in API@3 request parser validates discriminated package and record publish requests and freeze rules', () => {
  const base = {
    schema: JOB_API_V3_SCHEMA,
    jobId: 'job-v3',
    requestId: 'req-v3',
    expectedGeneration: 2,
    idempotencyKey: 'idem-v3',
  };

  const pkgPublish: PublishRequestV3 = {
    ...base,
    verb: 'publish',
    result: { kind: 'package', path: 'out/pkg', selector: { kind: 'post', version: 2, rigVersion: 1 } },
    freeze: { kind: 'producer-held', holdId: 'hold-pkg', record: null },
  };
  expect(parseJobRequest(pkgPublish, JOB_API_V3_SCHEMA)).toEqual(pkgPublish);
  expect(parseJobRequest(pkgPublish, 'record-and-package')).toEqual(pkgPublish);
  expect(parseJobRequestV3(pkgPublish)).toEqual(pkgPublish);
  expect(stripPackageResultKind(pkgPublish.result)).toEqual({
    path: 'out/pkg',
    selector: { kind: 'post', version: 2, rigVersion: 1 },
  });

  const optionPublish: PublishRequestV3 = {
    ...base,
    verb: 'publish',
    result: optionSelection,
    freeze: { kind: 'producer-held', holdId: 'hold-opt', record: recordIdentity },
  };
  expect(parseJobRequestV3(optionPublish)).toEqual(optionPublish);

  const planPublish: PublishRequestV3 = {
    ...base,
    verb: 'publish',
    result: planSelection,
    freeze: { kind: 'producer-held', holdId: 'hold-plan', record: recordIdentity },
  };
  expect(parseJobRequestV3(planPublish)).toEqual(planPublish);

  expect(
    parseJobRequestV3({
      schema: JOB_API_V3_SCHEMA,
      jobId: 'job-v3',
      requestId: 'req-next',
      verb: 'next',
      after: null,
      waitMs: 0,
    }),
  ).toEqual({
    schema: JOB_API_V3_SCHEMA,
    jobId: 'job-v3',
    requestId: 'req-next',
    verb: 'next',
    after: null,
    waitMs: 0,
  });

  expect(
    parseJobRequestV3({
      schema: JOB_API_V3_SCHEMA,
      jobId: 'job-v3',
      requestId: 'req-fetch',
      verb: 'fetch-act',
      actId: 'act-1',
    }),
  ).toEqual({
    schema: JOB_API_V3_SCHEMA,
    jobId: 'job-v3',
    requestId: 'req-fetch',
    verb: 'fetch-act',
    actId: 'act-1',
  });

  // Schema mismatch in V3 mode
  expect(() => parseJobRequestV3({ ...planPublish, schema: JOB_API_SCHEMA })).toThrow('JOB_API_SCHEMA_MISMATCH');

  // Untagged or mixed result shapes refuse JOB_REQUEST_INVALID
  expect(() =>
    parseJobRequestV3({
      ...planPublish,
      result: { path: 'out/pkg', selector: null },
    }),
  ).toThrow('JOB_REQUEST_INVALID');
  expect(() =>
    parsePublishResultV3({ kind: 'plan', path: 'out/pkg' }),
  ).toThrow('JOB_REQUEST_INVALID');
  expect(() =>
    parsePublishResultV3({ kind: 'option-set', questionId: 'q1', setId: 's1', selector: null }),
  ).toThrow('JOB_REQUEST_INVALID');
  expect(() =>
    parsePublishResultV3({ kind: 'package', path: 'out/pkg' }),
  ).toThrow('JOB_REQUEST_INVALID');
  expect(() => parseRecordResult({ kind: 'package', path: 'out/pkg', selector: null })).toThrow('JOB_REQUEST_INVALID');

  // Record freeze must be producer-held with non-null project.json record
  expect(() =>
    parseJobRequestV3({
      ...planPublish,
      freeze: { kind: 'producer-held', holdId: 'hold-plan', record: null },
    }),
  ).toThrow('JOB_FREEZE_REQUIRED');
  expect(() =>
    parseJobRequestV3({
      ...optionPublish,
      freeze: {
        kind: 'producer-held',
        holdId: 'hold-opt',
        record: { path: 'other-record.json', sha256: sha('a') },
      },
    }),
  ).toThrow('JOB_FREEZE_REQUIRED');
  expect(() =>
    parseRecordFreeze({
      kind: 'none',
      holdId: 'hold-opt',
      record: recordIdentity,
    }),
  ).toThrow('JOB_FREEZE_REQUIRED');
  expect(() => parseProjectRecord({ path: 'other.json', sha256: sha('a') })).toThrow('JOB_FREEZE_REQUIRED');
});

test('CP1 parseRecordSubject enforces canonical step-ID checkpoint wire shape and five signoff stages', () => {
  expect(parseRecordSubject({ kind: 'interview-picks', questionId: 'q_1', setId: 'set_1' })).toEqual({
    kind: 'interview-picks',
    questionId: 'q_1',
    setId: 'set_1',
  });
  expect(parseRecordSubject({ kind: 'checkpoint', checkpointId: 'step_rig_1' })).toEqual({
    kind: 'checkpoint',
    checkpointId: 'step_rig_1',
  });
  for (const stage of ['plan-approved', 'rigging-interview', 'post-interview', 'direction-review', 'interview'] as const) {
    expect(parseRecordSubject({ kind: 'signoff', stage })).toEqual({ kind: 'signoff', stage });
  }

  // Rejects alias planStepId and Create writer target {stage, checkpoint} wire keys
  expect(() =>
    parseRecordSubject({ kind: 'checkpoint', checkpointId: 'step_rig_1', planStepId: 'step_rig_1' }),
  ).toThrow('JOB_REQUEST_INVALID');
  expect(() =>
    parseRecordSubject({ kind: 'checkpoint', stage: 'rigging-interview', checkpoint: 'step_rig_1' }),
  ).toThrow('JOB_REQUEST_INVALID');
  expect(() =>
    parseRecordSubject({ stage: 'rigging-interview', checkpoint: 'step_rig_1' }),
  ).toThrow('JOB_REQUEST_INVALID');

  // Rejects non-CP1 signoff stages, package-only subjects, and reserved act kinds
  expect(() => parseRecordSubject({ kind: 'signoff', stage: 'unknown-stage' })).toThrow('JOB_ASK_INVALID');
  expect(() => parseRecordSubject({ kind: 'parts-verdict', draftId: 'draft-1' })).toThrow('JOB_ASK_INVALID');
  expect(() => parseRecordSubject({ kind: 'review-verdict', stage: 'rig-review' })).toThrow('JOB_ASK_INVALID');
  expect(() => parseRecordSubject({ kind: 'mesh-edit' })).toThrow('JOB_ACT_KIND_DISABLED');
  expect(() => parseRecordSubject({ kind: 'described-correction' })).toThrow('JOB_ACT_KIND_DISABLED');
});
