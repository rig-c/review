import {afterEach, expect, test} from 'bun:test';
import {Database} from 'bun:sqlite';
import {chmod, cp, mkdir, readFile, rename, rm, symlink, unlink, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {lstatSync, readFileSync, writeFileSync, renameSync, mkdirSync} from 'node:fs';
import {JobSession} from '../src/job-session.ts';
import {JobStore, JobError} from '../src/job-store.ts';
import {
  JOB_ACT_SCHEMA,
  JOB_API_SCHEMA,
  startJobHost,
  type JobHostOptions,
  type JobHostReuseExpectation,
  type JobOwnerHost,
} from '../src/job-host.ts';
import {jobFixture} from './helpers/job-api-fixture.ts';
import {
  baseOptions,
  createJobHostAttachFixtures,
  originalFetch,
  semantic,
  stateImage,
} from './helpers/job-host-attach.ts';

const {createFixture, hosts, cleanup} = createJobHostAttachFixtures();
let pendingPrivateEntry: Promise<void> | undefined;

afterEach(async () => {
  // Bun can time out the callback while its fixture work is still running.
  if (pendingPrivateEntry) {
    const settled = pendingPrivateEntry;
    pendingPrivateEntry = undefined;
    await settled;
  }
  await cleanup();
});

test('state and record refusals preserve read-only discipline across missing, closed, sidecar, replaced, and descriptor overflow cases', async () => {
  const f = await createFixture();
  const options = baseOptions(f);

  // 1. Missing stateDir refuses without creating stateDir.
  const absentState = join(f.scratch, 'absent-state');
  const dummyExpected: JobHostReuseExpectation = {
    jobId: 'job-missing-1',
    origin: 'http://127.0.0.1:41234',
    listenerIncarnation: '00000000-0000-4000-8000-000000000001',
    binding: {
      root: f.root,
      stateDir: absentState,
      fingerprint: options.fingerprint,
      reviewer: options.reviewer,
      readerId: 'reader/1',
      bindingId: 'writer/1',
      partsEnumeratorId: 'parts/1',
      partsEnumeratorVersion: f.partsEnumerator.version,
      apiSchema: JOB_API_SCHEMA,
      actSchema: JOB_ACT_SCHEMA,
    },
  };
  await expect(startJobHost({...options, stateDir: absentState, reuseOnly: {expected: dummyExpected}}))
    .rejects.toMatchObject({code: 'JOB_HOST_ATTACH_REFUSED', reason: 'missing', phase: 'state'});
  expect(await Bun.file(absentState).exists()).toBe(false);

  // 2. Empty existing stateDir (missing jobs.sqlite) refuses without creating jobs.sqlite.
  await mkdir(absentState, {mode: 0o700});
  await expect(startJobHost({...options, stateDir: absentState, reuseOnly: {expected: dummyExpected}}))
    .rejects.toMatchObject({code: 'JOB_HOST_ATTACH_REFUSED', reason: 'missing', phase: 'state'});
  expect(await Bun.file(join(absentState, 'jobs.sqlite')).exists()).toBe(false);

  // 3. Start real owner host, then test sidecar refusal (-wal, -shm, -journal).
  const owner = await startJobHost(options);
  hosts.push(owner);
  const expected = owner.attachment!;
  const sqlitePath = join(expected.binding.stateDir, 'jobs.sqlite');
  for (const suffix of ['-wal', '-shm', '-journal']) {
    const sidecar = sqlitePath + suffix;
    await writeFile(sidecar, 'sidecar', {mode: 0o600});
    try {
      await expect(startJobHost({...options, reuseOnly: {expected}}))
        .rejects.toMatchObject({code: 'JOB_HOST_ATTACH_REFUSED', reason: 'read', phase: 'state'});
    } finally {
      await unlink(sidecar);
    }
  }

  // 4. Record refusals: missing record, oversized record (>65536 bytes), dead PID, missing listenerIncarnation.
  const recordPath = join(expected.binding.stateDir, 'job-ui', `${expected.jobId}.json`);
  const originalRecord = await readFile(recordPath, 'utf8');
  await unlink(recordPath);
  await expect(startJobHost({...options, reuseOnly: {expected}}))
    .rejects.toMatchObject({code: 'JOB_HOST_ATTACH_REFUSED', reason: 'missing', phase: 'record'});

  await writeFile(recordPath, JSON.stringify({...JSON.parse(originalRecord), pad: 'a'.repeat(66_000)}), {mode: 0o600});
  await expect(startJobHost({...options, reuseOnly: {expected}}))
    .rejects.toMatchObject({code: 'JOB_HOST_ATTACH_REFUSED', reason: 'read', phase: 'record'});

  await writeFile(recordPath, JSON.stringify({...JSON.parse(originalRecord), pid: 999_999}), {mode: 0o600});
  await expect(startJobHost({...options, reuseOnly: {expected}}))
    .rejects.toMatchObject({code: 'JOB_HOST_ATTACH_REFUSED', reason: 'probe', phase: 'record'});

  const withoutIncarnation = JSON.parse(originalRecord) as Record<string, unknown>;
  delete withoutIncarnation.listenerIncarnation;
  await writeFile(recordPath, JSON.stringify(withoutIncarnation), {mode: 0o600});
  await expect(startJobHost({...options, reuseOnly: {expected}}))
    .rejects.toMatchObject({code: 'JOB_HOST_ATTACH_REFUSED', reason: 'incarnation-missing', phase: 'record'});
  const legacyOrdinary = await startJobHost(options);
  hosts.push(legacyOrdinary);
  expect(legacyOrdinary.reused).toBe(true);
  expect(legacyOrdinary.attachment).toBeNull();
  await writeFile(recordPath, originalRecord, {mode: 0o600});

  // 5. Closed job (without and with successor) refuses with reason: 'closed', phase: 'state'.
  const closeRes = await fetch(`${owner.origin}/jobs/${owner.session.jobId}/api`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + owner.session.hostCredentials().agent,
    },
    body: JSON.stringify({
      schema: JOB_API_SCHEMA,
      jobId: owner.session.jobId,
      requestId: 'close-1',
      verb: 'close',
      expectedGeneration: owner.session.status().generation,
      idempotencyKey: 'close-key-1',
      reason: 'done',
    }),
  });
  expect(closeRes.status).toBe(200);
  await expect(startJobHost({...options, reuseOnly: {expected}}))
    .rejects.toMatchObject({code: 'JOB_HOST_ATTACH_REFUSED', reason: 'closed', phase: 'state'});

  owner.stop();
  const successor = await startJobHost(options);
  hosts.push(successor);
  expect(successor.session.jobId).not.toBe(expected.jobId);
  await expect(startJobHost({...options, reuseOnly: {expected}}))
    .rejects.toMatchObject({code: 'JOB_HOST_ATTACH_REFUSED', reason: 'closed', phase: 'state'});

  // 6. Descriptor 65,536-byte boundary overflow omits listenerIncarnation while preserving ordinary behavior.
  const overflowState = join(f.scratch, 'overflow-state');
  const baseOverhead = JSON.stringify({
    schema: 'rig-review-job-host/1',
    apiSchema: JOB_API_SCHEMA,
    actSchema: JOB_ACT_SCHEMA,
    partsEnumeratorId: 'parts/1',
    partsEnumeratorVersion: f.partsEnumerator.version,
    jobId: '00000000-0000-4000-8000-000000000000',
    origin: 'http://127.0.0.1:65535',
    fingerprint: '',
    pid: process.pid,
    readerId: 'reader/1',
    bindingId: 'writer/1',
  }).length;
  const nearLimitFingerprint = 'z'.repeat(65_536 - baseOverhead - 10);
  const overflowOptions: JobHostOptions = {
    ...options,
    stateDir: overflowState,
    fingerprint: nearLimitFingerprint,
  };
  const nearLimitHost = await startJobHost(overflowOptions);
  hosts.push(nearLimitHost);
  expect(nearLimitHost.reused).toBe(false);
  expect(nearLimitHost.attachment).toBeNull();
  const nearLimitReused = await startJobHost(overflowOptions);
  hosts.push(nearLimitReused);
  expect(nearLimitReused.reused).toBe(true);
  expect(nearLimitReused.attachment).toBeNull();
  await expect(startJobHost({
    ...overflowOptions,
    reuseOnly: {
      expected: {
        ...expected,
        jobId: nearLimitHost.session.jobId,
        origin: nearLimitHost.origin,
        binding: {
          ...expected.binding,
          stateDir: nearLimitHost.session.attestation().stateDir,
          fingerprint: nearLimitFingerprint,
        },
      },
    },
  })).rejects.toMatchObject({code: 'JOB_HOST_ATTACH_REFUSED', reason: 'incarnation-missing', phase: 'record'});
});

test('CP1 item 4: exact readonly session is staged before the final network probe', async () => {
  const f = await createFixture(), options = baseOptions(f);
  const owner = await startJobHost(options); hosts.push(owner);
  const original = JobSession.openReadOnly;
  let adopted = 0;
  JobSession.openReadOnly = (...args) => {adopted++; return original(...args);};
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    expect(adopted).toBe(1); return originalFetch(input, init);
  }) as typeof fetch;
  try {const attached = await startJobHost({...options, reuseOnly: {expected: owner.attachment!}}); hosts.push(attached);}
  finally {JobSession.openReadOnly = original;}
});

test('CP1 item 6: missing incarnation has the named record refusal', async () => {
  const f = await createFixture(), options = baseOptions(f);
  const owner = await startJobHost(options); hosts.push(owner);
  const expected = owner.attachment!, path = join(expected.binding.stateDir, 'job-ui', expected.jobId + '.json');
  const descriptor = JSON.parse(await readFile(path, 'utf8')); delete descriptor.listenerIncarnation;
  await writeFile(path, JSON.stringify(descriptor));
  await expect(startJobHost({...options, reuseOnly: {expected}})).rejects.toMatchObject({
    code: 'JOB_HOST_ATTACH_REFUSED', reason: 'incarnation-missing', phase: 'record'});
});

test('CP1 simultaneous attaches have empty bootstrap writes, zero hooks and independent disposal', async () => {
  const f = await createFixture();
  const calls = {install: 0, reader: 0, enumerate: 0, snapshot: 0, allocate: 0};
  const options: JobHostOptions = {...baseOptions(f),
    installWriterBinding: () => {calls.install++;}, readPublished: async () => {calls.reader++; return f.getContext();},
    partsEnumerator: {version: f.partsEnumerator.version, enumerate: () => {calls.enumerate++; return [];}},
    afterSnapshot: () => {calls.snapshot++;}};
  const owner = await startJobHost(options); hosts.push(owner);
  const expected = owner.attachment!, before = await stateImage(options.stateDir), grant = owner.session.writerGrant();
  const open = JobStore.prototype.open;
  JobStore.prototype.open = function(...args) {calls.allocate++; return open.apply(this, args);};
  let attached: JobOwnerHost[];
  try {attached = await Promise.all([startJobHost({...options, reuseOnly: {expected}}), startJobHost({...options, reuseOnly: {expected}})]);}
  finally {JobStore.prototype.open = open;}
  hosts.push(...attached);
  console.error(JSON.stringify({proof: 'strict-bootstrap-counters', calls}));
  expect(calls).toEqual({install: 1, reader: 0, enumerate: 0, snapshot: 0, allocate: 0});
  expect(await stateImage(options.stateDir)).toEqual(before);
  attached[0]!.stop();
  expect(attached[1]!.session.writerGrant()).toEqual(grant);
  expect(await attached[1]!.ports.jobLiveness(expected.jobId)).toMatchObject({ok: true, value: {active: true}});
  attached[1]!.stop();
  expect(await stateImage(options.stateDir)).toEqual(before);
  expect(owner.session.status().status).toBe('active');
});

test('CP1 staged adoption rechecks all four filesystem identities before sending credentials', async () => {
  for (const target of ['root', 'stateDir', 'store', 'record'] as const) {
    const f = await createFixture(), options = baseOptions(f), owner = await startJobHost(options); hosts.push(owner);
    const expected = owner.attachment!, paths = {root: expected.binding.root, stateDir: expected.binding.stateDir,
      store: join(expected.binding.stateDir, 'jobs.sqlite'), record: join(expected.binding.stateDir, 'job-ui', expected.jobId + '.json')};
    const path = paths[target], backup = path + '.saved';
    const original = JobSession.openReadOnly;
    let probes = 0, moved = false;
    JobSession.openReadOnly = (...args) => {
      const staged = original(...args);
      renameSync(path, backup); moved = true;
      if (target === 'root' || target === 'stateDir') mkdirSync(path, {mode: 0o700});
      else writeFileSync(path, readFileSync(backup), {mode: 0o600});
      return staged;
    };
    globalThis.fetch = (async () => {probes++; throw new Error('must not send');}) as unknown as typeof fetch;
    try {
      await expect(startJobHost({...options, reuseOnly: {expected}})).rejects.toMatchObject({
        code: 'JOB_HOST_ATTACH_REFUSED', reason: 'race', phase: 'adoption'});
      expect(probes).toBe(0);
    } finally {
      JobSession.openReadOnly = original; globalThis.fetch = originalFetch;
      if (moved) {await rm(path, {recursive: true, force: true}); await rename(backup, path);}
    }
  }
});

test('CP1 lazy write adopts only the same existing file and same exact job identity', async () => {
  for (const target of ['missing-store', 'replaced-store', 'replaced-state', 'changed-row', 'replaced-root']) {
    const f = await createFixture(), options = baseOptions(f), owner = await startJobHost(options); hosts.push(owner);
    const expected = owner.attachment!, attached = await startJobHost({...options, reuseOnly: {expected}}); hosts.push(attached);
    const path = target === 'replaced-state' ? expected.binding.stateDir : target === 'replaced-root' ? expected.binding.root : join(expected.binding.stateDir, 'jobs.sqlite');
    const backup = path + '.lazy-original', token = attached.session.hostCredentials().agent;
    if (target === 'changed-row') {
      const db = new Database(path);
      try {db.query("UPDATE jobs SET document=json_set(document,'$.uiCapability',?) WHERE job_id=?").run('0'.repeat(64), expected.jobId);} finally {db.close();}
    } else {
      await rename(path, backup);
      if (target === 'replaced-state') await cp(backup, path, {recursive: true});
      else if (target === 'replaced-root') await mkdir(path);
      else if (target === 'replaced-store') await writeFile(path, await readFile(backup), {mode: 0o600});
    }
    try {
      const before = target === 'missing-store' ? null : await stateImage(path);
      const result = await semantic(attached, 'close', {expectedGeneration: 0, idempotencyKey: 'reject-lazy', reason: 'cannot adopt'}, token);
      expect(result.ok).toBe(false);
      expect(['JOB_STORAGE_FAILED', 'JOB_ROOT_REPLACED']).toContain(result.error!.code);
      if (before) expect(await stateImage(path)).toEqual(before);
      else expect(await Bun.file(path).exists()).toBe(false);
    } finally {
      attached.stop();
      if (target !== 'changed-row') {await rm(path, {recursive: true, force: true}); await rename(backup, path);}
    }
  }
});

test('HQ first-read reachability requires successful storage read before a session can expose API ports', async () => {
  const f = await createFixture(), options = baseOptions(f);
  const owner = await startJobHost(options); hosts.push(owner);
  const originalOpen = JobStore.prototype.open, originalGet = JobStore.prototype.get;
  const refusal = new JobError('JOB_STORAGE_FAILED', 'planted before first successful read');
  let published = 0;
  try {
    JobStore.prototype.open = () => {throw refusal;};
    JobStore.prototype.get = () => {throw refusal;};
    for (const mode of ['ordinary', 'readonly']) {
      let session: JobSession | undefined, caught: unknown;
      try {
        session = mode === 'ordinary' ? new JobSession(options) : JobSession.openReadOnly(options, owner.session.jobId);
        published++;
      } catch (error) {caught = error;}
      expect(caught).toBe(refusal);
      expect(session).toBeUndefined();
    }
    expect(published).toBe(0);
  } finally {JobStore.prototype.open = originalOpen; JobStore.prototype.get = originalGet;}
  const generations: number[] = [];
  JobStore.prototype.get = function(...args) {
    const row = originalGet.apply(this, args);
    generations.push(row.closure?.generation ?? (row.data as {generation: number}).generation);
    return row;
  };
  let session: JobSession | undefined;
  try {
    session = JobSession.openReadOnly(options, owner.session.jobId);
    expect(generations.length).toBeGreaterThan(0);
    expect(generations.every(Number.isSafeInteger)).toBe(true);
    const {createJobHostPorts} = await import('../src/job-api.ts');
    const ports = createJobHostPorts(session, owner.origin);
    const response = await ports.handleJobApi(new Request(owner.origin + `/jobs/${session.jobId}/api`, {method: 'POST'}));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({generation: generations[0], ok: false, error: {code: 'JOB_REQUEST_INVALID'}});
  } finally {JobStore.prototype.get = originalGet; session?.dispose();}
});

test('HQ failure catch keeps original refusal and last observed generation without storage reread', async () => {
  for (const mode of ['renamed', 'deleted']) {
    const f = await createFixture(), options = baseOptions(f);
    const owner = await startJobHost(options); hosts.push(owner);
    const attached = await startJobHost({...options, reuseOnly: {expected: owner.attachment!}}); hosts.push(attached);
    const published = await f.publishRequest(); if (published.verb !== 'publish') throw new Error('fixture');
    expect(await semantic(attached, 'publish', {expectedGeneration: 0, idempotencyKey: 'hq-generation', result: published.result, freeze: published.freeze})).toMatchObject({ok: true});
    const known = attached.session.status().generation;
    expect(known).toBeGreaterThan(0);
    const token = attached.session.hostCredentials().agent;
    const file = join(options.stateDir, 'jobs.sqlite'), backup = file + '.hq-saved', bytes = await readFile(file);
    const authorize = attached.session.authorize.bind(attached.session), status = attached.session.status.bind(attached.session);
    const originalGet = JobStore.prototype.get;
    let catchReads = 0, getReads = 0, missing = false;
    JobStore.prototype.get = function(...args) {if (missing) getReads++; return originalGet.apply(this, args);};
    attached.session.authorize = (role, given) => {
      authorize(role, given);
      if (mode === 'renamed') renameSync(file, backup); else require('node:fs').unlinkSync(file);
      missing = true;
      throw new JobError('JOB_SOURCE_MISMATCH', 'original named refusal');
    };
    attached.session.status = () => {catchReads++; return status();};
    try {
      const result = await semantic(attached, 'next', {after: null, waitMs: 0}, token);
      expect(result).toMatchObject({generation: known, ok: false, error: {code: 'JOB_SOURCE_MISMATCH', message: 'original named refusal'}});
      expect(catchReads).toBe(0); expect(getReads).toBe(0);
    } finally {
      JobStore.prototype.get = originalGet;
      attached.session.authorize = authorize; attached.session.status = status;
      if (missing) {if (mode === 'renamed') await rename(backup, file); else await writeFile(file, bytes, {mode: 0o600});}
    }
  }
});

test('CP1 real recovery-required SQLite journal refuses without recovery or bootstrap writes', async () => {
  const f = await createFixture(), options = baseOptions(f), owner = await startJobHost(options); hosts.push(owner);
  const expected = owner.attachment!; owner.stop();
  const file = join(options.stateDir, 'jobs.sqlite');
  const argv = [process.execPath, '-e', `import {Database} from 'bun:sqlite';
    const db=new Database(${JSON.stringify(file)});db.exec('PRAGMA cache_size=1; PRAGMA synchronous=FULL; BEGIN IMMEDIATE');
    db.query("UPDATE jobs SET document=json_set(document,'$.crashPad',?) WHERE job_id=?").run('x'.repeat(2*1024*1024),${JSON.stringify(expected.jobId)});
    process.kill(process.pid,'SIGKILL');`];
  const child = Bun.spawnSync(argv);
  console.error(JSON.stringify({proof: 'hot-journal-plant', argv, exit: child.exitCode, signal: child.signalCode, stdout: child.stdout.toString(), stderr: child.stderr.toString()}));
  expect(child.exitCode).not.toBe(0);
  const journal = await readFile(file + '-journal'); expect(journal.length).toBeGreaterThan(0);
  const before = await stateImage(options.stateDir);
  await expect(startJobHost({...options, reuseOnly: {expected}})).rejects.toMatchObject({code: 'JOB_HOST_ATTACH_REFUSED', reason: 'read', phase: 'state'});
  expect(await stateImage(options.stateDir)).toEqual(before);
});

async function checkPrivateEntryRefusals(f: Awaited<ReturnType<typeof jobFixture>>) {
  const options = baseOptions(f), owner = await startJobHost(options);
  const expected = owner.attachment!;
  owner.stop();

  const store = join(options.stateDir, 'jobs.sqlite'), control = join(options.stateDir, 'job-ui'), record = join(control, expected.jobId + '.json');
  // Each strict refusal starts from the same stopped host and pristine store.
  const pristineStore = await readFile(store);
  for (const target of ['state', 'store', 'control', 'record', 'missing-control', 'missing-job', 'schema', 'missing-schema', 'oversized-document', 'missing-table', 'record-symlink', 'store-hardlink']) {
    const entries: Record<string, string> = {state: options.stateDir, store, control, record};
    let expectedError: Record<string, unknown> = {code: 'JOB_HOST_ATTACH_REFUSED', reason: 'read', phase: ['control', 'record', 'record-symlink'].includes(target) ? 'record' : 'state'};
    let restore: (() => Promise<void>) | undefined;
    if (target in entries) {
      const path = entries[target]!, mode = lstatSync(path).mode & 0o777;
      await chmod(path, mode | 0o044); restore = () => chmod(path, mode);
    } else if (target === 'missing-control') {
      await rename(control, control + '.saved'); restore = () => rename(control + '.saved', control);
      expectedError = {code: 'JOB_HOST_ATTACH_REFUSED', reason: 'missing', phase: 'record'};
    } else if (target === 'record-symlink') {
      await rename(record, record + '.saved'); await symlink(record + '.saved', record);
      restore = async () => {await unlink(record); await rename(record + '.saved', record);};
    } else if (target === 'store-hardlink') {
      require('node:fs').linkSync(store, store + '.link'); restore = () => unlink(store + '.link');
    } else {
      restore = () => writeFile(store, pristineStore);
      const db = new Database(store);
      try {
        if (target === 'missing-job') {db.query('DELETE FROM jobs WHERE job_id=?').run(expected.jobId); expectedError = {code: 'JOB_HOST_ATTACH_REFUSED', reason: 'missing', phase: 'state'};}
        if (target === 'schema') {db.query("UPDATE jobs SET document=json_set(document,'$.apiSchema','old') WHERE job_id=?").run(expected.jobId);
          expectedError = {code: 'JOB_HOST_REUSE_MISMATCH', field: 'apiSchema', expected: JOB_API_SCHEMA, actual: 'old'};}
        if (target === 'missing-schema') db.query("UPDATE jobs SET document=json_remove(document,'$.actSchema') WHERE job_id=?").run(expected.jobId);
        if (target === 'oversized-document') db.query("UPDATE jobs SET document=json_set(document,'$.oversized',?) WHERE job_id=?").run('x'.repeat(16 * 1024 * 1024), expected.jobId);
        if (target === 'missing-table') db.exec('DROP TABLE job_act_stills');
      } finally {db.close();}
    }
    try {
      const before = await stateImage(options.stateDir);
      await expect(startJobHost({...options, reuseOnly: {expected}})).rejects.toMatchObject(expectedError);
      expect(await stateImage(options.stateDir)).toEqual(before);
    } finally {await restore?.();}
  }
}

test('CP1 private entry, missing control, schema and stored-document refusals preserve bytes', () => {
  const work = (async () => {
    const f = await jobFixture();
    try {
      await checkPrivateEntryRefusals(f);
    } finally {
      await f.close();
    }
  })();
  pendingPrivateEntry = work.catch(() => {});
  return work;
});
