import {fileURLToPath} from 'node:url';
import { readFile, realpath, stat, lstat } from 'node:fs/promises';
import { basename, dirname, relative, resolve } from 'node:path';
import type { BoundSceneCamera } from '@rig-c/play/composed-take';
import {discoverTurnDials} from './turn-pad.ts';
import { toolVersions } from './versions.ts';
import type { FeedbackCatalog } from './feedback-validation.ts';
import { fail } from './report.ts';
import { isBuildRoot, resolveHandoff, type Handoff, type HandoffFlags } from './handoff.ts';
import type { JobFileIdentity, JobSelector } from './job-contract.ts';
import { jobHash } from './job-api.ts';
import { JobError } from './job-validation.ts';
import { checkedPath } from './interview-project.ts';
import { object } from './value-checks.ts';
import { type DirectionInspection, readDirectionInspection } from './direction-inspection.ts';
import { type SceneInspection } from './scene-inspection.ts';

import {packagePath} from './manifest-path.ts';
import {assetChangedWhileHashing} from './manifest-asset-hash.ts';
import {planManifestAssets, uniqueAuthoringPath} from './manifest-asset-plan.ts';
import {validatePoseReference} from './manifest-reference-validation.ts';
import { modelPagePaths, previousBuildFileError, previousBuildFiles, previousModelPages } from './manifest-previous-build.ts';
import {
  modelAnimations, modelNames,
  type PreviousOpenSource, type ReviewedSource, type ReviewManifest,
} from './manifest-fields.ts';
import {
  buildCheckPackage, folderManifest, safeFile, sourcePainting, SOURCE_PAINTING_ID, UnrecognizedOutputError, type SourcePainting,
} from './manifest-folder.ts';
import { declaredFrameClocks, type ReviewFrames } from './manifest-frames.ts';
import {
  admitCandidateTake, admitPreviousBuild, admitSceneReport, parseReviewManifest,
  previousOpenAtlas, previousOpenFile, previousOpenPath, readPreviousBuildFile,
} from './manifest-admission.ts';
import { hashPlannedAssets, loadSceneAssets } from './manifest-load-assets.ts';

export {
  choice, numberField, type Checkpoint, type Json, type PreviousOpenSource, type Reference, type ReviewedSource, type ReviewManifest,
} from './manifest-fields.ts';
export {
  buildCheckPackage, BUILD_MODEL_PATH, safeFile, SOURCE_PAINTING_ID, SOURCE_PAINTING_PATH, UnrecognizedOutputError,
  type SourcePainting,
} from './manifest-folder.ts';
export { FRAMES_DURATION_TOLERANCE, type ReviewFrameSet, type ReviewFrames } from './manifest-frames.ts';
export {packagePath, string} from './manifest-path.ts';
export {
  parsePreviousBuild, previousBuildByteLimit, previousBuildFileError,
  previousBuildFiles, previousBuildLimit,
} from './manifest-previous-build.ts';
export { object } from './value-checks.ts';
export { parsePanelComposition } from './job-contract.ts';
export { admitPreviousBuild, readCandidateSealedBytes, readPreviousBuildFile } from './manifest-admission.ts';

export interface ReviewPackage { scene?:SceneInspection; sceneCamera?:BoundSceneCamera; direction?:DirectionInspection; setsHash?:string; referenceHashes?:Record<string,string>; root: string; manifestPath: string; manifest: ReviewManifest; sourceHash: string; reviewedSource:ReviewedSource; files: Set<string>; report:import('./report.ts').ReportSeeds|null; frames:ReviewFrames|null; feedbackCatalog:FeedbackCatalog;
  /** The resolved producer handoff (#101) and, when there is none, the refusal line naming where it was looked for. */
  handoff: Handoff|null; handoffReason: string|null; handoffInputs?: HandoffFlags;
  /** #187: the rig-parts build root ({@link isBuildRoot}) whose `check/` this package is, however it was opened; review state stays outside it. */
  buildRoot?: string;
  /** #305: viewer-only open (`--view-only`). */
  viewOnly?: boolean;
  /** Logical working directory passed at load/open time for resolving an external producer (`options.cwd`). */
  cwd?: string;
  /** Explicit producer lookup roots, retained for source revalidation. */
  handoffStarts?: readonly string[];
  /** Launcher-validated original package root when opening a retained pair. */
  originalProducerRoot?: string;
  /** Live-job publication selector retained for source revalidation. */
  selector?: JobSelector | null;
  /** #329: the handoff's source painting, served at a fixed route by its pinned hash; absent when the handoff knows none. */
  sourcePainting?: SourcePainting }

export function reviewProducerStarts(p: ReviewPackage, cwd = process.cwd()): string[] {
  return [p.originalProducerRoot ?? p.root, cwd];
}

export function parseManifest(input: unknown): ReviewManifest {
  return parseReviewManifest(input, packagePath);
}

interface ReviewLoadOptions {
  /** Explicit producer flags take precedence over discovery. False disables producer lookup. */
  handoff?: HandoffFlags | false;
  cwd?: string;
  handoffStarts?: readonly string[];
  originalProducerRoot?: string;
  /** Live-job publication selector, forwarded to direction and scene admission. */
  selector?: JobSelector | null;
  /** Apply the live-job literal-file check to the declared report before admission. */
  strictSceneReport?: true;
  /** Load only the adapter's build model and its sealed page images. */
  sealedPlayback?: ReadonlyMap<string, string>;
  /** Standalone pairing retains the loader's exact closure and the original manifest fields. */
  previousOpen?: {side: 'current' | 'previous'; atlas?: string; capture: (source: PreviousOpenSource) => void};
}

export async function loadReview(input: string, options: ReviewLoadOptions = {}): Promise<ReviewPackage> {
  const {sealedPlayback, previousOpen} = options;
  const candidateSelector = options.selector?.kind === 'candidate' ? options.selector : undefined;
  if (previousOpen && (await lstat(resolve(input))).isSymbolicLink())
    throw previousBuildFileError(input, 'symlink input');
  const inputPath = await realpath(resolve(input));
  const directory = (await stat(inputPath)).isDirectory();
  if (candidateSelector && (directory || basename(inputPath) !== 'review.json' || inputPath !== resolve(input)))
    throw new JobError('JOB_SOURCE_MISMATCH');
  if (previousOpen && !directory && !(await stat(inputPath)).isFile())
    throw previousBuildFileError(input, 'expected a regular manifest or package directory');
  if (sealedPlayback && (!directory || options.handoff !== false || inputPath !== resolve(input)))
    fail('sealed playback', 'literal folder with handoff disabled');
  if (directory && !sealedPlayback) {
    const namedManifest = resolve(inputPath, 'review.json');
    const entry = await lstat(namedManifest).catch(error => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    });
    if (entry) {
      if (previousOpen && entry.isSymbolicLink()) throw previousBuildFileError('review.json', 'symlink input');
      const file = previousOpen ? previousOpenFile(inputPath, 'review.json') : await safeFile(inputPath, 'review.json').catch(error => {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') fail('review.json', 'regular file');
        throw error;
      });
      return loadReview(file, options);
    }
    // #149: a rig-parts build root without a model of its own opens as its check package, exactly as opening check/ does.
    const check = await buildCheckPackage(inputPath);
    if (check) return loadReview(check, options);
  }
  const manifestPath = inputPath;
  const root = directory ? inputPath : await realpath(dirname(inputPath));
  const manifestBytes = directory ? null : await readFile(manifestPath);
  let rawManifest: Record<string, unknown> | ReviewManifest;
  try {
    rawManifest = manifestBytes === null
      ? await folderManifest(root, parseManifest, !!sealedPlayback, previousOpen ? path => previousOpenFile(root, path) : undefined)
      : object(JSON.parse(manifestBytes.toString('utf8')), 'review');
  } catch (error) {
    if (previousOpen && error instanceof UnrecognizedOutputError)
      throw new Error(`OPEN_PREVIOUS_MODEL_MISSING ${previousOpen.side}: ${root}`);
    throw error;
  }
  const candidate = candidateSelector && admitCandidateTake(root, rawManifest as Record<string, unknown>, candidateSelector);
  const manifest = directory ? rawManifest as ReviewManifest : parseReviewManifest(rawManifest, previousOpen ? previousOpenPath : packagePath);
  const adapterManifest = previousOpen && directory ? structuredClone(manifest) : undefined;
  if (previousOpen && !manifest.model) throw new Error(`OPEN_PREVIOUS_MODEL_MISSING ${previousOpen.side}: ${root}`);
  const assetFile = async (path: string): Promise<string> => {
    if (sealedPlayback && !sealedPlayback.has(path)) fail(path, 'sealed playback file');
    const strictFile = sealedPlayback || candidate || (options.strictSceneReport && path === manifest.sceneReport?.path);
    const literal = previousOpen ? previousOpenFile(root, path) : strictFile ? checkedPath(root, path) : undefined;
    let full: string;
    try { full = await safeFile(root, path); }
    catch (e) {
      if (path === manifest.frames && ['ENOENT', 'ENOTDIR'].includes((e as NodeJS.ErrnoException).code ?? ''))
        throw new Error(`FRAMES_MISSING: ${path}: ${(e as Error).message}`);
      throw e;
    }
    if (literal !== undefined && full !== literal) fail(path, 'file without symlinks');
    return full;
  };
  const {files, rigPath, motionPath} = await planManifestAssets(root, manifest,
    directory ? undefined : relative(root, manifestPath), candidate?.bytes.keys() ?? [], !!(sealedPlayback || candidate));
  let modelBytesHash: string | null = null;
  let modelMetadata: Record<string, unknown> | null = null;
  let playback: PreviousOpenSource['playback'] | undefined;
  if (manifest.model) {
    files.add(manifest.model);
    if (previousOpen) {
      const path = previousOpenPath(manifest.model);
      try { checkedPath(root, path); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT')
          throw new Error(`OPEN_PREVIOUS_MODEL_MISSING ${previousOpen.side}: ${path}`);
        throw previousBuildFileError(path, 'model unavailable or outside package (symlinks refused)');
      }
    }
    const bytes = previousOpen
      ? readPreviousBuildFile(root, {path: previousOpenPath(manifest.model), sha256: null}, 0)
      : await readFile(await assetFile(manifest.model));
    modelBytesHash = jobHash(bytes);
    if (candidate && modelBytesHash !== candidate.direction.model.sha256) throw new JobError('JOB_SOURCE_MISMATCH');
    if (sealedPlayback && modelBytesHash !== sealedPlayback.get(manifest.model)) fail(manifest.model, 'sealed playback hash');
    const previousPages = previousOpen ? previousModelPages(manifest.model, bytes, true) : undefined;
    modelMetadata = object(JSON.parse(bytes.toString('utf8')), 'model');
    const pages = previousPages ?? modelPagePaths(manifest.model, modelMetadata, !!sealedPlayback);
    for (const path of pages) files.add(path);
    if (previousOpen) {
      const atlasPath = await previousOpenAtlas(root, manifest.model, previousOpen.side, previousOpen.atlas);
      let size = bytes.length;
      const seal = (path: string) => {
        const data = readPreviousBuildFile(root, {path: previousOpenPath(path), sha256: null}, size);
        size += data.length;
        return {path, sha256: jobHash(data)};
      };
      playback = {model: {path: manifest.model, sha256: modelBytesHash}, atlas: seal(atlasPath), pages: pages.map(seal)};
    }
  }
  const poseHashes: [path: string, sha256: string][] = [];
  for (const r of manifest.references.filter(r => r.type === 'pose')) {
    const bytes = await readFile(await (previousOpen || candidate ? assetFile(r.path) : safeFile(root, r.path)));
    validatePoseReference(bytes, r.id);
    poseHashes.push([r.path, jobHash(bytes)]);
  }
  const reportPath = files.has('report.json') ? 'report.json' : uniqueAuthoringPath(manifest, 'report.json');
  if (manifest.sceneReport) files.add(manifest.sceneReport.path);
  // The handoff files are hashed beside the package: their record joins the reviewed identity (and so the session file).
  const {handoff, reason: handoffReason} = options.handoff === false || candidate ? {handoff: null, reason: null} :
    await resolveHandoff(root, manifest.producer, options.handoff, {starts: options.handoffStarts ?? [options.cwd ?? process.cwd()], originalProducerRoot: options.originalProducerRoot});
  // #329: the source painting the handoff knows is the first reference, outside the package's own files.
  const painting = sourcePainting(manifest, handoff, directory);
  const current = options.selector?.kind === 'current';
  const {scene, sceneBytes} = await loadSceneAssets({
    root, manifest, current, previousOpen: !!previousOpen, modelBytesHash, modelMetadata, assetFile, files,
  });
  if (manifest.previousBuild) admitPreviousBuild(root, manifest.previousBuild);
  const {hash, fileHashes, report, frames, directionInput, sceneReportBytes, sceneModelBytes} = await hashPlannedAssets({
    manifest, files, reportPath, candidateBytes: candidate?.bytes, sceneBytes, modelBytesHash, sealedPlayback, assetFile,
  });
  if (candidate && fileHashes.get('review.json') !== jobHash(manifestBytes!))
    throw new JobError('JOB_SOURCE_MISMATCH');
  if (!candidate && !previousOpen && manifestBytes) {
    const path = relative(root, manifestPath);
    if (fileHashes.get(path) !== jobHash(manifestBytes)) throw assetChangedWhileHashing(path);
  }
  if (painting) { hash.update(SOURCE_PAINTING_ID); hash.update('\0'); hash.update(painting.sha256); hash.update('\0'); }
  // #192: the root is `check/` whether the folder or its review.json was opened, so the build root is kept either way.
  const buildRoot = !sealedPlayback && !candidate && basename(root) === 'check' && await isBuildRoot(dirname(root)) ? dirname(root) : undefined;
  const reviewedSource: ReviewedSource = {
    packageRevision: manifest.revision, ...await toolVersions(),
    rig: rigPath ? {path: rigPath, sha256: fileHashes.get(rigPath)!} : null,
    motion: motionPath ? {path: motionPath, sha256: fileHashes.get(motionPath)!} : null,
    ...(handoff ? {handoff: handoff.record} : {}),
  };
  const direction = candidate?.direction ?? (manifest.direction
    ? readDirectionInspection(directionInput, {path: manifest.direction, sha256: fileHashes.get(manifest.direction)!}, reviewedSource.rig, current ? {current: true} : undefined)
    : undefined);
  const sceneCamera = manifest.sceneReport
    ? await admitSceneReport(sceneReportBytes!, manifest.sceneReport.path, root, reviewedSource.rig!, sceneModelBytes!, assetFile, direction)
    : null;
  const animations = modelAnimations(modelMetadata);
  if (candidate && !sceneCamera && animations?.find(clip => clip.name === candidate.direction.candidateClip)?.duration !== candidate.direction.take.duration)
    throw new JobError('DIRECTION_TAKE_MISMATCH');
  const requireUnchangedPoses = () => {
    for (const [path, sha256] of poseHashes) {
      if (fileHashes.get(path) !== sha256) throw assetChangedWhileHashing(path);
    }
  };
  if (previousOpen && playback) {
    if (manifestBytes && fileHashes.get(relative(root, manifestPath)) !== jobHash(manifestBytes))
      throw previousBuildFileError(manifestPath, 'manifest changed during load');
    const add = ({path, sha256}: JobFileIdentity) => {
      if (fileHashes.has(path) && fileHashes.get(path) !== sha256) throw previousBuildFileError(path, 'asset changed during load');
      previousOpenFile(root, path);
      fileHashes.set(path, sha256);
    };
    for (const file of [playback.model, playback.atlas, ...playback.pages, ...(manifest.previousBuild ? previousBuildFiles(manifest.previousBuild) : [])]) add(file);
    if (handoff?.root === root) for (const file of handoff.record.files) add(file);
    requireUnchangedPoses();
    previousOpen.capture({rawManifest: adapterManifest ?? rawManifest, files: fileHashes, playback});
  } else requireUnchangedPoses();
  const feedbackCatalog: FeedbackCatalog = {
    rig: manifest.id, bones: modelNames(modelMetadata, 'bones'), slots: modelNames(modelMetadata, 'slots'), animations,
    clock: report?.clock ?? null, clockAnimation: report?.animation ?? null,
    ...(frames && animations ? {frameClocks: declaredFrameClocks(frames, animations, report)} : {}),
    ...(discoverTurnDials(modelMetadata).length ? {turnDials: discoverTurnDials(modelMetadata)} : {}),
  };
  return {
    ...(scene ? {scene} : {}), ...(sceneCamera ? {sceneCamera} : {}), ...(direction ? {direction} : {}),
    ...(manifest.sets ? {setsHash: fileHashes.get(manifest.sets)!} : {}),
    referenceHashes: Object.fromEntries(manifest.references.map(r => [r.id, r.id === painting?.id ? painting.sha256 : fileHashes.get(r.path)!])),
    root, manifestPath, manifest, sourceHash: hash.digest('hex'), reviewedSource, files, report, frames, feedbackCatalog, handoff, handoffReason,
    ...(handoff?.flags ? {handoffInputs: handoff.flags} : {}),
    ...(buildRoot ? {buildRoot} : {}),
    ...(painting ? {sourcePainting: painting} : {}),
    ...(options.cwd ? {cwd: options.cwd} : {}),
    ...(options.handoffStarts ? {handoffStarts: options.handoffStarts} : {}),
    ...(options.originalProducerRoot ? {originalProducerRoot: options.originalProducerRoot} : {}),
    ...(options.selector !== undefined ? {selector: options.selector} : {}),
  };
}

/** Job lookup is fixed to its designation and this Review install, never the operator's shell. */
export function loadJobReview(input: string, root: string, selector?: JobSelector | null): Promise<ReviewPackage> {
  return loadReview(input, {cwd: root, handoffStarts: [root, fileURLToPath(new URL('..', import.meta.url))], strictSceneReport: true,
    ...(selector !== undefined ? {selector} : {})});
}
