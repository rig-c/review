import {
  JOB_API_SCHEMA, JOB_API_V3_SCHEMA, JOB_ENABLED_ACT_KINDS, JOB_RECORD_SIGNOFF_STAGES, JOB_RESERVED_ACT_KINDS,
  type AgentRequestV3, type FetchActRequestV3, type JobAgentRequest, type JobApiSchema, type JobErrorCode,
  type JobFetchActRequest, type JobPublicationMode, type JobPublishRequest,
  type JobSelector, type JobSubject, type ProjectRecord, type PublishResultV3,
  type RecordFreeze, type RecordOptionResult, type RecordOptionSetRef, type RecordResult,
  type RecordSignoffStage, type RecordSubject,
} from './job-contract.ts';
import { JobError, jobId, jobPath, jobSha, jobText } from './job-validation.ts';
import { exactObject, jobInteger, jobObject, jobRecordListLimit, parseFileRow } from './job-api-common.ts';
import { parseRequestVerb } from './job-api-requests-verbs.ts';

export const jobWaitLimitMs = 30_000;

export function parseJobSelector(value: unknown): JobSelector | null {
  if (value === null) return null;
  const item = jobObject(value, ['kind', 'id', 'version', 'rigVersion', 'output', 'record', 'receipt', 'setSha256', 'askId', 'optionId']);
  if (item.kind === 'draft') {
    jobObject(item, ['kind', 'id']);
    return { kind: 'draft', id: jobId(item.id) };
  }
  if (item.kind === 'rig') {
    jobObject(item, ['kind', 'version']);
    const version = jobInteger(item.version);
    if (!version) throw new JobError('JOB_REQUEST_INVALID');
    return { kind: 'rig', version };
  }
  if (item.kind === 'post') {
    jobObject(item, ['kind', 'version', 'rigVersion']);
    const version = jobInteger(item.version), rigVersion = jobInteger(item.rigVersion);
    if (!version || !rigVersion) throw new JobError('JOB_REQUEST_INVALID');
    return { kind: 'post', version, rigVersion };
  }
  if (item.kind === 'current') {
    jobObject(item, ['kind', 'output', 'record']);
    if (item.output !== 'parts' && item.output !== 'rig' && item.output !== 'direction') {
      throw new JobError('JOB_REQUEST_INVALID');
    }
    return { kind: 'current', output: item.output, record: jobSha(item.record) };
  }
  if (item.kind === 'candidate') {
    const code = 'JOB_REQUEST_INVALID';
    jobObject(item, ['kind', 'receipt', 'setSha256', 'askId', 'optionId']);
    return {kind: 'candidate', receipt: parseFileRow(item.receipt, code), setSha256: jobSha(item.setSha256),
      askId: jobId(item.askId), optionId: jobId(item.optionId)};
  }
  throw new JobError('JOB_REQUEST_INVALID');
}

export function parseJobSubject(value: unknown): JobSubject {
  const item = jobObject(value, ['kind', 'questionId', 'setId', 'checkpointId', 'planStepId', 'draftId', 'stage']);
  if ((JOB_RESERVED_ACT_KINDS as readonly unknown[]).includes(item.kind)) throw new JobError('JOB_ACT_KIND_DISABLED');
  if (!(JOB_ENABLED_ACT_KINDS as readonly unknown[]).includes(item.kind)) throw new JobError('JOB_ASK_INVALID');
  switch (item.kind) {
    case 'interview-picks':
      jobObject(item, ['kind', 'questionId', 'setId']);
      return { kind: item.kind, questionId: jobId(item.questionId), setId: jobId(item.setId) };
    case 'checkpoint':
      jobObject(item, ['kind', 'checkpointId', 'planStepId']);
      return {
        kind: item.kind, checkpointId: jobId(item.checkpointId),
        ...(item.planStepId === undefined ? {} : { planStepId: jobId(item.planStepId) }),
      };
    case 'parts-verdict':
      jobObject(item, ['kind', 'draftId']);
      return { kind: item.kind, draftId: jobId(item.draftId) };
    case 'review-verdict':
      jobObject(item, ['kind', 'stage']);
      if (item.stage !== 'rig-review' && item.stage !== 'direction-review' && item.stage !== 'image-review') throw new JobError('JOB_ASK_INVALID');
      // Historical wire subjects must reach the receipt lookup before fresh asks are refused.
      return { kind: item.kind, stage: item.stage } as JobSubject;
    case 'signoff':
      jobObject(item, ['kind', 'stage']);
      return { kind: item.kind, stage: jobId(item.stage) };
  }
  throw new JobError('JOB_ASK_INVALID');
}

export function jobApiSchemaForMode(mode: JobPublicationMode = 'package-only'): JobApiSchema {
  if (mode === 'package-only') return JOB_API_SCHEMA;
  if (mode === 'record-and-package') return JOB_API_V3_SCHEMA;
  throw new JobError('JOB_REQUEST_INVALID');
}

export function assertJobApiSchema(
  value: unknown,
  expected: JobApiSchema | JobPublicationMode = JOB_API_SCHEMA,
): void {
  const schema = expected === 'package-only' || expected === 'record-and-package'
    ? jobApiSchemaForMode(expected)
    : expected;
  if ((schema !== JOB_API_SCHEMA && schema !== JOB_API_V3_SCHEMA) || value !== schema) {
    throw new JobError('JOB_REQUEST_INVALID', 'JOB_API_SCHEMA_MISMATCH');
  }
}

export function parseProjectRecord(
  value: unknown,
  errorCode: JobErrorCode = 'JOB_FREEZE_REQUIRED',
): ProjectRecord {
  if (value === null || value === undefined) throw new JobError(errorCode);
  const record = jobObject(value, ['path', 'sha256']);
  const path = jobPath(record.path);
  const sha256 = jobSha(record.sha256);
  if (path !== 'project.json') throw new JobError(errorCode);
  return { path: 'project.json', sha256 };
}

export function parseRecordFreeze(value: unknown): RecordFreeze {
  if (value === null || value === undefined) throw new JobError('JOB_FREEZE_REQUIRED');
  const freeze = jobObject(value, ['kind', 'holdId', 'record']);
  if (freeze.kind !== 'producer-held') throw new JobError('JOB_FREEZE_REQUIRED');
  const holdId = jobId(freeze.holdId);
  const record = parseProjectRecord(freeze.record, 'JOB_FREEZE_REQUIRED');
  return { kind: 'producer-held', holdId, record };
}

export function parsePublishResultV3(value: unknown): PublishResultV3 {
  const item = jobObject(value, ['kind', 'path', 'selector', 'questionId', 'setId', 'sets']);
  switch (item.kind) {
    case 'package':
      jobObject(item, ['kind', 'path', 'selector']);
      if (!Object.hasOwn(item, 'selector') || item.selector === undefined) throw new JobError('JOB_REQUEST_INVALID');
      return { kind: 'package', path: jobPath(item.path), selector: parseJobSelector(item.selector) };
    case 'option-set': {
      jobObject(item, ['kind', 'questionId', 'setId', 'sets']);
      const first = { questionId: jobId(item.questionId), setId: jobId(item.setId) };
      if (!Object.hasOwn(item, 'sets')) return { kind: 'option-set', ...first };
      return { kind: 'option-set', ...first, sets: parseOptionSetRefs(item.sets, first) };
    }
    case 'plan':
      jobObject(item, ['kind']);
      return { kind: 'plan' };
  }
  throw new JobError('JOB_REQUEST_INVALID');
}

/** #1004: 2–64 distinct sets, `sets[0]` equal to the result's own `questionId`/`setId`. One set never uses `sets`,
 * so a one-set publication keeps a single encoding. A set named twice refuses `JOB_OPTION_SET_DUPLICATE`. */
function parseOptionSetRefs(value: unknown, first: RecordOptionSetRef): readonly RecordOptionSetRef[] {
  if (!Array.isArray(value) || value.length < 2 || value.length > jobRecordListLimit) throw new JobError('JOB_REQUEST_INVALID');
  const seen = new Set<string>();
  const sets: RecordOptionSetRef[] = [];
  for (let i = 0; i < value.length; i++) {
    if (!Object.hasOwn(value, i)) throw new JobError('JOB_REQUEST_INVALID');
    const row = exactObject(value[i], ['questionId', 'setId'], 'JOB_REQUEST_INVALID');
    const ref = { questionId: jobId(row.questionId), setId: jobId(row.setId) };
    const key = JSON.stringify([ref.questionId, ref.setId]);
    if (seen.has(key)) throw new JobError('JOB_OPTION_SET_DUPLICATE', `set ${ref.questionId}/${ref.setId} is named twice`);
    seen.add(key);
    sets.push(ref);
  }
  if (sets[0]!.questionId !== first.questionId || sets[0]!.setId !== first.setId) throw new JobError('JOB_REQUEST_INVALID');
  return sets;
}

/** The sets a record option-set result publishes, in order. */
export function optionSetRefs(result: RecordOptionResult): readonly RecordOptionSetRef[] {
  if (Object.hasOwn(result, 'sets') && result.sets !== undefined) return result.sets;
  return [{ questionId: result.questionId, setId: result.setId }];
}

export function parseRecordResult(value: unknown): RecordResult {
  const result = parsePublishResultV3(value);
  if (result.kind === 'package') throw new JobError('JOB_REQUEST_INVALID');
  return result;
}

export function stripPackageResultKind(
  result: Extract<PublishResultV3, { readonly kind: 'package' }>,
): JobPublishRequest['result'] {
  const parsed = parsePublishResultV3(result);
  if (parsed.kind !== 'package') throw new JobError('JOB_REQUEST_INVALID');
  return { path: parsed.path, selector: parsed.selector };
}

export function parseRecordSubject(value: unknown): RecordSubject {
  const item = jobObject(value, ['kind', 'questionId', 'setId', 'checkpointId', 'draftId', 'stage']);
  if ((JOB_RESERVED_ACT_KINDS as readonly unknown[]).includes(item.kind)) {
    throw new JobError('JOB_ACT_KIND_DISABLED');
  }
  if (
    item.kind !== 'interview-picks' &&
    item.kind !== 'checkpoint' &&
    item.kind !== 'signoff' &&
    item.kind !== 'reopen'
  ) {
    throw new JobError('JOB_ASK_INVALID');
  }
  switch (item.kind) {
    case 'interview-picks':
      jobObject(item, ['kind', 'questionId', 'setId']);
      return { kind: 'interview-picks', questionId: jobId(item.questionId), setId: jobId(item.setId) };
    case 'checkpoint':
      jobObject(item, ['kind', 'checkpointId']);
      return { kind: 'checkpoint', checkpointId: jobId(item.checkpointId) };
    case 'signoff': {
      jobObject(item, ['kind', 'stage']);
      const stage = jobId(item.stage);
      if (!(JOB_RECORD_SIGNOFF_STAGES as readonly string[]).includes(stage)) {
        throw new JobError('JOB_ASK_INVALID');
      }
      return { kind: 'signoff', stage: stage as RecordSignoffStage };
    }
    case 'reopen':
      jobObject(item, ['kind', 'stage']);
      return { kind: 'reopen', stage: jobId(item.stage) };
  }
}

export function parseJobRequest(
  value: unknown,
  mode?: typeof JOB_API_SCHEMA | 'package-only',
): JobAgentRequest | JobFetchActRequest;
export function parseJobRequest(
  value: unknown,
  mode: typeof JOB_API_V3_SCHEMA | 'record-and-package',
): AgentRequestV3 | FetchActRequestV3;
export function parseJobRequest(
  value: unknown,
  mode: JobApiSchema | JobPublicationMode,
): JobAgentRequest | JobFetchActRequest | AgentRequestV3 | FetchActRequestV3;
export function parseJobRequest(
  value: unknown,
  mode: JobApiSchema | JobPublicationMode = JOB_API_SCHEMA,
): JobAgentRequest | JobFetchActRequest | AgentRequestV3 | FetchActRequestV3 {
  const item = jobObject(value, [
    'schema', 'jobId', 'requestId', 'verb', 'expectedGeneration', 'idempotencyKey',
    'result', 'freeze', 'publicationId', 'subject', 'subjects', 'after', 'waitMs', 'reason', 'actId', 'seq', 'phase', 'text', 'step',
  ]);
  const targetSchema = mode === 'package-only' || mode === 'record-and-package'
    ? jobApiSchemaForMode(mode)
    : mode;
  assertJobApiSchema(item.schema, targetSchema);
  return parseRequestVerb(item, targetSchema, {
    JobError, jobObject, jobId, jobInteger, jobPath, jobSha, jobText, jobWaitLimitMs,
    parseJobSelector, parsePublishResultV3, parseRecordFreeze,
  });
}
