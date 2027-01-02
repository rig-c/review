import { randomUUID } from 'node:crypto';
import { lstatSync } from 'node:fs';
import { mkdir, type copyFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { HandoffError } from './handoff.ts';
import { checkedPath } from './interview-project.ts';
import { jobHash } from './job-api-common.ts';
import { assertJobApiSchema, parseRecordFreeze, stripPackageResultKind } from './job-api-requests.ts';
import { checkpointEvidenceMetadata } from './job-checkpoint-evidence.ts';
import {
  JOB_API_V3_SCHEMA, maxSourceFiles,
  type JobFileIdentity, type JobPartsEnumerator, type JobPublishRequest,
  type PackageResultV3, type PublishRequestV3, type RecordPublicationReader, type RecordResult,
} from './job-contract.ts';
import { JobError } from './job-validation.ts';
import { loadJobReview } from './manifest.ts';
import { assertReviewUnchanged } from './reference.ts';
import { assertPublishedChestLandmarks } from './job-source-edits.ts';
import { assertJobRoot, assertJobSourceCurrent, rootRelative } from './job-source-files.ts';
import { assertSnapshotReloadUnchanged, buildRetainedPackageSource, writePackageSnapshotFiles } from './job-source-package-snapshot.ts';
import {
  collectWantedPackageFiles, readFrozenPackageRecord, validatePackageReviewAlignment, validatePublishedPackageContext,
} from './job-source-package-validate.ts';
import { admitPreviousDraftAssets, prepareParts } from './job-source-parts.ts';
import { prepareJobRecordSource } from './job-source-record.ts';
import { assertRetainedSnapshotIntact, removeOwnedJobSnapshot } from './job-source-snapshot.ts';
import type {
  JobPublicationReader, JobPublishedContext, JobRetainedRecordSource, JobRetainedSource,
  JobRetainedSourceV3, JobRootIdentity,
} from './job-source-types.ts';

export async function prepareJobSource(options: {
  readonly root: JobRootIdentity;
  readonly stateRoot: string;
  readonly fingerprint: string;
  readonly request: JobPublishRequest;
  readonly readPublished?: JobPublicationReader;
  readonly partsEnumerator?: JobPartsEnumerator;
  readonly afterSnapshot?: () => void | Promise<void>;
  readonly afterDirectorySync?: (path: string) => void;
  readonly copySnapshotFile?: typeof copyFile;
  readonly projectNow?: number;
}): Promise<JobRetainedSource>;

export async function prepareJobSource(options: {
  readonly root: JobRootIdentity;
  readonly stateRoot: string;
  readonly fingerprint: string;
  readonly request: PublishRequestV3 & { readonly result: RecordResult };
  readonly readRecordPublished?: RecordPublicationReader;
  readonly afterSnapshot?: () => void | Promise<void>;
  readonly afterDirectorySync?: (path: string) => void;
}): Promise<JobRetainedRecordSource>;

export async function prepareJobSource(options: {
  readonly root: JobRootIdentity;
  readonly stateRoot: string;
  readonly fingerprint: string;
  readonly request: PublishRequestV3 & { readonly result: PackageResultV3 };
  readonly readPublished?: JobPublicationReader;
  readonly partsEnumerator?: JobPartsEnumerator;
  readonly afterSnapshot?: () => void | Promise<void>;
  readonly afterDirectorySync?: (path: string) => void;
  readonly copySnapshotFile?: typeof copyFile;
  readonly projectNow?: number;
}): Promise<JobRetainedSource>;

export async function prepareJobSource(options: {
  readonly root: JobRootIdentity;
  readonly stateRoot: string;
  readonly fingerprint: string;
  readonly request: JobPublishRequest | PublishRequestV3;
  readonly readPublished?: JobPublicationReader;
  readonly readRecordPublished?: RecordPublicationReader;
  readonly partsEnumerator?: JobPartsEnumerator;
  readonly afterSnapshot?: () => void | Promise<void>;
  readonly afterDirectorySync?: (path: string) => void;
  readonly copySnapshotFile?: typeof copyFile;
  readonly projectNow?: number;
}): Promise<JobRetainedSourceV3>;

export async function prepareJobSource(options: {
  readonly root: JobRootIdentity;
  readonly stateRoot: string;
  readonly fingerprint: string;
  readonly request: JobPublishRequest | PublishRequestV3;
  readonly readPublished?: JobPublicationReader;
  readonly readRecordPublished?: RecordPublicationReader;
  readonly partsEnumerator?: JobPartsEnumerator;
  readonly afterSnapshot?: () => void | Promise<void>;
  readonly afterDirectorySync?: (path: string) => void;
  readonly copySnapshotFile?: typeof copyFile;
  readonly projectNow?: number;
}): Promise<JobRetainedSourceV3> {
  if ('kind' in options.request.result) {
    assertJobApiSchema(options.request.schema, JOB_API_V3_SCHEMA);
    if (options.request.result.kind !== 'package') {
      // The record reader owns both context reads. The package reader is never invoked here.
      return prepareJobRecordSource({
        root: options.root,
        stateRoot: options.stateRoot,
        fingerprint: options.fingerprint,
        request: {
          freeze: parseRecordFreeze(options.request.freeze),
          result: options.request.result,
        },
        readRecordPublished: options.readRecordPublished,
        afterSnapshot: options.afterSnapshot,
        afterDirectorySync: options.afterDirectorySync,
      });
    }
    const strippedRequest: JobPublishRequest = {
      schema: 'rig-review/job-api@2',
      jobId: options.request.jobId,
      requestId: options.request.requestId,
      verb: 'publish',
      expectedGeneration: options.request.expectedGeneration,
      idempotencyKey: options.request.idempotencyKey,
      freeze: options.request.freeze,
      result: stripPackageResultKind(options.request.result),
    };
    return prepareJobSource({
      ...options,
      request: strippedRequest,
    });
  }
  const { root } = options;
  const request = options.request as JobPublishRequest;
  assertJobRoot(root);
  const record = request.freeze.record;
  const candidate = request.result.selector?.kind === 'candidate' ? request.result.selector : undefined;
  if (candidate && (record !== null || request.result.path !== 'review.json')) throw new JobError('JOB_SOURCE_MISMATCH');
  if (request.result.selector?.kind === 'current') {
    if (record?.path !== 'project.json') throw new JobError('JOB_CURRENT_RECORD_MISSING');
    if (request.result.selector.record !== record.sha256) throw new JobError('JOB_CURRENT_RECORD_MISMATCH');
  }
  const project = readFrozenPackageRecord(root, record, candidate, options.projectNow);
  const context: JobPublishedContext = options.readPublished && record ? await options.readPublished({
    root: root.path, record, result: request.result,
  }) : { selector: request.result.selector, plan: null, parts: null, subjects: [], partIds: [], files: [] };
  const {
    answeredDirectionFeedback, previousBuild, build, declared, previous, evidence, chestLandmarks, chest, commit,
  } = validatePublishedPackageContext(root.path, request, context, project, Boolean(options.readPublished));
  let review: Awaited<ReturnType<typeof loadJobReview>>;
  try {
    const target = checkedPath(root.path, request.result.path, lstatSync(join(root.path, request.result.path)).isDirectory());
    // Resolve producer references from the designated job root for both copies.
    review = await loadJobReview(target, root.path, context.selector);
  } catch (error) {
    if (error instanceof JobError && error.code === 'JOB_PREVIOUS_BUILD_INVALID' && context.selector?.kind !== 'current') throw error;
    if (error instanceof JobError && (error.code.startsWith('SCENE_') || error.code === 'DIRECTION_TAKE_MISMATCH' ||
        error.code === 'JOB_CANDIDATE_RECEIPT_MISMATCH' || error.code === 'JOB_CANDIDATE_TAKE_SEAL_MISMATCH')) throw error;
    throw new JobError('JOB_SOURCE_MISMATCH', error instanceof HandoffError ? error.message : undefined);
  }
  const {candidateFiles, previousBuildSeals} = validatePackageReviewAlignment(
    root.path, review, context, candidate, previousBuild, declared, answeredDirectionFeedback,
  );
  const {wanted, add} = collectWantedPackageFiles(
    root.path, review, record, candidate, candidateFiles, previousBuildSeals, declared, project,
  );
  const snapshotRoot = join(options.stateRoot, 'snapshots', randomUUID());
  let snapshotIdentity: {dev: number; ino: number} | null = null;
  try {
    await mkdir(dirname(snapshotRoot), {recursive: true, mode: 0o700});
    await mkdir(snapshotRoot, {mode: 0o700});
    const info = lstatSync(snapshotRoot);
    snapshotIdentity = {dev: info.dev, ino: info.ino};
    const parts = await prepareParts(root.path, snapshotRoot, context.parts, declared, options.partsEnumerator);
    const previousAssets = previous.previousDraft && admitPreviousDraftAssets(root.path, previous.previousDraft,
      parts.identity ? parts.bytes.get(parts.identity.manifest.path) : undefined);
    for (const [path, bytes] of parts.bytes) add(path, jobHash(bytes));
    if (wanted.size > maxSourceFiles) throw new JobError('JOB_SOURCE_UNRETAINABLE', 'PARTS_REFERENCE_LIMIT');
    const seals = await writePackageSnapshotFiles({
      rootPath: root.path, reviewRoot: review.root, stateRoot: options.stateRoot, snapshotRoot,
      record, wanted, previousBuildSeals, candidateFiles, previousAssets, partsBytes: parts.bytes,
      copySnapshotFile: options.copySnapshotFile, afterDirectorySync: options.afterDirectorySync,
    });
    if (candidate) {
      // Preserve the named seal refusals when a source moves after the copy.
      const live = await loadJobReview(review.manifestPath, root.path, context.selector);
      assertSnapshotReloadUnchanged(review, live, 'JOB_SOURCE_MISMATCH');
    } else await assertReviewUnchanged(review);
    const retained = await loadJobReview(join(snapshotRoot, request.result.path), root.path, context.selector);
    assertSnapshotReloadUnchanged(review, retained, 'JOB_SOURCE_UNRETAINABLE');
    checkpointEvidenceMetadata(snapshotRoot, evidence.checkpointEvidence);
    if (chestLandmarks) {
      const originalIdentity = (file: { path: string; sha256: string } | null): JobFileIdentity | null => file && ({
        path: rootRelative(root.path, resolve(review.root, file.path)), sha256: file.sha256,
      });
      const model = originalIdentity(review.reviewedSource.rig);
      const handoffConfig = originalIdentity(review.handoff?.record.config ?? null);
      assertPublishedChestLandmarks(snapshotRoot, model, handoffConfig ? [handoffConfig] : declared, chestLandmarks);
    }
    const prepared = buildRetainedPackageSource({
      root, record, seals, snapshotRoot, snapshotIdentity, review, retainedManifestPath: retained.manifestPath,
      context, project, partsIdentity: parts.identity, fingerprint: options.fingerprint,
      evidence, previous, chest, build, commit, answeredDirectionFeedback,
    });
    await options.afterSnapshot?.();
    assertJobSourceCurrent(prepared, {publishing: true});
    if (candidate || prepared.source.checkpointEvidence || prepared.source.previousDraft || chestLandmarks || previousBuild)
      assertRetainedSnapshotIntact(snapshotRoot, seals, snapshotIdentity);
    return prepared;
  } catch (error) {
    if (snapshotIdentity) await removeOwnedJobSnapshot(options.stateRoot, {snapshotRoot, ...snapshotIdentity});
    if (error instanceof JobError) throw error;
    throw new JobError('JOB_SOURCE_MISMATCH');
  }
}
