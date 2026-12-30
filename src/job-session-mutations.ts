import {randomUUID} from 'node:crypto';
import {
  JOB_API_V3_SCHEMA, type CloseRequestV3, type JobCloseRequest, type JobPublication,
  type JobPublishRequest, type PublicationV3, type PublishRequestV3,
} from './job-contract.ts';
import {jobHash, requestDigest} from './job-api.ts';
import {
  assertJobSourceCurrent, assertRetainedSnapshotIntact, isRetainedRecordSource, jobSnapshotHash,
  prepareJobSource, removeOwnedJobSnapshot, type JobRetainedSourceV3,
} from './job-source.ts';
import {JobError, type JobSnapshotOwner} from './job-store.ts';
import {seededJobUuid} from './job-seeded.ts';
import {needsSnapshotRecheck, resolveAnsweredDirectionFeedback} from './job-session-evidence.ts';
import {active, replay, sameSemanticRevision} from './job-session-state.ts';
import {reclaimClosedSnapshots} from './job-session-snapshots.ts';
import type {JobData, SessionContext} from './job-session-types.ts';

/** A publish receipt is current while its publication is still the head (#1022). */
function assertReplayCurrent(data: JobData, value: unknown): void {
  const {publicationId} = value as {publicationId: string};
  if (data.head !== publicationId) {
    throw new JobError('JOB_ACT_SOURCE_STALE', `publication ${publicationId} is superseded; head ${data.head ?? 'none'}`);
  }
}

function publish(ctx: SessionContext, data: JobData, candidate: JobRetainedSourceV3) {
  const {seeded} = ctx;
  data.generation++;
  assertJobSourceCurrent(candidate, {publishing: true});
  if (needsSnapshotRecheck(candidate)) {
    assertRetainedSnapshotIntact(
      candidate.snapshotRoot,
      candidate.seals,
      candidate.snapshotIdentity,
      'JOB_SOURCE_UNRETAINABLE',
    );
  }
  // Routes use the public key. The retained key still verifies the snapshot reload.
  const binding = [ctx.jobId, data.generation, candidate.source.sourceHash] as const;
  const publication: JobPublication | PublicationV3 = {
    publicationId: seeded ? seededJobUuid('publication', seeded.seed, ...binding) : randomUUID(),
    instanceKey: seeded ? jobHash(JSON.stringify(['rig-review/seeded-instance@1', seeded.seed, ...binding])) : candidate.instanceKey,
    generation: data.generation,
    source: candidate.source, label: candidate.label, previousPublicationId: data.head, visual: candidate.visual,
    ...(!isRetainedRecordSource(candidate) && candidate.interview !== undefined ? { interview: candidate.interview } : {}),
    ...(!isRetainedRecordSource(candidate) && candidate.chestLandmarks ? {chestLandmarks: candidate.chestLandmarks} : {}),
    ...(!isRetainedRecordSource(candidate) && candidate.answeredDirectionFeedback ? {
      answeredDirectionFeedback: resolveAnsweredDirectionFeedback(candidate, {generation: data.generation}, data, ctx.jobId),
    } : {}),
    publishedAt: ctx.commitTime(),
    ...(seeded ? {seeded: true as const} : {}),
  };
  for (const ask of Object.values(data.asks)) {
    if (ask.status === 'pending') data.asks[ask.askId] = { ...ask, status: 'superseded' };
  }
  data.publications[publication.publicationId] = { publication, retained: candidate };
  const snapshot: JobSnapshotOwner = {publicationId: publication.publicationId, snapshotHash: jobSnapshotHash(candidate.seals),
    snapshotRoot: candidate.snapshotRoot, ...candidate.snapshotIdentity!};
  data.head = publication.publicationId;
  ctx.event(data, { type: 'published', publication });
  return {publication, snapshot};
}

export async function mutate(ctx: SessionContext,
  input: JobPublishRequest | PublishRequestV3 | JobCloseRequest | CloseRequestV3, signal: AbortSignal): Promise<unknown> {
  const { requestId: _requestId, ...semantic } = input;
  const digest = requestDigest(semantic), key = 'agent:' + input.idempotencyKey;
  let current = ctx.current();
  const previous = replay(current.data, key, digest);
  if (previous) {
    if (input.verb === 'publish') assertReplayCurrent(current.data, previous.value);
    if (input.verb === 'close') await reclaimClosedSnapshots(ctx);
    return previous.value;
  }
  active(current, input.expectedGeneration);
  if (signal.aborted) throw new JobError('JOB_REQUEST_INVALID', 'Request cancelled');
  if (input.verb === 'close') {
    const closure = ctx.store.sealClose(ctx.jobId, current.revision, fresh => {
      ctx.checkRow(fresh);
      if (fresh.closure?.replayKey === key) {
        if (fresh.closure.replay.digest !== digest) throw new JobError('JOB_IDEMPOTENCY_CONFLICT');
        return fresh.closure;
      }
      const previous = replay(fresh.data, key, digest);
      return previous ? {replay: previous} : null;
    }, fresh => {
      active(fresh, input.expectedGeneration);
      fresh.data.generation++;
      const event = ctx.event(fresh.data, {type: 'closed', reason: input.reason});
      if (event.type !== 'closed') throw new JobError('JOB_STORAGE_FAILED');
      const value = {status: 'closed', cursor: event.cursor};
      return {generation: fresh.data.generation, event, replayKey: key, replay: {digest, value}};
    }, sameSemanticRevision(current));
    ctx.notify();
    await reclaimClosedSnapshots(ctx);
    return closure.replay.value;
  }
  const common = {
    root: current.data.root, stateRoot: ctx.store.root, fingerprint: current.data.fingerprint,
    readPublished: ctx.options.readPublished, partsEnumerator: ctx.options.partsEnumerator,
    projectNow: ctx.seeded?.epoch, afterSnapshot: ctx.options.afterSnapshot,
    afterDirectorySync: ctx.options.afterDirectorySync,
  };
  const candidate = input.schema === JOB_API_V3_SCHEMA
    ? await prepareJobSource({...common, request: input, readRecordPublished: ctx.options.readRecordPublished})
    : await prepareJobSource({...common, request: input});
  try {
    if (signal.aborted) throw new JobError('JOB_REQUEST_INVALID', 'Request cancelled');
    current = ctx.current();
    let result: unknown;
    ctx.store.update(ctx.jobId, current.revision, fresh => {
      active(fresh, input.expectedGeneration);
      const data = fresh.data;
      const {publication, snapshot} = publish(ctx, data, candidate);
      result = publication;
      data.replays[key] = { digest, value: result };
      return { data, snapshot };
    }, fresh => {
      ctx.checkRow(fresh);
      const raced = replay(fresh.data, key, digest);
      if (!raced) return false;
      assertReplayCurrent(fresh.data, raced.value);
      result = raced.value;
      return true;
    }, sameSemanticRevision(current));
    ctx.notify();
    return result;
  } finally {
    if (candidate.snapshotIdentity && !ctx.store.snapshotReferenced(candidate.snapshotRoot)) {
      await removeOwnedJobSnapshot(ctx.store.root, {snapshotRoot: candidate.snapshotRoot, ...candidate.snapshotIdentity});
    }
  }
}
