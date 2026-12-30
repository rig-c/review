import {isAbsolute, posix} from 'node:path';
import {exactObject, parseFileRow} from './job-api.ts';
import {JOB_PREVIOUS_BUILD_SCHEMA, type JobFileIdentity, type JobPreviousBuild} from './job-contract.ts';
import {readCheckpointEvidenceBytes} from './job-checkpoint-evidence.ts';
import {JobError, jobPathTextLimit} from './job-validation.ts';
import {packagePath, string} from './manifest-path.ts';
import {fail} from './report.ts';
import {object} from './value-checks.ts';

export const previousBuildInvalid = 'JOB_PREVIOUS_BUILD_INVALID';
export const previousBuildByteLimit = 64 * 1024 * 1024;
const previousBuildPageLimit = 64;
const previousBuildTextLimit = 128;
const previousBuildMapLimit = 256;
const previousBuildDeclarationLimit = 64 * 1024;

export function previousBuildLimit(bound: string, found: number, limit: number, path?: string): JobError {
  return new JobError(previousBuildInvalid, `${previousBuildInvalid}: ${bound} found=${found} limit=${limit}` +
    (path === undefined ? '' : ` path=${JSON.stringify(path)}`));
}

export function previousBuildFileError(path: string, reason: string): JobError {
  return new JobError(previousBuildInvalid, `${previousBuildInvalid}: ${reason} path=${JSON.stringify(path)}`);
}

function previousBuildText(field: string, value: unknown): string {
  if (typeof value !== 'string') throw new JobError(previousBuildInvalid);
  const size = Buffer.byteLength(value);
  if (size > previousBuildTextLimit) throw previousBuildLimit(field + ' UTF-8 bytes', size, previousBuildTextLimit);
  if (!value.trim() || /[\x00-\x1f\x7f]/.test(value)) throw new JobError(previousBuildInvalid);
  return value;
}

function previousBuildFile(field: string, value: unknown): JobFileIdentity {
  if (value && typeof value === 'object' && 'path' in value &&
      typeof value.path === 'string' && value.path.length > jobPathTextLimit)
    throw previousBuildLimit(field + '.path code units', value.path.length, jobPathTextLimit);
  try { return parseFileRow(value, previousBuildInvalid); }
  catch { throw new JobError(previousBuildInvalid, `${previousBuildInvalid}: ${field} requires a literal package-relative path and SHA-256`); }
}

export function previousBuildFiles(build: JobPreviousBuild): readonly JobFileIdentity[] {
  return [build.model, build.atlas, ...build.pages];
}

export function parsePreviousBuild(raw: unknown): JobPreviousBuild {
  const item = exactObject(raw, ['schema', 'label', 'currentLabel', 'model', 'atlas', 'pages', 'clipMap'], previousBuildInvalid);
  if (item.schema !== JOB_PREVIOUS_BUILD_SCHEMA || !Array.isArray(item.pages)) throw new JobError(previousBuildInvalid);
  if (item.pages.length > previousBuildPageLimit) throw previousBuildLimit('pages count', item.pages.length, previousBuildPageLimit);
  const map = item.clipMap;
  if (!map || typeof map !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(map)))
    throw new JobError(previousBuildInvalid);
  const clips = Object.entries(map);
  if (clips.length > previousBuildMapLimit) throw previousBuildLimit('clipMap entries', clips.length, previousBuildMapLimit);
  const build: JobPreviousBuild = {
    schema: JOB_PREVIOUS_BUILD_SCHEMA,
    label: previousBuildText('label', item.label),
    currentLabel: previousBuildText('currentLabel', item.currentLabel),
    model: previousBuildFile('model', item.model),
    atlas: previousBuildFile('atlas', item.atlas),
    pages: Array.from(item.pages, (page, index) => previousBuildFile(`pages[${index}]`, page)),
    clipMap: Object.fromEntries(clips.map(([current, previous]) =>
      [previousBuildText('clipMap key', current), previousBuildText('clipMap value', previous)])),
  };
  const size = Buffer.byteLength(JSON.stringify(build));
  if (size > previousBuildDeclarationLimit) throw previousBuildLimit('declaration bytes', size, previousBuildDeclarationLimit);
  if (!build.model.path.endsWith('.model.json')) throw previousBuildFileError(build.model.path, 'expected compiled model');
  if (!build.atlas.path.endsWith('.atlas')) throw previousBuildFileError(build.atlas.path, 'expected atlas');
  const invalidPage = build.pages.find(page => !/\.(png|jpe?g|webp)$/i.test(page.path));
  if (invalidPage) throw previousBuildFileError(invalidPage.path, 'expected page image');
  const paths = new Set<string>();
  for (const file of previousBuildFiles(build)) {
    if (paths.has(file.path)) throw previousBuildFileError(file.path, 'duplicate asset');
    paths.add(file.path);
  }
  return build;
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

export function modelPagePaths(modelPath: string, model: Record<string, unknown>, sealedPlayback = false): string[] {
  if (model.spec !== 'rigc-compiled/3') fail('model.spec', 'rigc-compiled/3, produced by a gated rigc build');
  if (!Array.isArray(model.pages)) fail('model.pages', 'array');
  return model.pages.map(page => {
    const name = string(object(page, 'model.pages[]').name, 'model.pages[].name');
    if(isAbsolute(name)||/[:\\%?#\x00-\x1f]/.test(name)||name.split('/').some(v=>!v))fail('model.pages[].name','literal relative model page path');
    if(sealedPlayback&&!/\.(png|jpe?g|webp)$/i.test(packagePath(name,'model.pages[].name')))fail('model.pages[].name','literal build page image');
    return packagePath(posix.join(posix.dirname(modelPath), name), 'model page resolved inside package');
  });
}

export function previousModelPages(path: string, bytes: Buffer, strict = false): string[] {
  try {
    const model = object(JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes)), 'previousBuild.model');
    if (Array.isArray(model.pages) && model.pages.length > previousBuildPageLimit)
      throw previousBuildLimit('model pages count', model.pages.length, previousBuildPageLimit, path);
    if (strict && Array.isArray(model.pages)) for (const page of model.pages) {
      const name=object(page,'model.pages[]').name;
      if (typeof name==='string' && name.length>jobPathTextLimit)
        throw previousBuildLimit('page path code units',name.length,jobPathTextLimit,path);
    }
    const paths = modelPagePaths(path, model, strict);
    const modelUrl = new URL(path.split('/').map(encodeURIComponent).join('/'), 'http://127.0.0.1/');
    const runtimePaths = (model.pages as {name: string}[])
      .map(page => decodeURIComponent(new URL(page.name, modelUrl).pathname.slice(1)));
    if (new Set(paths).size !== paths.length || paths.some((page, index) => runtimePaths[index] !== page))
      throw previousBuildFileError(path, 'runtime pages differ from declared closure');
    return paths;
  } catch (error) {
    if (error instanceof JobError && error.code === previousBuildInvalid) throw error;
    throw previousBuildFileError(path, 'invalid compiled model or runtime page');
  }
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
