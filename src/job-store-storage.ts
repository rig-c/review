import { Database, constants as sqliteConstants } from 'bun:sqlite';
import { chmodSync, lstatSync, mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { initializeJobSchema } from './job-store-schema.ts';

export function privateEntryIdentity(path: string, directory: boolean) {
  const info = lstatSync(path);
  if (!(directory ? info.isDirectory() : info.isFile()) || (info.mode & 0o077) !== 0 ||
      (!directory && info.nlink !== 1) || typeof process.getuid === 'function' && info.uid !== process.getuid()) return null;
  return {dev: info.dev, ino: info.ino};
}

export function openJobStorage(directory: string, readOnly: boolean) {
  if (!readOnly) mkdirSync(directory, { recursive: true, mode: 0o700 });
  const directInfo = privateEntryIdentity(directory, true);
  if (!directInfo) throw new Error('Expected a private job directory');
  const root = realpathSync(directory);
  const file = join(root, 'jobs.sqlite');
  if (readOnly) {
    const realInfo = lstatSync(root);
    if (directInfo.dev !== realInfo.dev || directInfo.ino !== realInfo.ino)
      throw new Error('State directory must not be a symlink');
    const fileInfo = privateEntryIdentity(file, false);
    if (!fileInfo) throw new Error('Expected a private job database');
    for (const suffix of ['-journal', '-wal', '-shm']) {
      try { lstatSync(file + suffix); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
        throw error;
      }
      throw new Error('Unrecovered SQLite sidecar present');
    }
    const db = new Database(file, sqliteConstants.SQLITE_OPEN_READONLY | sqliteConstants.SQLITE_OPEN_NOFOLLOW);
    return {root, db, identities: {directory: directInfo, file: fileInfo}};
  }
  try {
    if (!privateEntryIdentity(file, false)) throw new Error('Expected a private job database');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const db = new Database(file, { create: true });
  try {
    chmodSync(file, 0o600);
    db.exec('PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA busy_timeout=1000;');
    initializeJobSchema(db);
    const directoryInfo = privateEntryIdentity(root, true), fileInfo = privateEntryIdentity(file, false);
    if (!directoryInfo || !fileInfo) throw new Error('Expected private job storage');
    return {root, db, identities: {directory: directoryInfo, file: fileInfo}};
  } catch (error) {
    db.close();
    throw error;
  }
}
