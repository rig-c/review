import { expect, test } from 'bun:test';
import { cp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { loadCompare } from '../src/compare.ts';
import { startCompareServer } from '../src/compare-server.ts';
import { LIVE_PATH } from '../src/live-lifecycle.ts';
import { loadReview } from '../src/manifest.ts';
import { loadOpenPackage, openReview } from '../src/open.ts';
import { startPartsServer } from '../src/parts-server.ts';
import { loadPartsView } from '../src/parts-view.ts';
import { startServer, type ReviewServerOptions } from '../src/server.ts';
import { LOCAL_COMMENTS_ROUTE } from '../src/local-comments.ts';
import { connectLiveWindow } from '../web/live-connection.ts';
import { interviewOpenFixture } from './helpers/interview-open-fixture.ts';
import { writePartsPackage } from './helpers/parts-package.ts';
import { lifecycleFixture, waitForConnections } from './helpers/server-lifecycle.ts';

const { activeServers, makeTempRoot, openLiveSocket } = lifecycleFixture();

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

test('direct live sockets accept any Origin and run close hooks after the last socket', async () => {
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
    const withCloseHook = await start({ ...options, onClose: () => writeFile(marker, 'closed') });
    activeServers.push(withCloseHook);
    const hookUrl = `http://127.0.0.1:${withCloseHook.port}${LIVE_PATH}`;
    const noOrigin = await openLiveSocket(hookUrl, null);
    const foreignOrigin = await openLiveSocket(hookUrl, 'http://evil.test');
    expect(noOrigin.firstMessage, name).toBe('live');
    expect(foreignOrigin.firstMessage, name).toBe('live');
    expect(withCloseHook.live.connections, name).toBe(2);
    noOrigin.abort();
    expect(await Bun.file(marker).exists(), name).toBe(false);
    foreignOrigin.abort();
    expect((await withCloseHook.live.exited)?.reason, name).toBe('last-window-closed');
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
