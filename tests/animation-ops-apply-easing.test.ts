import { expect, test } from 'bun:test';
import { AnimationOpBuilder, applyAnimationOp, draftTrackToInspectionTrack } from '../src/animation-ops.ts';

const target = { animation: 'reach', track: 0 };
const easing = { op: 'set_key_ease', ...target, key: 0, ease: 'arc' } as const;
const rig = { arc: [0, 0, 1, 2] as const };
const start = { t: 0, v: [0] };
const end = { t: 1, v: [2e38] };
const rotation = { bone: 'elbow', property: 'rotate' };
const source = (keys: unknown[], easings = {}) => JSON.stringify({
  spec: 'rigc-motion/1', easings, animations: { reach: { tracks: [{ ...rotation, keys }] } },
});

test('a finite named tuple can overflow the actual projected Float32 handles', () => {
  const projected = draftTrackToInspectionTrack({
    ...rotation, keys: [{ ...start, ease: 'arc' }, end],
  }, undefined, rig);
  expect(projected.keys[0]!.curve).toEqual([0, 0, 1, Infinity]);
  expect(() => applyAnimationOp(source([start, end]), easing, undefined, rig)).toThrow('ANIMATION_NUMBER_NONFINITE');
});

test('an edited endpoint cannot overflow a previously safe named easing or replace prior history', () => {
  const builder = new AnimationOpBuilder(source([start, { t: 1, v: [1] }], rig));
  builder.apply(easing);
  const saved = builder.text;
  expect(() => builder.apply({
    ...target, op: 'set_key_value', key: 1, value: end.v,
  })).toThrow('ANIMATION_NUMBER_NONFINITE');
  expect(builder.text).toBe(saved);
  expect(builder.ops).toEqual([easing]);
});

test('retiming checks X overshoot on non-holds and permits the same tuple on a hold', () => {
  const move = { ...target, op: 'set_key_time', key: 1, time: 2e38 } as const;
  const text = (value: number) => source([{ ...start, ease: 'arc' }, { t: 1, v: [value] }], {
    arc: [2, 0, 1, 1],
  });
  expect(applyAnimationOp(text(0), move).text).toBe(text(0).replace('"t":1', '"t":2e+38'));
  expect(() => applyAnimationOp(text(1), move)).toThrow('ANIMATION_NUMBER_NONFINITE');
});

test('insertion and deletion check the new neighbors of a named segment', () => {
  const mid = { t: 0.5, v: [1] };
  const insert = { ...target, op: 'insert_key', time: mid.t, value: mid.v, ease: 'arc' } as const;
  expect(() => applyAnimationOp(source([start, end], rig), insert)).toThrow('ANIMATION_NUMBER_NONFINITE');
  const joined = source([{ ...start, ease: 'arc' }, mid, end], rig);
  expect(() => applyAnimationOp(joined, { ...target, op: 'delete_key', key: 1 })).toThrow('ANIMATION_NUMBER_NONFINITE');
});

test('a finite local overshoot takes priority over an overflowing fallback', () => {
  const text = source([start, end], { arc: [0, -1, 1, 1.5] });
  expect(applyAnimationOp(text, easing, undefined, rig).text).toBe(text.replace('[0]', '[0],"ease":"arc"'));
});
