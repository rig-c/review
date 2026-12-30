import {randomBytes} from 'node:crypto';
import {JOB_ACT_SCHEMA, JOB_API_SCHEMA} from './job-contract.ts';
import {exactObject, jobHash, jobId, jobPartsEnumeratorVersion, requestDigest} from './job-api.ts';
import {snapshotHostOptions} from './job-front-input.ts';
import {assertJobRoot, captureJobRoot} from './job-source.ts';
import {JobError, JobStore, type StoredJob} from './job-store.ts';
import { canonicalStatePath, within } from './state-dir.ts';
import { seededIdentity, seededJobUuid, type ValidatedJobSeed } from './job-seeded.ts';
import {assertStoredSchemas} from './job-session-evidence.ts';
import type {JobData, JobSessionOptions} from './job-session-types.ts';

export function sessionOptions(raw: JobSessionOptions): JobSessionOptions {
  const options = snapshotHostOptions(raw);
  if (typeof options.root !== 'string' || !options.root || typeof options.stateDir !== 'string' || !options.stateDir ||
      typeof options.fingerprint !== 'string' ||
      (options.readPublished !== undefined && typeof options.readPublished !== 'function')) {
    throw new JobError('JOB_REQUEST_INVALID');
  }
  if (options.publicationMode !== undefined &&
      options.publicationMode !== 'package-only' &&
      options.publicationMode !== 'record-and-package') {
    throw new JobError('JOB_REQUEST_INVALID');
  }
  if (options.readRecordPublished !== undefined && typeof options.readRecordPublished !== 'function') {
    throw new JobError('JOB_REQUEST_INVALID');
  }
  exactObject(options.reviewer, ['id', 'role'], 'JOB_AUTHORITY_REFUSED');
  if (typeof options.reviewer.id !== 'string' || !options.reviewer.id ||
      !['owner', 'delegate'].includes(options.reviewer.role)) throw new JobError('JOB_AUTHORITY_REFUSED');
  if (options.partsEnumerator) {
    jobPartsEnumeratorVersion(options.partsEnumerator.version);
    if (typeof options.partsEnumerator.enumerate !== 'function') throw new JobError('JOB_REQUEST_INVALID');
  }
  return options;
}

// A session follows revisions of the same binding, never a replacement row or another grant.
function rowIdentity({jobId, rootKey, data}: StoredJob<JobData>): string {
  return JSON.stringify([jobId, rootKey, data.root, data.fingerprint, data.reviewer, data.seededIdentity,
    data.apiSchema, data.actSchema, data.agentCapability, data.uiCapability]);
}

export function openSession(options: JobSessionOptions, readonlyTarget?: {readonly jobId: string}, seeded?: ValidatedJobSeed) {
  if (readonlyTarget !== undefined) {
    exactObject(readonlyTarget, ['jobId'], 'JOB_REQUEST_INVALID');
    jobId(readonlyTarget.jobId);
  }
  const root = captureJobRoot(options.root), state = canonicalStatePath(options.stateDir);
  if (within(root.path, state)) {
    throw new JobError('JOB_SOURCE_UNRETAINABLE', 'Job state must be outside the designated work root');
  }
  if (within(state, root.path)) {
    throw new JobError('JOB_SOURCE_UNRETAINABLE', 'The designated work root must be outside job state');
  }
  const rootKey = jobHash(JSON.stringify([root.path, options.fingerprint]));
  const seededBinding = seededIdentity(seeded);
  const derivedId = seeded && seededJobUuid('job', seeded.seed);
  const store = new JobStore<JobData>(state, readonlyTarget ? { readonly: true } : {});
  try {
    const row = readonlyTarget
      ? store.get(readonlyTarget.jobId)
      : store.open(rootKey, () => ({
        apiSchema: JOB_API_SCHEMA, actSchema: JOB_ACT_SCHEMA,
        root, fingerprint: options.fingerprint, reviewer: structuredClone(options.reviewer),
        ...(seededBinding !== null ? {seededIdentity: seededBinding} : {}),
        agentCapability: randomBytes(32).toString('hex'), uiCapability: randomBytes(32).toString('hex'),
        fetchCapability: randomBytes(32).toString('hex'), generation: 0, head: null,
        publications: {}, asks: {}, acts: {}, events: [], replays: {}, pages: {},
      }), root.path, derivedId);
    if ((row.data.seededIdentity ?? null) !== seededBinding) {
      throw Object.assign(new Error('JOB_HOST_REUSE_MISMATCH: seeded'),
        {code: 'JOB_HOST_REUSE_MISMATCH', option: 'seeded', listenerId: row.data.seededIdentity ?? null, requestedId: seededBinding});
    }
    assertStoredSchemas(row.data, row.jobId);
    assertJobRoot(row.data.root);
    if (row.rootKey !== rootKey || row.data.root.path !== root.path || row.data.fingerprint !== options.fingerprint) {
      throw new JobError('JOB_SOURCE_MISMATCH');
    }
    if (requestDigest(row.data.reviewer) !== requestDigest(options.reviewer)) {
      throw new JobError('JOB_AUTHORITY_REFUSED', 'Active window reviewer binding differs');
    }
    if (readonlyTarget && !row.active) throw new JobError('JOB_CLOSED');
    const {agentCapability, uiCapability, fetchCapability} = row.data;
    const secrets = [agentCapability, uiCapability, fetchCapability];
    if (secrets.some(value => typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) ||
        new Set(secrets).size !== secrets.length) throw new JobError('JOB_STORAGE_FAILED');
    const captured = rowIdentity(row), boundId = row.jobId;
    const checkRow = (current: StoredJob<JobData>) => {
      assertStoredSchemas(current.data, boundId);
      // Legacy close cleared the writer grant in the historical document itself.
      if (rowIdentity(current) !== captured || (current.data.fetchCapability !== fetchCapability &&
          (current.active || current.data.fetchCapability !== null))) throw new JobError('JOB_STORAGE_FAILED');
    };
    if (readonlyTarget) {
      store.allowExistingWrites(() => {
        const current = store.get(boundId);
        checkRow(current);
        assertJobRoot(current.data.root);
      });
    }
    return {store, jobId: row.jobId, generation: row.closure?.generation ?? row.data.generation, checkRow};
  } catch (error) {
    store.close();
    throw error;
  }
}

export function projectClosure(row: StoredJob<JobData>): void {
  if (!row.active) {
    row.data.fetchCapability = null;
    row.data.pages = {};
    // The durable closure clears the slot without rewriting the historical row.
    delete row.data.progress;
    for (const ask of Object.values(row.data.asks)) {
      if (ask.status === 'pending') row.data.asks[ask.askId] = {...ask, status: 'superseded'};
    }
  }
  if (row.closure) {
    row.data.generation = row.closure.generation;
    row.data.events.push(row.closure.event);
    row.data.replays[row.closure.replayKey] = row.closure.replay;
  }
}

export function ownEntry<T>(entries: Record<string, T>, key: string): T | undefined {
  return typeof key === 'string' && Object.hasOwn(entries, key) ? entries[key] : undefined;
}

export function sessionAct(current: StoredJob<JobData>, actId: string) {
  if (!current.active) throw new JobError('JOB_CLOSED');
  const act = ownEntry(current.data.acts, actId);
  if (!act || act.actId !== actId) throw new JobError('JOB_ACT_UNKNOWN');
  return act;
}

export function replay(data: JobData, key: string, digest: string) {
  const previous = ownEntry(data.replays, key);
  if (previous && previous.digest !== digest) throw new JobError('JOB_IDEMPOTENCY_CONFLICT');
  return previous ?? null;
}

export function active(current: StoredJob<JobData>, generation: number): void {
  if (!current.active) throw new JobError('JOB_CLOSED');
  if (current.data.generation !== generation) throw new JobError('JOB_GENERATION_STALE');
  assertJobRoot(current.data.root);
}

export function sameSemanticRevision(observed: StoredJob<JobData>) {
  // Progress writes wake cross-connection observers without invalidating semantic CAS.
  const revision = observed.revision - (observed.data.progressReceipt?.writes ?? 0);
  return (fresh: StoredJob<JobData>) => fresh.revision - (fresh.data.progressReceipt?.writes ?? 0) === revision;
}
