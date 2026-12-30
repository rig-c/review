import { posix } from 'node:path';
import {
  inspectSceneQuestion, jsonObject, type InterviewQuestion, type InterviewSet,
} from './interview-project.ts';
import { jobHash, jobObject } from './job-api-common.ts';
import { optionSetRefs } from './job-api-requests.ts';
import type { JobFileIdentity, RecordPublishedContext, RecordResult } from './job-contract.ts';
import { JobError, jobPath, jobSha } from './job-validation.ts';
import { sourceBytes } from './job-source-files.ts';
import {
  asPlainObject, readClosureFileBytes, readProjectRecordBytes, recordInterviewCollections,
} from './job-source-project.ts';

function isOptionIdentifier(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(value);
}

function isNonEmptyTrimmedText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function validateOptionSetStructure(
  raw: Record<string, unknown>,
  questionId: string,
  setId: string,
  allowedStages: readonly string[],
): InterviewSet {
  const assembly = asPlainObject(raw.assembly);
  const rule = assembly?.rule;
  const asksRaw = Array.isArray(raw.asks) ? raw.asks : null;
  if (
    raw.schema !== 'rig-create/interview-options@1' ||
    !isOptionIdentifier(raw.id) ||
    raw.id !== setId ||
    !isOptionIdentifier(questionId) ||
    raw.question !== questionId ||
    !allowedStages.includes(String(raw.stage)) ||
    !isNonEmptyTrimmedText(raw.drafted_by) ||
    typeof raw.drafted_at !== 'string' ||
    !Number.isFinite(Date.parse(raw.drafted_at)) ||
    !asksRaw ||
    asksRaw.length === 0 ||
    !['single', 'concat', 'merge'].includes(String(rule)) ||
    (rule === 'single' && asksRaw.length !== 1)
  ) {
    throw new JobError('JOB_SOURCE_MISMATCH');
  }
  const asks: Record<string, unknown>[] = [];
  const askIds = new Set<string>();
  for (const entry of asksRaw) {
    const ask = asPlainObject(entry);
    if (!ask || !isOptionIdentifier(ask.id) || askIds.has(ask.id) || !isNonEmptyTrimmedText(ask.prompt)) {
      throw new JobError('JOB_SOURCE_MISMATCH');
    }
    askIds.add(ask.id);
    if (!Array.isArray(ask.options)) throw new JobError('JOB_SOURCE_MISMATCH');
    const options: Record<string, unknown>[] = [];
    const optionIds = new Set<string>();
    for (const optEntry of ask.options) {
      const option = asPlainObject(optEntry);
      if (
        !option ||
        !isOptionIdentifier(option.id) ||
        optionIds.has(option.id) ||
        !isNonEmptyTrimmedText(option.label) ||
        !isNonEmptyTrimmedText(option.effect) ||
        typeof option.recommended !== 'boolean' ||
        !['value', 'other', 'auto'].includes(String(option.kind)) ||
        (option.recommended && (option.kind !== 'value' || !isNonEmptyTrimmedText(option.reason))) ||
        (option.kind === 'value'
          ? !('fragment' in option) ||
            (rule === 'concat' && !Array.isArray(option.fragment)) ||
            (rule === 'merge' && asPlainObject(option.fragment) === null)
          : 'fragment' in option)
      ) {
        throw new JobError('JOB_SOURCE_MISMATCH');
      }
      optionIds.add(option.id);
      options.push(option);
    }
    if (
      options.filter(option => option.kind === 'value').length < 2 ||
      options.filter(option => option.kind === 'other').length !== 1 ||
      options.filter(option => option.kind === 'auto').length !== 1 ||
      options.filter(option => option.recommended === true).length !== 1
    ) {
      throw new JobError('JOB_SOURCE_MISMATCH');
    }
    asks.push(ask);
  }
  if (raw.constraints !== undefined) {
    if (!Array.isArray(raw.constraints)) throw new JobError('JOB_SOURCE_MISMATCH');
    for (const entry of raw.constraints) {
      const constraint = asPlainObject(entry);
      const names = constraint?.asks;
      const allowed = constraint?.allowed;
      if (
        !constraint ||
        !Array.isArray(names) ||
        names.length === 0 ||
        new Set(names).size !== names.length ||
        names.some(name => typeof name !== 'string' || !askIds.has(name)) ||
        !Array.isArray(allowed) ||
        allowed.length === 0
      ) {
        throw new JobError('JOB_SOURCE_MISMATCH');
      }
      for (const tuple of allowed) {
        if (!Array.isArray(tuple) || tuple.length !== names.length) {
          throw new JobError('JOB_SOURCE_MISMATCH');
        }
        for (let i = 0; i < names.length; i++) {
          const targetAsk = asks.find(ask => ask.id === names[i]);
          const targetOptions = Array.isArray(targetAsk?.options) ? targetAsk.options as Record<string, unknown>[] : [];
          if (!targetOptions.some(option => option.id === tuple[i] && option.kind === 'value')) {
            throw new JobError('JOB_SOURCE_MISMATCH');
          }
        }
      }
    }
  }
  return raw as unknown as InterviewSet;
}

export function decodeRetainedRecordProject(
  snapshotRoot: string,
  seals: readonly JobFileIdentity[],
  result: RecordResult,
  context: RecordPublishedContext,
): {
  readonly questions: readonly InterviewQuestion[];
  readonly optionSetFile: JobFileIdentity | null;
  readonly optionSetFiles?: readonly JobFileIdentity[];
} {
  const sealMap = new Map<string, string>();
  for (const seal of seals) {
    sealMap.set(seal.path, seal.sha256);
  }
  const recordSha = sealMap.get('project.json');
  if (!recordSha) throw new JobError('JOB_SOURCE_MISMATCH');
  const { project } = readProjectRecordBytes(snapshotRoot, { path: 'project.json', sha256: recordSha });

  if (result.kind === 'option-set') {
    if (context.plan !== null) {
      throw new JobError('JOB_SOURCE_MISMATCH');
    }
    const interview = asPlainObject(project.interview);
    if (!interview) throw new JobError('JOB_SOURCE_MISMATCH');
    // #1004: one question per published set, in set order; one set keeps the original single-question result.
    const decodedSets = optionSetRefs(result).map(({ questionId, setId }) => {
    const collections = recordInterviewCollections(interview);
    const matches: { readonly pending: unknown; readonly allowedStages: readonly string[] }[] = [];
    for (const [items, allowedStages] of collections) {
      if (items !== undefined && !Array.isArray(items)) throw new JobError('JOB_SOURCE_MISMATCH');
      for (const rawItem of Array.isArray(items) ? items : []) {
        const item = asPlainObject(rawItem);
        if (!item) throw new JobError('JOB_SOURCE_MISMATCH');
        if (item.id === questionId) {
          matches.push({ pending: item.pending_options, allowedStages });
        }
      }
    }
    if (matches.length !== 1 || matches[0]!.pending === undefined) {
      throw new JobError('JOB_SOURCE_MISMATCH');
    }
    let ref: JobFileIdentity;
    try {
      const pendingObj = jobObject(matches[0]!.pending, ['path', 'sha256']);
      ref = { path: jobPath(pendingObj.path), sha256: jobSha(pendingObj.sha256) };
    } catch {
      throw new JobError('JOB_SOURCE_MISMATCH');
    }
    if (
      ref.path === 'project.json' ||
      ['derived', 'outputs', 'scratch', 'node_modules', '.git'].includes(ref.path.split('/')[0]!) ||
      sealMap.get(ref.path) !== ref.sha256
    ) {
      throw new JobError('JOB_SOURCE_MISMATCH');
    }
    let optionBytes: Buffer;
    let rawSet: Record<string, unknown>;
    try {
      optionBytes = sourceBytes(snapshotRoot, ref.path);
      if (jobHash(optionBytes) !== ref.sha256) throw new Error('Option set hash mismatch');
      rawSet = jsonObject(optionBytes);
    } catch {
      throw new JobError('JOB_SOURCE_MISMATCH');
    }
    const set = validateOptionSetStructure(rawSet, questionId, setId, matches[0]!.allowedStages);
    const images: InterviewQuestion['images'] = [];
    const ctx = asPlainObject(rawSet.context);
    if (ctx?.kind === 'scene') {
      try {
        const scene = inspectSceneQuestion(project, ctx, set, Date.now(), ref => {
          if (sealMap.get(ref.path) !== ref.sha256) throw new JobError('JOB_SOURCE_MISMATCH');
          return jsonObject(readClosureFileBytes(snapshotRoot, ref));
        });
        if (scene.images.every(({ref}) => sealMap.get(ref.path) === ref.sha256)) images.push(...scene.images);
      } catch {
        // A record can still be answered when its bound scene cannot be displayed.
      }
    } else if (ctx && ctx.kind !== 'rig' && Array.isArray(ctx.files)) {
      for (const rawFile of ctx.files) {
        const fileObj = asPlainObject(rawFile);
        if (!fileObj || typeof fileObj.path !== 'string' || typeof fileObj.sha256 !== 'string') {
          throw new JobError('JOB_SOURCE_MISMATCH');
        }
        const filePath = jobPath(fileObj.path);
        const fileSha = jobSha(fileObj.sha256);
        if (sealMap.get(filePath) !== fileSha) throw new JobError('JOB_SOURCE_MISMATCH');
        const ext = posix.extname(filePath).toLowerCase();
        const mime = ({
          '.png': 'image/png',
          '.jpg': 'image/jpeg',
          '.jpeg': 'image/jpeg',
          '.webp': 'image/webp',
          '.svg': 'image/svg+xml',
        } as Record<string, string>)[ext];
        if (mime) {
          images.push({ ref: { path: filePath, sha256: fileSha }, name: posix.basename(filePath), type: mime });
        }
      }
    }
    // Older record readers retained only inputs/evidence. Keep those records usable,
    // but expose a parts picture only when the option's entire draft closure is sealed.
    let hasBoundParts = false;
    const boundParts = ctx?.kind === 'parts' ? asPlainObject(ctx.parts) : null;
    if (boundParts && typeof boundParts.path === 'string' && Array.isArray(boundParts.files)) {
      try {
        const root = jobPath(boundParts.path), paths = new Set<string>();
        hasBoundParts = boundParts.files.every(value => {
          const file = asPlainObject(value);
          if (!file) return false;
          const path = jobPath(file.path), sha = jobSha(file.sha256);
          if (!path.startsWith(root + '/') || paths.has(path) || sealMap.get(path) !== sha) return false;
          paths.add(path);
          return true;
        }) && paths.has(root + '/parts.json');
      } catch {hasBoundParts = false;}
    }
    return {
      question: {
        ref,
        set,
        editable: true,
        images,
        hasParts: hasBoundParts,
        ...(ctx?.kind === 'scene' && images.length ? {scenePicture: true as const} : {}),
        ...(set.stage === 'post-interview' && !images.length && (ctx?.kind === 'rig' || ctx?.kind === 'scene')
          ? {missingPicture: ctx.kind} : {}),
      } satisfies InterviewQuestion,
      ref,
    };
    });
    return {
      questions: decodedSets.map(item => item.question),
      optionSetFile: decodedSets[0]!.ref,
      ...(result.sets ? { optionSetFiles: decodedSets.map(item => item.ref) } : {}),
    };
  }

  if (context.plan === null) {
    throw new JobError('JOB_SOURCE_MISMATCH');
  }
  const planObj = asPlainObject(project.plan);
  const rawSteps = planObj?.steps;
  if (!Array.isArray(rawSteps) || rawSteps.length !== context.plan.steps.length) {
    throw new JobError('JOB_SOURCE_MISMATCH');
  }
  for (let i = 0; i < rawSteps.length; i++) {
    const stepObj = asPlainObject(rawSteps[i]);
    if (!stepObj || typeof stepObj.id !== 'string' || stepObj.id !== context.plan.steps[i]!.id) {
      throw new JobError('JOB_SOURCE_MISMATCH');
    }
  }
  return { questions: [], optionSetFile: null };
}
