import { expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadReview } from '../src/manifest.ts';
import { startServer } from '../src/server.ts';
import { type AnimationJobView } from '../web/rebuild-client.ts';
import { sha256 } from './helpers/animation-ops-fixture.ts';
import { createAnimationApplyFixture, installStandinProducer } from './helpers/animation-apply-fixture.ts';

test('an animations_from alias inside the package applies to its canonical handoff file', async () => {
  const root = mkdtempSync(join(tmpdir(), 'review-anim-alias-'));
  try {
    installStandinProducer(root);
    const { pkgDir, animationsFromHash, demoAnimText } = createAnimationApplyFixture(root, 'pkg');
    symlinkSync('animations.json', join(pkgDir, 'alias.json'));
    const configText = JSON.stringify({ key: 'demo', motion: { animations_from: 'alias.json' }, meshes: {} }, null, 2) + '\n';
    writeFileSync(join(pkgDir, 'config.json'), configText);

    const pkg = await loadReview(pkgDir);
    const server = await startServer(pkg, { port: 0, stateDir: join(root, 'state'), cwd: root });
    const base = `http://127.0.0.1:${server.port}`;
    try {
      const res = await fetch(`${base}/api/rebuild`, {
        method: 'POST',
        headers: { Origin: base, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          animation: {
            configHash: sha256(configText),
            animationsFromHash,
            ops: [{ op: 'set_key_time', animation: 'tilt', track: 0, key: 1, time: 0.42 }],
          },
        }),
      });
      let job = (await res.json()) as AnimationJobView;
      for (let i = 0; job.status === 'running' && i < 200; i++) {
        await Bun.sleep(20);
        job = (await (await fetch(`${base}/api/rebuild/${job.id}`, { headers: { Origin: base } })).json()) as AnimationJobView;
      }
      expect((job as unknown as { error?: string }).error).toBeUndefined();
      expect(job.status).toBe('built');
      expect(job.request.animationsFrom.path).toBe('animations.json');
      expect(readFileSync(join(pkgDir, 'animations.json'), 'utf8')).toBe(demoAnimText);
    } finally {
      server.stop();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
