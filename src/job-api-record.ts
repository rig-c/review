import {checkpointEvidenceFields, planPictureFields} from './job-checkpoint-evidence.ts';
import {
  JOB_RECORD_INSTANCE_SCHEMA, JOB_RECORD_SOURCE_SCHEMA, type JobCheckpointEvidence, type JobFileIdentity,
  type JobPlanIdentity, type JobSha256, type OptionContext, type OptionSource, type PlanContext,
  type PlanSource, type ProjectRecord, type RecordOptionResult, type RecordOptionSetBinding,
  type RecordPlanResult, type RecordPlanSubject, type RecordResult, type RecordSource, type RecordSubject,
} from './job-contract.ts';
import { JobError, jobId, jobSha } from './job-validation.ts';
import { asCode, exactObject, jobHash, jobObject, parseFileRow } from './job-api-common.ts';
import { parseProjectRecord, parseRecordResult, parseRecordSubject } from './job-api-requests.ts';
import {
  type ParsedRecordPayload, commitFields, directionReviewFields, parseFileClosure, parseOptionSubjects,
  parsePlanIdentity, parsePlanSubjects, parseRecordClosureAndSubjects, parseRecordPublishedContext,
} from './job-api-record-context.ts';

export interface RecordSourceDigestInput {
  readonly checkpointEvidence?: readonly JobCheckpointEvidence[];
  readonly planPicture?: JobFileIdentity;
  readonly schema?: typeof JOB_RECORD_SOURCE_SCHEMA;
  readonly sourceHash?: JobSha256;
  readonly projectHash?: JobSha256;
  readonly commit?: string;
  readonly subject?: 'option-set' | 'plan';
  readonly record: ProjectRecord;
  readonly selection: RecordResult;
  readonly inputs: readonly JobFileIdentity[];
  readonly optionSet: { readonly id: string; readonly sha256: JobSha256 } | null;
  readonly optionSetFile: JobFileIdentity | null;
  readonly plan: JobPlanIdentity | null;
  readonly subjects: readonly RecordSubject[];
  readonly files: readonly JobFileIdentity[];
  readonly optionSets?: readonly RecordOptionSetBinding[];
}

export function serializeRecordSourceDigestPayload(input: RecordSourceDigestInput): string {
  const item = asCode(
    () =>
      jobObject(input, [
        'schema',
        'sourceHash',
        'projectHash',
        'subject',
        'record',
        'selection',
        'inputs',
        'optionSet',
        'optionSetFile',
        'plan',
        'subjects',
        'files',
        'checkpointEvidence',
        'optionSets',
        'planPicture',
        'directionReview',
        'commit',
      ]),
    'JOB_SOURCE_MISMATCH',
  );
  for (const key of ['record', 'selection', 'inputs', 'optionSet', 'optionSetFile', 'plan', 'subjects', 'files'] as const) {
    if (!(key in item) || item[key] === undefined) throw new JobError('JOB_SOURCE_MISMATCH');
  }
  if (item.schema !== undefined && item.schema !== JOB_RECORD_SOURCE_SCHEMA) {
    throw new JobError('JOB_SOURCE_MISMATCH');
  }
  if (item.sourceHash !== undefined) {
    asCode(() => jobSha(item.sourceHash), 'JOB_SOURCE_MISMATCH');
  }
  const record = parseProjectRecord(item.record, 'JOB_SOURCE_MISMATCH');
  if (item.projectHash !== undefined && asCode(() => jobSha(item.projectHash), 'JOB_SOURCE_MISMATCH') !== record.sha256) {
    throw new JobError('JOB_SOURCE_MISMATCH');
  }
  const selection = asCode(() => parseRecordResult(item.selection), 'JOB_SOURCE_MISMATCH');
  const hasDirectionReview = Object.hasOwn(item, 'directionReview');
  if (hasDirectionReview && selection.kind !== 'plan') throw new JobError('JOB_SOURCE_INVALID');
  if (item.subject !== undefined && item.subject !== selection.kind) {
    throw new JobError('JOB_SOURCE_MISMATCH');
  }
  const { inputs, files, byPath } = parseFileClosure(item.inputs, item.files, record, 'JOB_SOURCE_MISMATCH');

  if (selection.kind === 'option-set') {
    if ('checkpointEvidence' in item || 'planPicture' in item || item.plan !== null || item.optionSet === null || item.optionSetFile === null) {
      throw new JobError('JOB_SOURCE_MISMATCH');
    }
    const rawOptionSet = exactObject(item.optionSet, ['id', 'sha256'], 'JOB_SOURCE_MISMATCH');
    const optionSet = {
      id: asCode(() => jobId(rawOptionSet.id), 'JOB_SOURCE_MISMATCH'),
      sha256: asCode(() => jobSha(rawOptionSet.sha256), 'JOB_SOURCE_MISMATCH'),
    };
    const optionSetFile = parseFileRow(item.optionSetFile, 'JOB_SOURCE_MISMATCH');
    if (optionSet.id !== selection.setId ||
        optionSet.sha256 !== optionSetFile.sha256 ||
        optionSetFile.path === 'project.json' ||
        byPath.get(optionSetFile.path) !== optionSetFile.sha256) {
      throw new JobError('JOB_SOURCE_MISMATCH');
    }
    const subjects = parseOptionSubjects(item.subjects, selection, 'JOB_SOURCE_MISMATCH');
    const optionSets = parseOptionSetBindings(item.optionSets, selection, optionSetFile, byPath);
    // One set keeps the original payload bytes; several sets add `sets` to the selection and `optionSets` last.
    return JSON.stringify({
      schema: JOB_RECORD_SOURCE_SCHEMA,
      record: { path: 'project.json', sha256: record.sha256 },
      selection: { kind: 'option-set', questionId: selection.questionId, setId: selection.setId,
        ...(selection.sets ? { sets: selection.sets.map(set => ({ questionId: set.questionId, setId: set.setId })) } : {}) },
      inputs,
      optionSet,
      optionSetFile,
      plan: null,
      subjects,
      files,
      ...(optionSets ? { optionSets } : {}),
      // #1226: last, and only when declared, so a record without it keeps its source hash.
      ...commitFields(item),
    });
  }

  if (item.optionSets !== undefined) throw new JobError('JOB_SOURCE_MISMATCH');
  if (item.optionSet !== null || item.optionSetFile !== null || item.plan === null) {
    throw new JobError('JOB_SOURCE_MISMATCH');
  }
  const { plan, stepIds } = parsePlanIdentity(item.plan, 'JOB_SOURCE_MISMATCH');
  const subjects = parsePlanSubjects(item.subjects, stepIds, hasDirectionReview ? 'JOB_SOURCE_INVALID' : 'JOB_SOURCE_MISMATCH');
  directionReviewFields(item, subjects);
  return JSON.stringify({
    schema: JOB_RECORD_SOURCE_SCHEMA,
    record: { path: 'project.json', sha256: record.sha256 },
    selection: { kind: 'plan' },
    inputs,
    optionSet: null,
    optionSetFile: null,
    plan,
    subjects,
    files,
    ...checkpointEvidenceFields(item, plan, subjects, files, true),
    // #983: last, and only when present, so a record without it keeps its source hash.
    ...planPictureFields(item, plan, files),
    ...commitFields(item),
  });
}

/** #1004: the per-set bindings of a several-set publication. Absent for one set; row 0 repeats the singular fields. */
function parseOptionSetBindings(
  value: unknown,
  selection: RecordOptionResult,
  first: JobFileIdentity,
  byPath: ReadonlyMap<string, string>,
): readonly RecordOptionSetBinding[] | undefined {
  if (!selection.sets) {
    if (value !== undefined) throw new JobError('JOB_SOURCE_MISMATCH');
    return undefined;
  }
  const sets = selection.sets;
  if (!Array.isArray(value) || value.length !== sets.length) throw new JobError('JOB_SOURCE_MISMATCH');
  const paths = new Set<string>();
  return value.map((raw, index) => {
    const row = exactObject(raw, ['questionId', 'setId', 'optionSet', 'optionSetFile'], 'JOB_SOURCE_MISMATCH');
    const rawSet = exactObject(row.optionSet, ['id', 'sha256'], 'JOB_SOURCE_MISMATCH');
    const file = parseFileRow(row.optionSetFile, 'JOB_SOURCE_MISMATCH');
    const set = sets[index]!;
    if (row.questionId !== set.questionId || row.setId !== set.setId || rawSet.id !== set.setId ||
        rawSet.sha256 !== file.sha256 || file.path === 'project.json' || byPath.get(file.path) !== file.sha256 ||
        paths.has(file.path) || (index === 0 && (file.path !== first.path || file.sha256 !== first.sha256))) {
      throw new JobError('JOB_SOURCE_MISMATCH');
    }
    paths.add(file.path);
    return { questionId: set.questionId, setId: set.setId, optionSet: { id: set.setId, sha256: file.sha256 },
      optionSetFile: { path: file.path, sha256: file.sha256 } };
  });
}

export function recordSourceDigest(input: RecordSourceDigestInput): JobSha256 {
  return jobHash(serializeRecordSourceDigestPayload(input));
}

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
      selection: { kind: 'option-set', questionId: selection.questionId, setId: selection.setId,
        ...(selection.sets ? { sets: selection.sets.map(set => ({ questionId: set.questionId, setId: set.setId })) } : {}) },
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
  const record = parseProjectRecord(input.record, 'JOB_SOURCE_MISMATCH');
  const selection = asCode(() => parseRecordResult(input.selection), 'JOB_SOURCE_MISMATCH');
  const context = parseRecordPublishedContext(input.context, selection, record);
  const body: ParsedRecordPayload =
    context.plan === null
      ? {
          kind: 'option-set',
          inputs: context.inputs,
          files: context.files,
          plan: null,
          subjects: context.subjects,
          ...(context.commit === undefined ? {} : {commit: context.commit}),
        }
      : {
          kind: 'plan',
          inputs: context.inputs,
          files: context.files,
          plan: context.plan,
          subjects: context.subjects,
          ...(context.checkpointEvidence ? {checkpointEvidence: context.checkpointEvidence} : {}),
          ...(context.planPicture ? {planPicture: context.planPicture} : {}),
          ...(context.directionReview ? {directionReview: context.directionReview} : {}),
          ...(context.commit === undefined ? {} : {commit: context.commit}),
        };
  const sets = selection.kind === 'option-set' ? selection.sets : undefined;
  if ((sets === undefined) !== (input.optionSetFiles === undefined)) throw new JobError('JOB_SOURCE_MISMATCH');
  const optionSets = sets && input.optionSetFiles!.length === sets.length
    ? sets.map((set, index) => ({ questionId: set.questionId, setId: set.setId,
        optionSet: { id: set.setId, sha256: input.optionSetFiles![index]!.sha256 }, optionSetFile: input.optionSetFiles![index]! }))
    : sets ? [] : undefined;
  return assembleRecordSource(record, selection, body, input.optionSetFile, optionSets);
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

export function isRecordSource(value: unknown): value is RecordSource {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const subject = (value as { subject?: unknown }).subject;
  return subject === 'option-set' || subject === 'plan';
}

export function validateRecordAskSubject(subject: unknown, source: RecordSource): RecordSubject {
  const checkedSource = parseRecordSource(source);
  const parsed = parseRecordSubject(subject);
  if (checkedSource.subject === 'option-set') {
    if (parsed.kind !== 'interview-picks' ||
        !checkedSource.subjects.some(expected => parsed.questionId === expected.questionId && parsed.setId === expected.setId)) {
      throw new JobError('JOB_ASK_INVALID');
    }
    return parsed;
  }
  if (
    parsed.kind === 'interview-picks' ||
    ((parsed.kind === 'checkpoint' || parsed.kind === 'signoff') && checkedSource.plan.steps.length === 0)
  ) {
    throw new JobError('JOB_ASK_INVALID');
  }
  const declared = checkedSource.subjects.some(candidate =>
    candidate.kind === parsed.kind &&
    (candidate.kind === 'checkpoint'
      ? candidate.checkpointId === (parsed as Extract<RecordPlanSubject, { kind: 'checkpoint' }>).checkpointId
      : candidate.stage === (parsed as Extract<RecordPlanSubject, { kind: 'signoff' | 'reopen' }>).stage),
  );
  if (!declared) throw new JobError('JOB_ASK_INVALID');
  return parsed;
}
