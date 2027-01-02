import {
  JOB_RECORD_INSTANCE_SCHEMA, type JobFileIdentity, type JobSha256,
  type OptionContext, type OptionSource, type PlanContext,
  type PlanSource, type ProjectRecord, type RecordOptionResult,
  type RecordPlanResult, type RecordResult, type RecordSource, type RecordSubject,
} from './job-contract.ts';
import { JobError, jobSha } from './job-validation.ts';
import { asCode, exactObject, jobHash, parseFileRow } from './job-api-common.ts';
import { parseProjectRecord, parseRecordResult, parseRecordSubject } from './job-api-requests.ts';
import {
  type ParsedRecordPayload, parseRecordClosureAndSubjects, parseRecordPublishedContext,
} from './job-api-record-context.ts';
import { recordPayload, optionSelection, declaresRecordSubject } from './job-api-record-shape.ts';
import { parseOptionSetBindings, recordSourceDigest } from './job-api-record-digest.ts';

export { type RecordSourceDigestInput, isRecordSource } from './job-api-record-shape.ts';
export { serializeRecordSourceDigestPayload, recordSourceDigest } from './job-api-record-digest.ts';

export function recordInstanceKey(fingerprint: unknown, sourceHash: unknown): JobSha256 {
  if (typeof fingerprint !== 'string') throw new JobError('JOB_REQUEST_INVALID');
  const checkedSourceHash = jobSha(sourceHash);
  return jobHash(
    JSON.stringify({
      schema: JOB_RECORD_INSTANCE_SCHEMA,
      fingerprint,
      sourceHash: checkedSourceHash,
    }),
  );
}

function assembleRecordSource(
  record: ProjectRecord,
  selection: RecordResult,
  body: ParsedRecordPayload,
  rawOptionSetFile?: unknown,
  rawOptionSets?: unknown,
): OptionSource | PlanSource {
  const commit = body.commit === undefined ? {} : {commit: body.commit};
  if (selection.kind === 'option-set') {
    if (body.kind !== 'option-set' || !rawOptionSetFile) throw new JobError('JOB_SOURCE_MISMATCH');
    const optionSetFile = parseFileRow(rawOptionSetFile, 'JOB_SOURCE_MISMATCH');
    const optionSet = { id: selection.setId, sha256: optionSetFile.sha256 };
    const optionSets = selection.sets === undefined && rawOptionSets === undefined ? undefined
      : parseOptionSetBindings(rawOptionSets, selection, optionSetFile, new Map(body.files.map(file => [file.path, file.sha256])));
    const sourceHash = recordSourceDigest({
      record,
      selection,
      inputs: body.inputs,
      optionSet,
      optionSetFile,
      plan: null,
      subjects: body.subjects,
      files: body.files,
      ...(optionSets ? { optionSets } : {}),
      ...commit,
    });
    return {
      sourceHash,
      projectHash: record.sha256,
      record,
      inputs: body.inputs,
      files: body.files,
      subject: 'option-set',
      selection: optionSelection(selection),
      optionSet,
      optionSetFile,
      plan: null,
      subjects: body.subjects,
      ...(optionSets ? { optionSets } : {}),
      ...commit,
    };
  }
  if (rawOptionSets !== undefined) throw new JobError('JOB_SOURCE_MISMATCH');
  if (body.kind !== 'plan' || (rawOptionSetFile !== undefined && rawOptionSetFile !== null)) {
    throw new JobError('JOB_SOURCE_MISMATCH');
  }
  const sourceHash = recordSourceDigest({
    record,
    selection,
    inputs: body.inputs,
    optionSet: null,
    optionSetFile: null,
    plan: body.plan,
    subjects: body.subjects,
    files: body.files,
    ...(body.checkpointEvidence ? {checkpointEvidence: body.checkpointEvidence} : {}),
    ...(body.planPicture ? {planPicture: body.planPicture} : {}),
    ...commit,
  });
  return {
    sourceHash,
    projectHash: record.sha256,
    record,
    inputs: body.inputs,
    files: body.files,
    ...(body.checkpointEvidence ? {checkpointEvidence: body.checkpointEvidence} : {}),
    ...(body.planPicture ? {planPicture: body.planPicture} : {}),
    subject: 'plan',
    selection: { kind: 'plan' },
    optionSet: null,
    optionSetFile: null,
    plan: body.plan,
    subjects: body.subjects,
    ...(body.directionReview ? {directionReview: body.directionReview} : {}),
    ...commit,
  };
}

export function buildRecordSource(input: {
  readonly record: ProjectRecord;
  readonly selection: RecordOptionResult;
  readonly context: OptionContext;
  readonly optionSetFile: JobFileIdentity;
  /** #1004: one sealed file per published set, in set order; required exactly when `selection.sets` is present. */
  readonly optionSetFiles?: readonly JobFileIdentity[];
}): OptionSource;
export function buildRecordSource(input: {
  readonly record: ProjectRecord;
  readonly selection: RecordPlanResult;
  readonly context: PlanContext;
  readonly optionSetFile?: null;
}): PlanSource;
export function buildRecordSource(input: {
  readonly record: ProjectRecord;
  readonly selection: RecordResult;
  readonly context: OptionContext | PlanContext;
  readonly optionSetFile?: JobFileIdentity | null;
  readonly optionSetFiles?: readonly JobFileIdentity[];
}): OptionSource | PlanSource {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new JobError('JOB_SOURCE_MISMATCH');
  }
  const own = (key: string): unknown =>
    Object.hasOwn(input, key) ? (input as Record<string, unknown>)[key] : undefined;
  const record = parseProjectRecord(own('record'), 'JOB_SOURCE_MISMATCH');
  const selection = asCode(() => parseRecordResult(own('selection')), 'JOB_SOURCE_MISMATCH');
  const context = parseRecordPublishedContext(own('context'), selection, record);
  const body = recordPayload(context);
  const sets = selection.kind === 'option-set' ? selection.sets : undefined;
  const rawOptionSetFile = own('optionSetFile');
  const files = own('optionSetFiles');
  if (!sets) {
    if (files !== undefined) throw new JobError('JOB_SOURCE_MISMATCH');
    return assembleRecordSource(record, selection, body, rawOptionSetFile);
  }
  if (!Array.isArray(files) || files.length !== sets.length) throw new JobError('JOB_SOURCE_MISMATCH');
  const optionSets = [];
  for (let index = 0; index < sets.length; index++) {
    if (!Object.hasOwn(sets, index) || !Object.hasOwn(files, index)) throw new JobError('JOB_SOURCE_MISMATCH');
    const { questionId, setId } = sets[index]!;
    const optionSetFile = parseFileRow(files[index], 'JOB_SOURCE_MISMATCH');
    optionSets.push({ questionId, setId, optionSet: { id: setId, sha256: optionSetFile.sha256 }, optionSetFile });
  }
  return assembleRecordSource(record, selection, body, rawOptionSetFile, optionSets);
}

export function parseRecordSource(value: unknown): RecordSource {
  const item = exactObject(
    value,
    [
      'sourceHash',
      'projectHash',
      'record',
      'inputs',
      'files',
      'subject',
      'selection',
      'optionSet',
      'optionSetFile',
      'plan',
      'subjects',
    ],
    'JOB_SOURCE_MISMATCH',
    ['checkpointEvidence', 'optionSets', 'planPicture', 'directionReview', 'commit'],
  );
  const record = parseProjectRecord(item.record, 'JOB_SOURCE_MISMATCH');
  const projectHash = asCode(() => jobSha(item.projectHash), 'JOB_SOURCE_MISMATCH');
  const sourceHash = asCode(() => jobSha(item.sourceHash), 'JOB_SOURCE_MISMATCH');
  if (projectHash !== record.sha256) throw new JobError('JOB_SOURCE_MISMATCH');
  const selection = asCode(() => parseRecordResult(item.selection), 'JOB_SOURCE_MISMATCH');
  if (item.subject !== selection.kind) throw new JobError('JOB_SOURCE_MISMATCH');
  const body = parseRecordClosureAndSubjects(
    item.inputs,
    item.files,
    item.plan,
    item.subjects,
    selection,
    record,
    item,
  );
  if (selection.kind === 'option-set') {
    if (!selection.sets && 'optionSets' in item) throw new JobError('JOB_SOURCE_MISMATCH');
    const rawOptionSet = exactObject(item.optionSet, ['id', 'sha256'], 'JOB_SOURCE_MISMATCH');
    const built = assembleRecordSource(record, selection, body, item.optionSetFile, item.optionSets) as OptionSource;
    if (rawOptionSet.id !== built.optionSet.id ||
        rawOptionSet.sha256 !== built.optionSet.sha256 ||
        sourceHash !== built.sourceHash) {
      throw new JobError('JOB_SOURCE_MISMATCH');
    }
    return built;
  }
  if (item.optionSet !== null || item.optionSetFile !== null || 'optionSets' in item) {
    throw new JobError('JOB_SOURCE_MISMATCH');
  }
  const built = assembleRecordSource(record, selection, body, null) as PlanSource;
  if (sourceHash !== built.sourceHash) throw new JobError('JOB_SOURCE_MISMATCH');
  return built;
}

export function validateRecordAskSubject(subject: unknown, source: RecordSource): RecordSubject {
  const checkedSource = parseRecordSource(source);
  const parsed = parseRecordSubject(subject);
  if (!declaresRecordSubject(checkedSource, parsed)) throw new JobError('JOB_ASK_INVALID');
  return parsed;
}
