import { describe, expect, test } from 'bun:test';
import { assertPartsViewShotState } from './helpers/parts-view-shots.ts';
import { atlas, measured, parts, targets } from './helpers/parts-view-shot-fixtures.ts';

describe('parts screenshot exact state guard', () => {
  for (const target of targets) {
    test(`${target.mode}/${target.language} accepts its exact zoom, view and language`, () => {
      expect(() => assertPartsViewShotState(measured(target), target)).not.toThrow();
    });
  }
  for (const key of ['zoomX', 'zoomY', 'canvasZoomX', 'canvasZoomY'] as const) {
    test(`${key} refuses adjacent floating point zoom without tolerance`, () => {
      expect(() => assertPartsViewShotState({ ...measured(parts), [key]: 2 + Number.EPSILON * 2 }, parts))
        .toThrow('PARTS_SHOT_ZOOM_MISMATCH');
    });
  }
  test('a correct label cannot hide the wrong rendered zoom', () => {
    expect(() => assertPartsViewShotState({ ...measured(atlas), canvasZoomX: 1 }, atlas))
      .toThrow('PARTS_SHOT_ZOOM_MISMATCH');
  });
  test('stale zoom label and native-one state refuse by name', () => {
    for (const change of [{ zoomLabel: '1:1' }, { nativeOne: true }]) {
      expect(() => assertPartsViewShotState({ ...measured(parts), ...change }, parts))
        .toThrow('PARTS_SHOT_ZOOM_MISMATCH');
    }
  });
  test('wrong package mode, region view, assembly and language refuse by name', () => {
    for (const change of [{ mode: 'parts' as const }, { view: 'item' }, { view: 'assembled' }, { language: 'en' }]) {
      expect(() => assertPartsViewShotState({ ...measured(atlas), ...change }, atlas))
        .toThrow('PARTS_SHOT_VIEW_MISMATCH');
    }
  });
  test('parts screenshots require footprints', () => {
    expect(() => assertPartsViewShotState({ ...measured(parts), footprints: false }, parts))
      .toThrow('PARTS_SHOT_FOOTPRINTS_MISSING');
  });
});
