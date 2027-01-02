import { constants } from 'node:fs';
import { lstat, open, readdir, realpath } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, posix, relative, resolve, sep } from 'node:path';
import { HandoffError } from './handoff-config.ts';
import { sha256 } from './retarget.ts';

const MAX_LISTED = 4096;
/** #329: the fixed name a discovered handoff's source painting has beside its config. */
const DISCOVERED_PAINTING = 'painting.png';
const UNSAFE_PATH_CHARS = /[:\\%?#\x00-\x1f\x7f]/;

export const inside = (base: string, path: string, allowSelf = false) => {
  const rel = relative(base, path);
  return rel === '' ? allowSelf : rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel);
};

const errorCode = (e: unknown) => (e as NodeJS.ErrnoException).code ?? '';

export async function exists(path: string): Promise<boolean> {
  try { await lstat(path); return true; }
  catch (e) { if (errorCode(e) === 'ENOENT' || errorCode(e) === 'ENOTDIR') return false; throw e; }
}

/** A path's own entry (never followed) is of this kind; absent or another kind is false. */
export async function entryIs(path: string, kind: 'file' | 'dir'): Promise<boolean> {
  try {
    const info = await lstat(path);
    return kind === 'file' ? info.isFile() : info.isDirectory();
  } catch (e) {
    if (errorCode(e) === 'ENOENT' || errorCode(e) === 'ENOTDIR') return false;
    throw e;
  }
}

/** The path as written with its parent chain canonicalized (so /tmp → /private/tmp is not an escape); null when the parent is missing. */
export async function writtenPath(value: string): Promise<string | null> {
  const lexical = resolve(value);
  try { return join(await realpath(dirname(lexical)), basename(lexical)); }
  catch (e) { if (errorCode(e) === 'ENOENT' || errorCode(e) === 'ENOTDIR') return null; throw e; }
}

/**
 * One handoff path: it must exist, its canonical location must stay inside `base`, and it must be the expected kind.
 * `lexicalInside` says whether the path as written was inside the root, so a canonical escape is named a symlink escape.
 */
export async function contained(base: string, path: string, field: string, kind: 'file' | 'dir', lexicalInside: boolean): Promise<string> {
  if (!(await exists(path))) throw new HandoffError('HANDOFF_INPUT_MISSING', field, `${path} does not exist`);
  let real: string;
  try { real = await realpath(path); }
  catch (e) {
    if (errorCode(e) === 'ENOENT' || errorCode(e) === 'ELOOP') throw new HandoffError('HANDOFF_SYMLINK_ESCAPE', field, `${path} is a dangling or looping symlink`);
    throw e;
  }
  if (!inside(base, real, kind === 'dir')) {
    if (lexicalInside) throw new HandoffError('HANDOFF_SYMLINK_ESCAPE', field, `${path} resolves outside ${base} (symlinks may not escape)`);
    throw new HandoffError('HANDOFF_PATH_OUTSIDE_ROOT', field, `${path} is outside ${base}`);
  }
  const info = await lstat(real);
  if (kind === 'file' ? !info.isFile() : !info.isDirectory()) {
    throw new HandoffError('HANDOFF_INPUT_INVALID', field, `${path} is not a ${kind === 'file' ? 'regular file' : 'directory'}`);
  }
  return real;
}

/** Read a regular file through a single O_NOFOLLOW | O_NONBLOCK descriptor so swap/FIFO races cannot pass. */
export async function readRegularBytes(path: string, field: string): Promise<Buffer> {
  let handle;
  try {
    handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (e) {
    const c = errorCode(e);
    if (c === 'ELOOP') throw new HandoffError('HANDOFF_SYMLINK_ESCAPE', field, `${path} is a symlink or looping symlink`);
    if (c === 'ENOENT' || c === 'ENOTDIR') throw new HandoffError('HANDOFF_INPUT_MISSING', field, `${path} does not exist`);
    if (c === 'ENXIO') throw new HandoffError('HANDOFF_INPUT_INVALID', field, `${path} is not a regular file`);
    throw e;
  }
  try {
    const info = await handle.stat();
    if (!info.isFile()) throw new HandoffError('HANDOFF_INPUT_INVALID', field, `${path} is not a regular file`);
    return await handle.readFile();
  } finally {
    await handle.close();
  }
}

export async function hashFile(path: string, field: string): Promise<string> {
  return sha256(await readRegularBytes(path, field));
}

export function isPortableConfigRelative(value: string): boolean {
  return !isAbsolute(value) && !UNSAFE_PATH_CHARS.test(value) &&
    value.split('/').every(part => part !== '' && part !== '.' && part !== '..');
}

/** A CLI path: written relative to the working directory or absolute; canonical inside the package root. */
export async function flagPath(root: string, value: string, field: string, kind: 'file' | 'dir'): Promise<string> {
  const lexical = resolve(value);
  // The parent chain is canonicalized so a platform alias (/tmp → /private/tmp) is not taken for an escape; the last
  // component is left as written so a symlink there is named as one.
  let parent: string;
  try { parent = await realpath(dirname(lexical)); }
  catch (e) {
    if (errorCode(e) === 'ENOENT' || errorCode(e) === 'ENOTDIR') throw new HandoffError('HANDOFF_INPUT_MISSING', field, `${value} does not exist`);
    throw e;
  }
  const written = join(parent, basename(lexical));
  return contained(root, written, field, kind, inside(root, written, kind === 'dir'));
}

/** A review.json `producer` path: literal, portable, relative to the package root. */
export async function blockPath(root: string, value: unknown, field: string, kind: 'file' | 'dir'): Promise<string> {
  if (typeof value !== 'string' || !value) throw new HandoffError('HANDOFF_PATH_INVALID', field, 'expected a nonempty literal relative path');
  if (isAbsolute(value) || /^[a-zA-Z]:/.test(value) || value.split('/').includes('..')) {
    throw new HandoffError('HANDOFF_PATH_OUTSIDE_ROOT', field, `${value} leaves the package root (absolute or ..)`);
  }
  if (UNSAFE_PATH_CHARS.test(value) || value.split('/').some(s => !s || s === '.') || posix.normalize(value) !== value) {
    throw new HandoffError('HANDOFF_PATH_INVALID', field, `${value} is not a literal portable relative path`);
  }
  return contained(root, join(root, value), field, kind, true);
}

/**
 * #329: the painting beside a discovered config — `field` is the config's own place with its file name swapped — or
 * undefined when nothing is there. `strict` (a place outside the opened folder) refuses any symlink, as for the config.
 */
export async function discoveredPainting(base: string, config: string, configField: string, strict: boolean): Promise<string | undefined> {
  const path = join(dirname(config), DISCOVERED_PAINTING), field = posix.join(posix.dirname(configField), DISCOVERED_PAINTING);
  if (!(await exists(path))) return undefined;
  const real = await contained(base, path, field, 'file', true);
  if (strict && real !== path) throw new HandoffError('HANDOFF_SYMLINK_ESCAPE', field, `${path} is a symlink; only the file beside the config is discovered`);
  return real;
}

/** Regular files directly in `dir` (a fixed directory, not a search); each must stay inside `base`. */
export async function listed(base: string, dir: string, field: string): Promise<string[]> {
  const entries = (await readdir(dir, { withFileTypes: true })).filter(e => !e.isDirectory()).map(e => e.name)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  if (entries.length > MAX_LISTED) throw new HandoffError('HANDOFF_INPUT_INVALID', field, `${dir} holds more than ${MAX_LISTED} files`);
  const out: string[] = [];
  for (const name of entries) {
    const real = await contained(base, join(dir, name), `${field}/${name}`, 'file', true).catch(e => {
      if (e instanceof HandoffError && e.code === 'HANDOFF_INPUT_INVALID') return null;
      throw e;
    });
    if (real) out.push(real);
  }
  return out;
}
