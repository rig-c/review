import { checkpointEvidenceFields } from './job-checkpoint-evidence.ts';
import {previousDraftFields} from './job-previous-draft.ts';
import {parseJobPartsIdentity} from './job-source.ts';
import {
  JOB_CHEST_LANDMARKS_ACT_SCHEMA, JOB_COMMENT_ONLY_ACT_SCHEMA, JOB_COMMENT_CONTEXT_ACT_SCHEMA,
  JOB_COMMENTS_ACT_SCHEMA, JOB_MESH_EDITS_ACT_SCHEMA, JOB_PLAN_BOUND_SIGNOFF_STAGES, JOB_RECORD_ACT_SCHEMA,
  JOB_RECORD_SIGNOFF_STAGES, maxSourceFiles, type JobChestLandmarkEdit, type JobChestLandmarksAct,
  type JobCommentCarrier, type JobCommentOnlyAct, type JobCommentsAct, type JobContextComment,
  type JobContextCommentsAct, type JobFileIdentity, type JobMeshEdit, type JobMeshEditsAct,
  type JobPlanIdentity, type JobSourceBinding, type OptionSource, type RecordSource, type SourceV3,
} from './job-contract.ts';
import { JobError, jobId, jobSha, jobText } from './job-validation.ts';
import { asCode, commentsObject, parseFileRow } from './job-api-common.ts';
import { parseJobSelector } from './job-api-requests.ts';
import { commitFields, parsePlanIdentity } from './job-api-record-context.ts';
import { isRecordSource, parseRecordSource, validateRecordAskSubject } from './job-api-record.ts';
import { parseActWords, parseHumanAuthority, parsePicksSelections, parseRecordAct } from './job-api-act.ts';
import { assertCommentsCheckpointBinding, decodeComments, parseComments } from './job-api-comments.ts';
import { parseChestLandmarkEdits, parseMeshEdits } from './job-api-edits.ts';

function commentsSource(raw: unknown): Exclude<SourceV3, OptionSource>;
function commentsSource(raw: unknown, commentOnly: true): JobCommentOnlyAct['source'];
function commentsSource(raw: unknown, commentOnly = false): JobCommentOnlyAct['source'] {
  if (isRecordSource(raw)) {
    if (Object.hasOwn(raw, 'directionReview')) throw new JobError('JOB_ACT_INVALID');
    const record = parseRecordSource(raw);
    // Option-set records carry decisions only through picks; act@10 comments on them as well (#1226).
    if (record.subject !== 'plan' && !commentOnly) throw new JobError('JOB_ACT_INVALID');
    return record;
  }
  const common = ['sourceHash', 'projectHash', 'package', 'direction', 'optionSet', 'appliedResult', 'plan', 'parts'];
  const item = commentsObject(raw, [...common, 'selector', 'model'],
    ['checkpointEvidence', 'previousDraft', 'commit', ...(commentOnly ? ['files'] : [])]);
  jobSha(item.sourceHash); if (item.projectHash !== null) jobSha(item.projectHash);
  commitFields(item, 'JOB_ACT_INVALID');
  const pkg = commentsObject(item.package, ['id', 'revision']); jobText(pkg.id); jobText(pkg.revision);
  for (const key of ['direction', 'model']) if (item[key] !== null) parseFileRow(item[key], 'JOB_ACT_INVALID');
  const selector = parseJobSelector(item.selector);
  const previousDraft = previousDraftFields(item, selector);
  if (previousDraft.previousDraft && item.parts === null) throw new JobError('JOB_ACT_INVALID');
  if (item.optionSet !== null) {
    const set = commentsObject(item.optionSet, ['id', 'sha256']); jobId(set.id); jobSha(set.sha256);
  }
  if (item.appliedResult !== null) {
    const applied = commentsObject(item.appliedResult, ['id', 'modelHash']); jobId(applied.id); jobSha(applied.modelHash);
  }
  if (item.plan !== null) parsePlanIdentity(item.plan, 'JOB_ACT_INVALID');
  if (item.parts !== null) parseJobPartsIdentity(item.parts);
  if ('checkpointEvidence' in item) {
    if (!Array.isArray(item.checkpointEvidence)) throw new JobError('JOB_ACT_INVALID');
    // Validate the declared packet with the existing codec. Actual closure seals remain
    // with the retained-source owner; a decoder has neither files nor source authority.
    const declarations = item.checkpointEvidence.map(raw => commentsObject(raw,
      ['schema', 'checkpointId', 'planStepId', 'tiles', 'table', 'routesText', 'recommendationText'], ['pair']));
    const subjects = declarations.map(row => ({kind: 'checkpoint' as const, checkpointId: jobId(row.checkpointId), planStepId: jobId(row.planStepId)}));
    const files = declarations.flatMap(row => {
      if (!Array.isArray(row.tiles)) throw new JobError('JOB_ACT_INVALID');
      return [...row.tiles, row.table].map(file => parseFileRow(
        {path: (file as JobFileIdentity)?.path, sha256: (file as JobFileIdentity)?.sha256}, 'JOB_ACT_INVALID'));
    });
    checkpointEvidenceFields(item, item.plan as JobPlanIdentity | null, subjects, files);
  }
  if (commentOnly && Object.hasOwn(item, 'files')) {
    if (!Array.isArray(item.files) || item.files.length > maxSourceFiles) throw new JobError('JOB_ACT_INVALID');
    let previousPath: string | undefined;
    for (const rawFile of item.files) {
      const {path} = parseFileRow(rawFile, 'JOB_ACT_INVALID');
      // Strict increase matches package seal order and rejects duplicate paths.
      if (previousPath !== undefined && previousPath >= path) throw new JobError('JOB_ACT_INVALID');
      previousPath = path;
    }
  }
  return structuredClone(item) as unknown as Exclude<JobCommentOnlyAct['source'], RecordSource>;
}

export function isRigDraftVerdictSource(source: JobSourceBinding): boolean {
  return source.selector?.kind === 'draft' && !!source.model && !!source.projectHash && source.direction === null;
}

/** Decode historical @6 acts with comments and their original source bindings. */
export function parseCommentsAct(raw: unknown): JobCommentsAct {
  return decodeCommentsAct(raw, JOB_COMMENTS_ACT_SCHEMA) as JobCommentsAct;
}

/** Public @7 decoder for the context-aware act kinds. @6 input refuses. */
export function parseContextCommentsAct(raw: unknown): JobContextCommentsAct {
  return decodeCommentsAct(raw, JOB_COMMENT_CONTEXT_ACT_SCHEMA) as JobContextCommentsAct;
}

/** Public @8 decoder. Model freshness and topology are checked by the writer. */
export function parseMeshEditsAct(raw: unknown): JobMeshEditsAct {
  return decodeCommentsAct(raw, JOB_MESH_EDITS_ACT_SCHEMA) as JobMeshEditsAct;
}

export function parseChestLandmarksAct(raw: unknown): JobChestLandmarksAct {
  return decodeCommentsAct(raw, JOB_CHEST_LANDMARKS_ACT_SCHEMA) as JobChestLandmarksAct;
}

/** Public @10 decoder (#1226): comments and optional carriers on a publication, with no ask. Model freshness,
 * topology and declared chest seeds are checked by the writer, as for @8 and @9. */
export function parseCommentOnlyAct(raw: unknown): JobCommentOnlyAct {
  return asCode(() => {
    const item = commentsObject(raw, ['schema', 'actId', 'jobId', 'publicationId', 'kind', 'authority', 'at', 'source', 'value']);
    if (item.schema !== JOB_COMMENT_ONLY_ACT_SCHEMA || item.kind !== 'comments') throw new JobError('JOB_ACT_INVALID');
    for (const key of ['actId', 'jobId', 'publicationId']) jobId(item[key]);
    parseHumanAuthority(item.authority, 'JOB_ACT_INVALID');
    if (typeof item.at !== 'string' || !Number.isFinite(Date.parse(item.at))) throw new JobError('JOB_ACT_INVALID');
    const source = commentsSource(item.source, true);
    return {...structuredClone(item), source, value: parseCommentOnlyValue(item.value, source)} as unknown as JobCommentOnlyAct;
  }, 'JOB_ACT_INVALID');
}

/** Decode the act@10 value against either a live publication or a local source hash and reviewed model. */
export function parseCommentOnlyValue(raw: unknown, source: SourceV3 | string, localModel?: JobCommentCarrier['file'] | null): JobCommentOnlyAct['value'] {
  return asCode(() => {
    const value = commentsObject(raw, ['comments'], ['carriers']);
    const comments = decodeComments(value.comments, source, true);
    // Checkpoint pins, question-image pins (no content hash until #1230), compare sides and ask subjects stay with asks.
    if (comments.some(({anchor, context}) => context?.subject || (anchor && ('checkpointId' in anchor || 'side' in anchor ||
        ('name' in anchor && !('schema' in anchor)))))) throw new JobError('JOB_ACT_INVALID');
    const model = typeof source === 'string' ? localModel : 'record' in source ? null : source.model;
    const carriers = Object.hasOwn(value, 'carriers') ? commentCarriers(value.carriers, model) : undefined;
    if (!comments.length && !carriers) throw new JobError('JOB_ACT_INVALID');
    return {comments, ...(carriers ? {carriers} : {})};
  }, 'JOB_ACT_INVALID');
}

/** act@10 carriers: the act@8/@9 payload unchanged, each kind once, bound to the displayed model file. */
function commentCarriers(raw: unknown, model: JobCommentCarrier['file'] | null | undefined): readonly JobCommentCarrier[] {
  if (!Array.isArray(raw) || !raw.length || raw.length > 2) throw new JobError('JOB_ACT_INVALID');
  const kinds = new Set<unknown>();
  return raw.map(entry => {
    const kind = (entry as {kind?: unknown} | null)?.kind;
    if (kind !== 'mesh-edits' && kind !== 'chest-landmarks') throw new JobError('JOB_ACT_INVALID');
    const payload = kind === 'mesh-edits' ? 'meshEdits' : 'chestLandmarks';
    const item = commentsObject(entry, ['kind', 'file', payload]);
    const file = parseFileRow(item.file, 'JOB_ACT_INVALID');
    if (kinds.has(kind) || !model || file.path !== model.path || file.sha256 !== model.sha256) throw new JobError('JOB_ACT_INVALID');
    kinds.add(kind);
    return kind === 'mesh-edits' ? {kind, file, meshEdits: parseMeshEdits(item.meshEdits)}
      : {kind, file, chestLandmarks: parseChestLandmarkEdits(item.chestLandmarks)};
  });
}

type CommentsWireAct = JobCommentsAct | JobContextCommentsAct | JobMeshEditsAct | JobChestLandmarksAct;

function decodePicksCommentsAct(item: Record<string, unknown>): Extract<JobCommentsAct, {kind: 'interview-picks'}> {
  if (Object.hasOwn(item, 'still')) throw new JobError('JOB_ACT_INVALID');
  const {comments: rawComments, ...value} = commentsObject(item.value, ['questionId', 'selections', 'note', 'comments']);
  const selections = parsePicksSelections(value.selections, commentsObject);
  // Image anchors have no source-hash member. The act binds the option set independently.
  const comments = parseComments(rawComments);
  if (comments.some(comment => comment.anchor && 'checkpointId' in comment.anchor)) throw new JobError('JOB_ACT_INVALID');
  if (isRecordSource(item.source)) {
    const picks = parseRecordAct({...item, schema: JOB_RECORD_ACT_SCHEMA, value: {...value, selections}});
    return {...picks, schema: JOB_COMMENTS_ACT_SCHEMA, value: {...picks.value, comments}} as Extract<JobCommentsAct, {kind: 'interview-picks'}>;
  }
  const source = commentsSource(item.source);
  if ('record' in source || !source.optionSet) throw new JobError('JOB_ACT_INVALID');
  const questionId = jobId(value.questionId), note = parseActWords(value.note, 'JOB_ACT_INVALID');
  return {...structuredClone(item), source, value: {questionId, selections, note, comments}} as unknown as Extract<JobCommentsAct, {kind: 'interview-picks'}>;
}

function decodeCommentsAct(raw: unknown, schema: CommentsWireAct['schema']): CommentsWireAct {
  return asCode(() => {
    const item = commentsObject(raw, ['schema', 'actId', 'jobId', 'askId', 'publicationId', 'kind', 'authority', 'at', 'source', 'value'], ['still']);
    if (item.schema !== schema) throw new JobError('JOB_ACT_INVALID');
    for (const key of ['actId', 'jobId', 'askId', 'publicationId']) jobId(item[key]);
    parseHumanAuthority(item.authority, 'JOB_ACT_INVALID');
    if (typeof item.at !== 'string' || !Number.isFinite(Date.parse(item.at))) throw new JobError('JOB_ACT_INVALID');
    if (schema === JOB_COMMENTS_ACT_SCHEMA && item.kind === 'interview-picks') return decodePicksCommentsAct(item);
    const source = commentsSource(item.source);
    const fields: Record<string, readonly string[]> = {
      checkpoint: ['checkpointId', 'planStepId', 'outcome', 'comments'],
      'parts-verdict': ['verdict', 'comments'], 'review-verdict': ['stage', 'verdict', 'comments'],
      signoff: ['stage', 'decision', 'comments'], reopen: ['stage', 'comments'],
    };
    const keys = typeof item.kind === 'string' && Object.hasOwn(fields, item.kind) ? fields[item.kind] : undefined;
    if (!keys) throw new JobError('JOB_ACT_INVALID');
    const at9 = schema === JOB_CHEST_LANDMARKS_ACT_SCHEMA;
    const supportsMesh = schema === JOB_MESH_EDITS_ACT_SCHEMA || at9;
    const value = commentsObject(item.value, at9 ? [...keys, 'chestLandmarks'] : keys,
      supportsMesh && item.kind === 'review-verdict' ? ['meshEdits'] : []);
    const comments = schema === JOB_COMMENTS_ACT_SCHEMA ? parseComments(value.comments, source) : decodeComments(value.comments, source, true);
    if (comments.some(comment => comment.anchor && 'side' in comment.anchor)) throw new JobError('JOB_ACT_INVALID');
    if ((comments as readonly JobContextComment[]).some(comment => comment.context?.subject &&
        comment.context.subject.ask.kind !== item.kind)) throw new JobError('JOB_ACT_INVALID');
    if (item.kind === 'checkpoint') {
      const checkpointId = jobId(value.checkpointId), planStepId = jobId(value.planStepId);
      if (typeof value.outcome !== 'string' || !['pass', 'fail'].includes(value.outcome)) throw new JobError('JOB_ACT_INVALID');
      assertCommentsCheckpointBinding(source, checkpointId, planStepId);
    } else if (item.kind === 'parts-verdict') {
      if ('record' in source || source.selector?.kind !== 'draft' || !source.parts || !source.projectHash ||
          typeof value.verdict !== 'string' || !['approved', 'changes-requested'].includes(value.verdict)) throw new JobError('JOB_ACT_INVALID');
      const issues = comments.filter(comment => comment.anchor && 'schema' in comment.anchor).length;
      if ((value.verdict === 'approved') !== (issues === 0)) throw new JobError('JOB_ACT_INVALID');
    } else if (item.kind === 'review-verdict') {
      if ('record' in source || typeof value.verdict !== 'string' || !['pending', 'approved', 'changes-requested'].includes(value.verdict)) throw new JobError('JOB_ACT_INVALID');
      if (!source.model || (value.stage === 'rig-review' ? source.selector?.kind !== 'rig' && !isRigDraftVerdictSource(source) : value.stage !== 'direction-review' || source.selector?.kind !== 'post' || !source.direction)) throw new JobError('JOB_ACT_INVALID');
    } else {
      const stage = jobId(value.stage);
      if (item.kind === 'signoff' && value.decision !== 'approved') throw new JobError('JOB_ACT_INVALID');
      if (item.kind === 'reopen' && !('record' in source)) throw new JobError('JOB_ACT_INVALID');
      const planBoundStages = 'record' in source ? JOB_RECORD_SIGNOFF_STAGES : JOB_PLAN_BOUND_SIGNOFF_STAGES;
      if (item.kind === 'signoff' && (planBoundStages as readonly string[]).includes(stage) && !source.plan?.steps.length) throw new JobError('JOB_ACT_INVALID');
    }
    if ('record' in source) validateRecordAskSubject(item.kind === 'checkpoint' ? {kind: item.kind, checkpointId: value.checkpointId} :
      {kind: item.kind, stage: value.stage}, source);
    const rig = item.kind === 'review-verdict' && value.stage === 'rig-review';
    let chestLandmarks: readonly JobChestLandmarkEdit[] | undefined;
    if (at9) {
      if (!rig || value.verdict !== 'changes-requested') throw new JobError('JOB_ACT_INVALID');
      chestLandmarks = parseChestLandmarkEdits(value.chestLandmarks);
    }
    let meshEdits: readonly JobMeshEdit[] | undefined;
    if (supportsMesh && Object.hasOwn(value, 'meshEdits')) {
      if (!rig || value.verdict !== 'changes-requested') throw new JobError('JOB_ACT_INVALID');
      meshEdits = parseMeshEdits(value.meshEdits);
    }
    if (supportsMesh && item.kind === 'review-verdict' && value.verdict === 'changes-requested' && !comments.length && !meshEdits && !chestLandmarks) {
      throw new JobError('JOB_ACT_INVALID');
    }
    if (rig) {
      const still = commentsObject(item.still, ['path', 'sha256', 'camera', 'frame'], ['animation']);
      if (still.path !== jobSha(still.sha256) + '.png' || still.camera !== 'fixed' ||
          (still.frame === 'setup' ? 'animation' in still : typeof still.frame !== 'number' || !Number.isFinite(still.frame) ||
            still.frame < 0 || typeof still.animation !== 'string' || !still.animation)) throw new JobError('JOB_ACT_INVALID');
    } else if ('still' in item) throw new JobError('JOB_ACT_INVALID');
    return {...structuredClone(item), source, value: {...value, comments, ...(meshEdits ? {meshEdits} : {}),
      ...(chestLandmarks ? {chestLandmarks} : {})}} as unknown as CommentsWireAct;
  }, 'JOB_ACT_INVALID');
}
