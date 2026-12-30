import {
  JOB_API_SCHEMA, JOB_API_V3_SCHEMA, JOB_ENABLED_ACT_KINDS, JOB_RECORD_SIGNOFF_STAGES, JOB_RESERVED_ACT_KINDS,
  type AgentRequestV3, type FetchActRequestV3, type JobAgentRequest, type JobApiSchema, type JobErrorCode,
  type JobFetchActRequest, type JobProgressRequestV3, type JobPublicationMode, type JobPublishRequest,
  type JobSelector, type JobSubject, type ProjectRecord, type PublishRequestV3, type PublishResultV3,
  type RecordFreeze, type RecordOptionResult, type RecordOptionSetRef, type RecordResult,
  type RecordSignoffStage, type RecordSubject,
} from './job-contract.ts';
import { JobError, jobId, jobPath, jobSha, jobText } from './job-validation.ts';
import { exactObject, jobInteger, jobObject, jobRecordListLimit, parseFileRow } from './job-api-common.ts';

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
  if (value !== schema) {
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
      if (!('selector' in item) || item.selector === undefined) throw new JobError('JOB_REQUEST_INVALID');
      return { kind: 'package', path: jobPath(item.path), selector: parseJobSelector(item.selector) };
    case 'option-set': {
      jobObject(item, ['kind', 'questionId', 'setId', 'sets']);
      const first = { questionId: jobId(item.questionId), setId: jobId(item.setId) };
      if (!('sets' in item)) return { kind: 'option-set', ...first };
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
  const sets = value.map(raw => {
    const row = exactObject(raw, ['questionId', 'setId'], 'JOB_REQUEST_INVALID');
    const ref = { questionId: jobId(row.questionId), setId: jobId(row.setId) };
    const key = JSON.stringify([ref.questionId, ref.setId]);
    if (seen.has(key)) throw new JobError('JOB_OPTION_SET_DUPLICATE', `set ${ref.questionId}/${ref.setId} is named twice`);
    seen.add(key);
    return ref;
  });
  if (sets[0]!.questionId !== first.questionId || sets[0]!.setId !== first.setId) throw new JobError('JOB_REQUEST_INVALID');
  return sets;
}

/** The sets a record option-set result publishes, in order. */
export function optionSetRefs(result: RecordOptionResult): readonly RecordOptionSetRef[] {
  return result.sets ?? [{ questionId: result.questionId, setId: result.setId }];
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
  const {verb} = item;
  if (verb !== 'publish' && verb !== 'next' && verb !== 'close' && verb !== 'fetch-act' &&
      !(targetSchema === JOB_API_V3_SCHEMA && verb === 'progress')) {
    const name = jobText(verb);
    throw new JobError('JOB_REQUEST_INVALID', `Unknown job verb: ${name}`);
  }
  if (verb === 'progress') {
    return { schema: JOB_API_V3_SCHEMA, jobId: jobId(item.jobId), requestId: jobId(item.requestId), verb, ...parseJobProgress(item) };
  }
  if (targetSchema === JOB_API_V3_SCHEMA) {
    const base = { schema: JOB_API_V3_SCHEMA, jobId: jobId(item.jobId), requestId: jobId(item.requestId) };
    if (verb === 'next') {
      jobObject(item, ['schema', 'jobId', 'requestId', 'verb', 'after', 'waitMs']);
      return { ...base, verb: 'next', after: item.after === null ? null : jobId(item.after), waitMs: jobInteger(item.waitMs, jobWaitLimitMs) };
    }
    if (verb === 'fetch-act') {
      jobObject(item, ['schema', 'jobId', 'requestId', 'verb', 'actId']);
      return { ...base, verb: 'fetch-act', actId: jobId(item.actId) };
    }
    const mutation = { ...base, expectedGeneration: jobInteger(item.expectedGeneration), idempotencyKey: jobId(item.idempotencyKey) };
    switch (verb) {
      case 'publish': {
        jobObject(item, ['schema', 'jobId', 'requestId', 'verb', 'expectedGeneration', 'idempotencyKey', 'result', 'freeze']);
        const result = parsePublishResultV3(item.result);
        if (result.kind === 'package') {
          const freeze = jobObject(item.freeze, ['kind', 'holdId', 'record']);
          if (freeze.kind !== 'producer-held') throw new JobError('JOB_FREEZE_REQUIRED');
          const record = freeze.record === null ? null : jobObject(freeze.record, ['path', 'sha256']);
          const parsedPublish: PublishRequestV3 = {
            ...mutation,
            verb: 'publish',
            result,
            freeze: {
              kind: 'producer-held',
              holdId: jobId(freeze.holdId),
              record: record === null ? null : { path: jobPath(record.path), sha256: jobSha(record.sha256) },
            },
          };
          return parsedPublish;
        }
        const parsedRecordPublish: PublishRequestV3 = {
          ...mutation,
          verb: 'publish',
          result,
          freeze: parseRecordFreeze(item.freeze),
        };
        return parsedRecordPublish;
      }
      case 'close':
        jobObject(item, ['schema', 'jobId', 'requestId', 'verb', 'expectedGeneration', 'idempotencyKey', 'reason']);
        return { ...mutation, verb: 'close', reason: jobText(item.reason, 1024) };
    }
  }
  // jscpd:ignore-start -- v1/v2 JOB_API_SCHEMA branch mirrors v3 dispatch above while narrowing its own literal schema union
  const base = { schema: JOB_API_SCHEMA, jobId: jobId(item.jobId), requestId: jobId(item.requestId) };
  if (verb === 'next') {
    jobObject(item, ['schema', 'jobId', 'requestId', 'verb', 'after', 'waitMs']);
    return { ...base, verb: 'next', after: item.after === null ? null : jobId(item.after), waitMs: jobInteger(item.waitMs, jobWaitLimitMs) };
  }
  if (verb === 'fetch-act') {
    jobObject(item, ['schema', 'jobId', 'requestId', 'verb', 'actId']);
    return { ...base, verb: 'fetch-act', actId: jobId(item.actId) };
  }
  const mutation = { ...base, expectedGeneration: jobInteger(item.expectedGeneration), idempotencyKey: jobId(item.idempotencyKey) };
  switch (verb) {
    case 'publish': {
      jobObject(item, ['schema', 'jobId', 'requestId', 'verb', 'expectedGeneration', 'idempotencyKey', 'result', 'freeze']);
      // jscpd:ignore-end
      const result = jobObject(item.result, ['path', 'selector']);
      const freeze = jobObject(item.freeze, ['kind', 'holdId', 'record']);
      if (freeze.kind !== 'producer-held') throw new JobError('JOB_FREEZE_REQUIRED');
      const record = freeze.record === null ? null : jobObject(freeze.record, ['path', 'sha256']);
      return {
        ...mutation, verb: 'publish',
        result: { path: jobPath(result.path), selector: parseJobSelector(result.selector) },
        freeze: {
          kind: 'producer-held', holdId: jobId(freeze.holdId),
          record: record === null ? null : { path: jobPath(record.path), sha256: jobSha(record.sha256) },
        },
      };
    }
    case 'close':
      jobObject(item, ['schema', 'jobId', 'requestId', 'verb', 'expectedGeneration', 'idempotencyKey', 'reason']);
      return { ...mutation, verb: 'close', reason: jobText(item.reason, 1024) };
  }
}

function parseJobProgress(item: Record<string, unknown>): Omit<JobProgressRequestV3, 'schema' | 'jobId' | 'requestId' | 'verb'> {
  jobObject(item, ['schema', 'jobId', 'requestId', 'verb', 'seq', 'phase', 'text', 'step']);
  const seq = jobInteger(item.seq), phase = item.phase;
  if (seq < 1 || (phase !== 'ingest' && phase !== 'build' && phase !== 'measure' && phase !== 'publish' && phase !== 'other')) {
    throw new JobError('JOB_REQUEST_INVALID');
  }
  let text: string | undefined;
  if (Object.hasOwn(item, 'text')) {
    text = item.text === '' ? '' : jobText(item.text, 120);
    if (/[\u0085\u2028\u2029]/u.test(text)) throw new JobError('JOB_REQUEST_INVALID');
  }
  if (!Object.hasOwn(item, 'step')) return { seq, phase, ...(text !== undefined ? { text } : {}) };
  const step = jobObject(item.step, ['i', 'n']);
  const n = jobInteger(step.n, 1000), i = jobInteger(step.i, n);
  if (i < 1) throw new JobError('JOB_REQUEST_INVALID');
  return { seq, phase, ...(text !== undefined ? { text } : {}), step: { i, n } };
}
