import { afterEach, expect, spyOn, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { chmod, cp, mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadCompare } from '../src/compare.ts';
import { startCompareServer } from '../src/compare-server.ts';
import { createLiveLifecycle, DEFAULT_CLOSE_GRACE_MS, DEFAULT_UNOPENED_TIMEOUT_MS, LIVE_PATH } from '../src/live-lifecycle.ts';
import { loadReview } from '../src/manifest.ts';
import { loadOpenPackage, loadOpenReview, openReview, running } from '../src/open.ts';
import { startPartsServer } from '../src/parts-server.ts';
import { loadPartsView } from '../src/parts-view.ts';
import { rebuildDir } from '../src/rebuild.ts';
import { startServer, type ReviewServerOptions } from '../src/server.ts';
import { LOCAL_COMMENTS_ROUTE } from '../src/local-comments.ts';
import { freshSession, saveSession, sessionFile } from '../src/session.ts';
import { connectLiveWindow } from '../web/live-connection.ts';
import { interviewOpenFixture } from './helpers/interview-open-fixture.ts';
import { writePartsPackage } from './helpers/parts-package.ts';

const roots: string[] = [];
const subprocs: Bun.Subprocess[] = [];
const activeServers: { stop(close?: boolean): void }[] = [];
const activeSockets: WebSocket[] = [];
const ownedDaemons: { pid: number; origin: string; nonce: string; status: string }[] = [];

async function collectOpenDaemons(root: string): Promise<void> {
  const entries = await readdir(root, { recursive: true }).catch(() => [] as string[]);
  for (const rel of entries) {
    const normalized = rel.replaceAll('\\', '/');
    const base = normalized.split('/').pop() ?? '';
    const isFront = /^front-\d+\.json$/.test(base);
    const isWorker = /^[a-f0-9]{64}\.json$/.test(base);
    if ((!isFront && !isWorker) || !normalized.endsWith(`open/${base}`)) continue;
    try {
      const data = JSON.parse(await readFile(join(root, rel), 'utf8')) as { pid?: number; origin?: string; nonce?: string };
      if (typeof data.pid === 'number' && typeof data.origin === 'string' && typeof data.nonce === 'string') {
        if (!ownedDaemons.some(row => row.nonce === data.nonce)) {
          ownedDaemons.push({
            pid: data.pid,
            origin: data.origin,
            nonce: data.nonce,
            status: isFront ? '/api/front-status' : '/api/open-status',
          });
        }
      }
    } catch {}
  }
}

afterEach(async () => {
  for (const ws of activeSockets.splice(0)) {
    try { ws.close(); } catch {}
  }
  for (const s of activeServers.splice(0)) {
    try { s.stop(true); } catch {}
  }
  for (const p of subprocs.splice(0)) {
    try { p.kill('SIGTERM'); } catch {}
    await p.exited.catch(() => {});
  }
  for (const r of roots) {
    await collectOpenDaemons(r);
  }
  for (const row of ownedDaemons.splice(0)) {
    try {
      const res = await fetch(row.origin + row.status, {
        headers: { authorization: `Bearer ${row.nonce}` },
        signal: AbortSignal.timeout(500),
      });
      if (((await res.json()) as { nonce?: string }).nonce === row.nonce) {
        process.kill(row.pid, 'SIGTERM');
      }
    } catch {}
    for (let i = 0; i < 80 && running(row.pid); i++) {
      await Bun.sleep(25);
    }
  }
  for (const r of roots.splice(0)) {
    await rm(r, { recursive: true, force: true }).catch(() => {});
  }
});

/**
 * Makes `path` unreadable with chmod 000 and proves it with `read`. Returns null when the read is refused with
 * EACCES (the path stays at 000 for the caller to restore). When the read still succeeds, the process can override
 * file modes (root's DAC override, some container mounts), so the restriction cannot be tested here: the mode is
 * restored and the reason is returned for a skip. Detected by the probe, not by uid (#354).
 */
async function makeUnreadable(path: string, mode: number, read: (path: string) => Promise<unknown>): Promise<string | null> {
  await chmod(path, 0o000);
  try {
    await read(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EACCES') return null;
    await chmod(path, mode);
    throw error;
  }
  await chmod(path, mode);
  return 'chmod 000 did not block the read, so this process can override file modes (a privileged user such as root)';
}

test('makeUnreadable returns a skip reason and restores the mode when a read succeeds after chmod, and null on EACCES', async () => {
  const root = await makeTempRoot();
  const file = join(root, 'probe.json');
  await writeFile(file, '{}', { mode: 0o600 });

  const privileged = await makeUnreadable(file, 0o600, async () => '{}');
  expect(privileged).toContain('can override file modes');
  expect((await stat(file)).mode & 0o777).toBe(0o600);

  const refused = await makeUnreadable(file, 0o600, async () => {
    throw Object.assign(new Error('denied'), { code: 'EACCES' });
  });
  expect(refused).toBeNull();
  expect((await stat(file)).mode & 0o777).toBe(0o000);
  await chmod(file, 0o600);

  await expect(makeUnreadable(file, 0o600, async () => {
    throw Object.assign(new Error('gone'), { code: 'ENOENT' });
  })).rejects.toMatchObject({ code: 'ENOENT' });
  expect((await stat(file)).mode & 0o777).toBe(0o600);
});

const sha256 = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');

async function makeTempRoot(prefix = 'review-lifecycle-'): Promise<string> {
  const dir = await realpath(await mkdtemp(join(tmpdir(), prefix)));
  roots.push(dir);
  return dir;
}

async function openLiveSocket(url: string, originHeader: string | null = new URL(url).origin): Promise<{ ws: WebSocket; abort: () => void; firstMessage: string }> {
  const wsUrl = url.replace(/^http/i, 'ws');
  const ws = new WebSocket(wsUrl, (originHeader !== null ? { headers: { Origin: originHeader } } : undefined) as unknown as string[]);
  activeSockets.push(ws);
  const firstMessage = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for WebSocket message on ${wsUrl}`)), 5_000);
    ws.onmessage = ev => {
      clearTimeout(timer);
      resolve(String(ev.data));
    };
    ws.onerror = () => {
      clearTimeout(timer);
      reject(new Error(`WebSocket error on ${wsUrl}`));
    };
    ws.onclose = ev => {
      clearTimeout(timer);
      reject(new Error(`WebSocket closed before first message on ${wsUrl} (code=${ev.code})`));
    };
  });
  return {
    ws,
    firstMessage,
    abort: () => {
      try {
        ws.close();
      } catch {}
    },
  };
}

async function waitForConnections(getActual: () => number, expected: number, timeoutMs = 2_000): Promise<number> {
  const deadline = performance.now() + timeoutMs;
  while (performance.now() < deadline) {
    if (getActual() === expected) return expected;
    await Bun.sleep(15);
  }
  return getActual();
}

test('defaults state the measured 3s close grace and 30m unopened timeout', () => {
  expect(LIVE_PATH).toBe('/api/live');
  expect(DEFAULT_CLOSE_GRACE_MS).toBe(3_000);
  expect(DEFAULT_UNOPENED_TIMEOUT_MS).toBe(30 * 60 * 1_000);
});

test('single and compare servers count live WebSocket connections, survive reload and 2->1 tab close, and exit after last window closes', async () => {
  const root = await makeTempRoot();
  const pkgA = join(root, 'a');
  const pkgB = join(root, 'b');
  const ref = join(root, 'ref.mov');
  await cp(join(import.meta.dir, 'fixtures/strip-probe'), pkgA, { recursive: true });
  await cp(pkgA, pkgB, { recursive: true });
  await cp(join(pkgA, 'reference.mov'), ref);

  const singleLines: string[] = [];
  const reviewPkg = await loadReview(pkgA);
  const single = await startServer(reviewPkg, {
    port: 0,
    stateDir: join(root, 'state-single'),
    graceMs: 120,
    unopenedTimeoutMs: 5_000,
    log: line => singleLines.push(line),
  });
  activeServers.push(single);
  const singleOrigin = `http://127.0.0.1:${single.port}`;

  // Every plain HTTP request still needs a WebSocket upgrade.
  expect((await fetch(singleOrigin + LIVE_PATH)).status).toBe(426);
  expect((await fetch(singleOrigin + LIVE_PATH, { headers: { Origin: singleOrigin } })).status).toBe(426);

  // Tab 1 opens
  const tab1 = await openLiveSocket(singleOrigin + LIVE_PATH);
  expect(tab1.firstMessage).toContain('live');
  expect(single.live.connections).toBe(1);

  // Tab 2 opens
  const tab2 = await openLiveSocket(singleOrigin + LIVE_PATH);
  expect(single.live.connections).toBe(2);

  // Closing Tab 1 leaves Tab 2 connected; server must stay alive past graceMs
  tab1.abort();
  await Bun.sleep(180);
  expect(single.live.connections).toBe(1);
  expect(singleLines).toEqual([]);
  expect((await fetch(singleOrigin + '/api/review')).status).toBe(200);

  // Reload simulation on Tab 2: disconnect, fetch page/API inside grace window, reconnect
  tab2.abort();
  await waitForConnections(() => single.live.connections, 0);
  expect(single.live.connections).toBe(0);
  expect((await fetch(singleOrigin + '/')).status).toBe(200);
  expect((await fetch(singleOrigin + '/api/review')).status).toBe(200);
  const tab2Reloaded = await openLiveSocket(singleOrigin + LIVE_PATH);
  expect(single.live.connections).toBe(1);
  await Bun.sleep(160);
  expect(singleLines).toEqual([]);

  // Closing the last tab exits after graceMs and prints the reason line
  tab2Reloaded.abort();
  const exitInfo = await single.live.exited;
  expect(exitInfo?.reason).toBe('last-window-closed');
  expect(singleLines).toEqual(['review: exiting — last review window closed (0 live connections for 120ms).']);

  // Repeat for compare server
  const compareLines: string[] = [];
  const comparePkg = await loadCompare({ a: pkgA, b: pkgB, reference: ref, animation: 'inspect' });
  const compare = await startCompareServer(comparePkg, {
    port: 0,
    stateDir: join(root, 'state-compare'),
    graceMs: 120,
    unopenedTimeoutMs: 5_000,
    log: line => compareLines.push(line),
  });
  activeServers.push(compare);
  const compareOrigin = `http://127.0.0.1:${compare.port}`;

  expect((await fetch(compareOrigin + LIVE_PATH)).status).toBe(426);
  expect((await fetch(compareOrigin + LIVE_PATH, { headers: { Origin: compareOrigin } })).status).toBe(426);
  const unknown = await fetch(compareOrigin + '/api/compare/b/rebuild/history', { method: 'POST' });
  expect(unknown.status).toBe(404);
  expect(await unknown.json()).toEqual({ error: 'Not found' });
  const rebuild = await fetch(compareOrigin + '/api/compare/b/rebuild', { method: 'POST' });
  expect(rebuild.status).toBe(403);
  expect(await rebuild.json()).toEqual({ error: 'Same-origin Origin required' });
  const cTab1 = await openLiveSocket(compareOrigin + LIVE_PATH);
  const cTab2 = await openLiveSocket(compareOrigin + LIVE_PATH);
  expect(compare.live.connections).toBe(2);
  cTab1.abort();
  await Bun.sleep(180);
  expect(compare.live.connections).toBe(1);
  expect(compareLines).toEqual([]);
  cTab2.abort();
  const cExit = await compare.live.exited;
  expect(cExit?.reason).toBe('last-window-closed');
  expect(compareLines).toEqual(['review compare: exiting — last review window closed (0 live connections for 120ms).']);
});

test('direct live sockets accept any Origin only when closing has no persistence hook', async () => {
  const root = await makeTempRoot();
  const pkgA = join(root, 'a');
  const pkgB = join(root, 'b');
  const partsRoot = join(root, 'parts');
  const ref = join(root, 'ref.mov');
  await cp(join(import.meta.dir, 'fixtures/strip-probe'), pkgA, { recursive: true });
  await cp(pkgA, pkgB, { recursive: true });
  await cp(join(pkgA, 'reference.mov'), ref);
  await writePartsPackage(partsRoot);
  const single = await loadReview(pkgA);
  const compare = await loadCompare({ a: pkgA, b: pkgB, reference: ref, animation: 'inspect' });
  const parts = await loadPartsView(partsRoot);
  const hosts = {
    single: (options: ReviewServerOptions) => startServer(single, options),
    compare: (options: ReviewServerOptions) => startCompareServer(compare, options),
    parts: (options: ReviewServerOptions) => startPartsServer(parts, options),
  };
  for (const [name, start] of Object.entries(hosts)) {
    const options = { port: 0, stateDir: join(root, `state-${name}`), graceMs: 100, log: () => {} };
    const server = await start(options);
    activeServers.push(server);
    const url = `http://127.0.0.1:${server.port}${LIVE_PATH}`;
    const openTabs = [];
    for (const origin of ['http://evil.test', 'null', null]) {
      const headers = origin !== null ? { Origin: origin } : undefined;
      expect((await fetch(url, { headers })).status, name).toBe(426);
      const socket = await openLiveSocket(url, origin);
      expect(socket.firstMessage, name).toBe('live');
      openTabs.push(socket);
    }
    expect(server.live.connections, name).toBe(3);
    for (const tab of openTabs) tab.abort();
    expect((await server.live.exited)?.reason, name).toBe('last-window-closed');

    const marker = join(root, `closed-${name}.txt`);
    const guarded = await start({ ...options, onClose: () => writeFile(marker, 'closed') });
    activeServers.push(guarded);
    const guardedUrl = `http://127.0.0.1:${guarded.port}${LIVE_PATH}`;
    for (const origin of ['http://evil.test', null]) {
      const headers = origin !== null ? { Origin: origin } : undefined;
      const response = await fetch(guardedUrl, { headers });
      expect(response.status, name).toBe(403);
      expect(await response.json(), name).toEqual({ error: 'Same-origin Origin required' });
      await expect(openLiveSocket(guardedUrl, origin)).rejects.toThrow();
    }
    expect(guarded.live.everConnected, name).toBe(false);
    expect(await Bun.file(marker).exists(), name).toBe(false);
    (await openLiveSocket(guardedUrl)).abort();
    expect((await guarded.live.exited)?.reason, name).toBe('last-window-closed');
    expect(await readFile(marker, 'utf8'), name).toBe('closed');
  }
});

test('direct read-only fallbacks ignore Origin but still enforce configured capability and loopback', async () => {
  const fixture = await interviewOpenFixture();
  try {
    const opened = await loadOpenPackage(fixture.inputs);
    if (opened.mode !== 'interview') throw new Error('Expected interview-only fixture');
    const capability = 'a'.repeat(64);
    const server = await startServer(null, { port: 0, joined: opened.joined, stateDir: fixture.stateDir, capability });
    activeServers.push(server);
    const origin = `http://127.0.0.1:${server.port}`;
    const before = await readFile(join(fixture.root, 'project.json'));
    const post = (path: string, headers: Record<string, string>) => fetch(origin + path, { method: 'POST', headers });
    const authorized = { 'X-Review-Capability': capability };
    expect((await post(LOCAL_COMMENTS_ROUTE, {})).status).toBe(403);
    for (const route of [LOCAL_COMMENTS_ROUTE, '/api/rebuild']) {
      const response = await post(route, { ...authorized, Origin: 'http://evil.test' });
      expect(response.status).toBe(route === LOCAL_COMMENTS_ROUTE ? 404 : 409);
      expect(await response.json()).toEqual({ error: route === LOCAL_COMMENTS_ROUTE ? 'Not found' : 'MODEL_UNAVAILABLE' });
    }
    expect((await post(LOCAL_COMMENTS_ROUTE, authorized)).status).toBe(404);
    const alias = await post(LOCAL_COMMENTS_ROUTE, { ...authorized, Host: `localhost:${server.port}` });
    expect(alias.status).toBe(403);
    expect(await alias.json()).toEqual({ error: 'Loopback host required' });
    expect(await readFile(join(fixture.root, 'project.json'))).toEqual(before);
    expect(await readdir(join(fixture.root, 'picks'))).toEqual([]);
  } finally {
    await fixture.close();
  }
});

test('when a live WebSocket drops while the only window is still open, connectLiveWindow reconnects within graceMs and the server survives', async () => {
  const root = await makeTempRoot();
  const pkg = join(root, 'pkg');
  await cp(join(import.meta.dir, 'fixtures/strip-probe'), pkg, { recursive: true });
  const lines: string[] = [];
  const graceMs = 600;
  const server = await startServer(await loadReview(pkg), {
    port: 0,
    stateDir: join(root, 'state'),
    graceMs,
    unopenedTimeoutMs: 5_000,
    log: line => lines.push(line),
  });
  activeServers.push(server);
  const origin = `http://127.0.0.1:${server.port}`;

  // In a browser, `new WebSocket(url)` always sends the page's Origin header automatically.
  // In Bun's non-DOM test runner, wrap WebSocket to attach `Origin: origin` like a browser page does.
  const NativeWebSocket = globalThis.WebSocket;
  class BrowserLikeWebSocket extends NativeWebSocket {
    constructor(url: string | URL, protocols?: string | string[]) {
      super(url, (protocols ?? { headers: { Origin: origin } }) as unknown as string[]);
    }
  }
  globalThis.WebSocket = BrowserLikeWebSocket;

  const dispose = connectLiveWindow({
    route: path => origin + path,
  });
  try {
    expect(await waitForConnections(() => server.live.connections, 1, 2_000)).toBe(1);

    // Drop the active server socket while the window remains open
    const dropped = server.live.dropSockets();
    expect(dropped).toBe(1);
    expect(server.live.connections).toBe(0);

    // Client must reconnect within graceMs (~200ms) and keep the server alive past graceMs
    expect(await waitForConnections(() => server.live.connections, 1, graceMs - 50)).toBe(1);
    await Bun.sleep(graceMs + 200);
    expect(server.live.connections).toBe(1);
    expect(lines).toEqual([]);
    expect((await fetch(origin + '/api/review')).status).toBe(200);
  } finally {
    dispose();
    globalThis.WebSocket = NativeWebSocket;
  }

  const exitInfo = await server.live.exited;
  expect(exitInfo?.reason).toBe('last-window-closed');
});

test('direct workers serve 8 concurrent WebSocket windows, accept a local comment on the 8th and load a 9th', async () => {
  const root = await makeTempRoot();
  const pkgA = join(root, 'pkg-a');
  const pkgB = join(root, 'pkg-b');
  await mkdir(pkgA, { recursive: true });
  await mkdir(pkgB, { recursive: true });
  await cp(join(import.meta.dir, 'fixtures/strip-probe/build'), join(pkgA, 'build'), { recursive: true });
  await cp(join(import.meta.dir, 'fixtures/strip-probe/motion.json'), join(pkgA, 'motion.json'));
  await cp(join(import.meta.dir, 'fixtures/strip-probe/build'), join(pkgB, 'build'), { recursive: true });
  await cp(join(import.meta.dir, 'fixtures/strip-probe/motion.json'), join(pkgB, 'motion.json'));
  await writeFile(join(pkgB, 'report.json'), JSON.stringify({ spec: 'rig-pose-report/1', animation: 'inspect', frameTimes: [0, 0.5, 1] }));

  const stateDir = join(root, 'state');
  // Keep a competing listener bound throughout startup without another released-port race.
  const occupied = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('planted port owner') });
  const releasedPort = occupied.port!;
  activeServers.push(occupied);
  const instA = await openReview({ input: pkgA, animation: 'inspect', viewOnly: true }, { stateDir, direct: true, graceMs: 600, idleMs: 5_000 });
  const instB = await openReview({ input: pkgB, animation: 'inspect', viewOnly: true }, { stateDir, direct: true, graceMs: 600, idleMs: 5_000 });

  const urlA = new URL(instA.url);
  const urlB = new URL(instB.url);
  const frontOrigin = urlA.origin;
  expect(urlB.origin).not.toBe(frontOrigin);
  expect(Number(urlA.port)).toBeGreaterThan(0);
  expect(Number(urlA.port)).not.toBe(releasedPort);
  expect(await (await fetch(`http://127.0.0.1:${releasedPort}`)).text()).toBe('planted port owner');
  const baseA = frontOrigin + urlA.pathname;
  const baseB = urlB.origin + urlB.pathname;
  const capB = urlB.hash.slice(5);

  // Open 8 windows across the 2 direct worker instances
  const windows = await Promise.all(
    Array.from({ length: 8 }, (_, idx) => openLiveSocket((idx < 4 ? baseA : baseB) + 'api/live')),
  );
  expect(windows).toHaveLength(8);

  const sessionB = await (await fetch(baseB + 'api/session')).json();
  const sendId = crypto.randomUUID();
  const sent = await fetch(new URL(LOCAL_COMMENTS_ROUTE, urlB.origin), {
    method: 'POST',
    headers: {
      Origin: urlB.origin,
      'Content-Type': 'application/json',
      'X-Review-Capability': capB,
    },
    body: JSON.stringify({
      sendId, sourceHash: sessionB.sourceHash,
      value: {comments: [{text: 'Sent from window 8 while 8 live WebSockets are open'}]},
    }),
  });
  expect(sent.status).toBe(200);
  expect(await sent.json()).toEqual({sendId, at: expect.any(String)});
  expect(await (await fetch(baseB + 'api/session')).json()).toEqual(sessionB);

  // Open a 9th page and live socket while all 8 are still connected
  const ninthLanding = await fetch(instA.url);
  expect(ninthLanding.status).toBe(200);
  const ninthReview = await fetch(baseA + 'api/review');
  expect(ninthReview.status).toBe(200);
  const window9 = await openLiveSocket(baseA + 'api/live');
  expect(window9.firstMessage).toContain('live');

  // Close all 9 windows and wait for both workers to exit cleanly
  window9.abort();
  for (const w of windows) w.abort();

  for (let i = 0; i < 80; i++) {
    const openFiles = (await readdir(join(stateDir, 'open'))).filter(n => /^[a-f0-9]{64}\.json$/.test(n));
    if (openFiles.length === 0) break;
    await Bun.sleep(50);
  }
  expect((await readdir(join(stateDir, 'open'))).filter(n => /^[a-f0-9]{64}\.json$/.test(n))).toEqual([]);
}, 30_000);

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

test('a SIGKILLed client process is detected via socket teardown without pagehide or sendBeacon, exiting 0 and freeing the port', async () => {
  const root = await makeTempRoot();
  const pkg = join(root, 'pkg');
  await cp(join(import.meta.dir, 'fixtures/strip-probe'), pkg, { recursive: true });

  // Spawn real foreground CLI server
  const srvProc = Bun.spawn([process.execPath, 'src/cli.ts', pkg, '--port', '0'], {
    cwd: join(import.meta.dir, '..'),
    env: { ...process.env, RIG_REVIEW_STATE_DIR: join(root, 'state') },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  subprocs.push(srvProc);

  const reader = srvProc.stdout.getReader();
  const decoder = new TextDecoder();
  let stdout = '';
  while (!/Review ready: (\S+)/.test(stdout)) {
    const step = await reader.read();
    if (step.done) throw new Error('CLI server exited before ready');
    stdout += decoder.decode(step.value);
  }
  const url = new URL(/Review ready: (\S+)/.exec(stdout)![1]!);
  const origin = url.origin;
  const wsUrl = origin.replace(/^http/i, 'ws') + LIVE_PATH;

  // Spawn a separate process that holds /api/live WebSocket open and never sends pagehide/sendBeacon
  const clientProc = Bun.spawn([
    process.execPath,
    '-e',
    `const ws = new WebSocket(${JSON.stringify(wsUrl)}, { headers: { Origin: ${JSON.stringify(origin)} } }); ws.onmessage = () => console.log('CONNECTED'); await new Promise(() => {});`,
  ], { stdout: 'pipe', stderr: 'pipe' });
  subprocs.push(clientProc);

  const cReader = clientProc.stdout.getReader();
  let cOut = '';
  while (!cOut.includes('CONNECTED')) {
    const step = await cReader.read();
    if (step.done) throw new Error('Client exited before connecting');
    cOut += decoder.decode(step.value);
  }
  cReader.releaseLock();

  // Real CLI integration: no pagehide or sendBeacon. The injected-clock tests above
  // prove grace from teardown; caller scheduling and wall-clock jumps are not that clock.
  process.kill(clientProc.pid, 'SIGKILL');
  await clientProc.exited;

  // Read remaining stdout and wait for CLI server to exit 0
  while (true) {
    const step = await reader.read();
    if (step.done) break;
    stdout += decoder.decode(step.value);
  }
  const exitCode = await srvProc.exited;

  expect(exitCode).toBe(0);
  expect(stdout).toContain('review: exiting — last review window closed (0 live connections for 3000ms).');

  // Verify the port is free
  await expect(fetch(origin + '/api/review', { signal: AbortSignal.timeout(300) })).rejects.toThrow();
}, 15_000);

test('in-flight Apply finishes before exit when the last tab closes, and re-checks the connection count after finishing', async () => {
  const root = await makeTempRoot();
  const pkg = join(root, 'pkg');
  const bust = { name: 'bust', shape: 'circle' as const, cx: 414, cy: 342, r: 50, bone: 'chest_jiggle', spacing: 13, band: 30 };
  const config = { key: 'k', meshes: { topwear: { contour: { tolerance: 2, margin: 2, spacing: 28, maxEdge: 45, stray: 300, bridges: true, regions: [bust] }, r: 15, segments: [['chest', [416, 230], [416, 600]]] } } };

  await mkdir(join(pkg, 'rig/out/rig'), { recursive: true });
  await mkdir(join(pkg, 'rig/out/parts'), { recursive: true });
  await writeFile(join(pkg, 'rig/config.json'), JSON.stringify(config, null, 1));
  await writeFile(join(pkg, 'rig/out/parts.json'), '{}');
  for (const name of ['rig.json', 'motion.json', 'mesh_report.json']) {
    await writeFile(join(pkg, 'rig/out/rig', name), '{}');
  }
  await writeFile(join(pkg, 'motion.json'), '{}');

  // Stand-in producer that takes ~350ms to remesh so the last tab closes while Apply is mid-flight
  const fakeParts = `const fs=require('fs'),path=require('path');const a=process.argv.slice(2);const f=n=>a[a.indexOf(n)+1];
if(a[0]==='--version'){console.log('1.42.0');process.exit(0);}
if(a[0]==='rig'){const out=f('--out'),src=path.join(f('--parts'),'rig');fs.mkdirSync(out,{recursive:true});for(const n of fs.readdirSync(src))fs.copyFileSync(path.join(src,n),path.join(out,n));console.log('rig-parts rig: wrote '+out);process.exit(0);}
setTimeout(()=>{
  const out=f('--out');fs.mkdirSync(out,{recursive:true});const mesh=fs.readFileSync(f('--mesh'),'utf8');
  fs.writeFileSync(path.join(out,'rig.json'),JSON.stringify({mesh:JSON.parse(mesh)}));fs.writeFileSync(path.join(out,'motion.json'),'{}');
  fs.writeFileSync(path.join(out,'remesh.json'),JSON.stringify({spec:'rig-parts-remesh/1',request:{part:f('--part'),page_edges:'free',pack_shape:'polygon'},target:{before:{vertices:178,triangles:296,hull:58},after:{vertices:181,triangles:302,hull:58}}}));
  console.log('rig-parts remesh: wrote 3 file(s) under '+out+', the provenance in remesh.json');
}, 350);`;
  const fakeRigc = `const fs=require('fs'),path=require('path');const a=process.argv.slice(2);const f=n=>a[a.indexOf(n)+1];
const out=f('--out');fs.mkdirSync(out,{recursive:true});const rig=JSON.parse(fs.readFileSync(f('--rig'),'utf8'));
fs.writeFileSync(path.join(out,'skeleton.model.json'),JSON.stringify({spec:'rigc-compiled/3',pages:[{name:'skeleton.png'}],regions:rig.mesh.contour.regions}));
fs.writeFileSync(path.join(out,'skeleton.png'),'png');console.log('rigc: wrote '+path.join(out,'skeleton.model.json'));`;

  await mkdir(join(root, 'node_modules/@rig-c/parts/bin'), { recursive: true });
  await mkdir(join(root, 'node_modules/rig-c/bin'), { recursive: true });
  await writeFile(join(root, 'node_modules/@rig-c/parts/package.json'), JSON.stringify({ name: '@rig-c/parts', version: '1.42.0', bin: { 'rig-parts': './bin/rig-parts.cjs' } }));
  await writeFile(join(root, 'node_modules/@rig-c/parts/bin/rig-parts.cjs'), fakeParts);
  await writeFile(join(root, 'node_modules/rig-c/package.json'), JSON.stringify({ name: 'rig-c', version: '2.64.1', bin: { rigc: './bin/rigc.cjs' } }));
  await writeFile(join(root, 'node_modules/rig-c/bin/rigc.cjs'), fakeRigc);

  const stateDir = join(root, 'state');
  const lines: string[] = [];
  const server = await startServer(await loadReview(pkg), {
    port: 0,
    stateDir,
    graceMs: 100,
    unopenedTimeoutMs: 5_000,
    log: line => lines.push(line),
  });
  activeServers.push(server);
  const origin = `http://127.0.0.1:${server.port}`;

  const tab = await openLiveSocket(origin + LIVE_PATH);
  const cfgHash = sha256(await readFile(join(pkg, 'rig/config.json')));

  // Start an Apply (returns 202 running while fakeParts takes 350ms)
  const startRes = await fetch(origin + '/api/rebuild', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ part: 'topwear', regions: [{ ...bust, r: 54 }], configHash: cfgHash }),
  });
  expect(startRes.status).toBe(202);
  const startedJob = await startRes.json() as { id: string; status: string };
  expect(startedJob.status).toBe('running');

  // Close the last tab immediately while Apply is still running
  tab.abort();
  await Bun.sleep(160);
  // Grace period (100ms) has elapsed, but Apply is still running -> server must NOT have exited yet
  expect(lines).toEqual([]);

  // Wait for server to finish the in-flight Apply and exit
  const exitInfo = await server.live.exited;
  expect(exitInfo?.reason).toBe('last-window-closed');
  expect(lines).toEqual(['review: exiting — last review window closed (0 live connections for 100ms).']);

  // Verify the in-flight Apply completed fully on disk (`result.json` status === 'built' and compiled model written)
  const reviewPkg = await loadReview(pkg);
  const builtDir = rebuildDir(stateDir, reviewPkg.sourceHash, startedJob.id);
  const resultJson = JSON.parse(await readFile(join(builtDir, 'result.json'), 'utf8'));
  expect(resultJson.status).toBe('built');
  expect(resultJson.producerLine).toContain('rig-parts remesh: wrote 3 file(s)');
  const builtModel = JSON.parse(await readFile(join(builtDir, 'build/skeleton.model.json'), 'utf8'));
  expect(builtModel.spec).toBe('rigc-compiled/3');

  // Also verify: if a window reconnects while Apply is in flight, the re-check sees connections > 0 and does NOT exit
  const linesReconnected: string[] = [];
  const server2 = await startServer(await loadReview(pkg), {
    port: 0,
    stateDir: join(root, 'state-2'),
    graceMs: 80,
    unopenedTimeoutMs: 5_000,
    log: line => linesReconnected.push(line),
  });
  activeServers.push(server2);
  const origin2 = `http://127.0.0.1:${server2.port}`;
  const tabA = await openLiveSocket(origin2 + LIVE_PATH);
  const startRes2 = await fetch(origin2 + '/api/rebuild', {
    method: 'POST',
    headers: { Origin: origin2, 'Content-Type': 'application/json' },
    body: JSON.stringify({ part: 'topwear', regions: [{ ...bust, r: 58 }], configHash: cfgHash }),
  });
  expect(startRes2.status).toBe(202);
  // Close tabA while Apply is running, wait past graceMs, then open tabB before Apply finishes
  tabA.abort();
  await Bun.sleep(120);
  const tabB = await openLiveSocket(origin2 + LIVE_PATH);
  await Bun.sleep(350);
  expect(linesReconnected).toEqual([]);
  expect((await fetch(origin2 + '/api/review')).status).toBe(200);
  tabB.abort();
  expect((await server2.live.exited)?.reason).toBe('last-window-closed');
});

test('historical feedback and session files survive exit byte-identically when the same inputs are reopened', async () => {
  const root = await makeTempRoot();
  const pkg = join(root, 'pkg');
  await mkdir(pkg, { recursive: true });
  await cp(join(import.meta.dir, 'fixtures/strip-probe/build'), join(pkg, 'build'), { recursive: true });
  await cp(join(import.meta.dir, 'fixtures/strip-probe/motion.json'), join(pkg, 'motion.json'));
  const stateDir = join(root, 'state');

  const review = await loadOpenReview({input: pkg, viewOnly: true}, {stateDir});
  const savedPayload = await saveSession(review, {
    ...freshSession(review),
    status: 'changes-requested',
    feedback: [{
      id: 'fb-survive-1',
      frameStart: 0,
      frameEnd: 1,
      target: { kind: 'bone', name: 'rigid' },
      category: 'quality',
      summary: 'Keep exact bytes after auto-exit',
      context: { animation: 'inspect' },
    }],
  }, stateDir);
  const before = await readFile(sessionFile(review, stateDir));
  const first = await openReview({ input: pkg, animation: 'inspect', direct: true, viewOnly: true }, { stateDir, graceMs: 100, idleMs: 5_000 });
  const firstOrigin = new URL(first.url).origin;
  const tab = await openLiveSocket(firstOrigin + LIVE_PATH);
  expect(await (await fetch(firstOrigin + '/api/session')).json()).toEqual(savedPayload);

  // Close the only tab and wait for the worker to exit and clean up its open record
  tab.abort();
  for (let i = 0; i < 60; i++) {
    const openFiles = (await readdir(join(stateDir, 'open'))).filter(n => /^[a-f0-9]{64}\.json$/.test(n));
    if (openFiles.length === 0) break;
    await Bun.sleep(50);
  }
  expect((await readdir(join(stateDir, 'open'))).filter(n => /^[a-f0-9]{64}\.json$/.test(n))).toEqual([]);

  // Hash every session file on disk after exit
  const sessionFiles = (await readdir(stateDir)).filter(n => n.endsWith('.json')).sort();
  expect(sessionFiles.length).toBeGreaterThan(0);
  expect(await readFile(sessionFile(review, stateDir))).toEqual(before);
  const bytesAfterExit = await Promise.all(sessionFiles.map(async f => ({ name: f, sha256: sha256(await readFile(join(stateDir, f))) })));

  // Reopen the exact same inputs and verify byte-identical session files and restored API response
  const reopened = await openReview({ input: pkg, animation: 'inspect', direct: true, viewOnly: true }, { stateDir, graceMs: 100, idleMs: 5_000 });
  expect(reopened.reused).toBe(false);
  const secondOrigin = new URL(reopened.url).origin;
  const tab2 = await openLiveSocket(secondOrigin + LIVE_PATH);
  const restoredSession = await (await fetch(secondOrigin + '/api/session')).json();
  const bytesOnReopen = await Promise.all(sessionFiles.map(async f => ({ name: f, sha256: sha256(await readFile(join(stateDir, f))) })));

  expect(bytesOnReopen).toEqual(bytesAfterExit);
  expect(restoredSession).toEqual(savedPayload);
  tab2.abort();
  for (let i = 0; i < 60; i++) {
    const openFiles = (await readdir(join(stateDir, 'open'))).filter(n => /^[a-f0-9]{64}\.json$/.test(n));
    if (openFiles.length === 0) break;
    await Bun.sleep(50);
  }
});

test('reusing a worker inside its close grace window re-arms it as an unopened server so the printed link stays alive', async () => {
  const root = await makeTempRoot();
  const pkg = join(root, 'pkg');
  await mkdir(pkg, { recursive: true });
  await cp(join(import.meta.dir, 'fixtures/strip-probe/build'), join(pkg, 'build'), { recursive: true });
  await cp(join(import.meta.dir, 'fixtures/strip-probe/motion.json'), join(pkg, 'motion.json'));
  const stateDir = join(root, 'state');

  // The reuse must land inside the grace window, and the time it takes to get there is the test's own
  // openReview (input hashing, fingerprint) — measured up to 2.6s under CPU contention (#354). So the grace
  // is far longer than any reuse, and the test never sleeps past it: it waits for the worker's own exit and
  // reads the reason the worker prints. A worker that was not re-armed would sit out the 60s grace instead.
  const graceMs = 60_000;
  const idleMs = 900;
  const first = await openReview({ input: pkg, animation: 'inspect', direct: true, viewOnly: true }, { stateDir, graceMs, idleMs });
  expect(first.reused).toBe(false);
  const origin = new URL(first.url).origin;

  // Keep a window connected for longer than idleMs, so the unopened clock from the worker's start is spent:
  // a re-arm that does not restart it would exit at once. This wait is a lower bound; oversleeping is harmless.
  const tab1 = await openLiveSocket(origin + LIVE_PATH);
  await Bun.sleep(idleMs + 100);

  // Close the window and wait for the close handshake: the worker has dropped to 0 live connections
  // (its grace window is running) before the reuse asks for it.
  await new Promise<void>(resolve => {
    tab1.ws.onclose = () => resolve();
    tab1.abort();
  });

  const reused = await openReview({ input: pkg, animation: 'inspect', direct: true, viewOnly: true }, { stateDir, graceMs, idleMs });
  expect(reused.reused).toBe(true);
  expect(reused.url).toBe(first.url);
  const landingAt = performance.now();
  const landingRes = await fetch(reused.url);
  expect(landingRes.status).toBe(200);

  // With no window connecting, the re-armed worker exits on the unopened timeout (900ms after the landing
  // request, not on the grace), removes its record and says why.
  const control = join(stateDir, 'open');
  const logName = (await readdir(control)).find(n => n.endsWith(`.${reused.nonce}.log`));
  expect(logName).toBeDefined();
  const reason = `no review window connected within ${idleMs}ms`;
  const deadline = performance.now() + 15_000;
  let log = '';
  while (performance.now() < deadline) {
    log = await readFile(join(control, logName!), 'utf8');
    if (log.includes('exiting')) break;
    await Bun.sleep(25);
  }
  const exitedAt = performance.now();
  expect(log).toContain(reason);
  expect(exitedAt - landingAt).toBeGreaterThanOrEqual(idleMs);
  expect((await readdir(control)).filter(n => /^[a-f0-9]{64}\.json$/.test(n))).toEqual([]);
  // Two openReview calls take several seconds under contention; the cap is not a wait, nothing sleeps toward it.
}, 30_000);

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


test('#562(ii) server context wires joined draft into rebuilds and stage-parts, enforces capability/viewOnly/locked gates, and leaves fixture bytes unchanged', async () => {
  const { joinedVerdictFixture } = await import('./helpers/joined-verdict-fixture.ts');
  const { createReviewRequestContext } = await import('../src/server.ts');
  const { loadOpenPackage } = await import('../src/open.ts');
  const root = await realpath(await mkdtemp(join(tmpdir(), 'server-562-')));
  roots.push(root);
  const projectRoot = join(root, 'project');
  const stateDir = join(root, 'state');
  const f = await joinedVerdictFixture(projectRoot, '1-parts-verdict');

  const partsMod = join(root, 'node_modules/@rig-c/parts/bin');
  const rigcMod = join(root, 'node_modules/rig-c/bin');
  await mkdir(partsMod, { recursive: true });
  await mkdir(rigcMod, { recursive: true });
  await writeFile(
    join(root, 'node_modules/@rig-c/parts/package.json'),
    JSON.stringify({ name: '@rig-c/parts', version: '1.49.0', bin: { 'rig-parts': 'bin/rig-parts.cjs' } }),
  );
  await writeFile(
    join(root, 'node_modules/rig-c/package.json'),
    JSON.stringify({ name: 'rig-c', version: '2.64.1', bin: { rigc: 'bin/rigc.cjs' } }),
  );
  const baseRigText = await readFile(f.draft.rig, 'utf8');
  const baseReportText = await readFile(f.draft.meshReport, 'utf8');
  const baseModelText = await readFile(f.draft.model, 'utf8');
  await writeFile(
    join(partsMod, 'rig-parts.cjs'),
    `const fs=require('fs'),path=require('path'),crypto=require('crypto');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const a=process.argv.slice(2),f=n=>a[a.indexOf(n)+1];
if(a[0]==='remesh'){
 const out=f('--out'),part=f('--part'),inRig=f('--rig');
 fs.mkdirSync(path.join(out,'images'),{recursive:true});
 const imgBytes=fs.readFileSync(path.join(inRig,'images','torso.png'));
 fs.writeFileSync(path.join(out,'images','torso.png'),imgBytes);
 const rig=JSON.parse(${JSON.stringify(baseRigText)});
 const reports=JSON.parse(${JSON.stringify(baseReportText)});
 rig.skins.default.torso.torso.triangles.splice(-6);
 const triCount=rig.skins.default.torso.torso.triangles.length/3;
 reports[0].triangles=triCount;
 const rigBytes=JSON.stringify(rig),motionBytes='{}',reportBytes=JSON.stringify(reports);
 fs.writeFileSync(path.join(out,'rig.json'),rigBytes);
 fs.writeFileSync(path.join(out,'motion.json'),motionBytes);
 fs.writeFileSync(path.join(out,'mesh_report.json'),reportBytes);
 fs.writeFileSync(path.join(out,'remesh.json'),JSON.stringify({
  spec:'rig-parts-remesh/1',
  request:{part,page_edges:'free',pack_shape:'polygon'},
  target:{before:{vertices:30,triangles:40,hull:16},after:{vertices:30,triangles:triCount,hull:16}},
  check:{revision:{pass:true,line:'check: PASS — 2 bar(s) met',status:{gate:'PASS',BREATH_VISIBLE:'PASS',PART_SUPPORT_REPORT:'PASS'}}},
  revision:[
   {path:'images/torso.png',bytes:imgBytes.length,sha256:sha(imgBytes)},
   {path:'rig.json',bytes:Buffer.byteLength(rigBytes),sha256:sha(rigBytes)},
   {path:'motion.json',bytes:Buffer.byteLength(motionBytes),sha256:sha(motionBytes)},
   {path:'mesh_report.json',bytes:Buffer.byteLength(reportBytes),sha256:sha(reportBytes)}
  ]
 }));
 console.log('rig-parts remesh: wrote 3 file(s) under '+out);
 process.exit(0);
}
process.exit(1);`,
  );
  await writeFile(
    join(rigcMod, 'rigc.cjs'),
    `const fs=require('fs'),path=require('path');
const a=process.argv.slice(2),f=n=>a[a.indexOf(n)+1];
const out=f('--out'),rig=JSON.parse(fs.readFileSync(f('--rig'),'utf8'));
fs.mkdirSync(out,{recursive:true});
const model=JSON.parse(${JSON.stringify(baseModelText)});
model.skins[0].attachments.torso.torso.triangles=rig.skins.default.torso.torso.triangles;
model.pages=[{name:'skeleton.png'}];
fs.writeFileSync(path.join(out,'skeleton.model.json'),JSON.stringify(model));
fs.writeFileSync(path.join(out,'skeleton.png'),'png');
console.log('rigc: wrote '+path.join(out,'skeleton.model.json'));`,
  );

  const cap = 'c'.repeat(64);
  const port = 4399;
  const origin = `http://127.0.0.1:${port}`;
  const srv = { upgrade: () => false };
  const ctx = await createReviewRequestContext(f.p, {
    joined: f.joined,
    capability: cap,
    stateDir,
    cwd: root,
    bundle: new Blob(['// test']),
  });
  try {
    const req = (path: string, init?: RequestInit) =>
      ctx.handle(
        new Request(`${origin}${path}`, {
          ...init,
          headers: {
            ...(init?.method && init.method !== 'GET' ? { Origin: origin, 'X-Review-Capability': cap, 'Content-Type': 'application/json' } : {}),
            ...(init?.headers as Record<string, string> | undefined),
          },
        }),
        port,
        srv,
      );

    // 1. GET /api/rebuild exposes recorded draft provenance without synthetic handoff or baseline.
    const statusRes = await req('/api/rebuild');
    expect(statusRes?.status).toBe(200);
    const status = (await statusRes!.json()) as any;
    expect(status.handoff).toBeNull();
    expect(status.baseline).toBeNull();
    expect(status.draft).toMatchObject({
      id: 'chain',
      kind: 'draft-rig',
      editable: true,
      producer: f.draft.record.producer,
      config: f.draft.record.config,
    });
    expect(status.inputs?.configHash).toBe(f.draft.record.config.sha256);

    // 2. Missing capability on POST /api/rebuild is rejected with 403 before reaching rebuilds.
    const noCapRes = await ctx.handle(
      new Request(`${origin}/api/rebuild`, {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: '{}',
      }),
      port,
      srv,
    );
    expect(noCapRes?.status).toBe(403);

    // 3. POST /api/rebuild runs remesh patch on the joined draft and serves the scratch build through GET /api/stage-parts.
    const remeshPatch = {
      schema: 'rig-review-config-patch/1',
      config_sha256: status.inputs.configHash,
      ops: [{ op: 'add', path: '/meshes/torso/density', value: 16 }],
      producer: { name: '@rig-c/parts', version: '1.49.0' },
      op: { cmd: 'remesh', args: ['--part', 'torso'] },
    };
    const startRes = await req('/api/rebuild', { method: 'POST', body: JSON.stringify({ patch: remeshPatch }) });
    expect(startRes?.status).toBe(202);
    const started = (await startRes!.json()) as { id: string; status: string };
    let job = started as any;
    for (let i = 0; job.status === 'running' && i < 200; i++) {
      await Bun.sleep(20);
      job = await (await req(`/api/rebuild/${started.id}`))!.json();
    }
    expect(job.status).toBe('built');

    const stageScratchRes = await req('/api/stage-parts', { headers: { 'X-Review-Stage-Build': job.id } });
    expect(stageScratchRes?.status).toBe(200);
    const stageScratch = (await stageScratchRes!.json()) as any;
    expect(stageScratch.draft.buildId).toBe(job.id);
    expect(stageScratch.draft.mappings[0].triangles).toBe(38);
    expect(stageScratch.joinedVerdictBinding).toBeUndefined();

    // 4. Undo via POST /api/rebuild/undo restores `inspected` and invalidates the scratch build on /api/stage-parts.
    const undoRes = await req('/api/rebuild/undo', { method: 'POST', body: JSON.stringify({ from: job.id }) });
    expect(undoRes?.status).toBe(200);
    const undone = (await undoRes!.json()) as any;
    expect(undone.status).toBe('inspected');
    const staleScratchRes = await req('/api/stage-parts', { headers: { 'X-Review-Stage-Build': job.id } });
    expect(staleScratchRes?.status).toBe(409);
    const inspectedRes = await req('/api/stage-parts', { headers: { 'X-Review-Stage-Build': 'inspected' } });
    expect(inspectedRes?.status).toBe(200);
    expect(((await inspectedRes!.json()) as any).draft.mappings[0].triangles).toBe(40);
  } finally {
    ctx.stop();
  }

  // 5. Locked draft opened through createReviewRequestContext reports non-editable draft and refuses rebuilds.
  const projectPath = join(projectRoot, 'project.json');
  const projectBytes = await readFile(projectPath);
  try {
    const lockedDoc = JSON.parse(projectBytes.toString());
    lockedDoc.stage = 'rig-review';
    lockedDoc.signoffs = [{ stage: 'parts-review', by: 'reviewer', at: '2026-04-01T00:00:00.000Z' }];
    lockedDoc.reopens = [{ stage: 'rig-review', by: 'reviewer', at: '2026-04-02T00:00:00.000Z' }];
    await writeFile(projectPath, JSON.stringify(lockedDoc));
    const lockedOpen = await loadOpenPackage({
      input: f.input,
      project: { root: projectRoot, draftId: f.project.draftId },
    });
    if (lockedOpen.mode !== 'single' || !lockedOpen.joined?.draft) throw new Error('Expected locked draft');
    const lockedCtx = await createReviewRequestContext(lockedOpen.p, {
      joined: lockedOpen.joined,
      capability: cap,
      stateDir,
      cwd: root,
      bundle: new Blob(['// test']),
    });
    try {
      const lockedStatus = (await (
        await lockedCtx.handle(new Request(`${origin}/api/rebuild`), port, srv)
      )!.json()) as any;
      expect(lockedStatus.available).toBe(false);
      expect(lockedStatus.draft?.editable).toBe(false);
      expect(lockedStatus.reason).toStartWith('PARTS_VERDICT_READ_ONLY');
    } finally {
      lockedCtx.stop();
    }
  } finally {
    await writeFile(projectPath, projectBytes);
  }

  await f.assertFixture();
});
