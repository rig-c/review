import type {
  JOB_RECORD_SOURCE_SCHEMA, ProjectRecord, RecordOptionResult, RecordPublishedContext,
  RecordOptionSetBinding, RecordResult, RecordSource, RecordSubject,
} from './job-contract-records.ts';
import type { JobCheckpointEvidence, JobFileIdentity, JobPlanIdentity, JobSha256 } from './job-contract-sources.ts';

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

export function isRecordSource(value: unknown): value is RecordSource {
  if (value === null || typeof value !== 'object' || Array.isArray(value) || !Object.hasOwn(value, 'subject')) return false;
  const subject = (value as { subject?: unknown }).subject;
  return subject === 'option-set' || subject === 'plan';
}

export function optionSelection(selection: RecordOptionResult): RecordOptionResult {
  return { kind: 'option-set', questionId: selection.questionId, setId: selection.setId,
    ...(selection.sets ? { sets: selection.sets.map(set => ({ questionId: set.questionId, setId: set.setId })) } : {}) };
}

export function recordPayload(context: RecordPublishedContext) {
  const common = {
    inputs: context.inputs, files: context.files,
    ...(context.commit === undefined ? {} : {commit: context.commit}),
  };
  if (context.plan === null) {
    return { ...common, kind: 'option-set' as const, plan: null, subjects: context.subjects };
  }
  return {
    ...common, kind: 'plan' as const, plan: context.plan, subjects: context.subjects,
    ...(context.checkpointEvidence ? {checkpointEvidence: context.checkpointEvidence} : {}),
    ...(context.planPicture ? {planPicture: context.planPicture} : {}),
    ...(context.directionReview ? {directionReview: context.directionReview} : {}),
  };
}

export function declaresRecordSubject(source: RecordSource, subject: RecordSubject): boolean {
  if (source.subject === 'option-set') {
    return subject.kind === 'interview-picks' &&
      source.subjects.some(row => subject.questionId === row.questionId && subject.setId === row.setId);
  }
  if (subject.kind === 'interview-picks' || (subject.kind !== 'reopen' && source.plan.steps.length === 0)) return false;
  return source.subjects.some(row => row.kind === 'checkpoint'
    ? subject.kind === 'checkpoint' && row.checkpointId === subject.checkpointId
    : row.kind === subject.kind && row.stage === subject.stage);
}
