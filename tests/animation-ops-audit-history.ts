import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  AnimationOpBuilder, applyAnimationOp, checkAnimationEditGate, classifyAnimationTracks,
  draftTrackToInspectionTrack, MAX_ANIMATION_OPS, parseAnimationSourceOp,
} from '../src/animation-ops.ts';
import { parseAppliedContext } from '../src/applied-context.ts';
import { parseProjectRecord } from '../src/job-api.ts';
import { captureJobRoot, prepareJobRecordSource } from '../src/job-source.ts';
import { sha256 } from './helpers/animation-ops-fixture.ts';
import { planSelection, recordIdentity } from './helpers/job-record-contract-fixture.ts';
import { applied, base, ease, insert, lane, malformed, middle, move, refuses, rotation, set, shape, source } from './animation-ops-audit-fixture.ts';

export function registerAnimationHistoryAndRecords() {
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
}
