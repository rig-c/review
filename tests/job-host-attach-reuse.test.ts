import {afterEach, expect, test} from 'bun:test';
import {mkdir, readFile, unlink, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {JobError} from '../src/job-store.ts';
import {
  JOB_ACT_SCHEMA,
  JOB_API_SCHEMA,
  startJobHost,
  type JobHostAttachField,
  type JobHostOptions,
  type JobHostReuseExpectation,
} from '../src/job-host.ts';
import {baseOptions, cloneExpected, createJobHostAttachFixtures, originalFetch} from './helpers/job-host-attach.ts';

const {createFixture, hosts, cleanup} = createJobHostAttachFixtures();
afterEach(cleanup);

test('ordinary startJobHost mints frozen attachment, keeps GET /host unchanged, and strict reuseOnly attaches without writer reinstall', async () => {
  const f = await createFixture();
  let writerInstalls = 0;
  const options: JobHostOptions = {
    ...baseOptions(f),
    installWriterBinding: () => { writerInstalls++; },
  };
  const owner = await startJobHost(options);
  hosts.push(owner);
  expect(owner.reused).toBe(false);
  expect(writerInstalls).toBe(1);
  expect(owner.attachment).not.toBeNull();
  const expected = owner.attachment!;
  expect(Object.isFrozen(expected)).toBe(true);
  expect(Object.isFrozen(expected.binding)).toBe(true);
  expect(Object.isFrozen(expected.binding.reviewer)).toBe(true);
  expect(expected.jobId).toBe(owner.session.jobId);
  expect(expected.origin).toBe(owner.origin);
  expect(expected.listenerIncarnation).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);

  // Ordinary GET /jobs/<jobId>/host projection and keys remain unchanged.
  const getHostRes = await fetch(`${owner.origin}/jobs/${owner.session.jobId}/host`, {
    headers: {'X-Review-Capability': owner.session.hostCredentials().ui},
  });
  expect(getHostRes.status).toBe(200);
  const getHostJson = await getHostRes.json() as Record<string, unknown>;
  expect(Object.keys(getHostJson).sort()).toEqual([
    'actSchema', 'apiSchema', 'bindingId', 'fingerprint', 'jobId',
    'origin', 'partsEnumeratorId', 'partsEnumeratorVersion', 'pid', 'readerId', 'schema',
  ]);
  expect('listenerIncarnation' in getHostJson).toBe(false);
  expect('binding' in getHostJson).toBe(false);

  // Ordinary reuse populates attachment when POST /host full attestation is available.
  const ordinaryReused = await startJobHost(options);
  hosts.push(ordinaryReused);
  expect(ordinaryReused.reused).toBe(true);
  expect(ordinaryReused.attachment).toEqual(expected);
  expect(writerInstalls).toBe(2);

  // Strict reuseOnly attaches without calling installWriterBinding and returns working semantic ports.
  const attached = await startJobHost({
    ...options,
    reuseOnly: {expected: cloneExpected(expected)},
  });
  hosts.push(attached);
  expect(attached.reused).toBe(true);
  expect(attached.origin).toBe(owner.origin);
  expect(attached.ownerUrl).toBe(owner.ownerUrl);
  expect(attached.attachment).toEqual(expected);
  expect(writerInstalls).toBe(2);

  const liveness = await attached.ports.jobLiveness(owner.session.jobId);
  expect(liveness).toEqual({ok: true, value: {active: true, busy: false}});

  const nextReq = new Request(`${attached.origin}/jobs/${owner.session.jobId}/api`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + attached.session.hostCredentials().agent,
    },
    body: JSON.stringify({
      schema: JOB_API_SCHEMA,
      jobId: owner.session.jobId,
      requestId: 'strict-next-1',
      verb: 'next',
      after: null,
      waitMs: 0,
    }),
  });
  const nextRes = await attached.ports.handleJobApi(nextReq);
  expect(nextRes.status).toBe(200);
  expect(await nextRes.json()).toMatchObject({ok: true, value: {status: 'timeout', events: []}});
});

test('one-field changes across options, expected, descriptor, and live owner report exact JOB_HOST_REUSE_MISMATCH', async () => {
  const f = await createFixture();
  const other = await createFixture();
  const options = baseOptions(f);
  const owner = await startJobHost(options);
  hosts.push(owner);
  const expected = owner.attachment!;
  const otherState = join(other.scratch, 'other-state');
  await mkdir(otherState, {mode: 0o700});
  const otherOwner = await startJobHost({...baseOptions(other), stateDir: otherState});
  hosts.push(otherOwner);
  const canonicalOtherState = otherOwner.attachment!.binding.stateDir;

  // 1. Options vs expected mismatches (covering root, stateDir, fingerprint, reviewer.id, reviewer.role, readerId, bindingId, partsEnumeratorId, partsEnumeratorVersion, port).
  const optionMutations: Array<{
    patch: Partial<JobHostOptions>;
    expectedPatch?: Partial<JobHostReuseExpectation['binding']>;
    field: JobHostAttachField;
    exp: string | null;
    act: string | null;
  }> = [
    {patch: {root: other.root}, field: 'root', exp: expected.binding.root, act: other.root},
    {patch: {stateDir: canonicalOtherState}, field: 'stateDir', exp: expected.binding.stateDir, act: canonicalOtherState},
    {patch: {fingerprint: 'changed-fp'}, field: 'fingerprint', exp: expected.binding.fingerprint, act: 'changed-fp'},
    {patch: {reviewer: {id: 'other-user', role: 'owner'}}, field: 'reviewer.id', exp: 'declared-owner', act: 'other-user'},
    {patch: {reviewer: {id: 'declared-owner', role: 'delegate'}}, field: 'reviewer.role', exp: 'owner', act: 'delegate'},
    {patch: {readerId: 'reader/2'}, field: 'readerId', exp: 'reader/1', act: 'reader/2'},
    {patch: {readPublished: undefined, readerId: undefined}, field: 'readerId', exp: 'reader/1', act: null},
    {patch: {bindingId: 'writer/2'}, field: 'bindingId', exp: 'writer/1', act: 'writer/2'},
    {patch: {partsEnumeratorId: 'parts/2'}, field: 'partsEnumeratorId', exp: 'parts/1', act: 'parts/2'},
    {
      patch: {partsEnumerator: {version: '2.26.0', enumerate: () => []}},
      field: 'partsEnumeratorVersion',
      exp: f.partsEnumerator.version,
      act: '2.26.0',
    },
    {
      patch: {port: 1},
      field: 'port',
      exp: new URL(expected.origin).port,
      act: '1',
    },
  ];
  for (const item of optionMutations) {
    await expect(startJobHost({...options, ...item.patch, reuseOnly: {expected}})).rejects.toMatchObject({
      code: 'JOB_HOST_REUSE_MISMATCH',
      field: item.field,
      expected: item.exp,
      actual: item.act,
    });
  }

  // 2. Expected jobId mismatch when active job exists for (root, fingerprint).
  await expect(startJobHost({
    ...options,
    reuseOnly: {expected: {...expected, jobId: 'wrong-job-id'}},
  })).rejects.toMatchObject({
    code: 'JOB_HOST_ATTACH_REFUSED', reason: 'missing', phase: 'state',
  });

  // 3. Descriptor one-field mismatches (including missing/null hook distinction and UUID case/version/variant/whitespace).
  const recordPath = join(expected.binding.stateDir, 'job-ui', `${expected.jobId}.json`);
  const originalRecordText = await readFile(recordPath, 'utf8');
  const originalRecord = JSON.parse(originalRecordText) as Record<string, unknown>;
  const descriptorCases: Array<{
    mutate: (rec: Record<string, unknown>) => void;
    field: JobHostAttachField;
    exp: string | null;
    act: string | null;
  }> = [
    {mutate: rec => { rec.jobId = 'desc-other-job'; }, field: 'jobId', exp: expected.jobId, act: 'desc-other-job'},
    {mutate: rec => { rec.origin = 'http://127.0.0.1:65001'; }, field: 'origin', exp: expected.origin, act: 'http://127.0.0.1:65001'},
    {
      mutate: rec => { rec.listenerIncarnation = '00000000-0000-4000-8000-000000000099'; },
      field: 'listenerIncarnation',
      exp: expected.listenerIncarnation,
      act: '00000000-0000-4000-8000-000000000099',
    },
    {
      mutate: rec => { rec.listenerIncarnation = expected.listenerIncarnation.toUpperCase(); },
      field: 'listenerIncarnation',
      exp: expected.listenerIncarnation,
      act: expected.listenerIncarnation.toUpperCase(),
    },
    {
      mutate: rec => { rec.listenerIncarnation = '00000000-0000-1000-8000-000000000099'; },
      field: 'listenerIncarnation',
      exp: expected.listenerIncarnation,
      act: '00000000-0000-1000-8000-000000000099',
    },
    {
      mutate: rec => { rec.listenerIncarnation = '00000000-0000-4000-0000-000000000099'; },
      field: 'listenerIncarnation',
      exp: expected.listenerIncarnation,
      act: '00000000-0000-4000-0000-000000000099',
    },
    {
      mutate: rec => { rec.listenerIncarnation = expected.listenerIncarnation + ' '; },
      field: 'listenerIncarnation',
      exp: expected.listenerIncarnation,
      act: expected.listenerIncarnation + ' ',
    },
    {mutate: rec => { rec.fingerprint = 'desc-fp'; }, field: 'fingerprint', exp: expected.binding.fingerprint, act: 'desc-fp'},
    {mutate: rec => { rec.readerId = null; }, field: 'readerId', exp: 'reader/1', act: null},
    {mutate: rec => { delete rec.readerId; }, field: 'readerId', exp: 'reader/1', act: null},
    {mutate: rec => { rec.bindingId = 'writer/desc'; }, field: 'bindingId', exp: 'writer/1', act: 'writer/desc'},
    {mutate: rec => { rec.partsEnumeratorId = 'parts/desc'; }, field: 'partsEnumeratorId', exp: 'parts/1', act: 'parts/desc'},
    {mutate: rec => { rec.partsEnumeratorVersion = '2.26.0'; }, field: 'partsEnumeratorVersion', exp: f.partsEnumerator.version, act: '2.26.0'},
    {mutate: rec => { rec.apiSchema = 'rig-review/job-api@1'; }, field: 'apiSchema', exp: JOB_API_SCHEMA, act: 'rig-review/job-api@1'},
    {mutate: rec => { rec.actSchema = 'rig-review/act@1'; }, field: 'actSchema', exp: JOB_ACT_SCHEMA, act: 'rig-review/act@1'},
  ];
  try {
    for (const item of descriptorCases) {
      const copy = {...originalRecord};
      item.mutate(copy);
      await writeFile(recordPath, JSON.stringify(copy), {mode: 0o600});
      const missing = !Object.hasOwn(copy, item.field);
      const malformedUUID = item.field === 'listenerIncarnation' &&
        !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(String(item.act));
      await expect(startJobHost({...options, reuseOnly: {expected}})).rejects.toMatchObject(missing || malformedUUID
        ? {code: 'JOB_HOST_ATTACH_REFUSED', reason: 'read', phase: 'record'}
        : {code: 'JOB_HOST_REUSE_MISMATCH', field: item.field, expected: item.exp, actual: item.act});
    }
  } finally {
    await writeFile(recordPath, originalRecordText, {mode: 0o600});
  }

  // Missing vs null hook distinction when expected has readerId: null.
  const noHookOptions: JobHostOptions = {
    root: f.root,
    stateDir: join(f.scratch, 'no-hook-state'),
    fingerprint: 'no-hook-fp',
    reviewer: {id: 'declared-owner', role: 'owner'},
  };
  const noHookOwner = await startJobHost(noHookOptions);
  hosts.push(noHookOwner);
  const noHookExpected = noHookOwner.attachment!;
  const noHookRecordPath = join(noHookExpected.binding.stateDir, 'job-ui', `${noHookExpected.jobId}.json`);
  const noHookRecord = JSON.parse(await readFile(noHookRecordPath, 'utf8')) as Record<string, unknown>;
  delete noHookRecord.readerId;
  await writeFile(noHookRecordPath, JSON.stringify(noHookRecord), {mode: 0o600});
  await expect(startJobHost({...noHookOptions, reuseOnly: {expected: noHookExpected}})).rejects.toMatchObject({
    code: 'JOB_HOST_ATTACH_REFUSED', reason: 'read', phase: 'record',
  });

  // 4. Live owner POST /jobs/<jobId>/host one-field mismatches.
  const liveMutations: Array<{
    mutate: (payload: Record<string, unknown>, binding: Record<string, unknown>) => void;
    field: JobHostAttachField;
    exp: string | null;
    act: string | null;
  }> = [
    {mutate: p => { p.jobId = 'live-other-job'; }, field: 'jobId', exp: expected.jobId, act: 'live-other-job'},
    {mutate: p => { p.origin = 'http://127.0.0.1:65002'; }, field: 'origin', exp: expected.origin, act: 'http://127.0.0.1:65002'},
    {
      mutate: p => { p.listenerIncarnation = '00000000-0000-4000-8000-000000000088'; },
      field: 'listenerIncarnation',
      exp: expected.listenerIncarnation,
      act: '00000000-0000-4000-8000-000000000088',
    },
    {mutate: (_p, b) => { b.root = '/tmp/live-other-root'; }, field: 'root', exp: expected.binding.root, act: '/tmp/live-other-root'},
    {mutate: (_p, b) => { b.stateDir = '/tmp/live-other-state'; }, field: 'stateDir', exp: expected.binding.stateDir, act: '/tmp/live-other-state'},
    {mutate: (_p, b) => { b.fingerprint = 'live-fp'; }, field: 'fingerprint', exp: expected.binding.fingerprint, act: 'live-fp'},
    {mutate: (_p, b) => { b.reviewer = {id: 'live-user', role: 'owner'}; }, field: 'reviewer.id', exp: 'declared-owner', act: 'live-user'},
    {mutate: (_p, b) => { b.reviewer = {id: 'declared-owner', role: 'delegate'}; }, field: 'reviewer.role', exp: 'owner', act: 'delegate'},
    {mutate: (_p, b) => { b.readerId = 'reader/live'; }, field: 'readerId', exp: 'reader/1', act: 'reader/live'},
    {mutate: (_p, b) => { delete b.readerId; }, field: 'readerId', exp: 'reader/1', act: null},
    {mutate: (_p, b) => { b.bindingId = null; }, field: 'bindingId', exp: 'writer/1', act: null},
    {mutate: (_p, b) => { b.partsEnumeratorId = 'parts/live'; }, field: 'partsEnumeratorId', exp: 'parts/1', act: 'parts/live'},
    {mutate: (_p, b) => { b.partsEnumeratorVersion = '2.26.0'; }, field: 'partsEnumeratorVersion', exp: f.partsEnumerator.version, act: '2.26.0'},
    {mutate: (_p, b) => { b.apiSchema = 'rig-review/job-api@1'; }, field: 'apiSchema', exp: JOB_API_SCHEMA, act: 'rig-review/job-api@1'},
    {mutate: (_p, b) => { b.actSchema = 'rig-review/act@1'; }, field: 'actSchema', exp: JOB_ACT_SCHEMA, act: 'rig-review/act@1'},
  ];
  for (const item of liveMutations) {
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const res = await originalFetch(input, init);
      const body = JSON.parse(await res.text()) as {attachment: Record<string, unknown>};
      const attachment = body.attachment;
      const binding = {...(attachment.binding as Record<string, unknown>)};
      attachment.binding = binding;
      item.mutate(attachment, binding);
      return Response.json(body, {status: 200});
    }) as typeof fetch;
    await expect(startJobHost({...options, reuseOnly: {expected}})).rejects.toMatchObject({
      ...(item.act === null && item.field === 'readerId'
        ? {code: 'JOB_HOST_ATTACH_REFUSED', reason: 'read', phase: 'probe'}
        : {code: 'JOB_HOST_REUSE_MISMATCH', field: item.field, expected: item.exp, actual: item.act}),
    });
  }
  globalThis.fetch = originalFetch;
});

test('stop and restart on same jobId, port, and PID rotates listenerIncarnation and refuses stale expected', async () => {
  const f = await createFixture();
  const options = baseOptions(f);
  const first = await startJobHost(options);
  hosts.push(first);
  const staleExpected = first.attachment!;
  first.stop();

  // Stopped host refuses strict attach.
  await expect(startJobHost({...options, reuseOnly: {expected: staleExpected}}))
    .rejects.toMatchObject({code: 'JOB_HOST_ATTACH_REFUSED', reason: 'probe', phase: 'probe'});

  const restarted = await startJobHost(options);
  hosts.push(restarted);
  expect(restarted.reused).toBe(false);
  expect(restarted.session.jobId).toBe(staleExpected.jobId);
  expect(restarted.origin).toBe(staleExpected.origin);
  expect(restarted.attachment).not.toBeNull();
  expect(restarted.attachment!.listenerIncarnation).not.toBe(staleExpected.listenerIncarnation);

  // Stale listenerIncarnation is rejected with JOB_HOST_REUSE_MISMATCH.
  await expect(startJobHost({...options, reuseOnly: {expected: staleExpected}})).rejects.toMatchObject({
    code: 'JOB_HOST_REUSE_MISMATCH',
    field: 'listenerIncarnation',
    expected: staleExpected.listenerIncarnation,
    actual: restarted.attachment!.listenerIncarnation,
  });

  // Fresh listenerIncarnation attaches cleanly.
  const attached = await startJobHost({...options, reuseOnly: {expected: restarted.attachment!}});
  hosts.push(attached);
  expect(attached.reused).toBe(true);
  expect(attached.attachment).toEqual(restarted.attachment);
});

test('CP1 ordinary reuse ignores unavailable added metadata and retains callback timing and descriptor bytes', async () => {
  const f = await createFixture(); let calls = 0;
  const options = {...baseOptions(f), installWriterBinding: () => {calls++;}};
  const owner = await startJobHost(options); hosts.push(owner);
  const expected = owner.attachment!, record = join(options.stateDir, 'job-ui', expected.jobId + '.json'), bytes = await readFile(record);
  for (const token of [undefined, 'MALFORMED', '00000000-0000-4000-8000-000000000099']) {
    const value = {...JSON.parse(bytes.toString()), listenerIncarnation: token};
    const frozen = JSON.stringify(value); await writeFile(record, frozen);
    const reused = await startJobHost(options); hosts.push(reused);
    expect(reused.reused).toBe(true); expect(reused.ownerUrl).toBe(owner.ownerUrl); expect(reused.attachment).toBeNull();
    expect(await readFile(record, 'utf8')).toBe(frozen);
  }
  await writeFile(record, bytes);
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === 'POST') return Response.json({ok: true, attachment: {}, pid: process.pid});
    return originalFetch(input, init);
  }) as typeof fetch;
  const reused = await startJobHost(options); hosts.push(reused);
  expect(reused.reused).toBe(true); expect(reused.attachment).toBeNull(); expect(calls).toBe(5);
  expect(await readFile(record)).toEqual(bytes);
});

test('#1105 slow live host delayed past 1.5s reuses the existing host instead of re-binding its port', async () => {
  const f = await createFixture(), options = baseOptions(f);
  const owner = await startJobHost(options); hosts.push(owner);
  const hostPath = `/jobs/${owner.session.jobId}/host`;
  const startedAt = performance.now();
  let getProbes = 0;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if ((init?.method ?? 'GET') === 'GET' && url.endsWith(hostPath)) {
      getProbes++;
      const waitMs = 1750 - (performance.now() - startedAt);
      if (waitMs > 0) {
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(resolve, waitMs);
          init?.signal?.addEventListener('abort', () => {
            clearTimeout(timer);
            reject(init.signal!.reason ?? Object.assign(new Error('The operation timed out.'), {name: 'TimeoutError'}));
          }, {once: true});
        });
      }
    }
    return originalFetch(input, init);
  }) as typeof fetch;
  const reused = await startJobHost(options); hosts.push(reused);
  expect(reused.reused).toBe(true);
  expect(reused.origin).toBe(owner.origin);
  expect(reused.ownerUrl).toBe(owner.ownerUrl);
  expect(reused.session.jobId).toBe(owner.session.jobId);
  expect(reused.attachment).toEqual(owner.attachment);
  expect(getProbes).toBeGreaterThanOrEqual(2);
});

test('#1105 live host that never answers within the bounded deadline or holds preferredPort refuses with named JobError naming pid and port', async () => {
  const f = await createFixture(), options = baseOptions(f);
  const owner = await startJobHost(options); hosts.push(owner);
  const port = Number(new URL(owner.origin).port);
  const hostPath = `/jobs/${owner.session.jobId}/host`;
  const origNow = performance.now.bind(performance);
  let clockOffset = 0;
  performance.now = () => origNow() + clockOffset;
  try {
    let hungProbes = 0;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if ((init?.method ?? 'GET') === 'GET' && url.endsWith(hostPath)) {
        hungProbes++;
        clockOffset += 20_000;
        return await new Promise<Response>((_resolve, reject) => {
          const timer = setTimeout(() => {
            const err = new Error('The operation timed out.');
            err.name = 'TimeoutError';
            reject(err);
          }, 50);
          init?.signal?.addEventListener('abort', () => {
            clearTimeout(timer);
            reject(init.signal!.reason ?? Object.assign(new Error('The operation timed out.'), {name: 'TimeoutError'}));
          }, {once: true});
        });
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    let unresponsiveErr: unknown;
    try {
      await startJobHost(options);
    } catch (error) {
      unresponsiveErr = error;
    }
    expect(hungProbes).toBeGreaterThanOrEqual(1);
    expect(unresponsiveErr).toBeInstanceOf(JobError);
    expect(unresponsiveErr).toMatchObject({code: 'JOB_STORAGE_FAILED'});
    expect((unresponsiveErr as Error).message).toContain(`pid=${process.pid}`);
    expect((unresponsiveErr as Error).message).toContain(`port=${port}`);
  } finally {
    performance.now = origNow;
    globalThis.fetch = originalFetch;
  }

  // EADDRINUSE on preferredPort while recorded pid is alive (e.g. non-OK probe response on a live listener) is a named refusal naming pid and port.
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if ((init?.method ?? 'GET') === 'GET' && url.endsWith(hostPath)) {
      return new Response(null, {status: 503});
    }
    return originalFetch(input, init);
  }) as typeof fetch;
  let inUseErr: unknown;
  try {
    await startJobHost(options);
  } catch (error) {
    inUseErr = error;
  }
  expect(inUseErr).toBeInstanceOf(JobError);
  expect(inUseErr).toMatchObject({code: 'JOB_STORAGE_FAILED'});
  expect((inUseErr as Error).message).toContain(`pid=${process.pid}`);
  expect((inUseErr as Error).message).toContain(`port=${port}`);
  globalThis.fetch = originalFetch;

  // Controls: closed listener (ECONNREFUSED with live pid), dead pid, missing record, and mismatched fingerprint.
  const recordPath = join(options.stateDir, 'job-ui', `${owner.session.jobId}.json`);
  const recordBytes = await readFile(recordPath, 'utf8');
  owner.stop();

  // Closed listener (live pid, ECONNREFUSED) re-binds a fresh host on the preferred port immediately.
  const afterClosedListener = await startJobHost(options); hosts.push(afterClosedListener);
  expect(afterClosedListener.reused).toBe(false);
  expect(afterClosedListener.origin).toBe(owner.origin);
  afterClosedListener.stop();

  // Dead pid → fresh host.
  await writeFile(recordPath, JSON.stringify({...JSON.parse(recordBytes), pid: 999_999}), {mode: 0o600});
  const afterDeadPid = await startJobHost(options); hosts.push(afterDeadPid);
  expect(afterDeadPid.reused).toBe(false);
  expect(afterDeadPid.origin).toBe(owner.origin);
  afterDeadPid.stop();

  // Missing record → fresh host.
  await unlink(recordPath);
  const afterMissingRecord = await startJobHost(options); hosts.push(afterMissingRecord);
  expect(afterMissingRecord.reused).toBe(false);

  // Mismatched fingerprint → not reused.
  const otherFingerprint = await startJobHost({...options, fingerprint: 'e'.repeat(64)}); hosts.push(otherFingerprint);
  expect(otherFingerprint.reused).toBe(false);
  expect(otherFingerprint.session.jobId).not.toBe(afterMissingRecord.session.jobId);
});
