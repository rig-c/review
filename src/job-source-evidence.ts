import { dirname, resolve } from 'node:path';
import { exactObject, jobHash, requestDigest } from './job-api-common.ts';
import { parsePublishedChestLandmarks } from './job-api-edits.ts';
import { commitFields, parseRecordPublishedContext } from './job-api-record-context.ts';
import { parseRecordSource } from './job-api-record.ts';
import { checkpointEvidenceFields } from './job-checkpoint-evidence.ts';
import type {
  JobAnsweredDirectionFeedbackReference, JobErrorCode, JobFileIdentity, JobModelSourceBinding,
  JobPreviousBuild, JobPublication,
} from './job-contract.ts';
import { previousDraftFields } from './job-previous-draft.ts';
import { JobError, jobId, jobPath, jobSha } from './job-validation.ts';
import { parsePreviousBuild, previousBuildFileError, previousBuildFiles } from './manifest.ts';
import { supportsPublishedChestLandmarks } from './job-source-edits.ts';
import { rootRelative } from './job-source-files.ts';
import { isRetainedRecordSource } from './job-source-retained.ts';
import type { JobPublishedContext, JobRetainedSource, JobRetainedSourceV3 } from './job-source-types.ts';

export function publishedIdentities(context: JobPublishedContext): JobFileIdentity[] {
  const files = context.files;
  if (!Array.isArray(files)) throw new JobError('JOB_SOURCE_MISMATCH');
  const ids = new Set<string>();
  for (const step of context.plan?.steps ?? []) {
    if (ids.has(jobId(step.id))) throw new JobError('JOB_SOURCE_MISMATCH');
    ids.add(step.id);
    jobSha(step.hash);
  }
  try { return Array.from(files, file => ({path: jobPath(file?.path), sha256: jobSha(file?.sha256)})); }
  catch { throw new JobError('JOB_SOURCE_MISMATCH'); }
}

export function parseAnsweredDirectionFeedbackReferences(
  value: unknown, code: JobErrorCode = 'JOB_ANSWERED_DIRECTION_FEEDBACK_INVALID',
): readonly JobAnsweredDirectionFeedbackReference[] {
  if (!Array.isArray(value)) throw new JobError(code);
  return Array.from(value, entry => {
    const {jobId: rawJobId, actId} = exactObject(entry, ['jobId', 'actId'], code);
    try { return {jobId: jobId(rawJobId), actId: jobId(actId)}; }
    catch { throw new JobError(code); }
  });
}

/** The wire paths are package-relative, but the trusted job closure is work-root-relative. */
export function jobPreviousBuildFiles(build: JobPreviousBuild, root: string, packageRoot: string, files: readonly JobFileIdentity[]) {
  const declared = new Map(files.map(file => [file.path, file.sha256]));
  return new Map(previousBuildFiles(build).map(file => {
    const path = rootRelative(root, resolve(packageRoot, file.path));
    if (declared.get(path) !== file.sha256) throw previousBuildFileError(file.path, 'missing matching publication seal');
    return [path, file];
  }));
}

/** Preserve the existing composite preimage, conditionally appending the declaration. */
export function packageSourceDigest(packageSourceHash: string, record: JobFileIdentity | null,
  source: Pick<JobModelSourceBinding, 'selector' | 'plan' | 'parts'>, files: readonly JobFileIdentity[],
  evidence: Pick<JobModelSourceBinding, 'checkpointEvidence' | 'previousDraft' | 'commit'> & Pick<JobPublication, 'chestLandmarks'> & Pick<JobRetainedSource, 'previousBuild'>): string {
  return jobHash(JSON.stringify({schema: 'rig-review-job-source/2', packageSourceHash, record,
    selector: source.selector, plan: source.plan, parts: source.parts, files, ...evidence}));
}

/** Authenticate optional declarations without opening live files or reclaimed snapshots. */
export function assertStoredCheckpointEvidence(retained: JobRetainedSourceV3): void {
  if (!retained.source || typeof retained.source !== 'object' || Array.isArray(retained.source)) {
    throw new JobError('JOB_SOURCE_MISMATCH');
  }
  const hasEvidence = 'checkpointEvidence' in retained.source;
  if (isRetainedRecordSource(retained)) {
    if ('chestLandmarks' in retained || 'previousBuild' in retained) throw new JobError('JOB_SOURCE_MISMATCH');
    const parsed = parseRecordSource(retained.source);
    if (!hasEvidence && !('planPicture' in retained.source) && !('checkpointEvidence' in retained.context) &&
        !('planPicture' in retained.context) && !('previousDraft' in retained.context) &&
        !('directionReview' in retained.source) && !('directionReview' in retained.context)) return;
    const context = parseRecordPublishedContext(retained.context, retained.result, retained.record);
    if (requestDigest(parsed.checkpointEvidence ?? null) !== requestDigest(context.checkpointEvidence ?? null) ||
        requestDigest(parsed.planPicture ?? null) !== requestDigest(context.planPicture ?? null) ||
        requestDigest(parsed.directionReview ?? null) !== requestDigest(context.directionReview ?? null) ||
        requestDigest(parsed.subjects) !== requestDigest(retained.subjects) ||
        requestDigest(parsed.files) !== requestDigest(retained.seals)) throw new JobError('JOB_SOURCE_MISMATCH');
    return;
  }
  const source = retained.source;
  if (Object.hasOwn(source, 'directionReview')) throw new JobError('JOB_SOURCE_INVALID');
  const hasPreviousDraft = 'previousDraft' in source;
  const hasChest = 'chestLandmarks' in retained;
  const hasPreviousBuild = Object.hasOwn(retained, 'previousBuild');
  if (!hasEvidence && !hasPreviousDraft && !hasChest && !hasPreviousBuild && !('checkpointEvidencePackageHash' in retained)) return;
  if (!(hasEvidence || hasPreviousDraft || hasChest || hasPreviousBuild) || !retained.record || (hasPreviousDraft && !source.parts) ||
      (hasChest && (!supportsPublishedChestLandmarks(source.selector) || !source.model))) {
    throw new JobError('JOB_SOURCE_MISMATCH');
  }
  const evidence = checkpointEvidenceFields(source, source.plan, retained.subjects, retained.seals);
  const previous = previousDraftFields(source, source.selector, retained.seals);
  const packageSourceHash = jobSha(retained.checkpointEvidencePackageHash);
  const chest = hasChest ? {chestLandmarks: parsePublishedChestLandmarks(retained.chestLandmarks)} : {};
  if (chest.chestLandmarks?.some(seed => !retained.seals.some(file => file.sha256 === seed.source.configHash))) {
    throw new JobError('JOB_SOURCE_MISMATCH');
  }
  const build = hasPreviousBuild ? {previousBuild: parsePreviousBuild(retained.previousBuild)} : {};
  if (build.previousBuild) {
    if (!source.model || (source.selector?.kind !== 'rig' && source.selector?.kind !== 'post') ||
        (source.selector.kind === 'post' && !source.direction)) throw new JobError('JOB_SOURCE_MISMATCH');
    jobPreviousBuildFiles(build.previousBuild, retained.snapshotRoot, dirname(retained.manifestPath), retained.seals);
  }
  const commit = hasChest && source.selector?.kind === 'current' && source.selector.output === 'rig'
    ? commitFields(source, 'JOB_SOURCE_MISMATCH') : {};
  const expected = packageSourceDigest(packageSourceHash, retained.record, source, retained.seals,
    {...evidence, ...previous, ...chest, ...build, ...commit});
  if (expected !== source.sourceHash ||
      requestDigest(evidence.checkpointEvidence ?? null) !== requestDigest(source.checkpointEvidence ?? null) ||
      requestDigest(previous.previousDraft ?? null) !== requestDigest(source.previousDraft ?? null)) {
    throw new JobError('JOB_SOURCE_MISMATCH');
  }
}
