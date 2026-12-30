import type {
  JOB_API_SCHEMA, JOB_ACT_SCHEMA, JOB_RECORD_READER_ID, ActV3, EventV3, JobAct, JobDisplayReceipt,
  JobEvent, JobHostPorts, JobPartsEnumerator, JobPendingAsk, JobProgressV3, JobPublication,
  JobPublicationMode, JobReviewerBinding, PendingAskV3, PublicationV3, RecordPublicationReader,
} from './job-contract.ts';
import type {JobPublicationReader, JobRetainedSourceV3, JobRootIdentity} from './job-source.ts';
import type {JobStore, StoredJob} from './job-store.ts';
import type {ValidatedJobSeed} from './job-seeded.ts';

export type JobEventPayload =
  | { readonly type: 'published'; readonly publication: JobPublication | PublicationV3 }
  | { readonly type: 'pending'; readonly ask: JobPendingAsk | PendingAskV3 }
  | { readonly type: 'act'; readonly act: JobAct | ActV3 }
  | { readonly type: 'closed'; readonly reason: string };

interface StoredPublication {
  publication: JobPublication | PublicationV3;
  retained: JobRetainedSourceV3;
}

interface Replay {
  digest: string;
  value: unknown;
}

export interface JobData {
  apiSchema: typeof JOB_API_SCHEMA;
  actSchema: typeof JOB_ACT_SCHEMA;
  root: JobRootIdentity;
  fingerprint: string;
  seededIdentity?: string;
  reviewer: JobReviewerBinding;
  agentCapability: string;
  uiCapability: string;
  fetchCapability: string | null;
  generation: number;
  head: string | null;
  publications: Record<string, StoredPublication>;
  asks: Record<string, JobPendingAsk | PendingAskV3>;
  acts: Record<string, JobAct | ActV3>;
  events: (JobEvent | EventV3)[];
  replays: Record<string, Replay>;
  pages: Record<string, JobDisplayReceipt>;
  progress?: JobProgressV3;
  progressReceipt?: Pick<JobProgressV3, 'seq' | 'at'> & { writes: number };
}

export type JobSubscription = Parameters<JobHostPorts['subscribeJob']>[0];

export interface JobSessionOptions {
  readonly root: string;
  readonly stateDir: string;
  readonly fingerprint: string;
  readonly reviewer: JobReviewerBinding;
  readonly publicationMode?: JobPublicationMode;
  readonly readPublished?: JobPublicationReader;
  readonly readRecordPublished?: RecordPublicationReader;
  readonly recordReaderId?: typeof JOB_RECORD_READER_ID | (string & {});
  readonly partsEnumerator?: JobPartsEnumerator;
  /** Live publication commit clock, in epoch milliseconds. Defaults to Date.now. */
  readonly now?: () => number;
  /** Deterministic boundary hook for disposable concurrency controls only. */
  readonly afterSnapshot?: () => void | Promise<void>;
  readonly afterDirectorySync?: (path: string) => void;
}

export interface SessionContext {
  readonly jobId: string;
  readonly store: JobStore<JobData>;
  readonly options: JobSessionOptions;
  readonly seeded?: ValidatedJobSeed;
  current(): StoredJob<JobData>;
  checkRow(row: StoredJob<JobData>): void;
  event(data: JobData, value: JobEventPayload): EventV3;
  commitTime(): string;
  notify(): void;
}
