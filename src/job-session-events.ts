import {
  JOB_CAPABILITIES, JOB_CAPABILITIES_V3, jobActDeliveryLimit, type EventV3,
  type JobNextValue, type JobProgressLineV3, type JobProgressRequestV3, type JobProgressV3,
  type JobProgressValueV3, type JobPublicationMode, type NextValueV3,
} from './job-contract.ts';
import {jobWaitLimitMs} from './job-api.ts';
import {JobError, jobCropReferences, type StoredJob} from './job-store.ts';
import type {JobData, JobSubscription, SessionContext} from './job-session-types.ts';

export const maximumEventBytes = 512 * 1024;
const progressIntervalMs = 1000;

export function recordProgress(ctx: SessionContext, input: JobProgressRequestV3, signal: AbortSignal): JobProgressValueV3 {
  if (signal.aborted) throw new JobError('JOB_REQUEST_INVALID');
  const { seq, phase, text, step } = input, at = new Date().toISOString();
  let receipt: JobProgressValueV3 = { status: 'accepted', seq, at };
  ctx.store.update(ctx.jobId, null, fresh => {
    const { data } = fresh;
    data.progress = { seq, phase, ...(text !== undefined ? { text } : {}), ...(step ? { step } : {}), at, generation: data.generation };
    data.progressReceipt = { seq, at, writes: (data.progressReceipt?.writes ?? 0) + 1 };
    return { data };
  }, fresh => {
    ctx.checkRow(fresh);
    if (!fresh.active) throw new JobError('JOB_CLOSED');
    const previous = fresh.data.progressReceipt;
    if (!previous || seq > previous.seq) return false;
    receipt = { status: 'ignored', seq: previous.seq, at: previous.at };
    return true;
  });
  return receipt;
}

export function eventBatch(after: string | null, current: StoredJob<JobData>,
  mode: JobPublicationMode): JobNextValue | NextValueV3 {
  const events = current.data.events;
  const index = after === null ? -1 : events.findIndex(event => event.cursor === after);
  if (after !== null && index < 0) throw new JobError('JOB_CURSOR_INVALID');
  const batch: EventV3[] = [];
  let size = 0;
  for (const event of events.slice(index + 1, index + 65)) {
    const bytes = Buffer.byteLength(JSON.stringify(event));
    const metadataBytes = Buffer.byteLength(jobCropReferences(event));
    if (metadataBytes > maximumEventBytes || bytes > jobActDeliveryLimit) throw new JobError('JOB_BODY_LIMIT', 'Stored job event exceeds its delivery bound');
    if (batch.length && size + bytes > jobActDeliveryLimit) break;
    size += bytes;
    batch.push(event);
  }
  const cursor = batch.at(-1)?.cursor ?? after;
  const status = batch.length ? 'events' : current.active ? 'timeout' : 'closed';
  return {
    capabilities: mode === 'record-and-package' ? JOB_CAPABILITIES_V3 : JOB_CAPABILITIES,
    events: batch,
    cursor,
    status,
  };
}

export type Observation = {readonly revision: number; readonly mode: 'revision' | 'events'} | null;

export function waitForChange(listeners: Set<() => void>, readRevision: () => number, hasEvents: () => boolean,
  waitMs: number, signal: AbortSignal, observe: Observation): Promise<void> {
  let revision = observe?.revision ?? null;
  return new Promise<void>((resolve, reject) => {
    let poll: ReturnType<typeof setInterval> | undefined;
    let settled = false;
    const cleanup = () => { clearTimeout(timer); clearInterval(poll); listeners.delete(finish); signal.removeEventListener('abort', abort); };
    const finish = () => { if (settled) return; settled = true; cleanup(); resolve(); };
    const fail = (error: unknown) => { if (settled) return; settled = true; cleanup(); reject(error); };
    const abort = () => fail(new JobError('JOB_REQUEST_INVALID', 'Request cancelled'));
    const changed = () => {
      try {
        const observed = readRevision();
        if (observed === revision) return;
        if (observe?.mode === 'revision') return finish();
        // An act wait stays open across a write without a deliverable event (display receipt).
        revision = observed;
        if (hasEvents()) finish();
      }
      catch (error) { fail(error); }
    };
    const timer = setTimeout(finish, waitMs);
    listeners.add(finish);
    signal.addEventListener('abort', abort, { once: true });
    try {
      if (signal.aborted) abort();
      else if (revision !== null) {
        // Other sessions commit to the same store but cannot notify this instance's listeners.
        poll = setInterval(changed, 250);
        changed();
      } else if (hasEvents()) finish();
    } catch (error) { fail(error); }
  });
}

interface SubscriptionSource {
  readonly jobId: string;
  readonly mode: JobPublicationMode;
  readonly cadence: {last?: {seq: number; when: number}};
  assertOpen(): void;
  revision(): number;
  current(): StoredJob<JobData>;
  wait(after: string | null, waitMs: number, signal: AbortSignal, observe: Observation): Promise<void>;
}

export async function* subscribe(source: SubscriptionSource, input: JobSubscription, page: boolean):
  AsyncIterable<EventV3 | JobProgressLineV3> {
  if (!input || !Object.hasOwn(input, 'jobId') || !Object.hasOwn(input, 'after') ||
      !Object.hasOwn(input, 'signal') || typeof input.signal?.aborted !== 'boolean' ||
      typeof input.signal.addEventListener !== 'function' || typeof input.signal.removeEventListener !== 'function') {
    throw new JobError('JOB_REQUEST_INVALID');
  }
  const {signal} = input;
  if (input.jobId !== source.jobId) throw new JobError('JOB_UNKNOWN');
  let after = input.after;
  let delivered: JobProgressV3 | null | undefined;
  const line = (progress: JobProgressV3 | null): JobProgressLineV3 => ({
    type: 'progress', jobId: source.jobId, progress, now: new Date().toISOString(),
  });
  while (!signal.aborted) {
    // Read the scalar revision first so a commit between this snapshot and waiting is observed.
    const revision = source.revision();
    const current = source.current(), value = eventBatch(after, current, source.mode);
    const progress = current.data.progress ?? null;
    const displayed = delivered;
    if (page && displayed === undefined) {
      delivered = progress;
      yield line(delivered);
    } else if (page && displayed && (!progress || value.events.some(event =>
      event.type !== 'act' && event.generation > displayed.generation))) {
      delivered = null;
      yield line(null);
    }
    for (const event of value.events) {
      if (signal.aborted) return;
      source.assertOpen();
      after = event.cursor;
      yield event;
    }
    if (value.status === 'closed') return;
    if (value.events.length) continue;
    let waitMs = jobWaitLimitMs;
    if (page && progress && delivered?.seq !== progress.seq) {
      // Share the cadence across pages. Keep waiting for the trailing slot even when writes stop.
      const when = performance.now();
      const previous = source.cadence.last;
      if (!previous || previous.seq === progress.seq || when - previous.when >= progressIntervalMs) {
        if (previous?.seq !== progress.seq) source.cadence.last = { seq: progress.seq, when };
        delivered = progress;
        yield line(delivered);
        continue;
      }
      waitMs = Math.ceil(progressIntervalMs - (when - previous.when));
    }
    try { await source.wait(after, waitMs, signal, { revision, mode: 'revision' }); }
    catch (error) {
      if (signal.aborted && error instanceof JobError && error.code === 'JOB_REQUEST_INVALID') return;
      throw error;
    }
  }
}
