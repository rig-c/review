import {expect, test} from 'bun:test';
import {parseUISubmission} from '../src/job-act.ts';
import {parseRecordAct} from '../src/job-api.ts';
import legacy from './fixtures/comments-contract-legacy.json';
import {
  LANDMARKS, canvasToCrop, chestPoseOffset, circleFields, dragBust, hitLandmark,
  mirrorBust, nextLandmark, posedChestMapping, rowCircle, rowShape,
} from '../web/chest-editor.ts';

const submission = {
  publicationId: 'pub', askId: 'ask', pageId: 'page', displayedNonce: 'nonce',
  expectedGeneration: 0, submissionId: 'submit', kind: 'checkpoint', value: {},
};

for (const name of ['constructor', '__proto__', 'toString']) {
  test(`UI submissions reject own ${name} and refuse it as a kind`, () => {
    expect<unknown>(parseUISubmission(submission)).toEqual(submission);
    expect(() => parseUISubmission({...submission, [name]: true})).toThrow('JOB_REQUEST_INVALID');
    expect(() => parseUISubmission({...submission, kind: name})).toThrow('JOB_ACT_INVALID');
  });

  test(`record acts reject own ${name} on the envelope and checkpoint value`, () => {
    const act = JSON.parse(legacy.records['@4'].raw);
    expect(parseRecordAct(act)).toEqual(act);
    expect(() => parseRecordAct({...act, [name]: true})).toThrow('JOB_ACT_INVALID');
    expect(() => parseRecordAct({...act, value: {...act.value, [name]: true}})).toThrow('JOB_ACT_INVALID');
  });
}

test('UI generation stops at the last safe integer', () => {
  const max = Number.MAX_SAFE_INTEGER;
  expect(parseUISubmission({...submission, expectedGeneration: max}).expectedGeneration).toBe(max);
  expect(() => parseUISubmission({...submission, expectedGeneration: max + 1})).toThrow('JOB_REQUEST_INVALID');
});

const circle = {cx: 12, cy: 15, r: 10, band: 5};
const read = (fields: Record<string, string>) => (id: string) => ({value: fields[id] ?? ''});

test('circle and ellipse rows require finite centres and positive axes', () => {
  const fields = circleFields(0, circle);
  expect(rowCircle(read(fields), 0)).toEqual(circle);
  expect(rowCircle(read({...fields, 'chest-0-cx': 'Infinity'}), 0)).toBeNull();
  expect(rowCircle(read(circleFields(0, {...circle, r: 0})), 0)).toBeNull();
  const ellipse = {...circle, ry: 1};
  expect(rowShape(read(circleFields(1, ellipse)), 1)).toEqual(ellipse);
  expect(rowShape(read(circleFields(1, {...ellipse, ry: 0})), 1)).toBeNull();
});

const origin = {x: 0, y: 0};
const drag = {side: 'r', mode: 'r', start: origin, centre: origin, from: circle} as const;

test('radius clamps at both ends and mirroring preserves left x even at zero', () => {
  expect(dragBust(drag, {x: 20, y: 0}, 1).r).toBe(20);
  expect(dragBust(drag, origin, 1).r).toBe(6);
  expect(dragBust(drag, {x: 121, y: 0}, 1).r).toBe(120);
  expect(dragBust(drag, origin, 0)).toEqual(circle);
  expect(mirrorBust(circle, {cx: 0})).toEqual({...circle, cx: 0});
});

test('non-finite pointer positions leave the drag unchanged', () => {
  const move = {...drag, mode: 'move'} as const;
  expect(dragBust(move, {x: 1, y: 0}, 1)).toEqual({...circle, cx: 13});
  expect(dragBust(move, {x: NaN, y: 0}, 1)).toEqual(circle);
});

test('last landmark is selectable at ten pixels and an exhausted list has no next key', () => {
  const key = LANDMARKS[2].key;
  expect(nextLandmark(null, [key])).toBe('cleavage');
  expect(nextLandmark(null, [])).toBeNull();
  expect(hitLandmark([{key, at: origin}], {x: 10, y: 0})).toBe(key);
  expect(hitLandmark([{key, at: origin}], {x: 10.01, y: 0})).toBeNull();
});

const identity = (x: number, y: number) => ({x, y});

test('posed mapping inverts a finite shift and rejects singular or non-finite coordinates', () => {
  const mapping = posedChestMapping({available: true, crop: {w: 50, h: 50}, basis: 'test', toWorld: identity}, {x: 2, y: 3});
  expect(canvasToCrop(identity, mapping.toWorld, {x: 5, y: 7})).toEqual([3, 4]);
  expect(canvasToCrop(identity, () => origin, origin)).toBeNull();
  expect(canvasToCrop(identity, identity, {x: Infinity, y: 0})).toBeNull();
});

test('an unusable setup position cannot poison the chest pose offset', () => {
  const player = {bone: () => ({x: 5, y: 7})};
  expect(chestPoseOffset(player, {x: 2, y: 3})).toEqual({x: 3, y: 4});
  expect(chestPoseOffset(player, {x: 2, y: Infinity})).toEqual(origin);
});
