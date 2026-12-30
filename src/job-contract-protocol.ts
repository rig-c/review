export const JOB_API_SCHEMA = 'rig-review/job-api@2' as const;
export const JOB_API_V3_SCHEMA = 'rig-review/job-api@3' as const;
export const JOB_ACT_SCHEMA = 'rig-review/act@2' as const;
/** New rig verdicts only. Store/reuse markers and all other acts retain @2. */
export const JOB_RIG_REVIEW_ACT_SCHEMA = 'rig-review/act@3' as const;
/** Record-source acts only under opt-in API@3. Package/image acts retain @2/@3. */
export const JOB_RECORD_ACT_SCHEMA = 'rig-review/act@4' as const;
/** New parts verdicts only. Historical @2 parts-verdict acts remain readable. */
export const JOB_PARTS_VERDICT_ACT_SCHEMA = 'rig-review/act@5' as const;
/** Fresh interview-picks, checkpoint, parts-verdict, rig/post review-verdict and signoff writers. Image-review stays @2. */
export const JOB_COMMENTS_ACT_SCHEMA = 'rig-review/act@6' as const;
/** @6 plus an optional per-comment `context` (#714). */
export const JOB_COMMENT_CONTEXT_ACT_SCHEMA = 'rig-review/act@7' as const;
/** @7 plus a mesh payload on a compiled rig's Request changes (#952). */
export const JOB_MESH_EDITS_ACT_SCHEMA = 'rig-review/act@8' as const;
/** A compiled rig's Request changes carrying chest landmarks (#990). */
export const JOB_CHEST_LANDMARKS_ACT_SCHEMA = 'rig-review/act@9' as const;
/** A person's comments on the displayed publication, sent without an ask (#1226). */
export const JOB_COMMENT_ONLY_ACT_SCHEMA = 'rig-review/act@10' as const;

export const JOB_PUBLICATION_MODES = ['package-only', 'record-and-package'] as const;
export type JobPublicationMode = typeof JOB_PUBLICATION_MODES[number];
export type JobApiSchema = typeof JOB_API_SCHEMA | typeof JOB_API_V3_SCHEMA;
export const jobStillByteLimit = 8 * 1024 * 1024;
export const jobCaptureBodyLimit = 12 * 1024 * 1024;
/** Full act plus its envelope; comment pixels use separate private storage. */
export const jobActDeliveryLimit = 16 * 1024 * 1024;
export const jobResponseBodyLimit = jobActDeliveryLimit + 64 * 1024;
export const jobRawActMediaType = 'application/vnd.rig-review.act+json';

export const JOB_ENABLED_ACT_KINDS = [
  'interview-picks',
  'checkpoint',
  'parts-verdict',
  'review-verdict',
  'signoff',
] as const;

export const JOB_RECORD_ACT_KINDS = [
  'interview-picks',
  'checkpoint',
  'signoff',
  'reopen',
] as const;

/** Standalone asks and acts for these kinds remain disabled. */
export const JOB_RESERVED_ACT_KINDS = ['described-correction', 'mesh-edit'] as const;
export type JobEnabledActKind = typeof JOB_ENABLED_ACT_KINDS[number];
export type RecordActKind = typeof JOB_RECORD_ACT_KINDS[number];
export type JobReservedActKind = typeof JOB_RESERVED_ACT_KINDS[number];
export type JobActKind = JobEnabledActKind | JobReservedActKind;

export interface JobCapabilities {}
export const JOB_CAPABILITIES: JobCapabilities = Object.freeze({});

export interface JobCapabilitiesV3 extends JobCapabilities {
  readonly recordPublication: true;
  readonly recordActSchema: typeof JOB_RECORD_ACT_SCHEMA;
  readonly progress: true;
}

export const JOB_CAPABILITIES_V3: JobCapabilitiesV3 = Object.freeze({
  recordPublication: true,
  recordActSchema: JOB_RECORD_ACT_SCHEMA,
  progress: true,
});

export type JobRecordActKind = RecordActKind;
