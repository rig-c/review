import { describe, expect, test } from 'bun:test';
import { readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { captureJobRoot, prepareJobRecordSource } from '../src/job-source.ts';
import { JobError } from '../src/job-store.ts';
import { createSyntheticPlanRecordWorkspace, createSyntheticRecordReader } from './helpers/job-record-fixture.ts';
import { recordTempDirs } from './helpers/job-record-source-fixtures.ts';

const { makeTempDir } = recordTempDirs();

describe('Review #561 model-free record source preparation (SYNTHETIC reader fixtures)', () => {
  test('[SYNTHETIC] refuses missing reader and preserves named contract/closure refusal tokens without leaking private paths', async () => {
    const workRoot = makeTempDir('review-561-refusal-root-');
    const stateRoot = makeTempDir('review-561-refusal-state-');
    const fixture = createSyntheticPlanRecordWorkspace(workRoot);
    const root = captureJobRoot(workRoot);

    await expect(
      prepareJobRecordSource({
        root,
        stateRoot,
        fingerprint: 'fp',
        request: {
          freeze: { kind: 'producer-held', holdId: 'hold_1', record: fixture.record },
          result: fixture.result,
        },
      }),
    ).rejects.toMatchObject({
      code: 'JOB_SOURCE_UNRETAINABLE',
      message: 'CREATE_PUBLICATION_CONTRACT_UNAVAILABLE',
    });

    const planContractUnavailableReader = createSyntheticRecordReader({
      onPlan: () => {
        const err = new Error('CREATE_PLAN_PUBLICATION_CONTRACT_UNAVAILABLE') as Error & { code?: string };
        err.code = 'CREATE_PLAN_PUBLICATION_CONTRACT_UNAVAILABLE';
        throw err;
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
        readRecordPublished: planContractUnavailableReader.reader,
      }),
    ).rejects.toMatchObject({
      code: 'JOB_SOURCE_UNRETAINABLE',
      message: 'CREATE_PLAN_PUBLICATION_CONTRACT_UNAVAILABLE',
    });

    const closureIncompleteReader = createSyntheticRecordReader({
      onPlan: input => {
        if (input.phase === 'retained') {
          const err = new Error('Unsealed read in retained root') as Error & { code?: string };
          err.code = 'JOB_RECORD_CLOSURE_INCOMPLETE';
          throw err;
        }
        return structuredClone(fixture.context);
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
        readRecordPublished: closureIncompleteReader.reader,
      }),
    ).rejects.toMatchObject({
      code: 'JOB_RECORD_INCOMPLETE',
      message: 'JOB_RECORD_CLOSURE_INCOMPLETE',
    });

    for (const partsToken of ['JOB_RECORD_PARTS_MISMATCH', 'JOB_RECORD_PARTS_LOCK_MISSING'] as const) {
      const partsRefusalReader = createSyntheticRecordReader({
        onPlan: () => {
          const err = new Error(partsToken) as Error & { code?: string };
          err.code = partsToken;
          throw err;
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
          readRecordPublished: partsRefusalReader.reader,
        }),
      ).rejects.toMatchObject({
        code: 'JOB_RECORD_INCOMPLETE',
        message: partsToken,
      });
    }

    const privateErrorReader = createSyntheticRecordReader({
      onPlan: () => {
        throw new Error('Semantic check failed at /private/secret/path/project.json');
      },
    });
    try {
      await prepareJobRecordSource({
        root,
        stateRoot,
        fingerprint: 'fp',
        request: {
          freeze: { kind: 'producer-held', holdId: 'hold_1', record: fixture.record },
          result: fixture.result,
        },
        readRecordPublished: privateErrorReader.reader,
      });
      throw new Error('Expected prepareJobRecordSource to fail');
    } catch (error) {
      expect(error).toBeInstanceOf(JobError);
      const jobErr = error as JobError;
      expect(jobErr.code).toBe('JOB_RECORD_INCOMPLETE');
      expect(jobErr.message).not.toContain('/private/secret/path');
    }
  });

  test('[SYNTHETIC] enforces two-phase context equality and snapshot immutability', async () => {
    const workRoot = makeTempDir('review-561-phase-root-');
    const stateRoot = makeTempDir('review-561-phase-state-');
    const fixture = createSyntheticPlanRecordWorkspace(workRoot);
    const root = captureJobRoot(workRoot);

    const unequalPhaseReader = createSyntheticRecordReader({
      onPlan: input => {
        const clone = structuredClone(fixture.context);
        if (input.phase === 'retained') {
          return { ...clone, label: 'Different Retained Label' };
        }
        return clone;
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
        readRecordPublished: unequalPhaseReader.reader,
      }),
    ).rejects.toMatchObject({ code: 'JOB_SOURCE_MISMATCH' });
    expect(readdirSync(join(stateRoot, 'snapshots'))).toEqual([]);

    const unequalPartsPhaseReader = createSyntheticRecordReader({
      onPlan: input => {
        const clone = structuredClone(fixture.context);
        if (input.phase === 'retained') {
          return {
            ...clone,
            parts: { ...clone.parts, integrity: 'sha512-tampered-retained-parts' },
          };
        }
        return clone;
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
        readRecordPublished: unequalPartsPhaseReader.reader,
      }),
    ).rejects.toMatchObject({ code: 'JOB_SOURCE_MISMATCH' });
    expect(readdirSync(join(stateRoot, 'snapshots'))).toEqual([]);

    const mutatingReader = createSyntheticRecordReader({
      onPlan: input => {
        if (input.phase === 'retained') {
          writeFileSync(join(input.root, '.create-check.lock'), 'lock');
        }
        return structuredClone(fixture.context);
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
        readRecordPublished: mutatingReader.reader,
      }),
    ).rejects.toMatchObject({ code: 'JOB_SOURCE_UNRETAINABLE' });
    expect(readdirSync(join(stateRoot, 'snapshots'))).toEqual([]);
  });
});
