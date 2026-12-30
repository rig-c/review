import { posix } from 'node:path';
import { jobObject, jobPartsEnumeratorVersion } from './job-api-common.ts';
import {
  maxSourceFiles, type JobFileIdentity, type JobPartsFileReference, type JobPartsIdentity,
} from './job-contract.ts';
import { JobError, jobPath, jobSha, jobText } from './job-validation.ts';

export function referenceRow(raw: unknown, row: number, hashed: boolean): JobPartsFileReference & { sha256?: string } {
  let item: Record<string, unknown>;
  let role: string;
  try {
    item = jobObject(raw, hashed ? ['path', 'role', 'sha256'] : ['path', 'role']);
    role = jobText(item.role, 128);
    if (hashed) jobSha(item.sha256);
  } catch { throw new JobError('JOB_SOURCE_MISMATCH', `PARTS_REFERENCE_SET_MISMATCH row=${row}`); }
  let path: string;
  try { path = jobPath(item.path); }
  catch { throw new JobError('JOB_SOURCE_UNRETAINABLE', `PARTS_REFERENCE_PATH_REFUSED row=${row}`); }
  return {path, role, ...(hashed ? {sha256: item.sha256 as string} : {})};
}

export function partsIdentityHeader(value: unknown): {raw: Record<string, unknown>; version: string} {
  const raw = jobObject(value, ['enumeratorVersion', 'manifest', 'images']);
  return {raw, version: jobPartsEnumeratorVersion(raw.enumeratorVersion)};
}

export function partsManifest(value: unknown): JobFileIdentity {
  try {
    const raw = jobObject(value, ['path', 'sha256']);
    const path = jobPath(raw.path);
    if (posix.basename(path) !== 'parts.json') throw new Error('Manifest directory API');
    return {path, sha256: jobSha(raw.sha256)};
  } catch { throw new JobError('JOB_SOURCE_UNRETAINABLE', 'PARTS_REFERENCE_PATH_REFUSED manifest'); }
}

export function partsReferenceList(value: unknown): unknown[] {
  if (!Array.isArray(value) || value.length > maxSourceFiles) throw new JobError('JOB_SOURCE_UNRETAINABLE', 'PARTS_REFERENCE_LIMIT');
  return value;
}

/** Pure declared identity decoder; official enumeration and native bytes remain preparation checks. */
export function parseJobPartsIdentity(value: unknown): JobPartsIdentity {
  const {raw, version} = partsIdentityHeader(value);
  const manifest = partsManifest(raw.manifest);
  const images = partsReferenceList(raw.images).map((row, index) => referenceRow(row, index, true));
  return {enumeratorVersion: version, manifest, images: images as JobPartsIdentity['images']};
}
