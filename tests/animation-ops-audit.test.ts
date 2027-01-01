import { expect, test } from 'bun:test';
import {
  AnimationOpBuilder, applyAnimationOp, compiledKeyTime, draftTrackToInspectionTrack,
  findBoneConstraint, overlayDraftOnInspection, type AnimationSourceOp,
} from '../src/animation-ops.ts';
import { base, ease, insert, malformed, middle, move, refuses, rotation, set, shape, source } from './animation-ops-audit-fixture.ts';
import { registerAnimationHistoryAndRecords } from './animation-ops-audit-history.ts';

test('time bounds reject reversal, equality, negative and duplicate inserts but U4 leaves duration to Apply', () => {
  const b = new AnimationOpBuilder(base);
  for (const time of [0, 1, 1.25]) refuses(b, () => b.apply(move(time)), 'ANIMATION_KEY_ORDER');
  for (const op of [move(-0.1), insert(-0.1)]) {
    refuses(b, () => b.apply(op), 'ANIMATION_KEY_TIME_INVALID');
  }
  refuses(b, () => b.apply(insert(0.5)), 'ANIMATION_KEY_DUPLICATE_TIME');
  b.apply({ ...move(1.25), key: 2 });
  expect(b.text).toBe(base.replace('"t":1,', '"t":1.25,'));
  b.apply(insert(1.5));
  expect(b.text).toContain('"duration":1,');
  expect(b.text).toContain('{"t":1.5,"v":[4]}');
});

for (const times of [[0, 0.75, 0.5], [0, 0.5, 0.5], [-0.25, 0.5, 1]]) {
  test(`an unrelated value edit cannot carry invalid source times ${times} through Apply`, () => {
    const keys = times.map(t => ({ t, v: [1] }));
    const b = new AnimationOpBuilder(source([{ ...rotation, keys }]));
    refuses(b, () => b.apply(set(7)), times[0]! < 0 ? 'ANIMATION_KEY_TIME_INVALID' : 'ANIMATION_KEY_ORDER');
  });
}

test('sub-grid times distinct in Float32 survive preview even inside the old 1/360000 s snap band', () => {
  const t = 0.50000025;
  const edited = applyAnimationOp(base, insert(t));
  const projected = overlayDraftOnInspection({
    name: 'turn', duration: 1, bones: [{ name: 'root' }], slots: [], tracks: [],
  }, edited.text);
  expect(projected.tracks[0]!.keys.map(k => k.time)).toEqual([0, 0.5, 0.5 + 2 ** -22, 1]);
  // A shortest Float32 name can round up. An off-grid fraction must not fire late.
  expect(compiledKeyTime(0.2)).toBe(Math.fround(0.2));
  expect(compiledKeyTime(1897.4062)).toBe(Math.fround(1897.4062));
  expect(compiledKeyTime(1 / 6)).toBe(0.1666666567325592);
});

test('inserting just after an editor decimal cannot reverse the two stored times', () => {
  const b = new AnimationOpBuilder(base.replace('"t":0.5', '"t":0.2'));
  refuses(b, () => b.apply(insert(0.200000001)), 'ANIMATION_KEY_ORDER');
});

test('a genuine stored-time collision refuses insert, retime and selection without dropping prior edits', () => {
  const t = 0.50000001;
  expect(Math.fround(t)).toBe(0.5);
  const b = new AnimationOpBuilder(base);
  b.apply(set(8));
  refuses(b, () => b.apply(insert(t)), 'ANIMATION_KEY_DUPLICATE_TIME');
  refuses(b, () => b.apply({ ...move(t), key: 2 }), 'ANIMATION_KEY_ORDER');
  refuses(b, () => b.moveSelection('turn', [{ track: 0, key: 2 }], t - 1), 'ANIMATION_KEY_ORDER');
  expect(b.undo()).toBe(true);
  expect(b.text).toBe(base);
});

for (const n of [NaN, Infinity, -Infinity, 1e39]) {
  test(`time, scalar, vector and cubic edits refuse ${n} before preview or serialization`, () => {
    const b = new AnimationOpBuilder(base);
    const curve = [0.1, 3, 0.4, n];
    const cases: [AnimationSourceOp, string][] = [
      [{ ...move(n), key: 2 }, 'ANIMATION_KEY_TIME_INVALID'],
      [insert(n), 'ANIMATION_KEY_TIME_INVALID'],
      [set(n), 'ANIMATION_VALUE_INVALID'],
      [{ ...set(0), channel: 0, value: n }, 'ANIMATION_VALUE_INVALID'],
      [{ ...insert(0.25), value: [n] }, 'ANIMATION_VALUE_INVALID'],
      [{ ...shape, curve }, 'ANIMATION_CURVE_INVALID'],
      [{ ...insert(0.25), curve }, 'ANIMATION_CURVE_INVALID'],
    ];
    for (const [op, code] of cases) {
      refuses(b, () => b.apply(op), code);
      malformed(op);
    }
  });
}

test('new signed zeros serialize as zero while unrelated authored -0 literals survive', () => {
  const b = new AnimationOpBuilder(base.replace('"t":0,', '"t":0.125,').replace('[3]', '[-0]'));
  b.apply({ ...move(-0), key: 0 });
  b.apply(set(-0));
  b.apply({ ...shape, curve: [-0, -0, 0.25, -0] });
  expect(b.text).toBe(base.replace('[3]', '[-0]').replace('[2]', '[0]')
    .replace('[1]', '[1],"curve":[0,0,0.25,0]'));
  refuses(b, () => b.apply(insert(-0)), 'ANIMATION_KEY_DUPLICATE_TIME');
});

test('a value typed back verbatim beyond twelve digits must not move the incoming zero handle', () => {
  const precise = 1.123456789012345;
  const text = base.replace('[2]', `[${precise}]`).replace('[1]', '[1],"curve":[0.1,1,0.4,0]');
  const b = new AnimationOpBuilder(text);
  expect(b.apply(set(precise))).toEqual({ text, changedSpans: [] });
  expect(b.ops).toHaveLength(0);
  b.apply(set(9));
  b.apply(set(precise));
  expect(b.text).toBe(text);
  expect(b.dirty).toBe(false);
});

test('setting an authored time verbatim must not retime an overshooting X handle by a rounding residue', () => {
  const time = 0.123456789012345;
  const text = base.replace('"t":0.5,"v":[2]', `"t":${time},"v":[2],"curve":[0,2,0.75,3]`);
  expect(applyAnimationOp(text, move(time))).toEqual({ text, changedSpans: [] });
});

test('decimal cleanup must not cross a Float32 midpoint in edited channels or raw handles', () => {
  const v = 1 + 2 ** -24 + 1e-13;
  const upper = 1 + 2 ** -23;
  expect(Math.fround(v)).toBe(upper);
  const b = new AnimationOpBuilder(base);
  b.apply(set(v));
  b.apply({ ...shape, curve: [0.1, v, 0.3, 0] });
  const doc = JSON.parse(b.text) as { animations: { turn: { tracks: [typeof rotation] } } };
  const keys = draftTrackToInspectionTrack(doc.animations.turn.tracks[0]).keys;
  expect(keys[1]!.value).toBe(upper);
  expect(keys[0]!.curve).toEqual([Math.fround(0.1), upper, Math.fround(0.3), 0]);
});

test('two representable endpoints cannot translate a cubic handle to Infinity in preview', () => {
  const text = base.replace('[1]', '[1],"curve":[0.1,1,0.4,3e38]');
  const b = new AnimationOpBuilder(text);
  expect(Number.isFinite(Math.fround(3e38))).toBe(true);
  refuses(b, () => b.apply(set(2e38)), 'ANIMATION_NUMBER_NONFINITE');
});

test('collapsed, inverted and outside X handles and finite easing overshoot are not clamped', () => {
  for (const curve of [[0, 0, 0, 0], [0.4, 8, 0.1, -3], [-1, 2, 3, 4]]) {
    const edited = applyAnimationOp(base, { ...shape, curve });
    expect(edited.text).toBe(base.replace('[1]', `[1],"curve":${JSON.stringify(curve)}`));
  }
  const text = source([rotation], { arc: [0, -2, 1, 3] });
  const named = applyAnimationOp(text, ease).text;
  expect(named).toContain('"ease":"arc"');
  const stepped = applyAnimationOp(named, { ...shape, curve: 'stepped' }).text;
  expect(stepped).toBe(text.replace('[1]', '[1],"curve":"stepped"'));
  expect(applyAnimationOp(stepped, ease).text).toBe(named);
});

for (const arc of [[0, 0, 1], [0, 0, 1, 1, 2], [0, null, 1, 1], ['0', 0, 1, 1]]) {
  test(`invalid local ease ${JSON.stringify(arc)} cannot shadow a valid fallback on set or insert`, () => {
    const b = new AnimationOpBuilder(source([rotation], { arc }), { arc: [0, 0, 1, 1] });
    for (const op of [ease, { ...insert(0.25), ease: 'arc' }]) {
      refuses(b, () => b.apply(op), 'ANIMATION_EASING_UNKNOWN');
    }
  });
}

test('a nonfinite rig easing cannot produce a pending curve when the local table has no entry', () => {
  const b = new AnimationOpBuilder(base, { arc: [0, 0, 1, Infinity] });
  refuses(b, () => b.apply(ease), 'ANIMATION_EASING_UNKNOWN');
  const local = source([rotation], { arc: [0, 0, 1, 1] });
  expect(applyAnimationOp(local, ease, undefined, b.fallbackEasings).text).toContain('"ease":"arc"');
});

test('R6 and last-key guards apply even when the other field or curve is stepped', () => {
  const b = new AnimationOpBuilder(base, { arc: [0, 0, 1, 1] });
  for (const curve of ['stepped', [0.3, 1, 0.4, 2]] as const) {
    refuses(b, () => b.apply({ ...insert(0.25), ease: 'arc', curve }), 'ANIMATION_KEY_EASING_AND_CURVE');
    refuses(b, () => b.apply({ ...shape, key: 2, curve }), 'ANIMATION_LAST_KEY_CURVE');
  }
  refuses(b, () => b.apply({ ...ease, key: 2 }), 'ANIMATION_LAST_KEY_EASING');
  refuses(b, () => b.apply({ ...ease, ease: 'stepped' }), 'ANIMATION_EASING_STEPPED_USE_CURVE');
  refuses(b, () => b.apply({ ...shape, curve: [0, 1, 2] }), 'ANIMATION_CURVE_INVALID');
});

test('malformed source R6 cannot silently prefer the raw curve during an unrelated retime', () => {
  const text = base.replace('[1]', '[1],"ease":"arc","curve":"stepped"');
  const b = new AnimationOpBuilder(text, { arc: [0, 0, 1, 1] });
  refuses(b, () => b.apply(move(0.75)), 'ANIMATION_KEY_EASING_AND_CURVE');
});

test('decoded duplicate members cannot direct a span edit to the shadowed value', () => {
  const shadow = base.replace('"v":[2]', '"v":[9],"\\u0076":[2]');
  const unambiguous = base.replace('"v":[2]', '"\\u0076":[2]');
  expect(applyAnimationOp(unambiguous, set(7)).text).toBe(unambiguous.replace('[2]', '[7]'));
  expect(() => applyAnimationOp(shadow, set(7))).toThrow('ANIMATION_JSON_PARSE');
});

test('malformed motion JSON reports the animation parse boundary', () => {
  expect(() => applyAnimationOp(base.slice(0, -1), set(7))).toThrow('ANIMATION_JSON_PARSE');
});

test('orphaned offsets, slot, constraint and missing-target rows cannot be reached through a bone edit', () => {
  const tracks = [
    rotation,
    { slot: 'absent', property: 'alpha', keys: rotation.keys },
    { physics: 'absent', property: 'wind', keys: rotation.keys },
    { path: 'absent', property: 'position', keys: rotation.keys },
    { property: 'rotate', keys: rotation.keys },
    { ...rotation, bone: 'tip', lag: 0 },
    { ...rotation, bone: 'end', stagger: 0.25 },
    { slider: 'dial', property: 'time', keys: rotation.keys },
  ];
  const text = source(tracks, {}, {
    drawOrder: [{ t: 0, offsets: [{ slot: 'absent', offset: -37 }] }],
    ik: [{ constraint: 'absent', keys: [{ t: 0, mix: 1 }] }],
  });
  const b = new AnimationOpBuilder(text);
  b.apply(set(8));
  // The op has no slot catalog. Unrelated malformed producer data must remain byte-identical.
  expect(b.text).toBe(text.replace('"v":[2]', '"v":[8]'));
  refuses(b, () => b.apply({ ...set(7), track: tracks.length }), 'ANIMATION_TRACK_OUT_OF_RANGE');
  refuses(b, () => b.apply({ ...set(7), animation: 'absent' }), 'ANIMATION_NOT_IN_SOURCE');
  for (let track = 1; track < tracks.length; track++) {
    const mixed = [middle, { track, key: 1 }];
    refuses(b, () => b.apply({ ...set(7), track }), 'ANIMATION_TRACK_READ_ONLY');
    refuses(b, () => b.moveSelection('turn', mixed, 0.1), 'ANIMATION_TRACK_READ_ONLY');
    refuses(b, () => b.deleteSelection('turn', mixed), 'ANIMATION_TRACK_READ_ONLY');
  }
  expect(b.undo()).toBe(true);
  expect(b.text).toBe(text);
});

test('empty bone names cannot masquerade as an editable one-channel track', () => {
  const text = source([{ ...rotation, bone: '' }]);
  expect(() => applyAnimationOp(text, set(7))).toThrow('ANIMATION_TRACK_READ_ONLY');
});

test('overlay keeps the compiled slot and does not invent a track for a bone absent from the skeleton', () => {
  const slot = { kind: 'slot' as const, target: 'face', name: 'alpha', pointer: '/slot', keys: [{ time: 0, value: 1 }] };
  const inspection = {
    name: 'turn', duration: 1, bones: [{ name: 'root' }],
    slots: [{ name: 'face', bone: 'root' }], tracks: [slot],
  };
  const text = source([rotation, { ...rotation, bone: 'absent' }]);
  const draft = overlayDraftOnInspection(inspection, applyAnimationOp(text, set(9)).text);
  expect(draft.tracks.map(t => t.target)).toEqual(['face', 'root']);
  expect(draft.tracks[0]).toBe(slot);
  expect(draft.tracks[1]!.keys[1]!.value).toBe(9);
  expect(inspection.tracks).toEqual([slot]);
});

test('additive and replacing sliders identify only the driven bones, including nested and referenced timelines', () => {
  for (const additive of [false, true]) {
    const model = {
      constraints: [
        { kind: 'slider', name: 'dial', record: { additive, animation: 'pose' } },
        { kind: 'slider', name: 'inline', additive, timelines: { bones: [{ name: 'jaw' }] } },
        { kind: 'path', name: 'guide', record: { bones: ['tip'] } },
      ],
      animations: [{ name: 'other', bones: [{ name: 'root' }] }, { name: 'pose', bones: [{ name: 'neck' }] }],
    };
    expect(findBoneConstraint(model, 'neck')).toEqual({ kind: 'slider', name: 'dial' });
    expect(findBoneConstraint(model, 'jaw')).toEqual({ kind: 'slider', name: 'inline' });
    expect(findBoneConstraint(model, 'tip')).toEqual({ kind: 'path', name: 'guide' });
    expect(findBoneConstraint(model, 'root')).toBeNull();
  }
});

registerAnimationHistoryAndRecords();
