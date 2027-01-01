import { parsePartsComparison } from './parts-comparison.ts';
import { isPlainObject } from './value-checks.ts';

export function fail(code: string, why: string): never {
  throw new Error(code + ': ' + why);
}

export const obj = (v: unknown): Record<string, unknown> =>
  isPlainObject(v) ? v : fail('PARTS_COMMENT_INVALID', 'object required');

export function exact(v: Record<string, unknown>, keys: string[]): void {
  if (Object.keys(v).length !== keys.length || keys.some(k => !Object.prototype.propertyIsEnumerable.call(v, k))) {
    fail('PARTS_COMMENT_INVALID', 'unknown or missing fields');
  }
}

export function dense<T>(rows: readonly T[]): readonly T[] {
  for (let i = 0; i < rows.length; i++) {
    if (!Object.hasOwn(rows, i)) fail('PARTS_COMMENT_INVALID', 'missing array entry');
  }
  return rows;
}

const finite = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= Number.MAX_SAFE_INTEGER;

export const hash = (v: unknown) => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);

export const token = (v: unknown): v is string =>
  typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(v);

export function safeBounds(x: unknown, y: unknown, width: unknown, height: unknown): boolean {
  return finite(x) && finite(y) && finite(width) && finite(height) && finite(x + width) && finite(y + height);
}

export function parseRegion(raw: unknown, integer = false): void {
  const r = obj(raw);
  exact(r, ['x', 'y', 'width', 'height']);
  if (!safeBounds(r.x, r.y, r.width, r.height)) {
    fail('PARTS_COMMENT_INVALID', 'finite region required');
  }
  if (integer && !Object.values(r).every(Number.isSafeInteger)) {
    fail('PARTS_COMMENT_FRACTIONAL', 'image coordinates must be integer pixels');
  }
  if (Number(r.width) <= 0 || Number(r.height) <= 0) {
    fail('PARTS_COMMENT_EMPTY', 'positive region required');
  }
}

export function parseBindings(rows: readonly unknown[], field: string): void {
  const seen = new Set<string>();
  for (const raw of dense(rows)) {
    const entry = obj(raw);
    exact(entry, ['name', 'imageHash']);
    if (!token(entry.name) || !hash(entry.imageHash) || seen.has(entry.name)) fail('PARTS_COMMENT_INVALID', field);
    seen.add(entry.name);
  }
}

export function parseView(raw: unknown, withMode: boolean): Record<string, unknown> {
  const view = obj(raw);
  exact(view, [
    ...(withMode ? ['mode'] : []),
    'camera',
    'cameraSync',
    'referenceCamera',
    'background',
    'alpha',
    'footprints',
    'mesh',
    ...(Object.hasOwn(view, 'comparison') ? ['comparison'] : []),
    ...(withMode && Object.hasOwn(view, 'visibleLayers') ? ['visibleLayers'] : []),
  ]);
  if (withMode && view.mode !== 'item' && view.mode !== 'assembled') {
    fail('PARTS_COMMENT_INVALID', 'view mode');
  }
  if (Object.hasOwn(view, 'visibleLayers')) {
    if (!withMode || view.mode !== 'assembled' || !Array.isArray(view.visibleLayers) || view.visibleLayers.length > 1000) {
      fail('PARTS_COMMENT_INVALID', 'assembled visible layers required');
    }
    parseBindings(view.visibleLayers, 'visible layer binding');
  }
  if (Object.hasOwn(view, 'comparison')) {
    parsePartsComparison(view.comparison);
  }
  if (
    typeof view.background !== 'string' || !['green', 'magenta', 'black', 'white', 'checker'].includes(view.background) ||
    ![view.alpha, view.footprints, view.mesh, view.cameraSync].every(n => typeof n === 'boolean')
  ) {
    fail('PARTS_COMMENT_INVALID', 'view state');
  }
  for (const rawCamera of [view.camera, ...(view.referenceCamera === null ? [] : [view.referenceCamera])]) {
    const c = obj(rawCamera);
    exact(c, ['zoom', 'center', 'viewport']);
    const center = obj(c.center), viewport = obj(c.viewport);
    exact(center, ['x', 'y']);
    exact(viewport, ['width', 'height']);
    if (
      !finite(c.zoom) ||
      c.zoom <= 0 ||
      c.zoom > 16 ||
      !Object.values(center).every(finite) ||
      !Object.values(viewport).every(n => finite(n) && n > 0 && n <= 65536)
    ) {
      fail('PARTS_CAMERA_RANGE', 'native scale or camera extent');
    }
  }
  return view;
}

export function parseCrop(crop: unknown, inline: boolean, requireInline = true): void {
  const p = obj(crop);
  const hasPng = inline && Object.hasOwn(p, 'png');
  if (inline && requireInline && !hasPng) {
    fail('PARTS_COMMENT_INVALID', 'unknown or missing fields');
  }
  exact(p, ['path', 'sha256', 'width', 'height', ...(hasPng ? ['png'] : [])]);
  const limit = hasPng ? 1024 : 16384;
  if (
    !hash(p.sha256) ||
    p.path !== `comment-crops/${p.sha256}.png` ||
    ![p.width, p.height].every(n => finite(n) && Number.isInteger(n) && n > 0 && n <= limit) ||
    (hasPng && (typeof p.png !== 'string' || p.png.length > 200000))
  ) {
    fail('PARTS_COMMENT_CROP_INVALID', 'bounded content-addressed crop');
  }
}
