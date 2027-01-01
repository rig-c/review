import { expect, test } from 'bun:test';
import {
  assertPartsIssueBinding, commentPartsIssues, parsePartsIssue, partsIssueComments, snapImageRegion, type PartsIssue,
} from '../src/parts-comment.ts';

const sourceHash = '1'.repeat(64);
const imageHash = '2'.repeat(64);
const sha256 = '3'.repeat(64);
const part = {name: 'constructor', imageHash};
const placement = {...part, x: -2.5, y: 4, w: 10, h: 8};
const region = {x: -2, y: 4, width: 5, height: 6};
const issue: PartsIssue = {
  schema: 'rig-review-parts-comment/2', id: 'edge', summary: '  inspect this edge  ', parts: [part], sourceHash,
  rigRegion: region, imageRegion: null, nativeCrop: null,
  view: {
    mode: 'assembled', background: 'checker', alpha: false, footprints: false, mesh: false, cameraSync: false,
    camera: {center: {x: 1, y: 2}, viewport: {width: 32, height: 32}, zoom: 1}, referenceCamera: null,
  },
  crop: {path: `comment-crops/${sha256}.png`, sha256, width: 5, height: 6},
};
const parse = (value: unknown) => parsePartsIssue(value, true, false, false);
const bind = (item: typeof placement) => assertPartsIssueBinding(parse(issue), new Map([[part.name, item]]), sourceHash);

test('negative rig positions, fractional placement, empty visibility and literal constructor names survive', () => {
  bind(placement);
  expect(parse(issue)).toBe(issue);
  const hidden = {...issue, view: {...issue.view, visibleLayers: []}};
  expect(parse(hidden)).toBe(hidden);
  expect(commentPartsIssues([{text: 'general'}, ...partsIssueComments([hidden])])).toEqual([hidden]);
  expect(snapImageRegion({...region, width: -1})).toEqual({...region, width: 0, height: 0});
});

test('bad crop paths, stale hashes, holes and empty part lists still fail closed', () => {
  expect(() => parse({...issue, crop: {...issue.crop, path: '../crop.png'}})).toThrow('PARTS_COMMENT_CROP_INVALID');
  expect(() => bind({...placement, imageHash: sha256})).toThrow('PARTS_COMMENT_STALE_SOURCE');
  for (const parts of [[], Array(1), [part, part], [{...part, ['__proto__']: {}}]]) {
    expect(() => parse({...issue, parts})).toThrow('PARTS_COMMENT_INVALID');
  }
  expect(() => parse({...issue, view: {...issue.view, visibleLayers: Array(1)}})).toThrow('PARTS_COMMENT_INVALID');
});

for (const axis of ['x', 'y']) {
  test('region refuses unsafe far edge on ' + axis, () => {
    const rigRegion = {...region, [axis]: Number.MAX_SAFE_INTEGER};
    expect(() => parse({...issue, rigRegion})).toThrow('PARTS_COMMENT_INVALID');
  });
}

for (const value of [NaN, Infinity, Number.MAX_SAFE_INTEGER]) {
  test('drag snapping refuses invalid or overflowing coordinates at ' + String(value), () => {
    expect(() => snapImageRegion({...region, x: value})).toThrow('PARTS_COMMENT_INVALID');
  });
}

for (const patch of [{x: NaN}, {w: Infinity}, {h: Number.MAX_SAFE_INTEGER}]) {
  test('invalid placement cannot bypass assembled bounds with ' + Object.entries(patch).join(), () => {
    expect(() => bind({...placement, ...patch})).toThrow('PARTS_COMMENT_OUT_OF_BOUNDS');
  });
}

test('source map key alone cannot stand in for the identified part', () => {
  expect(() => bind({...placement, name: 'other'})).toThrow('PARTS_COMMENT_PART_MISMATCH');
});

test('an inherited layer list cannot replace the historical absent-field behavior', () => {
  const view = Object.assign(Object.create({visibleLayers: [part]}) as object, issue.view);
  expect(() => parse({...issue, view})).toThrow('PARTS_COMMENT_INVALID');
});

test('a sparse binding cannot borrow an indexed entry from its prototype', () => {
  const parts = Object.setPrototypeOf(Array(1), [part]);
  expect(() => parse({...issue, parts})).toThrow('PARTS_COMMENT_INVALID');
});

test('a hidden coordinate cannot bypass finite validation via an extra enumerable key', () => {
  const rigRegion = Object.defineProperty({...region, extra: 0}, 'x', {value: NaN, enumerable: false});
  expect(() => parse({...issue, rigRegion})).toThrow('PARTS_COMMENT_INVALID');
});

test('inherited schema on a named image does not fabricate a pointed issue', () => {
  const anchor = Object.assign(Object.create({schema: issue.schema}) as object, {name: 'picture'});
  expect(commentPartsIssues([{text: 'picture', anchor}])).toEqual([]);
});

test('comment extraction cannot silently drop sparse entries', () => {
  const comments = partsIssueComments([issue]);
  comments.length++;
  expect(() => commentPartsIssues(comments)).toThrow('PARTS_COMMENT_INVALID');
});

test('conversion cannot emit a sparse comment array', () => {
  const issues = [issue];
  issues.length++;
  expect(() => partsIssueComments(issues)).toThrow('PARTS_COMMENT_INVALID');
});

test('legacy item conversion preserves fractional rig offsets, camera, source and native bounds', () => {
  const {mode, ...view} = issue.view;
  expect(mode).toBe('assembled');
  const imageRegion = {x: 0, y: 0, width: 10, height: 8};
  const rigRegion = {...imageRegion, x: placement.x, y: placement.y};
  const legacy = {
    schema: 'rig-review-parts-comment/1', id: issue.id, summary: issue.summary, sourceHash, part: part.name, imageHash,
    view, imageRegion, rigRegion, crop: {...issue.crop, png: 'inline'}, nativeCrop: null,
  };
  const converted = parsePartsIssue(legacy, false, true);
  expect(converted).toEqual({...issue, imageRegion, rigRegion, view: {...view, mode: 'item'}, crop: legacy.crop});
  const items = new Map([[part.name, placement]]);
  assertPartsIssueBinding(converted, items, sourceHash);
  const outside = {...converted, imageRegion: {...imageRegion, x: -1}};
  expect(() => assertPartsIssueBinding(outside, items, sourceHash)).toThrow('PARTS_COMMENT_OUT_OF_BOUNDS');
});
