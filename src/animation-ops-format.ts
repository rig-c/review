import { cleanMotionNumber, isMotionArray } from './animation-ops-curves.ts';
import { scanNode, type ParsedObjectSpan } from './animation-ops-spans.ts';

import { assertMotionNumbers, detectKeyObjectStyle, formatNumberArray, formatNumberWithRawStyle } from './animation-ops-format-literals.ts';
export { detectKeyObjectStyle, formatKeyObjectLiteral, formatNumberWithRawStyle } from './animation-ops-format-literals.ts';

export interface SpanReplacement {
  start: number;
  end: number;
  replacement: string;
}

function removeObjectMemberEdit(
  keyObj: ParsedObjectSpan,
  memberIndex: number,
): SpanReplacement {
  const target = keyObj.members[memberIndex]!;
  if (keyObj.members.length === 1) {
    return { start: target.keyStart, end: target.valueEnd, replacement: '' };
  }
  if (memberIndex > 0) {
    const prev = keyObj.members[memberIndex - 1]!;
    return { start: prev.valueEnd, end: target.valueEnd, replacement: '' };
  }
  const next = keyObj.members[1]!;
  return { start: target.keyStart, end: next.keyStart, replacement: '' };
}

/**
 * Produce the minimal span replacements on `keyObj` to set or clear `curve` / `ease`
 * while enforcing Rule R6 (`ease` XOR `curve`).
 */
export function buildKeyEasingEdits(
  text: string,
  keyObj: ParsedObjectSpan,
  nextState: { curve?: readonly number[] | 'stepped' | null; ease?: string | null },
  baseCurveRawValue?: string,
): SpanReplacement[] {
  const style = detectKeyObjectStyle(text, keyObj);
  const easeIdx = keyObj.members.findIndex((m) => m.key === 'ease');
  const curveIdx = keyObj.members.findIndex((m) => m.key === 'curve');

  const wantCurve = Object.hasOwn(nextState, 'curve') ? nextState.curve ?? null : null;
  const wantEase = Object.hasOwn(nextState, 'ease') ? nextState.ease ?? null : null;

  // Case 1: clear both ease and curve
  if (wantCurve === null && wantEase === null) {
    const edits: SpanReplacement[] = [];
    if (easeIdx >= 0 && curveIdx >= 0) {
      const firstIdx = Math.min(easeIdx, curveIdx);
      const secondIdx = Math.max(easeIdx, curveIdx);
      if (firstIdx > 0 && secondIdx === firstIdx + 1) {
        const prev = keyObj.members[firstIdx - 1]!;
        const second = keyObj.members[secondIdx]!;
        edits.push({ start: prev.valueEnd, end: second.valueEnd, replacement: '' });
        return edits;
      }
    }
    if (easeIdx >= 0) edits.push(removeObjectMemberEdit(keyObj, easeIdx));
    if (curveIdx >= 0) edits.push(removeObjectMemberEdit(keyObj, curveIdx));
    return edits;
  }

  // Case 2: set curve (and remove ease if present)
  if (wantCurve !== null) {
    let formattedCurve =
      wantCurve === 'stepped'
        ? '"stepped"'
        : formatNumberArray(wantCurve, style.arraySep);
    let baseCurveElems: string[] | undefined;
    if (baseCurveRawValue !== undefined && Array.isArray(wantCurve)) {
      try {
        const node = scanNode(baseCurveRawValue, 0);
        if (node.kind === 'array' && node.elements.length === wantCurve.length && isMotionArray(JSON.parse(baseCurveRawValue))) {
          baseCurveElems = node.elements.map((e) => baseCurveRawValue.slice(e.start, e.end));
          if (baseCurveElems.every((raw, i) => Number(raw) === cleanMotionNumber(wantCurve[i]!))) {
            formattedCurve = baseCurveRawValue;
          }
        }
      } catch {
        // Malformed base data cannot supply literal spelling.
      }
    }

    if (curveIdx >= 0 && easeIdx < 0) {
      const curveMember = keyObj.members[curveIdx]!;
      if (Array.isArray(wantCurve)) {
        const existingNode = scanNode(text, curveMember.valueStart);
        if (existingNode.kind === 'array' && existingNode.elements.length === wantCurve.length) {
          return buildCurveElementsReplacement(text, keyObj, wantCurve, baseCurveElems);
        }
      }
      if (text.slice(curveMember.valueStart, curveMember.valueEnd) === formattedCurve) {
        return [];
      }
      return [
        {
          start: curveMember.valueStart,
          end: curveMember.valueEnd,
          replacement: formattedCurve,
        },
      ];
    }

    if (easeIdx >= 0 && curveIdx < 0) {
      const easeMember = keyObj.members[easeIdx]!;
      return [
        {
          start: easeMember.keyStart,
          end: easeMember.valueEnd,
          replacement: `"curve"${style.colonSep}${formattedCurve}`,
        },
      ];
    }

    const edits: SpanReplacement[] = [];
    if (easeIdx >= 0) edits.push(removeObjectMemberEdit(keyObj, easeIdx));
    if (curveIdx >= 0) {
      const curveMember = keyObj.members[curveIdx]!;
      edits.push({
        start: curveMember.valueStart,
        end: curveMember.valueEnd,
        replacement: formattedCurve,
      });
      return edits;
    }
    const lastMember = keyObj.members[keyObj.members.length - 1]!;
    edits.push({
      start: lastMember.valueEnd,
      end: lastMember.valueEnd,
      replacement: `${style.memberSep}"curve"${style.colonSep}${formattedCurve}`,
    });
    return edits;
  }

  // Case 3: set ease (and remove curve if present)
  const formattedEase = JSON.stringify(wantEase);
  if (easeIdx >= 0 && curveIdx < 0) {
    const easeMember = keyObj.members[easeIdx]!;
    if (text.slice(easeMember.valueStart, easeMember.valueEnd) === formattedEase) {
      return [];
    }
    return [
      {
        start: easeMember.valueStart,
        end: easeMember.valueEnd,
        replacement: formattedEase,
      },
    ];
  }
  if (curveIdx >= 0 && easeIdx < 0) {
    const curveMember = keyObj.members[curveIdx]!;
    return [
      {
        start: curveMember.keyStart,
        end: curveMember.valueEnd,
        replacement: `"ease"${style.colonSep}${formattedEase}`,
      },
    ];
  }
  const edits: SpanReplacement[] = [];
  if (curveIdx >= 0) edits.push(removeObjectMemberEdit(keyObj, curveIdx));
  if (easeIdx >= 0) {
    const easeMember = keyObj.members[easeIdx]!;
    edits.push({
      start: easeMember.valueStart,
      end: easeMember.valueEnd,
      replacement: formattedEase,
    });
    return edits;
  }
  const lastMember = keyObj.members[keyObj.members.length - 1]!;
  edits.push({
    start: lastMember.valueEnd,
    end: lastMember.valueEnd,
    replacement: `${style.memberSep}"ease"${style.colonSep}${formattedEase}`,
  });
  return edits;
}

export function buildCurveElementsReplacement(
  text: string,
  keyObj: ParsedObjectSpan,
  nextCurve: readonly number[],
  baseCurveRawElems?: readonly string[],
): SpanReplacement[] {
  const curveMember = keyObj.members.find((m) => m.key === 'curve');
  if (!curveMember) return [];
  const curveNode = scanNode(text, curveMember.valueStart);
  if (curveNode.kind !== 'array' || curveNode.elements.length !== nextCurve.length) {
    const style = detectKeyObjectStyle(text, keyObj);
    return [
      {
        start: curveMember.valueStart,
        end: curveMember.valueEnd,
        replacement: formatNumberArray(nextCurve, style.arraySep),
      },
    ];
  }
  assertMotionNumbers(nextCurve);
  const edits: SpanReplacement[] = [];
  for (let i = 0; i < nextCurve.length; i++) {
    const elem = curveNode.elements[i]!;
    const rawElem = text.slice(elem.start, elem.end);
    const nextStr = formatNumberWithRawStyle(
      nextCurve[i]!,
      rawElem,
      baseCurveRawElems && Object.hasOwn(baseCurveRawElems, i) ? baseCurveRawElems[i] : undefined,
    );
    if (rawElem !== nextStr) {
      edits.push({ start: elem.start, end: elem.end, replacement: nextStr });
    }
  }
  return edits;
}

export function applySpanReplacements(
  text: string,
  replacements: readonly SpanReplacement[],
): { text: string; changedSpans: { start: number; end: number }[] } {
  if (replacements.length === 0) {
    return { text, changedSpans: [] };
  }
  for (let i = 0; i < replacements.length; i++) {
    if (!Object.hasOwn(replacements, i)) throw new RangeError(`Missing span at index ${i}`);
    const { start, end } = replacements[i]!;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start > end || end > text.length) {
      throw new RangeError(`Invalid span [${start}, ${end}) for text of length ${text.length}`);
    }
  }
  const sorted = [...replacements].sort((a, b) => a.start - b.start || a.end - b.end);
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1]!;
    const curr = sorted[i]!;
    if (curr.start < prev.end) {
      throw new Error(
        `ANIMATION_OVERLAPPING_SPANS: [${prev.start}, ${prev.end}) overlaps [${curr.start}, ${curr.end})`,
      );
    }
  }

  let out = '';
  let cursor = 0;
  const changedSpans: { start: number; end: number }[] = [];
  for (const edit of sorted) {
    out += text.slice(cursor, edit.start);
    const newStart = out.length;
    out += edit.replacement;
    const newEnd = out.length;
    changedSpans.push({ start: newStart, end: newEnd });
    cursor = edit.end;
  }
  out += text.slice(cursor);
  return { text: out, changedSpans };
}
