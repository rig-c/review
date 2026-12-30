/** Disposable child. Register the source loader before importing any Review module. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {aggregateDigest, installAggregateProbe} from './job-aggregate-probe.ts';

const variant = Bun.argv[2];
assert.ok(variant === 'guarded' || variant === 'bypass');
const hash = (bytes: string | Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const limit = 128 * 1024;
const loadedTargets = installAggregateProbe('record', variant);

// Dynamic import is deliberately after registration so prepareJobRecordSource loads through the plugin.
const { captureJobRoot, prepareJobRecordSource } = await import('../../src/job-source.ts');
const { jobFailure } = await import('../../src/job-api.ts');
const { JobError } = await import('../../src/job-store.ts');
const {
  createSyntheticOptionRecordWorkspace,
  createSyntheticRecordReader,
  SYNTHETIC_RECORD_FIXTURE_MARKER,
  writeWorkspaceFile,
} = await import('./job-record-fixture.ts');
const {originalSha256, transformedSha256, loads} = loadedTargets();

const workRoot = realpathSync(mkdtempSync(join(tmpdir(), 'review-561-rec-agg-work-')));
const stateRoot = realpathSync(mkdtempSync(join(tmpdir(), 'review-561-rec-agg-state-')));
try {
  const fixture = createSyntheticOptionRecordWorkspace(workRoot, {
    questionId: 'rig_type',
    setId: 'set_rig_type_01',
    stage: 'interview',
  });
  assert.equal(fixture.marker, SYNTHETIC_RECORD_FIXTURE_MARKER);

  let baselineBytes = 0;
  for (const row of fixture.files) {
    baselineBytes += (await readFile(join(workRoot, row.path))).length;
  }
  assert.ok(baselineBytes < limit, 'RECORD_AGGREGATE_BASELINE_MUST_FIT');

  let activeFiles = [...fixture.files];
  const { reader, calls } = createSyntheticRecordReader({
    onOption: () => ({
      ...structuredClone(fixture.context),
      files: structuredClone(activeFiles),
    }),
  });

  const root = captureJobRoot(workRoot);
  const fingerprint = 'daemon-fp-record-aggregate\u0007-' + 'r'.repeat(160);
  const baselineRetained = await prepareJobRecordSource({
    root,
    stateRoot,
    fingerprint,
    request: {
      freeze: { kind: 'producer-held', holdId: 'hold_rec_agg_base', record: fixture.record },
      result: fixture.result,
    },
    readRecordPublished: reader,
  });
  assert.equal(baselineRetained.seals.length, fixture.files.length);
  assert.deepEqual(calls.map(c => c.phase), ['inventory', 'retained']);

  const extra = Buffer.alloc(limit, 42);
  assert.ok(extra.length < 64 * 1024 * 1024);
  const extraIdentity = writeWorkspaceFile(workRoot, 'inputs/retained-extra.bin', extra);
  activeFiles = [...fixture.files, extraIdentity].sort((a, b) =>
    a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
  );
  const retainedBytes = baselineBytes + extra.length;
  assert.ok(retainedBytes > limit, 'RECORD_AGGREGATE_OVERLIMIT_MUST_EXCEED');
  let measuredBytes = 0;
  for (const row of activeFiles) {
    measuredBytes += (await readFile(join(workRoot, row.path))).length;
    if (measuredBytes > limit) break;
  }

  const inputDigestBefore = await Promise.all(
    activeFiles.map(async row => ({ path: row.path, sha256: hash(await readFile(join(workRoot, row.path))) })),
  );
  const snapshotsDir = join(stateRoot, 'snapshots');
  const beforeSnapshots = readdirSync(snapshotsDir).sort();
  calls.length = 0;

  let outcome:
    | { ok: true; seals: number; sourceHash: string }
    | { ok: false; error: { code: string; message: string } };
  try {
    const overLimitRetained = await prepareJobRecordSource({
      root,
      stateRoot,
      fingerprint,
      request: {
        freeze: { kind: 'producer-held', holdId: 'hold_rec_agg_over', record: fixture.record },
        result: fixture.result,
      },
      readRecordPublished: reader,
    });
    outcome = {
      ok: true,
      seals: overLimitRetained.seals.length,
      sourceHash: overLimitRetained.source.sourceHash,
    };
  } catch (err) {
    if (err instanceof JobError) {
      outcome = { ok: false, error: { code: err.code, message: err.message } };
    } else {
      throw err;
    }
  }

  const afterSnapshots = readdirSync(snapshotsDir).sort();
  const snapshotsUnchanged = JSON.stringify(afterSnapshots) === JSON.stringify(beforeSnapshots);
  const inputDigestAfter = await Promise.all(
    activeFiles.map(async row => ({ path: row.path, sha256: hash(await readFile(join(workRoot, row.path))) })),
  );
  assert.deepEqual(inputDigestAfter, inputDigestBefore, 'RECORD_AGGREGATE_INPUT_BYTES_CHANGED');

  const readerPhases = calls.map(c => c.phase);
  console.log(
    JSON.stringify({
      stage: 'result',
      marker: fixture.marker,
      variant,
      result: outcome,
      baselineBytes,
      extraBytes: extra.length,
      retainedBytes,
      measuredBytes,
      readerPhases,
      snapshotsUnchanged,
      originalSha256,
      transformedSha256,
      loads,
    }),
  );

  assert.equal(outcome.ok, false, 'RECORD_AGGREGATE_REFUSAL_REQUIRED');
  assert.deepEqual(outcome.error, {
    code: 'JOB_SOURCE_UNRETAINABLE',
    message: `retained source bytes ${measuredBytes} exceed the ${limit}-byte limit`,
  });
  assert.deepEqual(readerPhases, ['inventory']);
  assert.equal(snapshotsUnchanged, true, 'RECORD_AGGREGATE_SNAPSHOT_LEAKED');

  // File-count limit (inventory.files.length > maxSourceFiles) with lowered maxSourceFiles = 6
  const extraFiles = Array.from({ length: 3 }, (_, index) =>
    writeWorkspaceFile(workRoot, `inputs/count-extra-${index}.bin`, 'x'),
  );
  activeFiles = [...fixture.files, ...extraFiles].sort((a, b) =>
    a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
  );
  assert.equal(activeFiles.length, 7);
  let overFilesOutcome: ReturnType<typeof jobFailure> | null = null;
  try {
    await prepareJobRecordSource({
      root,
      stateRoot,
      fingerprint,
      request: {
        freeze: { kind: 'producer-held', holdId: 'hold_rec_agg_files', record: fixture.record },
        result: fixture.result,
      },
      readRecordPublished: reader,
    });
  } catch (err) {
    overFilesOutcome = jobFailure(err);
  }
  assert.deepEqual(overFilesOutcome, {
    ok: false,
    error: {
      code: 'JOB_SOURCE_UNRETAINABLE',
      message: 'retained source files 7 exceed the 6-file limit',
    },
  });
  console.log(JSON.stringify({ stage: 'over-files-result', result: overFilesOutcome }));
} finally {
  rmSync(workRoot, { recursive: true, force: true });
  rmSync(stateRoot, { recursive: true, force: true });
  const restoredSha256 = aggregateDigest();
  console.log(JSON.stringify({ stage: 'source-unchanged', originalSha256, restoredSha256 }));
  assert.equal(restoredSha256, originalSha256);
}
