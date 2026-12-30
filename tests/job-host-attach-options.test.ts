import {afterEach, expect, test} from 'bun:test';
import {join} from 'node:path';
import {
  JOB_ACT_SCHEMA,
  JOB_API_SCHEMA,
  startJobHost,
  type JobHostOptions,
  type JobHostReuseExpectation,
  type JobOwnerHost,
} from '../src/job-host.ts';
import {baseOptions, cloneExpected, createJobHostAttachFixtures, observed, originalFetch} from './helpers/job-host-attach.ts';

const {createFixture, hosts, cleanup} = createJobHostAttachFixtures();
afterEach(cleanup);

test('input validation rejects malformed reuseOnly and options before any filesystem, SQLite, listener, or callback side effects', async () => {
  const f = await createFixture();
  const missingState = join(f.scratch, 'never-created-state');
  let callbackCalls = 0;
  const options: JobHostOptions = {
    ...baseOptions(f),
    stateDir: missingState,
    readPublished: async () => { callbackCalls++; return f.getContext(); },
    installWriterBinding: () => { callbackCalls++; },
  };
  const validExpected: JobHostReuseExpectation = {
    jobId: 'job-valid-1',
    origin: 'http://127.0.0.1:41234',
    listenerIncarnation: '00000000-0000-4000-8000-000000000001',
    binding: {
      root: f.root,
      stateDir: missingState,
      fingerprint: options.fingerprint,
      reviewer: {id: 'declared-owner', role: 'owner'},
      readerId: 'reader/1',
      bindingId: 'writer/1',
      partsEnumeratorId: 'parts/1',
      partsEnumeratorVersion: f.partsEnumerator.version,
      apiSchema: JOB_API_SCHEMA,
      actSchema: JOB_ACT_SCHEMA,
    },
  };

  const badReuseOnlyInputs: unknown[] = [
    null,
    true,
    false,
    {},
    {expected: validExpected, extra: 1},
    {expected: {...validExpected, extra: 1}},
    {expected: {...validExpected, binding: {...validExpected.binding, extra: 1}}},
    {expected: {...validExpected, binding: {...validExpected.binding, reviewer: {id: 'a', role: 'owner', extra: 1}}}},
    {expected: {...validExpected, origin: 'https://127.0.0.1:41234'}},
    {expected: {...validExpected, origin: 'http://localhost:41234'}},
    {expected: {...validExpected, origin: 'http://127.0.0.1:41234/'}},
    {expected: {...validExpected, origin: 'http://127.0.0.1:0'}},
    {expected: {...validExpected, origin: 'http://127.0.0.1:65536'}},
    {expected: {...validExpected, listenerIncarnation: '00000000-0000-4000-8000-00000000000A'}},
    {expected: {...validExpected, listenerIncarnation: '00000000-0000-1000-8000-000000000001'}},
    {expected: {...validExpected, listenerIncarnation: '00000000-0000-4000-0000-000000000001'}},
    {expected: {...validExpected, listenerIncarnation: ' 00000000-0000-4000-8000-000000000001'}},
    {expected: {...validExpected, binding: {...validExpected.binding, root: 'relative/path'}}},
    {expected: {...validExpected, binding: {...validExpected.binding, stateDir: 'relative/state'}}},
    {expected: {...validExpected, binding: {...validExpected.binding, readerId: undefined}}},
    {expected: {...validExpected, binding: {...validExpected.binding, readerId: ''}}},
    {expected: {...validExpected, binding: {...validExpected.binding, partsEnumeratorId: null, partsEnumeratorVersion: '2.25.1'}}},
    {expected: {...validExpected, binding: {...validExpected.binding, partsEnumeratorId: 'parts/1', partsEnumeratorVersion: null}}},
    {expected: {...validExpected, binding: {...validExpected.binding, partsEnumeratorId: 'parts/1', partsEnumeratorVersion: '1.0.0'}}},
    {expected: {...validExpected, binding: {...validExpected.binding, apiSchema: 'rig-review/job-api@1'}}},
    {expected: {...validExpected, binding: {...validExpected.binding, actSchema: 'rig-review/act@1'}}},
  ];

  for (const bad of badReuseOnlyInputs) {
    await expect(startJobHost({...options, reuseOnly: bad as {expected: JobHostReuseExpectation}}))
      .rejects.toMatchObject({code: 'JOB_REQUEST_INVALID'});
  }
  await expect(startJobHost({...options, port: -1, reuseOnly: {expected: validExpected}}))
    .rejects.toMatchObject({code: 'JOB_REQUEST_INVALID'});
  await expect(startJobHost({...options, readerId: undefined, reuseOnly: {expected: validExpected}}))
    .rejects.toMatchObject({code: 'JOB_HOST_OPTION_ID_INVALID', option: 'readPublished'});
  await expect(startJobHost({
    ...options,
    partsEnumerator: {version: '1.0.0', enumerate: () => []},
    reuseOnly: {expected: validExpected},
  })).rejects.toMatchObject({code: 'JOB_SOURCE_UNRETAINABLE'});
  await expect(startJobHost({...options, root: join(f.scratch, 'missing-root'), reuseOnly: {expected: validExpected}}))
    .rejects.toMatchObject({code: 'JOB_ROOT_REPLACED'});
  await expect(startJobHost({...options, stateDir: join(f.root, 'nested-state'), reuseOnly: {expected: validExpected}}))
    .rejects.toMatchObject({code: 'JOB_SOURCE_UNRETAINABLE'});

  expect(callbackCalls).toBe(0);
  expect(await Bun.file(missingState).exists()).toBe(false);
});

test('CP1 item 7: explicit port 80 is valid input and retains literal spelling', async () => {
  const f = await createFixture(), options = baseOptions(f);
  const owner = await startJobHost(options); hosts.push(owner);
  const expected = {...owner.attachment!, origin: 'http://127.0.0.1:80'};
  await expect(startJobHost({...options, port: 80, reuseOnly: {expected}})).rejects.toMatchObject({
    code: 'JOB_HOST_REUSE_MISMATCH', field: 'origin', expected: expected.origin, actual: owner.origin});
});

test('CP1 item 8: exact data objects reject accessors without invoking them', async () => {
  const f = await createFixture(), options = baseOptions(f);
  const owner = await startJobHost(options); hosts.push(owner);
  const expected = cloneExpected(owner.attachment!);
  let reads = 0;
  Object.defineProperty(expected.binding.reviewer, 'id', {enumerable: true, get() {reads++; return 'declared-owner';}});
  let attached: JobOwnerHost | undefined, failure: unknown;
  try {attached = await startJobHost({...options, reuseOnly: {expected}});} catch (error) {failure = error;}
  if (attached) hosts.push(attached);
  expect(reads).toBe(0);
  expect(failure).toMatchObject({code: 'JOB_REQUEST_INVALID'});
});

test('CP1 input snapshot rejects hidden keys and preserves data and callback references across first await', async () => {
  const f = await createFixture(), options = baseOptions(f), owner = await startJobHost(options); hosts.push(owner);
  const original = owner.attachment!;
  for (const location of ['wrapper', 'expectation', 'binding', 'reviewer', 'options']) {
    const expected = cloneExpected(original), wrapper = {expected}, input = {...options, reuseOnly: wrapper};
    const targets = {wrapper, expectation: expected, binding: expected.binding, reviewer: expected.binding.reviewer, options: input};
    Object.defineProperty(targets[location as keyof typeof targets], 'hidden', {value: 1, enumerable: false});
    await expect(startJobHost(input)).rejects.toMatchObject({code: 'JOB_REQUEST_INVALID'});
  }
  const expected = cloneExpected(original), input = {...options, reviewer: {...options.reviewer}, partsEnumerator: {...options.partsEnumerator!}, reuseOnly: {expected}};
  globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
    expect(JSON.parse(init!.body as string).expected).toEqual(original);
    input.root = 'changed'; input.stateDir = 'changed'; input.fingerprint = 'changed'; input.reviewer.id = 'changed';
    input.partsEnumerator.version = '2.26.0';
    (expected.binding as {fingerprint: string}).fingerprint = 'changed';
    return originalFetch(url, init);
  }) as typeof fetch;
  const attached = await startJobHost(input); hosts.push(attached);
  expect(attached.attachment).toEqual(original);
  expect(Object.isFrozen(attached.attachment!.binding.reviewer)).toBe(true);
});

test('CP1 malformed origins, own accessors and HTTP gates refuse through normal entry points', async () => {
  const f = await createFixture(), options = baseOptions(f), owner = await startJobHost(options); hosts.push(owner);
  const expected = owner.attachment!;
  for (const origin of ['http://127.0.0.1:080', 'http://127.0.0.1:80/', 'http://127.0.0.1:80?x', 'http://127.0.0.1:80#x',
    'http://user@127.0.0.1:80', 'http://127.1:80', 'http://2130706433:80', 'http://127.0.0.1', ' http://127.0.0.1:80']) {
    await expect(startJobHost({...options, reuseOnly: {expected: {...expected, origin}}})).rejects.toMatchObject({code: 'JOB_REQUEST_INVALID'});
  }
  for (const level of ['options', 'wrapper', 'expectation', 'binding', 'reviewer']) {
    const expectation = cloneExpected(expected), wrapper = {expected: expectation}, input = {...options, reuseOnly: wrapper};
    const entries = {options: [input, 'fingerprint'], wrapper: [wrapper, 'expected'], expectation: [expectation, 'origin'],
      binding: [expectation.binding, 'root'], reviewer: [expectation.binding.reviewer, 'role']} as const;
    const [object, field] = entries[level as keyof typeof entries]; let invoked = 0;
    Object.defineProperty(object, field, {enumerable: true, get() {invoked++; throw new Error('getter must not run');}});
    await expect(startJobHost(input)).rejects.toMatchObject({code: 'JOB_REQUEST_INVALID'}); expect(invoked).toBe(0);
  }
  const hostUrl = owner.origin + `/jobs/${expected.jobId}/host`, body = JSON.stringify({expected, observed: observed(expected)});
  const denied = await originalFetch(hostUrl, {method: 'POST', headers: {'Content-Type': 'application/json'}, body});
  expect(denied.status).toBe(403);
  expect((await denied.json()).error.code).toBe('JOB_CAPABILITY_REQUIRED');
  const attached = await originalFetch(hostUrl, {method: 'POST', headers: {'Content-Type': 'application/json',
    Origin: 'http://localhost', 'Sec-Fetch-Site': 'cross-site', 'X-Review-Capability': owner.session.hostCredentials().ui}, body});
  expect(attached.status).toBe(200);
  await attached.body?.cancel();
  for (const content of ['text/plain', 'application/json; charset=utf-8']) {
    const res = await originalFetch(hostUrl, {method: 'POST', headers: {'Content-Type': content, Origin: owner.origin,
      'X-Review-Capability': owner.session.hostCredentials().ui}, body}); expect(res.status).toBe(400); await res.body?.cancel();
  }
  const query = await originalFetch(hostUrl + '?extra=1', {method: 'POST', headers: {'Content-Type': 'application/json', Origin: owner.origin,
    'X-Review-Capability': owner.session.hostCredentials().ui}, body}); expect(query.status).toBe(403); await query.body?.cancel();
  const ordinary = await startJobHost({...options, reuseOnly: undefined}); hosts.push(ordinary); expect(ordinary.reused).toBe(true);
});

test('CP1 ordinary startJobHost preserves released 2.6.0 getter and prototype option compatibility while strict reuseOnly enforces own-data snapshots', async () => {
  const f = await createFixture(), base = baseOptions(f);
  const proto = {inheritedTag: 'prototype-backed'};
  const makeGetterOptions = (stateDir: string, counters: {root: number; reviewer: number; installs: number}, withUndefinedReuseOnly = false): JobHostOptions => {
    const reviewerObj = Object.create(proto) as JobHostOptions['reviewer'];
    Object.assign(reviewerObj, base.reviewer);
    const target: Record<string, unknown> = {
      stateDir,
      fingerprint: base.fingerprint,
      readPublished: base.readPublished,
      readerId: base.readerId,
      installWriterBinding: () => {counters.installs++;},
      bindingId: base.bindingId,
      partsEnumerator: base.partsEnumerator,
      partsEnumeratorId: base.partsEnumeratorId,
      ...(withUndefinedReuseOnly ? {reuseOnly: undefined} : {}),
    };
    Object.defineProperties(target, {
      root: {enumerable: true, get() {counters.root++; return base.root;}},
      reviewer: {enumerable: true, get() {counters.reviewer++; return reviewerObj;}},
    });
    return target as unknown as JobHostOptions;
  };
  const makeProtoOptions = (stateDir: string, counters: {root: number; reviewer: number; installs: number}, withUndefinedReuseOnly = false): JobHostOptions => {
    const target = Object.create(proto) as Record<string, unknown>;
    Object.defineProperties(target, {
      root: {enumerable: true, get() {counters.root++; return base.root;}},
      stateDir: {enumerable: true, value: stateDir},
      fingerprint: {enumerable: true, value: base.fingerprint},
      reviewer: {enumerable: true, get() {counters.reviewer++; return base.reviewer;}},
      readPublished: {enumerable: true, value: base.readPublished},
      readerId: {enumerable: true, value: base.readerId},
      installWriterBinding: {enumerable: true, value: () => {counters.installs++;}},
      bindingId: {enumerable: true, value: base.bindingId},
      partsEnumerator: {enumerable: true, value: base.partsEnumerator},
      partsEnumeratorId: {enumerable: true, value: base.partsEnumeratorId},
      ...(withUndefinedReuseOnly ? {reuseOnly: {enumerable: true, value: undefined}} : {}),
    });
    return target as unknown as JobHostOptions;
  };

  for (const [label, factory] of [['getter', makeGetterOptions], ['proto', makeProtoOptions]] as const) {
    const currentState = join(f.scratch, `current-ordinary-${label}`);
    const currentCounts = {root: 0, reviewer: 0, installs: 0};
    const owner = await startJobHost(factory(currentState, currentCounts));
    hosts.push(owner);
    expect(owner.reused).toBe(false);
    expect(owner.attachment).not.toBeNull();
    expect(currentCounts).toEqual({root: 1, reviewer: 1, installs: 1});

    const reused = await startJobHost(factory(currentState, currentCounts, true));
    hosts.push(reused);
    expect(reused.reused).toBe(true);
    expect(reused.attachment).toEqual(owner.attachment);
    expect(currentCounts).toEqual({root: 2, reviewer: 2, installs: 2});
    reused.stop();
    owner.stop();
  }

  const owner = await startJobHost(base);
  hosts.push(owner);

  let reuseOnlyGetterCalls = 0;
  const withReuseOnlyAccessor = {...base};
  Object.defineProperty(withReuseOnlyAccessor, 'reuseOnly', {
    enumerable: true,
    get() {reuseOnlyGetterCalls++; return undefined;},
  });
  await expect(startJobHost(withReuseOnlyAccessor)).rejects.toMatchObject({code: 'JOB_REQUEST_INVALID'});
  expect(reuseOnlyGetterCalls).toBe(0);

  const protoWithReuseOnlyAccessor = Object.create({
    get reuseOnly() {reuseOnlyGetterCalls++; return undefined;},
  }) as JobHostOptions;
  Object.assign(protoWithReuseOnlyAccessor, base);
  await expect(startJobHost(protoWithReuseOnlyAccessor)).rejects.toMatchObject({code: 'JOB_REQUEST_INVALID'});
  expect(reuseOnlyGetterCalls).toBe(0);

  const expected = owner.attachment!;
  await expect(startJobHost(Object.assign(Object.create(proto), {...base, reuseOnly: {expected}})))
    .rejects.toMatchObject({code: 'JOB_REQUEST_INVALID'});

  const nonEnumDeclared = {...base, reuseOnly: {expected: cloneExpected(expected)}} as Record<string, unknown>;
  Object.defineProperty(nonEnumDeclared, 'fingerprint', {
    value: base.fingerprint, enumerable: false, configurable: true, writable: true,
  });
  const strictAttached = await startJobHost(nonEnumDeclared as unknown as JobHostOptions);
  hosts.push(strictAttached);
  expect(strictAttached.reused).toBe(true);
  expect(strictAttached.attachment).toEqual(expected);
});
