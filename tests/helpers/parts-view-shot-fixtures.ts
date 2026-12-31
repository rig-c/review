import { sourceSha256 } from '../../src/parts-view.ts';
import type {
  PartsViewAtlasFrame,
  PartsViewRect,
  PartsViewShotState,
  PartsViewShotTarget,
  PartsViewSourceBinding,
} from './parts-view-shots.ts';

export const parts: PartsViewShotTarget = { mode: 'parts', view: 'item', zoom: 2, language: 'en' };
export const atlas: PartsViewShotTarget = { mode: 'atlas', view: 'page', zoom: 4, language: 'ko' };
export const targets = [parts, { ...parts, language: 'ko' as const }, atlas, { ...atlas, language: 'en' as const }];

export function boxRect(left: number, top: number, width: number, height: number): PartsViewRect {
  return { left, top, right: left + width, bottom: top + height, width, height };
}

export function demoSourceBinding(): PartsViewSourceBinding {
  const files = [
    { path: 'skeleton.model.json', bytes: 3120, sha256: '9f6cd2c70757962d3b1e229d28812b2db120013b085d8ef845b81ac7bb8401ae' },
    { path: 'lantern.png', bytes: 285, sha256: '908c7c81a8c72617fbe4d8f3b97b39a9e800b61d001c10a67d77a5adbaf165c9' },
  ];
  const sha = sourceSha256(files);
  return {
    sourceHash: sha,
    beforeSourceHash: sha,
    afterSourceHash: sha,
    files,
    page: { name: 'lantern.png', width: 20, height: 20 },
    regions: [{ name: 'lantern', x: 0, y: 0, w: 20, h: 20 }],
  };
}

export function measuredAtlasFrame(zoom = 4, offsetX = 0, offsetY = 0, canvasW = 20, canvasH = 20): PartsViewAtlasFrame {
  const viewportRect = boxRect(100, 100, 400, 200);
  const documentViewportRect = boxRect(0, 0, 1280, 800);
  const headingRect = boxRect(106, 104, 80, 18);
  const usablePaneRect = boxRect(100, 122, 400, 178);
  const rootLeft = 160 + offsetX;
  const rootTop = 60 + offsetY;
  const canvasRect = boxRect(viewportRect.left + rootLeft, viewportRect.top + rootTop, canvasW * zoom, canvasH * zoom);
  const regionBox = boxRect(canvasRect.left, canvasRect.top, canvasW * zoom, canvasH * zoom);
  const outlineWidth = 1;
  const outlineOffset = 0;
  const scaledOutlineX = outlineWidth * zoom;
  const scaledOutlineY = outlineWidth * zoom;
  const outlinedBoxRect = boxRect(
    regionBox.left - scaledOutlineX,
    regionBox.top - scaledOutlineY,
    regionBox.width + 2 * scaledOutlineX,
    regionBox.height + 2 * scaledOutlineY,
  );
  const labelRect = boxRect(regionBox.left, regionBox.top - 6 * zoom, 14 * zoom, 4 * zoom);
  const envLeft = Math.min(canvasRect.left, outlinedBoxRect.left, labelRect.left);
  const envTop = Math.min(canvasRect.top, outlinedBoxRect.top, labelRect.top);
  const envRight = Math.max(canvasRect.right, outlinedBoxRect.right, labelRect.right);
  const envBottom = Math.max(canvasRect.bottom, outlinedBoxRect.bottom, labelRect.bottom);
  return {
    viewportRect,
    documentViewportRect,
    clippingAncestors: [{ id: 'rig-pane', tag: 'section', className: 'stage-pane', rect: viewportRect }],
    visibleViewportRect: viewportRect,
    headingRect,
    usablePaneRect,
    canvasRect,
    rigRoot: {
      left: rootLeft,
      top: rootTop,
      rect: canvasRect,
      matrix: { a: zoom, b: 0, c: 0, d: zoom, e: 0, f: 0 },
    },
    camera: {
      center: { x: (viewportRect.width / 2 - rootLeft) / zoom, y: (viewportRect.height / 2 - rootTop) / zoom },
      visible: {
        x: (viewportRect.width / 2 - rootLeft) / zoom - viewportRect.width / zoom / 2,
        y: (viewportRect.height / 2 - rootTop) / zoom - viewportRect.height / zoom / 2,
        width: viewportRect.width / zoom,
        height: viewportRect.height / zoom,
      },
    },
    regions: [{
      name: 'lantern',
      source: { x: 0, y: 0, w: canvasW, h: canvasH },
      boxRect: regionBox,
      outlineWidth,
      outlineOffset,
      scaledOutlineX,
      scaledOutlineY,
      outlinedBoxRect,
      labelText: 'lantern',
      labelRect,
    }],
    envelope: boxRect(envLeft, envTop, envRight - envLeft, envBottom - envTop),
    source: demoSourceBinding(),
  };
}

export function measured(target: PartsViewShotTarget): PartsViewShotState {
  const isAtlas = target.mode === 'atlas';
  const canvas = isAtlas ? { width: 20, height: 20 } : { width: 30, height: 32 };
  return {
    mode: target.mode, view: target.view, language: target.language,
    zoomX: target.zoom, zoomY: target.zoom, canvasZoomX: target.zoom, canvasZoomY: target.zoom,
    zoomLabel: `${target.zoom * 100}.0%`, nativeOne: false, footprints: true,
    canvas,
    ...(isAtlas ? { atlasFrame: measuredAtlasFrame(target.zoom) } : {}),
  };
}
