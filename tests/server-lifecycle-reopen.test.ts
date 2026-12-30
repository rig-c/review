import { expect, test } from 'bun:test';
import { chmod, cp, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { LIVE_PATH } from '../src/live-lifecycle.ts';
import { loadOpenReview, openReview } from '../src/open.ts';
import { freshSession, saveSession, sessionFile } from '../src/session.ts';
import { lifecycleFixture, sha256 } from './helpers/server-lifecycle.ts';

const { makeTempRoot, openLiveSocket } = lifecycleFixture();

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
  const tab = await openLiveSocket(firstOrigin + LIVE_PATH, null);
  expect(await (await fetch(firstOrigin + '/api/session')).json()).toEqual(savedPayload);
  expect((await readdir(join(stateDir, 'open'))).filter(n => /^[a-f0-9]{64}\.json$/.test(n))).toHaveLength(1);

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
  const tab2 = await openLiveSocket(secondOrigin + LIVE_PATH, 'http://evil.test');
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
