import { expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildRecordSource, parseRecordSource, serializeRecordSourceDigestPayload,
} from '../src/job-api-record.ts';
import type { JobFileIdentity, OptionContext, RecordOptionResult } from '../src/job-contract.ts';
import { captureJobRoot } from '../src/job-source-files.ts';
import { prepareJobRecordSource, verifyJobRecordSourceFresh } from '../src/job-source-record.ts';
import { optionFile, optionSelection, planSelection, recordIdentity, sealedParts, sha } from './helpers/job-record-contract-fixture.ts';
import {
  createSyntheticOptionRecordWorkspace, createSyntheticPlanRecordWorkspace, createSyntheticRecordReader,
} from './helpers/job-record-fixture.ts';

const mismatch = expect.objectContaining({ code: 'JOB_SOURCE_MISMATCH' });

const singleOptionPub = {
  record: recordIdentity,
  selection: optionSelection,
  optionSetFile: optionFile,
  context: {
    label: 'Single picture',
    parts: sealedParts,
    plan: null,
    subjects: [],
    files: [optionFile, recordIdentity],
    inputs: [],
  } satisfies OptionContext,
};

const planPub = {
  record: recordIdentity,
  selection: planSelection,
  optionSetFile: null,
  context: {
    label: 'Plan',
    parts: sealedParts,
    plan: { steps: [{ id: 'step_layout', hash: sha('1') }] },
    subjects: [{ kind: 'checkpoint' as const, checkpointId: 'step_layout' }],
    files: [recordIdentity],
    inputs: [],
  },
};

test('buildRecordSource refuses non-objects, arrays, and inherited publication properties', () => {
  const valid = buildRecordSource(singleOptionPub);
  expect(parseRecordSource(valid)).toEqual(valid);

  for (const bad of [null, undefined, 'invalid', 42, []]) {
    expect(() => buildRecordSource(bad as never)).toThrow(mismatch);
  }

  for (const key of ['record', 'selection', 'context', 'optionSetFile'] as const) {
    const proto = { [key]: singleOptionPub[key] };
    const rest = { ...singleOptionPub } as Record<string, unknown>;
    delete rest[key];
    const inherited = Object.assign(Object.create(proto), rest);
    expect(() => buildRecordSource(inherited)).toThrow(mismatch);
  }

  const secondFile: JobFileIdentity = { path: 'options/second.json', sha256: sha('c') };
  const multiSelection: RecordOptionResult = {
    ...optionSelection,
    sets: [
      { questionId: optionSelection.questionId, setId: optionSelection.setId },
      { questionId: 'q_second', setId: 'set_second' },
    ],
  };
  const multiBase = {
    record: recordIdentity,
    selection: multiSelection,
    optionSetFile: optionFile,
    context: {
      label: 'Multi picture',
      parts: sealedParts,
      plan: null,
      subjects: [],
      files: [optionFile, secondFile, recordIdentity],
      inputs: [],
    },
  };
  const inheritedFiles = Object.assign(Object.create({ optionSetFiles: [optionFile, secondFile] }), multiBase);
  expect(() => buildRecordSource(inheritedFiles)).toThrow(mismatch);

  const nullProto = Object.assign(Object.create(null), { ...multiBase, optionSetFiles: [optionFile, secondFile] });
  const builtMulti = buildRecordSource(nullProto);
  expect(parseRecordSource(builtMulti)).toEqual(builtMulti);
});

test('buildRecordSource refuses duplicate optionSetFiles paths and mismatched first file', () => {
  const secondFile: JobFileIdentity = { path: 'options/second.json', sha256: sha('d') };
  const multiSelection: RecordOptionResult = {
    ...optionSelection,
    sets: [
      { questionId: optionSelection.questionId, setId: optionSelection.setId },
      { questionId: 'q_second', setId: 'set_second' },
    ],
  };
  const multiContext: OptionContext = {
    label: 'Multi picture',
    parts: sealedParts,
    plan: null,
    subjects: [],
    files: [optionFile, secondFile, recordIdentity],
    inputs: [],
  };
  expect(() => buildRecordSource({
    record: recordIdentity,
    selection: multiSelection,
    context: multiContext,
    optionSetFile: optionFile,
    optionSetFiles: [optionFile, optionFile],
  })).toThrow(mismatch);

  expect(() => buildRecordSource({
    record: recordIdentity,
    selection: multiSelection,
    context: multiContext,
    optionSetFile: secondFile,
    optionSetFiles: [optionFile, secondFile],
  })).toThrow(mismatch);
});

test('parseRecordSource and serializeRecordSourceDigestPayload refuse own optionSets: undefined when sets are absent', () => {
  const singleSource = buildRecordSource(singleOptionPub);
  expect(() => parseRecordSource({ ...singleSource, optionSets: undefined })).toThrow(mismatch);
  expect(() => serializeRecordSourceDigestPayload({ ...singleSource, optionSets: undefined })).toThrow(mismatch);

  const planSource = buildRecordSource(planPub);
  expect(() => parseRecordSource({ ...planSource, optionSets: undefined })).toThrow(mismatch);
  expect(() => serializeRecordSourceDigestPayload({ ...planSource, optionSets: undefined })).toThrow(mismatch);
});

test('prepareJobRecordSource refuses non-string fingerprint before invoking reader or creating snapshots', async () => {
  const temp = realpathSync(mkdtempSync(join(tmpdir(), 'wave-b-fp-')));
  const workRoot = join(temp, 'work');
  const stateRoot = join(temp, 'state');
  mkdirSync(workRoot, { mode: 0o700 });
  mkdirSync(stateRoot, { mode: 0o700 });
  try {
    const fixture = createSyntheticPlanRecordWorkspace(workRoot);
    const { reader, calls } = createSyntheticRecordReader({
      onPlan: () => structuredClone(fixture.context),
    });
    await expect(
      prepareJobRecordSource({
        root: captureJobRoot(workRoot),
        stateRoot,
        fingerprint: 123 as unknown as string,
        request: {
          freeze: { kind: 'producer-held', holdId: 'hold_fp', record: fixture.record },
          result: fixture.result,
        },
        readRecordPublished: reader,
      }),
    ).rejects.toMatchObject({ code: 'JOB_REQUEST_INVALID' });
    expect(calls).toEqual([]);
    expect(existsSync(join(stateRoot, 'snapshots'))).toBe(false);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

test('prepareJobRecordSource refuses a symlinked stateRoot before calling retained phase', async () => {
  const temp = realpathSync(mkdtempSync(join(tmpdir(), 'wave-b-symlink-')));
  const workRoot = join(temp, 'work');
  const realState = join(temp, 'real-state');
  const linkedState = join(temp, 'linked-state');
  mkdirSync(workRoot, { mode: 0o700 });
  mkdirSync(realState, { mode: 0o700 });
  symlinkSync(realState, linkedState);
  try {
    const fixture = createSyntheticOptionRecordWorkspace(workRoot, {
      questionId: 'rig_type',
      setId: 'set_rig_type_01',
      stage: 'interview',
    });
    const { reader, calls } = createSyntheticRecordReader({
      onOption: () => structuredClone(fixture.context),
    });
    await expect(
      prepareJobRecordSource({
        root: captureJobRoot(workRoot),
        stateRoot: linkedState,
        fingerprint: 'fp-symlink',
        request: {
          freeze: { kind: 'producer-held', holdId: 'hold_sym', record: fixture.record },
          result: fixture.result,
        },
        readRecordPublished: reader,
      }),
    ).rejects.toMatchObject({ code: 'JOB_SOURCE_UNRETAINABLE' });
    expect(calls.map(call => call.phase)).toEqual(['inventory']);
    expect(existsSync(join(realState, 'snapshots'))).toBe(false);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

test('verifyJobRecordSourceFresh detects snapshot tampering introduced before return', async () => {
  const temp = realpathSync(mkdtempSync(join(tmpdir(), 'wave-b-tamper-')));
  const workRoot = join(temp, 'work');
  const stateRoot = join(temp, 'state');
  mkdirSync(workRoot, { mode: 0o700 });
  mkdirSync(stateRoot, { mode: 0o700 });
  try {
    const fixture = createSyntheticPlanRecordWorkspace(workRoot);
    let tamperOnRetained = false;
    const { reader } = createSyntheticRecordReader({
      onPlan: input => {
        if (tamperOnRetained && input.phase === 'retained') {
          writeFileSync(join(input.root, 'inputs', 'unexpected.txt'), 'tampered');
        }
        return structuredClone(fixture.context);
      },
    });
    const retained = await prepareJobRecordSource({
      root: captureJobRoot(workRoot),
      stateRoot,
      fingerprint: 'fp-tamper',
      request: {
        freeze: { kind: 'producer-held', holdId: 'hold_tamper', record: fixture.record },
        result: fixture.result,
      },
      readRecordPublished: reader,
    });
    tamperOnRetained = true;
    await expect(
      verifyJobRecordSourceFresh({
        retained,
        readRecordPublished: reader,
        phase: 'ask',
      }),
    ).rejects.toMatchObject({ code: 'JOB_SOURCE_UNRETAINABLE' });

    unlinkSync(join(retained.snapshotRoot, 'inputs', 'unexpected.txt'));
    tamperOnRetained = false;
    const fresh = await verifyJobRecordSourceFresh({
      retained,
      readRecordPublished: reader,
      phase: 'ask',
    });
    expect(fresh).toEqual(retained.source);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});
