import { describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { JOB_API_V3_SCHEMA } from '../src/job-contract.ts';
import { recordInstanceKey, recordSourceDigest } from '../src/job-api.ts';
import { assertJobSourceCurrent, assertRetainedSnapshotIntact, captureJobRoot, isRetainedRecordSource, prepareJobRecordSource, prepareJobSource, verifyJobRecordSourceFresh } from '../src/job-source.ts';
import { createSyntheticOptionRecordWorkspace, createSyntheticPlanRecordWorkspace, createSyntheticRecordReader, SYNTHETIC_RECORD_FIXTURE_MARKER } from './helpers/job-record-fixture.ts';
import { recordTempDirs } from './helpers/job-record-source-fixtures.ts';

const { makeTempDir } = recordTempDirs();

describe('Review #561 model-free record source preparation (SYNTHETIC reader fixtures)', () => {
  test('[SYNTHETIC] prepares an option-set record source via two-phase official reader without review.json or semantic readProject checks', async () => {
    const workRoot = makeTempDir('review-561-opt-root-');
    const stateRoot = makeTempDir('review-561-opt-state-');
    const fixture = createSyntheticOptionRecordWorkspace(workRoot, {
      questionId: 'rig_type',
      setId: 'set_rig_type_01',
      stage: 'interview',
      includeHistoricalSignoff: true,
    });
    expect(fixture.marker).toBe(SYNTHETIC_RECORD_FIXTURE_MARKER);
    expect(existsSync(join(workRoot, 'review.json'))).toBe(false);

    const { reader, calls } = createSyntheticRecordReader({
      onOption: () => structuredClone(fixture.context),
    });

    const root = captureJobRoot(workRoot);
    const fingerprint = 'daemon-fp-option-01\u0007-' + 'x'.repeat(160);
    const retained = await prepareJobRecordSource({
      root,
      stateRoot,
      fingerprint,
      request: {
        freeze: { kind: 'producer-held', holdId: 'hold_opt_1', record: fixture.record },
        result: fixture.result,
      },
      readRecordPublished: reader,
    });

    expect(isRetainedRecordSource(retained)).toBe(true);
    expect(retained.kind).toBe('record');
    expect(retained.manifestPath).toBeNull();
    expect(retained.visual).toEqual({ status: 'unavailable', code: 'MODEL_UNAVAILABLE' });
    expect(retained.partIds).toEqual([]);
    expect(calls.map(call => call.phase)).toEqual(['inventory', 'retained']);
    expect(calls[0]!.root).toBe(root.path);
    expect(calls[0]!.parts).toBeUndefined();
    expect(calls[1]!.root).toBe(retained.snapshotRoot);
    expect(calls[1]!.parts).toEqual(fixture.context.parts);
    expect(retained.context.parts).toEqual(fixture.context.parts);
    expect(retained.seals).toEqual(fixture.files);

    const expectedHash = recordSourceDigest({
      record: fixture.record,
      selection: fixture.result,
      inputs: fixture.context.inputs,
      optionSet: { id: fixture.result.setId, sha256: fixture.optionSetFile.sha256 },
      optionSetFile: fixture.optionSetFile,
      plan: null,
      subjects: fixture.context.subjects,
      files: fixture.files,
    });
    expect(retained.source.sourceHash).toBe(expectedHash);
    expect(retained.source.projectHash).toBe(fixture.record.sha256);
    expect(retained.source.subject).toBe('option-set');
    expect(retained.instanceKey).toBe(recordInstanceKey(fingerprint, expectedHash));
    expect(retained.questions).toHaveLength(1);
    expect(retained.questions[0]!.set.id).toBe('set_rig_type_01');
    expect(retained.questions[0]!.set.question).toBe('rig_type');
    expect(retained.questions[0]!.images).toEqual([
      { ref: fixture.inputImage, name: 'reference.png', type: 'image/png' },
    ]);

    const viaOverload = await prepareJobSource({
      root,
      stateRoot,
      fingerprint,
      request: {
        schema: JOB_API_V3_SCHEMA,
        jobId: 'job_1',
        requestId: 'req_1',
        verb: 'publish',
        expectedGeneration: 0,
        idempotencyKey: 'idem_1',
        freeze: { kind: 'producer-held', holdId: 'hold_opt_1', record: fixture.record },
        result: fixture.result,
      },
      readRecordPublished: reader,
    });
    expect(isRetainedRecordSource(viaOverload)).toBe(true);
    expect(viaOverload.source).toEqual(retained.source);
    expect(viaOverload.instanceKey).toBe(retained.instanceKey);
  });

  test('[SYNTHETIC] prepares a plan record source with multi-file closure and preserves opaque step hashes', async () => {
    const workRoot = makeTempDir('review-561-plan-root-');
    const stateRoot = makeTempDir('review-561-plan-state-');
    const customSteps = [
      { id: 'step_alpha', hash: 'a'.repeat(64) },
      { id: 'step_beta', hash: 'b'.repeat(64) },
    ];
    const fixture = createSyntheticPlanRecordWorkspace(workRoot, { steps: customSteps });
    const { reader, calls } = createSyntheticRecordReader({
      onPlan: () => structuredClone(fixture.context),
    });

    const root = captureJobRoot(workRoot);
    const retained = await prepareJobRecordSource({
      root,
      stateRoot,
      fingerprint: 'daemon-fp-plan-01',
      request: {
        freeze: { kind: 'producer-held', holdId: 'hold_plan_1', record: fixture.record },
        result: fixture.result,
      },
      readRecordPublished: reader,
    });

    expect(calls.map(call => call.phase)).toEqual(['inventory', 'retained']);
    expect(calls[0]!.parts).toBeUndefined();
    expect(calls[1]!.parts).toEqual(fixture.context.parts);
    expect(retained.context.parts).toEqual(fixture.context.parts);
    expect(retained.source.subject).toBe('plan');
    if (retained.source.subject === 'plan') {
      expect(retained.source.plan.steps).toEqual(customSteps);
      expect(retained.source.optionSet).toBeNull();
      expect(retained.source.optionSetFile).toBeNull();
    }
    expect(retained.seals).toEqual(fixture.files);
    expect(retained.questions).toEqual([]);
    assertJobSourceCurrent(retained);
    assertRetainedSnapshotIntact(retained.snapshotRoot, retained.seals, retained.snapshotIdentity);

    // Inspection-only empty plan (steps: [], subjects: []) is permitted by signed CP1
    const emptyPlanRoot = makeTempDir('review-561-empty-plan-root-');
    const emptyPlanFixture = createSyntheticPlanRecordWorkspace(emptyPlanRoot, {
      steps: [],
      subjects: [],
    });
    const emptyPlanReader = createSyntheticRecordReader({
      onPlan: () => structuredClone(emptyPlanFixture.context),
    });
    const emptyRetained = await prepareJobRecordSource({
      root: captureJobRoot(emptyPlanRoot),
      stateRoot,
      fingerprint: 'daemon-fp-empty-plan',
      request: {
        freeze: { kind: 'producer-held', holdId: 'hold_empty_plan', record: emptyPlanFixture.record },
        result: emptyPlanFixture.result,
      },
      readRecordPublished: emptyPlanReader.reader,
    });
    expect(emptyRetained.source.subject).toBe('plan');
    if (emptyRetained.source.subject === 'plan') {
      expect(emptyRetained.source.plan.steps).toEqual([]);
      expect(emptyRetained.source.subjects).toEqual([]);
    }
    const freshEmpty = await verifyJobRecordSourceFresh({
      retained: emptyRetained,
      readRecordPublished: emptyPlanReader.reader,
      phase: 'ask',
    });
    expect(freshEmpty).toEqual(emptyRetained.source);
  });
});
