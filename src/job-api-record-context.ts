import {checkpointEvidenceFields, planPictureFields} from './job-checkpoint-evidence.ts';
import {previousDraftFields} from './job-previous-draft.ts';
import {
  type JobCheckpointEvidence, type JobErrorCode, type JobFileIdentity, type JobPlanIdentity,
  type OptionContext, type PlanContext, type ProjectRecord, type RecordOptionResult, type RecordPartsIdentity,
  type RecordPicksSubject, type RecordPlanResult, type RecordPlanSubject, type RecordResult,
} from './job-contract.ts';
import { JobError, jobId, jobSha, jobText } from './job-validation.ts';
import { asCode, exactObject, jobRecordListLimit, maxRecordFiles, parseFileRow } from './job-api-common.ts';
import { optionSetRefs, parseProjectRecord, parseRecordResult, parseRecordSubject } from './job-api-requests.ts';

export function parseFileClosure(
  rawInputs: unknown,
  rawFiles: unknown,
  record: ProjectRecord | undefined,
  code: JobErrorCode,
): { readonly inputs: readonly JobFileIdentity[]; readonly files: readonly JobFileIdentity[]; readonly byPath: Map<string, string> } {
  if (!Array.isArray(rawInputs) || rawInputs.length > maxRecordFiles ||
      !Array.isArray(rawFiles) || rawFiles.length === 0 || rawFiles.length > maxRecordFiles) {
    throw new JobError(code);
  }
  const files: JobFileIdentity[] = [];
  const byPath = new Map<string, string>();
  for (let index = 0; index < rawFiles.length; index++) {
    const file = parseFileRow(rawFiles[index], code);
    if (index > 0 && !(files[index - 1]!.path < file.path)) {
      throw new JobError(code);
    }
    files.push(file);
    byPath.set(file.path, file.sha256);
  }
  const sealedProjectHash = byPath.get('project.json');
  if (!sealedProjectHash || (record !== undefined && sealedProjectHash !== record.sha256)) {
    throw new JobError(code);
  }
  const inputs: JobFileIdentity[] = [];
  for (const rawInput of rawInputs) {
    const input = parseFileRow(rawInput, code);
    if (byPath.get(input.path) !== input.sha256) {
      throw new JobError(code);
    }
    inputs.push(input);
  }
  return { inputs, files, byPath };
}

export function parsePlanIdentity(value: unknown, code: JobErrorCode, maxSteps = maxRecordFiles): {
  readonly plan: JobPlanIdentity;
  readonly stepIds: Set<string>;
} {
  const item = exactObject(value, ['steps'], code);
  if (!Array.isArray(item.steps) || item.steps.length > maxSteps) {
    throw new JobError(code);
  }
  const stepIds = new Set<string>();
  const steps = item.steps.map(rawStep => {
    const step = exactObject(rawStep, ['id', 'hash'], code);
    const id = asCode(() => jobId(step.id), code);
    const hash = asCode(() => jobSha(step.hash), code);
    if (stepIds.has(id)) throw new JobError(code);
    stepIds.add(id);
    return { id, hash };
  });
  return { plan: { steps }, stepIds };
}

export function parsePlanSubjects(
  rawSubjects: unknown,
  stepIds: ReadonlySet<string>,
  code: JobErrorCode,
): readonly RecordPlanSubject[] {
  if (!Array.isArray(rawSubjects) || rawSubjects.length > maxRecordFiles) {
    throw new JobError(code);
  }
  const seen = new Set<string>();
  return rawSubjects.map(raw => {
    const parsed = asCode(() => parseRecordSubject(raw), code);
    if (parsed.kind === 'interview-picks') throw new JobError(code);
    if (parsed.kind === 'checkpoint') {
      if (!stepIds.has(parsed.checkpointId)) throw new JobError(code);
      const key = `checkpoint:${parsed.checkpointId}`;
      if (seen.has(key)) throw new JobError(code);
      seen.add(key);
      return { kind: 'checkpoint', checkpointId: parsed.checkpointId };
    }
    if (parsed.kind === 'reopen') {
      const key = `reopen:${parsed.stage}`;
      if (seen.has(key)) throw new JobError(code);
      seen.add(key);
      return { kind: 'reopen', stage: parsed.stage };
    }
    if (stepIds.size === 0) throw new JobError(code);
    const key = `signoff:${parsed.stage}`;
    if (seen.has(key)) throw new JobError(code);
    seen.add(key);
    return { kind: 'signoff', stage: parsed.stage };
  });
}

/** No subject (#1230: the sets are published as pictures to look at and discuss), or the historical list of one
 * `interview-picks` subject per published set, in set order. Two subjects for one set refuse by name. */
export function parseOptionSubjects(
  rawSubjects: unknown,
  selection: RecordOptionResult,
  code: JobErrorCode,
): readonly RecordPicksSubject[] {
  const sets = optionSetRefs(selection);
  if (!Array.isArray(rawSubjects) || rawSubjects.length > jobRecordListLimit) {
    throw new JobError(code);
  }
  if (rawSubjects.length === 0) return [];
  const seen = new Set<string>();
  const subjects = rawSubjects.map(raw => {
    const parsed = asCode(() => parseRecordSubject(raw), code);
    if (parsed.kind !== 'interview-picks') throw new JobError(code);
    const key = JSON.stringify([parsed.questionId, parsed.setId]);
    if (seen.has(key)) {
      throw new JobError('JOB_OPTION_SET_DUPLICATE', `two subjects for set ${parsed.questionId}/${parsed.setId}`);
    }
    seen.add(key);
    return { kind: 'interview-picks' as const, questionId: parsed.questionId, setId: parsed.setId };
  });
  if (subjects.length !== sets.length ||
      subjects.some((subject, index) => subject.questionId !== sets[index]!.questionId || subject.setId !== sets[index]!.setId)) {
    throw new JobError(code);
  }
  return subjects;
}

export function parseRecordPartsIdentity(
  value: unknown,
  code: JobErrorCode = 'JOB_SOURCE_MISMATCH',
): RecordPartsIdentity {
  const raw = exactObject(value, ['name', 'version', 'integrity'], code);
  return {
    name: asCode(() => jobText(raw.name), code),
    version: asCode(() => jobText(raw.version), code),
    integrity: asCode(() => jobText(raw.integrity), code),
  };
}

/** #1226: a producer's optional commit, 40 lowercase hex. Absent stays absent; it is never written as null. */
export function commitFields(holder: object, code: JobErrorCode = 'JOB_SOURCE_INVALID'): {readonly commit?: string} {
  if (!Object.hasOwn(holder, 'commit')) return {};
  const commit = (holder as {commit?: unknown}).commit;
  if (typeof commit !== 'string' || !/^[0-9a-f]{40}$/.test(commit)) throw new JobError(code);
  return {commit};
}

export type ParsedRecordPayload =
  | {
      readonly commit?: string;
      readonly kind: 'option-set';
      readonly inputs: readonly JobFileIdentity[];
      readonly files: readonly JobFileIdentity[];
      readonly plan: null;
      readonly subjects: readonly RecordPicksSubject[];
    }
  | {
      readonly commit?: string;
      readonly kind: 'plan';
      readonly checkpointEvidence?: readonly JobCheckpointEvidence[];
      readonly directionReview?: PlanContext['directionReview'];
      readonly planPicture?: JobFileIdentity;
      readonly inputs: readonly JobFileIdentity[];
      readonly files: readonly JobFileIdentity[];
      readonly plan: JobPlanIdentity;
      readonly subjects: readonly RecordPlanSubject[];
    };

export function directionReviewFields(holder: object, subjects: readonly RecordPlanSubject[]): Pick<PlanContext, 'directionReview'> {
  if (!Object.hasOwn(holder, 'directionReview')) return {};
  const code = 'JOB_SOURCE_INVALID';
  if (!subjects.some(subject => subject.kind === 'signoff' && subject.stage === 'direction-review')) throw new JobError(code);
  const {postVersion, verdictActId, take, camera} = exactObject(
    (holder as Record<string, unknown>).directionReview, ['postVersion', 'verdictActId', 'take', 'camera'], code,
  );
  const {duration, loop} = exactObject(take, ['duration', 'loop'], code);
  if (typeof postVersion !== 'number' || !Number.isInteger(postVersion) || postVersion < 1 ||
      (verdictActId !== null && typeof verdictActId !== 'string') ||
      typeof duration !== 'number' || !Number.isFinite(duration) || duration <= 0 || typeof loop !== 'boolean' ||
      (camera !== 'composed' && camera !== 'fixed' && camera !== 'moving')) throw new JobError(code);
  return {directionReview: {postVersion, verdictActId, take: {duration, loop}, camera}};
}

export function parseRecordClosureAndSubjects(
  rawInputs: unknown,
  rawFiles: unknown,
  rawPlan: unknown,
  rawSubjects: unknown,
  selection: RecordResult,
  checkedRecord?: ProjectRecord,
  evidenceHolder: object = {},
): ParsedRecordPayload {
  const hasDirectionReview = Object.hasOwn(evidenceHolder, 'directionReview');
  if (hasDirectionReview && (selection.kind !== 'plan' || rawPlan === null)) throw new JobError('JOB_SOURCE_INVALID');
  const { inputs, files } = parseFileClosure(rawInputs, rawFiles, checkedRecord, 'JOB_SOURCE_MISMATCH');
  if (selection.kind === 'option-set') {
    if (rawPlan !== null || 'checkpointEvidence' in evidenceHolder || 'planPicture' in evidenceHolder) throw new JobError('JOB_SOURCE_MISMATCH');
    const subjects = parseOptionSubjects(rawSubjects, selection, 'JOB_SOURCE_MISMATCH');
    return { kind: 'option-set', inputs, files, plan: null, subjects, ...commitFields(evidenceHolder) };
  }
  if (rawPlan === null) throw new JobError('JOB_SOURCE_MISMATCH');
  const { plan, stepIds } = parsePlanIdentity(rawPlan, 'JOB_SOURCE_MISMATCH');
  const subjects = parsePlanSubjects(rawSubjects, stepIds, hasDirectionReview ? 'JOB_SOURCE_INVALID' : 'JOB_SOURCE_MISMATCH');
  return { kind: 'plan', inputs, files, plan, subjects, ...checkpointEvidenceFields(evidenceHolder, plan, subjects, files, true),
    ...planPictureFields(evidenceHolder, plan, files), ...directionReviewFields(evidenceHolder, subjects), ...commitFields(evidenceHolder) };
}

export function parseRecordPublishedContext(
  value: unknown,
  result: RecordOptionResult,
  record?: ProjectRecord,
): OptionContext;
export function parseRecordPublishedContext(
  value: unknown,
  result: RecordPlanResult,
  record?: ProjectRecord,
): PlanContext;
export function parseRecordPublishedContext(
  value: unknown,
  result: RecordResult,
  record?: ProjectRecord,
): OptionContext | PlanContext;
export function parseRecordPublishedContext(
  value: unknown,
  result: RecordResult,
  record?: ProjectRecord,
): OptionContext | PlanContext {
  const selection = parseRecordResult(result);
  const checkedRecord = record === undefined ? undefined : parseProjectRecord(record, 'JOB_SOURCE_MISMATCH');
  if (value && typeof value === 'object') {
    if (Object.hasOwn(value, 'previousBuild')) throw new JobError('JOB_PREVIOUS_BUILD_INVALID');
    previousDraftFields(value, null);
  }
  const item = exactObject(value, ['label', 'parts', 'inputs', 'files', 'plan', 'subjects'], 'JOB_SOURCE_MISMATCH', ['checkpointEvidence', 'planPicture', 'directionReview', 'commit']);
  const label = asCode(() => jobText(item.label), 'JOB_SOURCE_MISMATCH');
  const parts = parseRecordPartsIdentity(item.parts, 'JOB_SOURCE_MISMATCH');
  const body = parseRecordClosureAndSubjects(
    item.inputs,
    item.files,
    item.plan,
    item.subjects,
    selection,
    checkedRecord,
    item,
  );
  const commit = body.commit === undefined ? {} : {commit: body.commit};
  if (body.kind === 'option-set') {
    return { label, parts, inputs: body.inputs, files: body.files, plan: null, subjects: body.subjects, ...commit };
  }
  return { label, parts, inputs: body.inputs, files: body.files, plan: body.plan, subjects: body.subjects,
    ...(body.checkpointEvidence ? {checkpointEvidence: body.checkpointEvidence} : {}),
    ...(body.planPicture ? {planPicture: body.planPicture} : {}),
    ...(body.directionReview ? {directionReview: body.directionReview} : {}), ...commit };
}

export function assertEqualRecordContexts(
  inventory: OptionContext | PlanContext,
  retained: OptionContext | PlanContext,
  /** #1230: an option-set publication may declare no subject, so the published selection names its sets. */
  published?: RecordResult,
): void {
  const inferResult = (ctx: OptionContext | PlanContext): RecordResult => {
    if (published) return published;
    if (ctx.plan === null) {
      const first = Array.isArray(ctx.subjects) ? ctx.subjects[0] : undefined;
      if (!first || first.kind !== 'interview-picks') throw new JobError('JOB_SOURCE_MISMATCH');
      if (ctx.subjects.length < 2) return { kind: 'option-set', questionId: first.questionId, setId: first.setId };
      // Several sets: the subjects name them; parseOptionSubjects still refuses a set named twice.
      return { kind: 'option-set', questionId: first.questionId, setId: first.setId,
        sets: ctx.subjects.map(subject => ({ questionId: subject.questionId, setId: subject.setId })) };
    }
    return { kind: 'plan' };
  };
  const selection = inferResult(inventory);
  const a = parseRecordPublishedContext(inventory, selection);
  const b = parseRecordPublishedContext(retained, selection);
  if (JSON.stringify(a) !== JSON.stringify(b)) {
    throw new JobError('JOB_SOURCE_MISMATCH');
  }
}
