/**
 * Review #484 contract for Lane B, Create #182 and Parts #1159, with the HQ-approved #522 image branch.
 * People submit through the UI. Agents use publish, ask, next and close.
 * Public values contain semantic data and original source provenance. Private
 * session, picks, verdict, applied-record and snapshot formats stay behind ports.
 *
 * Publication requires an explicit producer-held freeze until acknowledgment.
 * Review validates retained bytes, detects a moved record and commits local CAS.
 * The freeze assertion is a caller obligation, not a lock Review can impose on
 * independent writers. No watched-root or automatic-close guarantee is offered.
 * Only explicit close ends an active job. Direction carriage is metadata-only.
 */

export {
  JOB_API_SCHEMA, JOB_API_V3_SCHEMA, JOB_ACT_SCHEMA, JOB_RIG_REVIEW_ACT_SCHEMA, JOB_RECORD_ACT_SCHEMA,
  JOB_PARTS_VERDICT_ACT_SCHEMA, JOB_COMMENTS_ACT_SCHEMA, JOB_COMMENT_CONTEXT_ACT_SCHEMA,
  JOB_MESH_EDITS_ACT_SCHEMA, JOB_CHEST_LANDMARKS_ACT_SCHEMA, JOB_COMMENT_ONLY_ACT_SCHEMA,
  JOB_PUBLICATION_MODES, jobStillByteLimit, jobCaptureBodyLimit, jobActDeliveryLimit,
  jobResponseBodyLimit, jobRawActMediaType, JOB_ENABLED_ACT_KINDS, JOB_RECORD_ACT_KINDS,
  JOB_RESERVED_ACT_KINDS, JOB_CAPABILITIES, JOB_CAPABILITIES_V3,
} from './job-contract-protocol.ts';
export type {
  JobPublicationMode, JobApiSchema, JobEnabledActKind, RecordActKind, JobReservedActKind, JobActKind,
  JobCapabilities, JobCapabilitiesV3, JobRecordActKind,
} from './job-contract-protocol.ts';

export {
  JOB_PANEL_COMPOSITION_SCHEMA, PANEL_COMPONENTS, parsePanelComposition,
} from './job-contract-panels.ts';
export type { PanelSlot, PanelComponent, JobPanelComposition } from './job-contract-panels.ts';

export {
  JOB_PLAN_TEXT_SCHEMA, JOB_PLAN_TEXT_FIELDS, JOB_PLAN_TEXT_UNAVAILABLE, planGroundsExceedLimit,
  parseJobPlanTextProjection,
} from './job-contract-plan-text.ts';
export type { JobPlanTextField, JobPlanTextStep, JobPlanTextProjection } from './job-contract-plan-text.ts';

export {
  maxSourceFiles, JOB_PARTS_ENUMERATOR_RANGE, JOB_PREVIOUS_DRAFT_SCHEMA, JOB_PREVIOUS_BUILD_SCHEMA,
} from './job-contract-sources.ts';
export type {
  JobSha256, JobId, JobPublicationId, JobAskId, JobActId, JobCursor, JobFileIdentity,
  JobCheckpointEvidence, CheckpointEvidencePacketResult, JobCheckpointTable, JobPlanStepIdentity,
  JobPlanIdentity, JobPartsManifestPath, JobPartImagePath, JobPartsRole, JobPartsFileReference,
  JobPartsEnumerator, JobPartsIdentity, JobPreviousDraft, JobPreviousBuild, JobSelector,
  JobModelSourceBinding, JobSourceBinding,
} from './job-contract-sources.ts';

export {
  JOB_RECORD_READER_ID, JOB_RECORD_SOURCE_SCHEMA, JOB_RECORD_INSTANCE_SCHEMA,
  JOB_PLAN_BOUND_SIGNOFF_STAGES, JOB_RECORD_SIGNOFF_STAGES,
} from './job-contract-records.ts';
export type {
  RecordOptionSetRef, RecordOptionResult, RecordPlanResult, RecordResult, ProjectRecord,
  RecordPicksSubject, RecordCheckpointSubject, RecordSignoffStage, RecordSignoffSubject,
  RecordReopenSubject, RecordPlanSubject, RecordSubject, RecordPartsIdentity, RecordContextBase,
  OptionContext, PlanContext, RecordPublishedContext, RecordReaderInput, ReaderValue,
  RecordPublicationReader, RecordSourceBase, OptionSource, RecordOptionSetBinding, PlanSource,
  RecordSource, SourceV3, JobRecordOptionResult, JobRecordPlanResult, JobRecordResult,
  JobProjectRecord, JobRecordPicksSubject, JobRecordCheckpointSubject, JobRecordSignoffStage,
  JobRecordSignoffSubject, JobRecordReopenSubject, JobRecordPlanSubject, JobRecordSubject,
  JobRecordPartsIdentity, JobRecordContextBase, JobOptionContext, JobPlanContext,
  JobRecordPublishedContext, JobRecordReaderInput, JobRecordPublicationReader, JobRecordSourceBase,
  JobOptionSource, JobPlanSource, JobRecordSource, JobSourceV3,
} from './job-contract-records.ts';

export type {
  JobModelReviewValue, JobImageReviewValue, JobReviewerBinding, JobHumanAuthority, JobVerdict,
  JobPartOutcome, JobReviewStage, PartsVerdictValue, JobLegacyPartsVerdictValue, JobActValues,
  JobActSources, JobLegacyAct, JobRigStill, JobRigReviewAct, JobPartsVerdictAct, JobSubject,
  RecordSignoffValue, RecordReopenValue, RecordAct, JobRecordSignoffValue, JobRecordReopenValue,
  JobRecordAct,
} from './job-contract-acts.ts';

export {
  REVIEW_COMMENTS_SESSION_SCHEMA, REVIEW_COMMENTS_COMPARE_SESSION_SCHEMA,
  PARTS_COMMENTS_VERDICT_SCHEMA,
} from './job-contract-comments.ts';
export type {
  JobCommentFeedbackAnchor, JobCommentPartsAnchor, JobCommentImageAnchor, JobCommentAnchor, JobComment,
  JobCommentContext, JobContextComment, JobCommentsActValues, JobCommentsAct, JobContextCommentsAct,
  JobMeshEditValue, JobMeshEdit, JobMeshEditsAct, JobChestLandmarkValue, JobPublishedChestLandmark,
  JobChestLandmarkEdit, JobChestLandmarksAct, JobCommentCarrier, JobCommentOnlyAct,
  ReviewCommentsSession, CompareCommentsSession, PartsCommentsVerdict, JobAct, RecordUIAct, ActV3,
  JobActV3,
} from './job-contract-comments.ts';

export type {
  JobPendingAsk, JobInterviewJson, JobInterviewRecord, JobInterviewDiagnostic, JobInterviewDiagnostics,
  JobAnsweredDirectionFeedbackReference, JobAnsweredDirectionFeedback, JobPublication, JobStatus,
  JobDisplayPublication, PendingAskV3, PublicationV3, DisplayPublicationV3, StatusV3, JobPendingAskV3,
  JobPublicationV3, JobDisplayPublicationV3, JobStatusV3,
} from './job-contract-publications.ts';

export type {
  JobUIActValues, JobRigCapture, JobUISubmission, JobCommentUISubmission, JobDisplayAcknowledgment,
  JobDisplayReceipt, RecordUIActValues, RecordUISubmission, UISubmissionV3, JobRecordUIActValues,
  JobRecordUISubmission, JobUISubmissionV3,
} from './job-contract-submissions.ts';

export type {
  JobPublishRequest, JobNextRequest, JobCloseRequest, JobAgentRequest, JobFetchActRequest,
  PackageResultV3, PublishResultV3, RecordFreeze, PublishRequestV3, JobProgressV3,
  JobProgressRequestV3, JobProgressValueV3, JobProgressLineV3, NextRequestV3, CloseRequestV3,
  AgentRequestV3, FetchActRequestV3, JobPublishResultV3, JobRecordFreeze, JobPublishRequestV3,
  JobNextRequestV3, JobCloseRequestV3, JobAgentRequestV3, JobFetchActRequestV3,
} from './job-contract-requests.ts';

export { JOB_ERROR_CODES } from './job-contract-responses.ts';
export type {
  JobErrorCode, JobFailure, JobResult, JobEvent, JobNextValue, JobResponseValues, JobApiResponse,
  EventV3, NextValueV3, ResponseValuesV3, ApiResponseV3, JobEventV3, JobNextValueV3,
  JobResponseValuesV3, JobApiResponseV3,
} from './job-contract-responses.ts';

export { JOB_CONSUMER_AUTH_MODE } from './job-contract-host.ts';
export type {
  JobHostPorts, JobConsumerGrant, RecordHostHooks, JobRecordHostHooks,
} from './job-contract-host.ts';
