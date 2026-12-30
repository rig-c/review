import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { AnimationOpBuilder } from '../src/animation-ops.ts';

test.each(['constructor', '__proto__', 'toString'])('a failed gesture targeting inherited %s rolls back only its own edits', animation => {
  const source = readFileSync(new URL('./fixtures/motion/demo.json', import.meta.url), 'utf8');
  const builder = new AnimationOpBuilder(source);
  const edit = { op: 'set_key_value', animation: 'tilt', track: 0, key: 0, value: [10] } as const;
  builder.apply({ ...edit, value: [10] });
  const before = builder.text;
  const ops = builder.ops;
  expect(() => builder.withUndoGroup(builder.beginUndoGroup(), () => {
    builder.apply({ ...edit, value: [20] });
    expect(builder.text).not.toBe(before);
    builder.apply({ ...edit, animation, value: [30] });
  })).toThrow('ANIMATION_NOT_IN_SOURCE');
  expect(builder.text).toBe(before);
  expect(builder.ops).toEqual(ops);
  expect(builder.undo()).toBe(true);
  expect(builder.text).toBe(source);
});
