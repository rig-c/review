import {expect, test} from 'bun:test';
import {
  jobBody, jobBodyLimit, parseComments, parseJobRequest, requestDigest, sameCapability,
} from '../src/job-api.ts';
import {JOB_API_SCHEMA} from '../src/job-contract.ts';
import {jobFixture} from './helpers/job-api-fixture.ts';

function readBody(body: string | Uint8Array, length?: string, type = 'application/json') {
  const headers = new Headers();
  if (type) headers.set('Content-Type', type);
  if (length !== undefined) headers.set('Content-Length', length);
  return jobBody(new Request('http://127.0.0.1/', {method: 'POST', headers, body: Buffer.from(body)}));
}

test('job body counts UTF-8 bytes including padding and rejects malformed input', async () => {
  const json = '"한"';
  const exact = json + ' '.repeat(jobBodyLimit - Buffer.byteLength(json));
  expect(await readBody(exact, String(jobBodyLimit))).toBe('한');
  await expect(readBody(exact + ' ')).rejects.toThrow('JOB_BODY_LIMIT');
  for (const type of ['', 'text/plain']) {
    await expect(readBody('{}', '2', type)).rejects.toThrow('JOB_REQUEST_INVALID');
  }
  for (const raw of ['{"id":', '{}x', Uint8Array.of(34, 255, 34)]) {
    await expect(readBody(raw)).rejects.toThrow('JOB_REQUEST_INVALID');
  }
});

for (const length of ['-2', '1', '3']) {
  test('job body refuses inconsistent length ' + length, async () => {
    await expect(readBody('{}', length)).rejects.toThrow('JOB_REQUEST_INVALID');
  });
}

test('wire keys are scoped to one object and decoded before comparison', async () => {
  const valid = [{text: '"}:,{'}, {text: 'two'}];
  expect(await readBody(JSON.stringify(valid))).toEqual(valid);
  expect(await readBody(String.raw`{"te\u0078t":"ok"}`)).toEqual({text: 'ok'});
});
for (const raw of [
  '{"verb":"next","verb":"next"}',
  String.raw`{"source":{"sourceHash":"a","source\u0048ash":"b"}}`,
  '{"act":{"value":1,"value":2}}',
  String.raw`{"comments":[{"text":"a","te\u0078t":"b"}]}`,
]) {
  test('job body refuses repeated fields before dispatch ' + raw, async () => {
    await expect(readBody(raw)).rejects.toThrow('JOB_REQUEST_INVALID');
  });
}

const next = {schema: JOB_API_SCHEMA, jobId: 'job', requestId: 'request', verb: 'next', after: null, waitMs: 0} as const;
test('request and comment objects accept only declared own fields', () => {
  expect(parseJobRequest(next)).toEqual(next);
  expect(parseComments([{text: 'ok'}])).toEqual([{text: 'ok'}]);
  for (const key of ['__proto__', 'prototype', 'constructor']) {
    expect(() => parseJobRequest({...next, [key]: {}})).toThrow('JOB_REQUEST_INVALID');
    expect(() => parseComments([{text: 'ok', [key]: {}}])).toThrow('JOB_ACT_INVALID');
  }
  expect(() => parseComments([Object.create({text: 'inherited'})])).toThrow('JOB_ACT_INVALID');
  expect(() => parseJobRequest(Object.create(next))).toThrow('JOB_REQUEST_INVALID');
});

test('capabilities require a nonempty exact byte match', () => {
  expect(sameCapability('token', 'token')).toBe(true);
  for (const given of [null, '', 'tok', 'tokens', 'Token']) expect(sameCapability(given, 'token')).toBe(false);
  expect(sameCapability(null, '')).toBe(false);
  expect(sameCapability('', '')).toBe(false);
});

test('replay digest preserves JSON identity across object key order', () => {
  expect(requestDigest({a: 1, b: [2]})).toBe(requestDigest({b: [2], a: 1}));
  expect(requestDigest({a: [1, 2]})).not.toBe(requestDigest({a: [2, 1]}));
});
for (const value of [NaN, Infinity, -Infinity, 1n]) {
  test('replay digest refuses non-JSON number ' + String(value), () => {
    expect(() => requestDigest({items: [value]})).toThrow('JOB_REQUEST_INVALID');
  });
}

test('concurrent identical publish requests record a single generation and replay it', async () => {
  const f = await jobFixture();
  try {
    const request = await f.publishRequest();
    const replies = await Promise.all([f.call(request), f.call(request)]);
    const [first, second] = await Promise.all(replies.map(response => response.json()));
    expect(first).toMatchObject({ok: true, generation: 1});
    expect(second).toEqual(first);
    expect(f.session.status().generation).toBe(1);
    expect((await (await f.call(request)).json()).value).toEqual(first.value);
  } finally { await f.close(); }
});
