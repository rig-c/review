import {afterEach, expect, test} from 'bun:test';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {
  JOB_ACT_SCHEMA,
  JOB_API_SCHEMA,
  startJobHost,
  type JobHostAttachField,
  type JobHostOptions,
  type JobHostReuseExpectation,
} from '../src/job-host.ts';
import {baseOptions, cloneExpected, createJobHostAttachFixtures, originalFetch} from './helpers/job-host-attach.ts';
import {registerHostReuseLifecycle} from './job-host-attach-reuse-lifecycle.ts';

const fixtures = createJobHostAttachFixtures();
const {createFixture, hosts, cleanup} = fixtures;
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

registerHostReuseLifecycle(fixtures);
