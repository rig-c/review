import {posix} from 'node:path';
import type {ReviewManifest} from './manifest-fields.ts';
import {safeFile} from './manifest-folder.ts';

export function uniqueAuthoringPath(manifest: ReviewManifest, name: string): string | undefined {
  const paths = manifest.authoring.filter(entry => posix.basename(entry.path) === name);
  return paths.length === 1 ? paths[0]!.path : undefined;
}

async function rootFile(root: string, name: string): Promise<string | undefined> {
  try {
    await safeFile(root, name);
    return name;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

/** Assemble the initial package paths before admission adds model pages, reports and scene assets. */
export async function planManifestAssets(root: string, manifest: ReviewManifest, manifestPath: string | undefined,
  candidatePaths: Iterable<string>, playbackOnly: boolean) {
  const files = new Set([
    ...(manifestPath === undefined ? [] : [manifestPath]),
    ...manifest.references.map(entry => entry.path),
    ...manifest.authoring.map(entry => entry.path),
    ...manifest.audio.clips.map(entry => entry.path),
    ...candidatePaths,
  ]);
  for (const path of [manifest.frames, manifest.direction, manifest.sets]) if (path) files.add(path);
  const rigPath = manifest.model ?? await rootFile(root, 'skeleton.json') ?? uniqueAuthoringPath(manifest, 'skeleton.json') ??
    await rootFile(root, 'skeleton.skel') ?? uniqueAuthoringPath(manifest, 'skeleton.skel');
  const motionPath = playbackOnly ? undefined :
    manifest.motion ?? await rootFile(root, 'motion.json') ?? uniqueAuthoringPath(manifest, 'motion.json');
  if (rigPath) files.add(rigPath);
  if (motionPath) files.add(motionPath);
  return {files, rigPath, motionPath};
}
