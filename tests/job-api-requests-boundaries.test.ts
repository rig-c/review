import {expect, test} from 'bun:test';
import {
  assertJobApiSchema, jobBody, jobWaitLimitMs, optionSetRefs, parseJobRequest, parseJobSelector, parsePublishResultV3,
} from '../src/job-api.ts';
import {JOB_API_SCHEMA, JOB_API_V3_SCHEMA} from '../src/job-contract.ts';

const first = {questionId: 'constructor', setId: 'toString'};
const second = {questionId: 'second', setId: 'next'};
const result = {kind: 'option-set' as const, ...first};
const base = {schema: JOB_API_SCHEMA, jobId: 'job', requestId: 'read', verb: 'next', after: null, waitMs: 0} as const;

test('each declared option set needs its own row, including both ends', () => {
  for (const hole of [0, 1, 2]) {
    const sets = new Array<typeof first>(3);
    for (let i = 0; i < 3; i++) if (i !== hole) sets[i] = i ? {...second, setId: String(i)} : first;
    expect(() => parsePublishResultV3({...result, sets})).toThrow('JOB_REQUEST_INVALID');
  }
});

test('an inherited option row cannot fill a hole', () => {
  class Rows extends Array<typeof first> { get 1() { return second; } }
  const sets = new Rows(2);
  sets[0] = first;
  expect(() => parsePublishResultV3({...result, sets})).toThrow('JOB_REQUEST_INVALID');
});

test('an inherited sets list cannot replace the single published set', () => {
  const inherited = Object.assign(Object.create({sets: [first, second]}), result);
  expect(optionSetRefs(inherited)).toEqual([first]);
  expect(() => parsePublishResultV3(inherited)).toThrow('JOB_REQUEST_INVALID');
});

test('option references preserve bounds, order and duplicate diagnostics', () => {
  const sets = Array.from({length: 64}, (_, i) => i ? {...second, setId: String(i)} : first);
  expect(parsePublishResultV3({...result, sets})).toEqual({...result, sets});
  expect(parsePublishResultV3(result)).toEqual(result);
  for (const invalid of [[first], [...sets, second], [second, first], [first, null]]) {
    expect(() => parsePublishResultV3({...result, sets: invalid})).toThrow('JOB_REQUEST_INVALID');
  }
  expect(() => parsePublishResultV3({...result, sets: [first, first]})).toThrow('is named twice');
});

test('an unknown schema cannot be accepted as its own expected value and silently become package-only', () => {
  const unknown = 'unknown' as typeof JOB_API_SCHEMA;
  expect(() => parseJobRequest({...base, schema: unknown}, unknown)).toThrow('JOB_API_SCHEMA_MISMATCH');
  expect(() => assertJobApiSchema(unknown, unknown)).toThrow('JOB_API_SCHEMA_MISMATCH');
});

test('request bounds are safe integers for both schemas, selectors and progress steps', () => {
  const schema = JOB_API_V3_SCHEMA;
  const line = {schema, jobId: base.jobId, requestId: base.requestId, verb: 'progress', seq: 1, phase: 'build'};
  for (const n of [NaN, Infinity, -Infinity, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    expect(() => parseJobSelector({kind: 'rig', version: n})).toThrow('JOB_REQUEST_INVALID');
    expect(() => parseJobRequest({...line, seq: n}, schema)).toThrow('JOB_REQUEST_INVALID');
    for (const api of [JOB_API_SCHEMA, JOB_API_V3_SCHEMA]) {
      expect(() => parseJobRequest({...base, schema: api, waitMs: n}, api)).toThrow('JOB_REQUEST_INVALID');
    }
  }
  expect(parseJobRequest({...base, waitMs: jobWaitLimitMs}).verb).toBe('next');
  expect(() => parseJobRequest({...base, waitMs: jobWaitLimitMs + 1})).toThrow('JOB_REQUEST_INVALID');
  expect(parseJobRequest({...line, step: {i: 1000, n: 1000}}, schema).verb).toBe('progress');
  for (const step of [{i: 0, n: 1}, {i: 2, n: 1}, {i: 1, n: 1001}]) {
    expect(() => parseJobRequest({...line, step}, schema)).toThrow('JOB_REQUEST_INVALID');
  }
});

test('wire reader rejects repeated decoded names, and request shape rejects foreign keys', async () => {
  const body = '{"result":{"kind":"package","k\\u0069nd":"plan"}}';
  const request = new Request('http://localhost/', {method: 'POST', headers: {'Content-Type': 'application/json'}, body});
  await expect(jobBody(request)).rejects.toMatchObject({code: 'JOB_REQUEST_INVALID'});
  for (const key of ['__proto__', 'constructor']) {
    expect(() => parseJobRequest({...base, [key]: 'next'})).toThrow('JOB_REQUEST_INVALID');
  }
  expect(() => parseJobRequest(Object.create(base))).toThrow('JOB_REQUEST_INVALID');
  expect(parseJobRequest(Object.assign(Object.create(null), base))).toEqual(base);
});

test('both modes preserve the wire shapes and refusal order of shared verbs', () => {
  for (const schema of [JOB_API_SCHEMA, JOB_API_V3_SCHEMA] as const) {
    const identity = {schema, jobId: 'job', requestId: 'request'};
    const mutation = {...identity, expectedGeneration: 0, idempotencyKey: 'key'};
    const freeze = {kind: 'producer-held', holdId: 'hold', record: null} as const;
    const pkg = {path: 'out', selector: null};
    const publish = {...mutation, verb: 'publish', result: schema === JOB_API_SCHEMA ? pkg : {kind: 'package', ...pkg}, freeze} as const;
    for (const request of [publish, {...identity, verb: 'fetch-act', actId: 'act'},
      {...mutation, verb: 'close', reason: 'complete'}, {...base, schema}]) {
      expect(JSON.stringify(parseJobRequest(request, schema))).toBe(JSON.stringify(request));
    }
    const invalid = {...publish, result: {...publish.result, path: '..'}, freeze: {kind: 'other'}};
    expect(() => parseJobRequest(invalid, schema)).toThrow(schema === JOB_API_SCHEMA ? 'JOB_FREEZE_REQUIRED' : 'JOB_REQUEST_INVALID');
    if (schema === JOB_API_V3_SCHEMA) {
      const record = {path: 'project.json', sha256: 'a'.repeat(64)} as const;
      const option = {...publish, schema, result, freeze: {...freeze, record}};
      expect(parseJobRequest(option, 'record-and-package')).toEqual(option);
    }
  }
});
