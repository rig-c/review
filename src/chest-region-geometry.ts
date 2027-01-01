export type CropPoint = [number, number];
export function isCropPoint(value: unknown): value is CropPoint {
  return Array.isArray(value) && value.length === 2 && Object.hasOwn(value, 0) && Object.hasOwn(value, 1) &&
    Number.isFinite(value[0]) && Number.isFinite(value[1]);
}

interface ChestPolygonRegion { name: string; bone: string; shape: 'polygon'; points: CropPoint[]; spacing: number; band: number }
/** The examples' `config.json` circle (key order as there): core radius r at full weight, linear falloff over band. */
interface ChestCircleRegion { name: string; shape: 'circle'; cx: number; cy: number; r: number; bone: string; spacing: number; band: number }
export type ChestRegion = ChestPolygonRegion | ChestCircleRegion;

/** The generator's coordinate grid: every point is a multiple of 1/256 crop pixel. */
const CHEST_REGION_GRID = 256;
const quantize = (value: number): number => { const q = Math.round(value * CHEST_REGION_GRID) / CHEST_REGION_GRID; return q === 0 ? 0 : q; };
export const onGrid = (value: number): boolean => Number.isInteger(value * CHEST_REGION_GRID);

/**
 * The 32-sample ellipse the examples encode: sample i at angle θ = 2πi/samples, starting at +x (screen-right)
 * and turning toward +y (down, crop pixels), each coordinate rounded to the nearest 1/256 pixel. A clip x
 * (on the grid) then stops the side that faces it.
 */
export function ellipsePolygon(center: [number, number], semiAxes: [number, number], samples = 32, clip?: number): CropPoint[] {
  const [cx, cy] = center, [ax, ay] = semiAxes, points: CropPoint[] = [];
  for (let i = 0; i < samples; i++) {
    const angle = 2 * Math.PI * i / samples;
    let x = quantize(cx + ax * Math.cos(angle));
    const y = quantize(cy + ay * Math.sin(angle));
    if (clip !== undefined) x = clip > cx ? Math.min(x, clip) : Math.max(x, clip);
    points.push([x, y]);
  }
  return points;
}

/**
 * #315: how far (crop px) a polygon vertex may sit off the fitted ellipse and still read back as that ellipse. The
 * ellipses review and create write are quantized to 1/256 px, so they sit within ~0.003 px; 0.5 px also accepts an
 * ellipse rounded to half pixels and refuses a hand-drawn shape.
 */
export const CHEST_ELLIPSE_TOLERANCE = 0.5;
/** The fit has four unknowns (cx, cy, ax, ay); at least two more points than that, or any four points would "fit". */
export const CHEST_ELLIPSE_MIN_POINTS = 6;
export type ChestEllipseFit =
  | { ok: true; cx: number; cy: number; ax: number; ay: number; clip?: number; maxOff: number }
  | { ok: false; points: number; maxOff: number | null };

/** Radial distance of p from the axis-aligned ellipse (≥ the normal distance, so the test never accepts more). */
function offEllipse([x, y]: CropPoint, cx: number, cy: number, ax: number, ay: number): number {
  const dx = x - cx, dy = y - cy, d = Math.hypot(dx, dy);
  if (d === 0) return Math.min(ax, ay);
  const c = dx / d, s = dy / d;
  return Math.abs(d - ax * ay / Math.hypot(ay * c, ax * s));
}
/** Least squares A·x² + C·y² + D·x + E·y = 1 about the points' mean (inside a closed ring, so never on the curve). */
function leastSquaresEllipse(points: readonly CropPoint[]): { cx: number; cy: number; ax: number; ay: number } | null {
  const mx = points.reduce((s, p) => s + p[0], 0) / points.length, my = points.reduce((s, p) => s + p[1], 0) / points.length;
  const m = [[0, 0, 0, 0, 0], [0, 0, 0, 0, 0], [0, 0, 0, 0, 0], [0, 0, 0, 0, 0]];
  for (const [px, py] of points) {
    const x = px - mx, y = py - my, row = [x * x, y * y, x, y];
    for (let i = 0; i < 4; i++) { for (let j = 0; j < 4; j++) m[i]![j]! += row[i]! * row[j]!; m[i]![4]! += row[i]!; }
  }
  for (let col = 0; col < 4; col++) {
    let pivot = col;
    for (let r = col + 1; r < 4; r++) if (Math.abs(m[r]![col]!) > Math.abs(m[pivot]![col]!)) pivot = r;
    if (Math.abs(m[pivot]![col]!) < 1e-12) return null;
    [m[col], m[pivot]] = [m[pivot]!, m[col]!];
    for (let r = 0; r < 4; r++) {
      if (r === col) continue;
      const f = m[r]![col]! / m[col]![col]!;
      for (let k = col; k < 5; k++) m[r]![k]! -= f * m[col]![k]!;
    }
  }
  const [A, C, D, E] = m.map((row, i) => row[4]! / row[i]!) as [number, number, number, number];
  if (!(A > 0) || !(C > 0)) return null;
  const G = 1 + D * D / (4 * A) + E * E / (4 * C);
  if (!(G > 0)) return null;
  return { cx: mx - D / (2 * A), cy: my - E / (2 * C), ax: Math.sqrt(G / A), ay: Math.sqrt(G / C) };
}
/**
 * #315: reads an axis-aligned ellipse back from a polygon by measurement: every vertex lies within
 * CHEST_ELLIPSE_TOLERANCE of the fitted ellipse. A clipped ellipse (ellipsePolygon's `clip`) is recognised when the
 * vertices on its extreme x are left out of the fit, the rest fit, and the clipped ones lie inside the ellipse.
 * Values are quantized to the 1/256 px grid the producer reads.
 */
export function fitChestEllipse(points: readonly CropPoint[]): ChestEllipseFit {
  if (points.length < CHEST_ELLIPSE_MIN_POINTS) return { ok: false, points: points.length, maxOff: null };
  for (let i = 0; i < points.length; i++) {
    if (!Object.hasOwn(points, i) || !isCropPoint(points[i])) return { ok: false, points: points.length, maxOff: null };
  }
  const measure = (pts: readonly CropPoint[]) => {
    const e = leastSquaresEllipse(pts);
    if (!e) return null;
    const q = { cx: quantize(e.cx), cy: quantize(e.cy), ax: quantize(e.ax), ay: quantize(e.ay) };
    return { ...q, maxOff: Math.max(...pts.map(p => offEllipse(p, q.cx, q.cy, q.ax, q.ay))) };
  };
  const whole = measure(points);
  if (whole && whole.maxOff <= CHEST_ELLIPSE_TOLERANCE) return { ok: true, ...whole };
  const xs = points.map(p => p[0]);
  for (const clip of [Math.max(...xs), Math.min(...xs)]) {
    const clipped = points.filter(p => p[0] === clip), rest = points.filter(p => p[0] !== clip);
    if (clipped.length < 2 || rest.length < CHEST_ELLIPSE_MIN_POINTS) continue;
    const e = measure(rest);
    if (!e || e.maxOff > CHEST_ELLIPSE_TOLERANCE) continue;
    const facing = clip > e.cx ? clip < e.cx + e.ax : clip > e.cx - e.ax;
    const inside = clipped.every(([x, y]) => ((x - e.cx) / e.ax) ** 2 + ((y - e.cy) / e.ay) ** 2 <= 1 + 1e-6);
    if (facing && inside && onGrid(clip)) return { ok: true, ...e, clip };
  }
  return { ok: false, points: points.length, maxOff: whole ? whole.maxOff : null };
}

function pointSegmentDistance(p: CropPoint, a: CropPoint, b: CropPoint): number {
  const dx = b[0] - a[0], dy = b[1] - a[1], length = dx * dx + dy * dy;
  const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / length));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}
const cross = (o: CropPoint, a: CropPoint, b: CropPoint) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
function segmentsCross(a: CropPoint, b: CropPoint, c: CropPoint, d: CropPoint): boolean {
  const d1 = cross(c, d, a), d2 = cross(c, d, b), d3 = cross(a, b, c), d4 = cross(a, b, d);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}
function inside(p: CropPoint, polygon: CropPoint[]): boolean {
  let hit = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i]!, [xj, yj] = polygon[j]!;
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < (xj - xi) * (p[1] - yi) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}
/** Distance between two closed polygons; 0 when their edges cross or one contains the other. */
function polygonDistance(a: CropPoint[], b: CropPoint[]): number {
  if (inside(a[0]!, b) || inside(b[0]!, a)) return 0;
  let best = Infinity;
  for (let i = 0; i < a.length; i++) {
    const a0 = a[i]!, a1 = a[(i + 1) % a.length]!;
    for (let j = 0; j < b.length; j++) {
      const b0 = b[j]!, b1 = b[(j + 1) % b.length]!;
      if (segmentsCross(a0, a1, b0, b1)) return 0;
      best = Math.min(best, pointSegmentDistance(a0, b0, b1), pointSegmentDistance(a1, b0, b1), pointSegmentDistance(b0, a0, a1), pointSegmentDistance(b1, a0, a1));
    }
  }
  return best;
}

/**
 * Review's pre-check for the generator's no-overlap rule: two regions are refused when their supports (polygon
 * grown by its band) overlap, i.e. polygon distance < bandA + bandB. The generator itself refuses per mesh
 * vertex (`RIG_CONTOUR_REGIONS_OVERLAP`, a vertex weighted by two falloffs); without a mesh this geometric test
 * is the stricter side of that rule: it can refuse a pair the generator would accept, never the reverse.
 */
function regionsOverlap(a: { points: CropPoint[]; band: number }, b: { points: CropPoint[]; band: number }): boolean {
  return polygonDistance(a.points, b.points) < a.band + b.band;
}
/** Two circles are tested exactly (centre distance minus both cores); any other pair through polygons. */
export function chestRegionsOverlap(a: ChestRegion, b: ChestRegion): boolean {
  if (a.shape === 'circle' && b.shape === 'circle') return Math.hypot(b.cx - a.cx, b.cy - a.cy) - a.r - b.r < a.band + b.band;
  return regionsOverlap({ points: regionPoints(a), band: a.band }, { points: regionPoints(b), band: b.band });
}
const regionPoints = (region: ChestRegion): CropPoint[] => region.shape === 'circle' ? ellipsePolygon([region.cx, region.cy], [region.r, region.r]) : region.points;

/** Python's `round` (half to even), which the example's rebuild script applies before clamping. */
export function pythonRound(value: number): number {
  const floor = Math.floor(value), fraction = value - floor;
  if (fraction > 0.5) return floor + 1;
  if (fraction < 0.5) return floor;
  return floor % 2 === 0 ? floor : floor + 1;
}
export interface ChestCircle { cx: number; cy: number; r: number; band: number }
export const CHEST_CIRCLE_LIMITS = { r: [6, 120], band: [4, 120] } as const;
const clampInt = (value: number, [low, high]: readonly [number, number]) => Math.max(low, Math.min(high, value));
/**
 * The example rebuild script's `clamp_non_overlapping`, reproduced: integer values, r 6–120 and band 4–120,
 * both cores plus 8 px must fit the centre distance minus the margin (both shrink by one factor), and the band
 * sum is limited to what remains. Pure; returns the clamped pair and whether the non-overlap rule changed it.
 */
export function clampNonOverlapping(right: ChestCircle, left: ChestCircle, margin = 2): { right: ChestCircle; left: ChestCircle; clamped: boolean } {
  const integer = (c: ChestCircle): ChestCircle => ({ cx: pythonRound(c.cx), cy: pythonRound(c.cy), r: pythonRound(c.r), band: pythonRound(c.band) });
  const r = integer(right), l = integer(left);
  r.r = clampInt(r.r, CHEST_CIRCLE_LIMITS.r); l.r = clampInt(l.r, CHEST_CIRCLE_LIMITS.r);
  r.band = clampInt(r.band, CHEST_CIRCLE_LIMITS.band); l.band = clampInt(l.band, CHEST_CIRCLE_LIMITS.band);
  const dist = Math.hypot(l.cx - r.cx, l.cy - r.cy), avail = Math.max(16, dist - margin);
  let clamped = false;
  if (r.r + l.r + 8 > avail) {
    const scale = Math.max(0.25, (avail - 8) / Math.max(1, r.r + l.r));
    r.r = Math.max(6, Math.floor(r.r * scale)); l.r = Math.max(6, Math.floor(l.r * scale));
    clamped = true;
  }
  const maxBandSum = Math.max(8, Math.floor(avail - (r.r + l.r))), bandSum = r.band + l.band;
  if (bandSum > maxBandSum) {
    const ratio = maxBandSum / Math.max(1, bandSum);
    r.band = Math.max(4, Math.floor(r.band * ratio)); l.band = Math.max(4, maxBandSum - r.band);
    clamped = true;
  }
  return { right: r, left: l, clamped };
}

/** Crop → rig world mapping, only when the loaded model fixes it. */
export type CropWorldMapping =
  | { available: true; crop: { w: number; h: number }; toWorld: (x: number, y: number) => { x: number; y: number }; basis: string }
  | { available: false; reason: string };

/**
 * The rig-parts crop convention is world = (x − W/2, H − y): root at the crop's bottom centre, world y up. A
 * model fixes W×H only when its declared `stage` is exactly that frame (x = −width/2, y = 0) and the root bone's
 * drawn world position is the origin. Anything else is reported as missing; no frame is assumed.
 */
export function cropWorldMapping(stage: { x: number; y: number; width: number; height: number } | null | undefined, root: { x: number; y: number } | null): CropWorldMapping {
  const missing = (what: string): CropWorldMapping => ({ available: false, reason: `CHEST_REGION_MAPPING_UNAVAILABLE: ${what}` });
  if (!stage) return missing('the model declares no stage');
  if (![stage.x, stage.y, stage.width, stage.height].every(Number.isFinite) || stage.width <= 0 || stage.height <= 0) return missing('the model stage is not a positive finite box');
  if (stage.x !== -stage.width / 2 || stage.y !== 0) return missing(`the model stage (${stage.x}, ${stage.y}, ${stage.width}×${stage.height}) is not a crop frame with the root at its bottom centre`);
  if (!root) return missing('no drawn root bone position');
  if (!Number.isFinite(root.x) || !Number.isFinite(root.y) || Math.abs(root.x) > 1e-6 || Math.abs(root.y) > 1e-6) return missing(`the drawn root bone is at (${root.x}, ${root.y}), not the world origin`);
  const { x: ox, y: oy, width, height } = stage;
  return { available: true, crop: { w: width, h: height }, toWorld: (x, y) => ({ x: ox + x, y: oy + height - y }), basis: `model stage ${width}×${height} at (${ox}, ${oy}), root at world origin: world = (x − ${width / 2}, ${height} − y)` };
}
