import { lstatSync, type Stats } from 'node:fs';
import { join } from 'node:path';
import { checkedPath, jsonObject } from './interview-project.ts';
import { jobHash } from './job-api-common.ts';
import type { JobFileIdentity, ProjectRecord } from './job-contract.ts';
import { JobError } from './job-validation.ts';
import { maxFileBytes, sourceBytes } from './job-source-files.ts';

const maxProjectBytes = 8 * 1024 * 1024;

export function asPlainObject(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

export function readProjectRecordBytes(root: string, record: ProjectRecord, allowLegacySchema = false): {
  readonly bytes: Buffer;
  readonly project: Record<string, unknown>;
} {
  let stat: Stats;
  try {
    stat = lstatSync(join(root, record.path));
  } catch {
    throw new JobError(allowLegacySchema ? 'JOB_SOURCE_UNRETAINABLE' : 'JOB_RECORD_MOVED');
  }
  if (!stat.isFile()) throw new JobError(allowLegacySchema ? 'JOB_SOURCE_UNRETAINABLE' : 'JOB_RECORD_MOVED');
  if (stat.size > maxProjectBytes) {
    throw new JobError('JOB_SOURCE_UNRETAINABLE', `project record bytes ${stat.size} exceed the ${maxProjectBytes}-byte limit`);
  }
  let bytes: Buffer;
  try {
    bytes = sourceBytes(root, record.path);
  } catch {
    throw new JobError(allowLegacySchema ? 'JOB_SOURCE_UNRETAINABLE' : 'JOB_RECORD_MOVED');
  }
  if (jobHash(bytes) !== record.sha256) throw new JobError('JOB_RECORD_MOVED');
  let project: Record<string, unknown>;
  try {
    project = jsonObject(bytes);
  } catch {
    throw new JobError('JOB_RECORD_INCOMPLETE');
  }
  if (!allowLegacySchema && project.schema !== 'rig-create/project@0') throw new JobError('JOB_RECORD_INCOMPLETE');
  return { bytes, project };
}

export function readClosureFileBytes(root: string, file: JobFileIdentity): Buffer {
  if (file.path === 'project.json') {
    return readProjectRecordBytes(root, file as ProjectRecord).bytes;
  }
  let target: string;
  try {
    target = checkedPath(root, file.path);
  } catch {
    throw new JobError('JOB_SOURCE_UNRETAINABLE');
  }
  let stat: Stats;
  try {
    stat = lstatSync(target);
  } catch {
    throw new JobError('JOB_SOURCE_UNRETAINABLE');
  }
  if (!stat.isFile()) throw new JobError('JOB_SOURCE_UNRETAINABLE');
  if (stat.size > maxFileBytes) {
    throw new JobError('JOB_SOURCE_UNRETAINABLE', `retained source file bytes ${stat.size} exceed the ${maxFileBytes}-byte limit`);
  }
  let bytes: Buffer;
  try {
    bytes = sourceBytes(root, file.path);
  } catch (error) {
    if (error instanceof JobError) throw error;
    throw new JobError('JOB_SOURCE_UNRETAINABLE');
  }
  if (jobHash(bytes) !== file.sha256) throw new JobError('JOB_SOURCE_MISMATCH');
  return bytes;
}

export const recordInterviewCollections = (interview: Record<string, unknown>) => [
  [interview.framing, ['interview']],
  [interview.waypoints, ['interview', 'rigging-interview']],
  [asPlainObject(interview.post)?.items, ['post-interview']],
] as const;
