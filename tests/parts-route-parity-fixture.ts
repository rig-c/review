import {expect} from 'bun:test';
import {createHash} from 'node:crypto';
import {mkdtemp, realpath, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

export const capability = 'a'.repeat(64);
export const foreign = {Origin: 'https://foreign.invalid'};
export const partsPath = '/api/parts';
export const stagePath = '/api/stage-parts';
export const suffixes = ['', '/image/0', '/page/0'];
export const navigation = {headers: {'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document'}};
export const absent = '9'.repeat(80);
export const missing = 'Not found';
export const unavailable = 'PARTS_IMAGE_UNAVAILABLE';
export const workspaceRefusal = 'WORKSPACE_ROUTE_REFUSED';
export const jobInvalid = 'JOB_REQUEST_INVALID';
export const jobMissing = 'JOB_SOURCE_UNRETAINABLE';
export const needsCapability = 'REVIEW_CAPABILITY_REQUIRED: reopen with rig-review open to edit';
export const draftUnavailable = 'STAGE_DRAFT_UNAVAILABLE: no producer-compatible draft is supplied.';
export const draftStale = 'STAGE_DRAFT_STALE: the requested revision is pending or no longer applied.';
const documentCsp = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors ";
const reviewCsp = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self'; frame-src 'self'; connect-src 'self'; font-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";
const jobCsp = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";
const frontCsp = "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";
const sandboxCsp = "default-src 'none'; script-src 'none'; sandbox";
type Policy = 'parts' | 'stage' | 'review' | 'workspace' | 'job' | 'job-front' | 'capability';
const policies: Record<Policy, [csp: string | null, referrer: string | null]> = {
  parts: [documentCsp + "'none'", null],
  stage: [documentCsp + "'self'", 'no-referrer'],
  review: [reviewCsp, 'no-referrer'],
  workspace: [frontCsp, 'no-referrer'],
  job: [jobCsp, 'no-referrer'],
  'job-front': [jobCsp, 'no-referrer'],
  capability: [null, null],
};
export type Lane = {label: string; origin: string; prefix: string; base: string; capability?: string};
type Check = {
  status: number;
  policy: Policy;
  body?: string | Buffer;
  type?: string | null;
  length?: string | null;
  range?: string | null;
  media?: boolean;
  seal?: string;
  extra?: Record<string, string>;
};
type RequestOptions = {method?: 'GET' | 'HEAD' | 'POST' | 'PUT'; headers?: Record<string, string>; body?: string};
const applicationHeaders = [
  'content-type', 'content-length', 'content-disposition', 'content-encoding', 'content-security-policy',
  'cache-control', 'x-content-type-options', 'referrer-policy', 'accept-ranges', 'content-range',
  'etag', 'allow', 'vary', 'access-control-allow-origin',
  'x-difference-count', 'x-difference-covered', 'x-difference-compared',
];
export const rows: {label: string; status: number; headers: Record<string, string | null>; bodyBytes: number; bodySha256: string}[] = [];
export const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const numberHeader = (bytes: Buffer) => String(bytes.length);

// Keep the wire body intact. Request origins, capabilities and random routing keys never enter the receipt.
export async function read(lane: Lane, label: string, path: string, check: Check, request: RequestOptions = {}) {
  label = lane.label + '/' + label;
  const response = await fetch(lane.origin + lane.prefix + path, {
    ...request, redirect: 'manual', signal: AbortSignal.timeout(4_000),
  });
  const bytes = Buffer.from(await response.arrayBuffer());
  const headers = response.headers;
  const [csp, referrer] = policies[check.policy];
  for (const name of ['location', 'x-review-open-key', 'set-cookie', 'authorization', 'x-review-capability']) {
    expect(headers.get(name), label + ' ' + name).toBeNull();
  }
  const application = Object.fromEntries(applicationHeaders.map(name => [name, headers.get(name)]));
  rows.push({label, status: response.status, headers: application, bodyBytes: bytes.length, bodySha256: sha(bytes)});
  expect(response.status, label + ' body=' + (response.status === check.status ? '' : bytes.toString('utf8').slice(0, 250))).toBe(check.status);
  if (check.body !== undefined) expect(bytes.equals(Buffer.from(check.body)), label + ' exact body').toBe(true);
  const expectedHeaders = {
    'cache-control': check.seal ? 'private, max-age=31536000, immutable' : 'no-store',
    'x-content-type-options': 'nosniff',
    'content-security-policy': check.media ? sandboxCsp : csp,
    'referrer-policy': referrer,
    'content-type': check.type === undefined
      ? check.policy === 'workspace' || check.policy === 'job' && check.status === 200 ? 'application/json' : 'application/json;charset=utf-8'
      : check.type,
    'accept-ranges': check.media ? 'bytes' : null,
    'content-range': check.range ?? null,
    'etag': check.seal ? '"' + check.seal + '"' : null,
    'allow': null,
    'content-disposition': null,
    'access-control-allow-origin': null,
    ...check.extra,
  };
  for (const [name, value] of Object.entries(expectedHeaders)) expect(headers.get(name), label + ' ' + name).toBe(value);
  if (check.length !== undefined) expect(headers.get('content-length'), label + ' content-length').toBe(check.length);
  if (request.method !== 'HEAD' && headers.has('content-length')) {
    expect(headers.get('content-length'), label + ' body length').toBe(numberHeader(bytes));
  }
  return {bytes};
}

export function refusal(lane: Lane, label: string, path: string, status: number, message: string, policy: Policy, request: RequestOptions = {}, jobMessage = message) {
  const body = policy === 'job' || policy === 'job-front'
    ? JSON.stringify({ok: false, error: {code: message, message: jobMessage}})
    : JSON.stringify({error: message});
  const head = request.method === 'HEAD';
  return read(lane, label, path, {
    status, policy, body: head ? '' : body,
    ...(head ? {length: policy === 'job' ? null : String(Buffer.byteLength(body))} : {}),
  }, request);
}

export type Metadata = {
  schema: string; mode: 'parts' | 'atlas'; sourceHash: string; inspectionSourceHash?: string;
  readOnly?: boolean; differenceAvailable: boolean; draftUnavailable?: string;
  previousDraft?: {id: string; revision: string}; joinedVerdictBinding?: string; verdictFile: string;
  verdict: null; verdictStale: null; items: {imageHash?: string}[]; pages: unknown[];
};
export async function metadata(lane: Lane, policy: Policy, expected: Partial<Metadata>, request: RequestOptions = {}) {
  const get = await read(lane, 'metadata/get', lane.base, {status: 200, policy}, request);
  const data = JSON.parse(get.bytes.toString('utf8')) as Metadata;
  expect(data, lane.label).toMatchObject({schema: 'rig-review-parts-view/1', verdict: null, verdictStale: null, ...expected});
  // The job route sets no HEAD content-length; whether one appears is up to the Bun version.
  await read(lane, 'metadata/head', lane.base, {status: 200, policy, body: '', ...(policy === 'job' ? {} : {length: numberHeader(get.bytes)})}, {...request, method: 'HEAD'});
  return {get, data};
}

export function asset(lane: Lane, label: string, suffix: string, policy: Policy, bytes: Buffer, request: RequestOptions = {}) {
  return read(lane, label, lane.base + suffix, {
    status: 200, policy, body: request.method === 'HEAD' ? '' : bytes, type: 'image/png', media: true,
    ...(request.method === 'HEAD' ? {length: numberHeader(bytes)} : {}), ...(policy === 'job' ? {seal: sha(bytes)} : {}),
  }, request);
}

export async function ranges(lane: Lane, suffix: string, policy: Policy, bytes: Buffer) {
  const path = lane.base + suffix, size = bytes.length;
  const check = {policy, type: 'image/png', media: true, ...(policy === 'job' ? {seal: sha(bytes)} : {})};
  for (const method of ['GET', 'HEAD'] as const) {
    await read(lane, 'range/' + method, path, {
      ...check, status: 206, body: method === 'GET' ? bytes.subarray(0, 4) : '', range: 'bytes 0-3/' + size,
      ...(method === 'HEAD' ? {length: '4'} : {}),
    }, {method, headers: {Range: 'bytes=0-3'}});
  }
  await read(lane, 'range/eof', path, {...check, status: 416, body: '', length: '0', range: 'bytes */' + size},
    {headers: {Range: 'bytes=' + size + '-'}});
}

export const authorized = (lane: Lane) => ({
  Origin: lane.origin, 'X-Review-Capability': lane.capability ?? capability, 'Content-Type': 'application/json',
});
export async function closed(lane: Lane, base: string, message: string, policy: Policy, label: string) {
  for (const suffix of suffixes) {
    for (const method of ['GET', 'HEAD'] as const) {
      await refusal(lane, label + (suffix || '/metadata') + '/' + method, base + suffix, 404, message, policy, {method});
    }
  }
}

export async function temp<T>(run: (root: string) => Promise<T>) {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'review-parts-wire-'));
  try {return await run(root);}
  finally {await rm(root, {recursive: true, force: true});}
}
