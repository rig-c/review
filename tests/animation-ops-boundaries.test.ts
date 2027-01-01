import { expect, test } from 'bun:test';
import { AnimationOpBuilder, animationOpsText, applyAnimationOp, parseAnimationSourceOp } from '../src/animation-ops.ts';
import { insert, middle, refuses, rotation, set, source } from './animation-ops-audit-fixture.ts';

function incomingCurve(cy2: number): string {
  const first = { ...rotation.keys[0], curve: [0.1, 1, 0.4, cy2] };
  return source([{ ...rotation, keys: [first, ...rotation.keys.slice(1)] }]);
}

test('a plain insertion in a pose group replays as one insert even beside an incoming cubic', () => {
  const text = incomingCurve(3);
  const add = insert(0.25);
  const edit = set(10);
  const builder = new AnimationOpBuilder(text);
  builder.withUndoGroup(builder.beginUndoGroup(), () => {
    builder.apply(add);
    builder.apply(edit);
  });
  expect(builder.ops).toEqual([{ ...add, value: edit.value }]);
  expect(builder.text).toContain('"curve":[0.05,1,0.2,3]');
  const wire = JSON.parse(animationOpsText(builder.ops)) as unknown[];
  const replay = wire.reduce<string>((draft, op) => applyAnimationOp(draft, parseAnimationSourceOp(op), text).text, text);
  expect(replay).toBe(builder.text);
  expect(builder.undo()).toBe(true);
  expect(builder.text).toBe(text);
});

test('a separate value edit refuses incoming Float32 handle overflow and retains the insert', () => {
  const text = incomingCurve(3e38);
  const builder = new AnimationOpBuilder(text);
  builder.apply(insert(0.25));
  refuses(builder, () => builder.apply(set(2e38)), 'ANIMATION_NUMBER_NONFINITE');
  expect(builder.undo()).toBe(true);
  expect(builder.text).toBe(text);
});

test('insert coalescing cannot turn a string key index into a valid value edit', () => {
  const text = source();
  const add = insert(0.25);
  const wire = { ...set(10), key: '1' };
  expect(() => parseAnimationSourceOp(wire)).toThrow('op.key: expected non-negative integer');
  const invalid = wire as unknown as ReturnType<typeof set>;
  const builder = new AnimationOpBuilder(text);
  builder.withUndoGroup(builder.beginUndoGroup(), () => {
    builder.apply(add);
    refuses(builder, () => builder.apply(invalid), 'ANIMATION_KEY_OUT_OF_RANGE');
  });
  expect(builder.ops).toEqual([add]);
  expect(builder.text).toBe(applyAnimationOp(text, add, text).text);
});

test('selection replay deduplicates pairs and retains the exact gesture on refusal', () => {
  const text = source([rotation, { ...rotation, bone: 'tip' }]);
  const builder = new AnimationOpBuilder(text);
  const pair = [middle, { track: 1, key: 1 }];
  builder.moveSelection('turn', [...pair, middle], 0.125);
  expect(builder.ops).toHaveLength(2);
  for (const [delta, reason] of [[NaN, 'ANIMATION_KEY_TIME_INVALID'], [1e39, 'ANIMATION_NUMBER_NONFINITE']] as const) {
    refuses(builder, () => builder.moveSelection('turn', pair, delta), reason);
  }
  const stale = [...pair, { track: 1, key: 3 }];
  refuses(builder, () => builder.moveSelection('turn', stale, -0.125), 'ANIMATION_KEY_OUT_OF_RANGE');
  refuses(builder, () => builder.deleteSelection('turn', stale), 'ANIMATION_KEY_OUT_OF_RANGE');
  builder.moveSelection('turn', [...pair].reverse(), -0.125);
  expect(builder.ops).toEqual([]);
  expect(builder.text).toBe(text);
});
