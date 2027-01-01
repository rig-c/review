import { expect } from 'bun:test';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AnimationSourceOp } from '../../src/animation-ops.ts';
import { loadCompare } from '../../src/compare.ts';
import { startCompareServer } from '../../src/compare-server.ts';
import type { AnimationJobView } from '../../web/rebuild-client.ts';
import { createAnimationApplyFixture, treeSha256 } from './animation-apply-fixture.ts';

export async function verifyCompareIsolation(root: string) {
  // 6. Compare mode (/api/compare/a/rebuild) runs on side A and leaves side B untouched
  const sideA = createAnimationApplyFixture(root, 'cmp-a');
  const sideB = createAnimationApplyFixture(root, 'cmp-b');
  const refVideo = join(root, 'ref.mp4');
  writeFileSync(refVideo, 'mp4');
  const cmpState = join(root, 'cmp-state');
  const beforeATree = treeSha256(sideA.pkgDir);
  const beforeBTree = treeSha256(sideB.pkgDir);

  const cmpPkg = await loadCompare({
    a: sideA.pkgDir,
    b: sideB.pkgDir,
    reference: refVideo,
    animation: 'tilt',
  });
  const cmpServer = await startCompareServer(cmpPkg, { port: 0, stateDir: cmpState, cwd: root });
  const cmpBase = `http://127.0.0.1:${cmpServer.port}`;
  try {
    const cmpApi = async <T = any>(path: string, body?: unknown): Promise<T> => {
      const res = await fetch(`${cmpBase}${path}`, {
        method: body !== undefined ? 'POST' : 'GET',
        headers: { Origin: cmpBase, 'Content-Type': 'application/json' },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      return (await res.json()) as T;
    };
    const opA: AnimationSourceOp = { op: 'set_key_time', animation: 'tilt', track: 0, key: 1, time: 0.42 };
    let jobA = await cmpApi<AnimationJobView>('/api/compare/a/rebuild', {
      animation: {
        configHash: sideA.configHash,
        animationsFromHash: sideA.animationsFromHash,
        ops: [opA],
      },
    });
    for (let i = 0; jobA.status === 'running' && i < 200; i++) {
      await Bun.sleep(20);
      jobA = await cmpApi<AnimationJobView>(`/api/compare/a/rebuild/${jobA.id}`);
    }
    expect(jobA.status).toBe('built');
    expect(jobA.build!.modelUrl).toStartWith(`/compare-rebuild/a/${jobA.id}/`);

    const histA = await cmpApi<{ depth: number }>('/api/compare/a/rebuild/history');
    const histB = await cmpApi<{ depth: number }>('/api/compare/b/rebuild/history');
    expect(histA.depth).toBe(1);
    expect(histB.depth).toBe(0);
    expect(existsSync(join(cmpState, 'compare', 'b'))).toBe(false);

    const undoA = await cmpApi<{ status: string }>('/api/compare/a/rebuild/undo', { from: jobA.id });
    expect(undoA.status).toBe('inspected');

    // Side B (/api/compare/b/rebuild) also runs independently and leaves Side A's history and files untouched
    const opB: AnimationSourceOp = { op: 'set_key_value', animation: 'tilt', track: 0, key: 1, value: [24] };
    let jobB = await cmpApi<AnimationJobView>('/api/compare/b/rebuild', {
      animation: {
        configHash: sideB.configHash,
        animationsFromHash: sideB.animationsFromHash,
        ops: [opB],
      },
    });
    for (let i = 0; jobB.status === 'running' && i < 200; i++) {
      await Bun.sleep(20);
      jobB = await cmpApi<AnimationJobView>(`/api/compare/b/rebuild/${jobB.id}`);
    }
    expect(jobB.status).toBe('built');
    expect(jobB.build!.modelUrl).toStartWith(`/compare-rebuild/b/${jobB.id}/`);
    const histAAfterB = await cmpApi<{ depth: number }>('/api/compare/a/rebuild/history');
    const histBAfterB = await cmpApi<{ depth: number }>('/api/compare/b/rebuild/history');
    expect(histAAfterB.depth).toBe(0);
    expect(histBAfterB.depth).toBe(1);
    const undoB = await cmpApi<{ status: string }>('/api/compare/b/rebuild/undo', { from: jobB.id });
    expect(undoB.status).toBe('inspected');
    expect(treeSha256(sideA.pkgDir)).toBe(beforeATree);
    expect(treeSha256(sideB.pkgDir)).toBe(beforeBTree);
  } finally {
    cmpServer.stop();
  }
}
