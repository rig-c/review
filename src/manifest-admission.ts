import { readdir } from 'node:fs/promises';
import { posix, resolve } from 'node:path';
import { type BoundSceneCamera } from '@rig-c/play/composed-take';
import { DIRECTION_MAX_BYTES, readCandidateDirection, type DirectionInspection } from './direction-inspection.ts';
import { checkedPath } from './interview-project.ts';
import { exactObject, parseFileRow } from './job-api.ts';
import { readCheckpointEvidenceBytes } from './job-checkpoint-evidence.ts';
import type { JobErrorCode, JobFileIdentity, JobPreviousBuild, JobSelector } from './job-contract.ts';
import { JobError, jobId, jobPath, jobPathTextLimit, jobSha } from './job-validation.ts';
import { type ReviewManifest } from './manifest-fields.ts';
import { parseManifestFields } from './manifest-parse.ts';
import { packagePath } from './manifest-path.ts';
import {
  parsePreviousBuild, previousBuildByteLimit, previousBuildFileError, previousBuildInvalid, previousBuildLimit,
  previousModelPages,
} from './manifest-previous-build.ts';
import { validateManifestReferences } from './manifest-reference-validation.ts';
import { fail } from './report.ts';

export type CandidateSelector = Extract<JobSelector, {kind: 'candidate'}>;
export type CandidateSealRefusal = Extract<JobErrorCode, 'JOB_CANDIDATE_RECEIPT_MISMATCH' | 'JOB_CANDIDATE_TAKE_SEAL_MISMATCH'>;

export function readPreviousBuildFile(root: string, file: {path: string; sha256: string | null}, bytesRead?: number): Buffer {
  if (bytesRead !== undefined && (!Number.isSafeInteger(bytesRead) || bytesRead < 0))
    throw new JobError(previousBuildInvalid);
  return readCheckpointEvidenceBytes(root, file, previousBuildByteLimit - (bytesRead ?? 0), (failure, size) => {
    if (failure === 'limit') {
      const bound = bytesRead === undefined ? 'asset bytes' : 'closure bytes through asset';
      return previousBuildLimit(bound, (bytesRead ?? 0) + size, previousBuildByteLimit, file.path);
    }
    return previousBuildFileError(file.path, failure === 'hash' ? 'hash mismatch' : 'asset unavailable or outside package');
  });
}

export function admitPreviousBuild(root: string, build: JobPreviousBuild): void {
  let bytesRead = 0;
  const read = (file: JobFileIdentity) => {
    const bytes = readPreviousBuildFile(root, file, bytesRead);
    bytesRead += bytes.length;
    return bytes;
  };
  const declaredPages = new Set(build.pages.map(page => page.path));
  if (declaredPages.size !== build.pages.length)
    throw previousBuildFileError(build.model.path, 'runtime pages differ from declared closure');
  const closurePaths = new Set([build.model.path, build.atlas.path, ...declaredPages]);
  if (closurePaths.size !== 2 + build.pages.length)
    throw previousBuildFileError(build.model.path, 'duplicate asset in closure');
  const paths = previousModelPages(build.model.path, read(build.model));
  if (paths.length !== build.pages.length || paths.some(path => !declaredPages.has(path)))
    throw previousBuildFileError(build.model.path, 'runtime pages differ from declared closure');
  read(build.atlas);
  for (const page of build.pages) read(page);
}

function parseSceneReportPointer(value: unknown, parsePath: typeof packagePath): JobFileIdentity {
  const code = 'SCENE_SOURCE_MISMATCH';
  const pointer = exactObject(value, ['path', 'sha256'], code);
  try {
    return {path: parsePath(pointer.path, 'sceneReport.path'), sha256: jobSha(pointer.sha256)};
  } catch {
    throw new JobError(code, `${code}: invalid sceneReport path or SHA-256`);
  }
}

export function readCandidateSealedBytes(root: string, file: JobFileIdentity, code: CandidateSealRefusal): Buffer {
  return readCheckpointEvidenceBytes(root, file, DIRECTION_MAX_BYTES, () => new JobError(code));
}

function readCandidateReceipt(root: string, selector: CandidateSelector) {
  const code = 'JOB_CANDIDATE_RECEIPT_MISMATCH';
  const bytes = readCandidateSealedBytes(root, selector.receipt, code);
  let receipt: Record<string, unknown>;
  try {
    receipt = exactObject(JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes)),
      ['schema', 'setSha256', 'askId', 'optionId', 'camera', 'model', 'take', 'sceneReport'], code);
    if (receipt.schema !== 'rig-create/candidate-preview@1' || jobSha(receipt.setSha256) !== selector.setSha256 ||
        jobId(receipt.askId) !== selector.askId || jobId(receipt.optionId) !== selector.optionId ||
        (receipt.camera !== 'keyed' && receipt.camera !== 'unkeyed')) throw new JobError(code);
  } catch { throw new JobError(code); }
  return {bytes, keyed: receipt.camera === 'keyed', model: parseFileRow(receipt.model, 'JOB_SOURCE_MISMATCH'),
    take: parseFileRow(receipt.take, 'JOB_CANDIDATE_TAKE_SEAL_MISMATCH'),
    sceneReport: receipt.sceneReport === null ? null : parseFileRow(receipt.sceneReport, 'SCENE_SOURCE_MISMATCH')};
}

export function admitCandidateTake(root: string, raw: Record<string, unknown>, selector: CandidateSelector) {
  const receipt = readCandidateReceipt(root, selector);
  if (raw.direction !== receipt.take.path) throw new JobError('JOB_CANDIDATE_TAKE_SEAL_MISMATCH');
  const takeBytes = readCandidateSealedBytes(root, receipt.take, 'JOB_CANDIDATE_TAKE_SEAL_MISMATCH');
  if (raw.model !== receipt.model.path ||
      ['scene', 'motion', 'producer', 'previousBuild', 'frames', 'sets'].some(key => Object.hasOwn(raw, key)) ||
      (raw.authoring !== undefined && (!Array.isArray(raw.authoring) || raw.authoring.length > 0)))
    throw new JobError('JOB_SOURCE_MISMATCH');
  const report = Object.hasOwn(raw, 'sceneReport') ? parseSceneReportPointer(raw.sceneReport, jobPath) : null;
  if ((!receipt.keyed && (report || receipt.sceneReport)) ||
      report?.path !== receipt.sceneReport?.path || report?.sha256 !== receipt.sceneReport?.sha256)
    throw new JobError('SCENE_SOURCE_MISMATCH');
  const paths = ['review.json', selector.receipt.path, receipt.take.path, receipt.model.path, ...(report ? [report.path] : [])];
  if (new Set(paths).size !== paths.length) throw new JobError('JOB_SOURCE_MISMATCH');
  let take: unknown;
  try { take = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(takeBytes)); }
  catch { throw new JobError('JOB_SOURCE_MISMATCH'); }
  const direction = readCandidateDirection(take, receipt.take, receipt.model, report, receipt.keyed);
  if (receipt.keyed && !report) throw new JobError('SCENE_REQUIRED');
  return {direction, bytes: new Map([[selector.receipt.path, receipt.bytes], [receipt.take.path, takeBytes]])};
}

export async function admitSceneReport(bytes: Uint8Array, path: string, root: string, model: JobFileIdentity, modelBytes: Buffer,
  readAsset: (path: string) => Promise<string>, direction: DirectionInspection | undefined): Promise<BoundSceneCamera | null> {
  const {bindSceneCamera, ComposedTakeError} = await import('@rig-c/play/composed-take');
  try {
    // Play admits /1 before checking stage metadata. Retry /2 with the actual decoded stage and clips.
    try {
      const bound = bindSceneCamera(bytes, {sha256: model.sha256, stage: null, animations: []});
      if (direction?.candidateClip && !bound) throw new JobError('SCENE_CAMERA_REPORT_INVALID');
      return bound;
    } catch (error) {
      if (!(error instanceof ComposedTakeError) || error.code !== 'SCENE_CAMERA_VIEW_INVALID') throw error;
    }
    const {withCompiledModel} = await import('./strip-render.ts');
    const bound = await withCompiledModel(root, model.path, ({stage, animations}) =>
      bindSceneCamera(bytes, {sha256: model.sha256, stage, animations}), {modelBytes, readAsset});
    if (!direction?.composed || !bound) return bound;
    const idle = bound.sample(direction.candidateClip ?? 'idle', {endpoint: 'terminal'});
    if (direction.candidateClip && !idle) throw new JobError('SCENE_CAMERA_CLIP_MISMATCH');
    if (!idle) return bound;
    const field = direction.take.duration !== idle.authoredSeconds ? 'duration' :
      direction.take.loop !== idle.loop ? 'loop' : undefined;
    if (field) {
      const required = field === 'duration' ? idle.authoredSeconds : idle.loop;
      throw new JobError('DIRECTION_TAKE_MISMATCH',
        `DIRECTION_TAKE_MISMATCH: ${direction.file.path} take.${field} is ${direction.take[field]}; the idle track in ${path} has ${field} ${required}.`);
    }
    return bound;
  } catch (error) {
    if (error instanceof ComposedTakeError && (error.code === 'SCENE_CAMERA_REPORT_INVALID' || error.code === 'SCENE_CAMERA_REPORT_TOO_LARGE' ||
      error.code === 'SCENE_CAMERA_MODEL_MISMATCH' || error.code === 'SCENE_CAMERA_CLIP_MISMATCH' ||
      error.code === 'SCENE_CAMERA_CLOCK_INVALID' || error.code === 'SCENE_CAMERA_VIEW_INVALID')) {
      const detail = error.message.slice(error.code.length + 2, error.code.length + 514);
      throw new JobError(error.code, `${error.code}: ${path}: ${detail}`);
    }
    throw error;
  }
}

export function parseReviewManifest(input: unknown, parsePath: typeof packagePath): ReviewManifest {
  const manifest = parseManifestFields(input, parsePath, parseSceneReportPointer, parsePreviousBuild);
  if (manifest.model && !manifest.model.endsWith('.model.json')) fail('model', 'compiled model path ending .model.json (the play runtime input)');
  if (manifest.sceneReport && !manifest.model)
    throw new JobError('SCENE_CAMERA_MODEL_MISMATCH', `SCENE_CAMERA_MODEL_MISMATCH: ${manifest.sceneReport.path} requires model`);
  if (manifest.previousBuild && !manifest.model) throw new JobError(previousBuildInvalid);
  if (manifest.sets && !manifest.model) fail('sets', 'compiled model declaration');
  if (manifest.scene && !manifest.direction) throw new Error('SCENE_REQUIRED: scene requires direction');
  if (manifest.direction && !manifest.model) fail('direction', 'compiled model declaration');
  validateManifestReferences(manifest);
  return manifest;
}

export function previousOpenPath(path: unknown, field = 'path'): string {
  if (typeof path !== 'string') throw new JobError(previousBuildInvalid, `${previousBuildInvalid}: ${field} requires a path`);
  if (path.length > jobPathTextLimit) throw previousBuildLimit('path code units', path.length, jobPathTextLimit, path);
  try { return jobPath(path); }
  catch { throw previousBuildFileError(path, 'expected a literal package-relative path'); }
}

export function previousOpenFile(root: string, path: string): string {
  previousOpenPath(path);
  try { return checkedPath(root, path); }
  catch { throw previousBuildFileError(path, 'asset unavailable or outside package (symlinks refused)'); }
}

export async function previousOpenAtlas(root: string, model: string, side: 'current' | 'previous', explicit?: string): Promise<string> {
  if (explicit !== undefined) {
    previousOpenPath(explicit);
    if (!explicit.endsWith('.atlas')) throw previousBuildFileError(explicit, 'expected atlas');
    return explicit;
  }
  const directory = posix.dirname(model);
  const candidates = (await readdir(resolve(root, directory), {withFileTypes: true}))
    .filter(entry => entry.isFile() && entry.name.endsWith('.atlas'))
    .map(entry => posix.join(directory, entry.name)).sort();
  if (candidates.length !== 1)
    throw new Error(`OPEN_PREVIOUS_ATLAS_AMBIGUOUS --${side}-atlas: expected one atlas beside ${JSON.stringify(model)}; candidates=${JSON.stringify(candidates)}`);
  return previousOpenPath(candidates[0]!);
}

