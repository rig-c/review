import { afterEach } from 'bun:test';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { running } from '../../src/open.ts';

export const sha256 = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');

export async function waitForConnections(getActual: () => number, expected: number, timeoutMs = 2_000): Promise<number> {
  const deadline = performance.now() + timeoutMs;
  while (performance.now() < deadline) {
    if (getActual() === expected) return expected;
    await Bun.sleep(15);
  }
  return getActual();
}

// Each suite owns its registrations and resources, even when Bun caches this module.
export function lifecycleFixture() {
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

  return { roots, subprocs, activeServers, makeTempRoot, openLiveSocket };
}
