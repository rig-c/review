/**
 * Idle tracks (#104), the pure half: the config's `motion.tracks` and `motion.blink` as the panel edits them, the sine
 * the producer keys, the periods it accepts, review's pre-checks under the producer's own names and words, the pending
 * edits as config patch ops at `/motion/tracks/<i>/…` and `/motion/blink/…`, and what the preview writes through play's
 * `adjust`. No DOM, no IO, no clock: the producer (`rig --config`, then `check`) judges every value on Apply.
 *
 * The sine is rig-parts `src/motion.ts` `sineTrack`: `v(t) = base + amp·sin(2π(t/period − phase))`, keyed at
 * `KEYS_PER_PERIOD` keys per period with the sine's exact Hermite tangents as bezier handles. A chain track keys
 * `rotate` on every link, link `i` at phase `phase + lag·i` and amplitude `amps[i]`, about 0 (`idleMotion`).
 */
import { finite, isObject } from './setup-mesh.ts';
import {
  chainLinks, entryChanged, isChain, orderedEntries, type ChainTrack, type IdleSource,
  type IdleSourceResult, type IdleState, type IdleTrack, type SingleProp,
} from './idle-tracks-state.ts';

export {
  SINGLE_PROPS, addTrack, entryChanged, idleSource, initialState, isChain, orderedEntries,
  removeTrack, setBlink, setField, setLinkAmp, type BlinkField, type ChainField, type ChainTrack,
  type IdleEntry, type IdleSource, type IdleSourceResult, type IdleState, type IdleTrack,
  type SingleField, type SingleProp,
} from './idle-tracks-state.ts';
export { idleDraftState, idleDraftText, idleOps, stateFromOps } from './idle-tracks-draft.ts';

/** rig-parts `periodFits` (`src/config.ts`): `duration / period` within this of a whole number. */
const PERIOD_SLACK = 1e-9;
/** The periods the panel offers: `duration / n` for n = 1 … this. A typed period is still checked, never offered. */
const MAX_CYCLES_OFFERED = 12;
/** rig-parts `BLINK` (`src/motion.ts`): the blink's fixed timing after `blink.t`, in seconds. */
const BLINK = { shut: 0.07, hold: 0.084, open: 0.16, browShut: 0.08, browHold: 0.084, browOpen: 0.2 } as const;
/** rig-parts `blinkSpan`: the last blink key after `t`; without brows only the eyes' keys must fit inside the idle. */
const blinkSpan = (blink: { brows?: readonly string[] }) => blink.brows === undefined ? BLINK.shut + BLINK.hold + BLINK.open : Math.max(BLINK.shut + BLINK.hold + BLINK.open, BLINK.browShut + BLINK.browHold + BLINK.browOpen);
/** rig-parts `CONTROL_SUFFIX`: under `--idle-keys ctl` a keyed bone a mesh is weighted to is keyed on `<bone>_ctl`. */
const CONTROL_SUFFIX = '_ctl';
/** The check bars (and check's `loop:` line) the readout shows before and after an Apply. */
export const IDLE_READOUT_BARS = ['CHAIN_LAG', 'TIP_OVER_ROOT', 'BREATH_VISIBLE', 'loop'] as const;
/** Slider extents for the panel; every number field takes any finite value. */
export const AMP_RANGE: Readonly<Record<SingleProp, { min: number; max: number; step: number }>> = {
  rotate: { min: -10, max: 10, step: 0.05 }, translatex: { min: -10, max: 10, step: 0.1 }, translatey: { min: -10, max: 10, step: 0.1 },
  scalex: { min: -0.05, max: 0.05, step: 0.001 }, scaley: { min: -0.05, max: 0.05, step: 0.001 }, shearx: { min: -10, max: 10, step: 0.1 }, sheary: { min: -10, max: 10, step: 0.1 },
};

/** The producer's sine (rig-parts `sineTrack`): `base + amp·sin(2π(t/period − phase))`. */
export function sineValue(p: { amp: number; period: number; phase: number; base?: number }, t: number): number {
  return (p.base ?? 0) + p.amp * Math.sin(2 * Math.PI * (t / p.period - p.phase));
}
/** A chain's link `i` as the producer keys it (rig-parts `idleMotion`): rotate at phase `phase + lag·i`, amplitude `amps[i]`, about 0. */
export const linkSine = (track: ChainTrack, i: number) => ({ amp: track.amps[i]!, period: track.period, phase: track.phase + track.lag * i, base: 0 });

/** rig-parts `periodFits`: true when `duration / period` is within 1e-9 of a whole number (and the period is positive). */
export function periodFits(duration: number, period: number): boolean {
  if (!finite(period) || period <= 0) return false;
  const cycles = duration / period;
  return Math.abs(cycles - Math.round(cycles)) <= PERIOD_SLACK;
}
/**
 * The periods offered: exactly the ones the producer accepts. `duration / period` must be a whole number n (periodFits),
 * so a period is `duration / n`; n = 0 is no period, so n runs from 1 (the whole idle) up to `MAX_CYCLES_OFFERED`.
 */
export function periodOffers(duration: number, max = MAX_CYCLES_OFFERED): { cycles: number; period: number }[] {
  return Array.from({ length: max }, (_, i) => ({ cycles: i + 1, period: duration / (i + 1) }));
}

/** rig-parts `pyRound` for the numbers its lines print (`toFixed` rounding; an exact binary tie is not reproduced). */
const round6 = (x: number) => Number(x.toFixed(6));
/** The producer's refusal line without its `FAIL  ` lead and its `(see rig-parts guide …)` tail: `CODE: object — detail`. */
const producerLine = (code: string, object: string, detail: string) => `${code}: ${object} — ${detail}`;

/**
 * Review's pre-checks, run before Apply on the idle the patch would produce, under the producer's names and in its words
 * (rig-parts `checkMotion`, `refuseSharedTargets`, the rig stage's `RIG_BLINK_INSIDE_IDLE`). Each line is the producer's
 * own line for the same config, less its `FAIL  ` lead and guide tail. Empty when none applies; the producer still
 * judges everything on Apply (`RIG_KEY_FRAME_UNTURNED` and `RIG_BLINK_HOLD_SPANS_A_FRAME` are left to it).
 */
export function precheck(source: IdleSource, state: IdleState): string[] {
  const out: string[] = [], p = 'config.motion', duration = source.duration, bones = new Set(source.bones);
  const claims = new Map<string, string[]>();
  const claim = (target: string, by: string) => claims.set(target, [...(claims.get(target) ?? []), by]);
  const periodLine = (at: string, period: number) => {
    if (!finite(period) || period <= 0 || periodFits(duration, period)) return;
    out.push(producerLine('CONFIG_PERIOD_DIVIDES_DURATION', at, `is ${period} s against a ${duration} s idle, ${(duration / period).toFixed(4)} cycles; a whole number of cycles is required or the loop's last frame is not its first`));
  };
  orderedEntries(state).forEach(({ track }, i) => {
    const at = `${p}.tracks[${i}]`;
    if (isChain(track)) {
      periodLine(`${at}.period`, track.period);
      const links = chainLinks(source, track.chain);
      if (links === undefined) out.push(producerLine('CONFIG_NAME_RESOLVES', `${at}.chain`, `is ${JSON.stringify(track.chain)}; a chain declared in config.bones is required`));
      else for (let k = 0; k < links; k++) claim(`${track.chain}${k}.rotate`, `${at} (chain "${track.chain}", link ${k})`);
      return;
    }
    if (!bones.has(track.bone)) out.push(producerLine('CONFIG_NAME_RESOLVES', `${at}.bone`, `is ${JSON.stringify(track.bone)}; a declared bone is required`));
    else claim(`${track.bone}.${track.prop}`, at);
    periodLine(`${at}.period`, track.period);
  });
  const blink = state.blink;
  if (blink) {
    const groups: ['eyes' | 'brows', string][] = [['eyes', 'scaley'], ...(blink.brows !== undefined && blink.brow_drop !== undefined ? [['brows', 'translatey'] as ['brows', string]] : [])];
    for (const [key, prop] of groups) {
      const first = new Map<string, number>();
      (blink[key] ?? []).forEach((name, k) => { if (!first.has(name)) first.set(name, k); });
      for (const [name, k] of first) if (bones.has(name)) claim(`${name}.${prop}`, `${p}.blink.${key}[${k}] (the blink's ${key} group, which keys ${prop} on every member)`);
    }
  }
  for (const [target, by] of claims) {
    if (by.length < 2) continue;
    out.push(producerLine('CONFIG_BONE_PROPERTY_KEYED_ONCE', `bone property "${target}"`, `is keyed by ${by.length} tracks: ${by.join(' and ')}; one track per bone property is required — the idle would hold ${by.length} timelines on ${target}, and rigc refuses two tracks on one bone property. Merge them into one track, or key another property or bone`));
  }
  if (blink) {
    const span = blinkSpan(blink);
    if (!(blink.t > 0 && blink.t + span < duration)) out.push(producerLine('RIG_BLINK_INSIDE_IDLE', `${p}.blink.t`, `is ${blink.t} s; the blink's keys run from t to t + ${round6(span)} s between the idle's first key at 0 and its last at ${duration} s, so 0 < t < ${round6(duration - span)} is required`));
  }
  return out;
}

// ---- which bone the idle keys, and what the preview writes ---------------------------------------------------------

/**
 * Where the inspected idle keys each config track (#104): read off the handoff rig's `motion.json` (the idle's track
 * bones) and `rig.json` (`invariants.idleDrivesMeshes`, which `rig --idle-keys direct` declares). `keyed` maps
 * `<config bone>.<prop>` to the bone the idle keys — `<bone>_ctl` when the rig stage moved the keys to a control.
 */
/** `GET /api/rebuild`'s `idle`: the config's idle and where the inspected idle keys it. */
export interface IdleStatus { source: IdleSourceResult; keying: IdleKeying | { error: string } }
export interface IdleKeying { keys: 'ctl' | 'direct'; source: string; keyed: Record<string, string>; controls: string[] }
export function idleKeying(rig: unknown, motion: unknown): IdleKeying | { error: string } {
  if (!isObject(rig) || !Array.isArray(rig.bones)) return { error: 'IDLE_KEYS_UNKNOWN: the handoff rig.json has no bones list' };
  const idle = isObject(motion) && isObject(motion.animations) ? motion.animations.idle : undefined;
  if (!isObject(idle) || !Array.isArray(idle.tracks)) return { error: 'IDLE_KEYS_UNKNOWN: the handoff motion.json has no idle' };
  const parent = new Map<string, string | null>(rig.bones.filter(isObject).map(b => [String(b.name), typeof b.parent === 'string' ? b.parent : null]));
  // A control is `<bone>_ctl` whose child `<bone>` it parents (rig-parts `moveKeysToControls`).
  const configBone = (keyed: string) => keyed.endsWith(CONTROL_SUFFIX) && parent.get(keyed.slice(0, -CONTROL_SUFFIX.length)) === keyed ? keyed.slice(0, -CONTROL_SUFFIX.length) : keyed;
  const keyed: Record<string, string> = {}, groups = isObject(motion) && isObject(motion.groups) ? motion.groups : {};
  for (const t of idle.tracks) {
    if (!isObject(t) || typeof t.property !== 'string') continue;
    const members = typeof t.bone === 'string' ? [t.bone] : typeof t.group === 'string' && Array.isArray(groups[t.group]) ? (groups[t.group] as unknown[]).filter((m): m is string => typeof m === 'string') : [];
    for (const m of members) keyed[`${configBone(m)}.${t.property}`] = m;
  }
  const controls = [...parent.keys()].filter(n => configBone(n) !== n).sort();
  const direct = isObject(rig.invariants) && rig.invariants.idleDrivesMeshes !== undefined;
  return direct
    ? { keys: 'direct', source: 'rig.json declares invariants.idleDrivesMeshes (rig --idle-keys direct)', keyed, controls }
    : { keys: 'ctl', source: `rig.json declares no invariants.idleDrivesMeshes, so the rig was built under --idle-keys ctl (the producer's default; a rig with no mesh-bound keyed bone is the same under both)${controls.length ? `; the idle keys ${controls.length} control(s): ${controls.join(', ')}` : ''}`, keyed, controls };
}

/**
 * The bone the preview drives for `<bone>.<prop>`: the bone the inspected idle keys for it; else, for a property the
 * idle does not key yet, the bone itself under direct keys, `<bone>_ctl` when the model already has that control, the
 * bone itself when the idle keys it directly on another property (no mesh is weighted to it). Otherwise review cannot
 * know whether the producer adds a control, and the preview is refused by name.
 */
export function previewTarget(bone: string, prop: string, keying: IdleKeying, modelBones: ReadonlySet<string>): { bone: string } | { refusal: string } {
  const known = keying.keyed[`${bone}.${prop}`];
  let target: string | null = known ?? null;
  if (target === null) {
    if (keying.keys === 'direct') target = bone;
    else if (modelBones.has(bone + CONTROL_SUFFIX)) target = bone + CONTROL_SUFFIX;
    else if (Object.values(keying.keyed).includes(bone)) target = bone;
  }
  if (target === null) return { refusal: `IDLE_PREVIEW_TARGET_UNKNOWN: ${bone}.${prop} is not keyed by the inspected idle; under --idle-keys ctl the producer keys ${bone}${CONTROL_SUFFIX} instead when a mesh is weighted to ${bone}, which review does not decide — Apply decides` };
  if (!modelBones.has(target)) return { refusal: `IDLE_PREVIEW_BONE_ABSENT: ${target} is not a bone of the drawn model — Apply decides` };
  return { bone: target };
}

export type LocalChannel = 'rotation' | 'x' | 'y' | 'scaleX' | 'scaleY' | 'shearX' | 'shearY';
/** The bone local a property keys (play's `BoneLocals`). */
const CHANNEL: Readonly<Record<SingleProp, LocalChannel>> = { rotate: 'rotation', translatex: 'x', translatey: 'y', scalex: 'scaleX', scaley: 'scaleY', shearx: 'shearX', sheary: 'shearY' };
/** play's `LOCAL_CHANNELS`: a channel a bone does not state. */
export const SETUP_DEFAULT: Readonly<Record<LocalChannel, number>> = { rotation: 0, x: 0, y: 0, scaleX: 1, scaleY: 1, shearX: 0, shearY: 0 };
/** A keyed value as the bone local it poses (the Spine runtime's timelines, setup blend): a scale multiplies the setup, the rest add. */
const localValue = (prop: SingleProp, setup: number, v: number) => prop === 'scalex' || prop === 'scaley' ? setup * v : setup + v;
/** A property with no track: the bone holds its setup value. */
const STILL: Readonly<Record<SingleProp, number>> = { rotate: 0, translatex: 0, translatey: 0, scalex: 1, scaley: 1, shearx: 0, sheary: 0 };

export interface PreviewWrite { bone: string; channel: LocalChannel; prop: SingleProp; sine: { amp: number; period: number; phase: number; base: number } | null }
export interface PreviewPlan { writes: PreviewWrite[]; refusals: string[]; tracks: number }
/**
 * What the preview drives: every changed or added track (each chain link), and a removed track's bones held still. Each
 * write names the bone the idle keys (`previewTarget`) and its sine; a target review cannot know is refused by name and
 * left to Apply. Blink edits are not previewed (their keys are eased, not sines).
 */
export function previewPlan(source: IdleSource, state: IdleState, keying: IdleKeying, modelBones: ReadonlySet<string>): PreviewPlan {
  const writes: PreviewWrite[] = [], refusals: string[] = [];
  const add = (bone: string, prop: SingleProp, sine: PreviewWrite['sine']) => {
    const target = previewTarget(bone, prop, keying, modelBones);
    if ('refusal' in target) refusals.push(target.refusal); else writes.push({ bone: target.bone, channel: CHANNEL[prop], prop, sine });
  };
  const each = (track: IdleTrack, sine: (bone: string, prop: SingleProp, p: { amp: number; period: number; phase: number; base: number }) => void) => {
    if (isChain(track)) track.amps.forEach((_, i) => sine(`${track.chain}${i}`, 'rotate', linkSine(track, i)));
    else sine(track.bone, track.prop, { amp: track.amp, period: track.period, phase: track.phase, base: track.base ?? 0 });
  };
  let tracks = 0;
  const kept = new Set(state.entries.map(e => e.origin));
  source.tracks.forEach((track, i) => { if (!kept.has(i)) { tracks++; each(track, (bone, prop) => add(bone, prop, null)); } });
  for (const entry of state.entries) if (entryChanged(source, entry)) { tracks++; each(entry.track, (bone, prop, p) => add(bone, prop, p)); }
  return { writes, refusals, tracks };
}
/** The local a write holds at idle time `t` (`setup` is the bone's setup value of the channel). */
export function previewLocal(write: PreviewWrite, setup: number, t: number): number {
  return localValue(write.prop, setup, write.sine ? sineValue(write.sine, t) : STILL[write.prop]);
}
