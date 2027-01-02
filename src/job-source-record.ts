import { randomUUID } from 'node:crypto';
import { lstatSync, realpathSync } from 'node:fs';
import { mkdir, open } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { requestDigest } from './job-api-common.ts';
import { assertEqualRecordContexts } from './job-api-record-context.ts';
import { recordInstanceKey, validateRecordAskSubject } from './job-api-record.ts';
import { parseRecordFreeze, parseRecordResult } from './job-api-requests.ts';
import { checkpointEvidenceMetadata } from './job-checkpoint-evidence.ts';
import {
  maxSourceFiles, type JobFileIdentity,
  type RecordFreeze, type RecordPublicationReader, type RecordResult,
  type RecordSource, type RecordSubject,
} from './job-contract.ts';
import { JobError } from './job-validation.ts';
import { assertJobRoot, assertJobSourceCurrent, assertRecord, maxSourceBytes } from './job-source-files.ts';
import { readClosureFileBytes, readProjectRecordBytes } from './job-source-project.ts';
import { decodeRetainedRecordProject } from './job-source-questions.ts';
import { buildValidatedRecordSource, readRecordPublishedPhase } from './job-source-record-reader.ts';
import {
  assertRetainedSnapshotIntact, assertRetainedSnapshotRoot, removeOwnedJobSnapshot,
} from './job-source-snapshot.ts';
import type { JobRetainedRecordSource, JobRootIdentity } from './job-source-types.ts';

function assertRecordAndSnapshotIntact(
  source: Pick<JobRetainedRecordSource, 'root' | 'record' | 'seals' | 'snapshotRoot' | 'snapshotIdentity'>,
): void {
  assertJobSourceCurrent(source);
  assertRetainedSnapshotIntact(source.snapshotRoot, source.seals, source.snapshotIdentity, 'JOB_SOURCE_UNRETAINABLE');
}

export async function prepareJobRecordSource(options: {
  readonly root: JobRootIdentity;
  readonly stateRoot: string;
  readonly fingerprint: string;
  readonly request: {
    readonly freeze: RecordFreeze;
    readonly result: RecordResult;
  };
  readonly readRecordPublished?: RecordPublicationReader;
  readonly afterSnapshot?: () => void | Promise<void>;
  readonly afterDirectorySync?: (path: string) => void;
}): Promise<JobRetainedRecordSource> {
  const { root } = options;
  assertJobRoot(root);
  const freeze = parseRecordFreeze(options.request.freeze);
  const result = parseRecordResult(options.request.result);
  const record = freeze.record;
  readProjectRecordBytes(root.path, record);
  if (!options.readRecordPublished) {
    throw new JobError('JOB_SOURCE_UNRETAINABLE', 'CREATE_PUBLICATION_CONTRACT_UNAVAILABLE');
  }
  if (typeof options.fingerprint !== 'string') {
    throw new JobError('JOB_REQUEST_INVALID');
  }
  const inventory = await readRecordPublishedPhase(
    options.readRecordPublished,
    { root: root.path, record, result, phase: 'inventory' },
    'publish',
    () => assertRecord(root, record),
  );
  assertRecord(root, record);
  if (inventory.files.length > maxSourceFiles) {
    throw new JobError('JOB_SOURCE_UNRETAINABLE', `retained source files ${inventory.files.length} exceed the ${maxSourceFiles}-file limit`);
  }
  checkpointEvidenceMetadata(root.path, inventory.checkpointEvidence);
  const snapshotRoot = join(options.stateRoot, 'snapshots', randomUUID());
  const seals: JobFileIdentity[] = [];
  let snapshotIdentity: { dev: number; ino: number } | null = null;
  try {
    let canonicalState: string | null = null;
    try {
      canonicalState = realpathSync(options.stateRoot);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    if (canonicalState !== null && canonicalState !== options.stateRoot) {
      throw new JobError('JOB_SOURCE_UNRETAINABLE', 'Snapshot state root must be canonical');
    }
    await mkdir(dirname(snapshotRoot), { recursive: true, mode: 0o700 });
    await mkdir(snapshotRoot, { mode: 0o700 });
    const info = lstatSync(snapshotRoot);
    if (!info.isDirectory()) {
      throw new JobError('JOB_SOURCE_UNRETAINABLE', 'Snapshot root is not a directory');
    }
    snapshotIdentity = { dev: info.dev, ino: info.ino };
    assertRetainedSnapshotRoot(snapshotRoot, snapshotIdentity, 'JOB_SOURCE_UNRETAINABLE');
    let retainedBytes = 0;
    const directories = new Set([snapshotRoot, dirname(snapshotRoot), options.stateRoot]);
    for (const file of inventory.files) {
      const bytes = readClosureFileBytes(root.path, file);
      retainedBytes += bytes.length;
      if (retainedBytes > maxSourceBytes) {
        throw new JobError('JOB_SOURCE_UNRETAINABLE', `retained source bytes ${retainedBytes} exceed the ${maxSourceBytes}-byte limit`);
      }
      const destination = join(snapshotRoot, file.path);
      await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
      const handle = await open(destination, 'wx', 0o600);
      try {
        await handle.writeFile(bytes);
        await handle.sync();
      } finally {
        await handle.close();
      }
      let directory = dirname(destination);
      while (directory !== snapshotRoot) {
        directories.add(directory);
        directory = dirname(directory);
      }
      seals.push({ path: file.path, sha256: file.sha256 });
    }
    for (const directory of [...directories].sort((a, b) => b.length - a.length)) {
      const handle = await open(directory, 'r');
      try {
        await handle.sync();
      } finally {
        await handle.close();
      }
      options.afterDirectorySync?.(directory);
    }
    assertRecordAndSnapshotIntact({ root, record, seals, snapshotRoot, snapshotIdentity });
    const retainedContext = await readRecordPublishedPhase(
      options.readRecordPublished,
      { root: snapshotRoot, record, result, phase: 'retained', parts: inventory.parts },
      'publish',
      () => assertJobSourceCurrent({ root, record, seals }),
    );
    assertRecordAndSnapshotIntact({ root, record, seals, snapshotRoot, snapshotIdentity });
    assertEqualRecordContexts(inventory, retainedContext, result);
    const decoded = decodeRetainedRecordProject(snapshotRoot, seals, result, retainedContext);
    checkpointEvidenceMetadata(snapshotRoot, retainedContext.checkpointEvidence);
    const source = buildValidatedRecordSource(record, result, retainedContext, decoded);
    const prepared: JobRetainedRecordSource = {
      kind: 'record',
      root,
      record,
      result,
      seals,
      snapshotRoot,
      snapshotIdentity,
      manifestPath: null,
      source,
      instanceKey: recordInstanceKey(options.fingerprint, source.sourceHash),
      label: retainedContext.label,
      visual: { status: 'unavailable', code: 'MODEL_UNAVAILABLE' },
      subjects: retainedContext.subjects,
      questions: decoded.questions,
      partIds: [],
      context: retainedContext,
    };
    await options.afterSnapshot?.();
    assertRecordAndSnapshotIntact(prepared);
    return prepared;
  } catch (error) {
    if (snapshotIdentity) {
      await removeOwnedJobSnapshot(options.stateRoot, { snapshotRoot, ...snapshotIdentity });
    }
    if (error instanceof JobError) throw error;
    throw new JobError('JOB_SOURCE_MISMATCH');
  }
}

export async function verifyJobRecordSourceFresh(options: {
  readonly retained: JobRetainedRecordSource;
  readonly readRecordPublished?: RecordPublicationReader;
  readonly phase?: 'ask' | 'finalize';
  readonly subject?: RecordSubject;
}): Promise<RecordSource> {
  const { retained } = options;
  const phase = options.phase ?? 'ask';
  assertRecordAndSnapshotIntact(retained);
  if (!options.readRecordPublished) {
    throw new JobError('JOB_SOURCE_UNRETAINABLE', 'CREATE_PUBLICATION_CONTRACT_UNAVAILABLE');
  }
  const inventory = await readRecordPublishedPhase(
    options.readRecordPublished,
    { root: retained.root.path, record: retained.record, result: retained.result, phase: 'inventory' },
    phase,
    () => assertJobSourceCurrent(retained),
  );
  assertJobSourceCurrent(retained);
  if (requestDigest(inventory.parts) !== requestDigest(retained.context.parts)) {
    throw new JobError(phase === 'finalize' ? 'JOB_ACT_SOURCE_STALE' : 'JOB_SOURCE_MISMATCH');
  }
  assertRetainedSnapshotIntact(
    retained.snapshotRoot,
    retained.seals,
    retained.snapshotIdentity,
    'JOB_SOURCE_UNRETAINABLE',
  );
  const retainedContext = await readRecordPublishedPhase(
    options.readRecordPublished,
    {
      root: retained.snapshotRoot,
      record: retained.record,
      result: retained.result,
      phase: 'retained',
      parts: retained.context.parts,
    },
    phase,
    () => assertJobSourceCurrent(retained),
  );
  assertRecordAndSnapshotIntact(retained);
  try {
    assertEqualRecordContexts(inventory, retainedContext, retained.result);
  } catch (error) {
    if (phase === 'finalize') throw new JobError('JOB_ACT_SOURCE_STALE');
    throw error;
  }
  const decoded = decodeRetainedRecordProject(retained.snapshotRoot, retained.seals, retained.result, retainedContext);
  const freshSource = buildValidatedRecordSource(retained.record, retained.result, retainedContext, decoded);
  if (
    freshSource.sourceHash !== retained.source.sourceHash ||
    requestDigest(freshSource) !== requestDigest(retained.source) ||
    requestDigest(retainedContext.subjects) !== requestDigest(retained.subjects) ||
    requestDigest(retainedContext.parts) !== requestDigest(retained.context.parts) ||
    retainedContext.label !== retained.context.label
  ) {
    throw new JobError(phase === 'finalize' ? 'JOB_ACT_SOURCE_STALE' : 'JOB_SOURCE_MISMATCH');
  }
  if (options.subject !== undefined) {
    try {
      validateRecordAskSubject(options.subject, freshSource);
    } catch (error) {
      if (phase === 'finalize') throw new JobError('JOB_ACT_SOURCE_STALE');
      throw error;
    }
  }
  assertRecordAndSnapshotIntact(retained);
  return freshSource;
}
