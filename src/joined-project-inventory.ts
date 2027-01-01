import { readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { checkedPath, literalPath, type SetRef } from './interview-project-files.ts';
import { packagePath } from './manifest-path.ts';
import { record } from './value-checks.ts';

function invalid(): never {
  throw new Error('Invalid joined file inventory');
}

/** Draft groups can share a file only when they agree on its digest. */
export function registerFiles(files: Map<string, string>, refs: unknown[], prefix?: string): string[] {
  const paths = new Set<string>();
  for (const ref of refs) {
    const {path, sha256} = record(ref) ?? {};
    if (!literalPath(path) || (prefix !== undefined && !path.startsWith(prefix + '/')) ||
        typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sha256)) invalid();
    packagePath(path);
    if (paths.has(path) || (files.has(path) && files.get(path) !== sha256)) invalid();
    paths.add(path);
    files.set(path, sha256);
  }
  return [...paths];
}

/** Assets have paths only. Inspected model and handoff bindings also require their recorded digest. */
export function assertPackageCoverage(pkg: string, root: string, files: ReadonlyMap<string, string>,
  assets: ReadonlySet<string>, rig: SetRef, config: SetRef, handoff: readonly SetRef[]): void {
  const key = (path: string) => relative(pkg, join(root, path)).split(sep).join('/');
  const matches = (ref: SetRef) => Object.hasOwn(ref, 'path') && Object.hasOwn(ref, 'sha256') &&
    typeof ref.sha256 === 'string' && files.get(key(ref.path)) === ref.sha256;
  for (const file of assets) if (!files.has(key(file))) invalid();
  if (!matches(rig) || !matches(config) || key(config.path) !== 'config.json') invalid();
  let foundConfig = false;
  for (const [index, file] of handoff.entries()) {
    if (!Object.hasOwn(handoff, index) || !matches(file)) invalid();
    if (file.path === config.path) foundConfig = true;
  }
  if (!foundConfig || !files.has('out/parts.json') || ![...files.keys()].some(file => file.startsWith('out/parts/'))) invalid();
}

/** Both package-relative and project-relative inventories exhaust the same literal tree walk. */
export function assertDirectoryInventory(root: string, prefix: string, expected: Iterable<string>): void {
  const remaining = new Set(expected);
  const visit = (directory: string) => {
    const path = directory ? checkedPath(root, directory, true) : root;
    for (const entry of readdirSync(path, {withFileTypes: true})) {
      const file = directory ? directory + '/' + entry.name : entry.name;
      if (!literalPath(file)) invalid();
      if (entry.isDirectory()) visit(file);
      else if (!entry.isFile() || !remaining.delete(file)) invalid();
    }
  };
  visit(prefix);
  if (remaining.size) invalid();
}
