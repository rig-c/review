import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { applyAnimationOp, jsonValueSpan, retimeCurveX, translateCurveY } from '../src/animation-ops.ts';
import { applyAnimationOps } from './helpers/animation-inspection.ts';
import { sha256 } from './helpers/animation-ops-fixture.ts';

test('ops touch only their target spans: all bytes outside the edited key/curve span remain untouched', () => {
  const fixture = `{
  "spec": "rigc-motion/1",
  "note": "top-level generator note — must remain untouched",
  "easings": {
    "quadOut": [0.25, 0.46, 0.45, 0.94]
  },
  "animations": {
    "untouched_before": {
      "duration": 1.0,
      "loop": false,
      "tracks": [
        {"bone": "head", "property": "rotate", "keys": [{"t": 0.0, "v": [0.0]}, {"t": 1.0, "v": [5.0]}]}
      ]
    },
    "target_clip": {
      "duration": 1.4,
      "loop": false,
      "note": "clip note with trailing 1.0 formatting",
      "tracks": [
        {
          "bone": "brow_r",
          "property": "translate",
          "keys": [
            {"t": 0, "v": [0.0, 1.0], "curve": [0.0625, 0.0, 0.1875, 4.0, 0.0625, 1.0, 0.1875, 2.0]},
            {"t": 0.25, "v": [4.0, 2.0], "curve": [0.45, 4.0, 0.85, 4.0, 0.45, 2.0, 0.85, 2.0]},
            {"t": 1.05, "v": [4.0, 2.0]}
          ]
        }
      ]
    },
    "untouched_after": {
      "duration": 2.0,
      "loop": true,
      "tracks": [
        {"bone": "neck", "property": "rotate", "keys": [{"t": 0, "v": [0]}, {"t": 2.0, "v": [0]}]}
      ]
    }
  }
}
`;

  // 1. set_key_time on key 1 touches ONLY key 0's cx1/cx2, key 1's t, and key 1's cx1/cx2.
  // Key 0's cy1/cy2 ("0.0", "4.0", "1.0", "2.0") and key 1's v ("[4.0, 2.0]") must not be touched!
  const k0CurveBefore = jsonValueSpan(fixture, [
    'animations',
    'target_clip',
    'tracks',
    0,
    'keys',
    0,
    'curve',
  ])!;
  const k1CurveBefore = jsonValueSpan(fixture, [
    'animations',
    'target_clip',
    'tracks',
    0,
    'keys',
    1,
    'curve',
  ])!;

  const timeRes = applyAnimationOp(fixture, {
    op: 'set_key_time',
    animation: 'target_clip',
    track: 0,
    key: 1,
    time: 0.5,
  });

  const k1CurveAfter = jsonValueSpan(timeRes.text, [
    'animations',
    'target_clip',
    'tracks',
    0,
    'keys',
    1,
    'curve',
  ])!;

  // Prefix before key 0's curve and suffix after key 1's curve are 100% identical
  expect(timeRes.text.slice(0, k0CurveBefore.start)).toBe(fixture.slice(0, k0CurveBefore.start));
  expect(timeRes.text.slice(k1CurveAfter.end)).toBe(fixture.slice(k1CurveBefore.end));
  // Inside key 1, "v": [4.0, 2.0] and cy values "4.0", "2.0" remain untouched with their .0 formatting
  expect(timeRes.text).toContain('"v": [4.0, 2.0]');
  expect(timeRes.text).toContain('0.0, 0.375, 4.0');

  // 2. set_key_value on key 1 channel 0 only touches key 1's v[0], key 1's curve[1] (cy1_0),
  // and key 0's curve[3] (cy2_0). Channel 1 (v[1] = 2.0 and curve indices 4..7) is untouched!
  const valRes = applyAnimationOp(fixture, {
    op: 'set_key_value',
    animation: 'target_clip',
    track: 0,
    key: 1,
    channel: 0,
    value: 7.5,
  });
  expect(valRes.changedSpans).toHaveLength(3); // k0.curve[3], k1.v[0], k1.curve[1]
  const parsedAfterVal = JSON.parse(valRes.text);
  const editedKeys = parsedAfterVal.animations.target_clip.tracks[0].keys;
  expect(editedKeys[0].curve).toEqual([0.0625, 0, 0.1875, 7.5, 0.0625, 1, 0.1875, 2]);
  expect(editedKeys[1].v).toEqual([7.5, 2]);
  expect(editedKeys[1].curve).toEqual([0.45, 7.5, 0.85, 4, 0.45, 2, 0.85, 2]);
});

test('the two curve laws are independent, clamp-free, and commute under composition', () => {
  // Law 1: identity when endpoints do not move, and no clamp when control points overshoot [t0, t1]
  const overshootCurve = [-0.05, 10, 0.35, -20, 0.02, 5, 0.28, 15];
  expect(retimeCurveX(overshootCurve, 2, 0, 0.25, 0, 0.25)).toEqual(overshootCurve);

  const retimed = retimeCurveX(overshootCurve, 2, 0, 0.25, 0.1, 0.6);
  // u1_0 = -0.05 / 0.25 = -0.2 -> 0.1 + (-0.2)*0.5 = 0 (unclamped relative to [0.1, 0.6])
  // u2_0 = 0.35 / 0.25 = 1.4 -> 0.1 + 1.4*0.5 = 0.8 (> 0.6, unclamped!)
  expect(retimed[0]).toBe(0);
  expect(retimed[2]).toBe(0.8);
  // cy values are untouched
  expect(retimed[1]).toBe(10);
  expect(retimed[3]).toBe(-20);
  expect(retimed[5]).toBe(5);
  expect(retimed[7]).toBe(15);

  const restored = retimeCurveX(retimed, 2, 0.1, 0.6, 0, 0.25);
  expect(restored).toEqual(overshootCurve);

  // Law 2: outgoing shifts only cy1 (4*c + 1), incoming shifts only cy2 (4*c + 3); cx untouched
  const outShifted = translateCurveY(overshootCurve, 2, 'outgoing', [3.5, -1.5]);
  expect(outShifted).toEqual([-0.05, 13.5, 0.35, -20, 0.02, 3.5, 0.28, 15]);
  const inShifted = translateCurveY(overshootCurve, 2, 'incoming', [3.5, -1.5]);
  expect(inShifted).toEqual([-0.05, 10, 0.35, -16.5, 0.02, 5, 0.28, 13.5]);

  // Commutativity of Law 1 (set_key_time) and Law 2 (set_key_value) on demo.json
  const baseText = readFileSync(new URL('./fixtures/motion/demo.json', import.meta.url), 'utf8');
  const animName = 'smile';

  const timeOp = {
    op: 'set_key_time' as const,
    animation: animName,
    track: 0,
    key: 1,
    time: 0.21,
  };
  const valueOp = {
    op: 'set_key_value' as const,
    animation: animName,
    track: 0,
    key: 1,
    channel: 0,
    value: 12.75,
  };

  const timeThenValue = applyAnimationOps(baseText, [timeOp, valueOp]);
  const valueThenTime = applyAnimationOps(baseText, [valueOp, timeOp]);
  expect(timeThenValue.text).toBe(valueThenTime.text);
  expect(sha256(timeThenValue.text)).toBe(sha256(valueThenTime.text));
});
