import {jobSnapshotHash, removeOwnedJobSnapshot, type JobRetainedSourceV3} from './job-source.ts';
import {JobError} from './job-store.ts';
import type {SessionContext} from './job-session-types.ts';

export async function streamPublication(ctx: SessionContext, publicationId: string, retained: JobRetainedSourceV3,
  read: (retained: JobRetainedSourceV3) => Promise<Response>, finishOperation: () => void): Promise<Response> {
  let readId: string;
  try {
    readId = ctx.store.beginSnapshotRead(ctx.jobId, publicationId, jobSnapshotHash(retained.seals), retained.snapshotRoot);
  } catch (error) {
    finishOperation();
    throw error;
  }
  let operationEnded = false;
  const endOperation = () => {
    if (operationEnded) return;
    operationEnded = true;
    finishOperation();
  };
  let finishing: Promise<void> | undefined;
  const finish = () => finishing ??= (async () => {
    try {
      ctx.store.endSnapshotRead(readId);
      await reclaimClosedSnapshots(ctx, publicationId);
    } finally { endOperation(); }
  })();
  try {
    const response = await read(retained);
    if (!response.body) { await finish(); return response; }
    const reader = response.body.getReader();
    let cancellation: Promise<void> | undefined;
    const cancel = (reason?: unknown) => cancellation ??= Promise.resolve()
      .then(() => reader.cancel(reason))
      .catch(error => {endOperation(); throw error;});
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const next = await reader.read();
          if (next.done) { await cancellation; await finish(); controller.close(); }
          else controller.enqueue(next.value);
        } catch (error) {
          try { await cancel(error); await finish(); }
          catch (cleanupError) {controller.error(cleanupError); return;}
          controller.error(error);
        }
      },
      async cancel(reason) {
        await cancel(reason);
        await finish();
      },
    }, {highWaterMark: 0});
    return new Response(body, {status: response.status, statusText: response.statusText, headers: response.headers});
  } catch (error) {
    // Failed preparation or rejected cancellation cannot prove file closure.
    endOperation();
    throw error;
  }
}

export async function reclaimSnapshot(ctx: SessionContext, publicationId: string, snapshotHash: string): Promise<void> {
  const owner = ctx.store.markSnapshotReclaimed(ctx.jobId, publicationId, snapshotHash,
    data => Object.values(data.acts).some(act => act.publicationId === publicationId));
  if (!owner) throw new JobError('JOB_SOURCE_UNRETAINABLE', 'JOB_SNAPSHOT_PINNED');
  await removeOwnedJobSnapshot(ctx.store.root, owner);
}

export async function reclaimClosedSnapshots(ctx: SessionContext, onlyPublicationId?: string): Promise<void> {
  const current = ctx.current();
  if (current.active) return;
  const publications = onlyPublicationId === undefined ? Object.keys(current.data.publications) : [onlyPublicationId];
  for (const publicationId of publications) {
    // Legacy snapshots without an explicit creation identity stay preserved.
    const owner = ctx.store.snapshotOwner(ctx.jobId, publicationId);
    if (!owner) continue;
    const reclaimed = ctx.store.markSnapshotReclaimed(ctx.jobId, publicationId, owner.snapshotHash,
      data => Object.values(data.acts).some(act => act.publicationId === publicationId));
    if (reclaimed) await removeOwnedJobSnapshot(ctx.store.root, reclaimed);
  }
}
