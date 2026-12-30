import { parseFeedback } from './session.ts';
import { parsePartsIssue } from './parts-comment.ts';
import { parseStageComment, hasStageComment, projectComments, commentModes } from './stage-comment.ts';
import { validatePngCrop, validatePngCropMetadata } from './comment-crops.ts';
import {parseControlPart, parseControlView} from './control.ts';
import {
  type JobComment, type JobCommentAnchor, type JobCommentContext, type JobContextComment, type SourceV3,
} from './job-contract.ts';
import { JobError, jobId, jobSha, jobText } from './job-validation.ts';
import { asCode, commentsObject, jobInteger } from './job-api-common.ts';
import { parseJobSelector, parseJobSubject } from './job-api-requests.ts';
import { parseActWords } from './job-api-act.ts';

function commentCrop(value: unknown): void {
  const crop = commentsObject(value, ['path', 'sha256', 'width', 'height'], ['png']);
  jobSha(crop.sha256);
  validatePngCropMetadata(crop as unknown as Parameters<typeof validatePngCropMetadata>[0]);
  if (Object.hasOwn(crop, 'png')) validatePngCrop(crop as unknown as Parameters<typeof validatePngCrop>[0]);
}

/** Both checkpoint values and pins obey the source's declared checkpoint mapping. */
export function assertCommentsCheckpointBinding(source: SourceV3, checkpointId: string, planStepId: string): void {
  if (!source.plan?.steps.some(step => step.id === planStepId) ||
      'record' in source && checkpointId !== planStepId) throw new JobError('JOB_ACT_INVALID');
  const evidence = source.checkpointEvidence?.find(packet => packet.checkpointId === checkpointId);
  if (evidence && evidence.planStepId !== planStepId) throw new JobError('JOB_ACT_INVALID');
}

function parseCommentAnchor(raw: unknown, text: string, source?: SourceV3 | string): JobCommentAnchor {
  const item = commentsObject(raw, [], Object.keys(raw && typeof raw === 'object' ? raw : {}));
  const sourceHash = typeof source === 'string' ? source : source?.sourceHash;
  if ('schema' in item) {
    commentsObject(item, ['schema', 'id', 'parts', 'sourceHash', 'rigRegion', 'imageRegion', 'view', 'crop', 'nativeCrop']);
    const issue = parsePartsIssue({...item, summary: text}, true, false, false);
    const comparison = issue.view.comparison;
    if (comparison?.mode === 'difference' && comparison.operand === 'previous-draft' &&
        (issue.view.mode !== 'assembled' || !source || typeof source === 'string' || 'record' in source || !source.previousDraft)) {
      throw new JobError('JOB_ACT_INVALID');
    }
    if (issue.crop.png !== undefined) validatePngCrop(issue.crop as Parameters<typeof validatePngCrop>[0]);
    if (sourceHash && issue.sourceHash !== sourceHash) throw new JobError('JOB_ACT_SOURCE_STALE');
    if (source && typeof source !== 'string' && !('record' in source)) {
      if (!source.parts || issue.parts.some(part => !source.parts!.images.some(image =>
        image.role === 'part' && image.path === `parts/${part.name}.png` && image.sha256 === part.imageHash))) throw new JobError('JOB_ACT_SOURCE_STALE');
    }
    const {summary: _summary, ...anchor} = issue;
    return anchor;
  }
  if ('frameStart' in item) {
    commentsObject(item, ['id', 'frameStart', 'frameEnd', 'target', 'category'], ['context', 'side']);
    commentsObject(item.target, ['kind', 'name']);
    jobId(item.id);
    if ('side' in item && item.side !== 'a' && item.side !== 'b') throw new JobError('JOB_ACT_INVALID');
    const feedback = parseFeedback({...item, summary: text});
    const context = feedback.context as Record<string, unknown> | undefined;
    if (hasStageComment(context?.comment)) {
      const mark = parseStageComment(context!.comment);
      validatePngCrop(mark.crop);
      if (sourceHash && mark.sourceHash !== sourceHash) throw new JobError('JOB_ACT_SOURCE_STALE');
      if (source && typeof source !== 'string' && !('record' in source) &&
          mark.viewport !== 'reference' && mark.modelHash !== source.model?.sha256) throw new JobError('JOB_ACT_SOURCE_STALE');
    }
    const {summary: _summary, ...anchor} = feedback;
    return {...anchor, ...('side' in item ? {side: item.side as 'a' | 'b'} : {})};
  }
  if ('checkpointId' in item) {
    commentsObject(item, ['checkpointId', 'planStepId']);
    const checkpointId = jobId(item.checkpointId), planStepId = jobId(item.planStepId);
    if (source && typeof source !== 'string') assertCommentsCheckpointBinding(source, checkpointId, planStepId);
    return {checkpointId, planStepId};
  }
  if ('name' in item) {
    commentsObject(item, ['name'], ['imageRegion', 'crop', 'nativeCrop']);
    const name = jobText(item.name);
    if (source) throw new JobError('JOB_ACT_SOURCE_STALE');
    if (Object.keys(item).length === 1) return {name};
    commentsObject(item, ['name', 'imageRegion', 'crop', 'nativeCrop']);
    const region = commentsObject(item.imageRegion, ['x', 'y', 'width', 'height']);
    for (const axis of ['x', 'y', 'width', 'height']) jobInteger(region[axis]);
    if (!region.width || !region.height || Number(region.width) * Number(region.height) > 16777216) throw new JobError('JOB_ACT_INVALID');
    commentsObject(item.nativeCrop, ['path', 'sha256', 'width', 'height']);
    commentCrop(item.crop); commentCrop(item.nativeCrop);
    if ((item.nativeCrop as {width: number}).width !== region.width ||
        (item.nativeCrop as {height: number}).height !== region.height) throw new JobError('JOB_ACT_INVALID');
    return structuredClone(item) as unknown as JobCommentAnchor;
  }
  throw new JobError('JOB_ACT_INVALID');
}

/** Structural/source-identity decoding only. Original asset freshness remains with the retained-source owner. */
export function parseComments(value: unknown, source?: SourceV3 | string): JobComment[] {
  return decodeComments(value, source, false);
}

export function decodeComments(value: unknown, source: SourceV3 | string | undefined, withContext: false): JobComment[];
export function decodeComments(value: unknown, source: SourceV3 | string | undefined, withContext: true): JobContextComment[];
export function decodeComments(value: unknown, source: SourceV3 | string | undefined, withContext: boolean): JobContextComment[] {
  return asCode(() => {
    if (!Array.isArray(value) || value.length > 1000) throw new JobError('JOB_ACT_INVALID');
    const ids = new Set<string>();
    const comments: JobContextComment[] = value.map(raw => {
      const item = commentsObject(raw, ['text'], withContext ? ['anchor', 'context'] : ['anchor']);
      const text = parseActWords(item.text, 'JOB_ACT_INVALID');
      if (!text.trim()) throw new JobError('JOB_ACT_INVALID');
      const context = Object.hasOwn(item, 'context') ? {context: parseCommentContext(item.context, source)} : {};
      if (!Object.hasOwn(item, 'anchor')) return {text, ...context};
      const anchor = parseCommentAnchor(item.anchor, text, source);
      if ('id' in anchor) {
        if (ids.has(anchor.id)) throw new JobError('JOB_ACT_INVALID');
        ids.add(anchor.id);
      }
      return {text, anchor, ...context};
    });
    // The signed projection covers text and anchor only; context restores a view and is not signed text.
    projectComments(comments.map(({text, anchor}) => anchor === undefined ? {text} : {text, anchor}));
    return comments;
  }, 'JOB_ACT_INVALID');
}

/** act@7 comment context. Each field reuses the decoder of the pin or restore path it copies. */
function parseCommentContext(raw: unknown, source?: SourceV3 | string): JobCommentContext {
  const item = commentsObject(raw, [], ['subject', 'mode', 'tab', 'part', 'region', 'viewMode', 'camera', 'frame']);
  if (!Object.keys(item).length) throw new JobError('JOB_ACT_INVALID');
  const out: Record<string, unknown> = {};
  if ('subject' in item) {
    const subject = commentsObject(item.subject, ['ask', 'sourceHash'], ['selector']);
    const ask = parseJobSubject(subject.ask), sourceHash = jobSha(subject.sourceHash);
    const selector = 'selector' in subject ? parseJobSelector(subject.selector) : undefined;
    if (selector === null) throw new JobError('JOB_ACT_INVALID');
    const bound = typeof source === 'string' ? source : source?.sourceHash;
    if (bound && sourceHash !== bound) throw new JobError('JOB_ACT_SOURCE_STALE');
    if (selector && source && typeof source !== 'string' && !('record' in source) &&
        JSON.stringify(selector) !== JSON.stringify(source.selector)) throw new JobError('JOB_ACT_SOURCE_STALE');
    out.subject = {ask, sourceHash, ...(selector ? {selector} : {})};
  }
  if ('mode' in item) {
    if (!(commentModes as readonly unknown[]).includes(item.mode)) throw new JobError('JOB_ACT_INVALID');
    out.mode = item.mode;
  }
  if ('tab' in item) {
    // The inspector values parseBookmark accepts (web/inspection-persistence.ts).
    if (!['view', 'rig', 'playback', 'feedback'].includes(item.tab as string)) throw new JobError('JOB_ACT_INVALID');
    out.tab = item.tab;
  }
  if ('part' in item) {
    const part = parseControlPart(item.part);
    if (!part) throw new JobError('JOB_ACT_INVALID');
    out.part = part;
  }
  if ('region' in item) {
    const region = commentsObject(item.region, ['x', 'y', 'width', 'height']);
    for (const axis of ['x', 'y', 'width', 'height']) {
      const n = region[axis];
      if (typeof n !== 'number' || !Number.isFinite(n) || Math.abs(n) > Number.MAX_SAFE_INTEGER) throw new JobError('JOB_ACT_INVALID');
    }
    if ((region.width as number) < 0 || (region.height as number) < 0) throw new JobError('JOB_ACT_INVALID');
    out.region = {x: region.x, y: region.y, width: region.width, height: region.height};
  }
  if ('viewMode' in item) {
    if (item.viewMode !== 'item' && item.viewMode !== 'assembled') throw new JobError('JOB_ACT_INVALID');
    out.viewMode = item.viewMode;
  }
  if ('camera' in item) {
    const space = (item.camera as {space?: unknown} | null)?.space;
    if (space !== 'world' && space !== 'image') throw new JobError('JOB_ACT_INVALID');
    const cameras = {rig: null, a: null, b: null, reference: null, [space === 'world' ? 'rig' : 'reference']: item.camera};
    const view = parseControlView({schema: 'rig-review-view/1', cameras});
    out.camera = space === 'world' ? view.cameras.rig : view.cameras.reference;
  }
  if ('frame' in item) {
    const frame = commentsObject(item.frame, ['index', 'basis']);
    if (!Number.isSafeInteger(frame.index) || (frame.index as number) < 0 ||
        (frame.basis !== 'producer' && frame.basis !== 'reference')) throw new JobError('JOB_ACT_INVALID');
    out.frame = {index: frame.index, basis: frame.basis};
  }
  return out as JobCommentContext;
}
