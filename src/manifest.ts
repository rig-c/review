import {readSceneInspection,scenePlateBytes,type SceneInspection} from './scene-inspection.ts';
import {DIRECTION_MAX_BYTES, readCandidateDirection, readDirectionInspection, type DirectionInspection} from './direction-inspection.ts';
import {discoverTurnDials} from './turn-pad.ts';
import {fileURLToPath} from 'node:url';
import { createHash } from 'node:crypto';
import { toolVersions } from './versions.ts';
import type { FeedbackCatalog } from './feedback-validation.ts';
import { validatePoseSequence } from './pose.ts';
import { fail, parseReport, type ReportSeeds } from './report.ts';
import { readFile, realpath, stat, lstat, readdir } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { basename, dirname, relative, resolve, posix } from 'node:path';
import { isBuildRoot, parseHandoffDeclaration, resolveHandoff, type Handoff, type HandoffFlags } from './handoff.ts';
import { parsePanelComposition, type JobErrorCode, type JobFileIdentity, type JobPanelComposition,
  type JobPreviousBuild, type JobSelector } from './job-contract.ts';
import { exactObject, jobHash, parseFileRow } from './job-api.ts';
import { readCheckpointEvidenceBytes } from './job-checkpoint-evidence.ts';
import { JobError, jobId, jobPath, jobPathTextLimit, jobSha } from './job-validation.ts';
import { SCENE_CAMERA_REPORT_MAX_BYTES, type BoundSceneCamera } from '@rig-c/play/composed-take';
import { checkedPath } from './interview-project.ts';
import { object } from './value-checks.ts';

import {packagePath, string} from './manifest-path.ts';
import {
  previousBuildByteLimit, modelPagePaths, parsePreviousBuild, previousBuildFileError, previousBuildFiles,
  previousBuildInvalid, previousBuildLimit, previousModelPages,
} from './manifest-previous-build.ts';
import {
  choice, id, list, manifestObject, modelAnimations, modelNames, numberField as number, optionalNumber, optionalString,
  type PreviousOpenSource, type ReviewedSource, type ReviewManifest,
} from './manifest-fields.ts';
import {
  buildCheckPackage, folderManifest, safeFile, sourcePainting, SOURCE_PAINTING_ID, UnrecognizedOutputError, type SourcePainting,
} from './manifest-folder.ts';
import { declaredFrameClocks, parseFrames, type ReviewFrames } from './manifest-frames.ts';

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

export interface ReviewPackage { scene?:SceneInspection; sceneCamera?:BoundSceneCamera; direction?:DirectionInspection; setsHash?:string; referenceHashes?:Record<string,string>; root: string; manifestPath: string; manifest: ReviewManifest; sourceHash: string; reviewedSource:ReviewedSource; files: Set<string>; report:ReportSeeds|null; frames:ReviewFrames|null; feedbackCatalog:FeedbackCatalog;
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

export function readPreviousBuildFile(root: string, file: {path: string; sha256: string | null}, bytesRead?: number): Buffer {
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
  const paths = previousModelPages(build.model.path, read(build.model));
  if (paths.length !== build.pages.length || build.pages.some(page => !paths.includes(page.path)))
    throw previousBuildFileError(build.model.path, 'runtime pages differ from declared closure');
  read(build.atlas);
  for (const page of build.pages) read(page);
}

export function parseManifest(input: unknown): ReviewManifest {
  return parseReviewManifest(input,packagePath);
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

type CandidateSelector = Extract<JobSelector, {kind: 'candidate'}>;
type CandidateSealRefusal = Extract<JobErrorCode, 'JOB_CANDIDATE_RECEIPT_MISMATCH' | 'JOB_CANDIDATE_TAKE_SEAL_MISMATCH'>;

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

function admitCandidateTake(root: string, raw: Record<string, unknown>, selector: CandidateSelector) {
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

async function admitSceneReport(bytes: Uint8Array, path: string, root: string, model: JobFileIdentity, modelBytes: Buffer,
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

function parseReviewManifest(input: unknown, parsePath: typeof packagePath): ReviewManifest {
  const m = manifestObject(input, 'review'); if (m.schema !== 'rig-review/1') fail('schema', 'rig-review/1');
  const audio = m.audio === undefined ? {} : manifestObject(m.audio, 'audio');
  let panels: JobPanelComposition | undefined;
  if (m.panels !== undefined) {
    try { panels = parsePanelComposition(m.panels); }
    catch { panels = undefined; }
  }
  const manifest: ReviewManifest = {
    schema: 'rig-review/1', id: id(m.id, 'id'), title: string(m.title, 'title'), revision: string(m.revision, 'revision'),
    model: m.model === undefined ? undefined : parsePath(m.model, 'model'),
    ...(Object.hasOwn(m, 'sceneReport') ? {sceneReport: parseSceneReportPointer(m.sceneReport, parsePath)} : {}),
    ...(Object.hasOwn(m, 'previousBuild') ? {previousBuild: parsePreviousBuild(m.previousBuild)} : {}),
    ...(m.frames===undefined?{}:{frames:parsePath(m.frames,'frames')}),
    ...(m.direction===undefined?{}:{direction:parsePath(m.direction,'direction')}),
    ...(m.scene===undefined?{}:{scene:parsePath(m.scene,'scene')}),
    ...(m.sets===undefined?{}:{sets:parsePath(m.sets,'sets')}),
    motion:m.motion===undefined?undefined:parsePath(m.motion,'motion'),
    references: list(m.references, 'references', (v,f) => ({ id:id(v.id,f+'.id'), label:string(v.label,f+'.label'), type:choice(v.type,['image','video','pose'],f+'.type'), path:parsePath(v.path,f+'.path'), width:v.width===undefined?undefined:number(v.width,f+'.width',Number.EPSILON), height:v.height===undefined?undefined:number(v.height,f+'.height',Number.EPSILON) })),
    animations: list(m.animations,'animations',(v,f) => ({id:id(v.id,f+'.id'),label:optionalString(v.label,f+'.label'),duration:optionalNumber(v.duration,f+'.duration')})),
    checkpoints: list(m.checkpoints,'checkpoints',(v,f) => ({id:id(v.id,f+'.id'),title:string(v.title,f+'.title'),time:optionalNumber(v.time,f+'.time'),animation:optionalString(v.animation,f+'.animation'),reference:optionalString(v.reference,f+'.reference'),note:optionalString(v.note,f+'.note'),workspace:v.workspace === undefined ? undefined : choice(v.workspace,['modeling','motion'] as const,f+'.workspace'),axis:v.axis===undefined?undefined:(()=>{const a=manifestObject(v.axis,f+'.axis');return {id:id(a.id,f+'.axis.id'),value:number(a.value,f+'.axis.value',-Number.MAX_VALUE)};})(),camera:v.camera === undefined ? undefined : (() => {const c=manifestObject(v.camera,f+'.camera'); const zoom=number(c.zoom,f+'.camera.zoom',Number.EPSILON); return {zoom,x:number(c.x,f+'.camera.x',-Number.MAX_VALUE),y:number(c.y,f+'.camera.y',-Number.MAX_VALUE)};})()})),
    authoring:list(m.authoring,'authoring',(v,f)=>({label:string(v.label,f+'.label'),path:parsePath(v.path,f+'.path')})),
    axes:list(m.axes,'axes',(v,f)=>({id:id(v.id,f+'.id'),label:string(v.label,f+'.label'),animation:string(v.animation,f+'.animation'),min:number(v.min,f+'.min',-Number.MAX_VALUE),max:number(v.max,f+'.max',-Number.MAX_VALUE)})),
    ...(m.producer===undefined?{}:{producer:parseHandoffDeclaration(m.producer)}),
    ...(panels===undefined?{}:{panels}),
    audio:{clips:list(audio.clips,'audio.clips',(v,f)=>({id:id(v.id,f+'.id'),label:optionalString(v.label,f+'.label'),path:parsePath(v.path,f+'.path')})),cues:list(audio.cues,'audio.cues',(v,f)=>({id:id(v.id,f+'.id'),clip:string(v.clip,f+'.clip'),time:number(v.time,f+'.time'),animation:optionalString(v.animation,f+'.animation')}))}
  };
  if(manifest.model&&!manifest.model.endsWith('.model.json'))fail('model','compiled model path ending .model.json (the play runtime input)');
  if (manifest.sceneReport && !manifest.model)
    throw new JobError('SCENE_CAMERA_MODEL_MISMATCH', `SCENE_CAMERA_MODEL_MISMATCH: ${manifest.sceneReport.path} requires model`);
  if (manifest.previousBuild && !manifest.model) throw new JobError(previousBuildInvalid);
  if(manifest.sets&&!manifest.model)fail('sets','compiled model declaration');
  if(manifest.scene&&!manifest.direction)throw new Error('SCENE_REQUIRED: scene requires direction');
  if(manifest.direction&&!manifest.model)fail('direction','compiled model declaration');
  for (const c of manifest.checkpoints) { if(c.reference && !manifest.references.some(r=>r.id===c.reference)) fail(`checkpoint ${c.id}.reference`,'declared reference id'); if(c.animation && !manifest.animations.some(a=>a.id===c.animation)) fail(`checkpoint ${c.id}.animation`,'declared animation id'); }
  for (const c of manifest.audio.cues) { if(!manifest.audio.clips.some(a=>a.id===c.clip)) fail(`cue ${c.id}.clip`,'declared audio clip id'); if(c.animation && !manifest.animations.some(a=>a.id===c.animation)) fail(`cue ${c.id}.animation`,'declared animation id'); }
  for (const a of manifest.axes) { if(a.min >= a.max) fail(`axis ${a.id}`,'min < max'); if(!manifest.animations.some(v=>v.id===a.animation)) fail(`axis ${a.id}.animation`,'declared animation id'); }
  for(const c of manifest.checkpoints) if(c.axis){const a=manifest.axes.find(a=>a.id===c.axis!.id);if(!a)fail(`checkpoint ${c.id}.axis`,'declared axis id');if(c.axis.value<a.min||c.axis.value>a.max)fail(`checkpoint ${c.id}.axis.value`,`number in [${a.min}, ${a.max}]`);}
  return manifest;
}

function previousOpenPath(path: unknown, field = 'path'): string {
  if (typeof path !== 'string') throw new JobError(previousBuildInvalid,`${previousBuildInvalid}: ${field} requires a path`);
  if (path.length > jobPathTextLimit) throw previousBuildLimit('path code units', path.length, jobPathTextLimit, path);
  try { return jobPath(path); }
  catch { throw previousBuildFileError(path, 'expected a literal package-relative path'); }
}

function previousOpenFile(root: string, path: string): string {
  previousOpenPath(path);
  try { return checkedPath(root, path); }
  catch { throw previousBuildFileError(path, 'asset unavailable or outside package (symlinks refused)'); }
}

async function previousOpenAtlas(root: string, model: string, side: 'current' | 'previous', explicit?: string): Promise<string> {
  if (explicit !== undefined) {
    previousOpenPath(explicit);
    if (!explicit.endsWith('.atlas')) throw previousBuildFileError(explicit, 'expected atlas');
    return explicit;
  }
  const directory = posix.dirname(model);
  const candidates = (await readdir(resolve(root, directory),{withFileTypes:true}))
    .filter(entry => entry.isFile() && entry.name.endsWith('.atlas'))
    .map(entry => posix.join(directory, entry.name)).sort();
  if (candidates.length !== 1)
    throw new Error(`OPEN_PREVIOUS_ATLAS_AMBIGUOUS --${side}-atlas: expected one atlas beside ${JSON.stringify(model)}; candidates=${JSON.stringify(candidates)}`);
  return previousOpenPath(candidates[0]!);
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
  const {sealedPlayback,previousOpen}=options;
  const candidateSelector = options.selector?.kind === 'candidate' ? options.selector : undefined;
  if(previousOpen && (await lstat(resolve(input))).isSymbolicLink())
    throw previousBuildFileError(input, 'symlink input');
  const inputPath=await realpath(resolve(input));const directory=(await stat(inputPath)).isDirectory();
  if (candidateSelector && (directory || basename(inputPath) !== 'review.json' || inputPath !== resolve(input)))
    throw new JobError('JOB_SOURCE_MISMATCH');
  if(previousOpen && !directory && !(await stat(inputPath)).isFile())
    throw previousBuildFileError(input, 'expected a regular manifest or package directory');
  if(sealedPlayback&&(!directory||options.handoff!==false||inputPath!==resolve(input)))fail('sealed playback','literal folder with handoff disabled');
  if(directory&&!sealedPlayback){
    const namedManifest=resolve(inputPath,'review.json');
    const entry=await (previousOpen?lstat:stat)(namedManifest).catch(error=>{
      if((error as NodeJS.ErrnoException).code==='ENOENT')return null;
      throw error;
    });
    if(entry){
      if(previousOpen&&entry.isSymbolicLink())throw previousBuildFileError('review.json','symlink input');
      return loadReview(namedManifest,options);
    }
    // #149: a rig-parts build root without a model of its own opens as its check package, exactly as opening check/ does.
    const check=await buildCheckPackage(inputPath);if(check)return loadReview(check,options);}
  const manifestPath=inputPath;const root=directory?inputPath:await realpath(dirname(inputPath));
  const manifestBytes=directory?null:await readFile(manifestPath);
  let rawManifest: Record<string, unknown> | ReviewManifest;
  try {
    rawManifest=manifestBytes===null
      ? await folderManifest(root,parseManifest,!!sealedPlayback,previousOpen ? path=>previousOpenFile(root,path) : undefined)
      : object(JSON.parse(manifestBytes.toString('utf8')),'review');
  } catch (error) {
    if (previousOpen && error instanceof UnrecognizedOutputError)
      throw new Error(`OPEN_PREVIOUS_MODEL_MISSING ${previousOpen.side}: ${root}`);
    throw error;
  }
  const candidate = candidateSelector && admitCandidateTake(root, rawManifest as Record<string, unknown>, candidateSelector);
  const manifest=directory?rawManifest as ReviewManifest:parseReviewManifest(rawManifest,previousOpen?previousOpenPath:packagePath);
  const adapterManifest=previousOpen&&directory?structuredClone(manifest):undefined;
  if(previousOpen&&!manifest.model)throw new Error(`OPEN_PREVIOUS_MODEL_MISSING ${previousOpen.side}: ${root}`);
  const assetFile=async(path:string):Promise<string>=>{
    if(sealedPlayback&&!sealedPlayback.has(path))fail(path,'sealed playback file');
    const strictFile=sealedPlayback || candidate || (options.strictSceneReport && path===manifest.sceneReport?.path);
    const literal=previousOpen?previousOpenFile(root,path):strictFile?checkedPath(root,path):undefined;
    let full:string;
    try{full=await safeFile(root,path);}
    catch(e){if(path===manifest.frames&&['ENOENT','ENOTDIR'].includes((e as NodeJS.ErrnoException).code??''))throw new Error(`FRAMES_MISSING: ${path}: ${(e as Error).message}`);throw e;}
    if(literal!==undefined&&full!==literal)fail(path,'file without symlinks');
    return full;
  };
  const files = new Set([...(directory?[]:[relative(root,manifestPath)]),...manifest.references.map(v=>v.path),...manifest.authoring.map(v=>v.path),...manifest.audio.clips.map(v=>v.path)]);
  if (candidate) for (const path of candidate.bytes.keys()) files.add(path);
  if(manifest.frames)files.add(manifest.frames);
  if(manifest.direction)files.add(manifest.direction);
  if(manifest.sets)files.add(manifest.sets);
  const rootFile=async(name:string):Promise<string|undefined>=>{try{await safeFile(root,name);return name;}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return undefined;throw e;}};
  const authoringPath=(name:string):string|undefined=>{const paths=manifest.authoring.filter(v=>posix.basename(v.path)===name);return paths.length===1?paths[0].path:undefined;};
  const rigPath=manifest.model??await rootFile('skeleton.json')??authoringPath('skeleton.json')??await rootFile('skeleton.skel')??authoringPath('skeleton.skel');
  const motionPath=sealedPlayback||candidate?undefined:manifest.motion??await rootFile('motion.json')??authoringPath('motion.json');
  if(rigPath)files.add(rigPath);if(motionPath)files.add(motionPath);
  let modelBytesHash:string|null=null;
  let playback:PreviousOpenSource['playback']|undefined;
  if(manifest.model) {
    files.add(manifest.model);
    if(previousOpen){
      const path=previousOpenPath(manifest.model);
      try {checkedPath(root,path);}
      catch(error){
        if ((error as NodeJS.ErrnoException).code==='ENOENT')
          throw new Error(`OPEN_PREVIOUS_MODEL_MISSING ${previousOpen.side}: ${path}`);
        throw previousBuildFileError(path,'model unavailable or outside package (symlinks refused)');
      }
    }
    const bytes=previousOpen
      ? readPreviousBuildFile(root,{path:previousOpenPath(manifest.model),sha256:null},0)
      : await readFile(await assetFile(manifest.model));
    modelBytesHash=jobHash(bytes);
    if (candidate && modelBytesHash !== candidate.direction.model.sha256) throw new JobError('JOB_SOURCE_MISMATCH');
    if(sealedPlayback&&modelBytesHash!==sealedPlayback.get(manifest.model))fail(manifest.model,'sealed playback hash');
    const pages=previousOpen?previousModelPages(manifest.model,bytes,true)
      :modelPagePaths(manifest.model,object(JSON.parse(bytes.toString('utf8')),'model'),!!sealedPlayback);
    for (const path of pages) files.add(path);
    if(previousOpen){
      const atlasPath=await previousOpenAtlas(root,manifest.model,previousOpen.side,previousOpen.atlas);
      let size=bytes.length;
      const seal=(path:string)=>{
        const data=readPreviousBuildFile(root,{path:previousOpenPath(path),sha256:null},size);
        size+=data.length;
        return {path,sha256:jobHash(data)};
      };
      playback={model:{path:manifest.model,sha256:modelBytesHash},atlas:seal(atlasPath),pages:pages.map(seal)};
    }
  }
  for(const r of manifest.references.filter(r=>r.type==='pose')) {
    const pose=object(JSON.parse(await readFile(await (previousOpen||candidate?assetFile(r.path):safeFile(root,r.path)),'utf8')),`pose ${r.id}`);
    if(pose.spec==='rig-pose-sequence/1'){validatePoseSequence(pose,`pose ${r.id}`);continue;}
    if(pose.schema!=='rig-review-pose/1'||pose.coordinateSystem!=='image-pixels-y-down') fail(`pose ${r.id}`,'rig-review-pose/1 with image-pixels-y-down coordinates');
    number(pose.width,`pose ${r.id}.width`,Number.EPSILON); number(pose.height,`pose ${r.id}.height`,Number.EPSILON);
    const joints=list(pose.joints,`pose ${r.id}.joints`,(v,f)=>({id:id(v.id,f+'.id'),x:number(v.x,f+'.x',-Number.MAX_VALUE),y:number(v.y,f+'.y',-Number.MAX_VALUE),parent:optionalString(v.parent,f+'.parent')}));
    for(const j of joints) if(j.parent&&!joints.some(v=>v.id===j.parent&&v.id!==j.id)) fail(`pose ${r.id} joint ${j.id}.parent`,'another declared joint id');
  }
  const reportPath=files.has('report.json')?'report.json':authoringPath('report.json');let report:ReportSeeds|null=null;let frames:ReviewFrames|null=null;let modelMetadata:Record<string,unknown>|null=null;let directionInput:unknown;
  let sceneReportBytes: Buffer | undefined;
  let sceneModelBytes: Buffer | undefined;
  if (manifest.sceneReport) files.add(manifest.sceneReport.path);
  // The handoff files are hashed beside the package: their record joins the reviewed identity (and so the session file).
  const {handoff,reason:handoffReason}=options.handoff===false||candidate?{handoff:null,reason:null}:
    await resolveHandoff(root,manifest.producer,options.handoff,{starts:options.handoffStarts??[options.cwd??process.cwd()],originalProducerRoot:options.originalProducerRoot});
  // #329: the source painting the handoff knows is the first reference, outside the package's own files.
  const painting=sourcePainting(manifest,handoff,directory);
  const current=options.selector?.kind==='current';
  let scene:SceneInspection|undefined;
  const sceneBytes=new Map<string,Buffer>();
  if(manifest.scene){
    if(current)throw new Error('SCENE_SOURCE_MISMATCH: '+manifest.scene);
    const sceneFile=previousOpen?await assetFile(manifest.scene):undefined;
    let bytes:Buffer;try{bytes=await readFile(sceneFile??await safeFile(root,manifest.scene));}catch{throw new Error('SCENE_REQUIRED: '+manifest.scene);}
    if(bytes.length>DIRECTION_MAX_BYTES)throw new Error('SCENE_SOURCE_MISMATCH: '+manifest.scene);
    const dirBytes=await readFile(await (previousOpen?assetFile(manifest.direction!):safeFile(root,manifest.direction!)));
    const direction=readDirectionInspection(JSON.parse(dirBytes.toString()),{path:manifest.direction!,sha256:createHash('sha256').update(dirBytes).digest('hex')},{path:manifest.model!,sha256:modelBytesHash!});
    const sha256=createHash('sha256').update(bytes).digest('hex');
    if(direction.scene?.path!==manifest.scene||direction.scene.sha256!==sha256)throw new Error('SCENE_SOURCE_MISMATCH: '+manifest.scene);
    const model=object(JSON.parse((await readFile(await safeFile(root,manifest.model!))).toString()),'model');
    let sceneInput:unknown;try{sceneInput=JSON.parse(bytes.toString());}catch{throw new Error('SCENE_SOURCE_MISMATCH: '+manifest.scene);}
    scene=readSceneInspection(sceneInput,{path:manifest.scene,sha256},direction,model);
    sceneBytes.set(manifest.scene,bytes);sceneBytes.set(manifest.direction!,dirBytes);
    for(const [path,bytes] of await scenePlateBytes(root,scene))sceneBytes.set(path,bytes);
    for(const path of sceneBytes.keys())files.add(path);
  }
  if (manifest.previousBuild) admitPreviousBuild(root, manifest.previousBuild);
  const hash = createHash('sha256');hash.update(JSON.stringify(manifest));hash.update('\0');const fileHashes=new Map<string,string>();
  for (const p of [...files].sort()) {
    const candidateBytes = candidate?.bytes.get(p);
    if (candidateBytes) {
      hash.update(p).update('\0').update(String(candidateBytes.length)).update('\0').update(candidateBytes);
      fileHashes.set(p, jobHash(candidateBytes));
      continue;
    }
    const sceneReport = manifest.sceneReport?.path === p ? manifest.sceneReport : undefined;
    const fileHash = createHash('sha256');
    const metadataChunks: Buffer[] = [];
    const isDirection = p === manifest.direction;
    const requireReportSize = (size: number) => {
      if (sceneReport && size > SCENE_CAMERA_REPORT_MAX_BYTES)
        throw new JobError('SCENE_CAMERA_REPORT_TOO_LARGE',
          `SCENE_CAMERA_REPORT_TOO_LARGE: ${p}: observed ${size} raw report bytes with a cap of ${SCENE_CAMERA_REPORT_MAX_BYTES} bytes`);
    };
    let bytesRead = 0;
    try {
      const full = await assetFile(p);
      const before = await stat(full);
      requireReportSize(before.size);
      hash.update(p).update('\0').update(String(before.size)).update('\0');
      if (isDirection && before.size > DIRECTION_MAX_BYTES) throw new Error('DIRECTION_SIZE: direction exceeds 256 KiB');
      for await (const chunk of createReadStream(full)) {
        bytesRead += chunk.length;
        requireReportSize(bytesRead);
        if (isDirection && bytesRead > DIRECTION_MAX_BYTES) throw new Error('DIRECTION_SIZE: direction exceeds 256 KiB');
        hash.update(chunk);
        fileHash.update(chunk);
        if (p === reportPath || p === manifest.model || isDirection || p === manifest.frames || sceneReport) metadataChunks.push(chunk);
      }
      const after = await stat(full);
      if (before.size !== after.size || before.mtimeMs !== after.mtimeMs)
        throw new Error(`Asset ${p} changed while hashing; retry with stable package inputs`);
    } catch (error) {
      if (!sceneReport || (error instanceof JobError && error.code === 'SCENE_CAMERA_REPORT_TOO_LARGE')) throw error;
      const missing = ['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM'].includes((error as NodeJS.ErrnoException).code ?? '');
      const code = missing ? 'SCENE_REQUIRED' : 'SCENE_SOURCE_MISMATCH';
      throw new JobError(code, `${code}: ${p}`);
    }
    fileHashes.set(p, fileHash.digest('hex'));
    if (sceneBytes.has(p) && createHash('sha256').update(sceneBytes.get(p)!).digest('hex') !== fileHashes.get(p))
      throw new Error('SCENE_SOURCE_MISMATCH: ' + p);
    if (sceneReport && fileHashes.get(p) !== sceneReport.sha256)
      throw new JobError('SCENE_SOURCE_MISMATCH', `SCENE_SOURCE_MISMATCH: ${p}`);
    if(sealedPlayback&&fileHashes.get(p)!==sealedPlayback.get(p))fail(p,'sealed playback hash');
    // The parser and package hash consume the same bytes, never two file reads.
    if (sceneReport) sceneReportBytes = Buffer.concat(metadataChunks);
    if (p === manifest.model) {
      if (fileHashes.get(p) !== modelBytesHash) throw new Error(`Model ${p} changed while hashing; retry with stable package inputs`);
      const bytes = Buffer.concat(metadataChunks);
      modelMetadata = object(JSON.parse(bytes.toString('utf8')), 'model');
      if (manifest.sceneReport) sceneModelBytes = bytes;
    }
    if(isDirection)directionInput=JSON.parse(Buffer.concat(metadataChunks).toString('utf8'));
    if(p===reportPath&&!sceneReport){let value:unknown;try{value=JSON.parse(Buffer.concat(metadataChunks).toString('utf8'));}catch(e){throw new Error(`${p}: ${e instanceof Error?e.message:String(e)}`);}report=parseReport(value,p);}
    if(p===manifest.frames)frames=parseFrames(Buffer.concat(metadataChunks).toString('utf8'),p,fileHashes.get(p)!);
  }
  if (candidate && fileHashes.get('review.json') !== jobHash(manifestBytes!))
    throw new JobError('JOB_SOURCE_MISMATCH');
  if(painting){hash.update(SOURCE_PAINTING_ID);hash.update('\0');hash.update(painting.sha256);hash.update('\0');}
  // #192: the root is `check/` whether the folder or its review.json was opened, so the build root is kept either way.
  const buildRoot=!sealedPlayback&&!candidate&&basename(root)==='check'&&await isBuildRoot(dirname(root))?dirname(root):undefined;
  const reviewedSource:ReviewedSource={packageRevision:manifest.revision,...await toolVersions(),rig:rigPath?{path:rigPath,sha256:fileHashes.get(rigPath)!}:null,motion:motionPath?{path:motionPath,sha256:fileHashes.get(motionPath)!}:null,...(handoff?{handoff:handoff.record}:{})};
  const direction=candidate?.direction ?? (manifest.direction?readDirectionInspection(directionInput,{path:manifest.direction,sha256:fileHashes.get(manifest.direction)!},reviewedSource.rig,current?{current:true}:undefined):undefined);
  const sceneCamera=manifest.sceneReport?await admitSceneReport(sceneReportBytes!,manifest.sceneReport.path,root,
    reviewedSource.rig!,sceneModelBytes!,assetFile,direction):null;
  const animations=modelAnimations(modelMetadata);
  if (candidate && !sceneCamera && animations?.find(clip => clip.name === candidate.direction.candidateClip)?.duration !== candidate.direction.take.duration)
    throw new JobError('DIRECTION_TAKE_MISMATCH');
  if(previousOpen&&playback){
    if(manifestBytes&&fileHashes.get(relative(root,manifestPath))!==jobHash(manifestBytes))
      throw previousBuildFileError(manifestPath,'manifest changed during load');
    const add=({path,sha256}:JobFileIdentity)=>{
      if(fileHashes.has(path)&&fileHashes.get(path)!==sha256)throw previousBuildFileError(path,'asset changed during load');
      previousOpenFile(root,path);
      fileHashes.set(path,sha256);
    };
    for(const file of [playback.model,playback.atlas,...playback.pages,...(manifest.previousBuild?previousBuildFiles(manifest.previousBuild):[])])add(file);
    if(handoff?.root===root)for(const file of handoff.record.files)add(file);
    previousOpen.capture({rawManifest:adapterManifest??rawManifest,files:fileHashes,playback});
  }
  const feedbackCatalog:FeedbackCatalog={rig:manifest.id,bones:modelNames(modelMetadata,'bones'),slots:modelNames(modelMetadata,'slots'),animations,clock:report?.clock??null,clockAnimation:report?.animation??null,...(frames&&animations?{frameClocks:declaredFrameClocks(frames,animations,report)}:{}),...(discoverTurnDials(modelMetadata).length?{turnDials:discoverTurnDials(modelMetadata)}:{})};
  return {...(scene?{scene}:{}),...(sceneCamera?{sceneCamera}:{}),...(direction?{direction}:{}),...(manifest.sets?{setsHash:fileHashes.get(manifest.sets)!}:{}),referenceHashes:Object.fromEntries(manifest.references.map(r=>[r.id,r.id===painting?.id?painting.sha256:fileHashes.get(r.path)!])),root,manifestPath,manifest,sourceHash:hash.digest('hex'),reviewedSource,files,report,frames,feedbackCatalog,handoff,handoffReason,...(handoff?.flags?{handoffInputs:handoff.flags}:{}),...(buildRoot?{buildRoot}:{}),...(painting?{sourcePainting:painting}:{}),...(options.cwd?{cwd:options.cwd}:{}),...(options.handoffStarts?{handoffStarts:options.handoffStarts}:{}),...(options.originalProducerRoot?{originalProducerRoot:options.originalProducerRoot}:{}),...(options.selector!==undefined?{selector:options.selector}:{})};
}

/** Job lookup is fixed to its designation and this Review install, never the operator's shell. */
export function loadJobReview(input: string, root: string, selector?: JobSelector | null): Promise<ReviewPackage> {
  return loadReview(input, {cwd: root, handoffStarts: [root, fileURLToPath(new URL('..', import.meta.url))], strictSceneReport: true,
    ...(selector !== undefined ? {selector} : {})});
}
