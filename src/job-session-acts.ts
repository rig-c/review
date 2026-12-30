import {randomBytes} from 'node:crypto';
import { dirname, join, relative, sep } from 'node:path';
import {
  JOB_COMMENTS_ACT_SCHEMA, JOB_COMMENT_CONTEXT_ACT_SCHEMA, JOB_MESH_EDITS_ACT_SCHEMA, JOB_CHEST_LANDMARKS_ACT_SCHEMA,
  JOB_COMMENT_ONLY_ACT_SCHEMA, JOB_RIG_REVIEW_ACT_SCHEMA, jobStillByteLimit, jobActDeliveryLimit,
  type ActV3, type JobDisplayAcknowledgment, type JobDisplayReceipt, type JobPublicationMode,
} from './job-contract.ts';
import { finalizeCommentOnlyAct, isCommentUISubmission, parseCommentUISubmission, parseUISubmission, prepareJobRecordAct } from './job-act.ts';
import {
  exactObject, jobHash, jobId, jobSha, parseCommentsAct, parseContextCommentsAct, parseMeshEditsAct,
  parseChestLandmarksAct, parseCommentOnlyAct, requestDigest, sameCapability,
} from './job-api.ts';
import {asCode} from './job-api-common.ts';
import {isPlainObject, snapshotData} from './value-checks.ts';
import {
  assertJobSourceCurrent, assertRetainedSnapshotIntact, isRetainedRecordSource,
  loadRetainedJobReview, verifyJobRecordSourceFresh, type JobRetainedSourceV3,
} from './job-source.ts';
import {JobError, type StoredJob} from './job-store.ts';
import { loadPartsView } from './parts-view.ts';
import { validateStoredPartsComment } from './parts-comment-crops.ts';
import { commentPartsIssues, type PartsIssue } from './parts-comment.ts';
import {seededJobUuid} from './job-seeded.ts';
import {needsSnapshotRecheck} from './job-session-evidence.ts';
import {active, ownEntry, replay, sameSemanticRevision, sessionAct} from './job-session-state.ts';
import type {JobData, SessionContext} from './job-session-types.ts';

export function readActExport(ctx: SessionContext, actId: string, png: boolean): Buffer {
  const storedAct = sessionAct(ctx.current(), actId);
  // Validation must not replace the stored representation or reorder its keys.
  if (storedAct.schema === JOB_COMMENTS_ACT_SCHEMA) parseCommentsAct(storedAct);
  if (storedAct.schema === JOB_COMMENT_CONTEXT_ACT_SCHEMA) parseContextCommentsAct(storedAct);
  if (storedAct.schema === JOB_MESH_EDITS_ACT_SCHEMA) parseMeshEditsAct(storedAct);
  if (storedAct.schema === JOB_CHEST_LANDMARKS_ACT_SCHEMA) parseChestLandmarksAct(storedAct);
  if (storedAct.schema === JOB_COMMENT_ONLY_ACT_SCHEMA) parseCommentOnlyAct(storedAct);
  const still = 'still' in storedAct ? storedAct.still : undefined;
  const actBytes = Buffer.from(JSON.stringify(storedAct));
  if (storedAct.schema !== JOB_RIG_REVIEW_ACT_SCHEMA && !still) {
    if (png) throw new JobError('JOB_STILL_UNAVAILABLE');
    return actBytes;
  }
  if (!still) throw new JobError('JOB_STILL_CAPTURE_FAILED');
  const stored = ctx.store.readStill(ctx.jobId, actId);
  if (!stored || stored.png.byteLength > jobStillByteLimit || stored.actBytes.byteLength > jobActDeliveryLimit ||
      stored.sha256 !== still.sha256 || jobHash(stored.png) !== still.sha256 ||
      still.path !== still.sha256 + '.png' ||
      !Buffer.from(stored.actBytes).equals(actBytes)) {
    throw new JobError('JOB_STILL_CAPTURE_FAILED');
  }
  return Buffer.from(png ? stored.png : stored.actBytes);
}

// Public event and act reads are independent of the private display receipt store.
function displayPages(data: JobData) {
  if (!isPlainObject(data.pages)) throw new JobError('JOB_STORAGE_FAILED');
  return data.pages;
}

export function ackDisplayed(ctx: SessionContext, raw: JobDisplayAcknowledgment): JobDisplayReceipt {
  const current = ctx.current();
  if (!current.active) throw new JobError('JOB_CLOSED');
  const item = exactObject(raw, ['publicationId', 'pageId', 'sourceHash'], 'JOB_REQUEST_INVALID');
  const publicationId = jobId(item.publicationId), pageId = jobId(item.pageId), sourceHash = jobSha(item.sourceHash);
  let receipt: JobDisplayReceipt;
  ctx.store.update(ctx.jobId, current.revision, fresh => {
    ctx.checkRow(fresh);
    active(fresh, fresh.data.generation);
    const stored = ownEntry(fresh.data.publications, publicationId);
    if (fresh.data.head !== publicationId || stored?.publication.source.sourceHash !== sourceHash) {
      throw new JobError('JOB_DISPLAY_MISMATCH');
    }
    receipt = {publicationId, pageId, displayedNonce: randomBytes(32).toString('hex')};
    displayPages(fresh.data)[pageId] = receipt;
    return {data: fresh.data};
  }, undefined, sameSemanticRevision(current));
  return receipt!;
}

type ReadPublication = (publicationId: string, read: (retained: JobRetainedSourceV3) => Promise<Response>) => Promise<Response>;

/** Pointed Parts comments are re-read against the sealed parts package before the act is stored. */
async function validatePartsPins(read: ReadPublication, fingerprint: string,
  publicationId: string, issues: readonly PartsIssue[]): Promise<void> {
  if (!issues.length) return;
  await read(publicationId, async retained => {
    if (isRetainedRecordSource(retained) || !retained.source.parts) throw new JobError('JOB_ACT_SOURCE_STALE');
    assertRetainedSnapshotIntact(retained.snapshotRoot, retained.seals,
      retained.snapshotIdentity, 'JOB_ACT_SOURCE_STALE');
    try {
      const review = await loadRetainedJobReview(retained, fingerprint);
      const painting = review.handoff?.source;
      const sealedPainting = painting && retained.seals.some(file =>
        file.path === relative(retained.snapshotRoot, painting).split(sep).join('/')) ? painting : undefined;
      const pkg = await loadPartsView(dirname(join(retained.snapshotRoot, retained.source.parts.manifest.path)),
        {painting: sealedPainting, paintingRoot: retained.snapshotRoot});
      for (const issue of issues) {
        await validateStoredPartsComment(pkg, issue, false, {
          sourceHash: retained.source.sourceHash, previousDraft: retained.source.previousDraft,
        });
      }
    } catch (error) {
      if (error instanceof JobError) throw error;
      throw new JobError('JOB_ACT_INVALID');
    }
    assertRetainedSnapshotIntact(retained.snapshotRoot, retained.seals,
      retained.snapshotIdentity, 'JOB_ACT_SOURCE_STALE');
    return new Response(null, {status: 204});
  });
}

function displayed(current: StoredJob<JobData>, input: JobDisplayReceipt): void {
  active(current, current.data.generation);
  const page = ownEntry(displayPages(current.data), input.pageId);
  if (!page || page.pageId !== input.pageId || page.publicationId !== input.publicationId ||
      typeof page.displayedNonce !== 'string' || !sameCapability(input.displayedNonce, page.displayedNonce)) {
    throw new JobError('JOB_DISPLAY_MISMATCH');
  }
  if (current.data.head !== input.publicationId) throw new JobError('JOB_ACT_SOURCE_STALE');
}

export async function commitUIAct(ctx: SessionContext, mode: JobPublicationMode, read: ReadPublication, raw: unknown): Promise<ActV3> {
  // Bind the digest, asynchronous validation and final write to one detached submission.
  const snapshot = asCode(() => snapshotData(raw), 'JOB_REQUEST_INVALID');
  const input = isCommentUISubmission(snapshot) ? parseCommentUISubmission(snapshot) : parseUISubmission(snapshot, mode);
  const {seeded} = ctx;
  // In seeded jobs the act ID spans pages. The replay digest still includes the page receipt.
  const key = seeded ? `ui-seeded:${input.publicationId}:${input.submissionId}` : `ui:${input.pageId}:${input.submissionId}`;
  const digest = requestDigest(input);
  const actId = seeded && seededJobUuid('act', seeded.seed, ctx.jobId, input.publicationId, input.submissionId);
  const now = seeded && (() => ctx.commitTime());
  const current = ctx.current();
  const previous = replay(current.data, key, digest);
  if (previous) return previous.value as ActV3;
  // Retired submissions still parse and replay their original receipt before a new write is refused.
  if (input.kind === 'parts-verdict' || input.kind === 'review-verdict' ||
      input.kind === 'signoff' || input.kind === 'checkpoint' || input.kind === 'interview-picks') {
    throw new JobError('JOB_ACT_KIND_DISABLED');
  }
  displayed(current, input);
  const stored = ownEntry(current.data.publications, input.publicationId);
  if (!stored) throw new JobError('JOB_ACT_SOURCE_STALE');
  if (input.kind === 'comments') {
    // #1226: the same writer runs again inside the store update; this pass reads what that update cannot.
    const candidate = finalizeCommentOnlyAct({jobId: ctx.jobId, submission: input, retained: stored.retained,
      reviewer: current.data.reviewer, actId, now});
    if (isRetainedRecordSource(stored.retained)) {
      if (!ctx.options.readRecordPublished) {
        throw new JobError('JOB_ACT_SOURCE_STALE', 'Record publication requires a trusted record reader');
      }
      await verifyJobRecordSourceFresh({retained: stored.retained, readRecordPublished: ctx.options.readRecordPublished,
        phase: 'finalize'});
    } else {
      await validatePartsPins(read, current.data.fingerprint, input.publicationId, commentPartsIssues(candidate.value.comments));
    }
  } else {
    const ask = ownEntry(current.data.asks, input.askId);
    if (ask && isRetainedRecordSource(stored.retained)) {
      // Preserve the legacy reopen refusal on a retained record.
      prepareJobRecordAct({
        jobId: ctx.jobId,
        submission: input,
        ask,
        retained: stored.retained,
        reviewer: current.data.reviewer,
      });
    }
  }
  let act: ActV3;
  ctx.store.update(ctx.jobId, null, fresh => {
    // UI captures an observed generation. Unrelated asks may advance it while
    // this same ask/source/publication/nonce stays valid. Agent mutation CAS
    // remains global. Future UI generations cannot describe a displayed state.
    if (fresh.active && input.expectedGeneration > fresh.data.generation) throw new JobError('JOB_GENERATION_STALE');
    displayed(fresh, input);
    if (input.kind === 'comments') {
      // #1226: answers no ask and supersedes none; the receipt above is the binding.
      const retained = fresh.data.publications[input.publicationId].retained;
      const currentOutput = !isRetainedRecordSource(retained) && retained.source.selector?.kind === 'current';
      assertJobSourceCurrent(retained, currentOutput ? {skipRecord: true, staleCode: 'JOB_ACT_SOURCE_STALE'} : undefined);
      assertRetainedSnapshotIntact(retained.snapshotRoot, retained.seals, retained.snapshotIdentity, 'JOB_ACT_SOURCE_STALE');
      act = finalizeCommentOnlyAct({jobId: ctx.jobId, submission: input, retained, reviewer: fresh.data.reviewer,
        actId, now});
      fresh.data.generation++;
      fresh.data.acts[act.actId] = act;
      fresh.data.replays[key] = {digest, value: act};
      ctx.event(fresh.data, {type: 'act', act});
      return {data: fresh.data};
    }
    const ask = ownEntry(fresh.data.asks, input.askId);
    if (!ask) throw new JobError('JOB_ASK_INVALID');
    const retained = fresh.data.publications[input.publicationId].retained;
    assertJobSourceCurrent(retained);
    if (needsSnapshotRecheck(retained)) {
      assertRetainedSnapshotIntact(
        retained.snapshotRoot,
        retained.seals,
        retained.snapshotIdentity,
        'JOB_ACT_SOURCE_STALE',
      );
    }
    const {value} = input;
    if (value && typeof value === 'object' && (Object.hasOwn(value, 'meshEdits') || Object.hasOwn(value, 'chestLandmarks'))) {
      throw new JobError('JOB_ACT_INVALID');
    }
    if (isRetainedRecordSource(retained)) {
      prepareJobRecordAct({jobId: ctx.jobId, submission: input, ask, retained, reviewer: fresh.data.reviewer});
      throw new JobError('JOB_ACT_INVALID');
    }
    if (ask.subject.kind === 'interview-picks' || ask.subject.kind === 'signoff' || ask.subject.kind === 'checkpoint') {
      throw new JobError('JOB_ACT_KIND_DISABLED');
    }
    if (ask.status !== 'pending') throw new JobError('JOB_ASK_SUPERSEDED');
    if (input.kind !== ask.subject.kind || input.publicationId !== ask.publicationId) throw new JobError('JOB_ACT_SOURCE_STALE');
    throw new JobError('JOB_ASK_INVALID');
  }, fresh => {
    ctx.checkRow(fresh);
    const raced = replay(fresh.data, key, digest);
    if (!raced) return false;
    act = raced.value as ActV3;
    return true;
  });
  ctx.notify();
  return act!;
}
