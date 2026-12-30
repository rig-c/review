import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { type InstalledTool } from './producer.ts';

export const REBUILD_SCHEMA = 'rig-review-rebuild/1';

export class RebuildError extends Error { constructor(readonly code: string, detail: string) { super(`${code}: ${detail}`); } }

export const bad = (detail: string): never => { throw new RebuildError('REBUILD_REQUEST_INVALID', detail); };

export const tool = (t: InstalledTool) => ({ package: t.package, version: t.version });

/** The configured state root may be an alias. Scratch descendants must be literal directories. */
export function assertScratchPath(root: string, ...segments: string[]): void {
  let path = root;
  for (const segment of segments) {
    path = join(path, segment);
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (!stat) break;
    if (stat.isSymbolicLink()) throw new RebuildError('REBUILD_STATE_REDIRECTED', 'scratch path contains a symbolic link');
  }
}
