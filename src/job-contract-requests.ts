import type { JOB_API_SCHEMA, JOB_API_V3_SCHEMA } from './job-contract-protocol.ts';
import type { JobId, JobActId, JobCursor, JobFileIdentity, JobSelector } from './job-contract-sources.ts';
import type { RecordResult, ProjectRecord } from './job-contract-records.ts';

interface JobRequestBase {
  readonly schema: typeof JOB_API_SCHEMA;
  readonly jobId: JobId;
  readonly requestId: string;
}

interface JobMutation extends JobRequestBase {
  readonly expectedGeneration: number;
  readonly idempotencyKey: string;
}

export interface JobPublishRequest extends JobMutation {
  readonly verb: 'publish';
  readonly result: {
    /** Root-relative result designated by the producer, never a command. */
    readonly path: string;
    readonly selector: JobSelector | null;
  };
  readonly freeze: {
    readonly kind: 'producer-held';
    readonly holdId: string;
    /** Exact record used for selection, or null for a declared non-Create root. */
    readonly record: JobFileIdentity | null;
  };
}

export interface JobNextRequest extends JobRequestBase {
  readonly verb: 'next';
  readonly after: JobCursor | null;
  /** Bounded by the daemon. Waiting is abortable and never consumes an act. */
  readonly waitMs: number;
}

export interface JobCloseRequest extends JobMutation {
  readonly verb: 'close';
  readonly reason: string;
}

export type JobAgentRequest =
  | JobPublishRequest
  | JobNextRequest
  | JobCloseRequest;

/** Consumer fetch is a separate read-only transport, never a human-act writer. */
export interface JobFetchActRequest extends JobRequestBase {
  readonly verb: 'fetch-act';
  readonly actId: JobActId;
}

export interface PackageResultV3 {
  readonly kind: 'package';
  readonly path: string;
  readonly selector: JobSelector | null;
}

export type PublishResultV3 = PackageResultV3 | RecordResult;

export type RecordFreeze = Omit<JobPublishRequest['freeze'], 'record'> & {
  readonly record: ProjectRecord;
};

export type PublishRequestV3 = Omit<JobPublishRequest, 'schema' | 'result' | 'freeze'> & {
  readonly schema: typeof JOB_API_V3_SCHEMA;
} & (
  | {
    readonly result: Extract<PublishResultV3, { readonly kind: 'package' }>;
    readonly freeze: JobPublishRequest['freeze'];
  }
  | {
    readonly result: RecordResult;
    readonly freeze: RecordFreeze;
  }
);

export interface JobProgressV3 {
  readonly seq: number;
  readonly phase: 'ingest' | 'build' | 'measure' | 'publish' | 'other';
  readonly text?: string;
  readonly step?: { readonly i: number; readonly n: number };
  readonly at: string;
  readonly generation: number;
}

export type JobProgressRequestV3 = Omit<JobRequestBase, 'schema'> & Omit<JobProgressV3, 'at' | 'generation'> & {
  readonly schema: typeof JOB_API_V3_SCHEMA;
  readonly verb: 'progress';
};

export interface JobProgressValueV3 {
  readonly status: 'accepted' | 'ignored';
  readonly seq: number;
  readonly at: string;
}

/** Current host progress delivered only on the page stream. */
export interface JobProgressLineV3 {
  readonly type: 'progress';
  readonly jobId: JobId;
  readonly progress: JobProgressV3 | null;
  readonly now: string;
}

export type NextRequestV3 = Omit<JobNextRequest, 'schema'> & {
  readonly schema: typeof JOB_API_V3_SCHEMA;
};

export type CloseRequestV3 = Omit<JobCloseRequest, 'schema'> & {
  readonly schema: typeof JOB_API_V3_SCHEMA;
};

export type AgentRequestV3 =
  | PublishRequestV3
  | JobProgressRequestV3
  | NextRequestV3
  | CloseRequestV3;

export type FetchActRequestV3 = Omit<JobFetchActRequest, 'schema'> & {
  readonly schema: typeof JOB_API_V3_SCHEMA;
};

export type JobPublishResultV3 = PublishResultV3;

export type JobRecordFreeze = RecordFreeze;
export type JobPublishRequestV3 = PublishRequestV3;
export type JobNextRequestV3 = NextRequestV3;
export type JobCloseRequestV3 = CloseRequestV3;
export type JobAgentRequestV3 = AgentRequestV3;
export type JobFetchActRequestV3 = FetchActRequestV3;
