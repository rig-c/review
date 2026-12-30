import { constants, lstatSync, readdirSync, realpathSync, type Stats } from 'node:fs';
import { copyFile, mkdir, rm } from 'node:fs/promises';
import { dirname, join, posix } from 'node:path';
import { jobHash } from './job-api-common.ts';
import type { JobFileIdentity } from './job-contract.ts';
import type { JobSnapshotOwner } from './job-store.ts';
import { JobError, jobPath, jobSha } from './job-validation.ts';
import { sourceBytes } from './job-source-files.ts';
import type { JobRetainedSourceV3 } from './job-source-types.ts';

/** Private preservation identity. Keep the supplied seal order and fixed keys. */
export function jobSnapshotHash(seals: readonly JobFileIdentity[]): string {
  return jobHash(JSON.stringify(seals.map(({path, sha256}) => ({path, sha256}))));
}

export async function removeOwnedJobSnapshot(stateRoot: string,
  snapshot: Pick<JobSnapshotOwner, 'snapshotRoot' | 'dev' | 'ino'>): Promise<void> {
  const parent = join(stateRoot, 'snapshots'), path = snapshot.snapshotRoot;
  if (dirname(path) !== parent || !/^[a-f0-9-]{36}$/.test(posix.basename(path))) {
    throw new JobError('JOB_SOURCE_UNRETAINABLE', 'Snapshot ownership path differs');
  }
  let info: Stats;
  try { info = lstatSync(path); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; throw error; }
  if (!info.isDirectory() || info.dev !== snapshot.dev || info.ino !== snapshot.ino || (info.mode & 0o077) !== 0 ||
      typeof process.getuid === 'function' && info.uid !== process.getuid()) {
    throw new JobError('JOB_SOURCE_UNRETAINABLE', 'Snapshot ownership differs');
  }
  if (realpathSync(parent) !== parent) throw new JobError('JOB_SOURCE_UNRETAINABLE', 'Snapshot ownership differs');
  try {
    if (realpathSync(path) !== path) throw new JobError('JOB_SOURCE_UNRETAINABLE', 'Snapshot ownership differs');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    // A dangling replacement still exists and must refuse. Only absence drains.
    try { lstatSync(path); }
    catch (missing) {if ((missing as NodeJS.ErrnoException).code === 'ENOENT') return; throw missing;}
    throw new JobError('JOB_SOURCE_UNRETAINABLE', 'Snapshot ownership differs');
  }
  await rm(path, {recursive: true, force: true});
}

export function assertRetainedSnapshotRoot(
  snapshotRoot: string,
  snapshotIdentity: JobRetainedSourceV3['snapshotIdentity'],
  refusalCode: 'JOB_SOURCE_UNRETAINABLE' | 'JOB_ACT_SOURCE_STALE' = 'JOB_SOURCE_UNRETAINABLE',
): void {
  try {
    const rootInfo = lstatSync(snapshotRoot);
    if (!rootInfo.isDirectory() || realpathSync(snapshotRoot) !== snapshotRoot || (rootInfo.mode & 0o077) !== 0) {
      throw new Error('Invalid snapshot directory');
    }
    if (snapshotIdentity && (rootInfo.dev !== snapshotIdentity.dev || rootInfo.ino !== snapshotIdentity.ino)) {
      throw new Error('Snapshot directory identity changed');
    }
  } catch {
    throw new JobError(refusalCode);
  }
}

export function assertRetainedSnapshotIntact(
  snapshotRoot: string,
  seals: readonly JobFileIdentity[],
  snapshotIdentity?: { readonly dev: number; readonly ino: number },
  refusalCode: 'JOB_SOURCE_UNRETAINABLE' | 'JOB_ACT_SOURCE_STALE' = 'JOB_SOURCE_UNRETAINABLE',
): void {
  assertRetainedSnapshotRoot(snapshotRoot, snapshotIdentity, refusalCode);
  const expectedFiles = new Map<string, string>();
  for (const seal of seals) {
    let normalizedPath: string;
    let normalizedSha: string;
    try {
      normalizedPath = jobPath(seal.path);
      normalizedSha = jobSha(seal.sha256);
    } catch {
      throw new JobError(refusalCode);
    }
    if (expectedFiles.has(normalizedPath)) throw new JobError(refusalCode);
    expectedFiles.set(normalizedPath, normalizedSha);
  }
  assertRetainedSnapshotLayout(snapshotRoot, expectedFiles.keys(), [], () => new JobError(refusalCode));
  for (const [path, sha256] of expectedFiles) {
    try { if (jobHash(sourceBytes(snapshotRoot, path)) === sha256) continue; }
    catch { /* Use the caller's snapshot refusal. */ }
    throw new JobError(refusalCode);
  }
}

/** An exact file and directory inventory, shared by job and standalone retained snapshots. */
export function assertRetainedSnapshotLayout(snapshotRoot: string, files: Iterable<string>, directories: readonly string[],
  refuse: (path: string, reason: string) => Error): void {
  const expectedFiles = new Set(files);
  const expectedDirs = new Set(directories);
  expectedDirs.delete('');
  for (const path of [...expectedFiles, ...expectedDirs]) {
    for (let dir = posix.dirname(path); dir !== '.'; dir = posix.dirname(dir)) expectedDirs.add(dir);
  }
  const visitDir = (relDir: string): void => {
    const absDir = relDir ? join(snapshotRoot, relDir) : snapshotRoot;
    let entries: string[];
    try { entries = readdirSync(absDir); }
    catch { throw refuse(relDir, 'retained directory unavailable'); }
    for (const name of entries) {
      const rel = relDir ? `${relDir}/${name}` : name;
      let stat: Stats;
      try { stat = lstatSync(join(absDir, name)); }
      catch { throw refuse(rel, 'retained entry unavailable'); }
      if (stat.isDirectory()) {
        if (!expectedDirs.delete(rel)) throw refuse(rel, 'unexpected retained directory');
        visitDir(rel);
      } else if (stat.isFile()) {
        if (!expectedFiles.delete(rel)) throw refuse(rel, 'unexpected retained asset');
      } else throw refuse(rel, 'retained entry is not a regular file or directory');
    }
  };
  visitDir('');
  const missing = expectedFiles.values().next().value ?? expectedDirs.values().next().value;
  if (missing !== undefined) throw refuse(missing, 'retained entry unavailable');
}

export async function cloneRetainedFile(source: string, destination: string, copy: typeof copyFile = copyFile): Promise<void> {
  await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
  try {
    await copy(source, destination, constants.COPYFILE_FICLONE | constants.COPYFILE_EXCL);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== 'ENOTSUP' && code !== 'EOPNOTSUPP' && code !== 'EXDEV' && code !== 'ENOSYS') throw error;
    await copy(source, destination, constants.COPYFILE_EXCL);
  }
}
