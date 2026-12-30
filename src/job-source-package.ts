import { randomUUID } from 'node:crypto';
import { constants, lstatSync } from 'node:fs';
import { mkdir, open, type copyFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { HandoffError } from './handoff.ts';
import { checkedPath, readProject, readRegular, type InterviewQuestion } from './interview-project.ts';
import { jobHash, requestDigest } from './job-api-common.ts';
import { parsePublishedChestLandmarks } from './job-api-edits.ts';
import { parseJobInterviewDiagnostics } from './job-api-interview.ts';
import { commitFields } from './job-api-record-context.ts';
import { assertJobApiSchema, parseRecordFreeze, stripPackageResultKind } from './job-api-requests.ts';
import { checkpointEvidenceFields, checkpointEvidenceMetadata } from './job-checkpoint-evidence.ts';
import {
  JOB_API_V3_SCHEMA, maxSourceFiles, type JobFileIdentity, type JobInterviewRecord,
  type JobModelSourceBinding, type JobPartsEnumerator, type JobPublishRequest, type JobSourceBinding,
  type PackageResultV3, type PublishRequestV3, type RecordPublicationReader, type RecordResult,
} from './job-contract.ts';
import { previousDraftFields } from './job-previous-draft.ts';
import { JobError, jobPath, jobSha } from './job-validation.ts';
import {
  admitPreviousBuild, loadJobReview, parsePreviousBuild, previousBuildFileError,
  readCandidateSealedBytes, readPreviousBuildFile,
} from './manifest.ts';
import { openKey } from './open.ts';
import { assertReviewUnchanged } from './reference.ts';
import { assertPublishedChestLandmarks, supportsPublishedChestLandmarks } from './job-source-edits.ts';
import {
  jobPreviousBuildFiles, packageSourceDigest, parseAnsweredDirectionFeedbackReferences,
  publishedIdentities,
} from './job-source-evidence.ts';
import {
  assertJobRoot, assertJobSourceCurrent, candidateSealFiles, maxFileBytes, maxSourceBytes, rootRelative,
  sourceBytes,
} from './job-source-files.ts';
import { admitPreviousDraftAssets, prepareParts } from './job-source-parts.ts';
import { prepareJobRecordSource } from './job-source-record.ts';
import { assertRetainedSnapshotIntact, cloneRetainedFile, removeOwnedJobSnapshot } from './job-source-snapshot.ts';
import type {
  JobPublicationReader, JobPublishedContext, JobRetainedRecordSource, JobRetainedSource,
  JobRetainedSourceV3, JobRootIdentity,
} from './job-source-types.ts';

function collectQuestionFiles(
  root: string,
  questions: readonly InterviewQuestion[],
  records: readonly JobInterviewRecord[] = [],
): { readonly required: JobFileIdentity[]; readonly optional: JobFileIdentity[] } {
  const required: JobFileIdentity[] = [];
  const optional: JobFileIdentity[] = [];
  function visit(value: unknown, isOptional: boolean): void {
    if (Array.isArray(value)) { value.forEach(item => visit(item, isOptional)); return; }
    if (value === null || typeof value !== 'object') return;
    const entry = value as Record<string, unknown>;
    if (typeof entry.path === 'string' && typeof entry.sha256 === 'string') {
      if (!isOptional) {
        required.push({ path: jobPath(entry.path), sha256: jobSha(entry.sha256) });
      } else {
        try {
          const path = jobPath(entry.path);
          const sha256 = jobSha(entry.sha256);
          if (jobHash(sourceBytes(root, path)) === sha256) {
            optional.push({ path, sha256 });
          }
        } catch {
          // Historical non-editable context file is missing or changed; its stale diagnostic is already recorded.
        }
      }
    }
    Object.values(entry).forEach(item => visit(item, isOptional));
  }
  for (const question of questions) {
    required.push(question.ref, ...question.images.map(image => image.ref));
    // The package reader strips pending context before file discovery. Historical sets still use their raw bytes.
    const set = question.editable ? question.set : JSON.parse(sourceBytes(root, question.ref.path).toString('utf8'));
    visit(set, !question.editable);
  }
  for (const row of records) {
    if (row.observedSet) {
      try {
        const path = jobPath(row.observedSet.path);
        const sha256 = jobSha(row.observedSet.sha256);
        if (jobHash(sourceBytes(root, path)) === sha256) {
          optional.push({ path, sha256 });
        }
      } catch {
        // Unreadable or non-retained option set stays unsealed.
      }
    }
  }
  return { required, optional };
}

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
  let project: ReturnType<typeof readProject> | null = null;
  try {
    let hasProject = false;
    try { lstatSync(join(root.path, 'project.json')); hasProject = true; }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    if (hasProject && record?.path !== 'project.json')
      throw new JobError(candidate ? 'JOB_SOURCE_MISMATCH' : 'JOB_FREEZE_REQUIRED');
    if (record) {
      const bytes = sourceBytes(root.path, record.path);
      if (jobHash(bytes) !== record.sha256) throw new JobError('JOB_RECORD_MOVED');
      try { JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
      catch { throw new JobError('JOB_RECORD_INCOMPLETE'); }
      if (record.path === 'project.json') {
        project = readProject(root.path, options.projectNow, 'package');
      }
    } else {
      try { lstatSync(join(root.path, 'project.json')); throw new JobError('JOB_FREEZE_REQUIRED'); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    }
  } catch (error) {
    if (error instanceof JobError) throw error;
    throw new JobError('JOB_RECORD_INCOMPLETE');
  }
  const context: JobPublishedContext = options.readPublished && record ? await options.readPublished({
    root: root.path, record, result: request.result,
  }) : { selector: request.result.selector, plan: null, parts: null, subjects: [], partIds: [], files: [] };
  if (Object.hasOwn(context, 'directionReview')) throw new JobError('JOB_SOURCE_INVALID');
  if (project && !options.readPublished) {
    throw new JobError('JOB_SOURCE_UNRETAINABLE', 'CREATE_PUBLICATION_CONTRACT_UNAVAILABLE');
  }
  if (requestDigest(context.selector) !== requestDigest(request.result.selector)) throw new JobError('JOB_SOURCE_MISMATCH');
  if (context.selector?.kind === 'current' && (context.plan !== null ||
      Object.hasOwn(context, 'previousDraft') || Object.hasOwn(context, 'previousBuild') ||
      Object.hasOwn(context, 'answeredDirectionFeedback') ||
      (context.selector.output !== 'rig' && Object.hasOwn(context, 'chestLandmarks')) ||
      Object.hasOwn(context, 'checkpointEvidence'))) {
    throw new JobError('JOB_SOURCE_MISMATCH');
  }
  const answeredDirectionFeedback = Object.hasOwn(context, 'answeredDirectionFeedback')
    ? parseAnsweredDirectionFeedbackReferences(context.answeredDirectionFeedback) : undefined;
  if (answeredDirectionFeedback && context.selector?.kind !== 'post') {
    throw new JobError('JOB_ANSWERED_DIRECTION_FEEDBACK_INVALID');
  }
  const previousBuild = Object.hasOwn(context, 'previousBuild') ? parsePreviousBuild(context.previousBuild) : undefined;
  if (previousBuild && context.selector?.kind !== 'rig' && context.selector?.kind !== 'post')
    throw new JobError('JOB_PREVIOUS_BUILD_INVALID');
  const build = previousBuild ? {previousBuild} : {};
  const declared = publishedIdentities(context);
  const previous = previousDraftFields(context, context.selector, declared);
  const evidence = checkpointEvidenceFields(context, context.plan, context.subjects, declared);
  if ('chestLandmarks' in context && !supportsPublishedChestLandmarks(context.selector)) throw new JobError('JOB_SOURCE_MISMATCH');
  const chestLandmarks = 'chestLandmarks' in context ? parsePublishedChestLandmarks(context.chestLandmarks) : undefined;
  const chest = chestLandmarks ? {chestLandmarks} : {};
  const commit = commitFields(context);
  checkpointEvidenceMetadata(root.path, evidence.checkpointEvidence);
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
  const candidateFiles = candidateSealFiles(candidate, review.direction?.file);
  if (review.manifest.previousBuild && context.selector?.kind === 'current') throw new JobError('JOB_SOURCE_MISMATCH');
  if (review.manifest.previousBuild && requestDigest(review.manifest.previousBuild) !== requestDigest(previousBuild ?? null))
    throw new JobError('JOB_PREVIOUS_BUILD_INVALID');
  if (context.selector?.kind === 'current') {
    const {output} = context.selector;
    if (output === 'parts'
      ? !context.parts || !Array.isArray(context.partIds) || !context.partIds.length || !!review.manifest.model || !!review.reviewedSource.rig || !!review.direction
      : !review.manifest.model || !review.reviewedSource.rig || context.parts !== null || (output === 'direction' ? !review.direction : !!review.direction)) {
      throw new JobError('JOB_CURRENT_OUTPUT_MISMATCH');
    }
  }
  const previousBuildSeals = previousBuild && jobPreviousBuildFiles(previousBuild, root.path, review.root, declared);
  if (previousBuild) {
    if (!review.manifest.model || (context.selector?.kind === 'post' && !review.direction))
      throw new JobError('JOB_PREVIOUS_BUILD_INVALID');
    if (!review.manifest.previousBuild) admitPreviousBuild(review.root, previousBuild);
  }
  if (answeredDirectionFeedback && !review.direction) throw new JobError('JOB_ANSWERED_DIRECTION_FEEDBACK_INVALID');
  const wanted = new Map<string, string | null>();
  function add(path: string, sha256: string | null = null): void {
    jobPath(path);
    const existing = wanted.get(path);
    if (existing && sha256 && existing !== sha256) {
      const previousFile = previousBuildSeals?.get(path);
      if (previousFile) throw previousBuildFileError(previousFile.path, 'conflicting publication seals');
      throw new JobError('JOB_SOURCE_MISMATCH');
    }
    wanted.set(path, sha256 ?? existing ?? null);
  }
  for (const path of review.files) {
    const expected = path === review.manifest.sceneReport?.path ? review.manifest.sceneReport.sha256 : undefined;
    add(rootRelative(root.path, resolve(review.root, path)), expected);
  }
  for (const {file} of candidateFiles) add(file.path, file.sha256);
  if (candidate && review.reviewedSource.rig) add(review.reviewedSource.rig.path, review.reviewedSource.rig.sha256);
  for (const file of review.handoff?.record.files ?? []) add(rootRelative(root.path, resolve(review.root, file.path)), file.sha256);
  if (review.handoff?.source && review.handoff.record.source) {
    add(rootRelative(root.path, review.handoff.source), review.handoff.record.source.sha256);
  }
  if (record) add(record.path, record.sha256);
  const questionFiles = collectQuestionFiles(
    root.path,
    project?.questions ?? [],
    project?.interview.records ?? [],
  );
  for (const file of [...declared, ...questionFiles.required]) add(file.path, file.sha256);
  for (const file of questionFiles.optional) {
    if (!wanted.has(file.path)) add(file.path, file.sha256);
  }
  if (wanted.size > maxSourceFiles) {
    throw new JobError('JOB_SOURCE_UNRETAINABLE', `retained source files ${wanted.size} exceed the ${maxSourceFiles}-file limit`);
  }
  const snapshotRoot = join(options.stateRoot, 'snapshots', randomUUID());
  const seals: JobFileIdentity[] = [];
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
    let size = 0;
    const directories = new Set([snapshotRoot, dirname(snapshotRoot), options.stateRoot]);
    for (const [path, expected] of [...wanted].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) {
      const destination = join(snapshotRoot, path);
      const previousFile = previousBuildSeals?.get(path);
      const candidateFile = candidateFiles.find(({file}) => file.path === path);
      const memoryBytes = previousFile ? readPreviousBuildFile(review.root, previousFile) :
        candidateFile ? readCandidateSealedBytes(root.path, candidateFile.file, candidateFile.code) :
        previousAssets?.get(path) ?? parts.bytes.get(path);
      let bytes: Buffer;
      let sha256: string;
      if (memoryBytes !== undefined) {
        bytes = memoryBytes;
        sha256 = previousFile?.sha256 ?? jobHash(bytes);
      } else {
        const source = checkedPath(root.path, jobPath(path));
        const before = lstatSync(source);
        if (!before.isFile() || before.size > maxFileBytes) throw new Error('File type or size exceeds interview limits');
        await cloneRetainedFile(source, destination, options.copySnapshotFile);
        const after = lstatSync(source);
        if (!after.isFile() || before.dev !== after.dev || before.ino !== after.ino || before.size !== after.size ||
            before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs) throw new JobError('JOB_SOURCE_MISMATCH');
        const sourceHash = jobHash(readRegular(checkedPath(root.path, jobPath(path)), maxFileBytes));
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
        directory = dirname(directory);
      }
      seals.push({ path, sha256 });
    }
    for (const directory of [...directories].sort((a, b) => b.length - a.length)) {
      const handle = await open(directory, 'r');
      try { await handle.sync(); }
      finally { await handle.close(); }
      options.afterDirectorySync?.(directory);
    }
    if (candidate) {
      // Preserve the named seal refusals when a source moves after the copy.
      const live = await loadJobReview(review.manifestPath, root.path, context.selector);
      if (live.sourceHash !== review.sourceHash || requestDigest(live.reviewedSource) !== requestDigest(review.reviewedSource))
        throw new JobError('JOB_SOURCE_MISMATCH');
    } else await assertReviewUnchanged(review);
    const retained = await loadJobReview(join(snapshotRoot, request.result.path), root.path, context.selector);
    if (retained.sourceHash !== review.sourceHash || requestDigest(retained.reviewedSource) !== requestDigest(review.reviewedSource)) {
      throw new JobError('JOB_SOURCE_UNRETAINABLE',
        `snapshot reload sourceHash ${retained.sourceHash} requires live ${review.sourceHash}; ` +
        `reviewedSource digest ${requestDigest(retained.reviewedSource)} requires ${requestDigest(review.reviewedSource)} ` +
        `(handoff snapshot ${retained.handoff?.record.config.path ?? 'none'}, live ${review.handoff?.record.config.path ?? 'none'})`);
    }
    const originalIdentity = (file: { path: string; sha256: string } | null): JobFileIdentity | null => file && ({
      path: rootRelative(root.path, resolve(review.root, file.path)), sha256: file.sha256,
    });
    checkpointEvidenceMetadata(snapshotRoot, evidence.checkpointEvidence);
    const model = originalIdentity(review.reviewedSource.rig);
    if (chestLandmarks) {
      const handoffConfig = originalIdentity(review.handoff?.record.config ?? null);
      assertPublishedChestLandmarks(snapshotRoot, model, handoffConfig ? [handoffConfig] : declared, chestLandmarks);
    }
    const modelSource: JobModelSourceBinding = {
      sourceHash: project || context.plan || context.parts || chestLandmarks || previousBuild || commit.commit ? packageSourceDigest(review.sourceHash, record,
        {selector: context.selector, plan: context.plan, parts: parts.identity}, seals, {...evidence, ...previous, ...chest, ...build, ...commit}) : review.sourceHash,
      projectHash: project?.hash ?? null,
      package: { id: review.manifest.id, revision: review.manifest.revision },
      selector: context.selector,
      model,
      direction: originalIdentity(review.direction?.file ?? null),
      optionSet: null, appliedResult: null, plan: context.plan, parts: parts.identity,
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
    const prepared: JobRetainedSource = {
      root, record, seals, snapshotRoot, snapshotIdentity,
      ...(source.checkpointEvidence || source.previousDraft || chestLandmarks || previousBuild ? {checkpointEvidencePackageHash: review.sourceHash} : {}),
      ...chest,
      ...build,
      ...(answeredDirectionFeedback ? {answeredDirectionFeedback} : {}),
      manifestPath: retained.manifestPath,
      source,
      instanceKey: openKey({ mode: 'single', p: boundReview, inputs: { input: review.manifestPath },
        contentHash: source.sourceHash, selection: null }, options.fingerprint),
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
    await options.afterSnapshot?.();
    assertJobSourceCurrent(prepared, {publishing: true});
    if (candidate || source.checkpointEvidence || source.previousDraft || chestLandmarks || previousBuild)
      assertRetainedSnapshotIntact(snapshotRoot, seals, snapshotIdentity);
    return prepared;
  } catch (error) {
    if (snapshotIdentity) await removeOwnedJobSnapshot(options.stateRoot, {snapshotRoot, ...snapshotIdentity});
    if (error instanceof JobError) throw error;
    throw new JobError('JOB_SOURCE_MISMATCH');
  }
}
