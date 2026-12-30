import { parseBustSpec } from './chest-landmarks.ts';
import { jobHash, requestDigest } from './job-api-common.ts';
import { readCheckpointEvidenceBytes } from './job-checkpoint-evidence.ts';
import type {
  JobChestLandmarkValue, JobErrorCode, JobFileIdentity, JobPublishedChestLandmark, JobSelector,
} from './job-contract.ts';
import { JobError } from './job-validation.ts';
import { MESH_EDIT_CODES, attachmentHashText } from './mesh-edit.ts';
import { contourParts } from './rebuild.ts';
import { readStoredSetupMesh } from './setup-mesh.ts';
import { maxFileBytes, sourceBytes } from './job-source-files.ts';

/** Read the sealed model for both kinds of setup-space edit. */
export function readJobEditModel(root: string, file: JobFileIdentity | null, code: JobErrorCode) {
  try {
    if (!file) throw new JobError(code);
    const bytes = sourceBytes(root, file.path);
    if (jobHash(bytes) !== file.sha256) throw new JobError(code);
    return JSON.parse(bytes.toString('utf8')) as {stage?: {width?: number; height?: number}};
  } catch {
    throw new JobError(code);
  }
}

export function readJobEditMesh(model: ReturnType<typeof readJobEditModel>, edit: Omit<JobChestLandmarkValue, 'bust'>,
  stale: JobErrorCode, invalid: JobErrorCode) {
  const read = readStoredSetupMesh(model, edit.slot, edit, MESH_EDIT_CODES);
  if (!read.ok || jobHash(attachmentHashText(read.mesh.entry)) !== edit.source.hash) throw new JobError(stale);
  const {width, height} = edit.source.frame;
  if (read.mesh.linked || model.stage?.width !== width || model.stage?.height !== height) throw new JobError(invalid);
  return read.mesh;
}

export function supportsPublishedChestLandmarks(selector: JobSelector | null): boolean {
  return selector?.kind === 'rig' || (selector?.kind === 'current' && selector.output === 'rig');
}

export function assertPublishedChestLandmarks(root: string, modelFile: JobFileIdentity | null, configFiles: readonly JobFileIdentity[],
  seeds: readonly JobPublishedChestLandmark[]): void {
  const code = 'JOB_SOURCE_MISMATCH';
  const model = readJobEditModel(root, modelFile, code);
  const configs = new Map<string, ReturnType<typeof contourParts>>();
  for (const seed of seeds) {
    readJobEditMesh(model, seed, code, code);
    const hash = seed.source.configHash;
    let parts = configs.get(hash);
    if (!parts) {
      const file = configFiles.find(file => file.sha256 === hash);
      if (!file) throw new JobError(code, 'Published chest landmarks require the retained source config');
      const bytes = readCheckpointEvidenceBytes(root, file, maxFileBytes, () => new JobError(code));
      parts = contourParts(new TextDecoder('utf-8', {fatal: true}).decode(bytes));
      configs.set(hash, parts);
    }
    const contour = parts.find(part => part.name === seed.slot)?.entry.contour as {bust?: unknown} | undefined;
    if (!contour || requestDigest(parseBustSpec(contour.bust, 'contour.bust', true)) !== requestDigest(seed.bust)) {
      throw new JobError(code, 'Published chest landmarks differ from the retained source config');
    }
  }
}
