import {createHash, type Hash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {stat} from 'node:fs/promises';

/** The same stream updates package identity, asset identity and any bytes retained for parsing. */
export async function hashManifestAsset(hash: Hash, path: string, full: string, collect: boolean,
  requireSize: (size: number) => void): Promise<{sha256: string; metadataChunks: Buffer[]}> {
  const before = await stat(full);
  requireSize(before.size);
  hash.update(path).update('\0').update(String(before.size)).update('\0');
  const fileHash = createHash('sha256');
  const metadataChunks: Buffer[] = [];
  let bytesRead = 0;
  for await (const chunk of createReadStream(full)) {
    bytesRead += chunk.length;
    requireSize(bytesRead);
    hash.update(chunk);
    fileHash.update(chunk);
    if (collect) metadataChunks.push(chunk);
  }
  const after = await stat(full);
  if (before.size !== after.size || before.mtimeMs !== after.mtimeMs || bytesRead !== before.size)
    throw assetChangedWhileHashing(path);
  return {sha256: fileHash.digest('hex'), metadataChunks};
}

export function assetChangedWhileHashing(path: string): Error {
  return new Error(`Asset ${path} changed while hashing; retry with stable package inputs`);
}
