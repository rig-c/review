import { expect, test } from 'bun:test';
import type { PatchOp } from '../src/config-patch.ts';
import {
  addTrack, idleDraftState, idleDraftText, idleOps, idleSource, initialState,
  precheck, setField, setLinkAmp, stateFromOps, type IdleEntry, type IdleSourceResult, type IdleTrack,
} from '../src/idle-tracks.ts';

const track = { chain: 'tail', amps: [1, 2], period: 2, phase: 0, lag: .1 } satisfies IdleTrack;
const blink = { t: 1, eyes: ['eye'], squash: .2 };
const config = {
  motion: { duration: 2, tracks: [track], blink },
  bones: [{ chain: 'tail', points: [[0, 0], [1, 1]] }],
};
function source() {
  const result: IdleSourceResult = idleSource(config);
  if (!result.available) throw new Error(result.reason);
  return result.source;
}

test('idle source rejects missing tracks and links before cloning or previewing', () => {
  for (const tracks of [Array(1), [{ ...track, amps: Array(2) }]]) {
    expect(idleSource({ motion: { duration: 2, tracks } })).toMatchObject({
      available: false, reason: expect.stringContaining('IDLE_TRACKS_UNAVAILABLE: config.motion.tracks[0]'),
    });
  }
});

test('fields lost by cloning cannot supply the idle track or blink', () => {
  for (const fields of [{ tracks: [Object.create(track)] }, { blink: Object.create(blink) }]) {
    const result = idleSource({ motion: { ...config.motion, ...fields } });
    expect(result.available).toBe(false);
  }
});

test('blink lists and optional brow controls must be readable by precheck and the editor', () => {
  for (const fields of [{ eyes: Array(1) }, { brows: 'brow', brow_drop: 1 }, { brow_drop: null }]) {
    expect(idleSource({ motion: { ...config.motion, blink: { ...blink, ...fields } } })).toMatchObject({
      available: false, reason: expect.stringContaining('IDLE_TRACKS_UNAVAILABLE: config.motion.blink'),
    });
  }
});

test('chain lookups accept declared literal names and ignore inherited names after JSON transport', () => {
  for (const chain of ['__proto__', 'constructor']) {
    const result = idleSource({ ...config, bones: [{ ...config.bones[0], chain }] });
    if (!result.available) throw new Error(result.reason);
    const s = JSON.parse(JSON.stringify(result.source)) as typeof result.source;
    expect(Object.hasOwn(s.chains, chain)).toBe(true);
    expect(addTrack(s, initialState(s), { chain }).entries.at(-1)?.track).toMatchObject({ amps: [0, 0] });
    const undeclared = source();
    expect(() => addTrack(undeclared, initialState(undeclared), { chain })).toThrow('IDLE_CHAIN_UNKNOWN');
    const entry: IdleEntry = { origin: null, key: 'n0', track: { ...track, chain } };
    expect(precheck(undeclared, { entries: [entry], blink: null })[0]).toStartWith('CONFIG_NAME_RESOLVES');
  }
});

test('draft replay refuses impossible edits before they can replace a track or create sparse links', () => {
  const s = source();
  const invalid: PatchOp[] = [
    { op: 'add', path: '/motion/tracks/-', value: { ...track, amps: Array(2) } },
    { op: 'add', path: '/motion/tracks/-', value: { ...track, amps: [1] } },
    { op: 'replace', path: '/motion/tracks/0/amps/0', value: null },
    { op: 'replace', path: '/motion/tracks/0/amps/3', value: 1 },
    { op: 'replace', path: '/motion/tracks/0/phase', value: Infinity },
    { op: 'remove', path: '/motion/tracks/0/amps' },
    { op: 'add', path: '/motion/tracks/0/constructor', value: 3 },
    { op: 'replace', path: '/motion/blink/eyes', value: 4 },
  ];
  for (const op of invalid) {
    expect(() => stateFromOps(s, [op])).toThrow('IDLE_DRAFT_UNREADABLE');
    expect(idleDraftState(idleDraftText([op]), s)).toEqual(initialState(s));
  }
  expect(s.tracks).toEqual([track]);
});

test('real chain edits, finite extremes and added single tracks still round-trip', () => {
  const s = source();
  const state = setLinkAmp(initialState(s), 'o0', 1, Number.MAX_VALUE);
  const added = addTrack(s, state, { bone: 'tail0', prop: 'scaley' });
  const edited = setField(added, 'n0', 'base', 1);
  expect(stateFromOps(s, idleOps(s, edited))).toEqual(edited);
});
