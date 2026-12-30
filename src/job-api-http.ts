import type { JobSession } from './job-session.ts';
import {canonicalJson} from './canonical-json.ts';
import {
  JOB_API_SCHEMA, JOB_API_V3_SCHEMA, jobCaptureBodyLimit, jobRawActMediaType, type AgentRequestV3,
  type FetchActRequestV3, type JobAgentRequest, type JobDisplayAcknowledgment, type JobFetchActRequest,
  type JobHostPorts, type JobPublicationMode, type JobResult,
} from './job-contract.ts';
import { JobError, jobId, jobSha } from './job-validation.ts';
import { jobObject } from './job-api-common.ts';
import { jobApiSchemaForMode, parseJobRequest } from './job-api-requests.ts';

export const jobBodyLimit = 256 * 1024;

const jobProgressBodyLimit = 1024;
const requestDeadlineMs = 10_000;

interface JobBodyObservation {
  bytes: number;
  limit?: number;
}

const jobBodyObservations = new WeakMap<Request, JobBodyObservation>();

/** Observe the existing reader's counts without cloning, draining or retaining a body. */
export function observeJobBody(request: Request): JobBodyObservation {
  const observation = {bytes: 0};
  jobBodyObservations.set(request, observation);
  return observation;
}

/** JSON.parse validates syntax but discards repeated names. Walk the valid wire
 * text once, decoding only property names and ignoring punctuation inside strings. */
function parseJobJson(text: string): unknown {
  const value: unknown = JSON.parse(text);
  const objects: Set<string>[] = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '{') objects.push(new Set());
    if (text[i] === '}') objects.pop();
    if (text[i] !== '"') continue;
    const start = i;
    while (text[++i] !== '"') {
      if (text[i] === '\\') i++;
    }
    const end = i + 1;
    while (/\s/.test(text[i + 1] ?? '')) i++;
    if (text[i + 1] !== ':') continue;
    const names = objects[objects.length - 1]!;
    const key: string = JSON.parse(text.slice(start, end));
    if (names.has(key)) throw new JobError('JOB_REQUEST_INVALID');
    names.add(key);
  }
  return value;
}

export async function jobBody(request: Request, maximum = jobBodyLimit, validateSize?: (value: unknown, size: number) => void): Promise<unknown> {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') ?? '')) {
    throw new JobError('JOB_REQUEST_INVALID');
  }
  const reader = request.body?.getReader();
  if (!reader) throw new JobError('JOB_REQUEST_INVALID');
  let timer: ReturnType<typeof setTimeout> | undefined;
  let abort: (() => void) | undefined;
  const interrupted = new Promise<never>((_resolve, reject) => {
    abort = () => reject(new JobError('JOB_REQUEST_INVALID', 'Request cancelled'));
    timer = setTimeout(abort, requestDeadlineMs);
    request.signal.addEventListener('abort', abort, { once: true });
    if (request.signal.aborted) abort();
  });
  try {
    const observation = jobBodyObservations.get(request);
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await Promise.race([reader.read(), interrupted]);
      if (done) break;
      size += value.length;
      if (observation) observation.bytes = size;
      if (size > maximum) throw new JobError('JOB_BODY_LIMIT', undefined, maximum);
      chunks.push(value);
    }
    const length = request.headers.get('content-length');
    if (length !== null && (!/^\d+$/.test(length) || Number(length) !== size)) {
      throw new JobError('JOB_REQUEST_INVALID');
    }
    const decoded = parseJobJson(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
    validateSize?.(decoded, size);
    const value = decoded as {kind?: string; capture?: unknown; value?: {meshEdits?: unknown; stage?: unknown}} | null;
    if (value?.value != null && Object.hasOwn(value.value, 'meshEdits') &&
        Buffer.byteLength(canonicalJson(value.value.meshEdits)) > jobBodyLimit) {
      throw new JobError('JOB_BODY_LIMIT', undefined, jobBodyLimit);
    }
    if (size > jobBodyLimit) {
      const hasCommentImages = ['comments', 'parts-verdict', 'review-verdict', 'checkpoint', 'signoff', 'reopen'].includes(value?.kind ?? '') &&
        /"png":"data:image\/png;base64,/.test(JSON.stringify(value?.value));
      const rigCapture = value?.kind === 'review-verdict' && value?.value?.stage === 'rig-review' && value.capture;
      if (!(maximum > jobBodyLimit && (rigCapture || hasCommentImages))) {
        throw new JobError('JOB_BODY_LIMIT', undefined, jobBodyLimit);
      }
    }
    return decoded;
  } catch (error) {
    void reader.cancel().catch(() => {});
    if (error instanceof JobError) throw error;
    throw new JobError('JOB_REQUEST_INVALID');
  } finally {
    clearTimeout(timer);
    if (abort) request.signal.removeEventListener('abort', abort);
    reader.releaseLock();
  }
}

export function jobFailure(error: unknown): { ok: false; error: { code: JobError['code']; message: string } } {
  const known = error instanceof JobError ? error : new JobError('JOB_STORAGE_FAILED');
  return { ok: false, error: { code: known.code, message: known.message } };
}

const responseHeaders = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };

/** The supplied origin is the actual listener origin, not a client header. */
export function createJobHostPorts(session: JobSession, origin: string): JobHostPorts {
  const parsed = new URL(origin);
  if (parsed.origin !== origin || parsed.protocol !== 'http:' || parsed.hostname !== '127.0.0.1') {
    throw new JobError('JOB_LOOPBACK_REQUIRED');
  }
  const base = `/jobs/${session.jobId}`;
  function gate(request: Request, path: string): void {
    const url = new URL(request.url);
    if (url.origin !== origin) throw new JobError('JOB_LOOPBACK_REQUIRED');
    if (request.method !== 'POST' || url.pathname !== path || url.search || url.hash) throw new JobError('JOB_REQUEST_INVALID');
  }
  async function uiCall<Value>(job: string, request: Request, path: string, action: (body: unknown) => Promise<Value>, maximum = jobBodyLimit): Promise<JobResult<Value>> {
    try {
      if (job !== session.jobId) throw new JobError('JOB_UNKNOWN');
      gate(request, path);
      session.authorize('ui', request.headers.get('X-Review-Capability'));
      return { ok: true, value: await action(await jobBody(request, maximum)) };
    } catch (error) {
      const observation = jobBodyObservations.get(request);
      if (observation && error instanceof JobError) observation.limit = error.byteLimit;
      return jobFailure(error);
    }
  }
  return {
    async handleJobApi(request) {
      let input: JobAgentRequest | AgentRequestV3 | JobFetchActRequest | FetchActRequestV3 | null = null;
      let responseSchema: typeof JOB_API_SCHEMA | typeof JOB_API_V3_SCHEMA = session.apiSchema;
      try {
        const cropUrl = new URL(request.url);
        const crop = new RegExp('^' + base + '/comment-crops/([a-f0-9]{64})\\.png$').exec(cropUrl.pathname);
        if (crop && request.method === 'GET' && cropUrl.origin === origin && !cropUrl.search && !cropUrl.hash) {
          session.authorize('ui-evidence', request.headers.get('X-Review-Capability'));
          return new Response(new Uint8Array(session.readCommentCrop(crop[1]!)),
            {headers: {...responseHeaders, 'Content-Type': 'image/png'}});
        }
        gate(request, base + '/api');
        const body = await jobBody(request, jobBodyLimit, (value, size) => {
          if (size > jobProgressBodyLimit && (value as { verb?: unknown } | null)?.verb === 'progress') {
            throw new JobError('JOB_REQUEST_INVALID');
          }
        });
        const mode: JobPublicationMode =
          session.publicationMode === 'record-and-package' &&
          body !== null &&
          typeof body === 'object' &&
          !Array.isArray(body) &&
          (body as { schema?: unknown }).schema === JOB_API_SCHEMA
            ? 'package-only'
            : session.publicationMode;
        responseSchema = jobApiSchemaForMode(mode);
        input = parseJobRequest(body, mode);
        if (input.jobId !== session.jobId) throw new JobError('JOB_UNKNOWN');
        session.authorize(input.verb === 'fetch-act' ? 'consumer' : 'agent', request.headers.get('authorization'));
        if (input.verb === 'fetch-act') {
          const accept = request.headers.get('accept');
          if (accept === jobRawActMediaType || accept === 'image/png') {
            if (request.signal.aborted) throw new JobError('JOB_REQUEST_INVALID');
            const bytes = session.readActExport(input.actId, accept === 'image/png');
            return new Response(new Uint8Array(bytes), {headers: {...responseHeaders,
              'Content-Type': accept, 'Content-Length': String(bytes.byteLength)}});
          }
          if (accept && accept !== '*/*' && accept !== 'application/json') throw new JobError('JOB_REQUEST_INVALID');
        }
        const value = await session.execute(input, request.signal);
        return Response.json({ schema: responseSchema, verb: input.verb, jobId: input.jobId, requestId: input.requestId,
          generation: session.status().generation, ok: true, value }, { headers: responseHeaders });
      } catch (error) {
        const failure = jobFailure(error);
        const status = failure.error.code.includes('CAPABILITY') || failure.error.code === 'JOB_AUTHORITY_REFUSED' ? 403 :
          failure.error.code === 'JOB_BODY_LIMIT' ? 413 : failure.error.code === 'JOB_REQUEST_INVALID' ? 400 : 409;
        return Response.json({ schema: responseSchema, verb: input?.verb ?? null, jobId: session.jobId,
          requestId: input?.requestId ?? null, generation: session.lastObservedGeneration, ...failure }, { status, headers: responseHeaders });
      }
    },
    subscribeJob: input => session.subscribe(input),
    ...(session.apiSchema === JOB_API_V3_SCHEMA ? {
      subscribeJobPage: (input: Parameters<JobHostPorts['subscribeJob']>[0]) => session.subscribe(input, true),
    } : {}),
    async readPublication(job, publication) {
      try {
        if (job !== session.jobId) throw new JobError('JOB_UNKNOWN');
        return { ok: true, value: session.displayPublication(publication) };
      } catch (error) { return jobFailure(error); }
    },
    commitUIAct: (job, request) => uiCall(job, request, base + '/ui/acts', body => session.commitUIAct(body), jobCaptureBodyLimit),
    ackDisplayed: (job, request) => uiCall(job, request, base + '/ui/displayed', async body => {
      const item = jobObject(body, ['publicationId', 'pageId', 'sourceHash']);
      const ack: JobDisplayAcknowledgment = {
        publicationId: jobId(item.publicationId), pageId: jobId(item.pageId), sourceHash: jobSha(item.sourceHash),
      };
      return session.ackDisplayed(ack);
    }),
    async jobLiveness(job) {
      try {
        if (job !== session.jobId) throw new JobError('JOB_UNKNOWN');
        return { ok: true, value: { active: session.status().status === 'active', busy: session.busy } };
      } catch (error) { return jobFailure(error); }
    },
  };
}
