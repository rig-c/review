import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { digest, literalPath } from '../../src/interview-project.ts';

const createArchiveSha = '68034a42a70765ddda434195b945c9d87da85cf86443c657c31848ee163a8096';

export async function inventory(root: string, prefix = ''): Promise<Record<string, string>> {
  const result: Record<string, string> = Object.create(null);
  const entries = await readdir(join(root, prefix), {withFileTypes: true});
  for (const entry of entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
    const path = prefix + entry.name;
    assert(literalPath(path), path);
    if (entry.isDirectory()) Object.assign(result, await inventory(root, path + '/'));
    else {
      assert(entry.isFile(), `CHECKPOINT_NOT_REGULAR: ${path}`);
      result[path] = digest(await readFile(join(root, path)));
    }
  }
  return result;
}

export function verifyArchive(bytes: Buffer) {
  assert.equal(digest(bytes), createArchiveSha, 'CREATE_ARCHIVE_SHA');
}
