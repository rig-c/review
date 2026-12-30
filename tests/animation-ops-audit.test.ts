import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  AnimationOpBuilder, animationOpsText, applyAnimationOp, checkAnimationEditGate,
  classifyAnimationTracks, compiledKeyTime, draftTrackToInspectionTrack, findBoneConstraint,
  MAX_ANIMATION_OPS, overlayDraftOnInspection, parseAnimationSourceOp, type AnimationSourceOp,
} from '../src/animation-ops.ts';
import { APPLIED_ANIMATION_SCHEMA, parseAppliedContext } from '../src/applied-context.ts';
import { parseProjectRecord } from '../src/job-api.ts';
import { captureJobRoot, prepareJobRecordSource } from '../src/job-source.ts';
import { sha256 } from './helpers/animation-ops-fixture.ts';
import { planSelection, recordIdentity } from './helpers/job-record-contract-fixture.ts';

const lane = { animation: 'turn', track: 0 } as const;
const middle = { ...lane, key: 1 };
const move = (time: number) => ({ ...middle, op: 'set_key_time', time } as const);
const set = (value: number) => ({ ...middle, op: 'set_key_value', value: [value] } as const);
const insert = (time: number) => ({ ...lane, op: 'insert_key', time, value: [4] } as const);
const shape = { ...lane, op: 'set_key_curve', key: 0 } as const;
const ease = { ...lane, op: 'set_key_ease', key: 0, ease: 'arc' } as const;
const rotation = {
  bone: 'root', property: 'rotate',
  keys: [{ t: 0, v: [1] }, { t: 0.5, v: [2] }, { t: 1, v: [3] }],
};

function source(tracks: readonly unknown[] = [rotation], easings: unknown = {}, extra: Record<string, unknown> = {}) {
  return JSON.stringify({
    spec: 'rigc-motion/1', easings,
    animations: { turn: { duration: 1, loop: false, tracks, ...extra } },
  });
}

const base = source();
function refuses(builder: AnimationOpBuilder, run: () => unknown, reason: string) {
  const before = { text: builder.text, ops: animationOpsText(builder.ops), dirty: builder.dirty };
  expect(run).toThrow(reason);
  expect({ text: builder.text, ops: animationOpsText(builder.ops), dirty: builder.dirty }).toEqual(before);
}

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

test('a cubic insert followed by a drag preserves both endpoint-owned handles and replay', () => {
  const text = base.replace('[1]', '[1],"curve":[0.1,1,0.4,3]');
  const b = new AnimationOpBuilder(text);
  const add = { ...insert(0.25), curve: [0.3, 5, 0.45, 2] };
  b.withUndoGroup(b.beginUndoGroup(), () => {
    b.apply(add);
    b.apply(set(10));
  });
  // The new key moves from 4 to 10. Incoming cy2 and outgoing cy1 both gain 6.
  expect(b.text).toContain('"curve":[0.05,1,0.2,9]');
  expect(b.text).toContain('{"t":0.25,"v":[10],"curve":[0.3,11,0.45,2]}');
  const replay = new AnimationOpBuilder(text);
  for (const op of b.ops) replay.apply(parseAnimationSourceOp(op));
  expect(replay.text).toBe(b.text);
  expect(b.undo()).toBe(true);
  expect(b.text).toBe(text);
});

test('caller mutation cannot change the operations replayed for an already previewed key', () => {
  const b = new AnimationOpBuilder(base);
  const value = [7];
  const op = { ...set(7), value };
  b.apply(op);
  const preview = b.text;
  value[0] = 11;
  expect(b.ops).toEqual([set(7)]);
  const exposed = b.ops[0]!;
  if (!Object.isFrozen(exposed)) exposed.track = 17;
  expect(b.ops).toEqual([set(7)]);
  expect(applyAnimationOp(base, b.ops[0]!).text).toBe(preview);
});

function nearCap() {
  const b = new AnimationOpBuilder(source([rotation, { ...rotation, bone: 'tip' }]));
  // Alternating tracks defeat coalescing. Leave one slot after a mixed insert/move/delete history.
  for (let i = 0; i < MAX_ANIMATION_OPS - 4; i++) b.apply({ ...set(i + 10), track: i % 2 });
  b.apply(insert(0.25));
  b.moveSelection('turn', [{ track: 1, key: 1 }], 0.125);
  b.deleteSelection('turn', [middle]);
  expect(b.ops).toHaveLength(MAX_ANIMATION_OPS - 1);
  return b;
}

test('mixed history at 199 rejects two moves or deletes, permits coalescing at 200 and refuses op 201', () => {
  const b = nearCap();
  const before = b.text;
  const pair = [middle, { track: 1, key: 1 }];
  refuses(b, () => b.moveSelection('turn', pair, 0.125), 'ANIMATION_OPS_TOO_MANY');
  refuses(b, () => b.deleteSelection('turn', pair), 'ANIMATION_OPS_TOO_MANY');
  b.apply({ ...shape, curve: 'stepped' });
  b.apply({ ...shape, curve: [0, 3, 0.25, 5] });
  expect(b.ops).toHaveLength(MAX_ANIMATION_OPS);
  expect(b.text).toContain('"curve":[0,3,0.25,5]');
  refuses(b, () => b.apply(insert(0.25)), 'ANIMATION_OPS_TOO_MANY');
  expect(b.undo()).toBe(true);
  expect(b.text).toBe(before);
});

test('cap failure on the second edit of an explicit group restores the previous undo boundary', () => {
  const b = nearCap();
  const group = b.beginUndoGroup();
  refuses(b, () => b.withUndoGroup(group, () => {
    b.apply(insert(0.25));
    b.apply({ ...shape, curve: 'stepped' });
  }), 'ANIMATION_OPS_TOO_MANY');
  expect(b.undo()).toBe(true);
  expect(b.ops).toHaveLength(MAX_ANIMATION_OPS - 2);
  expect(b.text).toContain('{"t":0.25,"v":[4]}');
});

test('a collision on a later track rolls back the earlier move and retains the prior explicit gesture', () => {
  const text = source([rotation, { ...rotation, bone: 'tip' }]);
  const b = new AnimationOpBuilder(text);
  b.withUndoGroup(b.beginUndoGroup(), () => b.moveSelection('turn', [middle], -0.125));
  const pair = [middle, { track: 1, key: 1 }];
  refuses(b, () => b.moveSelection('turn', pair, 0.5), 'ANIMATION_KEY_ORDER');
  b.moveSelection('turn', [middle], 0.125);
  expect(b.text).toBe(text);
  expect(b.undo()).toBe(true);
  expect(b.text).toBe(text.replace('"t":0.5', '"t":0.375'));
  expect(b.undo()).toBe(true);
  expect(b.text).toBe(text);
});

function applied(ops: readonly unknown[]) {
  const hash = sha256(base);
  const tool = { package: 'fixture', version: '1.0.0' };
  return {
    schema: APPLIED_ANIMATION_SCHEMA, buildId: hash, configHash: hash, modelHash: hash,
    animationsFrom: { path: 'motion.json', beforeSha256: hash, afterSha256: sha256(applyAnimationOp(base, set(7)).text) },
    ops, opsSha256: sha256(JSON.stringify(ops)), args: [],
    producer: tool, compiler: tool, files: null, line: null, check: null,
  };
}

function malformed(op: unknown) {
  expect(() => parseAnimationSourceOp(op, 'request[1]')).toThrow('request[1]');
  expect(() => parseAppliedContext(applied([set(7), op]))).toThrow('feedback.context.applied.ops[1]');
}

test('applied context enforces the operation count before coalescing and reports the malformed index', () => {
  const full = Array.from({ length: MAX_ANIMATION_OPS }, (_, i) => set(i));
  expect(() => parseAppliedContext(applied(full))).not.toThrow();
  for (const ops of [[], [...full, set(7)]]) {
    expect(() => parseAppliedContext(applied(ops))).toThrow(`1–${MAX_ANIMATION_OPS} animation ops`);
  }
  for (const op of [
    null, [], '{', { ...set(7), track: Number.MAX_SAFE_INTEGER + 1 }, { ...move(1), key: 0.25 },
    { ...set(7), channel: 0 }, { ...insert(0.25), key: 1 }, { ...ease, ease: '' },
    { ...shape, curve: [1, null, 2, 0] }, { ...middle, op: 'delete_key', extra: true },
    { ...middle, op: 'set_draw_order', offsets: [{ slot: 'absent', offset: -1 }] },
  ]) malformed(op);
});

for (const name of ['__proto__', 'constructor', 'prototype']) {
  test(`own ${name} fields are refused on operations and project records, not treated as lookup defaults`, () => {
    // Computed property plus a wire round trip preserves an own __proto__ member.
    const wire = (value: object): unknown => JSON.parse(JSON.stringify({ ...value, [name]: { key: 0 } }));
    malformed(wire(set(7)));
    malformed(wire(insert(0.25)));
    expect(() => parseProjectRecord(wire(recordIdentity))).toThrow('JOB_REQUEST_INVALID');
    expect(checkAnimationEditGate(name, 'motion.json', JSON.parse(base)).code).toBe('ANIMATION_NOT_IN_SOURCE');
    expect(() => applyAnimationOp(base, { ...ease, ease: name })).toThrow('ANIMATION_EASING_UNKNOWN');
    const track = { ...rotation, property: name };
    // Object's constructor has length 1, just like a one-channel property.
    expect(classifyAnimationTracks(JSON.parse(source([track])), 'turn')[0]!.editable).toBe(false);
    expect(() => draftTrackToInspectionTrack(track)).toThrow('ANIMATION_TRACK_READ_ONLY');
  });
}

test('the parser cannot promote inherited fields to serialized operations', () => {
  const inherited = { time: 0.25, value: [4] };
  Object.setPrototypeOf(inherited, { ...lane, op: 'insert_key' });
  malformed(inherited);
  const withCurve = { ...insert(0.25) };
  Object.setPrototypeOf(withCurve, { curve: 'stepped' });
  malformed(withCurve);
});

test('sparse arrays cannot turn into null channels or invalid JSON during a span insertion', () => {
  const value = new Array<number>(1);
  const curve = new Array<number>(4);
  const b = new AnimationOpBuilder(base);
  refuses(b, () => b.apply({ ...insert(0.25), value }), 'ANIMATION_VALUE_INVALID');
  refuses(b, () => b.apply({ ...insert(0.25), curve }), 'ANIMATION_CURVE_INVALID');
  for (const op of [{ ...set(7), value }, { ...shape, curve }, { ...insert(0.25), value }, { ...insert(0.25), curve }]) {
    malformed(op);
  }
});

test('request and applied parsers reject R6 ambiguity before the source is available', () => {
  for (const curve of ['stepped', [0.3, 1, 0.4, 2]]) malformed({ ...insert(0.25), curve, ease: 'arc' });
});

test('raw curves must contain complete handle groups even before the track width is known', () => {
  for (const curve of [[0, 1, 2], [0, 1, 2, 3, 4]]) {
    malformed({ ...shape, curve });
    malformed({ ...insert(0.25), curve });
  }
  const curve = [0, 0, 1, 1, 0, 0, 1, 1];
  const parsed = parseAnimationSourceOp({ ...shape, curve });
  curve[0] = 99;
  expect(parsed).toEqual({ ...shape, curve: [0, 0, 1, 1, 0, 0, 1, 1] });
  expect(() => applyAnimationOp(base, parsed)).toThrow('ANIMATION_CURVE_INVALID');
});

test('job publication checks exact project bytes before JSON and rejects malformed matching bytes before inventory', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'animation-record-'));
  try {
    const root = captureJobRoot(dir);
    const publish = (sha: string) => prepareJobRecordSource({
      root, stateRoot: join(dir, 'state'), fingerprint: 'fixture',
      request: {
        result: planSelection,
        freeze: { kind: 'producer-held', holdId: 'hold', record: { ...recordIdentity, sha256: sha } },
      },
    });
    const valid = '{"schema":"rig-create/project@0"}';
    const path = join(dir, recordIdentity.path);
    writeFileSync(path, valid);
    await expect(publish(sha256(valid))).rejects.toMatchObject({
      code: 'JOB_SOURCE_UNRETAINABLE', message: 'CREATE_PUBLICATION_CONTRACT_UNAVAILABLE',
    });
    const truncated = valid.slice(0, -1);
    writeFileSync(path, truncated);
    await expect(publish(sha256(valid))).rejects.toMatchObject({ code: 'JOB_RECORD_MOVED' });
    await expect(publish(sha256(truncated))).rejects.toMatchObject({ code: 'JOB_RECORD_INCOMPLETE' });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
