import { join } from 'node:path';
import { launchChrome } from './software-capture.ts';
import { findBrowserBinary } from '../parts-explorer-browser.ts';

export interface CdpBrowser {
  bin: string;
  proc: Bun.Subprocess;
  send(method: string, params?: Record<string, unknown>, sessionId?: string): Promise<unknown>;
  openTab(url: string, readySelector: string, timeoutMs?: number): Promise<{ targetId: string; sessionId: string; elapsedMs: number }>;
  evaluate<T>(sessionId: string, expression: string): Promise<T>;
  closeTab(targetId: string): Promise<void>;
  killHard(): Promise<void>;
  close(): Promise<void>;
}

// jscpd:ignore-start -- multi-tab CdpBrowser exposes raw proc/killHard for socket-drop lifecycle testing while sharing SwiftShader launch flags
export async function launchCdpBrowser(profileDir: string): Promise<CdpBrowser> {
  const bin = findBrowserBinary();
  const isHeadlessShell = bin.includes('headless');
  const childEnv: Record<string, string | undefined> = {
    ...process.env,
    DBUS_SESSION_BUS_ADDRESS: '/dev/null',
    DBUS_SYSTEM_BUS_ADDRESS: '/dev/null',
  };
  delete childEnv.DISPLAY;
  delete childEnv.WAYLAND_DISPLAY;
  const chrome = await launchChrome(
    [
      bin,
      isHeadlessShell ? '--headless' : '--headless=new',
      '--ozone-platform=headless',
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--in-process-gpu',
      '--use-gl=angle',
      '--use-angle=swiftshader-webgl',
      '--enable-unsafe-swiftshader',
      '--ignore-gpu-blocklist',
      `--user-data-dir=${profileDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--autoplay-policy=no-user-gesture-required',
      '--mute-audio',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
    ],
    {
      env: childEnv,
    },
  );
  // jscpd:ignore-end

  try {
    const { proc, endpoint: wsUrl } = chrome;

    const ws = new WebSocket(wsUrl);
    await new Promise<void>((resolve, reject) => {
      ws.onopen = () => resolve();
      ws.onerror = err => reject(err);
    });

    let nextId = 1;
    const pending = new Map<number, { method: string; resolve: (val: unknown) => void; reject: (err: Error) => void }>();
    ws.onmessage = event => {
      const msg = JSON.parse(String(event.data));
      if (typeof msg.id === 'number') {
        const entry = pending.get(msg.id);
        if (entry) {
          pending.delete(msg.id);
          if (msg.error) entry.reject(new Error(`${entry.method}: ${msg.error.message || JSON.stringify(msg.error)}`));
          else entry.resolve(msg.result);
        }
      }
    };
    ws.onclose = () => {
      for (const entry of pending.values()) {
        entry.reject(new Error(`WebSocket closed during ${entry.method}`));
      }
      pending.clear();
    };

    const send = (method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<unknown> =>
      new Promise((resolve, reject) => {
        const id = nextId++;
        pending.set(id, { method, resolve, reject });
        ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
      });

    const evaluate = async <T>(sessionId: string, expression: string): Promise<T> => {
      const res = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId) as {exceptionDetails?: {text?: string}; result?: {value?: unknown}};
      if (res?.exceptionDetails) {
        throw new Error(`Evaluate error: ${res.exceptionDetails.text || JSON.stringify(res.exceptionDetails)}`);
      }
      return res?.result?.value as T;
    };

    const openTab = async (
      url: string,
      readySelector: string,
      timeoutMs = 6_000,
    ): Promise<{ targetId: string; sessionId: string; elapsedMs: number }> => {
      const startAt = performance.now();
      const { targetId } = await send('Target.createTarget', { url }) as {targetId: string};
      const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true }) as {sessionId: string};
      await send('Page.enable', {}, sessionId);
      await send('Runtime.enable', {}, sessionId);
      const deadline = startAt + timeoutMs;
      while (performance.now() < deadline) {
        const ok = await evaluate<boolean>(
          sessionId,
          `document.readyState === 'complete' && Boolean(document.querySelector(${JSON.stringify(readySelector)}))`,
        ).catch(() => false);
        if (ok) {
          return { targetId, sessionId, elapsedMs: r2(performance.now() - startAt) };
        }
        await Bun.sleep(25);
      }
      throw new Error(`Timed out waiting for ${readySelector} on ${url}`);
    };

    const closeTab = async (targetId: string): Promise<void> => {
      await send('Target.closeTarget', { targetId });
    };

    const killHard = async (): Promise<void> => {
      try {
        ws.close();
      } catch {}
      if (process.platform !== 'win32') {
        try {
          Bun.spawnSync(['pkill', '-9', '-P', String(proc.pid)]);
        } catch {}
      }
      try {
        proc.kill(9);
      } catch {}
      await proc.exited.catch(() => {});
    };

    return {
      bin,
      proc,
      send,
      openTab,
      evaluate,
      closeTab,
      killHard,
      close: killHard,
    };
  } catch (error) {
    await chrome.close();
    throw error;
  }
}

export const r2 = (n: number) => Math.round(n * 100) / 100;

export async function isPortListening(port: number): Promise<boolean> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(250) });
    await res.body?.cancel().catch(() => {});
    return true;
  } catch {
    return false;
  }
}

interface SpawnedReviewServer {
  proc: Bun.Subprocess<'pipe', 'pipe', 'pipe'>;
  port: number;
  url: string;
  getConnections(): Promise<number>;
  waitForConnections(expected: number, timeoutMs?: number): Promise<number>;
  dropSockets(): Promise<number>;
  waitForExit(timeoutMs: number): Promise<{ exitCode: number | null; stdout: string; exitLine: string | null }>;
  kill(): Promise<void>;
}

export async function spawnServerProcess(options: {
  mode: 'single' | 'compare';
  pkgA: string;
  pkgB: string;
  ref: string;
  stateDir: string;
  graceMs: number;
  unopenedTimeoutMs: number;
}): Promise<SpawnedReviewServer> {
  const bootstrap =
    options.mode === 'single'
      ? `
        import { loadReview } from './src/manifest.ts';
        import { startServer } from './src/server.ts';
        const p = await loadReview(${JSON.stringify(options.pkgA)});
        const s = await startServer(p, {
          port: 0,
          stateDir: ${JSON.stringify(options.stateDir)},
          graceMs: ${options.graceMs},
          unopenedTimeoutMs: ${options.unopenedTimeoutMs},
          exitOnClose: true,
        });
      `
      : `
        import { loadCompare } from './src/compare.ts';
        import { startCompareServer } from './src/compare-server.ts';
        const p = await loadCompare({
          a: ${JSON.stringify(options.pkgA)},
          b: ${JSON.stringify(options.pkgB)},
          reference: ${JSON.stringify(options.ref)},
          animation: 'inspect',
        });
        const s = await startCompareServer(p, {
          port: 0,
          stateDir: ${JSON.stringify(options.stateDir)},
          graceMs: ${options.graceMs},
          unopenedTimeoutMs: ${options.unopenedTimeoutMs},
          exitOnClose: true,
        });
      `;

  const script = `
    ${bootstrap}
    console.log('READY port=' + s.port);
    setInterval(() => console.log('CONN=' + s.live.connections), 25).unref();
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', chunk => {
      if (String(chunk).includes('DROP')) {
        const dropped = s.live.dropSockets();
        console.log('DROPPED=' + dropped + ' CONN=' + s.live.connections);
      }
    });
  `;

  const proc = Bun.spawn([process.execPath, '-e', script], {
    cwd: join(import.meta.dir, '../..'),
    stdin: 'pipe',
    stdout: 'pipe',
    stderr: 'pipe',
  });

  const reader = proc.stdout.getReader();
  const decoder = new TextDecoder();
  let stdout = '';
  let lastConnections = 0;
  let droppedRecords = 0;
  let lastDroppedCount = 0;
  let streamDone = false;

  const pump = (async () => {
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        stdout += decoder.decode(value, { stream: true });
        const matches = [...stdout.matchAll(/CONN=(\d+)/g)];
        if (matches.length > 0) {
          lastConnections = Number(matches[matches.length - 1]![1]);
        }
        const dropMatches = [...stdout.matchAll(/DROPPED=(\d+)/g)];
        if (dropMatches.length > droppedRecords) {
          droppedRecords = dropMatches.length;
          lastDroppedCount = Number(dropMatches[dropMatches.length - 1]![1]);
        }
      }
    } catch {}
    streamDone = true;
  })();

  for (let i = 0; i < 300; i++) {
    const m = /READY port=(\d+)/.exec(stdout);
    if (m) {
      const port = Number(m[1]);
      return {
        proc,
        port,
        url: `http://127.0.0.1:${port}/`,
        async getConnections() {
          await Bun.sleep(40);
          return lastConnections;
        },
        async waitForConnections(expected: number, timeoutMs = 5_000) {
          const deadline = performance.now() + timeoutMs;
          while (performance.now() < deadline) {
            if (lastConnections === expected) return lastConnections;
            await Bun.sleep(20);
          }
          return lastConnections;
        },
        async dropSockets() {
          const prev = droppedRecords;
          proc.stdin.write('DROP\n');
          proc.stdin.flush();
          const deadline = performance.now() + 2_000;
          while (performance.now() < deadline) {
            if (droppedRecords > prev) return lastDroppedCount;
            await Bun.sleep(15);
          }
          return lastDroppedCount;
        },
        async waitForExit(timeoutMs: number) {
          const code = await Promise.race([
            proc.exited,
            Bun.sleep(timeoutMs).then(() => null),
          ]);
          if (code !== null) {
            await pump;
          }
          const lines = stdout
            .split(/\r?\n/)
            .map(l => l.trim())
            .filter(l => l.startsWith('review'));
          return {
            exitCode: code,
            stdout,
            exitLine: lines[lines.length - 1] ?? null,
          };
        },
        async kill() {
          if (!streamDone) {
            try {
              proc.kill('SIGTERM');
            } catch {}
            await proc.exited.catch(() => {});
          }
        },
      };
    }
    await Bun.sleep(25);
  }
  await proc.kill('SIGTERM');
  throw new Error(`Server failed to become ready: ${stdout}`);
}
