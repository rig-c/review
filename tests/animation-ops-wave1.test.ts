import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import {
  AnimationOpBuilder,
  MAX_ANIMATION_OPS,
  MOTION_SPEC_VERSION,
  animationOpsText,
  applyAnimationOp,
  checkAnimationEditGate,
  classifyAnimationTracks,
  cleanMotionNumber,
  compiledKeyTime,
  draftTrackToInspectionTrack,
  findBoneConstraint,
  jsonValueSpan,
  overlayDraftOnInspection,
  parseAnimationSourceOp,
  retimeCurveX,
  seedCubicCurve,
  translateCurveY,
} from '../src/animation-ops.ts';
import {
  checkSelectionIndices,
  checkUndoGroup,
  nextAvailableUndoGroupId,
} from '../src/animation-ops-builder-coalesce.ts';
import { insert, middle, refuses, rotation, set, source } from './animation-ops-audit-fixture.ts';

const translateTrack = {
  bone: 'head',
  property: 'translate',
  keys: [
    { t: 0, v: [1, 2] },
    { t: 0.5, v: [3, 4] },
    { t: 1, v: [5, 6] },
  ],
};

test('selection index validation refuses negative, fractional, non-finite, and non-numeric track and key indices', () => {
  const builder = new AnimationOpBuilder(source());
  builder.apply(set(7));
  const badValues: unknown[] = [-1, 0.5, NaN, Infinity, -Infinity, '0', null, undefined];
  for (const bad of badValues) {
    refuses(
      builder,
      () => builder.moveSelection('turn', [{ track: bad as number, key: 0 }], 0.125),
      'ANIMATION_TRACK_OUT_OF_RANGE',
    );
    refuses(
      builder,
      () => builder.deleteSelection('turn', [{ track: bad as number, key: 0 }]),
      'ANIMATION_TRACK_OUT_OF_RANGE',
    );
    refuses(
      builder,
      () => builder.moveSelection('turn', [{ track: 0, key: bad as number }], 0.125),
      'ANIMATION_KEY_OUT_OF_RANGE',
    );
    refuses(
      builder,
      () => builder.deleteSelection('turn', [{ track: 0, key: bad as number }]),
      'ANIMATION_KEY_OUT_OF_RANGE',
    );
  }
  expect(() => checkSelectionIndices([{ track: -0, key: -0 }])).not.toThrow();
  expect(builder.moveSelection('turn', [{ track: -0, key: -0 }], -0)).toEqual({
    text: builder.text,
    changedSpans: [],
  });
});

test('undo group allocation skips active and history ids and refuses safe-integer overflow', () => {
  const builder = new AnimationOpBuilder(source());
  builder.withUndoGroup(1, () => {
    expect(builder.beginUndoGroup()).toBe(2);
    builder.apply(set(10));
  });
  expect(builder.beginUndoGroup()).toBe(3);

  const g4 = builder.beginUndoGroup();
  builder.withUndoGroup(g4, () => {
    builder.apply({ ...set(20), key: 2 });
  });
  const afterG4 = builder.text;
  builder.withUndoGroup(1, () => {
    builder.apply({ ...set(30), key: 0 });
  });
  // Unwinding group 1 stops at group 4 and leaves the earlier group 1 untouched.
  builder.unwindUndoGroup(1);
  expect(builder.text).toBe(afterG4);
  expect(builder.ops).toHaveLength(2);

  expect(() => nextAvailableUndoGroupId(Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER, [])).toThrow(
    'ANIMATION_UNDO_GROUP_INVALID',
  );
  expect(() => checkUndoGroup(-0)).toThrow('ANIMATION_UNDO_GROUP_INVALID');
});

test('insert coalescing refuses invalid channel, non-finite values, sparse arrays, and prototype key names', () => {
  const text = source();
  const add = insert(0.25);
  const builder = new AnimationOpBuilder(text);
  const g = builder.beginUndoGroup();
  builder.withUndoGroup(g, () => {
    builder.apply(add);
    const insertedText = builder.text;
    const sparse = new Array<number>(1);
    for (const bad of [
      { ...set(10), channel: -1, value: 10 },
      { ...set(10), channel: 1, value: 10 },
      { ...set(10), channel: 0.5, value: 10 },
      { ...set(10), channel: 0, value: NaN },
      { ...set(10), channel: 0, value: Infinity },
      { ...set(10), channel: 0, value: 1e39 },
      { ...set(10), value: sparse },
      { ...set(10), value: [NaN] },
      { ...set(10), value: [1, 2] },
    ]) {
      expect(() => builder.apply(bad as unknown as ReturnType<typeof set>)).toThrow('ANIMATION_VALUE_INVALID');
      expect(builder.text).toBe(insertedText);
      expect(builder.ops).toEqual([add]);
    }
    expect(() => builder.apply({ ...set(10), key: 'toString' as unknown as number })).toThrow(
      'ANIMATION_KEY_OUT_OF_RANGE',
    );
    expect(builder.text).toBe(insertedText);
  });

  // Negative zero in coalesced insert value serializes as 0.
  const b2 = new AnimationOpBuilder(text);
  b2.withUndoGroup(b2.beginUndoGroup(), () => {
    b2.apply(add);
    b2.apply(set(-0));
  });
  expect(b2.text).toContain('{"t":0.25,"v":[0]}');
});

test('multi-channel set_key_value edits coalesce inside one group and stay isolated across groups', () => {
  const text = source([translateTrack]);
  const builder = new AnimationOpBuilder(text);
  const g1 = builder.beginUndoGroup();
  builder.withUndoGroup(g1, () => {
    builder.apply({ op: 'set_key_value', animation: 'turn', track: 0, key: 1, channel: 0, value: 11 });
    builder.apply({ op: 'set_key_value', animation: 'turn', track: 0, key: 1, channel: 1, value: 22 });
  });
  expect(builder.ops).toEqual([
    { op: 'set_key_value', animation: 'turn', track: 0, key: 1, value: [11, 22] },
  ]);
  const afterG1 = builder.text;
  const g2 = builder.beginUndoGroup();
  builder.withUndoGroup(g2, () => {
    builder.apply({ op: 'set_key_value', animation: 'turn', track: 0, key: 1, channel: 0, value: 33 });
  });
  expect(builder.ops).toHaveLength(2);
  expect(builder.undo()).toBe(true);
  expect(builder.text).toBe(afterG1);

  const wire = JSON.parse(animationOpsText(builder.ops)) as unknown[];
  const replay = wire.reduce<string>(
    (draft, op) => applyAnimationOp(draft, parseAnimationSourceOp(op), text).text,
    text,
  );
  expect(replay).toBe(afterG1);
});

test('selection moves refuse non-finite deltas, negative times, collisions, and overflow without partial state', () => {
  const text = source([rotation, { ...rotation, bone: 'tip' }]);
  const builder = new AnimationOpBuilder(text);
  builder.apply(set(9));
  const pair = [middle, { track: 1, key: 1 }];

  for (const delta of [NaN, Infinity, -Infinity]) {
    refuses(builder, () => builder.moveSelection('turn', pair, delta), 'ANIMATION_KEY_TIME_INVALID');
  }
  refuses(builder, () => builder.moveSelection('turn', [{ track: 0, key: 0 }], -0.1), 'ANIMATION_KEY_TIME_INVALID');
  refuses(builder, () => builder.moveSelection('turn', [{ track: 0, key: 1 }], 0.5), 'ANIMATION_KEY_ORDER');
  refuses(builder, () => builder.moveSelection('turn', pair, 1e39), 'ANIMATION_NUMBER_NONFINITE');
  refuses(
    builder,
    () => builder.deleteSelection('turn', [{ track: 0, key: 0 }, { track: 0, key: 1 }, { track: 0, key: 2 }]),
    'ANIMATION_TRACK_MIN_KEYS',
  );
  expect(builder.ops).toEqual([set(9)]);
});

test('moveSelection coalescing at MAX_ANIMATION_OPS succeeds without exceeding the cap', () => {
  const text = source([rotation, { ...rotation, bone: 'tip' }]);
  const builder = new AnimationOpBuilder(text);
  for (let i = 0; i < MAX_ANIMATION_OPS - 2; i++) {
    builder.apply({ ...set(i + 10), track: i % 2 });
  }
  const pair = [middle, { track: 1, key: 1 }];
  builder.moveSelection('turn', pair, 0.05);
  expect(builder.ops).toHaveLength(MAX_ANIMATION_OPS);
  builder.moveSelection('turn', pair, 0.05);
  expect(builder.ops).toHaveLength(MAX_ANIMATION_OPS);
  expect(builder.text).toContain('"t":0.6');
});

test('wave 1 keeps exported symbols intact and helper module acyclic', () => {
  expect(MOTION_SPEC_VERSION).toBe('rigc-motion/1');
  expect(typeof applyAnimationOp).toBe('function');
  expect(typeof cleanMotionNumber).toBe('function');
  expect(typeof compiledKeyTime).toBe('function');
  expect(typeof retimeCurveX).toBe('function');
  expect(typeof seedCubicCurve).toBe('function');
  expect(typeof translateCurveY).toBe('function');
  expect(typeof checkAnimationEditGate).toBe('function');
  expect(typeof classifyAnimationTracks).toBe('function');
  expect(typeof findBoneConstraint).toBe('function');
  expect(typeof draftTrackToInspectionTrack).toBe('function');
  expect(typeof overlayDraftOnInspection).toBe('function');
  expect(typeof animationOpsText).toBe('function');
  expect(typeof parseAnimationSourceOp).toBe('function');
  expect(typeof jsonValueSpan).toBe('function');

  const helperSrc = readFileSync(new URL('../src/animation-ops-builder-coalesce.ts', import.meta.url), 'utf8');
  expect(helperSrc).not.toContain('./animation-ops.ts');
});
