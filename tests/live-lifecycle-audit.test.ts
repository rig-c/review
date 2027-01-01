import { expect, spyOn, test } from 'bun:test';
import { createLiveLifecycle, DEFAULT_CLOSE_GRACE_MS, DEFAULT_UNOPENED_TIMEOUT_MS, type LiveLifecycle } from '../src/live-lifecycle.ts';

type Socket = Parameters<NonNullable<LiveLifecycle['websocket']['open']>>[0];

function socket(send: (message: string) => number, close: () => void) {
  return { data: { key: 'sample' }, send, close } as unknown as Socket;
}

test('stop releases sockets even without close callbacks and late handles cannot revive the count', async () => {
  const live = createLiveLifecycle();
  const messages: string[] = [];
  const ws = socket(line => messages.push(line), () => { throw new Error('already gone'); });
  const handle = live.attachSocket();
  try {
    live.websocket.open!(ws);
    expect(messages).toEqual(['{"type":"live","key":"sample"}']);
    expect(live.connections).toBe(2);
    live.stop();
    expect(await live.exited).toBeNull();
    expect(live.connections).toBe(0);
    live.attachSocket();
    expect(live.connections).toBe(0);
    live.websocket.close!(ws, 1000, '');
    handle.close();
    expect(live.dropSockets()).toBe(0);
    expect(live.connections).toBe(0);
  } finally { live.stop(); }
});

test.each(['throw', 'drop', 'backpressure'])('opening handshake handles %s without stranding an untracked socket', outcome => {
  const live = createLiveLifecycle();
  let closed = 0;
  const ws = socket(() => {
    if (outcome === 'throw') throw new Error('send failed');
    return outcome === 'drop' ? 0 : -1;
  }, () => { closed++; });
  try {
    live.websocket.open!(ws);
    const tracked = outcome === 'backpressure' ? 1 : 0;
    expect([live.connections, closed]).toEqual([tracked, 1 - tracked]);
    expect(live.dropSockets()).toBe(tracked);
    expect(closed).toBe(1);
  } finally { live.stop(); }
});

test('a failed keepalive closes only the affected socket and stop cancels both intervals', () => {
  const schedule = globalThis.setInterval;
  const timers = new Map<ReturnType<typeof setInterval>, () => void>();
  const interval = spyOn(globalThis, 'setInterval').mockImplementation(((fn: () => void, ms: number) => {
    const timer = schedule(fn, ms);
    timers.set(timer, fn);
    return timer;
  }) as typeof setInterval);
  let live: LiveLifecycle;
  try { live = createLiveLifecycle(); } finally { interval.mockRestore(); }
  const cleared = spyOn(globalThis, 'clearInterval');
  let closed = 0;
  try {
    const bad = socket(line => line === 'keepalive' ? 0 : 1, () => { closed++; });
    live.websocket.open!(bad);
    live.websocket.open!(socket(() => 1, () => { closed++; }));
    for (const tick of timers.values()) tick();
    live.websocket.close!(bad, 1006, '');
    expect([closed, live.connections]).toEqual([1, 1]);
    live.stop();
    expect(closed).toBe(2);
    expect(timers.size).toBe(2);
    for (const timer of timers.keys()) expect(cleared).toHaveBeenCalledWith(timer);
  } finally { cleared.mockRestore(); live.stop(); }
});

test.each([true, false])('a complete request during flush restarts the countdown (had window: %s)', async connected => {
  let now = 0;
  const gate = Promise.withResolvers<void>();
  let closes = 0;
  const live = createLiveLifecycle({
    now: () => now, graceMs: 100, unopenedTimeoutMs: 100,
    flush: () => gate.promise, onClose: () => { closes++; }, log() {},
  });
  try {
    if (connected) live.attachSocket().close();
    live.onRequestStart('/first');
    now = 100;
    live.onRequestEnd('/first');
    now = 110;
    live.onRequestStart('/reload');
    live.onRequestEnd('/reload');
    gate.resolve();
    await Bun.sleep(0);
    expect(closes).toBe(0);
    expect(live.rearmUnopened()).toBe(true);
  } finally { gate.resolve(); live.stop(); }
});

test.each([NaN, Infinity, Number.MAX_VALUE, -1])('invalid timeout %s cannot disable shutdown', async ms => {
  for (const connected of [true, false]) {
    let now = 0;
    const lines: string[] = [];
    const live = createLiveLifecycle({ now: () => now, graceMs: ms, unopenedTimeoutMs: ms, log: line => lines.push(line) });
    try {
      if (connected) live.attachSocket().close();
      live.onRequestStart('/first');
      now = ms < 0 ? 10 : connected ? DEFAULT_CLOSE_GRACE_MS : DEFAULT_UNOPENED_TIMEOUT_MS;
      live.onRequestEnd('/first');
      await Bun.sleep(0);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain(`${now}ms`);
    } finally { live.stop(); }
  }
});

test('a throwing logger cannot leave exited pending after server shutdown', async () => {
  let now = 0;
  const live = createLiveLifecycle({
    now: () => now, unopenedTimeoutMs: 10, log() { throw new Error('log unavailable'); },
  });
  const fallback = spyOn(console, 'error').mockImplementation(() => {});
  try {
    live.onRequestStart('/last');
    now = 10;
    live.onRequestEnd('/last');
    await Bun.sleep(0);
    expect(await Promise.race([live.exited, Promise.resolve('pending')])).toMatchObject({ reason: 'unopened-timeout' });
    expect(fallback).toHaveBeenCalledWith('review: exiting — no review window connected within 10ms.', expect.any(Error));
  } finally { fallback.mockRestore(); live.stop(); }
});

test.each(['flush', 'onClose', 'stopServer'])('stop inside %s respects automatic shutdown ordering', async phase => {
  const events: string[] = [];
  let now = 0;
  const hook = (name: string) => {
    events.push(name);
    if (name === phase) live.stop();
  };
  const live = createLiveLifecycle({
    now: () => now, unopenedTimeoutMs: 10,
    flush: () => hook('flush'), onClose: () => hook('onClose'),
    stopServer: async () => { await Promise.resolve(); hook('stopServer'); },
    log: () => hook('log'),
  });
  try {
    live.onRequestStart('/status');
    now = 10;
    live.onRequestEnd('/status');
    await Bun.sleep(0);
    expect(events).toEqual(phase === 'flush' ? ['flush'] : phase === 'onClose' ?
      ['flush', 'onClose'] : ['flush', 'onClose', 'stopServer', 'log']);
    expect(await live.exited).toBeNull();
  } finally { live.stop(); }
});
