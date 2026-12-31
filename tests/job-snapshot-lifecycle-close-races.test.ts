import {afterEach, expect, test} from 'bun:test';
import {Database} from 'bun:sqlite';
import {join} from 'node:path';
import type {JobCloseRequest} from '../src/job-contract.ts';
import type {JobSession} from '../src/job-session.ts';
import {closeRequest, createLifecycleFixtures, stored} from './helpers/job-snapshot-lifecycle.ts';

const {fixture, cleanup} = createLifecycleFixtures();
afterEach(cleanup);

async function gatedCloser(options: ConstructorParameters<typeof JobSession>[0],
  request: JobCloseRequest, legacy: boolean) {
  const script = `
    import {readSync, writeSync} from 'node:fs';
    import {randomUUID} from 'node:crypto';
    const input = JSON.parse(process.env.REVIEW_STAGE3_INPUT);
    const {JobStore} = await import(input.store);
    const {JobSession} = await import(input.session);
    const {requestDigest} = await import(input.api);
    const session = new JobSession(input.options);
    const gate = () => {
      writeSync(1, 'READY\\n');
      if (readSync(0, Buffer.alloc(1), 0, 1, null) !== 1) throw new Error('CONTROL_GATE_CLOSED');
    };
    const seal = JobStore.prototype.sealClose;
    JobStore.prototype.sealClose = function(...args) {gate(); return seal.apply(this, args);};
    async function run() {
      if (!input.legacy) return session.execute(input.request, new AbortController().signal);
      gate();
      const store = new JobStore(input.options.stateDir);
      let value;
      try {
        const current = store.get(session.jobId);
        store.update(session.jobId, current.revision, fresh => {
          const data = fresh.data;
          data.generation++;
          data.fetchCapability = null;
          data.pages = {};
          const event = {type:'closed', reason:input.request.reason, cursor:randomUUID(),
            jobId:session.jobId, generation:data.generation};
          data.events.push(event);
          value = {status:'closed', cursor:event.cursor};
          const {requestId, ...semantic} = input.request;
          data.replays['agent:' + input.request.idempotencyKey] = {digest:requestDigest(semantic), value};
          return {data, active:false};
        });
        return value;
      } finally {store.close();}
    }
    const result = await run().then(value => ({value}), error => ({code:error.code, message:error.message}));
    writeSync(1, 'RESULT ' + JSON.stringify(result) + '\\n');
    session.dispose();
  `;
  const child = Bun.spawn([process.execPath, '-e', script], {
    stdin: 'pipe', stdout: 'pipe', stderr: 'pipe',
    env: {...process.env, REVIEW_STAGE3_INPUT: JSON.stringify({options, request, legacy,
      store: new URL('../src/job-store.ts', import.meta.url).href,
      session: new URL('../src/job-session.ts', import.meta.url).href,
      api: new URL('../src/job-api.ts', import.meta.url).href})},
  });
  const reader = child.stdout.getReader(), decoder = new TextDecoder();
  let output = '', released = false;
  while (!output.includes('READY\n')) {
    const chunk = await reader.read();
    if (chunk.done) throw new Error('CONTROL_READY_MISSING ' + output);
    output += decoder.decode(chunk.value, {stream: true});
  }
  return {
    release() {child.stdin.write('x'); child.stdin.end();},
    async result() {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        output += decoder.decode(chunk.value, {stream: true});
      }
      reader.releaseLock();
      released = true;
      expect(await child.exited).toBe(0);
      expect(await new Response(child.stderr).text()).toBe('');
      const line = output.split('\n').find(line => line.startsWith('RESULT '));
      if (!line) throw new Error('CONTROL_RESULT_MISSING ' + output);
      return JSON.parse(line.slice(7));
    },
    async stop() {
      if (child.exitCode === null) child.kill();
      await child.exited;
      if (!released) {await reader.cancel(); reader.releaseLock();}
    },
  };
}

for (const scenario of ['same', 'conflict', 'different-key', 'legacy']) {
  test(`stage3 close ${scenario} resolves durable replay before CAS across gated processes`, async () => {
    const f = await fixture(), request = closeRequest(f);
    const options = {root: f.root, stateDir: f.state, fingerprint: 'f'.repeat(64),
      reviewer: {id: 'declared-owner', role: 'owner' as const}};
    const competing = {...request,
      ...(scenario === 'conflict' ? {reason: 'different close payload'} : {}),
      ...(scenario === 'different-key' ? {idempotencyKey: 'different-close-key'} : {})};
    const a = await gatedCloser(options, competing, false);
    let b: Awaited<ReturnType<typeof gatedCloser>> | undefined;
    try {
      b = await gatedCloser(options, request, scenario === 'legacy');
      b.release();
      const winner = await b.result(), sealed = stored(f);
      expect(winner.code).toBeUndefined();
      a.release();
      const loser = await a.result();
      console.log(JSON.stringify({control: 'STAGE3_CLOSE_' + scenario.toUpperCase(), winner, loser}));
      if (scenario === 'conflict') expect(loser.code).toBe('JOB_IDEMPOTENCY_CONFLICT');
      else if (scenario === 'different-key') expect(loser.code).toBe('JOB_GENERATION_STALE');
      else expect(loser).toEqual(winner);
      expect(stored(f)).toEqual(sealed);
      expect(sealed.active).toBe(0);
      expect(sealed.revision).toBe(1);
      expect(f.session.status().generation).toBe(1);
      expect(() => f.session.writerGrant()).toThrow('JOB_CLOSED');
      const database = new Database(join(f.state, 'jobs.sqlite'));
      try {
        expect(database.query<{count: number}, [string]>(
          'SELECT count(*) AS count FROM job_closures WHERE job_id=?').get(f.session.jobId)!.count)
          .toBe(scenario === 'legacy' ? 0 : 1);
      } finally {database.close();}
    } finally {await a.stop(); await b?.stop();}
  });
}
