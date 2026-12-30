import type { PartsIssue } from './parts-comment.ts';
import type { Feedback, ReviewSession } from './session.ts';
import type { CompareFeedback, CompareSession } from './compare-session.ts';
import type { MarkRegion } from './stage-comment.ts';
import type { PartsVerdict } from './parts-view.ts';
import type { ControlNumericCamera, ControlPart } from './control.ts';
import type { MeshOp, Vec } from './mesh-edit.ts';
import type { BustLandmarks } from './chest-landmarks.ts';
import type {
  JOB_COMMENTS_ACT_SCHEMA, JOB_COMMENT_CONTEXT_ACT_SCHEMA, JOB_MESH_EDITS_ACT_SCHEMA,
  JOB_CHEST_LANDMARKS_ACT_SCHEMA, JOB_COMMENT_ONLY_ACT_SCHEMA,
} from './job-contract-protocol.ts';
import type { JobSha256, JobFileIdentity, JobSelector, JobSourceBinding } from './job-contract-sources.ts';
import type { OptionSource, RecordSource, SourceV3 } from './job-contract-records.ts';
import type {
  JobHumanAuthority, JobVerdict, JobReviewStage, JobActValues, JobActSources, JobLegacyAct,
  JobRigStill, JobRigReviewAct, JobPartsVerdictAct, JobSubject, RecordAct,
} from './job-contract-acts.ts';

export const REVIEW_COMMENTS_SESSION_SCHEMA = 'rig-review-session/2' as const;
export const REVIEW_COMMENTS_COMPARE_SESSION_SCHEMA = 'rig-review-compare-session/2' as const;
export const PARTS_COMMENTS_VERDICT_SCHEMA = 'rig-review-parts-verdict/5' as const;

export type JobCommentFeedbackAnchor = Omit<Feedback, 'summary'> | Omit<CompareFeedback, 'summary'>;
export type JobCommentPartsAnchor = Omit<PartsIssue, 'summary'>;
export type JobCommentImageAnchor = { readonly name: string } | {
  readonly name: string;
  readonly imageRegion: MarkRegion;
  readonly crop: PartsIssue['crop'];
  readonly nativeCrop: NonNullable<PartsIssue['nativeCrop']>;
};
export type JobCommentAnchor = JobCommentFeedbackAnchor | JobCommentPartsAnchor | JobCommentImageAnchor
  | { readonly checkpointId: string; readonly planStepId: string };
export interface JobComment { readonly text: string; readonly anchor?: JobCommentAnchor }
/** Where a comment was made, so opening it can restore that view (#714, act@7).
 * Every field is optional and copies a value an existing pin or restore path already carries.
 */
export interface JobCommentContext {
  /** The ask subject, its source hash and its version selector, bound to the act's own source. */
  readonly subject?: {
    readonly ask: JobSubject;
    readonly sourceHash: JobSha256;
    readonly selector?: JobSelector;
  };
  /** Workspace mode: StageComment.mode and InspectionSelection.mode. */
  readonly mode?: 'setup' | 'animate' | 'compare';
  /** Inspector tab: InspectionSelection.inspector. */
  readonly tab?: 'view' | 'rig' | 'playback' | 'feedback';
  /** Selected part: InspectionSelection.part. */
  readonly part?: ControlPart;
  /** Marked region in world space: StageComment.world and PartsIssue.rigRegion. */
  readonly region?: MarkRegion;
  /** Parts view mode: PartsIssue.view.mode. */
  readonly viewMode?: 'item' | 'assembled';
  /** Numeric camera: StageComment.camera. */
  readonly camera?: ControlNumericCamera;
  /** Explicit frame: StageComment.frame. */
  readonly frame?: { readonly index: number; readonly basis: 'producer' | 'reference' };
}
export interface JobContextComment extends JobComment { readonly context?: JobCommentContext }
export interface JobCommentsActValues {
  readonly 'interview-picks': Omit<JobActValues['interview-picks'], 'words'> & {
    readonly comments: readonly (JobComment & {readonly anchor?: Exclude<JobCommentAnchor, {readonly checkpointId: string}>})[];
  };
  readonly checkpoint: { readonly checkpointId: string; readonly planStepId: string;
    readonly outcome: 'pass' | 'fail'; readonly comments: readonly JobComment[] };
  readonly 'parts-verdict': { readonly verdict: 'approved' | 'changes-requested'; readonly comments: readonly JobComment[] };
  readonly 'review-verdict': { readonly stage: JobReviewStage; readonly verdict: JobVerdict; readonly comments: readonly JobComment[] };
  readonly signoff: { readonly stage: string; readonly decision: 'approved'; readonly comments: readonly JobComment[] };
  readonly reopen: { readonly stage: string; readonly comments: readonly JobComment[] };
}
export type JobCommentsAct = {
  [Kind in keyof JobCommentsActValues]: {
    readonly schema: typeof JOB_COMMENTS_ACT_SCHEMA;
    readonly actId: string; readonly jobId: string; readonly askId: string; readonly publicationId: string;
    readonly kind: Kind; readonly authority: JobHumanAuthority; readonly at: string;
    readonly source: Kind extends 'interview-picks' ? JobActSources['interview-picks'] | OptionSource : Exclude<SourceV3, OptionSource>;
    readonly value: JobCommentsActValues[Kind]; readonly still?: Kind extends 'interview-picks' ? never : JobRigStill;
  }
}[keyof JobCommentsActValues];
type ContextCommentsActKind = Exclude<keyof JobCommentsActValues, 'interview-picks'>;
/** act@7: verdict, checkpoint, signoff and reopen comment envelopes may carry `context`. */
export type JobContextCommentsAct = {
  [Kind in ContextCommentsActKind]: Omit<Extract<JobCommentsAct, { readonly kind: Kind }>, 'schema' | 'value'> & {
    readonly schema: typeof JOB_COMMENT_CONTEXT_ACT_SCHEMA;
    readonly value: Omit<JobCommentsActValues[Kind], 'comments'> & { readonly comments: readonly JobContextComment[] };
  }
}[ContextCommentsActKind];

export interface JobMeshEditValue {
  readonly slot: string;
  readonly skin: string;
  readonly attachment: string;
  readonly basis: 'setup';
  readonly source: {
    readonly vertexCount: number;
    readonly triangleCount: number;
    readonly hullLength: number;
    /** SHA-256 of JSON.stringify(entry) in the retained model's stored key order. */
    readonly hash: JobSha256;
    readonly frame: {readonly width: number; readonly height: number};
    /** Unrounded displayed setup positions in rig canvas crop px, in source vertex order. */
    readonly positions: readonly Vec[];
  };
  readonly ops: readonly MeshOp[];
}

export interface JobMeshEdit {
  readonly edit: JobMeshEditValue;
  readonly sha256: JobSha256;
}

type JobRigMeshEditsAct = Omit<Extract<JobContextCommentsAct, {kind: 'review-verdict'}>, 'schema' | 'source' | 'value' | 'still'> & {
  readonly schema: typeof JOB_MESH_EDITS_ACT_SCHEMA;
  readonly source: JobRigReviewAct['source'];
  readonly still: JobRigStill;
  readonly value: {
    readonly stage: 'rig-review';
    readonly verdict: 'changes-requested';
    readonly comments: readonly JobContextComment[];
    readonly meshEdits: readonly JobMeshEdit[];
  };
};

/** Decoder grammar for @8, whose writer emits it only when mesh edits are present. */
export type JobMeshEditsAct = JobRigMeshEditsAct | {
  [Kind in ContextCommentsActKind]: Omit<Extract<JobContextCommentsAct, {kind: Kind}>, 'schema' | 'value'> & {
    readonly schema: typeof JOB_MESH_EDITS_ACT_SCHEMA;
    readonly value: Extract<JobContextCommentsAct, {kind: Kind}>['value'] & {readonly meshEdits?: never};
  }
}[ContextCommentsActKind];

/** Setup-pose rig px in the retained model's stage, shared by the seed and the edit. */
export type JobChestLandmarkValue = Pick<JobMeshEditValue, 'slot' | 'skin' | 'attachment' | 'basis'> & {
  readonly source: Pick<JobMeshEditValue['source'], 'hash' | 'frame'>;
  readonly bust: Readonly<BustLandmarks>;
};

export type JobPublishedChestLandmark = JobChestLandmarkValue & {
  readonly source: JobChestLandmarkValue['source'] & {readonly configHash: JobSha256};
};

export interface JobChestLandmarkEdit {
  readonly edit: JobChestLandmarkValue;
  readonly sha256: JobSha256;
}

export type JobChestLandmarksAct = Omit<JobRigMeshEditsAct, 'schema' | 'value'> & {
  readonly schema: typeof JOB_CHEST_LANDMARKS_ACT_SCHEMA;
  readonly value: Omit<JobRigMeshEditsAct['value'], 'meshEdits'> & {
    readonly meshEdits?: readonly JobMeshEdit[];
    readonly chestLandmarks: readonly JobChestLandmarkEdit[];
  };
};
/** act@10: an act@8 or act@9 payload unchanged, bound to the file it edits (always `source.model`). */
export type JobCommentCarrier =
  | {readonly kind: 'mesh-edits'; readonly file: JobFileIdentity; readonly meshEdits: readonly JobMeshEdit[]}
  | {readonly kind: 'chest-landmarks'; readonly file: JobFileIdentity; readonly chestLandmarks: readonly JobChestLandmarkEdit[]};

/** act@10 (#1226): comments, and optional carriers, on the head publication that was on screen. It answers no ask,
 * so it has no `askId`, no still and no verdict, outcome, decision or selections. Comment context carries no `subject`. */
export interface JobCommentOnlyAct {
  readonly schema: typeof JOB_COMMENT_ONLY_ACT_SCHEMA;
  readonly actId: string;
  readonly jobId: string;
  readonly publicationId: string;
  /** Absent: the act answers no ask. Readers narrow by `schema` before using `askId`. */
  readonly askId?: never;
  readonly still?: never;
  readonly kind: 'comments';
  readonly authority: JobHumanAuthority;
  readonly at: string;
  /** Package acts alone may carry the writer's retained file seals; records keep their own source grammar. */
  readonly source: (JobSourceBinding & {readonly files?: readonly JobFileIdentity[]}) | RecordSource;
  readonly value: {
    readonly comments: readonly JobContextComment[];
    readonly carriers?: readonly JobCommentCarrier[];
  };
}

export type ReviewCommentsSession = Omit<ReviewSession, 'schema' | 'feedback' | 'checkpoints'> & {
  schema: typeof REVIEW_COMMENTS_SESSION_SCHEMA;
  checkpoints: Record<string, { outcome: 'pending' | 'pass' | 'fail' }>;
  comments: JobComment[];
};
export type CompareCommentsSession = Omit<CompareSession, 'schema' | 'feedback'> & {
  schema: typeof REVIEW_COMMENTS_COMPARE_SESSION_SCHEMA; comments: JobComment[];
};
export type PartsCommentsVerdict = Omit<PartsVerdict, 'schema' | 'issues'> & {
  schema: typeof PARTS_COMMENTS_VERDICT_SCHEMA; comments: JobComment[];
};

/** Historical @2 acts remain readable without being backfilled or relabelled.
 * Fresh comments use @6, live rig comments carrying context use @7, and rig verdicts carrying mesh edits use @8. */
export type JobAct = JobLegacyAct | JobRigReviewAct | JobPartsVerdictAct | JobCommentsAct | JobContextCommentsAct | JobRigMeshEditsAct | JobChestLandmarksAct
  | JobCommentOnlyAct;

type RecordPicksCommentsAct = Extract<JobCommentsAct, {kind: 'interview-picks'}> & {readonly source: OptionSource};

export type RecordUIAct = RecordAct | RecordPicksCommentsAct;

export type ActV3 = JobAct | RecordAct;

export type JobActV3 = ActV3;
