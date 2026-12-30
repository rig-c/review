import type { InterviewQuestion } from './interview-project.ts';
import type { JobSubject } from './job-contract-acts.ts';
import type { JobAnsweredDirectionFeedbackReference, JobInterviewDiagnostics, JobPublication } from './job-contract-publications.ts';
import type { ProjectRecord, RecordPublishedContext, RecordResult, RecordSource, RecordSubject } from './job-contract-records.ts';
import type { JobPublishRequest } from './job-contract-requests.ts';
import type { JobCheckpointEvidence, JobFileIdentity, JobPartsIdentity, JobPlanIdentity, JobPreviousBuild, JobPreviousDraft, JobSelector, JobSourceBinding } from './job-contract-sources.ts';

export interface JobRootIdentity {
  readonly path: string;
  readonly dev: number;
  readonly ino: number;
}

/** Trusted Create host return values from the published record read contract.
 * Review validates the producer's plan and parts bindings. Parts referenced-image
 * enumeration belongs to the public Parts #1163 surface.
 */
export interface JobPublishedContext {
  /** #1226: optional 40-hex commit the producer declares; sealed into the source and echoed as `source.commit`. */
  readonly commit?: string;
  readonly answeredDirectionFeedback?: readonly JobAnsweredDirectionFeedbackReference[];
  readonly checkpointEvidence?: readonly JobCheckpointEvidence[];
  readonly previousDraft?: JobPreviousDraft;
  readonly previousBuild?: JobPreviousBuild;
  readonly chestLandmarks?: JobPublication['chestLandmarks'];
  readonly selector: JobSelector | null;
  readonly plan: JobPlanIdentity | null;
  readonly parts: JobPartsIdentity | null;
  readonly subjects: readonly JobSubject[];
  readonly partIds: readonly string[];
  readonly files: readonly JobFileIdentity[];
}

export type JobPublicationReader = (input: {
  readonly root: string;
  readonly record: JobFileIdentity;
  readonly result: JobPublishRequest['result'];
}) => Promise<JobPublishedContext>;

export interface JobRetainedSource {
  /** Private base preimage for optional declarations. Keeps its historical key. */
  readonly checkpointEvidencePackageHash?: string;
  readonly chestLandmarks?: JobPublication['chestLandmarks'];
  readonly answeredDirectionFeedback?: JobPublishedContext['answeredDirectionFeedback'];
  readonly previousBuild?: JobPreviousBuild;
  readonly root: JobRootIdentity;
  readonly record: JobFileIdentity | null;
  readonly seals: readonly JobFileIdentity[];
  readonly snapshotRoot: string;
  readonly snapshotIdentity?: { readonly dev: number; readonly ino: number };
  readonly manifestPath: string;
  readonly source: JobSourceBinding;
  readonly instanceKey: string;
  readonly label: string;
  readonly visual: { readonly status: 'available' } | { readonly status: 'unavailable'; readonly code: string };
  readonly subjects: readonly JobSubject[];
  readonly questions: readonly InterviewQuestion[];
  readonly interview?: JobInterviewDiagnostics | null;
  readonly partIds: readonly string[];
}

export interface JobRetainedRecordSource {
  readonly kind: 'record';
  readonly root: JobRootIdentity;
  readonly record: ProjectRecord;
  readonly result: RecordResult;
  readonly seals: readonly JobFileIdentity[];
  readonly snapshotRoot: string;
  readonly snapshotIdentity?: { readonly dev: number; readonly ino: number };
  readonly manifestPath: null;
  readonly source: RecordSource;
  readonly instanceKey: string;
  readonly label: string;
  readonly visual: { readonly status: 'unavailable'; readonly code: 'MODEL_UNAVAILABLE' };
  readonly subjects: readonly RecordSubject[];
  readonly questions: readonly InterviewQuestion[];
  readonly interview?: undefined;
  readonly partIds: readonly [];
  readonly context: RecordPublishedContext;
}

export type JobRetainedSourceV3 = JobRetainedSource | JobRetainedRecordSource;
