import { formatPointer, parsePointer, type JsonValue, type PatchOp } from './config-patch.ts';
import { isObject } from './setup-mesh.ts';
import { same } from './value-checks.ts';
import {
  addTrack, initialState, isChain, isIdleTrack, removeTrack, setBlink, setField, setLinkAmp,
  type ChainField, type IdleSource, type IdleState, type SingleField,
} from './idle-tracks-state.ts';

/** The order fields are diffed in (then any other key, sorted), so the same edit always gives the same ops. */
const FIELD_ORDER = ['bone', 'prop', 'chain', 'amp', 'amps', 'period', 'phase', 'lag', 'base', 't', 'squash', 'brow_drop'];
const keyOrder = (a: Record<string, unknown>, b: Record<string, unknown>) => { const all = [...new Set([...Object.keys(a), ...Object.keys(b)])]; return [...FIELD_ORDER.filter(k => all.includes(k)), ...all.filter(k => !FIELD_ORDER.includes(k)).sort()]; };
function diffObject(path: (string | number)[], before: Record<string, unknown>, after: Record<string, unknown>, ops: PatchOp[]): void {
  for (const k of keyOrder(before, after)) {
    const had = Object.hasOwn(before, k), has = Object.hasOwn(after, k), at = formatPointer([...path, k]);
    if (had && !has) ops.push({ op: 'remove', path: at });
    else if (!had && has) ops.push({ op: 'add', path: at, value: structuredClone(after[k]) as JsonValue });
    else if (!same(before[k], after[k])) {
      const x = before[k], y = after[k];
      if (k === 'amps' && Array.isArray(x) && Array.isArray(y) && x.length === y.length) y.forEach((v, i) => { if (!same(x[i], v)) ops.push({ op: 'replace', path: formatPointer([...path, k, i]), value: v as JsonValue }); });
      else ops.push({ op: 'replace', path: at, value: structuredClone(y) as JsonValue });
    }
  }
}
/**
 * The pending edits as config patch ops, applied in order: field ops on the kept tracks at their config index, then the
 * removed tracks from the highest index down, then the added tracks appended (`add /motion/tracks/-`), then the blink's
 * fields. Empty when the state is the config's own.
 */
export function idleOps(source: IdleSource, state: IdleState): PatchOp[] {
  const ops: PatchOp[] = [];
  const kept = state.entries.filter(e => e.origin !== null).sort((a, b) => a.origin! - b.origin!);
  for (const e of kept) diffObject(['motion', 'tracks', e.origin!], source.tracks[e.origin!] as unknown as Record<string, unknown>, e.track as unknown as Record<string, unknown>, ops);
  const keptOrigins = new Set(kept.map(e => e.origin));
  for (let i = source.tracks.length - 1; i >= 0; i--) if (!keptOrigins.has(i)) ops.push({ op: 'remove', path: formatPointer(['motion', 'tracks', i]) });
  for (const e of state.entries.filter(x => x.origin === null)) ops.push({ op: 'add', path: '/motion/tracks/-', value: structuredClone(e.track) as unknown as JsonValue });
  if (source.blink && state.blink) diffObject(['motion', 'blink'], source.blink as Record<string, unknown>, state.blink as Record<string, unknown>, ops);
  return ops;
}

// Let the same editor that creates a new track decide its target, shape and link count.
function appendDraftTrack(source: IdleSource, state: IdleState, raw: unknown): IdleState {
  if (!isIdleTrack(raw)) throw new Error('invalid added track');
  const next = addTrack(source, state, raw);
  const entry = next.entries.at(-1)!;
  if (isChain(raw) && isChain(entry.track) && raw.amps.length !== entry.track.amps.length) throw new Error('invalid link count');
  if (Object.keys(raw).some(k => !Object.hasOwn(entry.track, k) && !(k === 'base' && !isChain(raw)))) throw new Error('invalid added field');
  entry.track = structuredClone(raw);
  return next;
}

function replayEdit(source: IdleSource, state: IdleState, op: PatchOp): IdleState {
  const t = parsePointer(op.path);
  if (t[0] !== 'motion') throw new Error(`${op.path} is not under /motion`);
  if (t[1] === 'tracks') {
    if (t.length === 3 && t[2] === '-' && op.op === 'add') return appendDraftTrack(source, state, op.value);
    const key = `o${t[2]}`;
    if (t.length === 3 && op.op === 'remove') return removeTrack(state, key);
    if (t.length === 4) {
      const field = t[3] as SingleField | ChainField; // setField checks membership for this track.
      if (op.op === 'remove') return setField(state, key, field, null);
      if (typeof op.value === 'number') return setField(state, key, field, op.value);
    }
    if (t.length === 5 && t[3] === 'amps' && op.op === 'replace' && typeof op.value === 'number') {
      return setLinkAmp(state, key, Number(t[4]), op.value);
    }
  }
  const field = t[2];
  if (t[1] === 'blink' && t.length === 3 && (field === 't' || field === 'squash' || field === 'brow_drop') && typeof op.value === 'number') {
    return setBlink(state, field, op.value);
  }
  throw new Error(`${op.op} ${op.path} is not an idle edit`);
}

/**
 * The state back from ops (the draft, a submitted patch): the inverse of `idleOps`. Refused by name unless the ops are
 * exactly what `idleOps` writes for the state they give back — a hand-made op the panel cannot show is never half-read.
 */
export function stateFromOps(source: IdleSource, ops: readonly PatchOp[]): IdleState {
  let state = initialState(source);
  for (const [i, op] of ops.entries()) {
    try { state = replayEdit(source, state, op); }
    catch (error) { throw new Error(`IDLE_DRAFT_UNREADABLE: ops[${i}] ${error instanceof Error ? error.message : String(error)}`); }
  }
  if (!same(idleOps(source, state), ops)) throw new Error('IDLE_DRAFT_UNREADABLE: the ops are not the ones the panel writes for the idle they describe');
  return state;
}

/** The draft's record of the panel: the pending ops (nothing about the preview). */
const IDLE_DRAFT_SCHEMA = 'rig-review-idle-draft/1';
export const idleDraftText = (ops: readonly PatchOp[]) => JSON.stringify({ schema: IDLE_DRAFT_SCHEMA, ops });
/** The state a draft records, or the config's own when the draft is absent, foreign or no longer applies. */
export function idleDraftState(text: string, source: IdleSource): IdleState {
  try {
    const doc = JSON.parse(text) as unknown;
    if (!isObject(doc) || doc.schema !== IDLE_DRAFT_SCHEMA || !Array.isArray(doc.ops)) return initialState(source);
    return stateFromOps(source, doc.ops as PatchOp[]);
  } catch { return initialState(source); }
}
