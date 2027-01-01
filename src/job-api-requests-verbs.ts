import { JOB_API_SCHEMA, JOB_API_V3_SCHEMA, type JobApiSchema } from './job-contract-protocol.ts';
import type {
  AgentRequestV3, FetchActRequestV3, JobAgentRequest, JobFetchActRequest,
  JobProgressRequestV3, PublishResultV3, RecordFreeze,
} from './job-contract-requests.ts';
import type { JobSelector } from './job-contract-sources.ts';

// Use the same validators as stored requests without importing the API or session graph.
interface RequestReaders {
  JobError: new (code: 'JOB_REQUEST_INVALID' | 'JOB_FREEZE_REQUIRED', message?: string) => Error;
  jobObject(value: unknown, allowed: readonly string[]): Record<string, unknown>;
  jobId(value: unknown): string;
  jobInteger(value: unknown, max?: number): number;
  jobPath(value: unknown): string;
  jobSha(value: unknown): string;
  jobText(value: unknown, max?: number): string;
  jobWaitLimitMs: number;
  parseJobSelector(value: unknown): JobSelector | null;
  parsePublishResultV3(value: unknown): PublishResultV3;
  parseRecordFreeze(value: unknown): RecordFreeze;
}

export function parseRequestVerb(
  item: Record<string, unknown>, targetSchema: JobApiSchema, readers: RequestReaders,
): JobAgentRequest | JobFetchActRequest | AgentRequestV3 | FetchActRequestV3 {
  const {jobObject, jobId, jobInteger, jobPath, jobSha, jobText, jobWaitLimitMs, JobError} = readers;
  const {verb} = item;
  if (verb !== 'publish' && verb !== 'next' && verb !== 'close' && verb !== 'fetch-act' &&
      !(targetSchema === JOB_API_V3_SCHEMA && verb === 'progress')) {
    const name = jobText(verb);
    throw new JobError('JOB_REQUEST_INVALID', `Unknown job verb: ${name}`);
  }
  const base = {jobId: jobId(item.jobId), requestId: jobId(item.requestId)};
  if (verb === 'progress') {
    return {schema: JOB_API_V3_SCHEMA, ...base, verb, ...parseJobProgress(item, readers)};
  }
  if (verb === 'next') {
    jobObject(item, ['schema', 'jobId', 'requestId', 'verb', 'after', 'waitMs']);
    return {schema: targetSchema, ...base, verb, after: item.after === null ? null : jobId(item.after),
      waitMs: jobInteger(item.waitMs, jobWaitLimitMs)};
  }
  if (verb === 'fetch-act') {
    jobObject(item, ['schema', 'jobId', 'requestId', 'verb', 'actId']);
    return {schema: targetSchema, ...base, verb, actId: jobId(item.actId)};
  }
  const mutation = {...base, expectedGeneration: jobInteger(item.expectedGeneration), idempotencyKey: jobId(item.idempotencyKey)};
  if (verb === 'close') {
    jobObject(item, ['schema', 'jobId', 'requestId', 'verb', 'expectedGeneration', 'idempotencyKey', 'reason']);
    return {schema: targetSchema, ...mutation, verb, reason: jobText(item.reason, 1024)};
  }
  jobObject(item, ['schema', 'jobId', 'requestId', 'verb', 'expectedGeneration', 'idempotencyKey', 'result', 'freeze']);
  const tagged = targetSchema === JOB_API_V3_SCHEMA ? readers.parsePublishResultV3(item.result) : undefined;
  if (tagged && tagged.kind !== 'package') {
    return {schema: JOB_API_V3_SCHEMA, ...mutation, verb, result: tagged, freeze: readers.parseRecordFreeze(item.freeze)};
  }
  // Preserve package-only refusal order: shape, freeze binding, result fields, then hold and record fields.
  const result = tagged ?? jobObject(item.result, ['path', 'selector']);
  const freeze = jobObject(item.freeze, ['kind', 'holdId', 'record']);
  if (freeze.kind !== 'producer-held') throw new JobError('JOB_FREEZE_REQUIRED');
  const record = freeze.record === null ? null : jobObject(freeze.record, ['path', 'sha256']);
  const binding = () => ({
    kind: 'producer-held' as const, holdId: jobId(freeze.holdId),
    record: record === null ? null : {path: jobPath(record.path), sha256: jobSha(record.sha256)},
  });
  if (tagged) return {schema: JOB_API_V3_SCHEMA, ...mutation, verb, result: tagged, freeze: binding()};
  return {schema: JOB_API_SCHEMA, ...mutation, verb,
    result: {path: jobPath(result.path), selector: readers.parseJobSelector(result.selector)}, freeze: binding()};
}

function parseJobProgress(item: Record<string, unknown>, readers: RequestReaders): Omit<JobProgressRequestV3, 'schema' | 'jobId' | 'requestId' | 'verb'> {
  const {jobObject, jobInteger, jobText, JobError} = readers;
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
