import { expect, test } from 'bun:test';
import { AnimationOpBuilder, applyAnimationOp, checkAnimationEditGate, classifyAnimationTracks } from '../src/animation-ops.ts';

const first = { t: 0, v: [0] };
const last = { t: 1, v: [1] };
const track = { bone: 'arm', property: 'rotate', keys: [first, last] };
const motion = (tracks: unknown[], name = 'wave') => ({
  spec: 'rigc-motion/1', animations: { [name]: { tracks } },
});

test('missing or inherited track rows keep their index but grant no edit', () => {
  const tracks = new Array<unknown>(3);
  tracks[2] = track;
  Object.setPrototypeOf(tracks, [track]);
  const rows = classifyAnimationTracks(motion(tracks), 'wave');
  expect(rows.map(row => [row.trackIndex, row.editable])).toEqual([[0, false], [1, false], [2, true]]);
});

test('a sparse key list cannot borrow a key from its prototype', () => {
  const keys = new Array<unknown>(2);
  keys[1] = last;
  const doc = motion([{ ...track, keys }, track]);
  const editable = () => classifyAnimationTracks(doc, 'wave').map(row => row.editable);
  expect(editable()).toEqual([false, true]);
  Object.setPrototypeOf(keys, [first]);
  expect(editable()).toEqual([false, true]);
});

test('the gate refuses sparse handle groups and sparse channel arrays', () => {
  for (const field of [{ curve: new Array<number>(4) }, { v: new Array<number>(1) }]) {
    const doc = motion([{ ...track, keys: [{ ...first, ...field }, last] }]);
    expect(classifyAnimationTracks(doc, 'wave')[0]!.editable).toBe(false);
  }
});

for (const [kind, code, keys] of [
  ['overflowing time', 'ANIMATION_KEY_TIME_INVALID', [first, { ...last, t: 1e39 }]],
  ['negative time', 'ANIMATION_KEY_TIME_INVALID', [{ ...first, t: -1 }, last]],
  ['colliding times', 'ANIMATION_KEY_ORDER', [first, last, { t: 1.00000001, v: [2] }]],
  ['ambiguous easing', 'ANIMATION_KEY_EASING_AND_CURVE', [{ ...first, ease: 'stepped', curve: 'stepped' }, last]],
  ['overflowing handle', 'ANIMATION_CURVE_INVALID', [{ ...first, curve: [0, 0, 1, 1e39] }, last]],
] as const) {
  test(`${kind} reaches the specific Apply refusal without blocking valid siblings`, () => {
    const doc = motion([{ ...track, keys }, track]);
    const text = JSON.stringify(doc);
    const edit = { op: 'set_key_value', animation: 'wave', track: 0, key: 1, value: [2] } as const;
    expect(() => applyAnimationOp(text, edit)).toThrow(code);
    // Stage adds ANIMATION_TRACK_READ_ONLY to a locked row before attempting either axis.
    // Keep source errors at Apply so their existing specific refusals survive that path.
    expect(classifyAnimationTracks(doc, 'wave').map(row => row.editable)).toEqual([true, true]);
    const changed = { ...track, keys: [first, { ...last, v: [2] }] };
    expect(applyAnimationOp(text, { ...edit, track: 1 }).text).toBe(
      JSON.stringify(motion([{ ...track, keys }, changed])),
    );
  });
}

test('a duplicate second axis retains the stage refusal and undoes the first axis', () => {
  const tracks = ['translatex', 'translatey'].map(property => ({ ...track, property }));
  tracks[1]!.keys = [first, { ...last, t: 0 }];
  const doc = motion(tracks);
  const builder = new AnimationOpBuilder(JSON.stringify(doc));
  const rows = classifyAnimationTracks(doc, 'wave');
  expect(rows.every(row => row.editable)).toBe(true);
  expect(() => builder.withUndoGroup(builder.beginUndoGroup(), () => {
    for (const row of rows) {
      builder.apply({ op: 'set_key_value', animation: 'wave', track: row.trackIndex, key: 1, value: [8] });
    }
  })).toThrow(/^ANIMATION_KEY_ORDER: invalid segment \[0, 0\]$/);
  expect(builder.text).toBe(builder.baseText);
  expect(builder.ops).toEqual([]);
});

test('only own animation and easing declarations may shadow Object members', () => {
  for (const name of ['__proto__', 'constructor']) {
    const doc = motion([track], name);
    const use = { op: 'set_key_ease', animation: name, track: 0, key: 0, ease: name } as const;
    expect(checkAnimationEditGate(name, 'motion.json', doc).editable).toBe(true);
    const local = { ...doc, easings: { [name]: [0, 0, 1, 1] } };
    expect(applyAnimationOp(JSON.stringify(local), use).text).toContain(`"ease":"${name}"`);
    expect(() => applyAnimationOp(JSON.stringify(doc), use)).toThrow('ANIMATION_EASING_UNKNOWN');
    const malformed = { ...doc, easings: { [name]: null } };
    expect(() => applyAnimationOp(JSON.stringify(malformed), use, undefined, {
      [name]: [0, 0, 1, 1],
    })).toThrow('ANIMATION_EASING_UNKNOWN');
  }
});
