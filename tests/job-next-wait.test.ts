import {expect, spyOn, test} from 'bun:test';
import {JOB_API_SCHEMA, jobResponseBodyLimit} from '../src/job-contract.ts';
import {jobCommand, parseJobCLI} from '../src/job-cli.ts';
import {waitFixture, locator, waitArgs, envelope, empty, options} from './job-next-wait-fixture.ts';

const {prepared} = waitFixture();

test('--until act accepts the signed CLI ceiling while the HTTP request stays at 30 seconds', () => {
  for (const value of ['1', '30001', '600000']) {
    const parsed = parseJobCLI(['next', locator, '--until', 'act', '--wait-ms', value]);
    expect(parsed.request.verb).toBe('next');
    expect(parsed.request).not.toHaveProperty('until');
    if (parsed.request.verb === 'next') expect(parsed.request.waitMs).toBe(Math.min(Number(value), 30000));
  }
});

test('invalid opt-in flags, duplicates and conflicting verbs fail before HTTP', async () => {
  const variants = [
    ['--until', 'act'], ['--until', 'act', '--wait-ms'],
    ...['0', '-1', '0.5', '1.5', '600001', 'Infinity', 'NaN', '', ' '].map(value => ['--until', 'act', '--wait-ms', value]),
    ['--until', 'unknown', '--wait-ms', '10'],
    ['--until', 'act', '--until', 'act', '--wait-ms', '10'],
    ['--until', 'act', '--wait-ms', '10', '--wait-ms', '20'],
    ['--until', 'act', '--wait-ms', '10', '--generation', '1'],
  ];
  let requests = 0;
  const opts = options(async () => {requests++; return Response.json(empty());});
  for (const variant of variants) await expect(jobCommand(['next', locator, ...variant], opts)).rejects.toThrow('JOB_REQUEST_INVALID');
  for (const verb of ['publish', 'close']) {
    await expect(jobCommand([verb, locator, '--until', 'act', '--wait-ms', '10'], opts)).rejects.toThrow('JOB_REQUEST_INVALID');
  }
  for (const verb of ['ask', 'ask-batch']) {
    await expect(jobCommand([verb, locator, '--until', 'act', '--wait-ms', '10'], opts)).rejects.toMatchObject({
      code: 'JOB_REQUEST_INVALID', message: 'Unknown session subcommand: ' + verb,
    });
  }
  expect(requests).toBe(0);
});

test('non-act batches advance only the accepted cursor and the whole terminal batch is verbatim', async () => {
  const {f, publication, input} = await prepared();
  const first = await (await f.call({...f.base(), verb: 'next', after: null, waitMs: 0})).json();
  const saved = await f.ports.commitUIAct(f.session.jobId, f.uiRequest(input));
  expect(saved.ok).toBe(true);
  const page = await f.display(publication);
  expect((await f.ports.commitUIAct(f.session.jobId, f.uiRequest({...page,
    expectedGeneration: f.session.status().generation, submissionId: 'synthetic-second', kind: 'comments',
    value: {comments: [{text: '\n second act '}]}}))).ok).toBe(true);
  const terminal = await (await f.call({...f.base(), verb: 'next', after: first.value.cursor, waitMs: 0})).json();
  const requests: Record<string, unknown>[] = [], out: string[] = [];
  await jobCommand(['next', f.origin + '/jobs/' + f.session.jobId, '--until', 'act', '--wait-ms', '600000'], options(async (_url, init) => {
    requests.push(JSON.parse(String(init?.body)));
    return Response.json(requests.length === 1 ? first : terminal);
  }, out));
  expect(requests).toHaveLength(2);
  expect(requests.map(request => request.after)).toEqual([null, first.value.cursor]);
  expect(requests.every(request => request.waitMs === 30000 && !('until' in request))).toBe(true);
  expect(JSON.parse(out[0])).toEqual(terminal);
  expect(terminal.value.events.filter((event: {type: string}) => event.type === 'act')).toHaveLength(2);
});

test('one deadline covers a stalled first fetch and caller cancellation is distinct', async () => {
  for (const cancel of [false, true]) {
    const controller = new AbortController(), out: string[] = [];
    let networkSignal: AbortSignal | null | undefined;
    const stderr = spyOn(console, 'error').mockImplementation(() => {});
    const timer = cancel ? setTimeout(() => controller.abort(new Error('synthetic user cancel')), 10) : undefined;
    const started = performance.now();
    try {
      const command = jobCommand(waitArgs, {...options(async (_url, init) => {
        networkSignal = init?.signal;
        return new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), {once: true}));
      }, out), signal: controller.signal});
      if (cancel) await expect(command).rejects.toThrow('synthetic user cancel');
      else {
        await command;
        expect(process.exitCode).toBe(3);
        expect(stderr.mock.calls).toEqual([['JOB_NEXT_TIMEOUT']]);
      }
      expect(networkSignal?.aborted).toBe(true);
      expect(out).toEqual([]);
      expect(performance.now() - started).toBeLessThan(1000);
    } finally {clearTimeout(timer); stderr.mockRestore(); process.exitCode = 0;}
  }
});

test('deadline cancels a stalled body and outputs only the last fully accepted batch', async () => {
  const {f} = await prepared();
  const first = await (await f.call({...f.base(), verb: 'next', after: null, waitMs: 0})).json();
  const out: string[] = [], requests: Record<string, unknown>[] = [];
  let cancelled = false;
  const stderr = spyOn(console, 'error').mockImplementation(() => {});
  try {
    await jobCommand(['next', f.origin + '/jobs/' + f.session.jobId, '--until', 'act', '--wait-ms', '100'], options(async (_url, init) => {
      requests.push(JSON.parse(String(init?.body)));
      if (requests.length === 1) return Response.json(first);
      return new Response(new ReadableStream<Uint8Array>({
        start(controller) {controller.enqueue(new TextEncoder().encode('{"schema":'));},
        cancel() {cancelled = true;},
      }));
    }, out));
    expect(process.exitCode).toBe(3);
    expect(cancelled).toBe(true);
    expect(requests).toHaveLength(2);
    expect(requests[1].after).toBe(first.value.cursor);
    expect(out).toEqual([JSON.stringify(first)]);
    expect(JSON.parse(out[0]).value.status).toBe('events');
  } finally {stderr.mockRestore();}
});

test('deadline includes validation time and dispatches no next request after expiry', async () => {
  const out: string[] = [];
  let calls = 0;
  const stderr = spyOn(console, 'error').mockImplementation(() => {});
  const parse = JSON.parse;
  const parsing = spyOn(JSON, 'parse').mockImplementation((text: string, reviver?: (this: unknown, key: string, value: unknown) => unknown) => {
    const result = parse(text, reviver);
    if (result?.schema === JOB_API_SCHEMA) {
      const until = performance.now() + 30;
      while (performance.now() < until) { /* Deliberately occupy the validation budget. */ }
    }
    return result;
  });
  try {
    await jobCommand(['next', locator, '--until', 'act', '--wait-ms', '10'], options(async () => {calls++; return Response.json(empty());}, out));
    expect(process.exitCode).toBe(3);
    expect(calls).toBe(1);
    expect(out).toEqual([]);
  } finally {parsing.mockRestore(); stderr.mockRestore();}
});

test('opt-in retains the bounded full-act streaming, UTF-8 and schema refusals', async () => {
  let cancelled = false;
  const overflow = new Response(new ReadableStream<Uint8Array>({
    pull(controller) {controller.enqueue(new Uint8Array(jobResponseBodyLimit + 1));},
    cancel() {cancelled = true; return Promise.reject(new Error('synthetic cancellation rejection'));},
  }, {highWaterMark: 0}));
  await expect(jobCommand(waitArgs, options(async () => overflow))).rejects.toThrow('JOB_BODY_LIMIT');
  expect(cancelled).toBe(true);
  for (const response of [new Response('{invalid'), new Response(new Uint8Array([0xff])), new Response(null)]) {
    await expect(jobCommand(waitArgs, options(async () => response))).rejects.toThrow('JOB_REQUEST_INVALID');
  }
  await expect(jobCommand(waitArgs, options(async () => Response.json({schema: 'wrong'}))))
    .rejects.toMatchObject({code: 'JOB_REQUEST_INVALID', message: 'JOB_API_SCHEMA_MISMATCH'});
  for (const value of [envelope({events: [null], cursor: 'invalid', status: 'events'}), envelope({events: [], cursor: 5, status: 'timeout'})]) {
    await expect(jobCommand(waitArgs, options(async () => Response.json(value)))).rejects.toThrow('JOB_REQUEST_INVALID');
  }
});
