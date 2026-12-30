import { describe, expect, test } from 'bun:test';
import { type PlanContext } from '../src/job-contract.ts';
import { captureJobRoot, prepareJobRecordSource, verifyJobRecordSourceFresh } from '../src/job-source.ts';
import { createSyntheticPlanRecordWorkspace, createSyntheticRecordReader, writeWorkspaceFile } from './helpers/job-record-fixture.ts';
import { recordTempDirs } from './helpers/job-record-source-fixtures.ts';

const { makeTempDir } = recordTempDirs();

describe('Review #561 model-free record source preparation (SYNTHETIC reader fixtures)', () => {
  test('[SYNTHETIC] verifyJobRecordSourceFresh re-evaluates both reader phases and maps ask vs finalize refusals', async () => {
    const workRoot = makeTempDir('review-561-fresh-root-');
    const stateRoot = makeTempDir('review-561-fresh-state-');
    const fixture = createSyntheticPlanRecordWorkspace(workRoot);
    let currentContext: PlanContext = structuredClone(fixture.context);
    let readerError: (Error & { code?: string }) | null = null;

    const { reader, calls } = createSyntheticRecordReader({
      onPlan: () => {
        if (readerError) throw readerError;
        return structuredClone(currentContext);
      },
    });

    const retained = await prepareJobRecordSource({
      root: captureJobRoot(workRoot),
      stateRoot,
      fingerprint: 'fp-fresh',
      request: {
        freeze: { kind: 'producer-held', holdId: 'hold_fresh', record: fixture.record },
        result: fixture.result,
      },
      readRecordPublished: reader,
    });
    expect(calls).toHaveLength(2);

    const freshAsk = await verifyJobRecordSourceFresh({
      retained,
      readRecordPublished: reader,
      phase: 'ask',
      subject: { kind: 'checkpoint', checkpointId: 'step_layout' },
    });
    expect(freshAsk).toEqual(retained.source);
    expect(calls).toHaveLength(4);

    const freshFinalize = await verifyJobRecordSourceFresh({
      retained,
      readRecordPublished: reader,
      phase: 'finalize',
      subject: { kind: 'signoff', stage: 'plan-approved' },
    });
    expect(freshFinalize).toEqual(retained.source);
    expect(calls).toHaveLength(6);
    expect(calls[2]!.parts).toBeUndefined();
    expect(calls[3]!.parts).toEqual(fixture.context.parts);
    expect(calls[4]!.parts).toBeUndefined();
    expect(calls[5]!.parts).toEqual(fixture.context.parts);

    // Subject no longer eligible at ask vs finalize
    await expect(
      verifyJobRecordSourceFresh({
        retained,
        readRecordPublished: reader,
        phase: 'ask',
        subject: { kind: 'checkpoint', checkpointId: 'undeclared_step' },
      }),
    ).rejects.toMatchObject({ code: 'JOB_ASK_INVALID' });

    await expect(
      verifyJobRecordSourceFresh({
        retained,
        readRecordPublished: reader,
        phase: 'finalize',
        subject: { kind: 'checkpoint', checkpointId: 'undeclared_step' },
      }),
    ).rejects.toMatchObject({ code: 'JOB_ACT_SOURCE_STALE' });

    // Reader throws JOB_RECORD_CLOSURE_INCOMPLETE at ask vs finalize
    readerError = Object.assign(new Error('Closure incomplete'), { code: 'JOB_RECORD_CLOSURE_INCOMPLETE' });
    await expect(
      verifyJobRecordSourceFresh({
        retained,
        readRecordPublished: reader,
        phase: 'ask',
      }),
    ).rejects.toMatchObject({
      code: 'JOB_RECORD_INCOMPLETE',
      message: 'JOB_RECORD_CLOSURE_INCOMPLETE',
    });

    await expect(
      verifyJobRecordSourceFresh({
        retained,
        readRecordPublished: reader,
        phase: 'finalize',
      }),
    ).rejects.toMatchObject({
      code: 'JOB_ACT_SOURCE_STALE',
      message: 'JOB_RECORD_CLOSURE_INCOMPLETE',
    });

    for (const partsToken of ['JOB_RECORD_PARTS_MISMATCH', 'JOB_RECORD_PARTS_LOCK_MISSING'] as const) {
      readerError = Object.assign(new Error(partsToken), { code: partsToken });
      await expect(
        verifyJobRecordSourceFresh({
          retained,
          readRecordPublished: reader,
          phase: 'ask',
        }),
      ).rejects.toMatchObject({
        code: 'JOB_RECORD_INCOMPLETE',
        message: partsToken,
      });
      await expect(
        verifyJobRecordSourceFresh({
          retained,
          readRecordPublished: reader,
          phase: 'finalize',
        }),
      ).rejects.toMatchObject({
        code: 'JOB_ACT_SOURCE_STALE',
        message: partsToken,
      });
    }

    // Reader throws semantic eligibility refusal at ask vs finalize
    readerError = new Error('Semantic eligibility expired');
    await expect(
      verifyJobRecordSourceFresh({
        retained,
        readRecordPublished: reader,
        phase: 'ask',
      }),
    ).rejects.toMatchObject({ code: 'JOB_RECORD_INCOMPLETE' });

    await expect(
      verifyJobRecordSourceFresh({
        retained,
        readRecordPublished: reader,
        phase: 'finalize',
      }),
    ).rejects.toMatchObject({ code: 'JOB_ACT_SOURCE_STALE' });
    readerError = null;

    // Context drift (e.g. opaque step hash changed) at ask vs finalize
    currentContext = {
      ...fixture.context,
      plan: {
        steps: [
          { id: 'step_layout', hash: '9'.repeat(64) },
          { id: 'step_weights', hash: '2'.repeat(64) },
        ],
      },
    };
    await expect(
      verifyJobRecordSourceFresh({
        retained,
        readRecordPublished: reader,
        phase: 'ask',
      }),
    ).rejects.toMatchObject({ code: 'JOB_SOURCE_MISMATCH' });

    await expect(
      verifyJobRecordSourceFresh({
        retained,
        readRecordPublished: reader,
        phase: 'finalize',
      }),
    ).rejects.toMatchObject({ code: 'JOB_ACT_SOURCE_STALE' });
    currentContext = structuredClone(fixture.context);

    // Parts identity drift since publication at ask vs finalize refuses BEFORE invoking retained phase
    currentContext = {
      ...fixture.context,
      parts: { ...fixture.context.parts, version: '2.26.0' },
    };
    const callsBeforeDriftAsk = calls.length;
    await expect(
      verifyJobRecordSourceFresh({
        retained,
        readRecordPublished: reader,
        phase: 'ask',
      }),
    ).rejects.toMatchObject({ code: 'JOB_SOURCE_MISMATCH' });
    expect(calls.slice(callsBeforeDriftAsk).map(call => call.phase)).toEqual(['inventory']);

    const callsBeforeDriftFinalize = calls.length;
    await expect(
      verifyJobRecordSourceFresh({
        retained,
        readRecordPublished: reader,
        phase: 'finalize',
      }),
    ).rejects.toMatchObject({ code: 'JOB_ACT_SOURCE_STALE' });
    expect(calls.slice(callsBeforeDriftFinalize).map(call => call.phase)).toEqual(['inventory']);
    currentContext = structuredClone(fixture.context);

    // Original file byte modification detected by assertJobSourceCurrent
    writeWorkspaceFile(workRoot, 'inputs/spec.json', '{"character":"modified"}\n');
    await expect(
      verifyJobRecordSourceFresh({
        retained,
        readRecordPublished: reader,
        phase: 'finalize',
      }),
    ).rejects.toMatchObject({ code: 'JOB_SOURCE_MISMATCH' });
  });
});
