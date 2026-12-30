import {afterEach, expect, test} from 'bun:test';
import {readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {JobSession} from '../src/job-session.ts';
import {createJobRequestContext, jobHostIdentity} from '../src/job-front.ts';
import {startJobHost, type JobHostOptions, type JobHostReuseExpectation} from '../src/job-host.ts';
import {
  baseOptions,
  cloneExpected,
  createJobHostAttachFixtures,
  observed,
  originalFetch,
  probeRequest,
  stateImage,
} from './helpers/job-host-attach.ts';

const {createFixture, hosts, servers, cleanup} = createJobHostAttachFixtures();
afterEach(cleanup);

test('hook IDs and fingerprints longer than 1024 bytes succeed within the 65536-byte transport envelope', async () => {
  const f = await createFixture();
  const longToken = 'x'.repeat(2048);
  const options: JobHostOptions = {
    ...baseOptions(f),
    fingerprint: 'fp-' + longToken,
    readerId: 'reader-' + longToken,
    bindingId: 'writer-' + longToken,
    partsEnumeratorId: 'parts-' + longToken,
  };
  const owner = await startJobHost(options);
  hosts.push(owner);
  expect(owner.attachment).not.toBeNull();
  const attached = await startJobHost({
    ...options,
    reuseOnly: {expected: owner.attachment!},
  });
  hosts.push(attached);
  expect(attached.reused).toBe(true);
  expect(attached.attachment?.binding.fingerprint).toBe('fp-' + longToken);
});

test('probe failures and POST /jobs/<jobId>/host security boundaries refuse cleanly', async () => {
  const f = await createFixture();
  const options = baseOptions(f);
  const owner = await startJobHost(options);
  hosts.push(owner);
  const expected = owner.attachment!;
  const uiCap = owner.session.hostCredentials().ui;
  const hostUrl = `${owner.origin}/jobs/${expected.jobId}/host`;

  // Direct POST /jobs/<jobId>/host boundary checks.
  expect((await fetch(hostUrl, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({expected, observed: observed(expected)}),
  })).status).toBe(403);
  expect((await fetch(hostUrl, {
    method: 'POST',
    headers: {'Content-Type': 'application/json', Origin: owner.origin, 'X-Review-Capability': 'wrong'},
    body: JSON.stringify({expected, observed: observed(expected)}),
  })).status).toBe(403);
  expect((await fetch(hostUrl, {
    method: 'POST',
    headers: {'Content-Type': 'application/json', Origin: owner.origin, 'X-Review-Capability': uiCap},
    body: JSON.stringify({schema: 'wrong', jobId: expected.jobId, listenerIncarnation: expected.listenerIncarnation}),
  })).status).toBe(400);
  expect((await fetch(hostUrl, {
    method: 'POST',
    headers: {'Content-Type': 'application/json', Origin: owner.origin, 'X-Review-Capability': uiCap},
    body: 'x'.repeat(65_537),
  })).status).toBe(413);

  // Simulated probe responses (403, 500, redirect, oversized >65536 bytes, malformed JSON, wrong PID, GET-only listener).
  const badResponses: Array<[() => Response, 'probe' | 'read']> = [
    [() => new Response(null, {status: 403}), 'probe'],
    [() => new Response(null, {status: 405}), 'probe'],
    [() => new Response(null, {status: 500}), 'probe'],
    [() => new Response(null, {status: 302, headers: {Location: 'http://127.0.0.1:1/'}}), 'probe'],
    [() => new Response('{"pad":"' + 'a'.repeat(66_000) + '"}', {status: 200}), 'probe'],
    [() => new Response('not-json', {status: 200}), 'probe'],
    [() => Response.json({ok: true, attachment: expected, pid: process.pid + 1}), 'read'],
  ];
  for (const [makeResponse, reason] of badResponses) {
    globalThis.fetch = (async () => makeResponse()) as unknown as typeof fetch;
    await expect(startJobHost({...options, reuseOnly: {expected}}))
      .rejects.toMatchObject({code: 'JOB_HOST_ATTACH_REFUSED', reason, phase: 'probe'});
  }
  globalThis.fetch = originalFetch;
});

test('CP1 item 2: private POST exact expected and observed shape attests full binding', async () => {
  const f = await createFixture(), options = baseOptions(f);
  const owner = await startJobHost(options); hosts.push(owner);
  const expected = owner.attachment!;
  const res = await originalFetch(probeRequest(owner, {expected, observed: observed(expected)}));
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ok: true, attachment: expected, pid: process.pid});
});

test('CP1 owner compares every observed identity, full binding and exact POST keys', async () => {
  const f = await createFixture(), options = baseOptions(f), owner = await startJobHost(options); hosts.push(owner);
  const expected = owner.attachment!, initial = await stateImage(options.stateDir);
  for (const key of ['root', 'stateDir', 'store', 'record']) {
    const files = observed(expected); (files[key] as {ino: number}).ino++;
    const response = await originalFetch(probeRequest(owner, {expected, observed: files}));
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ok: false, error: {code: 'JOB_HOST_ATTACH_REFUSED', reason: 'replaced', phase: 'acceptance'}});
  }
  const wrong = cloneExpected(expected); (wrong.binding as {fingerprint: string}).fingerprint = 'different';
  const mismatch = await originalFetch(probeRequest(owner, {expected: wrong, observed: observed(expected)}));
  expect(await mismatch.json()).toEqual({ok: false, error: {code: 'JOB_HOST_REUSE_MISMATCH', field: 'fingerprint', expected: 'different', actual: expected.binding.fingerprint}});
  for (const body of [
    {expected, observed: observed(expected), extra: true},
    {expected}, {schema: 'rig-review-job-host-attach/1', jobId: expected.jobId, listenerIncarnation: expected.listenerIncarnation},
    {expected, observed: {...observed(expected), extra: {dev: 0, ino: 0}}},
    ...[-1, 0.1, Number.MAX_SAFE_INTEGER + 1, null, '1'].map(dev => ({expected, observed: {...observed(expected), root: {dev, ino: 1}}})),
  ]) {
    const res = await originalFetch(probeRequest(owner, body)); expect(res.status).toBe(400); await res.body?.cancel();
  }
  expect(await stateImage(options.stateDir)).toEqual(initial);
});

test('CP1 cancelled and stalled request or response bodies are bounded and released', async () => {
  const f = await createFixture(), options = baseOptions(f), owner = await startJobHost(options); hosts.push(owner);
  const expected = owner.attachment!, before = await stateImage(options.stateDir);
  let cancelled = 0;
  globalThis.fetch = (async () => new Response(new ReadableStream<Uint8Array>({start(c) {c.enqueue(Buffer.from('{'));}, cancel() {cancelled++;}}))) as unknown as typeof fetch;
  await expect(startJobHost({...options, reuseOnly: {expected}})).rejects.toMatchObject({code: 'JOB_HOST_ATTACH_REFUSED', reason: 'probe', phase: 'probe'});
  expect(cancelled).toBe(1);
  globalThis.fetch = (async (_input: unknown, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
    init!.signal!.addEventListener('abort', () => reject(new Error('headers timeout')), {once: true});
  })) as typeof fetch;
  await expect(startJobHost({...options, reuseOnly: {expected}})).rejects.toMatchObject({code: 'JOB_HOST_ATTACH_REFUSED', reason: 'probe', phase: 'probe'});
  globalThis.fetch = originalFetch;
  const context = createJobRequestContext(owner.session, options, owner.origin, jobHostIdentity(options), undefined, expected.listenerIncarnation); context.publish();
  const abort = new AbortController(); let bodyCancelled = false;
  const stalled = new ReadableStream<Uint8Array>({start(c) {c.enqueue(Buffer.from('{'));}, cancel() {bodyCancelled = true;}});
  const pending = context.fetch(new Request(probeRequest(owner, {}), {body: stalled, signal: abort.signal}));
  abort.abort(); const response = await pending; expect(response.status).toBe(400); await response.body?.cancel();
  expect(bodyCancelled).toBe(true); expect(stalled.locked).toBe(false);
  expect(context.busy).toBe(false); context.stop();
  expect(await stateImage(options.stateDir)).toEqual(before);
}, 10_000);

test('CP1 structured server refusals survive client validation and missing live incarnation is named', async () => {
  const f = await createFixture(), options = baseOptions(f), owner = await startJobHost(options); hosts.push(owner);
  const expected = owner.attachment!;
  for (const [status, error] of [
    [503, {code: 'JOB_HOST_ATTACH_REFUSED', reason: 'stopped', phase: 'acceptance'}],
    [409, {code: 'JOB_HOST_ATTACH_REFUSED', reason: 'closed', phase: 'acceptance'}],
    [409, {code: 'JOB_HOST_REUSE_MISMATCH', field: 'reviewer.id', expected: 'e', actual: 'a'}],
  ] as const) {
    globalThis.fetch = (async () => Response.json({ok: false, error}, {status})) as unknown as typeof fetch;
    await expect(startJobHost({...options, reuseOnly: {expected}})).rejects.toMatchObject(error);
  }
  const attachment: Record<string, unknown> = {...expected}; delete attachment.listenerIncarnation;
  globalThis.fetch = (async () => Response.json({ok: true, attachment, pid: process.pid})) as unknown as typeof fetch;
  await expect(startJobHost({...options, reuseOnly: {expected}})).rejects.toMatchObject({code: 'JOB_HOST_ATTACH_REFUSED', reason: 'incarnation-missing', phase: 'probe'});
  for (const bad of [
    {ok: false, error: {code: 'JOB_HOST_ATTACH_REFUSED', reason: 'stopped', phase: 'commit'}},
    {ok: false, error: {code: 'JOB_HOST_REUSE_MISMATCH', field: 'invented', expected: '', actual: ''}},
    {ok: false, error: {code: 'JOB_HOST_ATTACH_REFUSED', reason: 'stopped', phase: 'acceptance', extra: true}},
  ]) {
    globalThis.fetch = (async () => Response.json(bad, {status: 409})) as unknown as typeof fetch;
    await expect(startJobHost({...options, reuseOnly: {expected}})).rejects.toMatchObject({code: 'JOB_HOST_ATTACH_REFUSED', reason: 'probe', phase: 'probe'});
  }
});

test('CP1 GET raw projection and exact 65536-byte descriptor budget preserve ordinary behavior', async () => {
  const f = await createFixture(), options = baseOptions(f), first = await startJobHost(options); hosts.push(first);
  const initial = first.attachment!, recordPath = join(options.stateDir, 'job-ui', initial.jobId + '.json');
  const descriptor = JSON.parse(await readFile(recordPath, 'utf8'));
  const {listenerIncarnation: _token, ...legacy} = descriptor;
  const get = () => originalFetch(first.origin + `/jobs/${first.session.jobId}/host`, {headers: {'X-Review-Capability': first.session.hostCredentials().ui}});
  expect(await (await get()).text()).toBe(JSON.stringify(legacy));
  const legacyBytes = JSON.stringify(legacy).padEnd(65536, ' ');
  await writeFile(recordPath, legacyBytes);
  const reused = await startJobHost(options); hosts.push(reused);
  expect(reused.reused).toBe(true); expect(reused.attachment).toBeNull();
  expect(await readFile(recordPath, 'utf8')).toBe(legacyBytes);
  await writeFile(recordPath, legacyBytes + ' ');
  await expect(startJobHost(options)).rejects.toThrow('bounded regular file required');
  await writeFile(recordPath, JSON.stringify(descriptor));
  first.stop();
  const overhead = Buffer.byteLength(JSON.stringify({...descriptor, fingerprint: ''}));
  for (const extra of [0, 1]) {
    const long = {...options, fingerprint: 'x'.repeat(65536 - overhead + extra), port: Number(new URL(first.origin).port)};
    const host = await startJobHost(long); hosts.push(host);
    const path = join(options.stateDir, 'job-ui', host.session.jobId + '.json');
    const bytes = await readFile(path), value = JSON.parse(bytes.toString());
    if (!extra) {expect(bytes.length).toBe(65536); expect(value.listenerIncarnation).toMatch(/^[0-9a-f-]{36}$/);}
    else {expect(value.listenerIncarnation).toBeUndefined(); expect(bytes.length).toBeLessThanOrEqual(65536);}
    expect(host.attachment).toBeNull();
    const ordinary = await startJobHost(long); hosts.push(ordinary);
    expect(ordinary.reused).toBe(true); expect(ordinary.attachment).toBeNull(); ordinary.stop();
    expect(await readFile(path)).toEqual(bytes);
    const full = {...initial, jobId: host.session.jobId, origin: host.origin, binding: {...initial.binding, fingerprint: long.fingerprint}};
    if (extra) await expect(startJobHost({...long, reuseOnly: {expected: full}})).rejects.toMatchObject({
      code: 'JOB_HOST_ATTACH_REFUSED', reason: 'incarnation-missing', phase: 'record'});
    host.stop();
  }
});

test('CP1 request and response envelopes accept exactly 65536 bytes and refuse 65537', async () => {
  const f = await createFixture(), options = baseOptions(f), owner = await startJobHost(options); hosts.push(owner);
  const expected = owner.attachment!, input = JSON.stringify({expected, observed: observed(expected)});
  const req = (bytes: string) => new Request(owner.origin + `/jobs/${expected.jobId}/host`, {method: 'POST', headers: {
    'Content-Type': 'application/json', Origin: owner.origin, 'X-Review-Capability': owner.session.hostCredentials().ui}, body: bytes});
  const accepted = await originalFetch(req(input.padEnd(65536, ' ')));
  expect(accepted.status).toBe(200); expect(await accepted.json()).toMatchObject({ok: true, attachment: expected});
  const refused = await originalFetch(req(input.padEnd(65537, ' ')));
  expect(refused.status).toBe(413); expect(await refused.json()).toMatchObject({error: {code: 'JOB_BODY_LIMIT'}});
  for (const extra of [0, 1]) {
    const payload = JSON.stringify({ok: true, attachment: expected, pid: process.pid}).padEnd(65536 + extra, ' ');
    globalThis.fetch = (async () => new Response(payload, {headers: {'Content-Type': 'application/json'}})) as unknown as typeof fetch;
    if (!extra) {const attached = await startJobHost({...options, reuseOnly: {expected}}); hosts.push(attached); expect(attached.attachment).toEqual(expected);}
    else await expect(startJobHost({...options, reuseOnly: {expected}})).rejects.toMatchObject({code: 'JOB_HOST_ATTACH_REFUSED', reason: 'probe', phase: 'probe'});
  }
});

test('CP1 explicit port 80 uses normalized HTTP Origin while preserving the tuple spelling', async () => {
  const f = await createFixture(), options = baseOptions(f), owner = await startJobHost(options); hosts.push(owner);
  const incarnation = owner.attachment!.listenerIncarnation;
  const context = createJobRequestContext(owner.session, options, 'http://127.0.0.1:80', jobHostIdentity(options), undefined, incarnation);
  const path = join(options.stateDir, 'job-ui', owner.session.jobId + '.json'), bytes = await readFile(path);
  await writeFile(path, JSON.stringify(context.descriptor().record)); context.publish();
  try {
    const expected = context.ownerAttachment();
    const response = await context.fetch(new Request(`http://127.0.0.1:80/jobs/${expected.jobId}/host`, {method: 'POST',
      headers: {'Content-Type': 'application/json', Origin: 'http://127.0.0.1', 'X-Review-Capability': owner.session.hostCredentials().ui},
      body: JSON.stringify({expected, observed: observed(expected)})}));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ok: true, attachment: expected, pid: process.pid});
    expect(expected.origin).toBe('http://127.0.0.1:80');
  } finally {context.stop(); await writeFile(path, bytes);}
});

test('CP1 real redirect is refused without following it or changing inspected state', async () => {
  const f = await createFixture(), options = baseOptions(f), owner = await startJobHost(options); hosts.push(owner);
  let followed = 0;
  const sink = Bun.serve({hostname: '127.0.0.1', port: 0, fetch() {followed++; return new Response('unexpected');}}); servers.push(sink);
  const redirect = Bun.serve({hostname: '127.0.0.1', port: 0, fetch() {return new Response(null, {status: 302, headers: {Location: `http://127.0.0.1:${sink.port}/`}});}}); servers.push(redirect);
  const before = await stateImage(options.stateDir);
  globalThis.fetch = ((_: RequestInfo | URL, init?: RequestInit) => originalFetch(`http://127.0.0.1:${redirect.port}/`, init)) as typeof fetch;
  await expect(startJobHost({...options, reuseOnly: {expected: owner.attachment!}})).rejects.toMatchObject({code: 'JOB_HOST_ATTACH_REFUSED', reason: 'probe', phase: 'probe'});
  expect(followed).toBe(0); expect(await stateImage(options.stateDir)).toEqual(before);
});

test('CP1 standalone attachment checks serialized strict request budget while preserving ownerAttachment and exact 65536-byte boundary', async () => {
  const f = await createFixture(), options = baseOptions(f), first = await startJobHost(options); hosts.push(first);
  const initial = first.attachment!, port = Number(new URL(first.origin).port);
  const recordPath = join(options.stateDir, 'job-ui', initial.jobId + '.json');
  const initialObserved = observed(initial);
  first.stop();
  const reqOverhead = Buffer.byteLength(JSON.stringify({
    expected: {...initial, binding: {...initial.binding, readerId: ''}},
    observed: initialObserved,
  }));

  const serveInPlaceRecord = async (hostOptions: JobHostOptions) => {
    const session = new JobSession(hostOptions);
    let context!: ReturnType<typeof createJobRequestContext>;
    const server = Bun.serve({
      hostname: '127.0.0.1',
      port,
      idleTimeout: 0,
      fetch(request) { return context.fetch(request); },
    });
    servers.push(server);
    const origin = `http://127.0.0.1:${server.port}`;
    context = createJobRequestContext(session, hostOptions, origin, jobHostIdentity(hostOptions));
    const descriptorBytes = JSON.stringify(context.descriptor().record);
    await writeFile(recordPath, descriptorBytes);
    context.publish();
    let stopped = false;
    const stop = () => {
      if (stopped) return;
      stopped = true;
      context.stop();
      server.stop(true);
      session.dispose();
    };
    hosts.push({session, ports: context.ports, origin, ownerUrl: '', reused: false, attachment: context.attachment(), stop});
    return {session, context, origin, descriptorBytes, stop};
  };

  const overOptions: JobHostOptions = {...options, port, readerId: 'r'.repeat(65536 - reqOverhead + 1)};
  const over = await serveInPlaceRecord(overOptions);
  const overDescriptor = JSON.parse(over.descriptorBytes) as {listenerIncarnation?: string};
  expect(Buffer.byteLength(over.descriptorBytes)).toBeLessThanOrEqual(65536);
  expect(overDescriptor.listenerIncarnation).toMatch(/^[0-9a-f-]{36}$/);
  const unadvertised = over.context.ownerAttachment();
  expect(observed(unadvertised)).toEqual(initialObserved);
  expect(Buffer.byteLength(JSON.stringify({ok: true, attachment: unadvertised, pid: process.pid}))).toBeLessThanOrEqual(65536);
  expect(Buffer.byteLength(JSON.stringify({expected: unadvertised, observed: observed(unadvertised)}))).toBe(65537);
  expect(over.context.attachment()).toBeNull();
  const ordinaryOver = await startJobHost(overOptions); hosts.push(ordinaryOver);
  expect(ordinaryOver.reused).toBe(true);
  expect(ordinaryOver.attachment).toBeNull();
  await expect(startJobHost({...overOptions, reuseOnly: {expected: unadvertised}})).rejects.toMatchObject({code: 'JOB_BODY_LIMIT'});
  ordinaryOver.stop();
  over.stop();

  const exactOptions: JobHostOptions = {...options, port, readerId: 'r'.repeat(65536 - reqOverhead)};
  const exact = await serveInPlaceRecord(exactOptions);
  const exactAttachment = exact.context.attachment();
  expect(exactAttachment).not.toBeNull();
  expect(observed(exactAttachment!)).toEqual(initialObserved);
  expect(Buffer.byteLength(JSON.stringify({expected: exactAttachment, observed: observed(exactAttachment!)}))).toBe(65536);
  expect(Buffer.byteLength(JSON.stringify({ok: true, attachment: exactAttachment, pid: process.pid}))).toBeLessThanOrEqual(65536);
  const ordinaryExact = await startJobHost(exactOptions); hosts.push(ordinaryExact);
  expect(ordinaryExact.reused).toBe(true);
  expect(ordinaryExact.attachment).toEqual(exactAttachment);
  const strictExact = await startJobHost({...exactOptions, reuseOnly: {expected: exactAttachment!}}); hosts.push(strictExact);
  expect(strictExact.reused).toBe(true);
  expect(strictExact.attachment).toEqual(exactAttachment);
  strictExact.stop();
  ordinaryExact.stop();
  exact.stop();

  const standaloneOverOptions: JobHostOptions = {...options, port, readerId: 'r'.repeat(65536 - reqOverhead + 32)};
  const standaloneOver = await startJobHost(standaloneOverOptions); hosts.push(standaloneOver);
  const standaloneDescriptorBytes = await readFile(recordPath, 'utf8');
  const standaloneDescriptor = JSON.parse(standaloneDescriptorBytes) as {listenerIncarnation?: string};
  expect(standaloneOver.reused).toBe(false);
  expect(standaloneOver.attachment).toBeNull();
  expect(Buffer.byteLength(standaloneDescriptorBytes)).toBeLessThanOrEqual(65536);
  expect(standaloneDescriptor.listenerIncarnation).toMatch(/^[0-9a-f-]{36}$/);
  const standaloneUnadvertised: JobHostReuseExpectation = {
    ...initial,
    jobId: standaloneOver.session.jobId,
    origin: standaloneOver.origin,
    listenerIncarnation: standaloneDescriptor.listenerIncarnation!,
    binding: {...initial.binding, readerId: standaloneOverOptions.readerId!},
  };
  expect(Buffer.byteLength(JSON.stringify({ok: true, attachment: standaloneUnadvertised, pid: process.pid}))).toBeLessThanOrEqual(65536);
  expect(Buffer.byteLength(JSON.stringify({expected: standaloneUnadvertised, observed: observed(standaloneUnadvertised)}))).toBeGreaterThan(65536);
  await expect(startJobHost({...standaloneOverOptions, reuseOnly: {expected: standaloneUnadvertised}})).rejects.toMatchObject({code: 'JOB_BODY_LIMIT'});
  standaloneOver.stop();
});
