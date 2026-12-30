import {afterEach, expect, test} from 'bun:test';
import {cp, mkdir, readFile, rename, rm, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {JobSession} from '../src/job-session.ts';
import {createJobRequestContext, jobHostIdentity} from '../src/job-front.ts';
import {JOB_API_SCHEMA, startJobHost, type JobHostOptions, type JobHostReuseExpectation} from '../src/job-host.ts';
import {seedHistoricalVerdictAsk} from './helpers/historical-verdict-ask.ts';
import {
  baseOptions,
  createJobHostAttachFixtures,
  observed,
  originalFetch,
  probeRequest,
  semantic,
  stateImage,
} from './helpers/job-host-attach.ts';

const {createFixture, hosts, cleanup} = createJobHostAttachFixtures();
afterEach(cleanup);

test('accepted validation precedes later close and stop; no post-probe adoption occurs', async () => {
  const f = await createFixture(), options = baseOptions(f);
  const owner = await startJobHost(options); hosts.push(owner);
  const expected = owner.attachment!;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await originalFetch(input, init);
    // Fully receive success before committing the later lifecycle event.
    const payload = await response.json();
    const independent = new JobSession(options);
    try {
      const ports = (await import('../src/job-api.ts')).createJobHostPorts(independent, owner.origin);
      const later = {...owner, session: independent, ports};
      expect(await semantic(later, 'close', {expectedGeneration: 0, idempotencyKey: 'after-accept', reason: 'later'}))
        .toMatchObject({ok: true});
    } finally {independent.dispose();}
    owner.stop();
    return Response.json(payload);
  }) as typeof fetch;
  const attached = await startJobHost({...options, reuseOnly: {expected}}); hosts.push(attached);
  expect(attached.reused).toBe(true);
  expect(attached.session.status().status).toBe('closed');
});

test('CP1 item 1: strict local semantic close lazily adopts writable existing store', async () => {
  const f = await createFixture(), options = baseOptions(f);
  const owner = await startJobHost(options); hosts.push(owner);
  const attached = await startJobHost({...options, reuseOnly: {expected: owner.attachment!}}); hosts.push(attached);
  const closed = await semantic(attached, 'close', {expectedGeneration: 0, idempotencyKey: 'lazy-close', reason: 'done'});
  expect(closed).toMatchObject({ok: true, value: {status: 'closed'}});
  expect(owner.session.status().status).toBe('closed');
});

test('CP1 item 3: stop wins after a paused body parse', async () => {
  const f = await createFixture(), options = baseOptions(f);
  const owner = await startJobHost(options); hosts.push(owner);
  const expected = owner.attachment!;
  const context = createJobRequestContext(owner.session, options, owner.origin, jobHostIdentity(options),
    undefined, expected.listenerIncarnation);
  (context as typeof context & {publish?: () => void}).publish?.();
  let release!: () => void, entered!: () => void;
  const paused = new Promise<void>(r => entered = r), barrier = new Promise<void>(r => release = r);
  const body = new ReadableStream<Uint8Array>({async pull(c) {
    entered(); await barrier; c.enqueue(Buffer.from(JSON.stringify({expected, observed: observed(expected)}))); c.close();
  }});
  const req = probeRequest(owner, {});
  const pending = context.fetch(new Request(req, {body}));
  await paused; context.stop(); release();
  const response = await pending;
  expect(response.status).toBe(503);
  expect(await response.json()).toMatchObject({ok: false, error: {
    code: 'JOB_HOST_ATTACH_REFUSED', reason: 'stopped', phase: 'acceptance'}});
});

test('CP1 owner detects actual root state store and descriptor replacement at acceptance', async () => {
  for (const target of ['root', 'stateDir', 'store', 'record'] as const) {
    const f = await createFixture(), options = baseOptions(f), owner = await startJobHost(options); hosts.push(owner);
    const expected = owner.attachment!;
    const context = createJobRequestContext(owner.session, options, owner.origin, jobHostIdentity(options), undefined, expected.listenerIncarnation);
    context.publish();
    const originalFiles = observed(expected), paths = {root: expected.binding.root, stateDir: expected.binding.stateDir,
      store: join(expected.binding.stateDir, 'jobs.sqlite'), record: join(expected.binding.stateDir, 'job-ui', expected.jobId + '.json')};
    const path = paths[target], backup = path + '.original';
    const request = probeRequest(owner, {expected, observed: originalFiles});
    await rename(path, backup);
    try {
      if (target === 'root') await mkdir(path);
      else if (target === 'stateDir') await cp(backup, path, {recursive: true});
      else await writeFile(path, await readFile(backup), {mode: 0o600});
      const before = await stateImage(path);
      const res = await context.fetch(request);
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({error: {code: 'JOB_HOST_ATTACH_REFUSED', reason: 'replaced', phase: 'acceptance'}});
      expect(await stateImage(path)).toEqual(before);
    } finally {context.stop(); await rm(path, {recursive: true, force: true}); await rename(backup, path);}
  }
});

test('CP1 later semantic publish, retired ask refusal, history via next, UI finalization, fetch and close preserve CAS and revocation', async () => {
  const f = await createFixture(); let installs = 0, reads = 0;
  const options = {...baseOptions(f), installWriterBinding: () => {installs++;},
    readPublished: async () => {reads++; return f.getContext();}};
  const owner = await startJobHost(options); hosts.push(owner);
  const before = await stateImage(options.stateDir), credentials = owner.session.hostCredentials(), grant = owner.session.writerGrant();
  const attached = await startJobHost({...options, reuseOnly: {expected: owner.attachment!}}); hosts.push(attached);
  expect(await stateImage(options.stateDir)).toEqual(before); expect(installs).toBe(1); expect(reads).toBe(0);
  expect(attached.session.hostCredentials()).toEqual(credentials); expect(attached.session.writerGrant()).toEqual(grant);
  const input = await f.publishRequest(); if (input.verb !== 'publish') throw new Error('fixture');
  const fields = {expectedGeneration: 0, idempotencyKey: 'attached-publish', result: input.result, freeze: input.freeze};
  const published = await semantic(attached, 'publish', fields);
  expect(published.ok).toBe(true); expect(reads).toBe(1);
  expect((await semantic(attached, 'publish', fields)).value).toEqual(published.value); expect(reads).toBe(1);
  const stale = await semantic(attached, 'publish', {...fields, idempotencyKey: 'stale'});
  expect(stale).toMatchObject({ok: false, error: {code: 'JOB_GENERATION_STALE'}});
  expect(reads).toBe(1);
  const askFields = {expectedGeneration: 1, idempotencyKey: 'attached-ask', publicationId: published.value!.publicationId,
    subject: {kind: 'review-verdict', stage: 'rig-review'} as const};
  const historical = seedHistoricalVerdictAsk(attached.session, askFields.publicationId, askFields.subject, askFields.idempotencyKey);
  expect(await semantic(attached, 'ask', askFields)).toMatchObject({
    ok: false, error: {code: 'JOB_REQUEST_INVALID', message: 'Unknown job verb: ask'},
  });
  const history = await semantic(attached, 'next', {after: null, waitMs: 0});
  expect(history).toMatchObject({ok: true, value: {status: 'events'}});
  expect(history.value!.events).toContainEqual(expect.objectContaining({type: 'pending', ask: historical}));
  const uiHeaders = {'Content-Type': 'application/json', Origin: attached.origin, 'X-Review-Capability': credentials.ui};
  const display = await attached.ports.ackDisplayed(attached.session.jobId, new Request(attached.origin + `/jobs/${attached.session.jobId}/ui/displayed`, {
    method: 'POST', headers: uiHeaders, body: JSON.stringify({publicationId: published.value!.publicationId, pageId: 'attached-page', sourceHash: published.value!.source.sourceHash})}));
  expect(display.ok).toBe(true); if (!display.ok) throw new Error('display');
  const act = await attached.ports.commitUIAct(attached.session.jobId, new Request(attached.origin + `/jobs/${attached.session.jobId}/ui/acts`, {
    // #1235: the finalized sample is the comment-only act@10; the ask above stays pending.
    method: 'POST', headers: uiHeaders, body: JSON.stringify({...display.value,
      expectedGeneration: attached.session.status().generation, submissionId: 'attached-act', kind: 'comments', value: {comments: [{text: ' exact '}]}})}));
  expect(act.ok).toBe(true); if (!act.ok) throw new Error('act');
  const fetchAct = async (capability: string) => {
    const res = await attached.ports.handleJobApi(new Request(attached.origin + `/jobs/${attached.session.jobId}/api`, {
      method: 'POST', headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + capability},
      body: JSON.stringify({schema: JOB_API_SCHEMA, jobId: attached.session.jobId, requestId: 'writer-read', verb: 'fetch-act', actId: act.value.actId})}));
    return await res.json();
  };
  expect(await fetchAct(grant.fetchCapability)).toMatchObject({ok: true, value: act.value});
  expect(await fetchAct(credentials.agent)).toMatchObject({ok: false, error: {code: 'JOB_CAPABILITY_REQUIRED'}});
  expect(await semantic(attached, 'close', {expectedGeneration: attached.session.status().generation, idempotencyKey: 'attached-close', reason: 'done'})).toMatchObject({ok: true});
  expect(await fetchAct(grant.fetchCapability)).toMatchObject({ok: false, error: {code: 'JOB_CLOSED'}});
});

test('CP1 synchronous deferred owner snapshot orders against independent process close commits', async () => {
  const f = await createFixture(), options = baseOptions(f), owner = await startJobHost(options); hosts.push(owner);
  const expected = owner.attachment!, original = owner.session.attestation.bind(owner.session);
  let lockProofs = 0;
  owner.session.attestation = () => {
    const live = original();
    const argv = [process.execPath, '-e', `import {Database} from 'bun:sqlite';
      const db=new Database(${JSON.stringify(join(expected.binding.stateDir, 'jobs.sqlite'))});
      db.exec('PRAGMA busy_timeout=0; BEGIN IMMEDIATE');
      db.query('UPDATE jobs SET active=0 WHERE job_id=?').run(${JSON.stringify(expected.jobId)});
      let blocked=false;try{db.exec('COMMIT')}catch(e){blocked=e.code==='SQLITE_BUSY';db.exec('ROLLBACK')}
      db.close();if(!blocked)process.exit(7);console.log('close-commit-blocked-by-accepted-read');`];
    const child = Bun.spawnSync(argv);
    console.error(JSON.stringify({proof: 'accepted-read-vs-close', argv, exit: child.exitCode, stdout: child.stdout.toString(), stderr: child.stderr.toString()}));
    expect(child.exitCode).toBe(0); expect(child.stdout.toString().trim()).toBe('close-commit-blocked-by-accepted-read'); lockProofs++;
    return live;
  };
  const attached = await startJobHost({...options, reuseOnly: {expected}}); hosts.push(attached);
  owner.session.attestation = original;
  expect(lockProofs).toBe(1); expect(attached.session.status().status).toBe('active');
  const code = `import {JobSession} from ${JSON.stringify(new URL('../src/job-session.ts', import.meta.url).pathname)};
    const s=JobSession.openReadOnly(${JSON.stringify({...options, readPublished: undefined, installWriterBinding: undefined, partsEnumerator: undefined})},${JSON.stringify(expected.jobId)});
    try{await s.execute({schema:${JSON.stringify(JOB_API_SCHEMA)},jobId:s.jobId,requestId:'external-close',verb:'close',expectedGeneration:0,idempotencyKey:'external-close',reason:'prior'},new AbortController().signal);console.log('close-committed')}finally{s.dispose()}`;
  const argv = [process.execPath, '-e', code], child = Bun.spawnSync(argv);
  console.error(JSON.stringify({proof: 'independent-close', argv, exit: child.exitCode, stdout: child.stdout.toString(), stderr: child.stderr.toString()}));
  expect(child.exitCode).toBe(0); expect(child.stdout.toString().trim()).toBe('close-committed');
  await expect(startJobHost({...options, reuseOnly: {expected}})).rejects.toMatchObject({code: 'JOB_HOST_ATTACH_REFUSED', reason: 'closed', phase: 'state'});
});

test('CP1 cross-process managed starter shares exact tuple with concurrent attachers and rotates on replacement', async () => {
  const f = await createFixture();
  const options: JobHostOptions = {root: f.root, stateDir: join(f.scratch, 'foreign-state'), fingerprint: 'foreign', reviewer: {id: 'owner', role: 'owner'}};
  const module = new URL('../src/job-host.ts', import.meta.url).pathname;
  const children: ReturnType<typeof Bun.spawn>[] = [];
  async function starter() {
    const argv = [process.execPath, '-e', `import {startJobHost} from ${JSON.stringify(module)};
      const host=await startJobHost(${JSON.stringify(options)});
      console.log(JSON.stringify({attachment:host.attachment,pid:process.pid}));
      for await(const _ of Bun.stdin.stream()){host.stop();break;}`];
    const child = Bun.spawn(argv, {stdin: 'pipe', stdout: 'pipe', stderr: 'pipe'});
    children.push(child);
    const reader = (child.stdout as ReadableStream<Uint8Array>).getReader();
    let text = '';
    while (!text.includes('\n')) {const next = await reader.read(); if (next.done) throw new Error('starter closed'); text += new TextDecoder().decode(next.value);}
    reader.releaseLock();
    console.error(JSON.stringify({proof: 'foreign-starter-ready', argv, stdout: text}));
    return {child, ready: JSON.parse(text) as {attachment: JobHostReuseExpectation; pid: number}};
  }
  async function stop(child: ReturnType<typeof Bun.spawn>) {
    (child.stdin as import('bun').FileSink).write('stop\n'); (child.stdin as import('bun').FileSink).end();
    expect(await child.exited).toBe(0);
  }
  try {
    const first = await starter(), expected = first.ready.attachment;
    expect(first.ready.pid).not.toBe(process.pid);
    const before = await stateImage(options.stateDir);
    const [a, b] = await Promise.all([startJobHost({...options, reuseOnly: {expected}}), startJobHost({...options, reuseOnly: {expected}})]); hosts.push(a, b);
    expect(a.attachment).toEqual(expected); expect(b.attachment).toEqual(expected);
    a.stop(); expect(b.session.status().status).toBe('active'); b.stop();
    expect(await stateImage(options.stateDir)).toEqual(before);
    await stop(first.child);
    const second = await starter();
    expect(second.ready.attachment.jobId).toBe(expected.jobId);
    expect(second.ready.attachment.listenerIncarnation).not.toBe(expected.listenerIncarnation);
    await expect(startJobHost({...options, reuseOnly: {expected}})).rejects.toMatchObject({
      code: 'JOB_HOST_REUSE_MISMATCH', field: 'listenerIncarnation', expected: expected.listenerIncarnation,
      actual: second.ready.attachment.listenerIncarnation});
    const fresh = await startJobHost({...options, reuseOnly: {expected: second.ready.attachment}}); hosts.push(fresh); fresh.stop();
    await stop(second.child);
  } finally {
    for (const child of children) {
      if (child.exitCode === null) child.kill(); await child.exited;
      const stderr = await new Response(child.stderr as ReadableStream<Uint8Array>).text();
      console.error(JSON.stringify({proof: 'foreign-starter-exit', pid: child.pid, exit: child.exitCode, stderr}));
    }
  }
});

test('CP1 standalone disposed stop and an independent close each win during body parsing', async () => {
  for (const event of ['stop', 'close']) {
    const f = await createFixture(), options = baseOptions(f), owner = await startJobHost(options); hosts.push(owner);
    const expected = owner.attachment!, context = createJobRequestContext(owner.session, options, owner.origin,
      jobHostIdentity(options), undefined, expected.listenerIncarnation); context.publish();
    const payload = Buffer.from(JSON.stringify({expected, observed: observed(expected)}));
    let resume!: () => void, entered!: () => void;
    const barrier = new Promise<void>(r => resume = r), parsing = new Promise<void>(r => entered = r);
    const stream = new ReadableStream<Uint8Array>({async pull(c) {entered(); await barrier; c.enqueue(payload); c.close();}});
    const request = probeRequest(owner, {}), pending = context.fetch(new Request(request, {body: stream}));
    await parsing;
    if (event === 'stop') {context.stop(); owner.stop();}
    else {
      const independent = JobSession.openReadOnly(options, expected.jobId);
      try {await independent.execute({schema: JOB_API_SCHEMA, jobId: expected.jobId, requestId: 'before-accept', verb: 'close',
        expectedGeneration: 0, idempotencyKey: 'before-accept', reason: 'prior'}, new AbortController().signal);} finally {independent.dispose();}
    }
    resume(); const response = await pending;
    expect(response.status).toBe(event === 'stop' ? 503 : 409);
    expect(await response.json()).toMatchObject({error: {code: 'JOB_HOST_ATTACH_REFUSED', reason: event === 'stop' ? 'stopped' : 'closed', phase: 'acceptance'}});
    context.stop();
  }
});
