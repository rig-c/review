import type {
  JOB_API_SCHEMA, JOB_API_V3_SCHEMA, JobCapabilities, JobCapabilitiesV3,
} from './job-contract-protocol.ts';
import type { JobId, JobCursor } from './job-contract-sources.ts';
import type { JobAct, ActV3 } from './job-contract-comments.ts';
import type {
  JobPendingAsk, JobPublication, PendingAskV3, PublicationV3,
} from './job-contract-publications.ts';
import type { JobProgressValueV3 } from './job-contract-requests.ts';

export const JOB_ERROR_CODES = [
  'JOB_REQUEST_INVALID',
  'JOB_HOST_SEED_CONFLICT',
  'JOB_BODY_LIMIT',
  'JOB_LOOPBACK_REQUIRED',
  'JOB_CAPABILITY_REQUIRED',
  'JOB_AUTHORITY_REFUSED',
  'JOB_UNKNOWN',
  'JOB_CLOSED',
  'JOB_GENERATION_STALE',
  'JOB_IDEMPOTENCY_CONFLICT',
  'JOB_FREEZE_REQUIRED',
  'JOB_RECORD_INCOMPLETE',
  'JOB_RECORD_MOVED',
  'JOB_SOURCE_INVALID',
  'JOB_ANSWERED_DIRECTION_FEEDBACK_INVALID',
  'JOB_PREVIOUS_BUILD_INVALID',
  'JOB_SOURCE_MISMATCH',
  'SCENE_REQUIRED',
  'SCENE_SOURCE_MISMATCH',
  'SCENE_CAMERA_REPORT_INVALID',
  'SCENE_CAMERA_REPORT_TOO_LARGE',
  'SCENE_CAMERA_MODEL_MISMATCH',
  'SCENE_CAMERA_CLIP_MISMATCH',
  'SCENE_CAMERA_CLOCK_INVALID',
  'SCENE_CAMERA_VIEW_INVALID',
  'DIRECTION_TAKE_MISMATCH',
  'JOB_SOURCE_UNRETAINABLE',
  'JOB_ROOT_REPLACED',
  'JOB_PUBLICATION_UNKNOWN',
  'JOB_SNAPSHOT_RECLAIMED',
  'JOB_ASK_INVALID',
  'JOB_ASK_SUPERSEDED',
  'JOB_ACT_UNKNOWN',
  'JOB_ACT_INVALID',
  'JOB_ACT_KIND_DISABLED',
  'JOB_ACT_SOURCE_STALE',
  'JOB_DISPLAY_MISMATCH',
  'JOB_STILL_CAPTURE_FAILED',
  'JOB_STILL_CAMERA_NOT_FIXED',
  'JOB_STILL_VIEW_UNSUPPORTED',
  'JOB_STILL_BINDING_MISMATCH',
  'JOB_STILL_UNAVAILABLE',
  'JOB_STILL_OUTPUT_FAILED',
  'JOB_CURSOR_INVALID',
  'JOB_STORAGE_FAILED',
  'JOB_AGENT_ISOLATION_HOLE',
  /** #1004: an option-set publication names one set twice (two subjects or two `sets` rows for one set). */
  'JOB_OPTION_SET_DUPLICATE',
  'JOB_CURRENT_RECORD_MISSING',
  'JOB_CURRENT_RECORD_MISMATCH',
  'JOB_CURRENT_OUTPUT_MISMATCH',
  'JOB_CANDIDATE_RECEIPT_MISMATCH',
  'JOB_CANDIDATE_TAKE_SEAL_MISMATCH',
] as const;
export type JobErrorCode = typeof JOB_ERROR_CODES[number];

export interface JobFailure {
  readonly ok: false;
  readonly error: {
    readonly code: JobErrorCode;
    /** Safe bounded detail only. No arbitrary worker text or private paths. */
    readonly message: string;
  };
}

export type JobResult<Value> = { readonly ok: true; readonly value: Value } | JobFailure;

export type JobEvent = {
  readonly cursor: JobCursor;
  readonly jobId: JobId;
  readonly generation: number;
} & (
  | { readonly type: 'published'; readonly publication: JobPublication }
  | { readonly type: 'pending'; readonly ask: JobPendingAsk }
  | { readonly type: 'act'; readonly act: JobAct }
  | { readonly type: 'closed'; readonly reason: string }
);

export interface JobNextValue {
  readonly capabilities?: JobCapabilities;
  readonly events: readonly JobEvent[];
  readonly cursor: JobCursor | null;
  readonly status: 'events' | 'timeout' | 'closed';
}

export interface JobResponseValues {
  readonly publish: JobPublication;
  readonly next: JobNextValue;
  readonly close: { readonly status: 'closed'; readonly cursor: JobCursor | null };
  readonly 'fetch-act': JobAct;
}

export type JobApiResponse = {
  [Verb in keyof JobResponseValues]: {
    readonly schema: typeof JOB_API_SCHEMA;
    readonly verb: Verb;
    readonly jobId: JobId;
    readonly requestId: string;
    readonly generation: number;
  } & JobResult<JobResponseValues[Verb]>;
}[keyof JobResponseValues];

export type EventV3 = {
  readonly cursor: JobCursor;
  readonly jobId: JobId;
  readonly generation: number;
} & (
  | { readonly type: 'published'; readonly publication: PublicationV3 }
  | { readonly type: 'pending'; readonly ask: PendingAskV3 }
  | { readonly type: 'act'; readonly act: ActV3 }
  | { readonly type: 'closed'; readonly reason: string }
);

export interface NextValueV3 {
  readonly capabilities?: JobCapabilities | JobCapabilitiesV3;
  readonly events: readonly EventV3[];
  readonly cursor: JobCursor | null;
  readonly status: 'events' | 'timeout' | 'closed';
}

export interface ResponseValuesV3 {
  readonly publish: PublicationV3;
  readonly progress: JobProgressValueV3;
  readonly next: NextValueV3;
  readonly close: { readonly status: 'closed'; readonly cursor: JobCursor | null };
  readonly 'fetch-act': ActV3;
}

export type ApiResponseV3 = {
  [Verb in keyof ResponseValuesV3]: {
    readonly schema: typeof JOB_API_V3_SCHEMA;
    readonly verb: Verb;
    readonly jobId: JobId;
    readonly requestId: string;
    readonly generation: number;
  } & JobResult<ResponseValuesV3[Verb]>;
}[keyof ResponseValuesV3];

export type JobEventV3 = EventV3;
export type JobNextValueV3 = NextValueV3;
export type JobResponseValuesV3 = ResponseValuesV3;
export type JobApiResponseV3 = ApiResponseV3;
