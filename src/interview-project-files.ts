import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs';
import { join } from 'node:path';

export interface SetRef {path: string; sha256: string}

export const digest = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');

export function literalPath(path: unknown): path is string {
  return typeof path === 'string' && path.split('/').every(segment => segment !== '' && segment !== '.' && segment !== '..' && !/[\\:%\u0000-\u001f\u007f]/.test(segment));
}
export function checkedPath(root: string, path: string, directory = false): string {
  if (!literalPath(path)) throw new Error('Invalid project-relative path');
  let current = root;
  const segments = path.split('/');
  for (const [index, segment] of segments.entries()) {
    current = join(current, segment);
    const entry = lstatSync(current);
    if (!(directory || index < segments.length - 1 ? entry.isDirectory() : entry.isFile())) throw new Error('Expected literal directory or regular file');
  }
  return current;
}
export function readRegular(path: string, limit: number): Buffer {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > limit) throw new Error('File type or size exceeds interview limits');
    const bytes = Buffer.alloc(stat.size + 1);
    let length = 0;
    while (length < bytes.length) {
      const count = readSync(fd, bytes, length, bytes.length - length, null);
      if (!count) break;
      length += count;
    }
    if (length !== stat.size) throw new Error('File changed during read');
    return bytes.subarray(0, length);
  } finally { closeSync(fd); }
}

export function boundBytes(root: string, ref: SetRef): Buffer {
  const bytes = readRegular(checkedPath(root, ref.path), 64 * 1024 * 1024);
  if (digest(bytes) !== ref.sha256) throw new Error('Raw SHA-256 differs');
  return bytes;
}

export function observeRetainedSet(root: string, ref: SetRef): SetRef | null {
  try {
    if (['derived', 'outputs', 'scratch', 'node_modules', '.git'].includes(ref.path.split('/')[0]!)) return null;
    const bytes = readRegular(checkedPath(root, ref.path), 64 * 1024 * 1024);
    return { path: ref.path, sha256: digest(bytes) };
  } catch {
    return null;
  }
}
