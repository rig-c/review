import { expect, test } from 'bun:test';
import { applyAnimationOp, checkAnimationEditGate, classifyAnimationTracks, seedCubicCurve } from '../src/animation-ops.ts';
import { sha256 } from './helpers/animation-ops-fixture.ts';

test('generated fixtures verify ease XOR curve (Rule R6), stepped curve vs ease refusal, last-key refusals, read-only track refusals, and duration invariance', () => {
  const generated = JSON.stringify(
    {
      spec: 'rigc-motion/1',
      note: 'generated fixture for all track families and easing transitions',
      easings: {
        quadIn: [0.55, 0.085, 0.68, 0.53],
        quadOut: [0.25, 0.46, 0.45, 0.94],
        sineInOut: [0.445, 0.05, 0.55, 0.95],
      },
      animations: {
        test_clip: {
          duration: 1.0,
          loop: false,
          tracks: [
            {
              bone: 'head',
              property: 'rotate',
              keys: [
                { t: 0, v: [0], ease: 'quadOut' },
                { t: 0.5, v: [15], curve: [0.65, 15, 0.85, 0] },
                { t: 1.0, v: [0] },
              ],
            },
            {
              bone: 'head',
              property: 'inherit',
              keys: [{ t: 0, v: 'noScale' }],
            },
            {
              bone: 'eye_l',
              property: 'translatex',
              keys: [
                { t: 0, derive: { kind: 'turn', degrees: -15, depth: 4 } },
                { t: 1.0, derive: { kind: 'turn', degrees: 15, depth: 4 } },
              ],
            },
            {
              bone: 'hair_0',
              property: 'rotate',
              lag: 0.05,
              keys: [
                { t: 0, v: [0] },
                { t: 1.0, v: [5] },
              ],
            },
            {
              slot: 'mouth',
              property: 'attachment',
              keys: [
                { t: 0, v: 'smile' },
                { t: 0.5, v: 'open' },
              ],
            },
            {
              group: 'brows',
              property: 'translatey',
              keys: [
                { t: 0, v: [0] },
                { t: 1.0, v: [3] },
              ],
            },
            {
              physics: 'hair_phys',
              property: 'wind',
              keys: [
                { t: 0, v: [0] },
                { t: 1.0, v: [2] },
              ],
            },
            {
              path: 'ribbon_path',
              property: 'position',
              keys: [
                { t: 0, v: [0] },
                { t: 1.0, v: [1] },
              ],
            },
            {
              slider: 'head_turn',
              property: 'time',
              keys: [
                { t: 0, v: [0] },
                { t: 1.0, v: [1] },
              ],
            },
          ],
        },
      },
    },
    null,
    2,
  );

  // 1. Gate checks
  expect(checkAnimationEditGate('idle', 'animations.json').code).toBe(
    'ANIMATION_IDLE_GOVERNED_BY_TURN_PAD',
  );
  expect(checkAnimationEditGate('test_clip', null).code).toBe('ANIMATION_SOURCE_MISSING');
  const gate = checkAnimationEditGate('test_clip', 'animations.json', JSON.parse(generated));
  expect(gate.editable).toBe(true);
  expect(gate.note).toContain('generated fixture');

  // 2. Track classification: only track 0 (bone head.rotate) is editable
  const classes = classifyAnimationTracks(JSON.parse(generated), 'test_clip');
  expect(classes).toHaveLength(9);
  expect(classes[0]!.editable).toBe(true);
  for (let i = 1; i < classes.length; i++) {
    expect(classes[i]!.editable).toBe(false);
    expect(classes[i]!.reason).toBeTruthy();
    expect(() =>
      applyAnimationOp(generated, {
        op: 'set_key_time',
        animation: 'test_clip',
        track: i,
        key: 0,
        time: 0.1,
      }),
    ).toThrow('ANIMATION_TRACK_READ_ONLY');
  }

  // 3. Rule R6: ease -> curve -> ease -> revert is byte-identical and never writes both
  const seeded0 = seedCubicCurve(0, [0], 0.5, [15]);
  const toCurve = applyAnimationOp(generated, {
    op: 'set_key_curve',
    animation: 'test_clip',
    track: 0,
    key: 0,
    curve: seeded0,
  });
  const key0AfterCurve = JSON.parse(toCurve.text).animations.test_clip.tracks[0].keys[0];
  expect(key0AfterCurve.ease).toBeUndefined();
  expect(key0AfterCurve.curve).toEqual(seeded0);

  const backToEase = applyAnimationOp(toCurve.text, {
    op: 'set_key_ease',
    animation: 'test_clip',
    track: 0,
    key: 0,
    ease: 'quadOut',
  });
  expect(backToEase.text).toBe(generated);
  expect(sha256(backToEase.text)).toBe(sha256(generated));

  // 3b. ease: "stepped" is refused on set_key_ease and insert_key (use curve: "stepped")
  expect(() =>
    applyAnimationOp(generated, {
      op: 'set_key_ease',
      animation: 'test_clip',
      track: 0,
      key: 0,
      ease: 'stepped',
    }),
  ).toThrow('ANIMATION_EASING_STEPPED_USE_CURVE');
  expect(() =>
    applyAnimationOp(generated, {
      op: 'insert_key',
      animation: 'test_clip',
      track: 0,
      time: 0.25,
      value: [5],
      ease: 'stepped',
    }),
  ).toThrow('ANIMATION_EASING_STEPPED_USE_CURVE');

  // 4. Last-key easing/curve refusals + automatic strip when deleting last key
  expect(() =>
    applyAnimationOp(generated, {
      op: 'set_key_curve',
      animation: 'test_clip',
      track: 0,
      key: 2,
      curve: 'stepped',
    }),
  ).toThrow('ANIMATION_LAST_KEY_CURVE');
  expect(() =>
    applyAnimationOp(generated, {
      op: 'set_key_ease',
      animation: 'test_clip',
      track: 0,
      key: 2,
      ease: 'quadIn',
    }),
  ).toThrow('ANIMATION_LAST_KEY_EASING');

  const afterDeleteLast = applyAnimationOp(generated, {
    op: 'delete_key',
    animation: 'test_clip',
    track: 0,
    key: 2,
  });
  const remainingKeys = JSON.parse(afterDeleteLast.text).animations.test_clip.tracks[0].keys;
  expect(remainingKeys).toHaveLength(2);
  expect(remainingKeys[1].curve).toBeUndefined();
  expect(remainingKeys[1].ease).toBeUndefined();

  // 5. Key order refusals and Ruling U4 (moving last key past duration is allowed in source op without mutating duration)
  expect(() =>
    applyAnimationOp(generated, {
      op: 'set_key_time',
      animation: 'test_clip',
      track: 0,
      key: 1,
      time: 1.0,
    }),
  ).toThrow('ANIMATION_KEY_ORDER');

  const pastDuration = applyAnimationOp(generated, {
    op: 'set_key_time',
    animation: 'test_clip',
    track: 0,
    key: 2,
    time: 1.25,
  });
  const parsedPast = JSON.parse(pastDuration.text).animations.test_clip;
  expect(parsedPast.duration).toBe(1.0);
  expect(parsedPast.tracks[0].keys[2].t).toBe(1.25);
});
