import {expect, spyOn, test} from 'bun:test';
import {jobCommand} from '../src/job-cli.ts';
import {waitFixture, locator, waitArgs, options, waitForMonotonicTarget} from './job-next-wait-fixture.ts';

const {prepared} = waitFixture();

test('pre-cancelled caller dispatches no HTTP and cancelling a response body releases it', async () => {
  for (const preCancelled of [true, false]) {
    const controller = new AbortController(), out: string[] = [];
    let requests = 0, cancelled = false;
    if (preCancelled) controller.abort(new Error('synthetic explicit cancellation'));
    const timer = preCancelled ? undefined : setTimeout(() => controller.abort(new Error('synthetic explicit cancellation')), 10);
    try {
      await expect(jobCommand(waitArgs, {...options(async () => {
        requests++;
        return new Response(new ReadableStream<Uint8Array>({cancel() {cancelled = true;}}));
      }, out), signal: controller.signal})).rejects.toThrow('synthetic explicit cancellation');
      expect(requests).toBe(preCancelled ? 0 : 1);
      expect(cancelled).toBe(!preCancelled);
      expect(out).toEqual([]);
      expect(process.exitCode ?? 0).toBe(0);
    } finally {clearTimeout(timer);}
  }
});

test('positive sub-millisecond remaining budget sends server zero and accepts a complete act', async () => {
  const {f, input} = await prepared();
  expect((await f.ports.commitUIAct(f.session.jobId, f.uiRequest(input))).ok).toBe(true);
  const batch = await (await f.call({...f.base(), verb: 'next', after: null, waitMs: 0})).json();
  const waits: number[] = [], out: string[] = [];
  const now = spyOn(performance, 'now').mockReturnValueOnce(0).mockReturnValue(0.75);
  try {
    await jobCommand(['next', f.origin + '/jobs/' + f.session.jobId, '--until', 'act', '--wait-ms', '1'], options(async (_url, init) => {
      waits.push(JSON.parse(String(init?.body)).waitMs);
      return Response.json(batch);
    }, out));
    expect(waits).toEqual([0]);
    expect(out).toEqual([JSON.stringify(batch)]);
  } finally {now.mockRestore();}
});

test('a malformed row after an act rejects the entire batch without output', async () => {
  const {f, input} = await prepared();
  expect((await f.ports.commitUIAct(f.session.jobId, f.uiRequest(input))).ok).toBe(true);
  const batch = await (await f.call({...f.base(), verb: 'next', after: null, waitMs: 0})).json();
  batch.value.events.push(null);
  const out: string[] = [];
  await expect(jobCommand(['next', f.origin + '/jobs/' + f.session.jobId, '--until', 'act', '--wait-ms', '100'],
    options(async () => Response.json(batch), out))).rejects.toThrow('JOB_REQUEST_INVALID');
  expect(out).toEqual([]);
});

test('a late fetch response is cancelled after the deadline and transport errors remain failures', async () => {
  let cancelled = false;
  let resolve!: (response: Response) => void;
  const stderr = spyOn(console, 'error').mockImplementation(() => {});
  try {
    await jobCommand(['next', locator, '--until', 'act', '--wait-ms', '10'], options(async () => new Promise<Response>(done => {resolve = done;})));
    expect(process.exitCode).toBe(3);
    resolve(new Response(new ReadableStream<Uint8Array>({cancel() {cancelled = true;}})));
    await Bun.sleep(0);
    expect(cancelled).toBe(true);
    process.exitCode = 0;
    await expect(jobCommand(waitArgs, options(async () => {throw new Error('synthetic connection failure');}))).rejects.toThrow('synthetic connection failure');
    expect(process.exitCode).toBe(0);
  } finally {stderr.mockRestore();}
});

test('early timer callback wakes re-arm jobCommand until the monotonic deadline and expire only at the deadline', async () => {
  const {f, input} = await prepared();
  expect((await f.ports.commitUIAct(f.session.jobId, f.uiRequest(input))).ok).toBe(true);
  const batch = await (await f.call({...f.base(), verb: 'next', after: null, waitMs: 0})).json();
  let currentNow = 1000;
  let nextId = 1;
  const scheduled: {id: number; delay: number; callback: () => void; cleared: boolean}[] = [];
  const now = spyOn(performance, 'now').mockImplementation(() => currentNow);
  const setTimer = spyOn(globalThis, 'setTimeout').mockImplementation(((callback: (...args: unknown[]) => void, delay?: number, ...args: unknown[]) => {
    const id = nextId++;
    scheduled.push({id, delay: Number(delay ?? 0), callback: () => callback(...args), cleared: false});
    return id as unknown as ReturnType<typeof setTimeout>;
  }) as typeof setTimeout);
  const clearTimer = spyOn(globalThis, 'clearTimeout').mockImplementation(((id?: ReturnType<typeof setTimeout>) => {
    const entry = scheduled.find(item => item.id === Number(id));
    if (entry) entry.cleared = true;
  }) as typeof clearTimeout);
  const stderr = spyOn(console, 'error').mockImplementation(() => {});
  try {
    const out: string[] = [];
    let earlyWakeAborted = false;
    await jobCommand(['next', f.origin + '/jobs/' + f.session.jobId, '--until', 'act', '--wait-ms', '100'], options(async (_url, init) => {
      return new Promise<Response>((resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), {once: true});
        currentNow = 1099.75;
        scheduled[0]?.callback();
        earlyWakeAborted = Boolean(init?.signal?.aborted);
        if (!earlyWakeAborted) {
          currentNow = 1099.875;
          resolve(Response.json(batch));
        }
      });
    }, out));
    expect(earlyWakeAborted).toBe(false);
    expect(process.exitCode ?? 0).toBe(0);
    expect(stderr.mock.calls).toEqual([]);
    expect(out).toEqual([JSON.stringify(batch)]);
    expect(scheduled.map(({id, delay, cleared}) => ({id, delay, cleared}))).toEqual([
      {id: 1, delay: 100, cleared: false},
      {id: 2, delay: 1, cleared: true},
    ]);

    scheduled.length = 0;
    nextId = 1;
    currentNow = 2000;
    const timeoutOut: string[] = [];
    let abortedBeforeDeadline = false;
    await jobCommand(['next', f.origin + '/jobs/' + f.session.jobId, '--until', 'act', '--wait-ms', '100'], options(async (_url, init) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), {once: true});
        currentNow = 2099.75;
        scheduled[0]?.callback();
        abortedBeforeDeadline = Boolean(init?.signal?.aborted);
        currentNow = 2100;
        scheduled[1]?.callback();
      });
    }, timeoutOut));
    expect(abortedBeforeDeadline).toBe(false);
    expect(process.exitCode).toBe(3);
    expect(stderr.mock.calls).toEqual([['JOB_NEXT_TIMEOUT']]);
    expect(timeoutOut).toEqual([]);
    expect(scheduled.map(({id, delay, cleared}) => ({id, delay, cleared}))).toEqual([
      {id: 1, delay: 100, cleared: false},
      {id: 2, delay: 1, cleared: true},
    ]);
  } finally {
    now.mockRestore();
    setTimer.mockRestore();
    clearTimer.mockRestore();
    stderr.mockRestore();
    process.exitCode = 0;
  }
});

test('early timer callback wakes re-arm the 31-second fixture wait helper until the monotonic target', async () => {
  // Only committedMs = 30999.746691 is measured from CI (#575); 57.253309 and 31000.125 are synthetic clock samples.
  const samples = [0, 57.253309, 30999.746691, 30999.746691, 31000.125, 31000.125];
  let sampleIndex = 0;
  let nextId = 1;
  const delays: number[] = [];
  let latestHandle: ReturnType<typeof setTimeout> | undefined;
  const now = spyOn(performance, 'now').mockImplementation(() => samples[Math.min(sampleIndex++, samples.length - 1)]);
  const setTimer = spyOn(globalThis, 'setTimeout').mockImplementation(((callback: (...args: unknown[]) => void, delay?: number, ...args: unknown[]) => {
    const id = nextId++;
    delays.push(Number(delay ?? 0));
    callback(...args);
    return id as unknown as ReturnType<typeof setTimeout>;
  }) as typeof setTimeout);
  try {
    const monotonicStarted = performance.now();
    await waitForMonotonicTarget(monotonicStarted, 31000, handle => {latestHandle = handle;});
    const committedMs = performance.now() - monotonicStarted;
    expect(committedMs).toBeGreaterThanOrEqual(31000);
    expect(committedMs).toBe(31000.125);
    expect(delays).toEqual([30943, 1, 1]);
    expect(Number(latestHandle)).toBe(3);
  } finally {
    now.mockRestore();
    setTimer.mockRestore();
  }
});
