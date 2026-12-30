import type {
  JobSha256, JobId, JobPublicationId, JobAskId, JobActId, JobCursor, JobFileIdentity, JobSourceBinding,
} from './job-contract-sources.ts';
import type { RecordSubject, SourceV3 } from './job-contract-records.ts';
import type { JobSubject } from './job-contract-acts.ts';
import type { JobPublishedChestLandmark } from './job-contract-comments.ts';

export interface JobPendingAsk {
  readonly askId: JobAskId;
  readonly publicationId: JobPublicationId;
  readonly subject: JobSubject;
  readonly source: JobSourceBinding;
  readonly status: 'pending' | 'answered' | 'superseded';
}

export type JobInterviewJson =
  | null
  | boolean
  | number
  | string
  | readonly JobInterviewJson[]
  | { readonly [key: string]: JobInterviewJson };

export interface JobInterviewRecord {
  readonly questionId: string;
  readonly record: string;
  readonly setId: string | null;
  readonly ref: JobFileIdentity;
  readonly observedSet: JobFileIdentity | null;
  readonly timeKind: 'inspection' | 'answer' | 'decision';
  readonly at: string | null;
  readonly original: { readonly [key: string]: JobInterviewJson } | null;
}

export type JobInterviewDiagnostic = {
  readonly record: string;
  readonly at: string | null;
} & (
  | {
      readonly code: 'INTERVIEW_OPTIONS_STALE';
      readonly severity: 'error';
    }
  | {
      readonly code: 'INTERVIEW_OPTIONS_SCENE_LEGACY';
      readonly severity: 'warning';
    }
);

export interface JobInterviewDiagnostics {
  readonly schema: 'rig-review/job-interview@1';
  readonly project: JobFileIdentity;
  readonly evaluatedAt: string;
  readonly records: readonly JobInterviewRecord[];
  readonly diagnostics: readonly JobInterviewDiagnostic[];
}

export interface JobAnsweredDirectionFeedbackReference {
  readonly jobId: JobId;
  readonly actId: JobActId;
}

export interface JobAnsweredDirectionFeedback extends JobAnsweredDirectionFeedbackReference {
  readonly postVersion: number;
  readonly answeredByPostVersion: number;
  readonly comments: readonly {
    readonly text: string;
    readonly kind: 'general' | 'pinned';
  }[];
}

export interface JobPublication {
  readonly publicationId: JobPublicationId;
  readonly instanceKey: JobSha256;
  readonly generation: number;
  /** UTC ISO 8601 commit time, absent on older publications. */
  readonly publishedAt?: string;
  readonly seeded?: true;
  readonly source: JobSourceBinding;
  readonly label: string;
  readonly previousPublicationId: JobPublicationId | null;
  readonly visual: { readonly status: 'available' } | {
    readonly status: 'unavailable';
    readonly code: string;
  };
  readonly interview?: JobInterviewDiagnostics | null;
  readonly answeredDirectionFeedback?: readonly JobAnsweredDirectionFeedback[];
  /** Producer-declared contour.bust for the displayed rig, sealed in source.sourceHash. */
  readonly chestLandmarks?: readonly JobPublishedChestLandmark[];
}

export interface JobStatus {
  readonly jobId: JobId;
  readonly generation: number;
  readonly status: 'active' | 'closed';
  readonly publication: JobPublication | null;
  readonly pending: readonly JobPendingAsk[];
  readonly cursor: JobCursor | null;
}

export interface JobDisplayPublication {
  readonly publication: JobPublication;
  /** A declared rig draft verdict selects the rig screen even when parts are retained. */
  readonly rigDraftVerdict?: true;
  /** Same-origin routes pinned to this publication and instance. No current alias. */
  readonly routes: {
    readonly entry: string;
    readonly apiBase: string;
    readonly assetsBase: string;
  };
}

export interface PendingAskV3 extends Omit<JobPendingAsk, 'subject' | 'source'> {
  readonly subject: JobSubject | RecordSubject;
  readonly source: SourceV3;
}

export interface PublicationV3 extends Omit<JobPublication, 'source'> {
  readonly source: SourceV3;
}

export interface DisplayPublicationV3 extends Omit<JobDisplayPublication, 'publication'> {
  readonly publication: PublicationV3;
}

export interface StatusV3 extends Omit<JobStatus, 'publication' | 'pending'> {
  readonly publication: PublicationV3 | null;
  readonly pending: readonly PendingAskV3[];
}

export type JobPendingAskV3 = PendingAskV3;
export type JobPublicationV3 = PublicationV3;
export type JobDisplayPublicationV3 = DisplayPublicationV3;
export type JobStatusV3 = StatusV3;
