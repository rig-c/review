import { cleanMotionNumber, compiledKeyTime, isMotionArray, isMotionNumber, type EasingTuple } from './animation-ops-curves.ts';
import { deleteKeyEdits, insertKeyEdits, keyValueEdits, retimeKeyEdits } from './animation-ops-apply-spans.ts';
import { applySpanReplacements, buildKeyEasingEdits, type SpanReplacement } from './animation-ops-format.ts';
import { resolveEditableTrack } from './animation-ops-gate.ts';
import { draftTrackToInspectionTrack } from './animation-ops-overlay.ts';
import type { AnimationSourceOp } from './animation-ops-parse.ts';
import { jsonValueSpan, resolveObjectNode } from './animation-ops-spans.ts';
import { isObject as isRecord } from './setup-mesh.ts';

export interface AppliedAnimationOpsResult {
  text: string;
  changedSpans: { start: number; end: number }[];
}

function requireEasing(
  name: string,
  local: unknown,
  fallback?: Readonly<Record<string, EasingTuple>>,
): EasingTuple {
  if (name === 'stepped') {
    throw new Error('ANIMATION_EASING_STEPPED_USE_CURVE: "stepped" is a curve mode; use curve: "stepped"');
  }
  // A local declaration shadows the rig even when that declaration is malformed.
  const tuple = isRecord(local) && Object.hasOwn(local, name)
    ? local[name]
    : fallback && Object.hasOwn(fallback, name) ? fallback[name] : undefined;
  if (typeof name !== 'string' || !name || !isMotionArray(tuple) || tuple.length !== 4) {
    throw new Error(`ANIMATION_EASING_UNKNOWN: unknown easing "${name}"`);
  }
  return [tuple[0]!, tuple[1]!, tuple[2]!, tuple[3]!];
}

/**
 * Apply a single pure source operation to a `rigc-motion/1` JSON string,
 * touching only the target value/key span(s) and any curve handle spans coupled
 * by Law 1 or Law 2.
 */
export function applyAnimationOp(
  text: string,
  op: AnimationSourceOp,
  baseText?: string,
  fallbackEasings?: Readonly<Record<string, EasingTuple>>,
  hasTurnDial?: boolean,
): AppliedAnimationOpsResult {
  const { doc, classification, keys } = resolveEditableTrack(text, op.animation, op.track, hasTurnDial);
  const channels = classification.channels;
  const keysPath = ['animations', op.animation, 'tracks', op.track, 'keys'] as const;
  const track = { text, keysPath, keys, channels, baseText };

  const trackLabel = `animation "${op.animation}" track ${op.track} ("${classification.target}.${classification.property}")`;

  let easings: Map<string, EasingTuple> | undefined;
  function useEasing(name: string) {
    easings ??= new Map<string, EasingTuple>();
    if (!easings.has(name)) easings.set(name, requireEasing(name, doc.easings, fallbackEasings));
  }
  // Legacy stepped easing is already a hold and does not require a named tuple.
  for (const key of keys) {
    if (key.ease !== undefined && key.ease !== 'stepped') useEasing(key.ease);
    if (key.curve !== undefined && key.curve !== 'stepped' &&
        (!isMotionArray(key.curve) || key.curve.length !== channels * 4)) {
      throw new Error(`ANIMATION_CURVE_INVALID: expected ${channels * 4} finite numbers`);
    }
  }

  function finish(edits: SpanReplacement[]): AppliedAnimationOpsResult {
    const result = applySpanReplacements(text, edits);
    if (!easings || !edits.length) return result;
    // Finite normalized handles can overflow after scaling by the edited segment.
    // Project the stored literals and new neighbors exactly as preview does.
    type DraftTrack = Parameters<typeof draftTrackToInspectionTrack>[0];
    const draft = JSON.parse(result.text) as { animations: Record<string, { tracks: DraftTrack[] }> };
    const edited = draft.animations[op.animation]!.tracks[op.track]!;
    const projected = draftTrackToInspectionTrack(edited, undefined, Object.fromEntries(easings));
    for (const key of projected.keys) {
      if (Array.isArray(key.curve) && !isMotionArray(key.curve)) {
        throw new Error('ANIMATION_NUMBER_NONFINITE: named easing handle');
      }
    }
    return result;
  }

  if (op.op === 'set_key_time') {
    if (!Number.isInteger(op.key) || op.key < 0 || op.key >= keys.length) {
      throw new Error(
        `ANIMATION_KEY_OUT_OF_RANGE: ${trackLabel} key index ${op.key} out of [0, ${keys.length - 1}]`,
      );
    }
    if (!isMotionNumber(op.time) || op.time < 0) {
      throw new Error(
        `ANIMATION_KEY_TIME_INVALID: ${trackLabel} key ${op.key} time must be a finite number >= 0, got ${String(op.time)}`,
      );
    }
    return finish(retimeKeyEdits(track, op.key, op.time, trackLabel));
  }

  if (op.op === 'set_key_value') {
    if (!Number.isInteger(op.key) || op.key < 0 || op.key >= keys.length) {
      throw new Error(`ANIMATION_KEY_OUT_OF_RANGE: key index ${op.key} out of [0, ${keys.length - 1}]`);
    }
    const currentKey = keys[op.key]!;
    const nextValues = [...currentKey.v];

    if (op.channel !== undefined) {
      if (!Number.isInteger(op.channel) || op.channel < 0 || op.channel >= channels) {
        throw new Error(`ANIMATION_CHANNEL_OUT_OF_RANGE: channel ${op.channel} out of [0, ${channels - 1}]`);
      }
      if (!isMotionNumber(op.value)) {
        throw new Error(`ANIMATION_VALUE_INVALID: expected finite number for channel ${op.channel}`);
      }
      nextValues[op.channel] = op.value;
    } else {
      if (!isMotionArray(op.value) || op.value.length !== channels) {
        throw new Error(`ANIMATION_VALUE_INVALID: expected array of ${channels} finite number(s)`);
      }
      for (let c = 0; c < channels; c++) {
        nextValues[c] = op.value[c]!;
      }
    }
    return finish(keyValueEdits(track, op.key, nextValues));
  }

  if (op.op === 'set_key_curve') {
    if (!Number.isInteger(op.key) || op.key < 0 || op.key >= keys.length) {
      throw new Error(`ANIMATION_KEY_OUT_OF_RANGE: key index ${op.key} out of [0, ${keys.length - 1}]`);
    }
    if (op.curve !== null && op.key === keys.length - 1) {
      throw new Error('ANIMATION_LAST_KEY_CURVE: the last key of a track cannot carry a curve');
    }
    if (op.curve !== null && op.curve !== 'stepped') {
      if (!isMotionArray(op.curve) || op.curve.length !== channels * 4) {
        throw new Error(
          `ANIMATION_CURVE_INVALID: curve must be "stepped", null, or ${channels * 4} finite numbers`,
        );
      }
    }
    const keyObj = resolveObjectNode(text, [...keysPath, op.key]);
    const baseCurveSpan = baseText ? jsonValueSpan(baseText, [...keysPath, op.key, 'curve']) : null;
    const baseCurveRaw =
      baseCurveSpan && baseText ? baseText.slice(baseCurveSpan.start, baseCurveSpan.end) : undefined;
    const edits = buildKeyEasingEdits(text, keyObj, { curve: op.curve, ease: null }, baseCurveRaw);
    return finish(edits);
  }

  if (op.op === 'set_key_ease') {
    if (!Number.isInteger(op.key) || op.key < 0 || op.key >= keys.length) {
      throw new Error(`ANIMATION_KEY_OUT_OF_RANGE: key index ${op.key} out of [0, ${keys.length - 1}]`);
    }
    if (op.ease !== null && op.key === keys.length - 1) {
      throw new Error('ANIMATION_LAST_KEY_EASING: the last key of a track cannot carry an easing');
    }
    if (op.ease !== null) useEasing(op.ease);
    const keyObj = resolveObjectNode(text, [...keysPath, op.key]);
    const edits = buildKeyEasingEdits(text, keyObj, { ease: op.ease, curve: null });
    return finish(edits);
  }

  if (op.op === 'insert_key') {
    if (!isMotionNumber(op.time) || op.time < 0) {
      throw new Error(`ANIMATION_KEY_TIME_INVALID: key time must be a finite number >= 0, got ${String(op.time)}`);
    }
    const insertTime = cleanMotionNumber(op.time);
    const storedTime = compiledKeyTime(insertTime);
    if (keys.some((k) => compiledKeyTime(k.t) === storedTime)) {
      throw new Error(`ANIMATION_KEY_DUPLICATE_TIME: a key already exists at t=${insertTime}`);
    }
    if (!isMotionArray(op.value) || op.value.length !== channels) {
      throw new Error(`ANIMATION_VALUE_INVALID: expected ${channels} finite channel value(s)`);
    }
    if (op.curve !== undefined && op.ease !== undefined) {
      throw new Error('ANIMATION_KEY_EASING_AND_CURVE: a key cannot carry both ease and curve');
    }
    const insertIndex = keys.findIndex((k) => k.t > insertTime);
    const targetIdx = insertIndex === -1 ? keys.length : insertIndex;
    const previous = keys[targetIdx - 1];
    const following = keys[targetIdx];
    if ((previous && compiledKeyTime(previous.t) > storedTime) ||
        (following && storedTime > compiledKeyTime(following.t))) {
      throw new Error(`ANIMATION_KEY_ORDER: invalid segment [${previous?.t ?? insertTime}, ${following?.t ?? insertTime}]`);
    }
    const isLast = targetIdx === keys.length;
    if (isLast && op.curve !== undefined) {
      throw new Error('ANIMATION_LAST_KEY_CURVE: the last key of a track cannot carry a curve');
    }
    if (isLast && op.ease !== undefined) {
      throw new Error('ANIMATION_LAST_KEY_EASING: the last key of a track cannot carry an easing');
    }
    if (op.curve !== undefined && op.curve !== 'stepped') {
      if (!isMotionArray(op.curve) || op.curve.length !== channels * 4) {
        throw new Error(`ANIMATION_CURVE_INVALID: expected ${channels * 4} finite numbers`);
      }
    }
    if (op.ease !== undefined) useEasing(op.ease);

    return finish(insertKeyEdits(track, targetIdx, {
      t: insertTime, v: op.value, ease: op.ease, curve: op.curve,
    }));
  }

  if (op.op === 'delete_key') {
    if (!Number.isInteger(op.key) || op.key < 0 || op.key >= keys.length) {
      throw new Error(
        `ANIMATION_KEY_OUT_OF_RANGE: ${trackLabel} key index ${op.key} out of [0, ${keys.length - 1}]`,
      );
    }
    if (keys.length <= 1) {
      throw new Error(
        `ANIMATION_TRACK_MIN_KEYS: ${trackLabel} cannot delete key ${op.key}; cannot delete the only key on a track (has ${keys.length})`,
      );
    }
    return finish(deleteKeyEdits(track, op.key));
  }

  const exhaustive: never = op;
  throw new Error(`ANIMATION_OP_UNKNOWN: ${JSON.stringify(exhaustive)}`);
}
