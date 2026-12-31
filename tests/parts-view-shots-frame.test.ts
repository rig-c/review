import { describe, expect, test } from 'bun:test';
import {
  assertPartsViewAtlasFrame,
  assertPartsViewShotState,
  assertPartsViewSourceBinding,
  type PartsViewShotTarget,
  type PartsViewSourceBinding,
} from './helpers/parts-view-shots.ts';
import { atlas, boxRect, demoSourceBinding, measured, measuredAtlasFrame } from './helpers/parts-view-shot-fixtures.ts';

describe('atlas decorated frame and source binding oracle', () => {
  test('exact edge containment passes while 1px beyond any usable pane edge refuses PARTS_SHOT_FRAME_CLIPPED', () => {
    for (const lang of ['en', 'ko'] as const) {
      const target: PartsViewShotTarget = { ...atlas, language: lang };
      // At offsetX = -156, outlinedBoxRect.left === 100 === usablePaneRect.left (exact left edge containment).
      expect(() => assertPartsViewShotState({ ...measured(target), atlasFrame: measuredAtlasFrame(4, -156, 0) }, target))
        .not.toThrow();
      // 1px further left clips the left edge.
      expect(() => assertPartsViewShotState({ ...measured(target), atlasFrame: measuredAtlasFrame(4, -157, 0) }, target))
        .toThrow('PARTS_SHOT_FRAME_CLIPPED');
      // 1px past right edge (usablePaneRect.right = 500; at offsetX = 156, outlinedBoxRect.right = 500).
      expect(() => assertPartsViewShotState({ ...measured(target), atlasFrame: measuredAtlasFrame(4, 156, 0) }, target))
        .not.toThrow();
      expect(() => assertPartsViewShotState({ ...measured(target), atlasFrame: measuredAtlasFrame(4, 157, 0) }, target))
        .toThrow('PARTS_SHOT_FRAME_CLIPPED');
      // Top edge (usablePaneRect.top = 122; labelRect.top = 136 + offsetY -> exact at offsetY = -14, clipped at -15).
      expect(() => assertPartsViewShotState({ ...measured(target), atlasFrame: measuredAtlasFrame(4, 0, -14) }, target))
        .not.toThrow();
      expect(() => assertPartsViewShotState({ ...measured(target), atlasFrame: measuredAtlasFrame(4, 0, -15) }, target))
        .toThrow('PARTS_SHOT_FRAME_CLIPPED');
      // Bottom edge (usablePaneRect.bottom = 300; outlinedBoxRect.bottom = 244 + offsetY -> exact at +56, clipped at +57).
      expect(() => assertPartsViewShotState({ ...measured(target), atlasFrame: measuredAtlasFrame(4, 0, 56) }, target))
        .not.toThrow();
      expect(() => assertPartsViewShotState({ ...measured(target), atlasFrame: measuredAtlasFrame(4, 0, 57) }, target))
        .toThrow('PARTS_SHOT_FRAME_CLIPPED');
    }
  });

  test('canvas fits usable pane but clipped region outline, clipped label, or heading overlap refuses PARTS_SHOT_FRAME_CLIPPED', () => {
    // 1. Canvas [102..182] is inside usablePane [100..500], but 4px scaled outline reaches left=98 < 100.
    const outlineClipped = measuredAtlasFrame(4, -158, 0);
    expect(outlineClipped.canvasRect.left).toBeGreaterThanOrEqual(outlineClipped.usablePaneRect.left);
    expect(outlineClipped.regions[0]!.outlinedBoxRect.left).toBeLessThan(outlineClipped.usablePaneRect.left);
    expect(() => assertPartsViewAtlasFrame({ ...measured(atlas), atlasFrame: outlineClipped }, atlas))
      .toThrow('PARTS_SHOT_FRAME_CLIPPED');

    // 2. Canvas [126..206] and outlinedBox [122..210] fit inside usablePane top=122, but label reaches top=102 < 122.
    const labelClipped = measuredAtlasFrame(4, 0, -34);
    expect(labelClipped.canvasRect.top).toBeGreaterThanOrEqual(labelClipped.usablePaneRect.top);
    expect(labelClipped.regions[0]!.outlinedBoxRect.top).toBeGreaterThanOrEqual(labelClipped.usablePaneRect.top);
    expect(labelClipped.regions[0]!.labelRect.top).toBeLessThan(labelClipped.usablePaneRect.top);
    expect(() => assertPartsViewAtlasFrame({ ...measured(atlas), atlasFrame: labelClipped }, atlas))
      .toThrow('PARTS_SHOT_FRAME_CLIPPED');

    // 3. Heading overlap: even if usablePaneRect were starting at 100, overlapping headingRect fails.
    const headingOverlap = measuredAtlasFrame(4, -140, -20);
    headingOverlap.usablePaneRect = boxRect(100, 100, 400, 200);
    expect(() => assertPartsViewAtlasFrame({ ...measured(atlas), atlasFrame: headingOverlap }, atlas))
      .toThrow('PARTS_SHOT_FRAME_CLIPPED');
  });

  test('decorated envelope wider or taller than usable pane refuses PARTS_SHOT_FRAME_OVERSIZED', () => {
    const tooWideFrame = measuredAtlasFrame(4, 0, 0, 100, 20);
    tooWideFrame.source = {
      ...demoSourceBinding(),
      page: { name: 'lantern.png', width: 100, height: 20 },
      regions: [{ name: 'lantern', x: 0, y: 0, w: 100, h: 20 }],
    };
    expect(() => assertPartsViewShotState({
      ...measured(atlas),
      canvas: { width: 100, height: 20 },
      atlasFrame: tooWideFrame,
    }, atlas)).toThrow('PARTS_SHOT_FRAME_OVERSIZED');

    const tooTallFrame = measuredAtlasFrame(4, 0, 0, 20, 45);
    tooTallFrame.source = {
      ...demoSourceBinding(),
      page: { name: 'lantern.png', width: 20, height: 45 },
      regions: [{ name: 'lantern', x: 0, y: 0, w: 20, h: 45 }],
    };
    expect(() => assertPartsViewShotState({
      ...measured(atlas),
      canvas: { width: 20, height: 45 },
      atlasFrame: tooTallFrame,
    }, atlas)).toThrow('PARTS_SHOT_FRAME_OVERSIZED');
  });

  test('missing, zero, nonfinite or non-axis-aligned geometry and mismatched source/region/label refuse explicitly', () => {
    expect(() => assertPartsViewAtlasFrame({ ...measured(atlas), atlasFrame: undefined }, atlas))
      .toThrow('PARTS_SHOT_GEOMETRY_INVALID');

    const nonAxis = measuredAtlasFrame(4);
    nonAxis.rigRoot.matrix.b = 0.01;
    expect(() => assertPartsViewAtlasFrame({ ...measured(atlas), atlasFrame: nonAxis }, atlas))
      .toThrow('PARTS_SHOT_GEOMETRY_INVALID');

    const zeroPane = measuredAtlasFrame(4);
    zeroPane.usablePaneRect = boxRect(100, 122, 0, 178);
    expect(() => assertPartsViewAtlasFrame({ ...measured(atlas), atlasFrame: zeroPane }, atlas))
      .toThrow('PARTS_SHOT_GEOMETRY_INVALID');

    const nanLabel = measuredAtlasFrame(4);
    nanLabel.regions[0]!.labelRect = boxRect(NaN, 136, 56, 16);
    expect(() => assertPartsViewAtlasFrame({ ...measured(atlas), atlasFrame: nanLabel }, atlas))
      .toThrow('PARTS_SHOT_GEOMETRY_INVALID');

    const noRegions = measuredAtlasFrame(4);
    noRegions.regions = [];
    expect(() => assertPartsViewAtlasFrame({ ...measured(atlas), atlasFrame: noRegions }, atlas))
      .toThrow('PARTS_SHOT_GEOMETRY_INVALID');

    const wrongLabel = measuredAtlasFrame(4);
    wrongLabel.regions[0]!.labelText = 'wrong_name';
    expect(() => assertPartsViewAtlasFrame({ ...measured(atlas), atlasFrame: wrongLabel }, atlas))
      .toThrow('PARTS_SHOT_SOURCE_MISMATCH');

    const wrongRegionTuple = measuredAtlasFrame(4);
    wrongRegionTuple.source = {
      ...demoSourceBinding(),
      regions: [{ name: 'lantern', x: 0, y: 0, w: 19, h: 20 }],
    };
    expect(() => assertPartsViewAtlasFrame({ ...measured(atlas), atlasFrame: wrongRegionTuple }, atlas))
      .toThrow('PARTS_SHOT_SOURCE_MISMATCH');

    const changedDigest: PartsViewSourceBinding = {
      ...demoSourceBinding(),
      afterSourceHash: 'a'.repeat(64),
    };
    expect(() => assertPartsViewSourceBinding(changedDigest, measured(atlas), atlas))
      .toThrow('PARTS_SHOT_SOURCE_MISMATCH');
  });
});
