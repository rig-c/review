import { constants, lstatSync } from 'node:fs';
import { mkdir, open, type copyFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { checkedPath, readRegular, type readProject } from './interview-project.ts';
import { jobHash, requestDigest } from './job-api-common.ts';
import { parseJobInterviewDiagnostics } from './job-api-interview.ts';
import {
  type JobAnsweredDirectionFeedbackReference, type JobCheckpointEvidence, type JobFileIdentity,
  type JobModelSourceBinding, type JobPartsIdentity, type JobPreviousBuild, type JobPublishedChestLandmark,
  type JobSourceBinding,
} from './job-contract.ts';
import { JobError, jobPath } from './job-validation.ts';
import { packageSourceDigest } from './job-source-evidence.ts';
import { type candidateSealFiles, maxFileBytes, maxSourceBytes, rootRelative } from './job-source-files.ts';
import { cloneRetainedFile } from './job-source-snapshot.ts';
import type { JobPublishedContext, JobRetainedSource, JobRootIdentity } from './job-source-types.ts';
import { readCandidateSealedBytes, readPreviousBuildFile } from './manifest-admission.ts';
import type { ReviewPackage } from './manifest.ts';
import { openKey } from './open.ts';

export async function writePackageSnapshotFiles(options: {
  readonly rootPath: string;
  readonly reviewRoot: string;
  readonly stateRoot: string;
  readonly snapshotRoot: string;
  readonly record: JobFileIdentity | null;
  readonly wanted: ReadonlyMap<string, string | null>;
  readonly previousBuildSeals: Map<string, JobFileIdentity> | undefined;
  readonly candidateFiles: ReturnType<typeof candidateSealFiles>;
  readonly previousAssets: ReadonlyMap<string, Buffer> | undefined;
  readonly partsBytes: ReadonlyMap<string, Buffer>;
  readonly copySnapshotFile?: typeof copyFile;
  readonly afterDirectorySync?: (path: string) => void;
}): Promise<JobFileIdentity[]> {
  const {
    rootPath, reviewRoot, stateRoot, snapshotRoot, record, wanted, previousBuildSeals,
    candidateFiles, previousAssets, partsBytes, copySnapshotFile, afterDirectorySync,
  } = options;
  const seals: JobFileIdentity[] = [];
  let size = 0;
  const directories = new Set([snapshotRoot, dirname(snapshotRoot), stateRoot]);
  for (const [path, expected] of [...wanted].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) {
    const destination = join(snapshotRoot, path);
    const previousFile = previousBuildSeals?.get(path);
    const candidateFile = candidateFiles.find(({file}) => file.path === path);
    const memoryBytes = previousFile ? readPreviousBuildFile(reviewRoot, previousFile) :
      candidateFile ? readCandidateSealedBytes(rootPath, candidateFile.file, candidateFile.code) :
      previousAssets?.get(path) ?? partsBytes.get(path);
    let bytes: Buffer;
    let sha256: string;
    if (memoryBytes !== undefined) {
      bytes = memoryBytes;
      sha256 = previousFile?.sha256 ?? jobHash(bytes);
    } else {
      const source = checkedPath(rootPath, jobPath(path));
      const before = lstatSync(source);
      if (!before.isFile() || before.size > maxFileBytes) throw new Error('File type or size exceeds interview limits');
      await cloneRetainedFile(source, destination, copySnapshotFile);
      const after = lstatSync(source);
      if (!after.isFile() || before.dev !== after.dev || before.ino !== after.ino || before.size !== after.size ||
          before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs) throw new JobError('JOB_SOURCE_MISMATCH');
      const sourceHash = jobHash(readRegular(checkedPath(rootPath, jobPath(path)), maxFileBytes));
      bytes = readRegular(destination, maxFileBytes);
      sha256 = jobHash(bytes);
      if (sourceHash !== sha256) throw new JobError('JOB_SOURCE_MISMATCH');
    }
    size += bytes.length;
    if (size > maxSourceBytes) {
      throw new JobError('JOB_SOURCE_UNRETAINABLE', `retained source bytes ${size} exceed the ${maxSourceBytes}-byte limit`);
    }
    if (expected && sha256 !== expected) throw new JobError(path === record?.path ? 'JOB_RECORD_MOVED' : 'JOB_SOURCE_MISMATCH');
    if (memoryBytes !== undefined) {
      await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
      const file = await open(destination, 'wx', 0o600);
      try { await file.writeFile(bytes); await file.sync(); }
      finally { await file.close(); }
    } else {
      const file = await open(destination, constants.O_RDONLY | constants.O_NOFOLLOW);
      try { await file.chmod(0o600); await file.sync(); }
      finally { await file.close(); }
    }
    let directory = dirname(destination);
    while (directory !== snapshotRoot) {
      directories.add(directory);
      const parent = dirname(directory);
      if (parent === directory) throw new JobError('JOB_SOURCE_UNRETAINABLE');
      directory = parent;
    }
    seals.push({ path, sha256 });
  }
  for (const directory of [...directories].sort((a, b) => b.length - a.length)) {
    const handle = await open(directory, 'r');
    try { await handle.sync(); }
    finally { await handle.close(); }
    afterDirectorySync?.(directory);
  }
  return seals;
}

export function buildRetainedPackageSource(options: {
  readonly root: JobRootIdentity;
  readonly record: JobFileIdentity | null;
  readonly seals: readonly JobFileIdentity[];
  readonly snapshotRoot: string;
  readonly snapshotIdentity: { dev: number; ino: number };
  readonly review: ReviewPackage;
  readonly retainedManifestPath: string;
  readonly context: JobPublishedContext;
  readonly project: ReturnType<typeof readProject> | null;
  readonly partsIdentity: JobPartsIdentity | null;
  readonly fingerprint: string;
  readonly evidence: { checkpointEvidence?: readonly JobCheckpointEvidence[] };
  readonly previous: { previousDraft?: JobModelSourceBinding['previousDraft'] };
  readonly chest: { chestLandmarks?: readonly JobPublishedChestLandmark[] };
  readonly build: { previousBuild?: JobPreviousBuild };
  readonly commit: { readonly commit?: string };
  readonly answeredDirectionFeedback: readonly JobAnsweredDirectionFeedbackReference[] | undefined;
}): JobRetainedSource {
  const {
    root, record, seals, snapshotRoot, snapshotIdentity, review, retainedManifestPath,
    context, project, partsIdentity, fingerprint, evidence, previous, chest, build, commit,
    answeredDirectionFeedback,
  } = options;
  const originalIdentity = (file: { path: string; sha256: string } | null): JobFileIdentity | null => file && ({
    path: rootRelative(root.path, resolve(review.root, file.path)), sha256: file.sha256,
  });
  const model = originalIdentity(review.reviewedSource.rig);
  const {chestLandmarks} = chest;
  const {previousBuild} = build;
  const modelSource: JobModelSourceBinding = {
    sourceHash: project || context.plan || context.parts || chestLandmarks || previousBuild || commit.commit
      ? packageSourceDigest(review.sourceHash, record,
        {selector: context.selector, plan: context.plan, parts: partsIdentity}, seals,
        {...evidence, ...previous, ...chest, ...build, ...commit})
      : review.sourceHash,
    projectHash: project?.hash ?? null,
    package: { id: review.manifest.id, revision: review.manifest.revision },
    selector: context.selector,
    model,
    direction: originalIdentity(review.direction?.file ?? null),
    optionSet: null, appliedResult: null, plan: context.plan, parts: partsIdentity,
  };
  // #1226: last, and only when declared, so a publication without it keeps its bytes.
  const source: JobSourceBinding = {...modelSource, ...evidence, ...previous, ...commit};
  const boundReview = { ...review, sourceHash: source.sourceHash };
  const sealedByPath = new Map(seals.map(seal => [seal.path, seal.sha256]));
  const retainedInterview = project
    ? parseJobInterviewDiagnostics(
        {
          ...project.interview,
          records: project.interview.records.map(row => ({
            ...row,
            observedSet:
              row.observedSet && sealedByPath.get(row.observedSet.path) === row.observedSet.sha256
                ? row.observedSet
                : null,
          })),
        },
        'JOB_RECORD_INCOMPLETE',
      ) ?? null
    : null;
  return {
    root, record, seals, snapshotRoot, snapshotIdentity,
    ...(source.checkpointEvidence || source.previousDraft || chestLandmarks || previousBuild ? {checkpointEvidencePackageHash: review.sourceHash} : {}),
    ...chest,
    ...build,
    ...(answeredDirectionFeedback ? {answeredDirectionFeedback} : {}),
    manifestPath: retainedManifestPath,
    source,
    instanceKey: openKey({ mode: 'single', p: boundReview, inputs: { input: review.manifestPath },
      contentHash: source.sourceHash, selection: null }, fingerprint),
    label: review.manifest.title,
    visual: review.manifest.model || review.manifest.references.length ? { status: 'available' } :
      { status: 'unavailable', code: 'MODEL_UNAVAILABLE' },
    subjects: context.subjects,
    questions: (project?.questions ?? []).map(question => {
      const { answer, partsUnavailable, ...fields } = question;
      return {
        ...fields,
        ...(partsUnavailable === undefined ? {} : { partsUnavailable }),
        ...(answer === undefined ? {} : { answer: JSON.parse(JSON.stringify(answer)) as Record<string, unknown> }),
      };
    }),
    interview: retainedInterview,
    partIds: context.partIds,
  };
}

export function assertSnapshotReloadUnchanged(live: ReviewPackage, reloaded: ReviewPackage, code: 'JOB_SOURCE_MISMATCH' | 'JOB_SOURCE_UNRETAINABLE'): void {
  if (reloaded.sourceHash !== live.sourceHash || requestDigest(reloaded.reviewedSource) !== requestDigest(live.reviewedSource)) {
    if (code === 'JOB_SOURCE_MISMATCH') throw new JobError(code);
    throw new JobError(code,
      `snapshot reload sourceHash ${reloaded.sourceHash} requires live ${live.sourceHash}; ` +
      `reviewedSource digest ${requestDigest(reloaded.reviewedSource)} requires ${requestDigest(live.reviewedSource)} ` +
      `(handoff snapshot ${reloaded.handoff?.record.config.path ?? 'none'}, live ${live.handoff?.record.config.path ?? 'none'})`);
  }
}
