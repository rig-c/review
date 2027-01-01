/**
 * Chest-region designation (`family-chest-regions/1`): pure geometry, validation and the exact JSON text the
 * public generator's example files use. No DOM, no filesystem. Review designates and exports these values as
 * evidence; regenerating a mesh from them is the producer path, never this module.
 */

import { type ChestRegion, chestRegionsOverlap, ellipsePolygon, isCropPoint, onGrid } from './chest-region-geometry.ts';

export {
  type CropPoint, type ChestRegion, onGrid, ellipsePolygon, CHEST_ELLIPSE_TOLERANCE, CHEST_ELLIPSE_MIN_POINTS,
  type ChestEllipseFit, fitChestEllipse, pythonRound, type ChestCircle, CHEST_CIRCLE_LIMITS, clampNonOverlapping,
  type CropWorldMapping, cropWorldMapping,
} from './chest-region-geometry.ts';

const CHEST_REGIONS_SPEC = 'family-chest-regions/1';
/** An export holds 1–8 regions, the same set Apply · Rebuild accepts (#118); the public examples hold two. */
export const CHEST_REGIONS_MAX = 8;

type ChestSegment = string | [string, [number, number], [number, number]];
/**
 * The producer's contour block (@rig-c/parts, `meshes.<part>.contour`): `maxEdge`, `stray` and `bridges` are optional
 * there, and an absent one is "none", never a guessed value — no outline edge is cut, no island is left out, a second
 * island refuses (the one-island rule). `bridges` has one value, `true`; the producer refuses `false`. So a document
 * carries each of the three only when it is declared, and review never writes a default for one (#318).
 */
interface ChestContour { tolerance: number; margin: number; spacing: number; maxEdge?: number; stray?: number; bridges?: true; regions: ChestRegion[] }
interface ChestMesh { contour: ChestContour; r?: number; segments?: ChestSegment[] }
export interface ChestRegionsDocument {
  spec: typeof CHEST_REGIONS_SPEC;
  coordinates: string;
  publicGenerator: string;
  mesh: { name: string; value: ChestMesh };
  sourceRule?: string;
}

interface ChestRegionInput {
  name: string;
  bone: string;
  center: [number, number];
  semiAxes: [number, number];
  spacing: number;
  band: number;
  /** Medial clip line x: the polygon side toward this x stops at it (x ≤ clip when clip > centre x, x ≥ clip when clip < centre x). */
  clip?: number;
}
export interface ChestRegionsInput {
  crop: { w: number; h: number };
  generator: string;
  mesh?: string;
  /** `bridges` is the detail block's checkbox: `false` (unchecked) is absence, as the producer has no `false`. */
  contour: Omit<ChestContour, 'regions' | 'bridges'> & { bridges?: boolean };
  regions: ChestRegionInput[];
  r?: number;
  segments?: unknown;
  sourceRule?: string;
  /** The loaded model's bone names; when present every region bone must be one of them. */
  bones?: readonly string[] | null;
}

export class ChestRegionError extends Error {
  constructor(readonly code: string, detail: string) { super(`${code} ${detail}`.trim()); }
}

function finite(value: unknown, region: string, field: string, min: number, inclusive = true): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || (inclusive ? value < min : value <= min)) throw new ChestRegionError('CHEST_REGION_VALUE_INVALID', `${region} ${field}`);
  return value;
}

/** The examples' sentence for their two regions; any other count lists the bones from screen-left to screen-right. */
function coordinatesText(crop: { w: number; h: number }, regions: ChestRegionInput[]): string {
  const sorted = [...regions].sort((a, b) => a.center[0] - b.center[0]), frame = `${crop.w}x${crop.h} crop pixels, x screen-right and y down`;
  if (sorted.length === 2) return `${frame}; ${sorted[0]!.bone} screen-left, ${sorted[1]!.bone} screen-right`;
  return `${frame}; ${sorted.length === 1 ? `one region, ${sorted[0]!.bone}` : `${sorted.length} regions screen-left to screen-right: ${sorted.map(r => r.bone).join(', ')}`}`;
}

function segmentList(value: unknown): ChestSegment[] {
  if (!Array.isArray(value)) throw new ChestRegionError('CHEST_SEGMENTS_INVALID', 'expected an array');
  const segments: ChestSegment[] = [];
  for (let i = 0; i < value.length; i++) {
    const item: unknown = Object.hasOwn(value, i) ? value[i] : undefined;
    if (typeof item === 'string' && item) segments.push(item);
    else if (Array.isArray(item) && item.length === 3 && [0, 1, 2].every(key => Object.hasOwn(item, key)) &&
        typeof item[0] === 'string' && item[0] && isCropPoint(item[1]) && isCropPoint(item[2])) {
      segments.push([item[0], [item[1][0], item[1][1]], [item[2][0], item[2][1]]]);
    } else throw new ChestRegionError('CHEST_SEGMENTS_INVALID', `segments[${i}]`);
  }
  return segments;
}

export function buildChestRegions(input: ChestRegionsInput): ChestRegionsDocument {
  const w = finite(input.crop?.w, 'crop', 'w', 0, false), h = finite(input.crop?.h, 'crop', 'h', 0, false);
  if (typeof input.generator !== 'string' || !input.generator.trim()) throw new ChestRegionError('CHEST_REGIONS_GENERATOR_MISSING', '');
  const { mesh, meshName } = designate(input, w, h);
  return { spec: CHEST_REGIONS_SPEC, coordinates: coordinatesText({ w, h }, input.regions), publicGenerator: input.generator, mesh: { name: meshName, value: mesh }, ...(input.sourceRule ? { sourceRule: input.sourceRule } : {}) };
}

/**
 * #323: the regions a designation holds, refused by every rule `buildChestRegions` applies except the generator's. The
 * generator is the export file's declaration of who will read it — the config records none — so it gates export, not
 * the overlay that shows the regions.
 */
export function chestDisplayRegions(input: Omit<ChestRegionsInput, 'generator'>): ChestRegion[] {
  const w = finite(input.crop?.w, 'crop', 'w', 0, false), h = finite(input.crop?.h, 'crop', 'h', 0, false);
  return designate(input, w, h).mesh.contour.regions;
}

function designate(input: Omit<ChestRegionsInput, 'generator'>, w: number, h: number): { mesh: ChestMesh; meshName: string } {
  if (input.regions.length < 1 || input.regions.length > CHEST_REGIONS_MAX) throw new ChestRegionError('CHEST_REGIONS_COUNT', `${input.regions.length} (1–${CHEST_REGIONS_MAX})`);
  const c = input.contour;
  for (const field of ['tolerance', 'margin', 'spacing'] as const) finite(c[field], 'contour', field, 0);
  // #318: absent is the producer's "none"; written, maxEdge is a positive number (the producer's config rule) and stray 0 or more.
  if (c.maxEdge !== undefined) finite(c.maxEdge, 'contour', 'maxEdge', 0, false);
  if (c.stray !== undefined) finite(c.stray, 'contour', 'stray', 0);
  if (c.bridges !== undefined && typeof c.bridges !== 'boolean') throw new ChestRegionError('CHEST_REGION_VALUE_INVALID', 'contour bridges');
  const names = new Set<string>(), regions: ChestRegion[] = [];
  for (const region of input.regions) {
    const name = region.name;
    if (typeof name !== 'string' || !/^[A-Za-z0-9_.-]{1,64}$/.test(name)) throw new ChestRegionError('CHEST_REGION_VALUE_INVALID', `${String(name)} name`);
    if (names.has(name)) throw new ChestRegionError('CHEST_REGION_NAME_DUPLICATE', name);
    names.add(name);
    if (typeof region.bone !== 'string' || !region.bone) throw new ChestRegionError('CHEST_REGION_VALUE_INVALID', `${name} bone`);
    if (input.bones && !input.bones.includes(region.bone)) throw new ChestRegionError('CHEST_REGION_BONE_UNKNOWN', region.bone);
    const cx = finite(region.center?.[0], name, 'center x', -Infinity), cy = finite(region.center?.[1], name, 'center y', -Infinity);
    const ax = finite(region.semiAxes?.[0], name, 'semi-axis x', 0, false), ay = finite(region.semiAxes?.[1], name, 'semi-axis y', 0, false);
    const spacing = finite(region.spacing, name, 'spacing', 0, false), band = finite(region.band, name, 'band', 0);
    if (region.clip !== undefined) finite(region.clip, name, 'clip', -Infinity);
    for (const [field, value] of [['center x', cx], ['center y', cy], ['band', band], ...(region.clip === undefined ? [] : [['clip', region.clip]])] as [string, number][]) {
      if (!onGrid(value)) throw new ChestRegionError('CHEST_REGION_OFF_GRID', `${name} ${field}`);
    }
    // Equal semi-axes without a clip are the examples' circle; anything else stays the 32-sample polygon.
    if (ax === ay && region.clip === undefined) {
      if (cx - ax < 0 || cy - ax < 0 || cx + ax > w || cy + ax > h) throw new ChestRegionError('CHEST_REGION_OUT_OF_CROP', name);
      regions.push({ name, shape: 'circle', cx, cy, r: ax, bone: region.bone, spacing, band });
      continue;
    }
    const points = ellipsePolygon([cx, cy], [ax, ay], 32, region.clip);
    if (points.some(([x, y]) => x < 0 || y < 0 || x > w || y > h)) throw new ChestRegionError('CHEST_REGION_OUT_OF_CROP', name);
    regions.push({ name, bone: region.bone, shape: 'polygon', points, spacing, band });
  }
  for (let i = 0; i < regions.length; i++) for (let j = i + 1; j < regions.length; j++) {
    if (chestRegionsOverlap(regions[i]!, regions[j]!)) throw new ChestRegionError('CHEST_REGIONS_OVERLAP', `${regions[i]!.name} ${regions[j]!.name}`);
  }
  const mesh: ChestMesh = { contour: { tolerance: c.tolerance, margin: c.margin, spacing: c.spacing, ...(c.maxEdge === undefined ? {} : { maxEdge: c.maxEdge }), ...(c.stray === undefined ? {} : { stray: c.stray }), ...(c.bridges === true ? { bridges: true as const } : {}), regions } };
  if (input.r !== undefined) mesh.r = finite(input.r, 'mesh', 'r', 0);
  if (input.segments !== undefined) mesh.segments = segmentList(input.segments);
  const meshName = input.mesh ?? 'topwear';
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(meshName)) throw new ChestRegionError('CHEST_REGION_VALUE_INVALID', 'mesh name');
  return { mesh, meshName };
}

/** Python-style JSON text (`json.dumps(value, indent=2)` + newline), the examples' exact formatting; `{float}` marks a Python float. */
type Emit = { float: number } | number | string | boolean | Emit[] | { [key: string]: Emit };
const isFloat = (v: unknown): v is { float: number } => !!v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 1 && 'float' in v;
function numberText(value: number, float: boolean): string {
  if (!Number.isFinite(value)) throw new ChestRegionError('CHEST_REGION_VALUE_INVALID', 'non-finite number');
  const v = value === 0 ? 0 : value, text = String(v);
  if (/e/i.test(text)) throw new ChestRegionError('CHEST_REGION_VALUE_INVALID', `number ${text} needs exponent notation`);
  return float && Number.isInteger(v) ? `${text}.0` : text;
}
const stringText = (value: string) => JSON.stringify(value).replace(/[\u007f-￿]/g, ch => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`);
function emit(value: Emit, depth: number): string {
  const pad = '  '.repeat(depth + 1), close = '  '.repeat(depth);
  if (isFloat(value)) return numberText(value.float, true);
  if (typeof value === 'number') return numberText(value, false);
  if (typeof value === 'string') return stringText(value);
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (Array.isArray(value)) return value.length ? `[\n${value.map(v => pad + emit(v, depth + 1)).join(',\n')}\n${close}]` : '[]';
  const entries = Object.entries(value);
  return entries.length ? `{\n${entries.map(([k, v]) => `${pad}${stringText(k)}: ${emit(v, depth + 1)}`).join(',\n')}\n${close}}` : '{}';
}

export function serializeChestRegions(doc: ChestRegionsDocument): string {
  const mesh = doc.mesh.value, contour = mesh.contour;
  const value: { [key: string]: Emit } = {
    spec: doc.spec,
    coordinates: doc.coordinates,
    publicGenerator: doc.publicGenerator,
    [`meshes.${doc.mesh.name}`]: {
      contour: {
        tolerance: contour.tolerance, margin: contour.margin, spacing: contour.spacing,
        ...(contour.maxEdge === undefined ? {} : { maxEdge: contour.maxEdge }), ...(contour.stray === undefined ? {} : { stray: contour.stray }), ...(contour.bridges === true ? { bridges: true } : {}),
        regions: contour.regions.map((r): Emit => r.shape === 'circle'
          ? { name: r.name, shape: r.shape, cx: r.cx, cy: r.cy, r: r.r, bone: r.bone, spacing: r.spacing, band: r.band }
          : { name: r.name, bone: r.bone, shape: r.shape, points: r.points.map(([x, y]) => [{ float: x }, { float: y }]), spacing: r.spacing, band: r.band }),
      },
      ...(mesh.r === undefined ? {} : { r: mesh.r }),
      ...(mesh.segments === undefined ? {} : { segments: mesh.segments as Emit[] }),
    },
    ...(doc.sourceRule === undefined ? {} : { sourceRule: doc.sourceRule }),
  };
  return emit(value, 0) + '\n';
}

export interface ChestRegionsBinding {
  schema: 'rig-review-chest-regions-binding/1';
  file: { name: 'chest-regions.json'; sha256: string };
  package: string;
  model: string | null;
  motion: string | null;
  exportedAt: string;
  tools: { viewerVersion: string; runtimeVersion: string };
  mapping: string;
  evidence: string;
}
export function chestRegionsBinding(input: { fileSha256: string; sourceHash: string; reviewedSource: { viewerVersion: string; runtimeVersion: string; rig: { sha256: string } | null; motion: { sha256: string } | null }; exportedAt: string; mapping: string }): ChestRegionsBinding {
  return {
    schema: 'rig-review-chest-regions-binding/1',
    file: { name: 'chest-regions.json', sha256: input.fileSha256 },
    package: input.sourceHash,
    model: input.reviewedSource.rig?.sha256 ?? null,
    motion: input.reviewedSource.motion?.sha256 ?? null,
    exportedAt: input.exportedAt,
    tools: { viewerVersion: input.reviewedSource.viewerVersion, runtimeVersion: input.reviewedSource.runtimeVersion },
    mapping: input.mapping,
    evidence: 'Designation is review evidence, not an approval. Nothing was written into the package; regeneration is the producer path.',
  };
}
