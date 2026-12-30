import { cleanMotionNumber } from './animation-ops-curves.ts';
import { scanNode, type ParsedObjectSpan } from './animation-ops-spans.ts';

export interface SpanReplacement {
  start: number;
  end: number;
  replacement: string;
}

interface KeyObjectStyle {
  braceLead: string;
  braceTrail: string;
  colonSep: string;
  memberSep: string;
  arraySep: string;
}

export function detectKeyObjectStyle(text: string, keyObj: ParsedObjectSpan): KeyObjectStyle {
  const m0 = keyObj.members[0];
  const m1 = keyObj.members[1];
  const mLast = keyObj.members[keyObj.members.length - 1];
  const braceLead = m0 ? text.slice(keyObj.start + 1, m0.keyStart) : '';
  const braceTrail = mLast ? text.slice(mLast.valueEnd, keyObj.end - 1) : '';
  const colonSep = m0 ? text.slice(m0.keyEnd, m0.valueStart) : ': ';
  const memberSep = m0 && m1 ? text.slice(m0.valueEnd, m1.keyStart) : colonSep.includes(' ') ? ', ' : ',';

  let arraySep = colonSep.includes(' ') ? ', ' : ',';
  for (const m of keyObj.members) {
    const valNode = scanNode(text, m.valueStart);
    if (valNode.kind === 'array' && valNode.elements.length >= 2) {
      arraySep = text.slice(valNode.elements[0]!.end, valNode.elements[1]!.start);
      break;
    }
  }
  return { braceLead, braceTrail, colonSep, memberSep, arraySep };
}

function formatNumberArray(values: readonly number[], sep: string): string {
  return `[${values.map((v) => String(cleanMotionNumber(v))).join(sep)}]`;
}

export function formatKeyObjectLiteral(
  style: KeyObjectStyle,
  key: {
    t: number;
    v: readonly number[];
    ease?: string;
    curve?: readonly number[] | 'stepped';
  },
): string {
  const parts: string[] = [
    `"t"${style.colonSep}${String(cleanMotionNumber(key.t))}`,
    `"v"${style.colonSep}${formatNumberArray(key.v, style.arraySep)}`,
  ];
  if (key.ease !== undefined) {
    parts.push(`"ease"${style.colonSep}${JSON.stringify(key.ease)}`);
  }
  if (key.curve !== undefined) {
    const curveStr =
      key.curve === 'stepped'
        ? '"stepped"'
        : formatNumberArray(key.curve, style.arraySep);
    parts.push(`"curve"${style.colonSep}${curveStr}`);
  }
  return `{${style.braceLead}${parts.join(style.memberSep)}${style.braceTrail}}`;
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

  const wantCurve = nextState.curve !== undefined ? nextState.curve : null;
  const wantEase = nextState.ease !== undefined ? nextState.ease : null;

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
        if (node.kind === 'array' && node.elements.length === wantCurve.length) {
          baseCurveElems = node.elements.map((e) => baseCurveRawValue.slice(e.start, e.end));
          if (baseCurveElems.every((raw, i) => Number(raw) === cleanMotionNumber(wantCurve[i]!))) {
            formattedCurve = baseCurveRawValue;
          }
        }
      } catch {
        // ignore
      }
    }

    if (curveIdx >= 0 && easeIdx < 0) {
      const curveMember = keyObj.members[curveIdx]!;
      if (Array.isArray(wantCurve)) {
        const existingNode = scanNode(text, curveMember.valueStart);
        if (existingNode.kind === 'array' && existingNode.elements.length === wantCurve.length) {
          const elemEdits: SpanReplacement[] = [];
          for (let i = 0; i < wantCurve.length; i++) {
            const elem = existingNode.elements[i]!;
            const rawElem = text.slice(elem.start, elem.end);
            const nextStr = formatNumberWithRawStyle(wantCurve[i]!, rawElem, baseCurveElems?.[i]);
            if (rawElem !== nextStr) {
              elemEdits.push({ start: elem.start, end: elem.end, replacement: nextStr });
            }
          }
          return elemEdits;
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

export function formatNumberWithRawStyle(
  nextNum: number,
  rawElem: string,
  baseRawElem?: string,
): string {
  // An unchanged number keeps its literal whatever its precision; only a number
  // this edit computed is cleaned.
  if (Number(rawElem) === nextNum) return rawElem;
  const cleaned = cleanMotionNumber(nextNum);
  if (baseRawElem !== undefined && cleanMotionNumber(Number(baseRawElem)) === cleaned) {
    return baseRawElem;
  }
  if (cleanMotionNumber(Number(rawElem)) === cleaned) return rawElem;
  if (Number.isInteger(cleaned) && /^-?\d+\.0$/.test(rawElem)) {
    return cleaned.toFixed(1);
  }
  return String(cleaned);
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
  const edits: SpanReplacement[] = [];
  for (let i = 0; i < nextCurve.length; i++) {
    const elem = curveNode.elements[i]!;
    const rawElem = text.slice(elem.start, elem.end);
    const nextStr = formatNumberWithRawStyle(
      nextCurve[i]!,
      rawElem,
      baseCurveRawElems?.[i],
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
