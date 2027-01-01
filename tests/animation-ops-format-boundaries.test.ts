import { expect, test } from 'bun:test';
import {
  applySpanReplacements, buildCurveElementsReplacement, buildKeyEasingEdits,
  detectKeyObjectStyle, formatKeyObjectLiteral, formatNumberWithRawStyle,
} from '../src/animation-ops-format.ts';
import { resolveObjectNode } from '../src/animation-ops-spans.ts';

const text = '{"t":0,"v":[1,-2],"curve":[0,1,2,3]}';
const key = resolveObjectNode(text, []);
const style = detectKeyObjectStyle(text, key);

test.each([Infinity, -Infinity, 1e39, -1e39, NaN])('numeric equality cannot bypass Float32 bounds for %s', value => {
  expect(() => formatNumberWithRawStyle(value, String(value))).toThrow('ANIMATION_NUMBER_NONFINITE');
});

test('valid source and base spellings retain authored precision', () => {
  expect(formatNumberWithRawStyle(1.23456789012345, '1.234567890123450')).toBe('1.234567890123450');
  expect(formatNumberWithRawStyle(0, '-0')).toBe('-0');
  expect(formatNumberWithRawStyle(-3, '0.0')).toBe('-3.0');
});

test('only JSON numeric tokens may supply raw number spelling', () => {
  expect(formatNumberWithRawStyle(16, '0x10')).toBe('16');
  expect(formatNumberWithRawStyle(0, '2', '')).toBe('0');
  expect(formatNumberWithRawStyle(2, '1', '2.00e0')).toBe('2.00e0');
});

test('do not splice trailing data from base curves', () => {
  const plain = '{"t":0,"v":[1]}';
  const edits = buildKeyEasingEdits(plain, resolveObjectNode(plain, []), { curve: [0, 1, 2, 3] }, '[0,1,2,3]junk');
  expect(applySpanReplacements(plain, edits).text).toBe('{"t":0,"v":[1],"curve":[0,1,2,3]}');
});

test('literal and element edits require dense own numeric coordinates', () => {
  const sparse = [0, 1, 2, 3];
  delete sparse[1];
  const inherited = Object.setPrototypeOf(sparse.slice(), [0, 1]);
  for (const values of [sparse, inherited]) {
    expect(() => formatKeyObjectLiteral(style, { t: 0, v: values })).toThrow('ANIMATION_NUMBER_NONFINITE');
    expect(() => buildKeyEasingEdits(text, key, { curve: values })).toThrow('ANIMATION_NUMBER_NONFINITE');
    expect(() => buildCurveElementsReplacement(text, key, values)).toThrow('ANIMATION_NUMBER_NONFINITE');
  }
});

test('time must be nonnegative while negative values and handles retain their sign', () => {
  expect(() => formatKeyObjectLiteral(style, { t: -1, v: [0] })).toThrow('ANIMATION_KEY_TIME_INVALID');
  expect(formatKeyObjectLiteral(style, { t: -0, v: [-4], curve: [0, -1, 1, -2] }))
    .toBe('{"t":0,"v":[-4],"curve":[0,-1,1,-2]}');
});

test('inherited fields and base coordinates cannot author new easing data', () => {
  const next = Object.setPrototypeOf({ t: 1, v: [2] }, { curve: 'stepped', ease: 'constructor' });
  expect(formatKeyObjectLiteral(style, next)).toBe('{"t":1,"v":[2]}');
});

test('required time and values must also be own', () => {
  expect(() => formatKeyObjectLiteral(style, Object.setPrototypeOf({ v: [1] }, { t: 1 }))).toThrow('ANIMATION_KEY_TIME_INVALID');
  expect(() => formatKeyObjectLiteral(style, Object.setPrototypeOf({ t: 1 }, { v: [1] }))).toThrow('ANIMATION_VALUE_INVALID');
});

test('ignore inherited curve in an easing edit', () => {
  const edits = buildKeyEasingEdits(text, key, Object.setPrototypeOf({}, { curve: 'stepped' }));
  expect(applySpanReplacements(text, edits).text).toBe('{"t":0,"v":[1,-2]}');
});

test('ignore inherited base spelling for a changed coordinate', () => {
  const base = Object.setPrototypeOf(new Array<string>(4), ['4.00']);
  expect(buildCurveElementsReplacement(text, key, [4, 1, 2, 3], base)[0]?.replacement).toBe('4');
  expect(formatKeyObjectLiteral(style, { t: 0, v: [1], ease: '__proto__' })).toContain('"ease":"__proto__"');
});

test('an inherited array slot cannot supply an edit', () => {
  const sparse = Object.setPrototypeOf(new Array(1), [{ start: 1, end: 2, replacement: 'z' }]);
  expect(() => applySpanReplacements('abc', sparse)).toThrow(RangeError);
});

test('reject invalid offsets before slicing source text', () => {
  for (const [start, end] of [[-1, 2], [2, 1], [NaN, 1], [0, Infinity], [1.5, 2], [1, 4]]) {
    expect(() => applySpanReplacements('abc', [{ start, end, replacement: 'z' }])).toThrow(RangeError);
  }
  expect(applySpanReplacements('abc', [{ start: 3, end: 3, replacement: '!' }]))
    .toEqual({ text: 'abc!', changedSpans: [{ start: 3, end: 4 }] });
});
