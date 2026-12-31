import {expect, test} from 'bun:test';
import {join} from 'node:path';
import {writeFile} from 'node:fs/promises';
import {createJobHostPorts} from '../src/job-api.ts';
import {jobFixture} from './helpers/job-api-fixture.ts';
import {waitFixture, recordControl, waitForMonotonicTarget} from './job-next-wait-fixture.ts';

const {fixture, prepared} = waitFixture();

async function live(f: Awaited<ReturnType<typeof jobFixture>>) {
  const {createJobFront} = await import('../src/job-front.ts');
  const requests: {waitMs: number; after: string | null; startedMs: number; returnedMs?: number; status?: string; cursor?: string | null; types?: string[]}[] = [];
  const responses: {request: unknown; status: number; body: string}[] = [];
  const started = performance.now();
  let front: ReturnType<typeof createJobFront>;
  let firstRequest!: () => void;
  const ready = new Promise<void>(resolve => {firstRequest = resolve;});
  const server = Bun.serve({hostname: '127.0.0.1', port: 0, idleTimeout: 0, async fetch(request) {
    const input = request.url.endsWith('/api') ? await request.clone().json() : null;
    const entry = input?.verb === 'next' ? {waitMs: input.waitMs as number, after: input.after as string | null,
      startedMs: performance.now() - started} : undefined;
    if (entry) {requests.push(entry); firstRequest();}
    const response = await front.fetch(request) ?? new Response(null, {status: 404});
    if (entry) {
      const text = await response.clone().text();
      responses.push({request: input, status: response.status, body: text});
      const body = JSON.parse(text);
      Object.assign(entry, {returnedMs: performance.now() - started, status: body.value?.status,
        cursor: body.value?.cursor, types: body.value?.events?.map((event: {type: string}) => event.type)});
    }
    return response;
  }});
  const origin = `http://127.0.0.1:${server.port}`;
  const ports = createJobHostPorts(f.session, origin);
  front = createJobFront({origin, ports, resource: async () => ''});
  return {server, origin, requests, responses, ready, url: origin + '/jobs/' + f.session.jobId,
    async ui(path: 'displayed' | 'acts', value: unknown) {
      return fetch(origin + '/jobs/' + f.session.jobId + '/ui/' + path, {
        method: 'POST', headers: {'Content-Type': 'application/json', Origin: origin, 'X-Review-Capability': f.credentials.ui},
        body: JSON.stringify(value),
      });
    },
    stop() {front.stop(); server.stop(true);},
  };
}
function cli(url: string, token: string, args: string[]) {
  const argv = [process.execPath, join(import.meta.dir, '../src/entry.ts'), 'session', 'next', url, ...args];
  const child = Bun.spawn(argv, {stdin: 'ignore', stdout: 'pipe', stderr: 'pipe',
    env: {...process.env, RIG_REVIEW_JOB_AGENT_CAPABILITY: token}});
  const timer = setTimeout(() => child.kill(), 45000);
  const result = Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
    .then(([stdout, stderr, exit]) => {
      console.error(JSON.stringify({probe: '568 normal CLI', argv, stdout, stderr, exit}));
      return {stdout, stderr, exit};
    }).finally(() => clearTimeout(timer));
  return {child, result};
}

test('normal CLI invocation waits across the genuine 30-second server boundary for a synthetic UI act after 31 seconds', async () => {
  const {f, publication} = await prepared();
  const host = await live(f);
  const displayed = await (await host.ui('displayed', {publicationId: publication.publicationId, pageId: 'synthetic-live-page',
    sourceHash: publication.source.sourceHash})).json();
  expect(displayed.ok).toBe(true);
  const before = await (await f.call({...f.base(), verb: 'next', after: null, waitMs: 0})).json();
  const wallStarted = Date.now(), monotonicStarted = performance.now();
  const process = cli(host.url, f.credentials.agent, ['--until', 'act', '--wait-ms', '40000', '--after', before.value.cursor]);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await host.ready;
    await waitForMonotonicTarget(monotonicStarted, 31000, handle => {timer = handle;});
    const committedMs = performance.now() - monotonicStarted;
    const value = {comments: [{text: ' \nsynthetic UI fixture 원문🙂\t '}]};
    const committed = await (await host.ui('acts', {...displayed.value,
      expectedGeneration: f.session.status().generation, submissionId: 'synthetic-live-31s', kind: 'comments', value})).json();
    expect(committed.ok).toBe(true);
    const result = await process.result;
    const monotonicElapsedMs = performance.now() - monotonicStarted;
    expect(result.exit).toBe(0);
    expect(result.stderr).toBe('');
    const terminal = JSON.parse(result.stdout);
    const event = terminal.value.events.find((event: {type: string}) => event.type === 'act');
    expect(event.act).toEqual(committed.value);
    expect(event.act.schema).toBe('rig-review/act@10');
    expect(event.act.value.comments).toEqual(value.comments);
    expect(committedMs).toBeGreaterThanOrEqual(31000);
    expect(monotonicElapsedMs).toBeGreaterThanOrEqual(31000);
    expect(host.requests).toHaveLength(2);
    expect(host.requests[0].waitMs).toBe(30000);
    expect(host.requests[0].status).toBe('timeout');
    const firstCursor = host.requests[0].cursor;
    if (typeof firstCursor !== 'string') throw new Error('First server response must include its actual cursor');
    expect(firstCursor).toBe(before.value.cursor);
    expect(host.requests[1].after).toBe(firstCursor);
    expect(host.requests[1].waitMs).toBeGreaterThan(0);
    expect(host.requests[1].waitMs).toBeLessThanOrEqual(30000);
    console.error(JSON.stringify({probe: '568 31s receipt', syntheticOnly: true, wallStarted,
      wallEnded: Date.now(), wallElapsedMs: Date.now() - wallStarted, monotonicElapsedMs, committedMs,
      actId: event.act.actId, requests: host.requests}));
  } finally {
    clearTimeout(timer);
    if (process.child.exitCode === null) process.child.kill();
    await process.result;
    host.stop();
  }
}, 45000);

test('normal CLI preserves ordinary zero/immediate/timeout output and timeout exit 3 with or without an accepted response', async () => {
  const f = await fixture(), host = await live(f);
  try {
    for (const args of [[], ['--wait-ms', '0'], ['--wait-ms', '10']]) {
      const result = await cli(host.url, f.credentials.agent, args).result;
      expect(result.exit).toBe(0);
      expect(result.stderr).toBe('');
      expect(JSON.parse(result.stdout).value).toMatchObject({events: [], cursor: null, status: 'timeout'});
    }
    const timedOut = await cli(host.url, f.credentials.agent, ['--until', 'act', '--wait-ms', '100']).result;
    expect(timedOut.exit).toBe(3);
    expect(timedOut.stderr).toBe('JOB_NEXT_TIMEOUT\n');
    if (timedOut.stdout) expect(JSON.parse(timedOut.stdout).value).toMatchObject({events: [], cursor: null, status: 'timeout'});
    const noBodyServer = Bun.serve({hostname: '127.0.0.1', port: 0, idleTimeout: 0,
      fetch: () => new Response(new ReadableStream<Uint8Array>({start(controller) {controller.enqueue(new TextEncoder().encode('{'));}}))});
    try {
      const none = await cli(`http://127.0.0.1:${noBodyServer.port}/jobs/${f.session.jobId}`, f.credentials.agent,
        ['--until', 'act', '--wait-ms', '50']).result;
      expect(none).toEqual({stdout: '', stderr: 'JOB_NEXT_TIMEOUT\n', exit: 3});
    } finally {noBodyServer.stop(true);}
  } finally {host.stop();}
});

test('normal CLI retains authentication and cursor failures plus closure before an act', async () => {
  const f = await fixture(), host = await live(f);
  try {
    for (const [token, args, code] of [
      ['synthetic-wrong-token', [], 'JOB_CAPABILITY_REQUIRED'],
      [f.credentials.agent, ['--after', 'not-a-cursor'], 'JOB_CURSOR_INVALID'],
    ] as const) {
      const result = await cli(host.url, token, ['--until', 'act', '--wait-ms', '1000', ...args]).result;
      expect(result.exit).toBe(1);
      expect(JSON.parse(result.stdout).error.code).toBe(code);
      expect(result.stderr).toBe('');
    }
    await f.call({...f.base(), verb: 'close', expectedGeneration: f.session.status().generation,
      idempotencyKey: 'synthetic-close', reason: 'fixture complete'});
    const closed = await cli(host.url, f.credentials.agent, ['--until', 'act', '--wait-ms', '1000']).result;
    expect(closed.exit).toBe(1);
    expect(closed.stderr).toBe('JOB_CLOSED\n');
    expect(JSON.parse(closed.stdout).value.events[0].type).toBe('closed');
    const cursor = JSON.parse(closed.stdout).value.cursor;
    const exhausted = await cli(host.url, f.credentials.agent, ['--until', 'act', '--wait-ms', '1000', '--after', cursor]).result;
    expect(exhausted.exit).toBe(1);
    expect(exhausted.stderr).toBe('JOB_CLOSED\n');
    expect(JSON.parse(exhausted.stdout).value).toMatchObject({events: [], cursor, status: 'closed'});
  } finally {host.stop();}
});

test('a failed real storage commit and standalone file save cannot wake an act wait', async () => {
  const {Database} = await import('bun:sqlite');
  const {f, input} = await prepared();
  const before = await (await f.call({...f.base(), verb: 'next', after: null, waitMs: 0})).json();
  const db = new Database(join(f.state, 'jobs.sqlite'));
  const host = await live(f);
  let command: ReturnType<typeof cli> | undefined;
  try {
    db.exec("CREATE TRIGGER fail_wait_commit BEFORE UPDATE ON jobs BEGIN SELECT RAISE(ABORT,'568 planted commit failure'); END");
    command = cli(host.url, f.credentials.agent, ['--until', 'act', '--wait-ms', '150', '--after', before.value.cursor]);
    let childExited = false;
    void command.result.then(() => {childExited = true;});
    await host.ready;
    await writeFile(join(f.scratch, 'synthetic-standalone-save.json'), '{"syntheticFileSaveOnly":true}\n');
    const failedResponse = await host.ui('acts', input);
    const failedText = await failedResponse.text();
    const childExitedAtCommitFailure = childExited;
    const completedRequestsAtCommitFailure = host.responses.length;
    const result = await command.result;
    await recordControl('failed-commit-terminal', {child: result, failedCommit: {status: failedResponse.status, body: failedText},
      childExitedAtCommitFailure, completedRequestsAtCommitFailure, requests: host.requests, responses: host.responses});
    const failed = JSON.parse(failedText);
    expect(failed.ok).toBe(false);
    if (!failed.ok) expect(failed.error.code).toBe('JOB_STORAGE_FAILED');
    expect(result.exit).toBe(3);
    expect(result.stderr).toBe('JOB_NEXT_TIMEOUT\n');
    expect(childExitedAtCommitFailure).toBe(false);
    expect(completedRequestsAtCommitFailure).toBe(0);
    for (const response of host.responses) expect(JSON.parse(response.body).value?.events ?? []).toEqual([]);
    if (result.stdout) {
      expect(JSON.parse(result.stdout).value.events).toEqual([]);
      expect(JSON.parse(result.stdout).value.cursor).toBe(before.value.cursor);
    }
    db.exec('DROP TRIGGER fail_wait_commit');
    const after = await (await f.call({...f.base(), verb: 'next', after: before.value.cursor, waitMs: 0})).json();
    await recordControl('failed-commit-replay', {before, after});
    expect(after.value.events).toEqual([]);
    expect(after.value.cursor).toBe(before.value.cursor);
    const saved = await (await host.ui('acts', input)).json();
    const duplicate = await (await host.ui('acts', input)).json();
    await recordControl('repaired-commit-dedup', {saved, duplicate});
    expect(saved.ok).toBe(true);
    expect(duplicate).toEqual(saved);
    command = cli(host.url, f.credentials.agent, ['--until', 'act', '--wait-ms', '100', '--after', before.value.cursor]);
    const resumed = await command.result;
    await recordControl('repaired-commit-resume', {child: resumed, requests: host.requests, responses: host.responses});
    expect(resumed.exit).toBe(0);
    const replayed = JSON.parse(resumed.stdout).value.events;
    expect(replayed).toHaveLength(1);
    if (saved.ok) expect(replayed[0].act.actId).toBe(saved.value.actId);
  } finally {
    if (command?.child.exitCode === null) command.child.kill();
    await command?.result;
    host.stop();
    db.close();
  }
});
