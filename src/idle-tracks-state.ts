import type { JsonValue } from './config-patch.ts';
import { finite, isObject } from './setup-mesh.ts';
import { isPlainObject, same } from './value-checks.ts';

/** rig-parts `SINGLE_PROPS` (`src/config.ts`). */
export const SINGLE_PROPS = ['rotate', 'translatex', 'translatey', 'scalex', 'scaley', 'shearx', 'sheary'] as const;
export type SingleProp = typeof SINGLE_PROPS[number];

interface SingleTrack { bone: string; prop: SingleProp; amp: number; period: number; phase: number; base?: number }
export interface ChainTrack { chain: string; amps: number[]; period: number; phase: number; lag: number }
export type IdleTrack = SingleTrack | ChainTrack;
interface IdleBlink { t: number; eyes: string[]; brows?: string[]; squash: number; brow_drop?: number; [key: string]: JsonValue | undefined }
export const isChain = (track: IdleTrack): track is ChainTrack => 'chain' in track;

/** The handoff config's idle as written: duration, tracks (each as written), blink, and the bones and chains it declares. */
export interface IdleSource { duration: number; tracks: IdleTrack[]; blink: IdleBlink | null; bones: string[]; chains: Record<string, number> }
export type IdleSourceResult = { available: true; source: IdleSource } | { available: false; reason: string };
/** One track of the edited idle: `origin` is its index in the handoff config (null for a track the panel added). */
export interface IdleEntry { key: string; origin: number | null; track: IdleTrack }
export interface IdleState { entries: IdleEntry[]; blink: IdleBlink | null }

const unavailable = (reason: string): IdleSourceResult => ({ available: false, reason: `IDLE_TRACKS_UNAVAILABLE: ${reason}` });

// every() skips holes. A skipped link would disappear from both preview and the patch.
function denseList(value: unknown, accepts: (item: unknown) => boolean): boolean {
  if (!Array.isArray(value)) return false;
  for (let i = 0; i < value.length; i++) if (!Object.hasOwn(value, i) || !accepts(value[i])) return false;
  return true;
}

const names = (value: unknown) => denseList(value, name => typeof name === 'string');

export function isIdleTrack(raw: unknown): raw is IdleTrack {
  if (!isPlainObject(raw) || !finite(raw.period) || !finite(raw.phase)) return false;
  if ('chain' in raw) return typeof raw.chain === 'string' && denseList(raw.amps, finite) && finite(raw.lag);
  return typeof raw.bone === 'string' && SINGLE_PROPS.includes(raw.prop as SingleProp) && finite(raw.amp) && (!('base' in raw) || finite(raw.base));
}

// JSON transport restores Object.prototype even when the original dictionary had no prototype.
export const chainLinks = (source: IdleSource, name: string) => Object.hasOwn(source.chains, name) ? source.chains[name] : undefined;

/**
 * Reads `config.motion` and `config.bones` (shapes only: what the panel needs to draw and edit). Anything the panel
 * cannot read as the producer's track shapes makes the panel unavailable by name; values are the producer's to judge.
 */
export function idleSource(config: unknown): IdleSourceResult {
  if (!isObject(config)) return unavailable('the handoff config is not an object');
  const motion = config.motion;
  if (!isObject(motion)) return unavailable('the handoff config states no motion');
  if (!finite(motion.duration) || motion.duration <= 0) return unavailable('config.motion.duration is not a positive number');
  if (!Array.isArray(motion.tracks)) return unavailable('config.motion.tracks is not a list');
  const tracks: IdleTrack[] = [];
  for (const [i, raw] of motion.tracks.entries()) {
    if (!Object.hasOwn(motion.tracks, i) || !isObject(raw)) return unavailable(`config.motion.tracks[${i}] is not an object`);
    if (!isIdleTrack(raw)) {
      if ('chain' in raw) return unavailable(`config.motion.tracks[${i}] is not a chain track {chain, amps, period, phase, lag}`);
      return unavailable(`config.motion.tracks[${i}] is not a single track {bone, prop, amp, period, phase, base?}`);
    }
    tracks.push(structuredClone(raw));
  }
  let blink: IdleBlink | null = null;
  if (motion.blink !== undefined) {
    const b = motion.blink;
    if (!isPlainObject(b) || !finite(b.t) || !finite(b.squash) || !names(b.eyes)
      || (b.brows !== undefined && !names(b.brows)) || (b.brow_drop !== undefined && !finite(b.brow_drop))) return unavailable('config.motion.blink is not {t, eyes, squash, …}');
    blink = structuredClone(b) as unknown as IdleBlink;
  }
  const bones: string[] = [], chains: Record<string, number> = Object.create(null);
  for (const entry of Array.isArray(config.bones) ? config.bones : []) {
    if (!isObject(entry)) continue;
    if (typeof entry.chain === 'string' && Array.isArray(entry.points)) { chains[entry.chain] = entry.points.length; entry.points.forEach((_, k) => bones.push(`${entry.chain}${k}`)); }
    else if (typeof entry.name === 'string') bones.push(entry.name);
  }
  return { available: true, source: { duration: motion.duration, tracks, blink, bones, chains } };
}

/** The state the panel starts from: every track as written, in order, keyed by its config index. */
export const initialState = (source: IdleSource): IdleState => ({ entries: source.tracks.map((track, i) => ({ key: `o${i}`, origin: i, track: structuredClone(track) })), blink: structuredClone(source.blink) });

/** The patched config's track order: the kept tracks in config order, then the added ones (the ops apply in that order). */
export const orderedEntries = (state: IdleState) => [...state.entries.filter(e => e.origin !== null).sort((a, b) => a.origin! - b.origin!), ...state.entries.filter(e => e.origin === null)];

// ---- edits (immutable) -------------------------------------------------------------------------------------------

const entryOf = (state: IdleState, key: string) => { const e = state.entries.find(x => x.key === key); if (!e) throw new Error(`IDLE_TRACK_UNKNOWN: ${key}`); return e; };
const replaceEntry = (state: IdleState, key: string, track: IdleTrack): IdleState => ({ ...state, entries: state.entries.map(e => e.key === key ? { ...e, track } : e) });
const assertFinite = (value: number, what: string) => { if (!finite(value)) throw new Error(`IDLE_VALUE_INVALID: ${what} must be a finite number`); };

export type SingleField = 'amp' | 'period' | 'phase' | 'base';
export type ChainField = 'period' | 'phase' | 'lag';
/** Set one field of a track. `base: null` takes the field out (the sine about 0, as an absent base is written). */
export function setField(state: IdleState, key: string, field: SingleField | ChainField, value: number | null): IdleState {
  const entry = entryOf(state, key), track = structuredClone(entry.track) as unknown as Record<string, unknown>;
  if (isChain(entry.track) ? !['period', 'phase', 'lag'].includes(field) : !['amp', 'period', 'phase', 'base'].includes(field)) throw new Error(`IDLE_FIELD_UNKNOWN: ${field} is not a field of a ${isChain(entry.track) ? 'chain' : 'single'} track`);
  if (value === null) { if (field !== 'base') throw new Error(`IDLE_VALUE_INVALID: ${field} cannot be absent`); delete track.base; }
  else { assertFinite(value, field); track[field] = value; }
  return replaceEntry(state, key, track as unknown as IdleTrack);
}
/** Set one chain link's amplitude (`amps[link]`). */
export function setLinkAmp(state: IdleState, key: string, link: number, value: number): IdleState {
  const entry = entryOf(state, key);
  if (!isChain(entry.track)) throw new Error(`IDLE_FIELD_UNKNOWN: ${key} is not a chain track`);
  if (!Number.isInteger(link) || link < 0 || link >= entry.track.amps.length) throw new Error(`IDLE_LINK_UNKNOWN: link ${link} of ${entry.track.chain}`);
  assertFinite(value, `amps[${link}]`);
  const amps = [...entry.track.amps]; amps[link] = value;
  return replaceEntry(state, key, { ...entry.track, amps });
}
/**
 * Add a track: a single track on `bone`/`prop`, or a chain track on a declared chain (one amplitude per link). It starts
 * still (amplitude 0) on the whole idle's period at phase 0, so adding it changes nothing until a value is set.
 */
export function addTrack(source: IdleSource, state: IdleState, spec: { bone: string; prop: string } | { chain: string }): IdleState {
  let track: IdleTrack;
  if ('chain' in spec) {
    const links = chainLinks(source, spec.chain);
    if (links === undefined) throw new Error(`IDLE_CHAIN_UNKNOWN: ${spec.chain} is not a chain config.bones declares`);
    track = { chain: spec.chain, amps: Array.from({ length: links }, () => 0), period: source.duration, phase: 0, lag: 0 };
  } else {
    if (!SINGLE_PROPS.includes(spec.prop as SingleProp)) throw new Error(`IDLE_PROP_UNKNOWN: ${spec.prop} (one of ${SINGLE_PROPS.join(', ')})`);
    if (!spec.bone) throw new Error('IDLE_BONE_UNKNOWN: name a bone');
    track = { bone: spec.bone, prop: spec.prop as SingleProp, amp: 0, period: source.duration, phase: 0 };
  }
  const n = Math.max(-1, ...state.entries.filter(e => e.origin === null).map(e => Number(e.key.slice(1)))) + 1;
  return { ...state, entries: [...state.entries, { key: `n${n}`, origin: null, track }] };
}
export function removeTrack(state: IdleState, key: string): IdleState { entryOf(state, key); return { ...state, entries: state.entries.filter(e => e.key !== key) }; }
export type BlinkField = 't' | 'squash' | 'brow_drop';
export function setBlink(state: IdleState, field: BlinkField, value: number): IdleState {
  if (!state.blink) throw new Error('IDLE_BLINK_ABSENT: the config states no motion.blink');
  if (field === 'brow_drop' && state.blink.brow_drop === undefined) throw new Error('IDLE_BLINK_ABSENT: the config states no blink.brow_drop (no brows group)');
  assertFinite(value, `blink.${field}`);
  return { ...state, blink: { ...state.blink, [field]: value } };
}

/** Whether a track differs from the config's own (a new track always does). */
export function entryChanged(source: IdleSource, entry: IdleEntry): boolean { return entry.origin === null || !same(source.tracks[entry.origin], entry.track); }
