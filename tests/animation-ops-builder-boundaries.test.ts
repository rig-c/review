import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { AnimationOpBuilder } from '../src/animation-ops.ts';

test('invalid group ids cannot strand half a gesture or unwind ungrouped edits', () => {
  const base = readFileSync(new URL('./fixtures/motion/demo.json', import.meta.url), 'utf8');
  const builder = new AnimationOpBuilder(base);
  const edit = (key: number) => builder.apply({
    op: 'set_key_value', animation: 'tilt', track: 0, key, value: [25],
  });
  edit(0);
  const before = builder.text;
  const gesture = () => { edit(1); edit(2); };
  for (const id of [NaN, Infinity, -1, 0, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    expect(() => builder.withUndoGroup(id, gesture)).toThrow('ANIMATION_UNDO_GROUP_INVALID');
    expect(builder.text).toBe(before);
  }
  expect(() => builder.unwindUndoGroup(undefined!)).toThrow('ANIMATION_UNDO_GROUP_INVALID');
  expect(builder.ops).toHaveLength(1);
  const group = builder.beginUndoGroup();
  builder.withUndoGroup(group, gesture);
  expect(builder.ops).toHaveLength(3);
  builder.unwindUndoGroup(group);
  expect(builder.text).toBe(before);
  expect(builder.undo()).toBe(true);
  expect(builder.text).toBe(base);
});
