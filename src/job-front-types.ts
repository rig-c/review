import type {
  JOB_API_SCHEMA, JOB_ACT_SCHEMA, JobHostPorts, JobId, JobPublicationMode, JobReviewerBinding,
} from './job-contract.ts';
import type { JobSession } from './job-session.ts';
import type { JobWorkerOptions } from './job-worker.ts';

export interface JobHostRecord {
    schema: 'rig-review-job-host/1';
    apiSchema: typeof JOB_API_SCHEMA;
    actSchema: typeof JOB_ACT_SCHEMA;
    partsEnumeratorId: string | null;
    partsEnumeratorVersion: string | null;
    jobId: string;
    origin: string;
    fingerprint: string;
    pid: number;
    /** Absent on older records or when adding it would exceed the 65,536-byte metadata limit. */
    listenerIncarnation?: string;
    /** Absent on older records whose hook identity cannot be established. */
    readerId?: string | null;
    bindingId?: string | null;
    /** Present when the host runs in record-and-package mode. */
    publicationMode?: JobPublicationMode;
    recordReaderId?: string | null;
    seeded?: string;
}

export type JobHostListenerIncarnation = string;

export interface JobHostReuseBinding {
    readonly root: string;
    readonly stateDir: string;
    readonly fingerprint: string;
    readonly reviewer: JobReviewerBinding;
    readonly readerId: string | null;
    readonly bindingId: string | null;
    readonly partsEnumeratorId: string | null;
    readonly partsEnumeratorVersion: string | null;
    readonly apiSchema: typeof JOB_API_SCHEMA;
    readonly actSchema: typeof JOB_ACT_SCHEMA;
}

export interface JobHostReuseExpectation {
    readonly jobId: JobId;
    readonly origin: string;
    readonly listenerIncarnation: JobHostListenerIncarnation;
    readonly binding: JobHostReuseBinding;
}

export type JobHostAttachField =
    | 'jobId'
    | 'origin'
    | 'listenerIncarnation'
    | 'root'
    | 'stateDir'
    | 'fingerprint'
    | 'reviewer.id'
    | 'reviewer.role'
    | 'readerId'
    | 'bindingId'
    | 'partsEnumeratorId'
    | 'partsEnumeratorVersion'
    | 'apiSchema'
    | 'actSchema'
    | 'port'
    | 'seeded';

export type JobHostAttachFailure =
    | {
        readonly code: 'JOB_HOST_ATTACH_REFUSED';
        readonly reason: 'missing' | 'closed' | 'incarnation-missing' | 'replaced' | 'read' | 'probe' | 'stopped' | 'race';
        readonly phase: 'input' | 'state' | 'record' | 'probe' | 'adoption' | 'acceptance';
    }
    | {
        readonly code: 'JOB_HOST_REUSE_MISMATCH';
        readonly field: JobHostAttachField;
        readonly expected: string | null;
        readonly actual: string | null;
    };

/** Callers declare stable producer hook semantics. Equal IDs permit reuse across processes. */
export interface JobHostOptions extends JobWorkerOptions {
    readonly seeded?: {readonly seed: string; readonly at: string};
    readonly readerId?: string;
    readonly bindingId?: string;
    readonly partsEnumeratorId?: string;
    readonly onRefusal?: (event: {
        readonly code: string;
        readonly route: string;
        readonly bytes: number;
        readonly limit?: number;
    }) => void;
    readonly reuseOnly?: {
        readonly expected: JobHostReuseExpectation;
    };
}

export interface JobOwnerHost {
    readonly session: JobSession;
    readonly ports: JobHostPorts;
    readonly origin: string;
    readonly ownerUrl: string;
    readonly reused: boolean;
    readonly attachment: JobHostReuseExpectation | null;
    stop(): void;
}
