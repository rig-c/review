import {
  cleanMotionNumber,
  compiledKeyTime,
  isMotionArray,
  isMotionNumber,
  retimeCurveX,
  translateCurveY,
  type EasingTuple,
} from './animation-ops-curves.ts';
import {
  applySpanReplacements,
  buildCurveElementsReplacement,
  buildKeyEasingEdits,
  detectKeyObjectStyle,
  formatKeyObjectLiteral,
  formatNumberWithRawStyle,
  type SpanReplacement,
} from './animation-ops-format.ts';
import { resolveEditableTrack } from './animation-ops-gate.ts';
import type { AnimationSourceOp } from './animation-ops-parse.ts';
import {
  jsonValueSpan,
  readRawArrayElements,
  resolveArrayNode,
  resolveObjectNode,
} from './animation-ops-spans.ts';
import { isRecord } from './checkpoint-evidence-packet.ts';

export interface AppliedAnimationOpsResult {
  text: string;
  changedSpans: { start: number; end: number }[];
}

function requireEasing(
  name: string,
  local: unknown,
  fallback?: Readonly<Record<string, EasingTuple>>,
): void {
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

  const trackLabel = `animation "${op.animation}" track ${op.track} ("${classification.target}.${classification.property}")`;

  // Existing segments share the same storage limits as inserted ones. Legacy stepped
  // easing is already a hold and does not require a named tuple.
  for (const key of keys) {
    if (key.ease !== undefined && key.ease !== 'stepped') requireEasing(key.ease, doc.easings, fallbackEasings);
    if (key.curve !== undefined && key.curve !== 'stepped' &&
        (!isMotionArray(key.curve) || key.curve.length !== channels * 4)) {
      throw new Error(`ANIMATION_CURVE_INVALID: expected ${channels * 4} finite numbers`);
    }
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
    const currentKey = keys[op.key]!;
    const tSpan = jsonValueSpan(text, [...keysPath, op.key, 't']);
    if (!tSpan) throw new Error('ANIMATION_SPAN_NOT_FOUND: key.t');
    const rawT = text.slice(tSpan.start, tSpan.end);
    const baseTSpan = baseText ? jsonValueSpan(baseText, [...keysPath, op.key, 't']) : null;
    const baseRawT = baseTSpan && baseText ? baseText.slice(baseTSpan.start, baseTSpan.end) : undefined;
    // Retime against the literal that will actually be stored, including restored base precision.
    const nextTimeStr = formatNumberWithRawStyle(op.time, rawT, baseRawT);
    const nextTime = Number(nextTimeStr);
    if (currentKey.t === nextTime) return { text, changedSpans: [] };
    const prevKey = op.key > 0 ? keys[op.key - 1] : undefined;
    const nextKey = op.key + 1 < keys.length ? keys[op.key + 1] : undefined;
    if (prevKey && (nextTime <= prevKey.t || compiledKeyTime(nextTime) <= compiledKeyTime(prevKey.t))) {
      throw new Error(
        `ANIMATION_KEY_ORDER: ${trackLabel} key ${op.key} time ${nextTime} must be > previous key ${op.key - 1} time ${prevKey.t}`,
      );
    }
    if (nextKey && (nextTime >= nextKey.t || compiledKeyTime(nextTime) >= compiledKeyTime(nextKey.t))) {
      throw new Error(
        `ANIMATION_KEY_ORDER: ${trackLabel} key ${op.key} time ${nextTime} must be < next key ${op.key + 1} time ${nextKey.t}`,
      );
    }

    const edits: SpanReplacement[] = [{ start: tSpan.start, end: tSpan.end, replacement: nextTimeStr }];

    // Law 1 on previous key's curve if segment [prevKey.t, currentKey.t] -> [prevKey.t, nextTime]
    if (prevKey && Array.isArray(prevKey.curve)) {
      const retimedPrev = retimeCurveX(
        prevKey.curve,
        channels,
        prevKey.t,
        currentKey.t,
        prevKey.t,
        nextTime,
      );
      const prevKeyObj = resolveObjectNode(text, [...keysPath, op.key - 1]);
      const basePrevCurve = readRawArrayElements(baseText, [...keysPath, op.key - 1, 'curve']);
      edits.push(...buildCurveElementsReplacement(text, prevKeyObj, retimedPrev, basePrevCurve));
    }

    // Law 1 on current key's curve if segment [currentKey.t, nextKey.t] -> [nextTime, nextKey.t]
    if (nextKey && Array.isArray(currentKey.curve)) {
      const retimedCurr = retimeCurveX(
        currentKey.curve,
        channels,
        currentKey.t,
        nextKey.t,
        nextTime,
        nextKey.t,
      );
      const currKeyObj = resolveObjectNode(text, [...keysPath, op.key]);
      const baseCurrCurve = readRawArrayElements(baseText, [...keysPath, op.key, 'curve']);
      edits.push(...buildCurveElementsReplacement(text, currKeyObj, retimedCurr, baseCurrCurve));
    }

    return applySpanReplacements(text, edits);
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

    // Only a changed literal can move an endpoint-owned handle.
    const deltas = nextValues.map(() => 0);
    const edits: SpanReplacement[] = [];
    const vArray = resolveArrayNode(text, [...keysPath, op.key, 'v']);
    const baseVElems = readRawArrayElements(baseText, [...keysPath, op.key, 'v']);
    for (let c = 0; c < channels; c++) {
      if (nextValues[c] === currentKey.v[c]) continue;
      const elemSpan = vArray.elements[c]!;
      const rawV = text.slice(elemSpan.start, elemSpan.end);
      const nextStr = formatNumberWithRawStyle(nextValues[c]!, rawV, baseVElems?.[c]);
      if (rawV !== nextStr) {
        deltas[c] = cleanMotionNumber(Number(nextStr) - currentKey.v[c]!);
        edits.push({ start: elemSpan.start, end: elemSpan.end, replacement: nextStr });
      }
    }

    if (edits.length === 0) return { text, changedSpans: [] };

    // Law 2 on current key's outgoing handle cy1
    if (op.key + 1 < keys.length && Array.isArray(currentKey.curve)) {
      const translatedCurr = translateCurveY(currentKey.curve, channels, 'outgoing', deltas);
      const currKeyObj = resolveObjectNode(text, [...keysPath, op.key]);
      const baseCurrCurve = readRawArrayElements(baseText, [...keysPath, op.key, 'curve']);
      edits.push(...buildCurveElementsReplacement(text, currKeyObj, translatedCurr, baseCurrCurve));
    }

    // Law 2 on previous key's incoming handle cy2
    const prevKey = op.key > 0 ? keys[op.key - 1] : undefined;
    if (prevKey && Array.isArray(prevKey.curve)) {
      const translatedPrev = translateCurveY(prevKey.curve, channels, 'incoming', deltas);
      const prevKeyObj = resolveObjectNode(text, [...keysPath, op.key - 1]);
      const basePrevCurve = readRawArrayElements(baseText, [...keysPath, op.key - 1, 'curve']);
      edits.push(...buildCurveElementsReplacement(text, prevKeyObj, translatedPrev, basePrevCurve));
    }

    return applySpanReplacements(text, edits);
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
    return applySpanReplacements(text, edits);
  }

  if (op.op === 'set_key_ease') {
    if (!Number.isInteger(op.key) || op.key < 0 || op.key >= keys.length) {
      throw new Error(`ANIMATION_KEY_OUT_OF_RANGE: key index ${op.key} out of [0, ${keys.length - 1}]`);
    }
    if (op.ease !== null && op.key === keys.length - 1) {
      throw new Error('ANIMATION_LAST_KEY_EASING: the last key of a track cannot carry an easing');
    }
    if (op.ease !== null) requireEasing(op.ease, doc.easings, fallbackEasings);
    const keyObj = resolveObjectNode(text, [...keysPath, op.key]);
    const edits = buildKeyEasingEdits(text, keyObj, { ease: op.ease, curve: null });
    return applySpanReplacements(text, edits);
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
    if (op.ease !== undefined) requireEasing(op.ease, doc.easings, fallbackEasings);

    const keysArray = resolveArrayNode(text, keysPath);
    const refKeyIndex = targetIdx > 0 ? targetIdx - 1 : 0;
    const refKeyObj = resolveObjectNode(text, [...keysPath, refKeyIndex]);
    const style = detectKeyObjectStyle(text, refKeyObj);
    const newKeyLiteral = formatKeyObjectLiteral(style, {
      t: insertTime,
      v: op.value.map(cleanMotionNumber),
      ease: op.ease,
      curve: op.curve,
    });

    let elemSep = style.memberSep;
    if (keysArray.elements.length >= 2) {
      const sepIdx = Math.min(targetIdx > 0 ? targetIdx - 1 : 0, keysArray.elements.length - 2);
      elemSep = text.slice(
        keysArray.elements[sepIdx]!.end,
        keysArray.elements[sepIdx + 1]!.start,
      );
    } else if (keysArray.elements.length === 1) {
      const lead = text.slice(keysArray.start + 1, keysArray.elements[0]!.start);
      elemSep = lead.includes('\n') ? `,${lead}` : style.memberSep;
    }

    const edits: SpanReplacement[] = [];

    // If inserted between [targetIdx - 1, targetIdx], retime previous key's numeric curve
    if (targetIdx > 0 && targetIdx < keys.length) {
      const prevKey = keys[targetIdx - 1]!;
      const nextKey = keys[targetIdx]!;
      if (Array.isArray(prevKey.curve)) {
        const retimedPrev = retimeCurveX(
          prevKey.curve,
          channels,
          prevKey.t,
          nextKey.t,
          prevKey.t,
          insertTime,
        );
        const prevKeyObj = resolveObjectNode(text, [...keysPath, targetIdx - 1]);
        edits.push(...buildCurveElementsReplacement(text, prevKeyObj, retimedPrev));
      }
    }

    if (targetIdx > 0) {
      const prevElem = keysArray.elements[targetIdx - 1]!;
      edits.push({
        start: prevElem.end,
        end: prevElem.end,
        replacement: `${elemSep}${newKeyLiteral}`,
      });
    } else {
      const firstElem = keysArray.elements[0]!;
      edits.push({
        start: firstElem.start,
        end: firstElem.start,
        replacement: `${newKeyLiteral}${elemSep}`,
      });
    }

    return applySpanReplacements(text, edits);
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

    const keysArray = resolveArrayNode(text, keysPath);
    const edits: SpanReplacement[] = [];

    // If deleting the last key, strip any curve/ease on the new last key (key - 1)
    if (op.key === keys.length - 1) {
      const newLastKey = keys[op.key - 1]!;
      if (newLastKey.curve !== undefined || newLastKey.ease !== undefined) {
        const prevKeyObj = resolveObjectNode(text, [...keysPath, op.key - 1]);
        edits.push(...buildKeyEasingEdits(text, prevKeyObj, { curve: null, ease: null }));
      }
    } else if (op.key > 0) {
      // Deleting an interior key: retime previous key's numeric curve to the new next key
      const prevKey = keys[op.key - 1]!;
      const currKey = keys[op.key]!;
      const nextKey = keys[op.key + 1]!;
      if (Array.isArray(prevKey.curve)) {
        const retimedPrev = retimeCurveX(
          prevKey.curve,
          channels,
          prevKey.t,
          currKey.t,
          prevKey.t,
          nextKey.t,
        );
        const prevKeyObj = resolveObjectNode(text, [...keysPath, op.key - 1]);
        edits.push(...buildCurveElementsReplacement(text, prevKeyObj, retimedPrev));
      }
    }

    if (op.key > 0) {
      const prevElem = keysArray.elements[op.key - 1]!;
      const currElem = keysArray.elements[op.key]!;
      edits.push({ start: prevElem.end, end: currElem.end, replacement: '' });
    } else {
      const currElem = keysArray.elements[0]!;
      const nextElem = keysArray.elements[1]!;
      edits.push({ start: currElem.start, end: nextElem.start, replacement: '' });
    }

    return applySpanReplacements(text, edits);
  }

  const exhaustive: never = op;
  throw new Error(`ANIMATION_OP_UNKNOWN: ${JSON.stringify(exhaustive)}`);
}
