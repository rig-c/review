import { lstatSync, realpathSync } from 'node:fs';
import { isAbsolute, relative, sep } from 'node:path';
import { checkedPath, readRegular } from './interview-project.ts';
import { jobHash } from './job-api-common.ts';
import type { JobErrorCode, JobFileIdentity, JobSelector } from './job-contract.ts';
import { JobError, jobPath } from './job-validation.ts';
import { readCandidateSealedBytes } from './manifest.ts';
import type { JobRetainedSourceV3, JobRootIdentity } from './job-source-types.ts';

export const maxSourceBytes = 256 * 1024 * 1024;
export const maxFileBytes = 64 * 1024 * 1024;

export function captureJobRoot(path: string): JobRootIdentity {
  try {
    const canonical = realpathSync(path), info = lstatSync(path);
    if (!info.isDirectory()) throw new Error('Directory required');
    return { path: canonical, dev: info.dev, ino: info.ino };
  } catch { throw new JobError('JOB_ROOT_REPLACED'); }
}

export function assertJobRoot(root: JobRootIdentity): void {
  const now = captureJobRoot(root.path);
  if (now.path !== root.path || now.dev !== root.dev || now.ino !== root.ino) throw new JobError('JOB_ROOT_REPLACED');
}

export function rootRelative(root: string, absolute: string): string {
  const path = relative(root, absolute).split(sep).join('/');
  if (isAbsolute(path) || !path || path === '..' || path.startsWith('../')) throw new JobError('JOB_SOURCE_UNRETAINABLE');
  return jobPath(path);
}

export function sourceBytes(root: string, path: string): Buffer {
  const file = checkedPath(root, jobPath(path));
  const before = lstatSync(file);
  const bytes = readRegular(file, maxFileBytes), after = lstatSync(file);
  if (before.dev !== after.dev || before.ino !== after.ino || before.size !== after.size ||
      before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs) throw new JobError('JOB_SOURCE_MISMATCH');
  return bytes;
}

export function assertRecord(root: JobRootIdentity, record: JobFileIdentity | null): void {
  assertJobRoot(root);
  if (record) {
    try {
      if (jobHash(sourceBytes(root.path, record.path)) !== record.sha256) throw new Error('Changed');
    } catch { throw new JobError('JOB_RECORD_MOVED'); }
  }
}

export function candidateSealFiles(selector: JobSelector | null | undefined, take: JobFileIdentity | null | undefined) {
  if (selector?.kind !== 'candidate') return [];
  if (!take) throw new JobError('JOB_CANDIDATE_TAKE_SEAL_MISMATCH');
  return [
    {file: selector.receipt, code: 'JOB_CANDIDATE_RECEIPT_MISMATCH' as const},
    {file: take, code: 'JOB_CANDIDATE_TAKE_SEAL_MISMATCH' as const},
  ];
}

/** Synchronous final read is used inside local CAS. The producer must still hold
 * its external freeze. This does not lock an independent producer's filesystem.
 */
export function assertJobSourceCurrent(
  source: Pick<JobRetainedSourceV3, 'root' | 'record' | 'seals'> & Partial<Pick<JobRetainedSourceV3, 'source' | 'snapshotRoot'>>,
  options?: { readonly skipRecord?: boolean; readonly staleCode?: JobErrorCode; readonly publishing?: boolean },
): void {
  if (options?.skipRecord) assertJobRoot(source.root);
  else assertRecord(source.root, source.record);
  const candidateFiles = candidateSealFiles(source.source?.selector, source.source?.direction);
  for (const {file, code} of candidateFiles) {
    if (options?.publishing && source.snapshotRoot) readCandidateSealedBytes(source.snapshotRoot, file, code);
  }
  for (const file of source.seals) {
    if (options?.skipRecord && file.path === source.record?.path) continue;
    const candidateFile = candidateFiles.find(candidate => candidate.file.path === file.path);
    try {
      const bytes = candidateFile ? readCandidateSealedBytes(source.root.path, candidateFile.file, candidateFile.code) :
        sourceBytes(source.root.path, file.path);
      if (jobHash(bytes) !== file.sha256) throw new Error('Changed');
    } catch (error) {
      if (file.path === source.record?.path) throw new JobError('JOB_RECORD_MOVED');
      if (error instanceof JobError && error.code === 'JOB_ROOT_REPLACED') throw error;
      throw new JobError(options?.staleCode ?? (options?.publishing ? candidateFile?.code : undefined) ?? 'JOB_SOURCE_MISMATCH');
    }
  }
  if (!options?.skipRecord) assertRecord(source.root, source.record);
}
