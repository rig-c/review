import {randomUUID} from 'node:crypto';
import {
  JOB_API_SCHEMA, type JOB_API_V3_SCHEMA, type JOB_ACT_SCHEMA,
  type ActV3, type AgentRequestV3, type EventV3, type JobAgentRequest, type JobDisplayAcknowledgment,
  type JobDisplayPublicationV3, type JobDisplayReceipt, type JobFetchActRequest, type JobFetchActRequestV3,
  type JobNextValue, type JobProgressLineV3, type JobPublicationMode, type JobReviewerBinding, type NextValueV3, type StatusV3,
} from './job-contract.ts';
import {jobApiSchemaForMode, jobWaitLimitMs, parseJobRequest, sameCapability} from './job-api.ts';
import {isRetainedRecordSource, retainedRigDraftVerdict, type JobRetainedSource, type JobRetainedSourceV3, type JobRootIdentity} from './job-source.ts';
import {JobError, type JobStore, jobCropReferences, type StoredJob} from './job-store.ts';
import {seededJobUuid, type ValidatedJobSeed} from './job-seeded.ts';
import {ackDisplayed, commitUIAct, readActExport} from './job-session-acts.ts';
import {eventBatch, maximumEventBytes, recordProgress, subscribe, waitForChange, type Observation} from './job-session-events.ts';
import {mutate} from './job-session-mutations.ts';
import {reclaimSnapshot, streamPublication} from './job-session-snapshots.ts';
import {openSession, ownEntry, projectClosure, sessionAct, sessionOptions} from './job-session-state.ts';
import type {JobData, JobEventPayload, JobSessionOptions, JobSubscription, SessionContext} from './job-session-types.ts';

/** Trusted daemon service. Only createJobHostPorts exposes network operations.
 * Source paths and credentials returned by the trusted host helpers below must
 * never enter an agent response. Create #184 installs its own private binding.
 */
export class JobSession {
  readonly jobId: string;
  readonly publicationMode: JobPublicationMode;
  readonly apiSchema: typeof JOB_API_SCHEMA | typeof JOB_API_V3_SCHEMA;
  private readonly store: JobStore<JobData>;
  private readonly listeners = new Set<() => void>();
  private readonly cadence: {last?: {seq: number; when: number}} = {};
  private readonly verifyRow: SessionContext['checkRow'];
  private operations = 0;
  private disposed = false;
  private observedGeneration: number;
  /** A strict attach shares the live host's store but not its in-process listeners. */
  private readonly attached: boolean;

  /** Last durable generation successfully read by this session. Requires no I/O. */
  get lastObservedGeneration(): number { return this.observedGeneration; }

  static openReadOnly(options: JobSessionOptions, jobId: string, seeded?: ValidatedJobSeed): JobSession {
    return new JobSession(options, { jobId }, seeded);
  }

  constructor(private readonly options: JobSessionOptions, readonlyTarget?: { readonly jobId: string },
    private readonly seeded?: ValidatedJobSeed) {
    this.options = sessionOptions(options);
    this.seeded = seeded && {...seeded};
    this.publicationMode = this.options.publicationMode ?? (this.options.readRecordPublished ? 'record-and-package' : 'package-only');
    this.apiSchema = jobApiSchemaForMode(this.publicationMode);
    this.attached = readonlyTarget !== undefined;
    const opened = openSession(this.options, readonlyTarget, this.seeded);
    this.store = opened.store;
    this.jobId = opened.jobId;
    this.observedGeneration = opened.generation;
    this.verifyRow = opened.checkRow;
    for (const key of ['jobId', 'publicationMode', 'apiSchema']) {
      Object.defineProperty(this, key, {writable: false, configurable: false});
    }
  }

  get busy(): boolean { return this.operations > 0; }

  private assertOpen(): void {
    if (this.disposed) throw new JobError('JOB_CLOSED');
  }

  private context(): SessionContext {
    this.assertOpen();
    return {
      jobId: this.jobId, options: this.options, seeded: this.seeded, store: this.store,
      current: () => this.readRow(),
      checkRow: row => { this.assertOpen(); this.verifyRow(row); },
      event: (data, value) => this.event(data, value),
      commitTime: () => this.commitTime(),
      notify: () => this.notify(),
    };
  }

  // Outstanding stream and close cleanup may still need the row after disposal.
  private readRow(): StoredJob<JobData> {
    const row = this.store.get(this.jobId);
    this.verifyRow(row);
    projectClosure(row);
    this.observedGeneration = row.data.generation;
    return row;
  }

  private current(): StoredJob<JobData> {
    this.assertOpen();
    return this.readRow();
  }

  /** Bootstrap delivery is private host work. Agent and owner credentials go to
   * their separate launch channels. The fetch grant is installed by Create's
   * writer-owned sibling adapter, never printed by the semantic CLI.
   */
  hostCredentials(): { agent: string; ui: string } {
    const { agentCapability, uiCapability } = this.current().data;
    return { agent: agentCapability, ui: uiCapability };
  }

  writerGrant(): { jobId: string; fetchCapability: string } {
    const current = this.current();
    if (!current.active || !current.data.fetchCapability) throw new JobError('JOB_CLOSED');
    return { jobId: this.jobId, fetchCapability: current.data.fetchCapability };
  }

  authorize(role: 'agent' | 'ui' | 'ui-evidence' | 'consumer', given: string | null): void {
    const current = this.current();
    if (role === 'consumer' && !current.active) throw new JobError('JOB_CLOSED');
    const ui = role === 'ui' || role === 'ui-evidence';
    const secret = role === 'agent' ? current.data.agentCapability : ui ? current.data.uiCapability :
      role === 'consumer' ? current.data.fetchCapability : null;
    if (typeof given !== 'string' || !secret || !sameCapability(given, ui ? secret : 'Bearer ' + secret)) {
      throw new JobError('JOB_CAPABILITY_REQUIRED');
    }
    if (role === 'ui' && !current.active) throw new JobError('JOB_CLOSED');
  }

  status(): StatusV3 {
    const current = this.current(), data = current.data;
    return {
      jobId: this.jobId, generation: data.generation, status: current.active ? 'active' : 'closed',
      publication: data.head ? data.publications[data.head].publication : null,
      pending: Object.values(data.asks).filter(ask => ask.status === 'pending'),
      cursor: data.events.at(-1)?.cursor ?? null,
    };
  }

  /** Internal synchronous owner acceptance snapshot. No external hooks run here. */
  inspectAttach<Value>(inspect: () => Value): Value {
    this.assertOpen();
    return this.store.inspect(() => { this.store.assertStorage(); return inspect(); });
  }

  attestation(): {
    readonly jobId: string;
    readonly status: 'active' | 'closed';
    readonly revision: number;
    readonly root: JobRootIdentity;
    readonly stateDir: string;
    readonly fingerprint: string;
    readonly reviewer: JobReviewerBinding;
    readonly apiSchema: typeof JOB_API_SCHEMA;
    readonly actSchema: typeof JOB_ACT_SCHEMA;
  } {
    const current = this.current();
    return {
      jobId: this.jobId,
      status: current.active ? 'active' : 'closed',
      revision: current.revision,
      root: structuredClone(current.data.root),
      stateDir: this.store.root,
      fingerprint: current.data.fingerprint,
      reviewer: structuredClone(current.data.reviewer),
      apiSchema: current.data.apiSchema,
      actSchema: current.data.actSchema,
    };
  }

  retainedSource(publicationId: string): JobRetainedSource {
    const retained = this.retainedSourceV3(publicationId);
    if (isRetainedRecordSource(retained)) {
      throw new JobError('JOB_SOURCE_UNRETAINABLE', 'Record publication has no package manifest');
    }
    return retained;
  }

  retainedSourceV3(publicationId: string): JobRetainedSourceV3 {
    const current = this.current();
    if (!current.active) throw new JobError('JOB_CLOSED');
    const stored = ownEntry(current.data.publications, publicationId);
    if (!stored) throw new JobError('JOB_PUBLICATION_UNKNOWN');
    return stored.retained;
  }

  displayPublication(publicationId: string): JobDisplayPublicationV3 {
    const current = this.current();
    if (!current.active) throw new JobError('JOB_CLOSED');
    const stored = ownEntry(current.data.publications, publicationId);
    if (!stored) throw new JobError('JOB_PUBLICATION_UNKNOWN');
    const base = `/jobs/${this.jobId}/publications/${publicationId}/instances/${stored.publication.instanceKey}/`;
    const rigDraftVerdict = retainedRigDraftVerdict(stored.retained);
    return { publication: stored.publication, ...(rigDraftVerdict ? {rigDraftVerdict: true as const} : {}), routes: { entry: base, apiBase: base + 'api/', assetsBase: base + 'assets/' } };
  }

  /** Internal front seam. A count covers preparation and the entire file stream. */
  async readPublicationResponse(publicationId: string,
    read: (retained: JobRetainedSourceV3) => Promise<Response>): Promise<Response> {
    const retained = this.retainedSourceV3(publicationId);
    const ctx = this.context();
    this.operations++;
    return streamPublication(ctx, publicationId, retained, read, () => this.finishOperation());
  }

  /** Internal maintenance, never an agent or consumer operation. */
  async reclaimSnapshot(publicationId: string, snapshotHash: string): Promise<void> {
    const ctx = this.context();
    this.operations++;
    try { await reclaimSnapshot(ctx, publicationId, snapshotHash); }
    finally { this.finishOperation(); }
  }

  private finishOperation(): void {
    this.operations--;
    if (this.disposed && !this.busy) this.store.close();
  }

  private commitTime(): string {
    return this.seeded?.at ?? new Date((this.options.now ?? Date.now)()).toISOString();
  }

  private eventCursor(data: JobData): string {
    const {seeded} = this;
    return seeded ? seededJobUuid('cursor', seeded.seed, this.jobId, data.events.length) : randomUUID();
  }

  private event(data: JobData, value: JobEventPayload): EventV3 {
    this.assertOpen();
    const event: EventV3 = { ...value, cursor: this.eventCursor(data), jobId: this.jobId, generation: data.generation };
    if (Buffer.byteLength(jobCropReferences(event)) > maximumEventBytes) {
      throw new JobError('JOB_BODY_LIMIT', 'Job event exceeds its delivery bound', maximumEventBytes);
    }
    data.events.push(event);
    if (value.type === 'published' || value.type === 'pending') delete data.progress;
    return event;
  }

  private notify(): void { for (const listener of this.listeners) listener(); }

  async execute(raw: JobAgentRequest | AgentRequestV3 | JobFetchActRequest | JobFetchActRequestV3, signal: AbortSignal): Promise<unknown> {
    this.assertOpen();
    if (!signal || typeof signal.aborted !== 'boolean') throw new JobError('JOB_REQUEST_INVALID');
    const input = parseJobRequest(raw, raw?.schema === JOB_API_SCHEMA ? 'package-only' : this.publicationMode);
    if (input.jobId !== this.jobId) throw new JobError('JOB_UNKNOWN');
    // An attached session never sees the live host's notify(), so it watches shared writes like subscribe.
    if (input.verb === 'next') return this.next(input.after, input.waitMs, signal, this.attached ? 'events' : false);
    if (input.verb === 'progress') return recordProgress(this.context(), input, signal);
    if (input.verb === 'fetch-act') return sessionAct(this.current(), input.actId);
    const ctx = this.context();
    this.operations++;
    try { return await mutate(ctx, input, signal); }
    finally { this.finishOperation(); }
  }

  /** Bounded immutable bytes selected only through the authenticated consumer port. */
  readActExport(actId: string, png: boolean): Buffer {
    return readActExport(this.context(), actId, png);
  }

  readCommentCrop(sha256: string): Buffer {
    const current = this.current();
    let referenced = false;
    jobCropReferences(current.data.events, hash => { if (hash === sha256) referenced = true; });
    if (typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sha256) || !referenced) {
      throw new JobError('JOB_ACT_UNKNOWN');
    }
    return this.store.readCrop(sha256);
  }

  ackDisplayed(input: JobDisplayAcknowledgment): JobDisplayReceipt {
    return ackDisplayed(this.context(), input);
  }

  async commitUIAct(raw: unknown): Promise<ActV3> {
    const ctx = this.context();
    this.operations++;
    try { return await commitUIAct(ctx, this.publicationMode, this.readPublicationResponse.bind(this), raw); }
    finally { this.finishOperation(); }
  }

  private events(after: string | null): JobNextValue | NextValueV3 {
    return eventBatch(after, this.current(), this.publicationMode);
  }

  /**
   * `observeWrites` polls the shared store revision for commits from other sessions. `'revision'` (subscribe)
   * wakes on any commit; `'events'` (an attached act wait) wakes only once a commit left an event to deliver.
   */
  private async next(after: string | null, waitMs: number, signal: AbortSignal,
    observeWrites: false | 'revision' | 'events' = false): Promise<JobNextValue | NextValueV3> {
    if (waitMs < 0 || waitMs > jobWaitLimitMs || !Number.isSafeInteger(waitMs)) throw new JobError('JOB_REQUEST_INVALID');
    if (signal.aborted) throw new JobError('JOB_REQUEST_INVALID', 'Request cancelled');
    // Capture before reading events so a commit between the read and listener registration still wakes us.
    const observe = observeWrites ? { revision: this.store.revision(this.jobId), mode: observeWrites } : null;
    const ready = this.events(after);
    if (ready.status !== 'timeout' || !waitMs) return ready;
    await this.waitForChange(after, waitMs, signal, observe);
    return this.events(after);
  }

  private waitForChange(after: string | null, waitMs: number, signal: AbortSignal, observe: Observation): Promise<void> {
    this.assertOpen();
    return waitForChange(this.listeners, () => this.store.revision(this.jobId),
      () => this.events(after).status !== 'timeout', waitMs, signal, observe);
  }

  subscribe(input: JobSubscription): AsyncIterable<EventV3>;
  subscribe(input: JobSubscription, page: true): AsyncIterable<EventV3 | JobProgressLineV3>;
  subscribe(input: JobSubscription, page = false): AsyncIterable<EventV3 | JobProgressLineV3> {
    return subscribe({
      jobId: this.jobId, mode: this.publicationMode, cadence: this.cadence,
      assertOpen: () => this.assertOpen(),
      revision: () => { this.assertOpen(); return this.store.revision(this.jobId); },
      current: () => this.current(),
      wait: (after, waitMs, signal, observe) => this.waitForChange(after, waitMs, signal, observe),
    }, {...input}, page);
  }

  dispose(): void {
    if (this.disposed) return;
    this.notify();
    this.disposed = true;
    if (!this.busy) this.store.close();
  }
}
