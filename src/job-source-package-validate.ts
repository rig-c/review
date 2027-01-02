import { lstatSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { readProject } from './interview-project.ts';
import { jobHash, requestDigest } from './job-api-common.ts';
import { parsePublishedChestLandmarks } from './job-api-edits.ts';
import { commitFields, parsePlanIdentity } from './job-api-record-context.ts';
import { checkpointEvidenceFields, checkpointEvidenceMetadata } from './job-checkpoint-evidence.ts';
import {
  maxSourceFiles, type JobFileIdentity, type JobPreviousBuild, type JobPublishRequest, type JobSelector,
} from './job-contract.ts';
import { previousDraftFields } from './job-previous-draft.ts';
import { JobError, jobPath, jobSha } from './job-validation.ts';
import { supportsPublishedChestLandmarks } from './job-source-edits.ts';
import {
  jobPreviousBuildFiles, parseAnsweredDirectionFeedbackReferences, publishedIdentities,
} from './job-source-evidence.ts';
import { candidateSealFiles, rootRelative, sourceBytes } from './job-source-files.ts';
import { collectQuestionFiles } from './job-source-package-files.ts';
import type { JobPublishedContext, JobRootIdentity } from './job-source-types.ts';
import { admitPreviousBuild } from './manifest-admission.ts';
import { parsePreviousBuild, previousBuildFileError } from './manifest-previous-build.ts';
import type { ReviewPackage } from './manifest.ts';

export function readFrozenPackageRecord(
  root: JobRootIdentity,
  record: JobFileIdentity | null,
  candidate: Extract<JobSelector, {kind: 'candidate'}> | undefined,
  projectNow: number | undefined,
): ReturnType<typeof readProject> | null {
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
        return readProject(root.path, projectNow, 'package');
      }
      return null;
    }
    try { lstatSync(join(root.path, 'project.json')); throw new JobError('JOB_FREEZE_REQUIRED'); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    return null;
  } catch (error) {
    if (error instanceof JobError) throw error;
    throw new JobError('JOB_RECORD_INCOMPLETE');
  }
}

export function validatePublishedPackageContext(
  rootPath: string,
  request: JobPublishRequest,
  context: JobPublishedContext,
  project: ReturnType<typeof readProject> | null,
  hasReadPublished: boolean,
) {
  if (Object.hasOwn(context, 'directionReview')) throw new JobError('JOB_SOURCE_INVALID');
  if (project && !hasReadPublished) {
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
  if (context.plan !== null) {
    parsePlanIdentity(context.plan, 'JOB_SOURCE_MISMATCH', Number.POSITIVE_INFINITY);
    const {steps} = context.plan;
    for (let index = 0; index < steps.length; index++) {
      if (!Object.hasOwn(steps, index)) throw new JobError('JOB_SOURCE_MISMATCH');
    }
  }
  const declared = publishedIdentities(context);
  const previous = previousDraftFields(context, context.selector, declared);
  const evidence = checkpointEvidenceFields(context, context.plan, context.subjects, declared);
  const hasChestLandmarks = Object.hasOwn(context, 'chestLandmarks');
  if (hasChestLandmarks && !supportsPublishedChestLandmarks(context.selector)) throw new JobError('JOB_SOURCE_MISMATCH');
  const chestLandmarks = hasChestLandmarks ? parsePublishedChestLandmarks(context.chestLandmarks) : undefined;
  const chest = chestLandmarks ? {chestLandmarks} : {};
  const commit = commitFields(context);
  checkpointEvidenceMetadata(rootPath, evidence.checkpointEvidence);
  return {answeredDirectionFeedback, previousBuild, build, declared, previous, evidence, chestLandmarks, chest, commit};
}

export function validatePackageReviewAlignment(
  rootPath: string,
  review: ReviewPackage,
  context: JobPublishedContext,
  candidate: Extract<JobSelector, {kind: 'candidate'}> | undefined,
  previousBuild: JobPreviousBuild | undefined,
  declared: readonly JobFileIdentity[],
  answeredDirectionFeedback: ReturnType<typeof parseAnsweredDirectionFeedbackReferences> | undefined,
) {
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
  const previousBuildSeals = previousBuild && jobPreviousBuildFiles(previousBuild, rootPath, review.root, declared);
  if (previousBuild) {
    if (!review.manifest.model || (context.selector?.kind === 'post' && !review.direction))
      throw new JobError('JOB_PREVIOUS_BUILD_INVALID');
    if (!review.manifest.previousBuild) admitPreviousBuild(review.root, previousBuild);
  }
  if (answeredDirectionFeedback && !review.direction) throw new JobError('JOB_ANSWERED_DIRECTION_FEEDBACK_INVALID');
  return {candidateFiles, previousBuildSeals};
}

export function collectWantedPackageFiles(
  rootPath: string,
  review: ReviewPackage,
  record: JobFileIdentity | null,
  candidate: Extract<JobSelector, {kind: 'candidate'}> | undefined,
  candidateFiles: ReturnType<typeof candidateSealFiles>,
  previousBuildSeals: Map<string, JobFileIdentity> | undefined,
  declared: readonly JobFileIdentity[],
  project: ReturnType<typeof readProject> | null,
) {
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
    add(rootRelative(rootPath, resolve(review.root, path)), expected);
  }
  for (const {file} of candidateFiles) add(file.path, file.sha256);
  if (candidate && review.reviewedSource.rig) add(review.reviewedSource.rig.path, review.reviewedSource.rig.sha256);
  for (const file of review.handoff?.record.files ?? []) add(rootRelative(rootPath, resolve(review.root, file.path)), file.sha256);
  if (review.handoff?.source && review.handoff.record.source) {
    add(rootRelative(rootPath, review.handoff.source), review.handoff.record.source.sha256);
  }
  if (record) add(record.path, record.sha256);
  const questionFiles = collectQuestionFiles(
    { jobPath, jobSha, jobHash, sourceBytes },
    rootPath,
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
  return {wanted, add};
}
