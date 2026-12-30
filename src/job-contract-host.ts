import type { JobPublicationReader } from './job-source-types.ts';
import type { JobEnabledActKind } from './job-contract-protocol.ts';
import type { JobId, JobPublicationId, JobCursor } from './job-contract-sources.ts';
import type { JOB_RECORD_READER_ID, RecordPublicationReader } from './job-contract-records.ts';
import type { ActV3 } from './job-contract-comments.ts';
import type { DisplayPublicationV3 } from './job-contract-publications.ts';
import type { JobDisplayReceipt } from './job-contract-submissions.ts';
import type { JobProgressLineV3 } from './job-contract-requests.ts';
import type { JobResult, EventV3 } from './job-contract-responses.ts';

export const JOB_CONSUMER_AUTH_MODE = 'writer-owned-sibling-fetch-capability' as const;

/** Trusted host ports for Lane B. Raw Requests preserve real Origin, capability,
 * size and abort context. A TypeScript value is never authentication evidence.
 * handleJobApi accepts agent verbs and consumer fetch only. The host wires UI
 * methods on separate closed same-origin routes, unavailable to agent tokens.
 * Subscriptions abort cleanly and replay only complete durable events.
 */
export interface JobHostPorts {
  handleJobApi(request: Request): Promise<Response>;
  subscribeJob(input: {
    readonly jobId: JobId;
    readonly after: JobCursor | null;
    readonly signal: AbortSignal;
  }): AsyncIterable<EventV3>;
  /** Front-only opt-in. Semantic subscribers keep the durable event stream above. */
  subscribeJobPage?(input: Parameters<JobHostPorts['subscribeJob']>[0]): AsyncIterable<EventV3 | JobProgressLineV3>;
  readPublication(jobId: JobId, publicationId: JobPublicationId): Promise<JobResult<DisplayPublicationV3>>;
  commitUIAct(jobId: JobId, request: Request): Promise<JobResult<ActV3>>;
  ackDisplayed(jobId: JobId, request: Request): Promise<JobResult<JobDisplayReceipt>>;
  jobLiveness(jobId: JobId): Promise<JobResult<{
    readonly active: boolean;
    readonly busy: boolean;
  }>>;
}

/** HQ-approved honest-agent-shortcut model. Create #184 owns creation and path
 * of a private writer-owned sibling binding outside project.json. Its versioned
 * record carries only the semantic job locator. The binding is never tracked,
 * present in unstaged project output, or shipped in templates/public examples/
 * fixtures. The writer reads its own binding. Agents never construct or carry it.
 * Actual separate-UID isolation remains required for Review's distinct state
 * unreadability test. No same-user forger-resistance claim is made here.
 *
 * The binding's random per-job bearer capability grants finalized act fetch
 * only, via exact loopback routes and Authorization. No next/status response
 * returns it. Human metadata alone never authenticates a fetch. The capability
 * dies at explicit close. Old project history cannot restore it. A new job
 * incarnation has a new grant. Invalid grants refuse by capability/authority
 * name and closed-job fetch refuses JOB_CLOSED. No self-service grant API exists.
 *
 * Create fetches a future mesh act, then passes its typed value IN PROCESS to
 * Parts' public exported API owned by Parts #1159. Parts reads neither Review
 * nor Create storage and takes no Create-project argument for that API. No active
 * rig-parts grant/audience is introduced. Standalone --delta remains legacy
 * outside this cycle. Mesh-edit stays reserved until its separate joint freeze.
 *
 * Consumer writers deduplicate actId before current-source checks, then validate
 * each new source and atomically commit writer result plus replay identity.
 * Replay returns the existing record. A new stale act refuses before mutation.
 * Verdict, sign-off and stage transition remain three separate consumer writes.
 */
export interface JobConsumerGrant {
  readonly mode: typeof JOB_CONSUMER_AUTH_MODE;
  readonly jobId: JobId;
  readonly operation: 'fetch-act';
  readonly actKinds: readonly JobEnabledActKind[];
  readonly lifetime: 'until-explicit-close';
}

export interface RecordHostHooks {
  readonly publicationMode: 'record-and-package';
  readonly readerId: typeof JOB_RECORD_READER_ID;
  readonly readPublished: JobPublicationReader;
  readonly readRecordPublished: RecordPublicationReader;
}

export type JobRecordHostHooks = RecordHostHooks;
