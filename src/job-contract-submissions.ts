import type { Feedback } from './session.ts';
import type { JobEnabledActKind } from './job-contract-protocol.ts';
import type { JobSha256, JobPublicationId, JobAskId } from './job-contract-sources.ts';
import type {
  JobModelReviewValue, PartsVerdictValue, JobActValues, RecordReopenValue,
} from './job-contract-acts.ts';
import type {
  JobComment, JobContextComment, JobCommentsActValues, JobMeshEdit, JobChestLandmarkEdit,
  JobCommentCarrier,
} from './job-contract-comments.ts';

/** The daemon copies checkpoint planStepId from the validated ask. The browser
 * supplies checkpoint ID, outcome and words only. Create derives execution
 * stage from its authoritative step phase/order. Review never stamps a stage.
 */
export type JobUIActValues = Omit<JobActValues, 'interview-picks' | 'checkpoint' | 'parts-verdict' | 'review-verdict'> & {
  readonly 'interview-picks': JobActValues['interview-picks'] & {readonly comments?: JobCommentsActValues['interview-picks']['comments']};
  readonly checkpoint: Omit<JobActValues['checkpoint'], 'planStepId'>;
  readonly 'parts-verdict': PartsVerdictValue & {readonly general?: readonly string[]};
  readonly 'review-verdict': (Omit<JobModelReviewValue, 'stage' | 'words'> & {readonly stage: 'direction-review'} & (
      | {readonly words: string; readonly comments?: never}
      | {readonly comments: readonly JobComment[]; readonly words?: never}
    ))
    | (JobModelReviewValue & {
      readonly stage: 'rig-review';
      readonly feedback?: readonly Feedback[];
      readonly general?: readonly string[];
      readonly meshEdits?: readonly JobMeshEdit[];
      readonly chestLandmarks?: readonly JobChestLandmarkEdit[];
    });
};

/** Authenticated browser provenance. The daemon validates identity and hashes PNG bytes. */
export interface JobRigCapture {
  readonly png: string;
  readonly width: number;
  readonly height: number;
  readonly camera: 'fixed';
  readonly framing: 'default';
  readonly view: 'whole-rig';
  readonly frame: 'setup' | number;
  readonly animation?: string;
  readonly playing: boolean;
  readonly binding: {
    readonly publicationId: JobPublicationId;
    readonly instanceKey: string;
    readonly sourceHash: JobSha256;
    readonly pageId: string;
    readonly askId: JobAskId;
    readonly drawGeneration: number;
    readonly playerGeneration: number;
  };
}

/** UI-only payload. Neither authority nor source is accepted from the browser.
 * The daemon authenticates the actual Request and derives both from the nonce.
 * Retrying submissionId returns the same immutable act. Changed payload refuses.
 */
export type JobUISubmission = {
  [Kind in JobEnabledActKind]: {
    readonly publicationId: JobPublicationId;
    readonly askId: JobAskId;
    readonly pageId: string;
    readonly displayedNonce: string;
    readonly expectedGeneration: number;
    readonly submissionId: string;
    readonly kind: Kind;
    readonly value: JobUIActValues[Kind];
    readonly capture?: Kind extends 'review-verdict' ? JobRigCapture : never;
  };
}[JobEnabledActKind];

/** #1226: the comment-only submission names the displayed publication and no ask. */
export interface JobCommentUISubmission {
  readonly publicationId: JobPublicationId;
  readonly askId?: never;
  readonly pageId: string;
  readonly displayedNonce: string;
  readonly expectedGeneration: number;
  readonly submissionId: string;
  readonly kind: 'comments';
  readonly value: {readonly comments: readonly JobContextComment[]; readonly carriers?: readonly JobCommentCarrier[]};
  readonly capture?: never;
}

export interface JobDisplayAcknowledgment {
  readonly publicationId: JobPublicationId;
  readonly pageId: string;
  readonly sourceHash: JobSha256;
}

export interface JobDisplayReceipt {
  readonly publicationId: JobPublicationId;
  readonly pageId: string;
  /** Page-scoped UI secret, never returned by the agent/consumer API. */
  readonly displayedNonce: string;
}

export interface RecordUIActValues {
  readonly 'interview-picks': JobUIActValues['interview-picks'];
  readonly checkpoint: JobUIActValues['checkpoint'];
  readonly signoff: JobUIActValues['signoff'];
  readonly reopen: RecordReopenValue;
}

export type RecordUISubmission = {
  [Kind in keyof RecordUIActValues]: {
    readonly publicationId: JobPublicationId;
    readonly askId: JobAskId;
    readonly pageId: string;
    readonly displayedNonce: string;
    readonly expectedGeneration: number;
    readonly submissionId: string;
    readonly kind: Kind;
    readonly value: RecordUIActValues[Kind];
    readonly capture?: never;
  };
}[keyof RecordUIActValues];

/** #1226: a comment-only submission is accepted beside the ask-bound ones. */
export type UISubmissionV3 = JobUISubmission | RecordUISubmission | JobCommentUISubmission;

export type JobRecordUIActValues = RecordUIActValues;
export type JobRecordUISubmission = RecordUISubmission;
export type JobUISubmissionV3 = UISubmissionV3;
