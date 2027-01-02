import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { SCENE_CAMERA_REPORT_MAX_BYTES } from '@rig-c/play/composed-take';
import { DIRECTION_MAX_BYTES, readDirectionInspection } from './direction-inspection.ts';
import { jobHash } from './job-api.ts';
import { JobError } from './job-validation.ts';
import { hashManifestAsset } from './manifest-asset-hash.ts';
import { type ReviewManifest } from './manifest-fields.ts';
import { safeFile } from './manifest-folder.ts';
import { parseFrames, type ReviewFrames } from './manifest-frames.ts';
import { fail, parseReport, type ReportSeeds } from './report.ts';
import { readSceneInspection, scenePlateBytes, type SceneInspection } from './scene-inspection.ts';

function sha256Hex(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export async function loadSceneAssets(options: {
  root: string;
  manifest: ReviewManifest;
  current: boolean;
  previousOpen: boolean;
  modelBytesHash: string | null;
  modelMetadata: Record<string, unknown> | null;
  assetFile: (path: string) => Promise<string>;
  files: Set<string>;
}): Promise<{scene?: SceneInspection; sceneBytes: Map<string, Buffer>}> {
  const {root, manifest, current, previousOpen, modelBytesHash, modelMetadata, assetFile, files} = options;
  const sceneBytes = new Map<string, Buffer>();
  if (!manifest.scene) return {sceneBytes};
  if (current) throw new Error('SCENE_SOURCE_MISMATCH: ' + manifest.scene);
  const sceneFile = previousOpen ? await assetFile(manifest.scene) : undefined;
  let bytes: Buffer;
  try { bytes = await readFile(sceneFile ?? await safeFile(root, manifest.scene)); }
  catch { throw new Error('SCENE_REQUIRED: ' + manifest.scene); }
  if (bytes.length > DIRECTION_MAX_BYTES) throw new Error('SCENE_SOURCE_MISMATCH: ' + manifest.scene);
  const dirBytes = await readFile(await (previousOpen ? assetFile(manifest.direction!) : safeFile(root, manifest.direction!)));
  if (dirBytes.length > DIRECTION_MAX_BYTES) throw new Error('DIRECTION_SIZE: direction exceeds 256 KiB');
  let directionJson: unknown;
  try { directionJson = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(dirBytes)); }
  catch { throw new Error('SCENE_SOURCE_MISMATCH: ' + manifest.direction!); }
  const direction = readDirectionInspection(
    directionJson,
    {path: manifest.direction!, sha256: sha256Hex(dirBytes)},
    {path: manifest.model!, sha256: modelBytesHash!},
  );
  const sha256 = sha256Hex(bytes);
  if (direction.scene?.path !== manifest.scene || direction.scene.sha256 !== sha256)
    throw new Error('SCENE_SOURCE_MISMATCH: ' + manifest.scene);
  let sceneInput: unknown;
  try { sceneInput = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes)); }
  catch { throw new Error('SCENE_SOURCE_MISMATCH: ' + manifest.scene); }
  const scene = readSceneInspection(sceneInput, {path: manifest.scene, sha256}, direction, modelMetadata!);
  sceneBytes.set(manifest.scene, bytes);
  sceneBytes.set(manifest.direction!, dirBytes);
  for (const [path, plateBytes] of await scenePlateBytes(root, scene)) {
    const existing = sceneBytes.get(path);
    if (existing && sha256Hex(existing) !== sha256Hex(plateBytes))
      throw new Error('SCENE_SOURCE_MISMATCH: ' + path);
    sceneBytes.set(path, plateBytes);
  }
  for (const path of sceneBytes.keys()) files.add(path);
  return {scene, sceneBytes};
}

export async function hashPlannedAssets(options: {
  manifest: ReviewManifest;
  files: Set<string>;
  reportPath: string | undefined;
  candidateBytes: ReadonlyMap<string, Buffer> | undefined;
  sceneBytes: ReadonlyMap<string, Buffer>;
  modelBytesHash: string | null;
  sealedPlayback: ReadonlyMap<string, string> | undefined;
  assetFile: (path: string) => Promise<string>;
}): Promise<{
  hash: ReturnType<typeof createHash>;
  fileHashes: Map<string, string>;
  report: ReportSeeds | null;
  frames: ReviewFrames | null;
  directionInput: unknown;
  sceneReportBytes: Buffer | undefined;
  sceneModelBytes: Buffer | undefined;
}> {
  const {manifest, files, reportPath, candidateBytes, sceneBytes, modelBytesHash, sealedPlayback, assetFile} = options;
  const hash = createHash('sha256');
  hash.update(JSON.stringify(manifest));
  hash.update('\0');
  const fileHashes = new Map<string, string>();
  let report: ReportSeeds | null = null;
  let frames: ReviewFrames | null = null;
  let directionInput: unknown;
  let sceneReportBytes: Buffer | undefined;
  let sceneModelBytes: Buffer | undefined;
  for (const p of [...files].sort()) {
    const preRead = candidateBytes?.get(p);
    if (preRead) {
      hash.update(p).update('\0').update(String(preRead.length)).update('\0').update(preRead);
      fileHashes.set(p, jobHash(preRead));
      continue;
    }
    const sceneReport = manifest.sceneReport?.path === p ? manifest.sceneReport : undefined;
    const isDirection = p === manifest.direction;
    const requireSize = (size: number) => {
      if (sceneReport && size > SCENE_CAMERA_REPORT_MAX_BYTES)
        throw new JobError('SCENE_CAMERA_REPORT_TOO_LARGE',
          `SCENE_CAMERA_REPORT_TOO_LARGE: ${p}: observed ${size} raw report bytes with a cap of ${SCENE_CAMERA_REPORT_MAX_BYTES} bytes`);
      if (isDirection && size > DIRECTION_MAX_BYTES) throw new Error('DIRECTION_SIZE: direction exceeds 256 KiB');
    };
    let asset: Awaited<ReturnType<typeof hashManifestAsset>>;
    try {
      asset = await hashManifestAsset(hash, p, await assetFile(p),
        p === reportPath || p === manifest.model || isDirection || p === manifest.frames || sceneReport !== undefined, requireSize);
    } catch (error) {
      if (!sceneReport || (error instanceof JobError && error.code === 'SCENE_CAMERA_REPORT_TOO_LARGE')) throw error;
      const missing = ['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM'].includes((error as NodeJS.ErrnoException).code ?? '');
      const code = missing ? 'SCENE_REQUIRED' : 'SCENE_SOURCE_MISMATCH';
      throw new JobError(code, `${code}: ${p}`);
    }
    const {sha256, metadataChunks} = asset;
    fileHashes.set(p, sha256);
    if (sceneBytes.has(p) && sha256Hex(sceneBytes.get(p)!) !== fileHashes.get(p))
      throw new Error('SCENE_SOURCE_MISMATCH: ' + p);
    if (sceneReport && fileHashes.get(p) !== sceneReport.sha256)
      throw new JobError('SCENE_SOURCE_MISMATCH', `SCENE_SOURCE_MISMATCH: ${p}`);
    if (sealedPlayback && fileHashes.get(p) !== sealedPlayback.get(p)) fail(p, 'sealed playback hash');
    // The parser and package hash consume the same bytes, never two file reads.
    if (sceneReport) sceneReportBytes = Buffer.concat(metadataChunks);
    if (p === manifest.model) {
      if (fileHashes.get(p) !== modelBytesHash) throw new Error(`Model ${p} changed while hashing; retry with stable package inputs`);
      if (manifest.sceneReport) sceneModelBytes = Buffer.concat(metadataChunks);
    }
    if (isDirection) directionInput = JSON.parse(Buffer.concat(metadataChunks).toString('utf8'));
    if (p === reportPath && !sceneReport) {
      let value: unknown;
      try { value = JSON.parse(Buffer.concat(metadataChunks).toString('utf8')); }
      catch (e) { throw new Error(`${p}: ${e instanceof Error ? e.message : String(e)}`); }
      report = parseReport(value, p);
    }
    if (p === manifest.frames) frames = parseFrames(Buffer.concat(metadataChunks).toString('utf8'), p, fileHashes.get(p)!);
  }
  return {hash, fileHashes, report, frames, directionInput, sceneReportBytes, sceneModelBytes};
}
