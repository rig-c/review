import { cleanMotionNumber, isMotionArray, isMotionNumber } from './animation-ops-curves.ts';
import { scanNode, type ParsedObjectSpan } from './animation-ops-spans.ts';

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

export function assertMotionNumbers(values: readonly number[]): void {
  if (!isMotionArray(values)) throw new Error('ANIMATION_NUMBER_NONFINITE: expected dense finite motion numbers');
}

export function formatNumberArray(values: readonly number[], sep: string): string {
  assertMotionNumbers(values);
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
  if (!Object.hasOwn(key, 't') || key.t < 0) throw new Error('ANIMATION_KEY_TIME_INVALID: expected nonnegative key time');
  if (!Object.hasOwn(key, 'v')) throw new Error('ANIMATION_VALUE_INVALID: expected key values');
  const parts: string[] = [
    `"t"${style.colonSep}${String(cleanMotionNumber(key.t))}`,
    `"v"${style.colonSep}${formatNumberArray(key.v, style.arraySep)}`,
  ];
  if (Object.hasOwn(key, 'ease') && key.ease !== undefined) {
    parts.push(`"ease"${style.colonSep}${JSON.stringify(key.ease)}`);
  }
  if (Object.hasOwn(key, 'curve') && key.curve !== undefined) {
    const curveStr =
      key.curve === 'stepped'
        ? '"stepped"'
        : formatNumberArray(key.curve, style.arraySep);
    parts.push(`"curve"${style.colonSep}${curveStr}`);
  }
  return `{${style.braceLead}${parts.join(style.memberSep)}${style.braceTrail}}`;
}

function rawNumber(raw: string): number | undefined {
  try {
    const value: unknown = JSON.parse(raw);
    return isMotionNumber(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

export function formatNumberWithRawStyle(
  nextNum: number,
  rawElem: string,
  baseRawElem?: string,
): string {
  // An unchanged number keeps its literal whatever its precision; only a number
  // this edit computed is cleaned.
  const cleaned = cleanMotionNumber(nextNum);
  const raw = rawNumber(rawElem);
  if (raw === nextNum) return rawElem;
  const base = baseRawElem === undefined ? undefined : rawNumber(baseRawElem);
  if (base !== undefined && cleanMotionNumber(base) === cleaned) return baseRawElem!;
  if (raw !== undefined && cleanMotionNumber(raw) === cleaned) return rawElem;
  if (Number.isInteger(cleaned) && /^-?\d+\.0$/.test(rawElem)) {
    return cleaned.toFixed(1);
  }
  return String(cleaned);
}
