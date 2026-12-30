import type {
  JobSha256, JobId, JobFileIdentity, JobCheckpointEvidence, JobPlanIdentity, JobSourceBinding,
} from './job-contract-sources.ts';

export const JOB_RECORD_READER_ID = 'rig-create/publication-reader/2' as const;
export const JOB_RECORD_SOURCE_SCHEMA = 'rig-review-job-record-source/1' as const;
export const JOB_RECORD_INSTANCE_SCHEMA = 'rig-review-job-record-instance/1' as const;

export const JOB_PLAN_BOUND_SIGNOFF_STAGES = [
  'plan-approved',
  'rigging-interview',
  'post-interview',
] as const;

/** Record-only approval stages; not part of the public job-host runtime exports. */
export const JOB_RECORD_SIGNOFF_STAGES = [...JOB_PLAN_BOUND_SIGNOFF_STAGES, 'direction-review', 'interview'] as const;

/** One option set of a publication: the question it answers and the set's id. */
export interface RecordOptionSetRef {
  readonly questionId: string;
  readonly setId: string;
}

export interface RecordOptionResult {
  readonly kind: 'option-set';
  readonly questionId: string;
  readonly setId: string;
  /** #1004: 2–64 sets published together, one ask each; `sets[0]` repeats `questionId`/`setId`. Absent for one set. */
  readonly sets?: readonly RecordOptionSetRef[];
}

export interface RecordPlanResult {
  readonly kind: 'plan';
}

export type RecordResult = RecordOptionResult | RecordPlanResult;

export type ProjectRecord = JobFileIdentity & { readonly path: 'project.json' };

export interface RecordPicksSubject {
  readonly kind: 'interview-picks';
  readonly questionId: string;
  readonly setId: string;
}

export interface RecordCheckpointSubject {
  readonly kind: 'checkpoint';
  readonly checkpointId: string;
}

export type RecordSignoffStage = typeof JOB_RECORD_SIGNOFF_STAGES[number];

export interface RecordSignoffSubject {
  readonly kind: 'signoff';
  readonly stage: RecordSignoffStage;
}

export interface RecordReopenSubject {
  readonly kind: 'reopen';
  readonly stage: JobId;
}

export type RecordPlanSubject = RecordCheckpointSubject | RecordSignoffSubject | RecordReopenSubject;
export type RecordSubject = RecordPicksSubject | RecordPlanSubject;

export interface RecordPartsIdentity {
  readonly name: string;
  readonly version: string;
  readonly integrity: string;
}

export interface RecordContextBase {
  /** #1226: optional 40-hex commit the producer declares; sealed into the source and echoed as `source.commit`. */
  readonly commit?: string;
  readonly label: string;
  readonly parts: RecordPartsIdentity;
  readonly inputs: readonly JobFileIdentity[];
  readonly files: readonly JobFileIdentity[];
}

export type OptionContext = RecordContextBase & {
  readonly checkpointEvidence?: never;
  readonly directionReview?: never;
  readonly planPicture?: never;
  readonly plan: null;
  /** One `interview-picks` subject per published set, in set order. */
  readonly subjects: readonly RecordPicksSubject[];
};

export type PlanContext = RecordContextBase & {
  readonly checkpointEvidence?: readonly JobCheckpointEvidence[];
  /** #1088: display only for a declared direction-review signoff. */
  readonly directionReview?: {
    readonly postVersion: number;
    readonly verdictActId: string | null;
    readonly take: { readonly duration: number; readonly loop: boolean };
    readonly camera: 'composed' | 'fixed' | 'moving';
  };
  /** #983: the sealed raster (an entry of `files`) the owner signs the plan against; drawn first. */
  readonly planPicture?: JobFileIdentity;
  readonly plan: JobPlanIdentity;
  readonly subjects: readonly RecordPlanSubject[];
};

export type RecordPublishedContext = OptionContext | PlanContext;

export interface RecordReaderInput<Result extends RecordResult = RecordResult> {
  readonly root: string;
  readonly record: ProjectRecord;
  readonly result: Result;
  readonly phase: 'inventory' | 'retained';
  readonly parts?: RecordPartsIdentity;
}

export type ReaderValue<Value> = Value | Promise<Value>;

export interface RecordPublicationReader {
  (input: RecordReaderInput<RecordOptionResult>): ReaderValue<OptionContext>;
  (input: RecordReaderInput<RecordPlanResult>): ReaderValue<PlanContext>;
}

export interface RecordSourceBase {
  readonly package?: never;
  readonly selector?: never;
  readonly model?: never;
  readonly direction?: never;
  readonly appliedResult?: never;
  readonly parts?: never;
  readonly sourceHash: JobSha256;
  readonly projectHash: JobSha256;
  /** #1226: the producer's declared 40-hex commit, echoed unchanged; absent when not declared. */
  readonly commit?: string;
  readonly record: ProjectRecord;
  readonly inputs: readonly JobFileIdentity[];
  readonly files: readonly JobFileIdentity[];
}

export type OptionSource = RecordSourceBase & {
  readonly checkpointEvidence?: never;
  readonly directionReview?: never;
  readonly planPicture?: never;
  readonly subject: 'option-set';
  readonly selection: RecordOptionResult;
  readonly optionSet: { readonly id: string; readonly sha256: JobSha256 };
  readonly optionSetFile: JobFileIdentity;
  readonly plan: null;
  readonly subjects: readonly RecordPicksSubject[];
  /** #1004: present only when the publication carries 2–64 sets; row i binds `selection.sets[i]`.
   * On a publication the singular `selection`/`optionSet`/`optionSetFile` name the first set; on an act they name the act's set. */
  readonly optionSets?: readonly RecordOptionSetBinding[];
};

/** One published set's identity and the sealed file it was read from. */
export interface RecordOptionSetBinding {
  readonly questionId: string;
  readonly setId: string;
  readonly optionSet: { readonly id: string; readonly sha256: JobSha256 };
  readonly optionSetFile: JobFileIdentity;
}

export type PlanSource = RecordSourceBase & {
  readonly checkpointEvidence?: readonly JobCheckpointEvidence[];
  /** #1088: excluded from the source digest and all acts. */
  readonly directionReview?: PlanContext['directionReview'];
  /** #983: equal to an entry of `files`; bound into `sourceHash` only when present. */
  readonly planPicture?: JobFileIdentity;
  readonly subject: 'plan';
  readonly selection: RecordPlanResult;
  readonly optionSet: null;
  readonly optionSetFile: null;
  readonly plan: JobPlanIdentity;
  readonly subjects: readonly RecordPlanSubject[];
};

export type RecordSource = OptionSource | PlanSource;

export type SourceV3 = JobSourceBinding | RecordSource;

export type JobRecordOptionResult = RecordOptionResult;
export type JobRecordPlanResult = RecordPlanResult;
export type JobRecordResult = RecordResult;

export type JobProjectRecord = ProjectRecord;

export type JobRecordPicksSubject = RecordPicksSubject;
export type JobRecordCheckpointSubject = RecordCheckpointSubject;
export type JobRecordSignoffStage = RecordSignoffStage;
export type JobRecordSignoffSubject = RecordSignoffSubject;
export type JobRecordReopenSubject = RecordReopenSubject;
export type JobRecordPlanSubject = RecordPlanSubject;
export type JobRecordSubject = RecordSubject;

export type JobRecordPartsIdentity = RecordPartsIdentity;
export type JobRecordContextBase = RecordContextBase;
export type JobOptionContext = OptionContext;
export type JobPlanContext = PlanContext;
export type JobRecordPublishedContext = RecordPublishedContext;
export type JobRecordReaderInput<Result extends RecordResult = RecordResult> = RecordReaderInput<Result>;
export type JobRecordPublicationReader = RecordPublicationReader;

export type JobRecordSourceBase = RecordSourceBase;
export type JobOptionSource = OptionSource;
export type JobPlanSource = PlanSource;
export type JobRecordSource = RecordSource;

export type JobSourceV3 = SourceV3;
