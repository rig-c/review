import {
  JOB_API_SCHEMA, JOB_ACT_SCHEMA, JOB_COMMENT_ONLY_ACT_SCHEMA, JOB_COMMENTS_ACT_SCHEMA, JOB_COMMENT_CONTEXT_ACT_SCHEMA,
  type PublicationV3, type JobAnsweredDirectionFeedback, type JobErrorCode,
} from './job-contract.ts';
import {isRecordSource, parseRecordSource, requestDigest} from './job-api.ts';
import {
  assertStoredCheckpointEvidence, isRetainedRecordSource, parseAnsweredDirectionFeedbackReferences,
  type JobRetainedSource, type JobRetainedSourceV3,
} from './job-source.ts';
import { noteComments } from './feedback-export.ts';
import {JobError} from './job-store.ts';
import {isPlainObject} from './value-checks.ts';
import type {JobData} from './job-session-types.ts';

export function assertStoredSchemas(data: JobData, jobId: string): void {
  if (data?.apiSchema !== JOB_API_SCHEMA || data.actSchema !== JOB_ACT_SCHEMA) {
    throw new JobError('JOB_SOURCE_UNRETAINABLE', 'JOB_STORED_SCHEMA_MISMATCH');
  }
  if (![data.publications, data.asks, data.acts, data.replays, data.pages].every(isPlainObject) ||
      !Array.isArray(data.events) || (data.head !== null && (typeof data.head !== 'string' ||
        !Object.hasOwn(data.publications, data.head)))) throw new JobError('JOB_STORAGE_FAILED');
  assertStoredEvidence(data, jobId);
}

/** Check optional evidence declarations and their durable copies, including committed replay values. */
function assertStoredEvidence(data: JobData, jobId: string): void {
  for (const [id, stored] of Object.entries(data.publications)) {
    if (stored?.publication?.publicationId !== id) throw new JobError('JOB_SOURCE_MISMATCH');
    assertStoredCheckpointEvidence(stored.retained);
    if (Object.hasOwn(stored.retained, 'answeredDirectionFeedback')) {
      const code = 'JOB_SOURCE_MISMATCH';
      if (isRetainedRecordSource(stored.retained) ||
          !Object.hasOwn(stored.publication, 'answeredDirectionFeedback') ||
          requestDigest(stored.publication.answeredDirectionFeedback) !== requestDigest(
            resolveAnsweredDirectionFeedback(stored.retained, stored.publication, data, jobId, code),
          )) throw new JobError(code);
    }
    assertStoredEvidenceCopy(stored.publication, data, true);
  }
  for (const ask of Object.values(data.asks)) assertStoredEvidenceCopy(ask, data);
  for (const act of Object.values(data.acts)) assertStoredEvidenceCopy(act, data);
  for (const event of data.events) {
    if (event.type === 'published') assertStoredEvidenceCopy(event.publication, data, true);
    if (event.type === 'pending') assertStoredEvidenceCopy(event.ask, data);
    if (event.type === 'act') assertStoredEvidenceCopy(event.act, data);
  }
  for (const replay of Object.values(data.replays)) {
    // An ask-batch receipt wraps its asks; each one is a durable copy like a single ask's receipt.
    const asks = (replay.value as {asks?: unknown} | null)?.asks;
    if (Array.isArray(asks)) for (const ask of asks) assertStoredEvidenceCopy(ask, data);
    else assertStoredEvidenceCopy(replay.value, data, !!replay.value && typeof replay.value === 'object' && 'instanceKey' in replay.value);
  }
}

export function resolveAnsweredDirectionFeedback(
  retained: JobRetainedSource, publication: Pick<PublicationV3, 'generation'>, data: JobData,
  jobId: string, code: JobErrorCode = 'JOB_ANSWERED_DIRECTION_FEEDBACK_INVALID',
): readonly JobAnsweredDirectionFeedback[] {
  const selector = retained.source.selector;
  if (selector?.kind !== 'post' || !retained.source.direction) throw new JobError(code);
  const references = parseAnsweredDirectionFeedbackReferences(retained.answeredDirectionFeedback, code);
  return references.map(reference => {
    if (reference.jobId !== jobId || !Object.hasOwn(data.acts, reference.actId)) throw new JobError(code);
    const act = data.acts[reference.actId];
    // #1231: direction feedback is a finished direction verdict or a comment-only act@10 on a post (checked below).
    const commentOnly = act?.schema === JOB_COMMENT_ONLY_ACT_SCHEMA && act.kind === 'comments';
    if (act?.actId !== reference.actId || act.jobId !== jobId ||
        !(commentOnly || (act.kind === 'review-verdict' && act.value.stage === 'direction-review')) ||
        !Object.hasOwn(data.publications, act.publicationId)) {
      throw new JobError(code);
    }
    const earlier = data.publications[act.publicationId];
    const post = 'record' in act.source ? null : act.source.selector;
    if (post?.kind !== 'post' || !('direction' in act.source) || !act.source.direction || post.version >= selector.version ||
        earlier.publication.generation >= publication.generation ||
        earlier.retained.source.sourceHash !== act.source.sourceHash ||
        requestDigest(earlier.retained.source.selector) !== requestDigest(post) ||
        requestDigest(earlier.retained.source.direction) !== requestDigest(act.source.direction)) throw new JobError(code);
    const comments = act.schema === JOB_ACT_SCHEMA ? noteComments(act.value.words) :
      act.schema === JOB_COMMENTS_ACT_SCHEMA || act.schema === JOB_COMMENT_CONTEXT_ACT_SCHEMA || commentOnly ? act.value.comments : undefined;
    if (!Array.isArray(comments)) throw new JobError(code);
    return {...reference, postVersion: post.version, answeredByPostVersion: selector.version,
      comments: comments.map(({text, anchor}) => ({text, kind: anchor === undefined ? 'general' : 'pinned'})),
    };
  });
}

function hasStoredEvidence(source: object | undefined): boolean {
  return !!source && ('checkpointEvidence' in source || 'previousDraft' in source);
}

export function needsSnapshotRecheck(retained: JobRetainedSourceV3): boolean {
  return isRetainedRecordSource(retained) || hasStoredEvidence(retained.source) || retained.chestLandmarks !== undefined ||
    Object.hasOwn(retained, 'previousBuild') || retained.source.selector?.kind === 'candidate';
}

function assertStoredEvidenceCopy(value: unknown, data: JobData, publication = false): void {
  if (!value || typeof value !== 'object') return;
  const copy = value as Pick<PublicationV3, 'publicationId' | 'source' | 'answeredDirectionFeedback'>;
  const stored = Object.hasOwn(data.publications, copy.publicationId) ? data.publications[copy.publicationId] : undefined;
  const bound = stored?.retained.source;
  const seeds = stored && !isRetainedRecordSource(stored.retained) ? stored.retained.chestLandmarks : undefined;
  if (publication || 'chestLandmarks' in copy) {
    if (('chestLandmarks' in copy) !== (seeds !== undefined) ||
        ('chestLandmarks' in copy && (!publication || requestDigest(copy.chestLandmarks ?? null) !== requestDigest(seeds)))) {
      throw new JobError('JOB_SOURCE_MISMATCH');
    }
  }
  if (stored && seeds) {
    const source = copy.source ?? null;
    if (!publication && 'actId' in copy && 'schema' in copy && copy.schema === JOB_COMMENT_ONLY_ACT_SCHEMA &&
        'kind' in copy && copy.kind === 'comments' && source && typeof source === 'object' &&
        !Array.isArray(source) && !('record' in source) && 'files' in source) {
      const {files, ...packageSource} = source;
      if (requestDigest(packageSource) !== requestDigest(bound) ||
          requestDigest(files) !== requestDigest(stored.retained.seals)) throw new JobError('JOB_SOURCE_MISMATCH');
    } else if (requestDigest(source) !== requestDigest(bound)) throw new JobError('JOB_SOURCE_MISMATCH');
  }
  if (stored && Object.hasOwn(stored.retained, 'previousBuild') &&
      copy.source?.sourceHash !== bound?.sourceHash) throw new JobError('JOB_SOURCE_MISMATCH');
  const carriesAnswered = Object.hasOwn(copy, 'answeredDirectionFeedback');
  const boundAnswered = !!stored && Object.hasOwn(stored.retained, 'answeredDirectionFeedback');
  if ((carriesAnswered || (publication && boundAnswered)) &&
      (!publication || !carriesAnswered || !boundAnswered ||
        requestDigest(copy.source ?? null) !== requestDigest(bound) ||
        requestDigest(copy.answeredDirectionFeedback) !== requestDigest(stored.publication.answeredDirectionFeedback))) {
    throw new JobError('JOB_SOURCE_MISMATCH');
  }
  const carriesDirection = copy.source && Object.hasOwn(copy.source, 'directionReview');
  const boundDirection = bound && isRecordSource(bound) ? bound.directionReview : undefined;
  if (carriesDirection || (boundDirection && (publication || ('askId' in copy && !('actId' in copy))))) {
    if (!isRecordSource(copy.source) || !boundDirection || 'actId' in copy ||
        copy.source.sourceHash !== bound?.sourceHash ||
        requestDigest(copy.source.directionReview ?? null) !== requestDigest(boundDirection)) {
      throw new JobError('JOB_SOURCE_MISMATCH');
    }
  }
  if (!('source' in value) && !hasStoredEvidence(bound)) return;
  if (!copy.source || typeof copy.source !== 'object' || Array.isArray(copy.source)) throw new JobError('JOB_SOURCE_MISMATCH');
  if (!hasStoredEvidence(copy.source) && !hasStoredEvidence(bound)) return;
  const copyDraft = 'previousDraft' in copy.source ? copy.source.previousDraft : undefined;
  const boundDraft = bound && 'previousDraft' in bound ? bound.previousDraft : undefined;
  if (!bound || copy.source.sourceHash !== bound.sourceHash ||
      ('previousDraft' in copy.source) !== ('previousDraft' in bound) ||
      requestDigest(copyDraft ?? null) !== requestDigest(boundDraft ?? null) ||
      requestDigest(copy.source.checkpointEvidence ?? null) !== requestDigest(bound.checkpointEvidence ?? null) ||
      !('plan' in copy.source) || requestDigest(copy.source.plan) !== requestDigest(bound.plan)) throw new JobError('JOB_SOURCE_MISMATCH');
  if (isRecordSource(copy.source)) parseRecordSource(copy.source);
}
