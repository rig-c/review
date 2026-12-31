import {expect} from 'bun:test';
import {createHash} from 'node:crypto';
import {type JobHostOptions} from '../src/job-front.ts';

export const local = '/api/local-comments', paired = '/api/compare/session';
export const cap = 'a'.repeat(64), foreign = 'http://127.0.0.1:1', staleHash = '0'.repeat(64);
export const workspaceDenied = 'WORKSPACE_ROUTE_REFUSED';
export const capabilityRequired = 'REVIEW_CAPABILITY_REQUIRED: reopen with rig-review open to edit';
export const sameOrigin = 'Same-origin Origin required';
export const commentText = '  경계 🐈  edge\t ';
export const sendId = '10000000-0000-4000-8000-000000000001';
export const uuidToken = (suffix: string) => '10000000-0000-4000-8000-00000000000' + suffix;
export const iso = '2000-01-01T00:00:00.000Z';
export const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
export const mib = 1024 * 1024, ordinaryLimit = 256 * 1024, captureLimit = 12 * mib;
export const json = JSON.stringify;
export const sha = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
export const octets = (value: string) => Buffer.byteLength(value);
export const err = (error: string) => json({error});

export type Policy = 'review' | 'parts' | 'workspace' | 'capability' | 'job' | 'agent';
const policies: Record<Policy, {csp?: string; referrer?: string; media: string}> = {
  review: {csp: "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self'; frame-src 'self'; connect-src 'self'; font-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'", referrer: 'no-referrer', media: 'application/json;charset=utf-8'},
  parts: {csp: "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'", media: 'application/json;charset=utf-8'},
  workspace: {csp: "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'", referrer: 'no-referrer', media: 'application/json'},
  capability: {media: 'application/json;charset=utf-8'},
  job: {csp: "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'", referrer: 'no-referrer', media: 'application/json;charset=utf-8'},
  agent: {media: 'application/json;charset=utf-8'},
};

export type Lane = {name: string; origin: string; prefix: string; capability: string; policy: Policy};
export type Refusal = Parameters<NonNullable<JobHostOptions['onRefusal']>>[0];
export type RequestCase = {
  method?: 'GET' | 'HEAD' | 'POST' | 'PUT';
  path?: string;
  body?: string;
  chunked?: boolean;
  origin?: string | null;
  capability?: string | null;
  media?: string;
  headers?: Record<string, string>;
};
export type Row = {
  label: string;
  method: string;
  requestBody: 'none' | 'declared' | 'chunked';
  requestBytes: number;
  status: number;
  headers: Record<string, string>;
  bodyBytes: number;
  bodySha256: string;
  observer?: Refusal[];
  storedSha256?: string;
};

/** Change only the exact occurrences of fields already checked against the backing record. */
export function stableBytes(raw: string, fields: readonly (readonly [key: string, actual: string, stable: string])[]) {
  for (const [key, actual, stable] of fields) {
    const spelling = json(key) + ':';
    const compact = spelling + json(actual);
    const indented = spelling + ' ' + json(actual);
    const token = raw.includes(compact) ? compact : indented;
    expect(raw.split(token)).toHaveLength(2);
    expect(octets(actual)).toBe(octets(stable));
    raw = raw.replace(token, token.replace(json(actual), json(stable)));
  }
  return raw;
}

export function assertTime(value: string) {
  expect(value).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  expect(new Date(value).toISOString()).toBe(value);
}

export function pad(raw: string, size: number) {
  expect(octets(raw)).toBeLessThan(size);
  const body = raw + ' '.repeat(size - octets(raw));
  expect(octets(body)).toBe(size);
  return body;
}

function streamed(raw: string) {
  const bytes = Buffer.from(raw);
  // Split the encoded comment mid-codepoint when present, before sending the padding.
  const split = Math.max(1, bytes.indexOf(Buffer.from('경')) + 1);
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes.subarray(0, split));
      controller.enqueue(bytes.subarray(split));
      controller.close();
    },
  });
}

export function wire(rows: Row[], lane: Lane, method: NonNullable<RequestCase['method']>, path: string) {
  async function read(label: string, request: RequestCase, status: number, policy: Policy) {
    label = lane.name + '/' + label;
    const headers = new Headers(request.headers);
    if (request.origin !== null) headers.set('Origin', request.origin ?? lane.origin);
    if (request.capability !== null) headers.set('X-Review-Capability', request.capability ?? lane.capability);
    headers.set('Content-Type', request.media ?? 'application/json');
    const body = request.body === undefined ? undefined : request.chunked ? streamed(request.body) : Buffer.from(request.body);
    const verb = request.method ?? method;
    const response = await fetch(lane.origin + lane.prefix + (request.path ?? path), {
      method: verb, headers, body, redirect: 'manual',
    });
    const bytes = Buffer.from(await response.arrayBuffer());
    const raw = bytes.toString('utf8');
    expect(Buffer.from(raw).equals(bytes), label + ' UTF-8').toBe(true);
    expect(response.status, label + ' ' + (response.status === status ? '' : raw.slice(0, 250))).toBe(status);

    const {csp, referrer, media} = policies[policy];
    const application = Object.fromEntries([...response.headers].filter(([key]) =>
      !['date', 'connection', 'keep-alive', 'transfer-encoding'].includes(key)));
    const chunkedResponse = lane.name === 'managed-compare' && status === 200 && verb !== 'HEAD';
    expect(application, label + ' headers').toEqual({
      'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-type': media,
      ...(csp ? {'content-security-policy': csp} : {}),
      ...(referrer ? {'referrer-policy': referrer} : {}),
      ...(!chunkedResponse ? {'content-length': verb === 'HEAD' ? application['content-length'] : String(bytes.length)} : {}),
    });
    const row: Row = {label, method: verb,
      requestBody: request.body === undefined ? 'none' : request.chunked ? 'chunked' : 'declared',
      requestBytes: octets(request.body ?? ''), status: response.status, headers: application,
      bodyBytes: bytes.length, bodySha256: sha(bytes)};
    rows.push(row);
    return {row, raw};
  }

  async function exact(label: string, request: RequestCase, status: number, expected: string, policy = lane.policy) {
    const result = await read(label, request, status, policy);
    const head = request.method === 'HEAD';
    expect(result.raw, result.row.label).toBe(head ? '' : expected);
    if (head) expect(result.row.headers['content-length'], result.row.label).toBe(String(octets(expected)));
    return result;
  }
  return {read, exact, method};
}
