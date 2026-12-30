import { randomUUID } from 'node:crypto';
import { lstatSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, posix } from 'node:path';
import { PNG } from 'pngjs';
import { checkedPath, jsonObject } from './interview-project.ts';
import { jobHash, jobPartsEnumeratorVersion } from './job-api-common.ts';
import { readCheckpointEvidenceBytes } from './job-checkpoint-evidence.ts';
import {
  JOB_PARTS_ENUMERATOR_RANGE, maxSourceFiles, type JobFileIdentity, type JobPartsEnumerator,
  type JobPartsFileReference, type JobPartsIdentity, type JobPreviousDraft,
} from './job-contract.ts';
import { JobError } from './job-validation.ts';
import { resolvePartsPaintingInRig } from './parts-view.ts';
import { maxFileBytes, maxSourceBytes, rootRelative, sourceBytes } from './job-source-files.ts';
import {
  partsIdentityHeader, partsManifest, partsReferenceList, referenceRow,
} from './job-source-parts-identity.ts';

/** Reuse the official-reference PNG admission and decoded-size bound for generic sidecar operands. */
function assertPartsReferencePng(data: Buffer, detail: string): {width: number; height: number} {
  if (data.length < 33 || !data.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) ||
    data.readUInt32BE(8) !== 13 || data.toString('ascii', 12, 16) !== 'IHDR') {
    throw new JobError('JOB_SOURCE_MISMATCH', `PARTS_REFERENCE_PNG_INVALID ${detail}`);
  }
  const width = data.readUInt32BE(16), height = data.readUInt32BE(20);
  if (!width || !height) throw new JobError('JOB_SOURCE_MISMATCH', `PARTS_REFERENCE_PNG_INVALID ${detail}`);
  if (width > Math.floor(maxFileBytes / 4 / height)) {
    throw new JobError('JOB_SOURCE_UNRETAINABLE', `PARTS_REFERENCE_LIMIT ${detail}`);
  }
  try { PNG.sync.read(data); }
  catch { throw new JobError('JOB_SOURCE_MISMATCH', `PARTS_REFERENCE_PNG_INVALID ${detail}`); }
  return {width, height};
}

/** Membership, order and duplicate semantics belong solely to the trusted public
 * enumerator. Review compares its exact array and validates byte boundaries.
 */
export async function prepareParts(root: string, snapshotRoot: string, claimed: JobPartsIdentity | null,
  declared: readonly JobFileIdentity[], enumerator?: JobPartsEnumerator): Promise<{identity: JobPartsIdentity | null; bytes: Map<string, Buffer>}> {
  const bytes = new Map<string, Buffer>();
  if (claimed === null) return {identity: null, bytes};
  if (!enumerator) throw new JobError('JOB_SOURCE_UNRETAINABLE', 'PARTS_ENUMERATOR_UNAVAILABLE');
  const {version} = partsIdentityHeader(claimed);
  if (version !== jobPartsEnumeratorVersion(enumerator.version)) {
    throw new JobError('JOB_SOURCE_UNRETAINABLE',
      `PARTS_ENUMERATOR_VERSION_MISMATCH range="${JOB_PARTS_ENUMERATOR_RANGE}" received="${version}" installed="${enumerator.version}"`);
  }
  const {path: manifestPath} = partsManifest(claimed.manifest);
  const claimedImages = partsReferenceList(claimed.images);
  let manifestBytes: Buffer;
  try { manifestBytes = sourceBytes(root, manifestPath); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new JobError('JOB_SOURCE_MISMATCH', 'PARTS_ENUMERATION_REFUSED rule=PARTS_FILE_PRESENT');
    }
    throw new JobError('JOB_SOURCE_UNRETAINABLE', 'PARTS_REFERENCE_PATH_REFUSED manifest');
  }
  if (jobHash(manifestBytes) !== claimed.manifest.sha256) {
    throw new JobError('JOB_SOURCE_MISMATCH', 'PARTS_REFERENCE_HASH_MISMATCH manifest');
  }
  bytes.set(manifestPath, manifestBytes);
  const enumerationRoot = join(snapshotRoot, 'enumeration-' + randomUUID());
  let references: readonly JobPartsFileReference[];
  try {
    await mkdir(enumerationRoot, {mode: 0o700});
    await writeFile(join(enumerationRoot, 'parts.json'), manifestBytes, {flag: 'wx', mode: 0o600});
    try { references = enumerator.enumerate(enumerationRoot); }
    catch (error) {
      const code = (error as {problems?: {code?: unknown}[]}).problems?.[0]?.code;
      const rule = typeof code === 'string' && /^[A-Z][A-Z0-9_]{1,127}$/.test(code) ? ` rule=${code}` : '';
      throw new JobError('JOB_SOURCE_MISMATCH', 'PARTS_ENUMERATION_REFUSED' + rule);
    }
  } finally { await rm(enumerationRoot, {recursive: true, force: true}); }
  const official = partsReferenceList(references).map((raw, row) => referenceRow(raw, row, false));
  const supplied = claimedImages.map((raw, row) => referenceRow(raw, row, true));
  const difference = official.findIndex((row, i) => row.path !== supplied[i]?.path || row.role !== supplied[i]?.role);
  if (difference !== -1 || official.length !== supplied.length) {
    throw new JobError('JOB_SOURCE_MISMATCH',
      `PARTS_REFERENCE_SET_MISMATCH row=${difference !== -1 ? difference : official.length}`);
  }
  let total = manifestBytes.length;
  const decoded = new Set<string>();
  const images: JobPartsIdentity['images'][number][] = [];
  for (const [row, reference] of official.entries()) {
    const detail = `row=${row} role=${reference.role} path=${JSON.stringify(reference.path)}`;
    const path = posix.join(posix.dirname(manifestPath), reference.path);
    let data = bytes.get(path);
    if (!data) {
      try {
        if (lstatSync(checkedPath(root, path)).size > maxFileBytes) {
          throw new JobError('JOB_SOURCE_UNRETAINABLE', `PARTS_REFERENCE_LIMIT ${detail}`);
        }
        data = sourceBytes(root, path);
      }
      catch (error) {
        if (error instanceof JobError && error.message.startsWith('PARTS_REFERENCE_LIMIT ')) throw error;
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
          throw new JobError('JOB_SOURCE_MISMATCH', `PARTS_REFERENCE_MISSING ${detail}`);
        }
        throw new JobError('JOB_SOURCE_UNRETAINABLE', `PARTS_REFERENCE_PATH_REFUSED ${detail}`);
      }
      total += data.length;
      if (bytes.size >= maxSourceFiles || total > maxSourceBytes) {
        throw new JobError('JOB_SOURCE_UNRETAINABLE', `PARTS_REFERENCE_LIMIT ${detail}`);
      }
    }
    if (!decoded.has(path)) {
      assertPartsReferencePng(data, detail);
      bytes.set(path, data);
      decoded.add(path);
    }
    const sha256 = jobHash(data);
    if (sha256 !== supplied[row].sha256) {
      throw new JobError('JOB_SOURCE_MISMATCH', `PARTS_REFERENCE_HASH_MISMATCH ${detail}`);
    }
    images.push({path: reference.path, role: reference.role, sha256});
  }
  // Inline declarations retain their historical admission behavior; fallback is never a rescue.
  if (!Object.hasOwn(JSON.parse(manifestBytes.toString('utf8')), 'painting_in_rig')) {
    try {
      const resolved = await resolvePartsPaintingInRig(dirname(join(root, manifestPath)), manifestBytes,
        async (absolute, kind) => {
          const data = sourceBytes(root, rootRelative(root, absolute));
          if (kind === 'painting') assertPartsReferencePng(data, 'painting_in_rig');
          return data;
        });
      if (resolved.sidecar) for (const file of resolved.files) {
        const path = rootRelative(root, file.declaredPath ?? file.abs);
        if (!declared.some(row => row.path === path && row.sha256 === file.sha256)) {
          throw new JobError('JOB_SOURCE_MISMATCH', 'PARTS_DIFFERENCE_PROVENANCE: sidecar and painting require generic file identities');
        }
        const data = sourceBytes(root, path);
        if (jobHash(data) !== file.sha256) throw new JobError('JOB_SOURCE_MISMATCH');
        bytes.set(path, data);
      }
    } catch (error) {
      if (error instanceof JobError) throw error;
      throw new JobError('JOB_SOURCE_MISMATCH', error instanceof Error ? error.message : 'PARTS_DIFFERENCE_PROVENANCE');
    }
  }
  return {identity: {enumeratorVersion: version, manifest: {path: manifestPath, sha256: jobHash(manifestBytes)}, images}, bytes};
}

/** Read and hash the exact bytes the caller will consume, including on a cache hit at the front. */
export function readPreviousDraftBytes(root: string, file: JobFileIdentity, operand: 'current' | 'previous' | 'diff'): Buffer {
  const limit = operand === 'diff' ? 1024 * 1024 : maxFileBytes;
  return readCheckpointEvidenceBytes(root, file, limit, failure => {
    if (failure === 'limit') return new JobError('JOB_SOURCE_UNRETAINABLE', `PREVIOUS_DRAFT_LIMIT operand=${operand}`);
    return new JobError('JOB_SOURCE_MISMATCH', failure === 'hash' ? `PREVIOUS_DRAFT_HASH_MISMATCH operand=${operand}`
      : `PREVIOUS_DRAFT_MISSING operand=${operand} path=${JSON.stringify(file.path)}`);
  });
}

/** The caller has already bounded and sealed the bytes. Parts owns the document's internal shape. */
function assertPreviousDraftDiff(bytes: Buffer, composites: JobPreviousDraft['composites']): void {
  const invalid = (reason?: 'marker-missing' | 'marker-conflict') =>
    new JobError('JOB_SOURCE_MISMATCH', reason ? `PREVIOUS_DRAFT_DIFF_INVALID reason=${reason}` : 'PREVIOUS_DRAFT_DIFF_INVALID');
  let document: ReturnType<typeof jsonObject>;
  try { document = jsonObject(bytes); }
  catch { throw invalid(); }
  const {spec, schema} = document;
  if (spec === undefined && schema === undefined) throw invalid('marker-missing');
  if (spec !== undefined && schema !== undefined && spec !== schema) throw invalid('marker-conflict');
  if ((spec ?? schema) !== 'rig-parts-draft-diff/1') throw invalid();
  const missing = new Set([composites.current.sha256, composites.previous.sha256]);
  const pending: unknown[] = [document];
  while (pending.length && missing.size) {
    const value = pending.pop();
    if (typeof value === 'string') missing.delete(value);
    else if (value !== null && typeof value === 'object') {
      for (const child of Object.values(value)) pending.push(child);
    }
  }
  if (missing.size) throw invalid();
}

export function admitPreviousDraftAssets(root: string, declaration: JobPreviousDraft, manifestBytes: Buffer | undefined): Map<string, Buffer> {
  const size = manifestBytes && jsonObject(manifestBytes).rig_size;
  if (!Array.isArray(size) || size.length !== 2 || !size.every(n => Number.isSafeInteger(n) && n > 0)) {
    throw new JobError('JOB_SOURCE_MISMATCH', 'PREVIOUS_DRAFT_INVALID');
  }
  const admitted = new Map<string, Buffer>();
  for (const operand of ['current', 'previous'] as const) {
    const file = declaration.composites[operand], detail = `operand=${operand}`;
    const bytes = readPreviousDraftBytes(root, file, operand);
    let dimensions: ReturnType<typeof assertPartsReferencePng>;
    try {
      // Parts writes noninterlaced RGBA8. pngjs uses bounded inflate for that encoding.
      if (bytes[24] !== 8 || bytes[25] !== 6 || bytes[28] !== 0) throw new Error('format');
      dimensions = assertPartsReferencePng(bytes, detail);
    } catch (error) {
      if (error instanceof JobError && error.code === 'JOB_SOURCE_UNRETAINABLE') {
        throw new JobError('JOB_SOURCE_UNRETAINABLE', `PREVIOUS_DRAFT_LIMIT ${detail}`);
      }
      throw new JobError('JOB_SOURCE_MISMATCH', `PREVIOUS_DRAFT_PNG_INVALID ${detail}`);
    }
    if (dimensions.width !== size[0] || dimensions.height !== size[1]) {
      throw new JobError('JOB_SOURCE_MISMATCH',
        `PREVIOUS_DRAFT_SIZE ${detail} expected=${size.join('x')} received=${dimensions.width}x${dimensions.height}`);
    }
    admitted.set(file.path, bytes);
  }
  if (declaration.diff) {
    const bytes = readPreviousDraftBytes(root, declaration.diff, 'diff');
    assertPreviousDraftDiff(bytes, declaration.composites);
    admitted.set(declaration.diff.path, bytes);
  }
  return admitted;
}
