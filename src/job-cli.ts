import {randomUUID} from 'node:crypto';
import {JOB_API_SCHEMA, JOB_COMMENT_ONLY_ACT_SCHEMA, JOB_ENABLED_ACT_KINDS, jobResponseBodyLimit, JOB_RECORD_ACT_KINDS, JOB_RECORD_ACT_SCHEMA, type JobAgentRequest, type JobApiSchema, type JobNextRequest, type JobNextRequestV3, type JobNextValue} from './job-contract.ts';
import {assertJobApiSchema, jobFailure, jobId, jobInteger, jobObject, jobWaitLimitMs, parseJobRequest, parseRecordAct} from './job-api.ts';
import {JobError} from './job-store.ts';
import {flags, required, jobLocator, type JobCLIOptions} from './job-cli-input.ts';
import {fetchActCommand, parseConsumerAct} from './job-fetch-act.ts';
export type {JobCLIOptions} from './job-cli-input.ts';

const commonFlags = ['generation', 'key', 'request-id'];
const verbFlags: Record<string, readonly string[]> = {
  publish: [...commonFlags, 'result', 'selector', 'freeze-hold', 'record', 'record-hash'],
  next: ['after', 'wait-ms', 'request-id', 'until'],
  close: [...commonFlags, 'reason'],
};

function semanticJSON(value: string): unknown {
  try { return JSON.parse(value); }
  catch { throw new JobError('JOB_REQUEST_INVALID'); }
}

/** Public semantic request construction only. There is no act-writing or
 * consumer-fetch verb, no internal JSON input file and no Review state access.
 */
export function parseJobCLI(args: readonly string[]): { readonly endpoint: string; readonly request: JobAgentRequest; readonly waitUntilActMs?: number } {
  const [verb, locator, ...rest] = args;
  if (!Object.hasOwn(verbFlags, verb)) {
    throw new JobError('JOB_REQUEST_INVALID', `Unknown session subcommand: ${verb ?? '(missing)'}`);
  }
  const {url, job} = jobLocator(locator);
  const values = flags(rest, verbFlags[verb]);
  const base = { schema: JOB_API_SCHEMA, verb, jobId: job, requestId: values.get('request-id') ?? randomUUID() };
  let payload: unknown;
  let waitUntilActMs: number | undefined;
  if (verb === 'next') {
    let waitMs = Number(values.get('wait-ms') ?? '0');
    if (values.has('until')) {
      if (values.get('until') !== 'act' || !Number.isSafeInteger(waitMs) || waitMs < 1 || waitMs > jobActWaitLimitMs) {
        throw new JobError('JOB_REQUEST_INVALID');
      }
      waitUntilActMs = waitMs;
      waitMs = Math.min(waitMs, jobWaitLimitMs);
    }
    payload = { ...base, after: values.get('after') ?? null, waitMs };
  } else {
    const mutation = { ...base, expectedGeneration: Number(required(values, 'generation')), idempotencyKey: required(values, 'key') };
    switch (verb) {
      case 'publish': {
        const recordPath = values.get('record'), recordHash = values.get('record-hash');
        if ((recordPath === undefined) !== (recordHash === undefined)) throw new JobError('JOB_REQUEST_INVALID');
        payload = { ...mutation, result: { path: required(values, 'result'), selector: semanticJSON(values.get('selector') ?? 'null') },
          freeze: { kind: 'producer-held', holdId: required(values, 'freeze-hold'),
            record: recordPath === undefined ? null : { path: recordPath, sha256: recordHash } } };
        break;
      }
      case 'close':
        payload = { ...mutation, reason: required(values, 'reason') };
        break;
    }
  }
  const request = parseJobRequest(payload);
  if (request.verb === 'fetch-act') throw new JobError('JOB_AUTHORITY_REFUSED');
  return { endpoint: `${url.origin}/jobs/${job}/api`, request, ...(waitUntilActMs === undefined ? {} : {waitUntilActMs}) };
}

async function readJobResponse(response: Response, interrupted?: Promise<never>,
  schema: JobApiSchema = JOB_API_SCHEMA): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw new JobError('JOB_REQUEST_INVALID');
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await (interrupted ? Promise.race([reader.read(), interrupted]) : reader.read());
      if (done) break;
      size += value.byteLength;
      if (size > jobResponseBodyLimit) {
        try { void reader.cancel().catch(() => {}); } catch {}
        throw new JobError('JOB_BODY_LIMIT');
      }
      chunks.push(value);
    }
  } catch (error) {
    if (interrupted) {
      try { void reader.cancel().catch(() => {}); } catch {}
    }
    throw error;
  } finally {
    reader.releaseLock();
  }
  let value: unknown;
  try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, size))); }
  catch { throw new JobError('JOB_REQUEST_INVALID'); }
  assertJobApiSchema(value !== null && typeof value === 'object' ? (value as { schema?: unknown }).schema : undefined, schema);
  return value;
}

/** Check the complete existing next batch before accepting its read cursor. */
function nextValue(value: unknown, request: JobNextRequest | JobNextRequestV3): JobNextValue {
  const result = jobObject(value, ['schema', 'verb', 'jobId', 'requestId', 'generation', 'ok', 'value']);
  if (result.ok !== true || result.verb !== 'next' || result.jobId !== request.jobId) throw new JobError('JOB_REQUEST_INVALID');
  jobInteger(result.generation);
  const batch = jobObject(result.value, ['capabilities', 'events', 'cursor', 'status']);
  if (!Array.isArray(batch.events) || !['events', 'timeout', 'closed'].includes(batch.status as string)) throw new JobError('JOB_REQUEST_INVALID');
  if (batch.cursor !== null) jobId(batch.cursor);
  for (const raw of batch.events) {
    const event = jobObject(raw, ['cursor', 'jobId', 'generation', 'type', 'publication', 'ask', 'act', 'reason']);
    jobId(event.cursor);
    jobInteger(event.generation);
    if (event.jobId !== request.jobId) throw new JobError('JOB_REQUEST_INVALID');
    switch (event.type) {
      case 'act': {
        const actId = jobId((event.act as {actId?: unknown} | null)?.actId);
        // A record-and-package host also finalizes record acts; the act's own schema picks the decoder.
        if ((event.act as {schema?: unknown}).schema === JOB_RECORD_ACT_SCHEMA) {
          const act = parseRecordAct(event.act);
          if (act.jobId !== request.jobId || act.actId !== actId ||
              !(JOB_RECORD_ACT_KINDS as readonly string[]).includes(act.kind)) throw new JobError('JOB_ACT_INVALID');
          break;
        }
        const act = parseConsumerAct(Buffer.from(JSON.stringify(event.act)), request.jobId, actId);
        // #1226: an act@10 answers no ask, so its kind is not an ask kind; its decoder already proved the shape.
        const commentOnly = act.schema === JOB_COMMENT_ONLY_ACT_SCHEMA && act.kind === 'comments';
        if (!commentOnly && !(JOB_ENABLED_ACT_KINDS as readonly string[]).includes(act.kind)) throw new JobError('JOB_ACT_INVALID');
        break;
      }
      case 'published':
      case 'pending': {
        const payload = event.type === 'published' ? event.publication : event.ask;
        if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) throw new JobError('JOB_REQUEST_INVALID');
        break;
      }
      case 'closed':
        if (typeof event.reason !== 'string') throw new JobError('JOB_REQUEST_INVALID');
        break;
      default: throw new JobError('JOB_REQUEST_INVALID');
    }
  }
  const last = batch.events.at(-1);
  if (batch.cursor !== (last?.cursor ?? request.after) || (batch.status === 'events') !== (batch.events.length > 0)) {
    throw new JobError('JOB_REQUEST_INVALID');
  }
  return batch as unknown as JobNextValue;
}

/** The longest whole act wait an agent may ask for; each server `next` stays within `jobWaitLimitMs`. */
export const jobActWaitLimitMs = 600_000;

/** Outcome of one bounded act wait. `value` is the verbatim accepted response envelope. */
export type JobActWaitResult =
  | {readonly kind: 'act' | 'closed'; readonly value: unknown; readonly batch: JobNextValue}
  | {readonly kind: 'refused'; readonly value: unknown}
  | {readonly kind: 'timeout'; readonly value: unknown; readonly batch: JobNextValue | null; readonly cursor: string | null};

/** One `next` exchange. The transport must honour `signal` and return the response unread. */
export type JobNextTransport = (request: JobNextRequest | JobNextRequestV3, signal: AbortSignal) => Promise<Response>;

/**
 * Transport-independent act wait shared by `job next --until act` and the host-bound
 * `waitForJobAct`: cursor progression, one monotonic deadline, caller cancellation and
 * the act / closed / refusal / timeout outcome. Caller cancellation rejects with its reason.
 */
export async function waitForActBatch(send: JobNextTransport, initial: JobNextRequest | JobNextRequestV3, waitMs: number,
  signal?: AbortSignal): Promise<JobActWaitResult> {
  const controller = new AbortController();
  const timeout = new Error('JOB_NEXT_TIMEOUT');
  const cancel = () => controller.abort(signal?.reason);
  signal?.addEventListener('abort', cancel, {once: true});
  if (signal?.aborted) cancel();
  const deadline = performance.now() + waitMs;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expire = () => {
    if (controller.signal.aborted) return;
    const budget = deadline - performance.now();
    if (budget <= 0) controller.abort(timeout);
    else timer = setTimeout(expire, Math.ceil(budget));
  };
  timer = setTimeout(expire, waitMs);
  const interrupted = new Promise<never>((_resolve, reject) => {
    controller.signal.addEventListener('abort', () => reject(controller.signal.reason), {once: true});
    if (controller.signal.aborted) reject(controller.signal.reason);
  });
  // Pre-cancellation can reject before the first network race is installed.
  void interrupted.catch(() => {});
  function remaining(): number {
    const budget = deadline - performance.now();
    if (!controller.signal.aborted && budget <= 0) controller.abort(timeout);
    controller.signal.throwIfAborted();
    return budget;
  }
  let after = initial.after;
  let lastResponse: unknown;
  let lastBatch: JobNextValue | null = null;
  try {
    for (;;) {
      const budget = remaining();
      const request = {...initial, after, waitMs: Math.max(0, Math.floor(Math.min(budget, jobWaitLimitMs)))};
      // An empty window that ended under a millisecond before the deadline would otherwise
      // repeat zero-wait reads until it; sit out that remainder without another request.
      if (!request.waitMs && lastBatch?.events.length === 0) await interrupted;
      // A delayed transport must also dispose its body if cancellation won the race.
      const pending = send(request, controller.signal).then(response => {
        if (controller.signal.aborted) {
          try { void response.body?.cancel().catch(() => {}); } catch {}
          controller.signal.throwIfAborted();
        }
        return response;
      });
      const response = await Promise.race([pending, interrupted]);
      const value = await readJobResponse(response, interrupted, initial.schema);
      remaining();
      if (!response.ok || (value as {ok?: unknown}).ok === false) return {kind: 'refused', value};
      const batch = nextValue(value, request);
      remaining();
      if (batch.events.some(event => event.type === 'act')) return {kind: 'act', value, batch};
      if (batch.status === 'closed' || batch.events.some(event => event.type === 'closed')) return {kind: 'closed', value, batch};
      lastResponse = value;
      lastBatch = batch;
      after = batch.cursor;
    }
  } catch (error) {
    if (!controller.signal.aborted && performance.now() >= deadline) controller.abort(timeout);
    if (controller.signal.reason !== timeout) throw error;
    return {kind: 'timeout', value: lastResponse, batch: lastBatch, cursor: after};
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}

async function waitForAct(endpoint: string, initial: JobNextRequest, waitMs: number, capability: string,
  write: (text: string) => void, options: JobCLIOptions): Promise<void> {
  const result = await waitForActBatch((request, signal) => (options.fetch ?? fetch)(endpoint, {
    method: 'POST', redirect: 'error', signal,
    headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + capability},
    body: JSON.stringify(request),
  }), initial, waitMs, options.signal);
  if (result.kind === 'timeout') {
    if (result.value !== undefined) write(JSON.stringify(result.value));
    console.error('JOB_NEXT_TIMEOUT');
    process.exitCode = 3;
    return;
  }
  write(JSON.stringify(result.value));
  if (result.kind === 'act') return;
  if (result.kind === 'closed') console.error('JOB_CLOSED');
  process.exitCode = 1;
}

export async function jobCommand(args: readonly string[], options: JobCLIOptions = {}): Promise<void> {
  if (args[0] === 'fetch-act') return fetchActCommand(args, options);
  const write = options.write ?? (text => console.log(text));
  if (args[0] === 'open') {
    if (args.length !== 2 || !options.open) throw new JobError('JOB_AUTHORITY_REFUSED', 'Managed job opening requires the Review host');
    write((await options.open(args[1])).ownerUrl);
    return;
  }
  const input = parseJobCLI(args);
  const capability = options.agentCapability ?? process.env.RIG_REVIEW_JOB_AGENT_CAPABILITY;
  if (!capability) throw new JobError('JOB_CAPABILITY_REQUIRED');
  if (input.waitUntilActMs !== undefined && input.request.verb === 'next') {
    return waitForAct(input.endpoint, input.request, input.waitUntilActMs, capability, write, options);
  }
  const response = await (options.fetch ?? fetch)(input.endpoint, {
    method: 'POST', redirect: 'error', signal: options.signal,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + capability },
    body: JSON.stringify(input.request),
  });
  const value = await readJobResponse(response);
  write(JSON.stringify(value));
  if (!response.ok) process.exitCode = 1;
}

if (import.meta.main) {
  jobCommand(Bun.argv.slice(2)).catch(error => {
    console.error(JSON.stringify(jobFailure(error)));
    process.exitCode = 1;
  });
}
