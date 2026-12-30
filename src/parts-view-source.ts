import { realpath, readFile } from 'node:fs/promises';
import { relative, sep, isAbsolute, basename, dirname } from 'node:path';
import { refuse } from './correction-handoff.ts';
import { type LocalFile, type HashedFile, type PartsViewPackage } from './parts-view-types.ts';
import { createHash } from 'node:crypto';

/**
 * The file's real path, refused by name when it resolves outside `root`. The same invariant `safeFile` holds for a
 * review package: a symlink inside the package may not reach a file outside it, since the view hashes and serves it.
 */
export async function insideRoot(root: string, path: string, code: string, what: string): Promise<string> {
  const realRoot = await realpath(root), real = await realpath(path);
  const rel = relative(realRoot, real);
  if (!rel || rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) refuse(code, `${what} resolves outside ${basename(realRoot)}/`);
  return real;
}

export function hashBytes(abs: string, bytes: Buffer): LocalFile {
  return { abs, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
}

export async function hashFile(abs: string): Promise<LocalFile> {
  return hashBytes(abs, await readFile(abs));
}

/** `source.sha256`: sha256 over `<path>\t<sha256>\n` lines sorted by path bytewise (UTF-8). */
export function sourceSha256(files: readonly Pick<HashedFile, 'path' | 'sha256'>[]): string {
  const sorted = [...files].sort((a, b) => Buffer.compare(Buffer.from(a.path, 'utf8'), Buffer.from(b.path, 'utf8')));
  const hash = createHash('sha256');
  for (const f of sorted) hash.update(`${f.path}\t${f.sha256}\n`, 'utf8');
  return hash.digest('hex');
}

/** `abs` relative to `dir`, with POSIX separators. */
function relativeTo(dir: string, abs: string): string {
  const rel = relative(dir, abs);
  return sep === '/' ? rel : rel.split(sep).join('/');
}

/** The hashed files as the verdict records them: relative to the verdict file's directory. */
export function verdictSource(pkg: Pick<PartsViewPackage, 'files' | 'flagFiles' | 'verdictPath'>): { sha256: string; files: HashedFile[]; flags: { path: string; sha256: string }[] } {
  const dir = dirname(pkg.verdictPath);
  const files = pkg.files.map(f => ({ path: relativeTo(dir, f.abs), bytes: f.bytes, sha256: f.sha256 }));
  return { sha256: sourceSha256(files), files, flags: pkg.flagFiles.map(f => ({ path: relativeTo(dir, f.abs), sha256: f.sha256 })) };
}

/** Every file the package was loaded from still has the bytes it was loaded with. */
export async function assertPartsUnchanged(pkg: Pick<PartsViewPackage, 'files' | 'flagFiles' | 'paintingInRig'>): Promise<void> {
  if(pkg.paintingInRig&&await realpath(pkg.paintingInRig.declaredPath).catch(()=>null)!==pkg.paintingInRig.abs)refuse('PARTS_VIEW_SOURCE_CHANGED','declared painting path changed');
  for (const f of [...pkg.files, ...pkg.flagFiles]) {
    if (f.declaredPath && await realpath(f.declaredPath).catch(() => null) !== f.abs) refuse('PARTS_VIEW_SOURCE_CHANGED', 'declared input path changed');
    const now = await hashFile(f.abs).catch(() => null);
    if (!now || now.sha256 !== f.sha256) refuse('PARTS_VIEW_SOURCE_CHANGED', `${basename(f.abs)} changed after the view opened; reopen it to review what is on disk`);
  }
}
