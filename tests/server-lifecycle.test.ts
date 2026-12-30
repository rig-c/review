import { expect, spyOn, test } from 'bun:test';
import { cp } from 'node:fs/promises';
import { join } from 'node:path';
import { createLiveLifecycle, DEFAULT_CLOSE_GRACE_MS, DEFAULT_UNOPENED_TIMEOUT_MS, LIVE_PATH } from '../src/live-lifecycle.ts';
import { loadReview } from '../src/manifest.ts';
import { startServer } from '../src/server.ts';
import { lifecycleFixture } from './helpers/server-lifecycle.ts';

const { activeServers, makeTempRoot } = lifecycleFixture();

test('defaults state the measured 3s close grace and 30m unopened timeout', () => {
  expect(LIVE_PATH).toBe('/api/live');
  expect(DEFAULT_CLOSE_GRACE_MS).toBe(3_000);
  expect(DEFAULT_UNOPENED_TIMEOUT_MS).toBe(30 * 60 * 1_000);
});

test('a server that never receives any page connection exits after unopenedTimeoutMs and prints why', async () => {
  const root = await makeTempRoot();
  const pkg = join(root, 'pkg');
  await cp(join(import.meta.dir, 'fixtures/strip-probe'), pkg, { recursive: true });
  const lines: string[] = [];
  const server = await startServer(await loadReview(pkg), {
    port: 0,
    stateDir: join(root, 'state'),
    graceMs: 100,
    unopenedTimeoutMs: 120,
    log: line => lines.push(line),
  });
  activeServers.push(server);
  const exitInfo = await server.live.exited;
  expect(exitInfo?.reason).toBe('unopened-timeout');
  expect(lines).toEqual(['review: exiting — no review window connected within 120ms.']);
});

// Capture the real lifecycle check without changing global time or waiting on host scheduling.
// Restore the timer spy synchronously; the lifecycle owns and clears its real interval handles.
function clockedLifecycle(now: () => number, events: { event: string; at: number }[]) {
  const schedule = globalThis.setInterval;
  let tick!: () => void;
  const interval = spyOn(globalThis, 'setInterval').mockImplementation(((callback: () => void, ms: number) => {
    if (ms === 50) tick = callback;
    return schedule(callback, ms);
  }) as typeof setInterval);
  try {
    const life = createLiveLifecycle({
      now,
      flush: () => { events.push({ event: 'flush', at: now() }); },
      onClose: () => { events.push({ event: 'close', at: now() }); },
      stopServer: () => { events.push({ event: 'stop', at: now() }); },
      log: () => { events.push({ event: 'log', at: now() }); },
    });
    expect(tick).toBeFunction();
    return { life, tick };
  } finally {
    interval.mockRestore();
  }
}

test('last-window grace starts at socket teardown, does not exit at 2999ms, and exits at 3000ms', async () => {
  let now = 1_000;
  const events: { event: string; at: number }[] = [];
  const { life, tick } = clockedLifecycle(() => now, events);
  try {
    const socket = life.attachSocket();
    // Time before teardown is not part of the grace, even if a kill caller was delayed.
    now = 10_000;
    tick();
    expect(life.connections).toBe(1);
    expect(events).toEqual([]);
    socket.close();
    expect(life.connections).toBe(0);
    for (now of [11_000, 12_000, 12_999]) {
      tick();
      expect(events).toEqual([]);
    }
    now = 13_000;
    tick();
    expect((await life.exited)?.reason).toBe('last-window-closed');
    expect(events).toEqual(['flush', 'close', 'stop', 'log'].map(event => ({ event, at: 13_000 })));
  } finally {
    life.stop();
  }
});

test.each([2_050, 2_051])('default grace checks the 2050ms sleep-jump boundary: %ims between ticks', async jumpMs => {
  let now = 1_000;
  const events: { event: string; at: number }[] = [];
  const { life, tick } = clockedLifecycle(() => now, events);
  try {
    life.attachSocket().close();
    now += jumpMs;
    tick();
    expect(events).toEqual([]);
    // Only a gap strictly greater than 50ms + 2000ms restarts the countdown.
    const exitAt = (jumpMs === 2_051 ? now : 1_000) + DEFAULT_CLOSE_GRACE_MS;
    for (const at of [exitAt - 2_000, exitAt - 1_000, exitAt - 1]) {
      if (at < 1_000 + jumpMs) continue;
      now = at;
      tick();
      expect(events).toEqual([]);
    }
    now = exitAt;
    tick();
    expect((await life.exited)?.reason).toBe('last-window-closed');
    expect(events).toEqual(['flush', 'close', 'stop', 'log'].map(event => ({ event, at: exitAt })));
  } finally {
    life.stop();
  }
});

test('wall-clock sleep jump resets pending countdown instead of exiting prematurely on wake', async () => {
  let fakeNow = 1_000;
  const lines: string[] = [];
  const life = createLiveLifecycle({
    label: 'review',
    graceMs: 200,
    unopenedTimeoutMs: 500,
    now: () => fakeNow,
    log: line => lines.push(line),
  });
  try {
    const handle = life.attachSocket();
    expect(life.connections).toBe(1);
    handle.close();
    expect(life.connections).toBe(0);

    // Simulate a 10-second machine sleep jump on the next tick: zeroSince must reset to wake time (11_000)
    fakeNow = 11_000;
    await Bun.sleep(60);
    expect(lines).toEqual([]);

    // Advancing 150ms (< 200ms graceMs) after wake still does not exit
    fakeNow = 11_150;
    await Bun.sleep(60);
    expect(lines).toEqual([]);

    // Advancing past 200ms after wake exits cleanly
    fakeNow = 11_250;
    const info = await life.exited;
    expect(info?.reason).toBe('last-window-closed');
    expect(lines).toHaveLength(1);
  } finally {
    life.stop();
  }
});
