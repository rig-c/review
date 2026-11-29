import { afterEach, expect, test } from 'bun:test';
import { constants } from 'node:fs';
import { copyFile, cp, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, truncate, utimes, writeFile } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { JOB_API_SCHEMA } from '../src/job-contract.ts';
import { jobHash } from '../src/job-api.ts';
import { captureJobRoot, prepareJobSource } from '../src/job-source.ts';
import { jobFixture, jobInputHashes, syntheticJobParts } from './helpers/job-api-fixture.ts';

const directories: string[] = [];
const fixtures: Awaited<ReturnType<typeof jobFixture>>[] = [];

afterEach(async () => {
  for (const f of fixtures.splice(0)) await f.close();
  for (const dir of directories.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function scratchWorkspace() {
  const scratch = await mkdtemp(join(realpathSync(tmpdir()), 'review-snapshot-clone-'));
  directories.push(scratch);
  const root = join(scratch, 'input');
  const stateRoot = join(scratch, 'state');
  await mkdir(root, { recursive: true });
  await mkdir(stateRoot, { recursive: true, mode: 0o700 });
  await cp(new URL('./fixtures/viewport-387/package', import.meta.url), join(root, 'out'), { recursive: true });
  await writeFile(join(root, 'record.json'), '{"syntheticPublication":1}\n');
  const recordHash = jobHash(await readFile(join(root, 'record.json')));
  const request = {
    schema: JOB_API_SCHEMA,
    jobId: '00000000-0000-4000-8000-000000001343',
    requestId: 'req-1343',
    verb: 'publish' as const,
    expectedGeneration: 0,
    idempotencyKey: 'key-1343',
    result: { path: 'out', selector: null },
    freeze: {
      kind: 'producer-held' as const,
      holdId: 'hold-1343',
      record: { path: 'record.json', sha256: recordHash },
    },
  };
  return { scratch, root, stateRoot, request };
}

test('#1343 plain-source snapshot cloning preserves identical content, seal hashes, isolation and in-memory branches', async () => {
  const f = await jobFixture();
  fixtures.push(f);
  await syntheticJobParts(f);
  await writeFile(join(f.root, 'declared-note.txt'), 'plain-source declared bytes\n');
  const noteSha = jobHash(await readFile(join(f.root, 'declared-note.txt')));
  f.setContext({
    ...f.getContext(),
    files: [{ path: 'declared-note.txt', sha256: noteSha }],
  });

  const copiedPaths: { source: string; mode?: number }[] = [];
  const request = await f.publishRequest('clone-with-parts');
  if (request.verb !== 'publish') throw new Error('Expected publish request');
  const retained = await prepareJobSource({
    root: captureJobRoot(f.root),
    stateRoot: f.state,
    fingerprint: 'f'.repeat(64),
    request,
    readPublished: async () => f.getContext(),
    partsEnumerator: f.partsEnumerator,
    copySnapshotFile: async (src, dest, mode) => {
      copiedPaths.push({ source: String(src), mode });
      await copyFile(src, dest, mode);
    },
  });

  // Plain-source files go through COPYFILE_FICLONE | COPYFILE_EXCL; parts.bytes stay in-memory.
  expect(copiedPaths.length).toBeGreaterThan(0);
  for (const call of copiedPaths) {
    expect(call.mode).toBe(constants.COPYFILE_FICLONE | constants.COPYFILE_EXCL);
    expect(call.source.endsWith('/out/parts.json')).toBe(false);
    expect(call.source.includes('/out/parts/')).toBe(false);
  }

  for (const seal of retained.seals) {
    const srcPath = join(f.root, seal.path);
    const dstPath = join(retained.snapshotRoot, seal.path);
    const [srcBytes, dstBytes, srcStat, dstStat] = await Promise.all([
      readFile(srcPath),
      readFile(dstPath),
      lstat(srcPath),
      lstat(dstPath),
    ]);
    expect(dstBytes).toEqual(srcBytes);
    expect(jobHash(dstBytes)).toBe(seal.sha256);
    expect(dstStat.ino).not.toBe(srcStat.ino);
    expect(dstStat.mode & 0o777).toBe(0o600);
  }

  // Mutating the live source afterwards leaves the cloned snapshot untouched.
  const originalManifest = await readFile(join(retained.snapshotRoot, 'out/review.json'));
  await writeFile(join(f.root, 'out/review.json'), '{"mutated":true}\n');
  expect(await readFile(join(retained.snapshotRoot, 'out/review.json'))).toEqual(originalManifest);
});

test('#1343 fallback to plain copy when clone is unsupported produces identical snapshot bytes and seals', async () => {
  const { root, stateRoot, request } = await scratchWorkspace();
  const cloned = await prepareJobSource({
    root: captureJobRoot(root),
    stateRoot,
    fingerprint: 'f'.repeat(64),
    request,
  });

  const modesByDest = new Map<string, number[]>();
  const fallbackStateRoot = join(dirname(stateRoot), 'state-fallback');
  await mkdir(fallbackStateRoot, { recursive: true, mode: 0o700 });
  const fallback = await prepareJobSource({
    root: captureJobRoot(root),
    stateRoot: fallbackStateRoot,
    fingerprint: 'f'.repeat(64),
    request,
    copySnapshotFile: async (src, dest, mode) => {
      const key = String(dest);
      const seen = modesByDest.get(key) ?? [];
      seen.push(mode ?? 0);
      modesByDest.set(key, seen);
      if ((mode ?? 0) & constants.COPYFILE_FICLONE) {
        throw Object.assign(new Error('clone unsupported on synthetic filesystem'), { code: 'ENOTSUP' });
      }
      await copyFile(src, dest, mode);
    },
  });

  expect(fallback.seals).toEqual(cloned.seals);
  expect(fallback.source).toEqual(cloned.source);
  expect(modesByDest.size).toBe(fallback.seals.length);
  for (const seen of modesByDest.values()) {
    expect(seen).toEqual([
      constants.COPYFILE_FICLONE | constants.COPYFILE_EXCL,
      constants.COPYFILE_EXCL,
    ]);
  }
  for (const seal of fallback.seals) {
    expect(await readFile(join(fallback.snapshotRoot, seal.path))).toEqual(
      await readFile(join(cloned.snapshotRoot, seal.path)),
    );
  }

  // Probe native filesystem support with COPYFILE_FICLONE_FORCE: whether native FICLONE succeeds (APFS)
  // or fails with ENOTSUP/EOPNOTSUPP/EXDEV/ENOSYS (such as ext4), default copyFile(COPYFILE_FICLONE) succeeds.
  const probeSrc = join(root, 'record.json');
  const probeDst = join(dirname(stateRoot), 'probe-force.json');
  let nativeForceCloneSupported = true;
  try {
    await copyFile(probeSrc, probeDst, constants.COPYFILE_FICLONE_FORCE | constants.COPYFILE_EXCL);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? '';
    expect(['ENOTSUP', 'EOPNOTSUPP', 'EXDEV', 'ENOSYS', 'EINVAL']).toContain(code);
    nativeForceCloneSupported = false;
  }
  if (!nativeForceCloneSupported) {
    // On a real non-cloning filesystem, `cloned` above already exercised Bun/OS native COPYFILE_FICLONE fallback.
    for (const seal of cloned.seals) {
      expect(jobHash(await readFile(join(cloned.snapshotRoot, seal.path)))).toBe(seal.sha256);
    }
  }
});

test('#1343 source move, clone hash drift, symlink escape and size limits still refuse and clean up snapshots', async () => {
  // 1. Source mtime/size/inode changes during copy -> JOB_SOURCE_MISMATCH.
  {
    const { root, stateRoot, request } = await scratchWorkspace();
    const targetFile = join(root, 'out/rigid.png');
    const future = new Date(Date.now() + 60_000);
    await expect(
      prepareJobSource({
        root: captureJobRoot(root),
        stateRoot,
        fingerprint: 'f'.repeat(64),
        request,
        copySnapshotFile: async (src, dest, mode) => {
          await copyFile(src, dest, mode);
          if (String(src) === targetFile) await utimes(targetFile, future, future);
        },
      }),
    ).rejects.toMatchObject({ code: 'JOB_SOURCE_MISMATCH' });
    expect(await readdir(join(stateRoot, 'snapshots'))).toEqual([]);
  }

  // 2. Hash mismatch refusals:
  //    - record moved before its clone -> JOB_RECORD_MOVED;
  //    - declared file moved before its clone -> JOB_SOURCE_MISMATCH;
  //    - clone bytes diverge from live O_NOFOLLOW readRegular(source) (even when expected is null) -> JOB_SOURCE_MISMATCH.
  {
    const { root, stateRoot, request } = await scratchWorkspace();
    const recordSrc = join(root, 'record.json');
    const originalRecord = await readFile(recordSrc);
    let mutatedRecord = false;
    await expect(
      prepareJobSource({
        root: captureJobRoot(root),
        stateRoot,
        fingerprint: 'f'.repeat(64),
        request,
        copySnapshotFile: async (src, dest, mode) => {
          if (!mutatedRecord && String(src) !== recordSrc) {
            mutatedRecord = true;
            await writeFile(recordSrc, '{"movedBeforeRecordClone":true}\n');
          }
          await copyFile(src, dest, mode);
        },
      }),
    ).rejects.toMatchObject({ code: 'JOB_RECORD_MOVED' });
    await writeFile(recordSrc, originalRecord);
    expect(await readdir(join(stateRoot, 'snapshots'))).toEqual([]);

    const extraPath = join(root, 'declared.txt');
    await writeFile(extraPath, 'expected-content\n');
    const declaredHash = jobHash('expected-content\n');
    await writeFile(extraPath, 'different-live-bytes\n');
    await expect(
      prepareJobSource({
        root: captureJobRoot(root),
        stateRoot,
        fingerprint: 'f'.repeat(64),
        request: { ...request, result: { path: 'out', selector: { kind: 'rig', version: 1 } } },
        readPublished: async () => ({
          selector: { kind: 'rig', version: 1 },
          plan: null,
          parts: null,
          subjects: [],
          partIds: [],
          files: [{ path: 'declared.txt', sha256: declaredHash }],
        }),
      }),
    ).rejects.toMatchObject({ code: 'JOB_SOURCE_MISMATCH' });
    expect(await readdir(join(stateRoot, 'snapshots'))).toEqual([]);

    const rigidSrc = join(root, 'out/rigid.png');
    await expect(
      prepareJobSource({
        root: captureJobRoot(root),
        stateRoot,
        fingerprint: 'f'.repeat(64),
        request,
        copySnapshotFile: async (src, dest, mode) => {
          await copyFile(src, dest, mode);
          if (String(src) === rigidSrc) await writeFile(dest, 'corrupted-unsealed-clone');
        },
      }),
    ).rejects.toMatchObject({ code: 'JOB_SOURCE_MISMATCH' });
    expect(await readdir(join(stateRoot, 'snapshots'))).toEqual([]);
  }

  // 3. Symlink leaf or symlink swap during copy is never accepted -> JOB_SOURCE_MISMATCH.
  {
    const { scratch, root, stateRoot, request } = await scratchWorkspace();
    const secret = join(scratch, 'outside-secret.txt');
    await writeFile(secret, 'outside secret');
    const before = await jobInputHashes(root);
    await symlink(secret, join(root, 'linked.txt'));
    let copyCalledForSymlink = false;
    await expect(
      prepareJobSource({
        root: captureJobRoot(root),
        stateRoot,
        fingerprint: 'f'.repeat(64),
        request: { ...request, result: { path: 'out', selector: { kind: 'rig', version: 1 } } },
        readPublished: async () => ({
          selector: { kind: 'rig', version: 1 },
          plan: null,
          parts: null,
          subjects: [],
          partIds: [],
          files: [{ path: 'linked.txt', sha256: jobHash('outside secret') }],
        }),
        copySnapshotFile: async (src, dest, mode) => {
          if (String(src).endsWith('linked.txt')) copyCalledForSymlink = true;
          await copyFile(src, dest, mode);
        },
      }),
    ).rejects.toMatchObject({ code: 'JOB_SOURCE_MISMATCH' });
    expect(copyCalledForSymlink).toBe(false);
    expect(await readdir(join(stateRoot, 'snapshots'))).toEqual([]);
    await rm(join(root, 'linked.txt'));
    expect(await jobInputHashes(root)).toEqual(before);

    // Swap regular file with symlink mid-copy -> refused and cleaned up.
    const swappable = join(root, 'swappable.txt');
    await writeFile(swappable, 'outside secret');
    await expect(
      prepareJobSource({
        root: captureJobRoot(root),
        stateRoot,
        fingerprint: 'f'.repeat(64),
        request: { ...request, result: { path: 'out', selector: { kind: 'rig', version: 1 } } },
        readPublished: async () => ({
          selector: { kind: 'rig', version: 1 },
          plan: null,
          parts: null,
          subjects: [],
          partIds: [],
          files: [{ path: 'swappable.txt', sha256: jobHash('outside secret') }],
        }),
        copySnapshotFile: async (src, dest, mode) => {
          await copyFile(src, dest, mode);
          if (String(src) === swappable) {
            await rename(swappable, swappable + '.orig');
            await symlink(secret, swappable);
          }
        },
      }),
    ).rejects.toMatchObject({ code: 'JOB_SOURCE_MISMATCH' });
    expect(await readdir(join(stateRoot, 'snapshots'))).toEqual([]);

    // Swap to outside symlink before copy and restore the exact original inode before post-copy lstat:
    // (a) leaf rename aside -> symlink -> copy -> rename back;
    // (b) parent-dir rename aside -> symlink -> copy -> rename back (preserves exact leaf dev/ino/size/mtimeMs/ctimeMs on APFS).
    const leafTarget = join(root, 'out/rigid.png');
    for (const modeName of ['leaf-restore', 'dir-restore'] as const) {
      let postCopyExecuted = false;
      await expect(
        prepareJobSource({
          root: captureJobRoot(root),
          stateRoot,
          fingerprint: 'f'.repeat(64),
          request,
          afterDirectorySync: () => {
            postCopyExecuted = true;
          },
          copySnapshotFile: async (src, dest, copyMode) => {
            if (String(src) === leafTarget) {
              if (modeName === 'leaf-restore') {
                await rename(leafTarget, leafTarget + '.aside');
                await symlink(secret, leafTarget);
                await copyFile(src, dest, copyMode);
                await rm(leafTarget);
                await rename(leafTarget + '.aside', leafTarget);
              } else {
                const outDir = join(root, 'out');
                const asideDir = join(root, 'out.aside');
                await rename(outDir, asideDir);
                await mkdir(outDir);
                await symlink(secret, leafTarget);
                await copyFile(src, dest, copyMode);
                await rm(outDir, { recursive: true, force: true });
                await rename(asideDir, outDir);
              }
              return;
            }
            await copyFile(src, dest, copyMode);
          },
        }),
      ).rejects.toMatchObject({ code: 'JOB_SOURCE_MISMATCH' });
      expect(postCopyExecuted).toBe(false);
      expect(await readdir(join(stateRoot, 'snapshots'))).toEqual([]);
    }
  }

  // 4. Oversized plain-source file (> 64 MiB maxFileBytes) refuses before copying.
  {
    const { root, stateRoot, request } = await scratchWorkspace();
    const oversized = join(root, 'oversized.bin');
    await writeFile(oversized, '');
    await truncate(oversized, 64 * 1024 * 1024 + 1);
    let copiedOversized = false;
    await expect(
      prepareJobSource({
        root: captureJobRoot(root),
        stateRoot,
        fingerprint: 'f'.repeat(64),
        request: { ...request, result: { path: 'out', selector: { kind: 'rig', version: 1 } } },
        readPublished: async () => ({
          selector: { kind: 'rig', version: 1 },
          plan: null,
          parts: null,
          subjects: [],
          partIds: [],
          files: [{ path: 'oversized.bin', sha256: 'a'.repeat(64) }],
        }),
        copySnapshotFile: async (src, dest, mode) => {
          if (String(src) === oversized) copiedOversized = true;
          await copyFile(src, dest, mode);
        },
      }),
    ).rejects.toMatchObject({ code: 'JOB_SOURCE_MISMATCH' });
    expect(copiedOversized).toBe(false);
    expect(await readdir(join(stateRoot, 'snapshots'))).toEqual([]);
  }
});
