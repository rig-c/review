import {checkpointEvidenceFields, planPictureFields} from './job-checkpoint-evidence.ts';
import {
  JOB_RECORD_SOURCE_SCHEMA, type JobFileIdentity, type JobSha256,
  type RecordOptionResult, type RecordOptionSetBinding,
} from './job-contract.ts';
import { JobError, jobId, jobSha } from './job-validation.ts';
import { asCode, exactObject, jobHash, jobObject, parseFileRow } from './job-api-common.ts';
import { parseProjectRecord, parseRecordResult } from './job-api-requests.ts';
import {
  commitFields, directionReviewFields, parseFileClosure, parseOptionSubjects,
  parsePlanIdentity, parsePlanSubjects,
} from './job-api-record-context.ts';
import { type RecordSourceDigestInput, optionSelection } from './job-api-record-shape.ts';

/** #1004: the per-set bindings of a several-set publication. Absent for one set; row 0 repeats the singular fields. */
export function parseOptionSetBindings(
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
  const bindings: RecordOptionSetBinding[] = [];
  for (let index = 0; index < sets.length; index++) {
    if (!Object.hasOwn(sets, index) || !Object.hasOwn(value, index)) throw new JobError('JOB_SOURCE_MISMATCH');
    const set = sets[index]!;
    const row = exactObject(value[index], ['questionId', 'setId', 'optionSet', 'optionSetFile'], 'JOB_SOURCE_MISMATCH');
    const rawSet = exactObject(row.optionSet, ['id', 'sha256'], 'JOB_SOURCE_MISMATCH');
    const file = parseFileRow(row.optionSetFile, 'JOB_SOURCE_MISMATCH');
    if (row.questionId !== set.questionId || row.setId !== set.setId || rawSet.id !== set.setId ||
        rawSet.sha256 !== file.sha256 || file.path === 'project.json' || byPath.get(file.path) !== file.sha256 ||
        paths.has(file.path) || (index === 0 && (file.path !== first.path || file.sha256 !== first.sha256))) {
      throw new JobError('JOB_SOURCE_MISMATCH');
    }
    paths.add(file.path);
    bindings.push({ questionId: set.questionId, setId: set.setId, optionSet: { id: set.setId, sha256: file.sha256 },
      optionSetFile: { path: file.path, sha256: file.sha256 } });
  }
  return bindings;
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
    if (!Object.hasOwn(item, key) || item[key] === undefined) throw new JobError('JOB_SOURCE_MISMATCH');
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
    if ('checkpointEvidence' in item || 'planPicture' in item || (!selection.sets && 'optionSets' in item) ||
        item.plan !== null || item.optionSet === null || item.optionSetFile === null) {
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
      selection: optionSelection(selection),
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

  if ('optionSets' in item) throw new JobError('JOB_SOURCE_MISMATCH');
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

export function recordSourceDigest(input: RecordSourceDigestInput): JobSha256 {
  return jobHash(serializeRecordSourceDigestPayload(input));
}
