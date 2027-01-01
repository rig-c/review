import { expect, test } from 'bun:test';
import { CHANNELS, evaluateBoneLocals, type AnimationInspection } from '../src/animation-inspection.ts';
import { draftTrackToInspectionTrack, overlayDraftOnInspection } from '../src/animation-ops.ts';
import { applyAnimationOps } from './helpers/animation-inspection.ts';
import { sha256 } from './helpers/animation-ops-fixture.ts';
import './animation-ops-core-round-trip.ts';
import './animation-ops-core-curves.ts';
import './animation-ops-core-rules.ts';

test('pending preview adapter projects draft tracks into InspectionTrack for evaluateStoredChannel and evaluateBoneLocals', () => {
  const easings = {
    quadOut: [0.25, 0.46, 0.45, 0.94] as const,
  };
  const baseInspection: AnimationInspection = {
    name: 'wave',
    duration: 1.0,
    bones: [
      { name: 'root' },
      { name: 'arm', parent: 'root', rotation: 10, x: 5, y: -2, scaleX: 1, scaleY: 1 },
    ],
    slots: [],
    tracks: [
      draftTrackToInspectionTrack(
        {
          bone: 'arm',
          property: 'rotate',
          keys: [
            { t: 0, v: [0] },
            { t: 1.0, v: [30] },
          ],
        },
        '/animations/0/bones/0/timelines/0',
        easings,
      ),
    ],
  };

  expect(evaluateBoneLocals(baseInspection, 'arm', 0.5).rotation).toBe(25); // 10 setup + 15 linear

  const draftMotion = JSON.stringify({
    spec: 'rigc-motion/1',
    easings,
    animations: {
      wave: {
        duration: 1.0,
        tracks: [
          {
            bone: 'arm',
            property: 'rotate',
            keys: [
              { t: 0, v: [0], curve: 'stepped' },
              { t: 1.0, v: [30] },
            ],
          },
          {
            bone: 'arm',
            property: 'translate',
            keys: [
              { t: 0, v: [0, 0], ease: 'quadOut' },
              { t: 1.0, v: [20, -10] },
            ],
          },
        ],
      },
    },
  });

  const overlaid = overlayDraftOnInspection(baseInspection, draftMotion);
  expect(overlaid.tracks).toHaveLength(2);
  // Stepped rotation holds 0 at t=0.5 -> setup 10 + 0 = 10
  expect(evaluateBoneLocals(overlaid, 'arm', 0.5).rotation).toBe(10);
  // Ease quadOut on translate is faster than linear at t=0.5 (> 10 on x, < -5 on y)
  const localsMid = evaluateBoneLocals(overlaid, 'arm', 0.5);
  expect(localsMid.x).toBeGreaterThan(5 + 10);
  expect(localsMid.y).toBeLessThan(-2 - 5);
  // Endpoints match exactly
  const localsEnd = evaluateBoneLocals(overlaid, 'arm', 1.0);
  expect(localsEnd.rotation).toBe(40);
  expect(localsEnd.x).toBe(25);
  expect(localsEnd.y).toBe(-12);
  expect(Object.keys(CHANNELS)).toHaveLength(10);
});

test('a number past twelve significant digits survives a retime that does not change it, and retiming back restores the bytes', () => {
  const text = `{
  "spec": "rigc-motion/1",
  "animations": {
    "a": {
      "duration": 3,
      "loop": false,
      "tracks": [
        {
          "bone": "b",
          "property": "rotate",
          "keys": [
            {"t": 0, "v": [0], "curve": [0.2, 0.123456789012345, 0.8, 0.987654321098765]},
            {"t": 1, "v": [1], "curve": [1.5, 1, 2.5, 2]},
            {"t": 3, "v": [2]}
          ]
        }
      ]
    }
  }
}
`;
  const retime = (time: number) => ({ op: 'set_key_time' as const, animation: 'a', track: 0, key: 1, time });
  const moved = applyAnimationOps(text, [retime(2)]).text;
  expect(moved).toContain('0.123456789012345');
  expect(moved).toContain('0.987654321098765');
  expect(sha256(applyAnimationOps(text, [retime(2), retime(1)]).text)).toBe(sha256(text));
});
