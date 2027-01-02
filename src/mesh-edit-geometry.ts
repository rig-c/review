/**
 * Pure 2D screen-space hit-testing, box selection and affine conversion helpers for mesh editing.
 */
export type Vec = [number, number];
export interface ScreenPoint { x: number; y: number }
export type MeshHit = { kind: 'vertex'; v: number } | { kind: 'edge'; a: number; b: number; t: number; at: ScreenPoint };
/** A 2D affine map x' = a x + c y + e, y' = b x + d y + f. */
export interface Affine { a: number; b: number; c: number; d: number; e: number; f: number }

/** Screen-space hit radii in CSS px. */
const MESH_HIT = Object.freeze({ vertex: 6, vertexTouch: 8, edge: 4 });

export const safeIndex = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
export const finiteVec = (v: unknown): v is Vec =>
  Array.isArray(v) && v.length === 2 &&
  typeof v[0] === 'number' && Number.isFinite(v[0]) &&
  typeof v[1] === 'number' && Number.isFinite(v[1]);
const finiteScreen = (p: ScreenPoint | null | undefined): p is ScreenPoint =>
  !!p && typeof p.x === 'number' && Number.isFinite(p.x) && typeof p.y === 'number' && Number.isFinite(p.y);

const round = (value: number): number => {
  const scaled = Math.round(value * 100) / 100;
  return Number.isFinite(scaled) ? scaled : value;
};
export const roundVec = (p: ScreenPoint | Vec): Vec => Array.isArray(p) ? [round(p[0]), round(p[1])] : [round(p.x), round(p.y)];
export const edgeKey = (a: number, b: number) => (a < b ? `${a}:${b}` : `${b}:${a}`);

/** Screen-space hit test: the nearest vertex within the radius wins over any edge; then the nearest edge within 4 px. */
export function hitMesh(points: readonly (ScreenPoint | null)[], edges: readonly { a: number; b: number }[], p: ScreenPoint, touch = false): MeshHit | null {
  if (!finiteScreen(p)) return null;
  const radius = touch ? MESH_HIT.vertexTouch : MESH_HIT.vertex;
  let best: MeshHit | null = null, bestDistance = Infinity;
  for (let v = 0; v < points.length; v++) {
    if (!Object.hasOwn(points, v)) continue;
    const q = points[v];
    if (!finiteScreen(q)) continue;
    const d = Math.hypot(p.x - q.x, p.y - q.y);
    if (d <= radius && d < bestDistance) { best = { kind: 'vertex', v }; bestDistance = d; }
  }
  if (best) return best;
  for (const edge of edges) {
    if (!safeIndex(edge.a) || !safeIndex(edge.b) || edge.a >= points.length || edge.b >= points.length) continue;
    if (!Object.hasOwn(points, edge.a) || !Object.hasOwn(points, edge.b)) continue;
    const a = points[edge.a], b = points[edge.b];
    if (!finiteScreen(a) || !finiteScreen(b)) continue;
    const dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx, dy);
    if (!Number.isFinite(length) || length === 0) continue;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * (dx / length) + (p.y - a.y) * (dy / length)) / length));
    const at = { x: a.x + dx * t, y: a.y + dy * t }, d = Math.hypot(p.x - at.x, p.y - at.y);
    if (d <= MESH_HIT.edge && d < bestDistance) { best = { kind: 'edge', a: edge.a, b: edge.b, t, at }; bestDistance = d; }
  }
  return best;
}

/** Vertex ids inside a screen rectangle (any corner order). */
export function verticesInBox(points: readonly (ScreenPoint | null)[], from: ScreenPoint, to: ScreenPoint): number[] {
  if (!finiteScreen(from) || !finiteScreen(to)) return [];
  const [x0, x1] = [Math.min(from.x, to.x), Math.max(from.x, to.x)];
  const [y0, y1] = [Math.min(from.y, to.y), Math.max(from.y, to.y)];
  const out: number[] = [];
  for (let v = 0; v < points.length; v++) {
    if (!Object.hasOwn(points, v)) continue;
    const p = points[v];
    if (finiteScreen(p) && p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1) out.push(v);
  }
  return out;
}

const finiteAffine = (m: Affine): boolean =>
  [m.a, m.b, m.c, m.d, m.e, m.f].every(v => typeof v === 'number' && Number.isFinite(v));

/** Samples an affine function at three points. */
export function affineOf(fn: (x: number, y: number) => ScreenPoint): Affine {
  const o = fn(0, 0), x = fn(1, 0), y = fn(0, 1);
  return { a: x.x - o.x, b: x.y - o.y, c: y.x - o.x, d: y.y - o.y, e: o.x, f: o.y };
}

export function invertAffine(m: Affine): Affine | null {
  if (!finiteAffine(m)) return null;
  const det = m.a * m.d - m.b * m.c;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return null;
  const inv: Affine = {
    a: m.d / det, b: -m.b / det, c: -m.c / det, d: m.a / det,
    e: (m.c * m.f - m.d * m.e) / det, f: (m.b * m.e - m.a * m.f) / det,
  };
  return finiteAffine(inv) ? inv : null;
}

export const applyAffine = (m: Affine, x: number, y: number): ScreenPoint => ({ x: m.a * x + m.c * y + m.e, y: m.b * x + m.d * y + m.f });

/** A screen-px offset as a crop-px offset through the inverse of crop → screen. */
export function screenDeltaToCrop(cropToScreen: Affine, dx: number, dy: number): Vec | null {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return null;
  const inverse = invertAffine(cropToScreen);
  if (!inverse) return null;
  const out: Vec = [inverse.a * dx + inverse.c * dy, inverse.b * dx + inverse.d * dy];
  return finiteVec(out) ? out : null;
}
