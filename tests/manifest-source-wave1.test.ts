import { expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { cp, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  admitPreviousBuild,
  loadJobReview,
  loadReview,
  parseManifest,
  parsePanelComposition,
  readCandidateSealedBytes,
  readPreviousBuildFile,
  reviewProducerStarts,
} from '../src/manifest.ts';
import { prepareJobSource } from '../src/job-source-package.ts';
import { captureJobRoot } from '../src/job-source-files.ts';
import { JOB_PREVIOUS_BUILD_SCHEMA } from '../src/job-contract.ts';
import { DIRECTION_MAX_BYTES } from '../src/direction-inspection.ts';
import { installSceneFixture } from './helpers/scene-inspection-fixture.ts';

function sha256(bytes: string | Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

async function withTempDir(run: (root: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'manifest-wave1-'));
  try {
    await run(await realpath(dir));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('manifest facade preserves key runtime exports and parsePanelComposition identity', () => {
  expect(typeof loadReview).toBe('function');
  expect(typeof loadJobReview).toBe('function');
  expect(typeof parseManifest).toBe('function');
  expect(typeof admitPreviousBuild).toBe('function');
  expect(typeof readPreviousBuildFile).toBe('function');
  expect(typeof readCandidateSealedBytes).toBe('function');
  expect(typeof reviewProducerStarts).toBe('function');
  expect(typeof parsePanelComposition).toBe('function');
  expect(typeof prepareJobSource).toBe('function');
});

test('admitPreviousBuild refuses duplicate declared pages hiding a missing runtime page', async () => {
  await withTempDir(async root => {
    const modelBytes = JSON.stringify({
      spec: 'rigc-compiled/3',
      pages: [{ name: 'a.png' }, { name: 'b.png' }],
      animations: [{ name: 'idle', duration: 1 }],
    });
    const atlasBytes = 'atlas';
    const pageA = new Uint8Array([1, 2, 3]);
    const pageB = new Uint8Array([4, 5, 6]);
    await writeFile(join(root, 'prior.model.json'), modelBytes);
    await writeFile(join(root, 'prior.atlas'), atlasBytes);
    await writeFile(join(root, 'a.png'), pageA);
    await writeFile(join(root, 'b.png'), pageB);

    const model = { path: 'prior.model.json', sha256: sha256(modelBytes) };
    const atlas = { path: 'prior.atlas', sha256: sha256(atlasBytes) };
    const fileA = { path: 'a.png', sha256: sha256(pageA) };
    const fileB = { path: 'b.png', sha256: sha256(pageB) };

    expect(() =>
      admitPreviousBuild(root, {
        schema: JOB_PREVIOUS_BUILD_SCHEMA,
        label: 'Prior',
        currentLabel: 'Current',
        model,
        atlas,
        pages: [fileA, fileA],
        clipMap: {},
      }),
    ).toThrow('JOB_PREVIOUS_BUILD_INVALID');

    expect(() =>
      admitPreviousBuild(root, {
        schema: JOB_PREVIOUS_BUILD_SCHEMA,
        label: 'Prior',
        currentLabel: 'Current',
        model,
        atlas,
        pages: [fileA, fileB],
        clipMap: {},
      }),
    ).not.toThrow();
  });
});

test('admitPreviousBuild refuses duplicate model/atlas/page closure paths', async () => {
  await withTempDir(async root => {
    const modelBytes = JSON.stringify({
      spec: 'rigc-compiled/3',
      pages: [{ name: 'prior.atlas' }],
      animations: [{ name: 'idle', duration: 1 }],
    });
    const atlasBytes = 'atlas';
    await writeFile(join(root, 'prior.model.json'), modelBytes);
    await writeFile(join(root, 'prior.atlas'), atlasBytes);

    const model = { path: 'prior.model.json', sha256: sha256(modelBytes) };
    const atlas = { path: 'prior.atlas', sha256: sha256(atlasBytes) };

    expect(() =>
      admitPreviousBuild(root, {
        schema: JOB_PREVIOUS_BUILD_SCHEMA,
        label: 'Prior',
        currentLabel: 'Current',
        model,
        atlas,
        pages: [atlas],
        clipMap: {},
      }),
    ).toThrow('duplicate asset in closure');
  });
});

test('readPreviousBuildFile refuses negative, non-integer, and overflowing bytesRead', async () => {
  await withTempDir(async root => {
    const data = Buffer.from('ok');
    await writeFile(join(root, 'a.bin'), data);
    const file = { path: 'a.bin', sha256: sha256(data) };

    expect(() => readPreviousBuildFile(root, file, -1)).toThrow('JOB_PREVIOUS_BUILD_INVALID');
    expect(() => readPreviousBuildFile(root, file, 1.5)).toThrow('JOB_PREVIOUS_BUILD_INVALID');
    expect(() => readPreviousBuildFile(root, file, Number.NaN)).toThrow('JOB_PREVIOUS_BUILD_INVALID');
    expect(() => readPreviousBuildFile(root, file, Number.POSITIVE_INFINITY)).toThrow('JOB_PREVIOUS_BUILD_INVALID');
    expect(() => readPreviousBuildFile(root, file, 64 * 1024 * 1024)).toThrow('JOB_PREVIOUS_BUILD_INVALID');
    expect(readPreviousBuildFile(root, file, 0)).toEqual(data);
  });
});

test('scene admission refuses oversized direction before JSON parsing', async () => {
  await withTempDir(async root => {
    await cp(new URL('./fixtures/viewport-387/package', import.meta.url), root, { recursive: true });
    await installSceneFixture(root);
    await writeFile(join(root, 'direction.json'), ' '.repeat(DIRECTION_MAX_BYTES + 1) + '{}');
    await expect(loadReview(root, { handoff: false })).rejects.toThrow('DIRECTION_SIZE: direction exceeds 256 KiB');
  });
});

test('scene admission refuses invalid UTF-8 bytes in direction and scene manifests', async () => {
  await withTempDir(async root => {
    await cp(new URL('./fixtures/viewport-387/package', import.meta.url), root, { recursive: true });
    await installSceneFixture(root);
    const invalidUtf8 = new Uint8Array([0x7b, 0xff, 0x7d]);
    await writeFile(join(root, 'direction.json'), invalidUtf8);
    await expect(loadReview(root, { handoff: false })).rejects.toThrow('SCENE_SOURCE_MISMATCH: direction.json');
  });

  await withTempDir(async root => {
    await cp(new URL('./fixtures/viewport-387/package', import.meta.url), root, { recursive: true });
    await installSceneFixture(root);
    const invalidUtf8 = new Uint8Array([0x7b, 0xff, 0x7d]);
    await writeFile(join(root, 'scene.json'), invalidUtf8);
    await expect(loadReview(root, { handoff: false })).rejects.toThrow('SCENE_SOURCE_MISMATCH: scene.json');
  });
});

test('prepareJobSource refuses sparse plan step arrays and candidate requests carrying a record', async () => {
  await withTempDir(async root => {
    const stateRoot = join(root, 'state');
    const pkgRoot = join(root, 'pkg');
    const { mkdir } = await import('node:fs/promises');
    await mkdir(pkgRoot);
    await mkdir(stateRoot);
    const manifestBytes = JSON.stringify({ schema: 'rig-review/1', id: 'w1', title: 'W1', revision: 'v1' });
    await writeFile(join(pkgRoot, 'review.json'), manifestBytes);
    const recordBytes = JSON.stringify({ ok: true });
    await writeFile(join(pkgRoot, 'record.json'), recordBytes);

    const sparseSteps: { id: string; hash: string }[] = [];
    sparseSteps.length = 1;
    await expect(
      prepareJobSource({
        root: captureJobRoot(pkgRoot),
        stateRoot,
        fingerprint: 'a'.repeat(64),
        request: {
          schema: 'rig-review/job-api@2',
          jobId: 'job-1',
          requestId: 'req-1',
          verb: 'publish',
          expectedGeneration: 0,
          idempotencyKey: 'idem-1',
          freeze: { kind: 'producer-held', holdId: 'hold-1', record: { path: 'record.json', sha256: sha256(recordBytes) } },
          result: { path: 'review.json', selector: null },
        },
        readPublished: async () => ({
          selector: null,
          plan: { steps: sparseSteps },
          parts: null,
          subjects: [],
          partIds: [],
          files: [],
        }),
      }),
    ).rejects.toThrow('JOB_SOURCE_MISMATCH');

    await expect(
      prepareJobSource({
        root: captureJobRoot(pkgRoot),
        stateRoot,
        fingerprint: 'a'.repeat(64),
        request: {
          schema: 'rig-review/job-api@2',
          jobId: 'job-2',
          requestId: 'req-2',
          verb: 'publish',
          expectedGeneration: 0,
          idempotencyKey: 'idem-2',
          freeze: { kind: 'producer-held', holdId: 'hold-2', record: { path: 'record.json', sha256: sha256(recordBytes) } },
          result: {
            path: 'review.json',
            selector: {
              kind: 'candidate',
              setSha256: 'b'.repeat(64),
              askId: 'ask-1',
              optionId: 'opt-1',
              receipt: { path: 'receipt.json', sha256: 'c'.repeat(64) },
            },
          },
        },
      }),
    ).rejects.toThrow('JOB_SOURCE_MISMATCH');
  });
});
