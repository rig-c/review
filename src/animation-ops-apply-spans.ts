import { cleanMotionNumber, compiledKeyTime, retimeCurveX, translateCurveY } from './animation-ops-curves.ts';
import {
  buildCurveElementsReplacement,
  buildKeyEasingEdits,
  detectKeyObjectStyle,
  formatKeyObjectLiteral,
  formatNumberWithRawStyle,
  type SpanReplacement,
} from './animation-ops-format.ts';
import type { MotionKey } from './animation-ops-gate-keys.ts';
import {
  jsonValueSpan,
  readRawArrayElements,
  resolveArrayNode,
  resolveObjectNode,
} from './animation-ops-spans.ts';

interface TrackSpans {
  text: string;
  keysPath: readonly (string | number)[];
  keys: readonly MotionKey[];
  channels: number;
  baseText?: string;
}

function curveEdits(
  { text, keysPath, baseText }: TrackSpans,
  index: number,
  curve: number[],
): SpanReplacement[] {
  const key = resolveObjectNode(text, [...keysPath, index]);
  const baseCurve = readRawArrayElements(baseText, [...keysPath, index, 'curve']);
  return buildCurveElementsReplacement(text, key, curve, baseCurve);
}

export function retimeKeyEdits(
  track: TrackSpans,
  index: number,
  time: number,
  trackLabel: string,
): SpanReplacement[] {
  const { text, keysPath, keys, channels, baseText } = track;
  const currentKey = keys[index]!;
  const tSpan = jsonValueSpan(text, [...keysPath, index, 't']);
  if (!tSpan) throw new Error('ANIMATION_SPAN_NOT_FOUND: key.t');
  const rawT = text.slice(tSpan.start, tSpan.end);
  const baseTSpan = baseText ? jsonValueSpan(baseText, [...keysPath, index, 't']) : null;
  const baseRawT = baseTSpan && baseText ? baseText.slice(baseTSpan.start, baseTSpan.end) : undefined;
  // Retime against the literal that will actually be stored, including restored base precision.
  const nextTimeStr = formatNumberWithRawStyle(time, rawT, baseRawT);
  const nextTime = Number(nextTimeStr);
  if (currentKey.t === nextTime) return [];
  const prevKey = index > 0 ? keys[index - 1] : undefined;
  const nextKey = index + 1 < keys.length ? keys[index + 1] : undefined;
  if (prevKey && (nextTime <= prevKey.t || compiledKeyTime(nextTime) <= compiledKeyTime(prevKey.t))) {
    throw new Error(
      `ANIMATION_KEY_ORDER: ${trackLabel} key ${index} time ${nextTime} must be > previous key ${index - 1} time ${prevKey.t}`,
    );
  }
  if (nextKey && (nextTime >= nextKey.t || compiledKeyTime(nextTime) >= compiledKeyTime(nextKey.t))) {
    throw new Error(
      `ANIMATION_KEY_ORDER: ${trackLabel} key ${index} time ${nextTime} must be < next key ${index + 1} time ${nextKey.t}`,
    );
  }

  const edits: SpanReplacement[] = [{ start: tSpan.start, end: tSpan.end, replacement: nextTimeStr }];

  // Law 1 on previous key's curve if segment [prevKey.t, currentKey.t] -> [prevKey.t, nextTime]
  if (prevKey && Array.isArray(prevKey.curve)) {
    edits.push(...curveEdits(track, index - 1, retimeCurveX(
      prevKey.curve, channels, prevKey.t, currentKey.t, prevKey.t, nextTime,
    )));
  }
  if (nextKey && Array.isArray(currentKey.curve)) {
    edits.push(...curveEdits(track, index, retimeCurveX(
      currentKey.curve, channels, currentKey.t, nextKey.t, nextTime, nextKey.t,
    )));
  }
  return edits;
}

export function keyValueEdits(
  track: TrackSpans,
  index: number,
  nextValues: readonly number[],
): SpanReplacement[] {
  const { text, keysPath, keys, channels, baseText } = track;
  const currentKey = keys[index]!;
  // Only a changed literal can move an endpoint-owned handle.
  const deltas = nextValues.map(() => 0);
  const edits: SpanReplacement[] = [];
  const vArray = resolveArrayNode(text, [...keysPath, index, 'v']);
  const baseVElems = readRawArrayElements(baseText, [...keysPath, index, 'v']);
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

  if (edits.length === 0) return [];

  // Law 2 on current key's outgoing handle cy1
  if (index + 1 < keys.length && Array.isArray(currentKey.curve)) {
    const translatedCurr = translateCurveY(currentKey.curve, channels, 'outgoing', deltas);
    edits.push(...curveEdits(track, index, translatedCurr));
  }

  // Law 2 on previous key's incoming handle cy2
  const prevKey = index > 0 ? keys[index - 1] : undefined;
  if (prevKey && Array.isArray(prevKey.curve)) {
    const translatedPrev = translateCurveY(prevKey.curve, channels, 'incoming', deltas);
    edits.push(...curveEdits(track, index - 1, translatedPrev));
  }
  return edits;
}

// Insertion and deletion both change the right endpoint of the preceding segment.
// Its new neighbor need not have the same index in the base document.
function retimeBeforeSplice(
  { text, keysPath, keys, channels }: TrackSpans,
  index: number,
  nextTime: number,
): SpanReplacement[] {
  const previous = keys[index - 1];
  const current = keys[index];
  if (!previous || !current || !Array.isArray(previous.curve)) return [];
  const curve = retimeCurveX(previous.curve, channels, previous.t, current.t, previous.t, nextTime);
  const key = resolveObjectNode(text, [...keysPath, index - 1]);
  return buildCurveElementsReplacement(text, key, curve);
}

export function insertKeyEdits(
  track: TrackSpans,
  index: number,
  key: Parameters<typeof formatKeyObjectLiteral>[1],
): SpanReplacement[] {
  const { text, keysPath } = track;
  const keysArray = resolveArrayNode(text, keysPath);
  const refKeyIndex = index > 0 ? index - 1 : 0;
  const refKeyObj = resolveObjectNode(text, [...keysPath, refKeyIndex]);
  const style = detectKeyObjectStyle(text, refKeyObj);
  const newKeyLiteral = formatKeyObjectLiteral(style, key);

  let elemSep = style.memberSep;
  if (keysArray.elements.length >= 2) {
    const sepIdx = Math.min(refKeyIndex, keysArray.elements.length - 2);
    elemSep = text.slice(
      keysArray.elements[sepIdx]!.end,
      keysArray.elements[sepIdx + 1]!.start,
    );
  } else if (keysArray.elements.length === 1) {
    const lead = text.slice(keysArray.start + 1, keysArray.elements[0]!.start);
    elemSep = lead.includes('\n') ? `,${lead}` : style.memberSep;
  }

  const edits = retimeBeforeSplice(track, index, key.t);
  const at = index > 0 ? keysArray.elements[index - 1]!.end : keysArray.elements[0]!.start;
  const replacement = index > 0 ? elemSep + newKeyLiteral : newKeyLiteral + elemSep;
  edits.push({ start: at, end: at, replacement });
  return edits;
}

export function deleteKeyEdits(track: TrackSpans, index: number): SpanReplacement[] {
  const { text, keysPath, keys } = track;
  const keysArray = resolveArrayNode(text, keysPath);
  const edits: SpanReplacement[] = [];

  // If deleting the last key, strip any curve/ease on the new last key (key - 1)
  if (index === keys.length - 1) {
    const newLastKey = keys[index - 1]!;
    if (newLastKey.curve !== undefined || newLastKey.ease !== undefined) {
      const prevKeyObj = resolveObjectNode(text, [...keysPath, index - 1]);
      edits.push(...buildKeyEasingEdits(text, prevKeyObj, { curve: null, ease: null }));
    }
  } else if (index > 0) {
    edits.push(...retimeBeforeSplice(track, index, keys[index + 1]!.t));
  }

  if (index > 0) {
    const prevElem = keysArray.elements[index - 1]!;
    const currElem = keysArray.elements[index]!;
    edits.push({ start: prevElem.end, end: currElem.end, replacement: '' });
  } else {
    const currElem = keysArray.elements[0]!;
    const nextElem = keysArray.elements[1]!;
    edits.push({ start: currElem.start, end: nextElem.start, replacement: '' });
  }
  return edits;
}
