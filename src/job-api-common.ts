import { createHash, timingSafeEqual } from 'node:crypto';
import {canonicalJson} from './canonical-json.ts';
import { JOB_PARTS_ENUMERATOR_RANGE, type JobErrorCode, type JobFileIdentity } from './job-contract.ts';
import { JobError, jobPath, jobSha } from './job-validation.ts';

export const jobRecordListLimit = 64;

export const maxRecordFiles = 4096;

export function jobHash(value: string | Uint8Array): string {
  return createHash('sha256').update(value).digest('hex');
}

/** Private replay digest. Preserve the original serializer for persisted request identity. */
export function requestDigest(value: unknown): string {
  function checkNumbers(item: unknown): void {
    if (typeof item === 'bigint' || (typeof item === 'number' && !Number.isFinite(item))) {
      throw new JobError('JOB_REQUEST_INVALID');
    }
    if (item && typeof item === 'object') {
      for (const child of Object.values(item)) checkNumbers(child);
    }
  }
  checkNumbers(value);
  return jobHash(canonicalJson(value));
}

export function sameCapability(given: string | null, expected: string): boolean {
  if (!given || !expected) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function jobObject(value: unknown, allowed: readonly string[]): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value) ||
      (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) ||
      Object.keys(value).some(key => !allowed.includes(key))) throw new JobError('JOB_REQUEST_INVALID');
  return value as Record<string, unknown>;
}

export function jobInteger(value: unknown, max = Number.MAX_SAFE_INTEGER): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > max) {
    throw new JobError('JOB_REQUEST_INVALID');
  }
  return value;
}

/** Preserve the installed version while enforcing the jointly accepted range. */
export function jobPartsEnumeratorVersion(value: unknown): string {
  const bounded = typeof value === 'string' && value.length > 0 && value.length <= 128 &&
    !/[\x00-\x20\x7f]/.test(value);
  if (!bounded || !Bun.semver.satisfies(value, JOB_PARTS_ENUMERATOR_RANGE)) {
    const received = bounded ? JSON.stringify(value) : '<missing-or-invalid>';
    throw new JobError('JOB_SOURCE_UNRETAINABLE',
      `PARTS_ENUMERATOR_VERSION_MISMATCH range="${JOB_PARTS_ENUMERATOR_RANGE}" received=${received}`);
  }
  return value;
}

export function asCode<Value>(fn: () => Value, code: JobErrorCode): Value {
  try {
    return fn();
  } catch (error) {
    if (error instanceof JobError && error.code === code) throw error;
    throw new JobError(code);
  }
}

export function exactObject(
  value: unknown,
  keys: readonly string[],
  code: JobErrorCode,
  optional: readonly string[] = [],
): Record<string, unknown> {
  const item = asCode(() => jobObject(value, [...keys, ...optional]), code);
  if (keys.some(key => !Object.hasOwn(item, key) || item[key] === undefined)) {
    throw new JobError(code);
  }
  return item;
}

export function parseFileRow(value: unknown, code: JobErrorCode): JobFileIdentity {
  const item = exactObject(value, ['path', 'sha256'], code);
  return asCode(() => ({ path: jobPath(item.path), sha256: jobSha(item.sha256) }), code);
}

/** Comments require an ordinary object even when the shared reader permits a null prototype. */
export function commentsObject(value: unknown, keys: readonly string[], optional: readonly string[] = []): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) throw new JobError('JOB_ACT_INVALID');
  return exactObject(value, keys, 'JOB_ACT_INVALID', optional);
}
