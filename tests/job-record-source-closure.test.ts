import { describe, expect, test } from 'bun:test';
import { rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { jobFailure, jobHash } from '../src/job-api.ts';
import { captureJobRoot, prepareJobRecordSource } from '../src/job-source.ts';
import { createSyntheticOptionRecordWorkspace, createSyntheticPlanRecordWorkspace, createSyntheticRecordReader } from './helpers/job-record-fixture.ts';
import { recordTempDirs } from './helpers/job-record-source-fixtures.ts';

const { makeTempDir } = recordTempDirs();

describe('Review #561 model-free record source preparation (SYNTHETIC reader fixtures)', () => {
  test('[SYNTHETIC] enforces mechanical root, record, closure, symlink, and structural project boundaries', async () => {
    const workRoot = makeTempDir('review-561-mech-root-');
    const stateRoot = makeTempDir('review-561-mech-state-');
    const fixture = createSyntheticOptionRecordWorkspace(workRoot);
    const root = captureJobRoot(workRoot);
    const { reader } = createSyntheticRecordReader({
      onOption: () => structuredClone(fixture.context),
    });

    await expect(
      prepareJobRecordSource({
        root,
        stateRoot,
        fingerprint: 'fp',
        request: {
          freeze: { kind: 'producer-held', holdId: 'hold_1', record: null as unknown as typeof fixture.record },
          result: fixture.result,
        },
        readRecordPublished: reader,
      }),
    ).rejects.toMatchObject({ code: 'JOB_FREEZE_REQUIRED' });

    await expect(
      prepareJobRecordSource({
        root,
        stateRoot,
        fingerprint: 'fp',
        request: {
          freeze: {
            kind: 'producer-held',
            holdId: 'hold_1',
            record: { path: 'project.json', sha256: 'f'.repeat(64) },
          },
          result: fixture.result,
        },
        readRecordPublished: reader,
      }),
    ).rejects.toMatchObject({ code: 'JOB_RECORD_MOVED' });

    const missingFileReader = createSyntheticRecordReader({
      onOption: () => {
        const extra = { path: 'inputs/missing.png', sha256: 'e'.repeat(64) };
        const files = [...fixture.files, extra].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
        return { ...fixture.context, files };
      },
    });
    await expect(
      prepareJobRecordSource({
        root,
        stateRoot,
        fingerprint: 'fp',
        request: {
          freeze: { kind: 'producer-held', holdId: 'hold_1', record: fixture.record },
          result: fixture.result,
        },
        readRecordPublished: missingFileReader.reader,
      }),
    ).rejects.toMatchObject({ code: 'JOB_SOURCE_UNRETAINABLE' });

    const outsideTarget = join(makeTempDir('review-561-outside-'), 'secret.txt');
    writeFileSync(outsideTarget, 'secret');
    symlinkSync(outsideTarget, join(workRoot, 'inputs/escape-link.txt'));
    const symlinkReader = createSyntheticRecordReader({
      onOption: () => {
        const linkEntry = { path: 'inputs/escape-link.txt', sha256: jobHash(Buffer.from('secret')) };
        const files = [...fixture.files, linkEntry].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
        return { ...fixture.context, files };
      },
    });
    await expect(
      prepareJobRecordSource({
        root,
        stateRoot,
        fingerprint: 'fp',
        request: {
          freeze: { kind: 'producer-held', holdId: 'hold_1', record: fixture.record },
          result: fixture.result,
        },
        readRecordPublished: symlinkReader.reader,
      }),
    ).rejects.toMatchObject({ code: 'JOB_SOURCE_UNRETAINABLE' });
    rmSync(join(workRoot, 'inputs/escape-link.txt'));

    const wrongHashReader = createSyntheticRecordReader({
      onOption: () => {
        const files = fixture.files.map(file =>
          file.path === fixture.inputSpec.path ? { ...file, sha256: 'c'.repeat(64) } : file,
        );
        const inputs = fixture.context.inputs.map(file =>
          file.path === fixture.inputSpec.path ? { ...file, sha256: 'c'.repeat(64) } : file,
        );
        return { ...fixture.context, inputs, files };
      },
    });
    await expect(
      prepareJobRecordSource({
        root,
        stateRoot,
        fingerprint: 'fp',
        request: {
          freeze: { kind: 'producer-held', holdId: 'hold_1', record: fixture.record },
          result: fixture.result,
        },
        readRecordPublished: wrongHashReader.reader,
      }),
    ).rejects.toMatchObject({ code: 'JOB_SOURCE_MISMATCH' });

    // Structural plan step ID mismatch against retained project.json
    const planRoot = makeTempDir('review-561-plan-mismatch-');
    const planFixture = createSyntheticPlanRecordWorkspace(planRoot);
    const mismatchedPlanReader = createSyntheticRecordReader({
      onPlan: () => ({
        ...planFixture.context,
        plan: {
          steps: [
            { id: 'wrong_step_id', hash: '1'.repeat(64) },
            { id: 'step_weights', hash: '2'.repeat(64) },
          ],
        },
        subjects: [{ kind: 'checkpoint', checkpointId: 'wrong_step_id' }],
      }),
    });
    await expect(
      prepareJobRecordSource({
        root: captureJobRoot(planRoot),
        stateRoot,
        fingerprint: 'fp',
        request: {
          freeze: { kind: 'producer-held', holdId: 'hold_1', record: planFixture.record },
          result: planFixture.result,
        },
        readRecordPublished: mismatchedPlanReader.reader,
      }),
    ).rejects.toMatchObject({ code: 'JOB_SOURCE_MISMATCH' });

    // Closure single-file byte limit (stat.size > maxFileBytes) names measured bytes and limit
    const bigClosurePath = join(workRoot, 'inputs/oversized-closure.bin');
    writeFileSync(bigClosurePath, '');
    truncateSync(bigClosurePath, 64 * 1024 * 1024 + 1);
    const oversizedClosureReader = createSyntheticRecordReader({
      onOption: () => ({
        ...fixture.context,
        files: [
          ...fixture.files,
          { path: 'inputs/oversized-closure.bin', sha256: 'b'.repeat(64) },
        ].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)),
      }),
    });
    let oversizedClosureErr: unknown;
    try {
      await prepareJobRecordSource({
        root,
        stateRoot,
        fingerprint: 'fp',
        request: {
          freeze: { kind: 'producer-held', holdId: 'hold_1', record: fixture.record },
          result: fixture.result,
        },
        readRecordPublished: oversizedClosureReader.reader,
      });
    } catch (error) {
      oversizedClosureErr = error;
    }
    rmSync(bigClosurePath);
    expect(jobFailure(oversizedClosureErr)).toEqual({
      ok: false,
      error: {
        code: 'JOB_SOURCE_UNRETAINABLE',
        message: `retained source file bytes ${64 * 1024 * 1024 + 1} exceed the ${64 * 1024 * 1024}-byte limit`,
      },
    });

    // Project record byte limit (stat.size > maxProjectBytes) names measured bytes and limit
    const bigProjectRoot = makeTempDir('review-793-big-project-');
    const bigProjectPath = join(bigProjectRoot, 'project.json');
    writeFileSync(bigProjectPath, '');
    truncateSync(bigProjectPath, 8 * 1024 * 1024 + 1);
    let bigProjectErr: unknown;
    try {
      await prepareJobRecordSource({
        root: captureJobRoot(bigProjectRoot),
        stateRoot,
        fingerprint: 'fp',
        request: {
          freeze: {
            kind: 'producer-held',
            holdId: 'hold_1',
            record: { path: 'project.json', sha256: 'd'.repeat(64) },
          },
          result: fixture.result,
        },
        readRecordPublished: reader,
      });
    } catch (error) {
      bigProjectErr = error;
    }
    expect(jobFailure(bigProjectErr)).toEqual({
      ok: false,
      error: {
        code: 'JOB_SOURCE_UNRETAINABLE',
        message: `project record bytes ${8 * 1024 * 1024 + 1} exceed the ${8 * 1024 * 1024}-byte limit`,
      },
    });
  });

  test('[SYNTHETIC] over-limit project.json refuses with measured bytes and limit', () => {
    const bigProjectRoot = makeTempDir('review-793-big-project-only-');
    const stateRoot = makeTempDir('review-793-big-project-state-');
    const fixture = createSyntheticOptionRecordWorkspace(bigProjectRoot);
    const bigProjectPath = join(bigProjectRoot, 'project.json');
    truncateSync(bigProjectPath, 8 * 1024 * 1024 + 1);
    const { reader } = createSyntheticRecordReader({
      onOption: () => structuredClone(fixture.context),
    });
    return expect(
      prepareJobRecordSource({
        root: captureJobRoot(bigProjectRoot),
        stateRoot,
        fingerprint: 'fp',
        request: {
          freeze: {
            kind: 'producer-held',
            holdId: 'hold_1',
            record: fixture.record,
          },
          result: fixture.result,
        },
        readRecordPublished: reader,
      }).then(
        () => ({ ok: true as const }),
        error => jobFailure(error),
      ),
    ).resolves.toEqual({
      ok: false,
      error: {
        code: 'JOB_SOURCE_UNRETAINABLE',
        message: `project record bytes ${8 * 1024 * 1024 + 1} exceed the ${8 * 1024 * 1024}-byte limit`,
      },
    });
  });
});
