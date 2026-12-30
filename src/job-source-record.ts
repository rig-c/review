import { randomUUID } from 'node:crypto';
import { lstatSync } from 'node:fs';
import { mkdir, open } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { requestDigest } from './job-api-common.ts';
import { assertEqualRecordContexts, parseRecordPublishedContext } from './job-api-record-context.ts';
import {
  buildRecordSource, parseRecordSource, recordInstanceKey, validateRecordAskSubject,
} from './job-api-record.ts';
import { parseRecordFreeze, parseRecordResult } from './job-api-requests.ts';
import { checkpointEvidenceMetadata } from './job-checkpoint-evidence.ts';
import {
  maxSourceFiles, type JobFileIdentity, type OptionContext, type PlanContext, type RecordFreeze,
  type RecordPublicationReader, type RecordPublishedContext, type RecordReaderInput, type RecordResult,
  type RecordSource, type RecordSubject,
} from './job-contract.ts';
import { JobError } from './job-validation.ts';
import { assertJobRoot, assertJobSourceCurrent, assertRecord, maxSourceBytes } from './job-source-files.ts';
import { readClosureFileBytes, readProjectRecordBytes } from './job-source-project.ts';
import { decodeRetainedRecordProject } from './job-source-questions.ts';
import { assertRetainedSnapshotIntact, removeOwnedJobSnapshot } from './job-source-snapshot.ts';
import type { JobRetainedRecordSource, JobRootIdentity } from './job-source-types.ts';

function extractReaderToken(error: unknown): string | null {
  if (!error || typeof error !== 'object') return null;
  const candidate = error as { readonly code?: unknown; readonly message?: unknown };
  for (const raw of [candidate.code, candidate.message]) {
    if (typeof raw !== 'string') continue;
    if (
      raw === 'CREATE_PUBLICATION_CONTRACT_UNAVAILABLE' ||
      raw === 'CREATE_PLAN_PUBLICATION_CONTRACT_UNAVAILABLE' ||
      raw === 'JOB_RECORD_CLOSURE_INCOMPLETE' ||
      raw === 'JOB_RECORD_PARTS_MISMATCH' ||
      raw === 'JOB_RECORD_PARTS_LOCK_MISSING'
    ) {
      return raw;
    }
  }
  return null;
}

function mapRecordReaderError(error: unknown, phase: 'publish' | 'ask' | 'finalize'): JobError {
  const token = extractReaderToken(error);
  if (
    token === 'CREATE_PUBLICATION_CONTRACT_UNAVAILABLE' ||
    token === 'CREATE_PLAN_PUBLICATION_CONTRACT_UNAVAILABLE'
  ) {
    return new JobError('JOB_SOURCE_UNRETAINABLE', token);
  }
  const refusalCode = phase === 'finalize' ? 'JOB_ACT_SOURCE_STALE' : 'JOB_RECORD_INCOMPLETE';
  if (
    token === 'JOB_RECORD_CLOSURE_INCOMPLETE' ||
    token === 'JOB_RECORD_PARTS_MISMATCH' ||
    token === 'JOB_RECORD_PARTS_LOCK_MISSING'
  ) {
    return new JobError(refusalCode, token);
  }
  return new JobError(refusalCode);
}

async function readRecordPublishedPhase(
  readRecordPublished: RecordPublicationReader,
  input: RecordReaderInput,
  phase: 'publish' | 'ask' | 'finalize',
  assertCurrentBeforeGenericRefusal?: () => void,
): Promise<RecordPublishedContext> {
  let raw: unknown;
  try {
    raw = input.result.kind === 'option-set'
      ? await readRecordPublished({
          root: input.root,
          record: input.record,
          result: input.result,
          phase: input.phase,
          ...(input.parts !== undefined ? { parts: input.parts } : {}),
        })
      : await readRecordPublished({
          root: input.root,
          record: input.record,
          result: input.result,
          phase: input.phase,
          ...(input.parts !== undefined ? { parts: input.parts } : {}),
        });
  } catch (error) {
    if (extractReaderToken(error) === null) {
      assertCurrentBeforeGenericRefusal?.();
    }
    throw mapRecordReaderError(error, phase);
  }
  return parseRecordPublishedContext(raw, input.result, input.record);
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
    await mkdir(dirname(snapshotRoot), { recursive: true, mode: 0o700 });
    await mkdir(snapshotRoot, { mode: 0o700 });
    const info = lstatSync(snapshotRoot);
    snapshotIdentity = { dev: info.dev, ino: info.ino };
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
    assertJobSourceCurrent({ root, record, seals });
    assertRetainedSnapshotIntact(snapshotRoot, seals, snapshotIdentity, 'JOB_SOURCE_UNRETAINABLE');
    const retainedContext = await readRecordPublishedPhase(
      options.readRecordPublished,
      { root: snapshotRoot, record, result, phase: 'retained', parts: inventory.parts },
      'publish',
      () => assertJobSourceCurrent({ root, record, seals }),
    );
    assertJobSourceCurrent({ root, record, seals });
    assertRetainedSnapshotIntact(snapshotRoot, seals, snapshotIdentity, 'JOB_SOURCE_UNRETAINABLE');
    assertEqualRecordContexts(inventory, retainedContext, result);
    const decoded = decodeRetainedRecordProject(snapshotRoot, seals, result, retainedContext);
    checkpointEvidenceMetadata(snapshotRoot, retainedContext.checkpointEvidence);
    const source = parseRecordSource(
      result.kind === 'option-set'
        ? buildRecordSource({
            record,
            selection: result,
            context: retainedContext as OptionContext,
            optionSetFile: decoded.optionSetFile!,
            ...(decoded.optionSetFiles ? { optionSetFiles: decoded.optionSetFiles } : {}),
          })
        : buildRecordSource({
            record,
            selection: result,
            context: retainedContext as PlanContext,
            optionSetFile: null,
          }),
    );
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
    assertJobSourceCurrent(prepared);
    assertRetainedSnapshotIntact(snapshotRoot, seals, snapshotIdentity, 'JOB_SOURCE_UNRETAINABLE');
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
  assertJobSourceCurrent(retained);
  assertRetainedSnapshotIntact(
    retained.snapshotRoot,
    retained.seals,
    retained.snapshotIdentity,
    'JOB_SOURCE_UNRETAINABLE',
  );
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
  assertJobSourceCurrent(retained);
  assertRetainedSnapshotIntact(
    retained.snapshotRoot,
    retained.seals,
    retained.snapshotIdentity,
    'JOB_SOURCE_UNRETAINABLE',
  );
  try {
    assertEqualRecordContexts(inventory, retainedContext, retained.result);
  } catch (error) {
    if (phase === 'finalize') throw new JobError('JOB_ACT_SOURCE_STALE');
    throw error;
  }
  const decoded = decodeRetainedRecordProject(retained.snapshotRoot, retained.seals, retained.result, retainedContext);
  const freshSource = parseRecordSource(
    retained.result.kind === 'option-set'
      ? buildRecordSource({
          record: retained.record,
          selection: retained.result,
          context: retainedContext as OptionContext,
          optionSetFile: decoded.optionSetFile!,
            ...(decoded.optionSetFiles ? { optionSetFiles: decoded.optionSetFiles } : {}),
        })
      : buildRecordSource({
          record: retained.record,
          selection: retained.result,
          context: retainedContext as PlanContext,
          optionSetFile: null,
        }),
  );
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
  assertJobSourceCurrent(retained);
  return freshSource;
}
