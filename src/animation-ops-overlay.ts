import {
  CHANNELS,
  type AnimationInspection,
  type InspectionTrack,
  type StoredKey,
} from './animation-inspection.ts';
import { compiledKeyTime, type EasingTuple } from './animation-ops-curves.ts';
import { classifyAnimationTracks } from './animation-ops-gate.ts';
import { isRecord } from './checkpoint-evidence-packet.ts';

const f32 = Math.fround;

function resolveKeyCurveForInspection(
  key: { t: number; v: readonly number[]; ease?: string; curve?: readonly number[] | 'stepped' },
  nextKey: { t: number; v: readonly number[] } | undefined,
  easings: Readonly<Record<string, EasingTuple>> | undefined,
): number[] | 'stepped' | undefined {
  if (!nextKey) return undefined;
  if (key.curve !== undefined) {
    return key.curve === 'stepped' ? 'stepped' : key.curve.map(f32);
  }
  if (key.ease === undefined) return undefined;
  if (key.ease === 'stepped') return 'stepped';
  const handles = easings?.[key.ease];
  if (!handles || handles.length !== 4) return undefined;
  const isHold =
    key.v.length === nextKey.v.length && key.v.every((v, c) => f32(v) === f32(nextKey.v[c]!));
  if (isHold) return 'stepped';
  const [hx1, hy1, hx2, hy2] = handles;
  const dt = nextKey.t - key.t;
  const out: number[] = [];
  for (let c = 0; c < key.v.length; c++) {
    const v1 = key.v[c]!;
    const dv = nextKey.v[c]! - v1;
    out.push(
      f32(key.t + dt * hx1),
      f32(v1 + dv * hy1),
      f32(key.t + dt * hx2),
      f32(v1 + dv * hy2),
    );
  }
  return out;
}

/**
 * Project an editable bone value track from a `rigc-motion/1` document into an
 * `InspectionTrack` so `evaluateStoredChannel` and `evaluateBoneLocals` in
 * `src/animation-inspection.ts` evaluate pending edits directly with no second evaluator.
 */
export function draftTrackToInspectionTrack(
  track: {
    bone: string;
    property: string;
    keys: ReadonlyArray<{
      t: number;
      v: readonly number[];
      ease?: string;
      curve?: readonly number[] | 'stepped';
    }>;
  },
  pointer = `/draft/bones/${track.bone}/${track.property}`,
  easings?: Readonly<Record<string, EasingTuple>>,
): InspectionTrack {
  const channelSpec = CHANNELS[track.property];
  if (!Object.hasOwn(CHANNELS, track.property) || !channelSpec) {
    throw new Error(`ANIMATION_TRACK_READ_ONLY: unsupported bone property "${track.property}"`);
  }
  const storedKeys: StoredKey[] = track.keys.map((k, idx) => {
    const entry: StoredKey = { time: compiledKeyTime(k.t) };
    channelSpec.forEach((ch, c) => {
      entry[ch.field] = f32(k.v[c]!);
    });
    const curve = resolveKeyCurveForInspection(k, track.keys[idx + 1], easings);
    if (curve !== undefined) {
      entry.curve = curve;
    }
    return entry;
  });
  return {
    kind: 'bone',
    target: track.bone,
    name: track.property,
    pointer,
    keys: storedKeys,
  };
}

/**
 * Overlay all editable bone value tracks from a draft `rigc-motion/1` text onto
 * an existing `AnimationInspection`, returning a new `AnimationInspection` that
 * `evaluateStoredChannel` and `evaluateBoneLocals` can evaluate at any time `t`.
 */
export function overlayDraftOnInspection(
  inspection: AnimationInspection,
  draftMotionText: string,
  fallbackEasings?: Readonly<Record<string, EasingTuple>>,
): AnimationInspection {
  const doc = JSON.parse(draftMotionText) as Record<string, unknown>;
  if (!isRecord(doc.animations)) return inspection;
  const anim = doc.animations[inspection.name];
  if (!isRecord(anim) || !Array.isArray(anim.tracks)) return inspection;
  const rawTracks = anim.tracks as unknown[];

  const easings: Readonly<Record<string, EasingTuple>> | undefined =
    isRecord(doc.easings) || fallbackEasings
      ? {
          ...(fallbackEasings ?? {}),
          ...(isRecord(doc.easings) ? (doc.easings as Readonly<Record<string, EasingTuple>>) : {}),
        }
      : undefined;
  const classifications = classifyAnimationTracks(doc, inspection.name);
  const replacementByKey = new Map<string, InspectionTrack>();

  classifications.forEach((cls, idx) => {
    if (!cls.editable || !inspection.bones.some(bone => bone.name === cls.target)) return;
    const rawTrack = rawTracks[idx] as {
      bone: string;
      property: string;
      keys: ReadonlyArray<{
        t: number;
        v: readonly number[];
        ease?: string;
        curve?: readonly number[] | 'stepped';
      }>;
    };
    const key = `${rawTrack.bone}\0${rawTrack.property}`;
    const existing = inspection.tracks.find(
      (t) => t.kind === 'bone' && t.target === rawTrack.bone && t.name === rawTrack.property,
    );
    replacementByKey.set(
      key,
      draftTrackToInspectionTrack(
        rawTrack,
        existing?.pointer ?? `/animations/0/bones/${idx}/timelines/0`,
        easings,
      ),
    );
  });

  const usedKeys = new Set<string>();
  const nextTracks: InspectionTrack[] = inspection.tracks.map((t) => {
    if (t.kind !== 'bone') return t;
    const key = `${t.target}\0${t.name}`;
    const rep = replacementByKey.get(key);
    if (!rep) return t;
    usedKeys.add(key);
    return rep;
  });

  for (const [key, rep] of replacementByKey.entries()) {
    if (!usedKeys.has(key)) nextTracks.push(rep);
  }

  return {
    ...inspection,
    tracks: nextTracks,
  };
}
