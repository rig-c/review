import { CHEST_REGIONS_MAX } from './chest-regions.ts';
import { bad, RebuildError, REBUILD_SCHEMA } from './rebuild-common.ts';
import { GRID, type BustSpec, parseBustSpec, BustSpecError, deriveBust, bustMeshEntry } from './chest-landmarks.ts';
import { object } from './manifest.ts';
import { contourParts } from './rebuild-inputs.ts';
import { sha256, type RetargetRecord, retargetRecordText } from './retarget.ts';
import { parseSchedule, scheduleText, ScheduleError } from './environment-schedule.ts';
import { type AnimationSourceOp, parseAnimationSourceOp } from './animation-ops.ts';
import { PATCH_FLAGS, type ConfigPatch, patchText } from './config-patch.ts';
import { MAX_ANIMATION_OPS } from './applied-context.ts';

const MAX_REGIONS = CHEST_REGIONS_MAX, MAX_POINTS = 256;

export type ProducerRegion =
  | { name: string; shape: 'circle'; cx: number; cy: number; r: number; bone: string; spacing: number; band: number }
  | { name: string; bone: string; shape: 'polygon'; points: [number, number][]; spacing: number; band: number };

const finite = (value: unknown, field: string, min = -Infinity, exclusive = false): number => {
  if (typeof value !== 'number' || !Number.isFinite(value) || (exclusive ? value <= min : value < min)) bad(`${field} must be a finite number${min === -Infinity ? '' : exclusive ? ` > ${min}` : ` >= ${min}`}`);
  return value as number;
};

const onGrid = (value: number, field: string) => { if (!Number.isInteger(value * GRID)) bad(`${field} is off the 1/${GRID} px grid`); return value; };

/** One designated region in the producer's config shape. Geometry beyond types and the grid is the producer's to judge. */
function parseProducerRegion(value: unknown, field: string, bones: readonly string[] | null): ProducerRegion {
  const v = object(value, field), keys = Object.keys(v).sort().join(',');
  const name = v.name, bone = v.bone;
  if (typeof name !== 'string' || !/^[A-Za-z0-9_.-]{1,64}$/.test(name)) bad(`${field}.name`);
  if (typeof bone !== 'string' || !bone || bone.length > 128) bad(`${field}.bone`);
  if (bones && !bones.includes(bone as string)) throw new RebuildError('REBUILD_REGION_BONE_UNKNOWN', `${field}.bone ${String(bone)} is not a bone of the loaded model`);
  const spacing = finite(v.spacing, `${field}.spacing`, 0, true), band = onGrid(finite(v.band, `${field}.band`, 0), `${field}.band`);
  if (v.shape === 'circle') {
    if (keys !== 'band,bone,cx,cy,name,r,shape,spacing') bad(`${field}: a circle holds exactly name, shape, cx, cy, r, bone, spacing, band`);
    return { name: name as string, shape: 'circle', cx: onGrid(finite(v.cx, `${field}.cx`), `${field}.cx`), cy: onGrid(finite(v.cy, `${field}.cy`), `${field}.cy`), r: finite(v.r, `${field}.r`, 0, true), bone: bone as string, spacing, band };
  }
  if (v.shape === 'polygon') {
    if (keys !== 'band,bone,name,points,shape,spacing') bad(`${field}: a polygon holds exactly name, bone, shape, points, spacing, band`);
    if (!Array.isArray(v.points) || v.points.length < 3 || v.points.length > MAX_POINTS) bad(`${field}.points must hold 3–${MAX_POINTS} points`);
    const points = (v.points as unknown[]).map((p, i): [number, number] => {
      if (!Array.isArray(p) || p.length !== 2) bad(`${field}.points[${i}]`);
      const [x, y] = p as unknown[];
      return [onGrid(finite(x, `${field}.points[${i}].x`), `${field}.points[${i}].x`), onGrid(finite(y, `${field}.points[${i}].y`), `${field}.points[${i}].y`)];
    });
    return { name: name as string, bone: bone as string, shape: 'polygon', points, spacing, band };
  }
  return bad(`${field}.shape must be circle or polygon`);
}

/**
 * `{part, regions}` (#99, the regions as written) or `{part, bust}` (#105, the `contour.bust` landmarks); `regions` of a
 * bust request is review's derivation of the two circles (`src/chest-landmarks.ts`), recorded beside it, never sent.
 */
export interface RebuildRequest { part: string; regions: ProducerRegion[]; configHash: string; bust?: BustSpec }

/** `{part, regions, configHash}` or `{part, bust, configHash}`: no path, no flag, no command — the server composes everything else. */
export function parseRebuildRequest(input: unknown, bones: readonly string[] | null): RebuildRequest {
  const v = object(input, 'rebuild'), keys = Object.keys(v).sort().join(',');
  if (keys !== 'configHash,part,regions' && keys !== 'bust,configHash,part') bad('expected exactly {part, regions, configHash} or {part, bust, configHash}');
  if (typeof v.part !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(v.part)) bad('part');
  if (typeof v.configHash !== 'string' || !/^[a-f0-9]{64}$/.test(v.configHash)) bad('configHash');
  if ('bust' in v) {
    // Typed as the producer's loader types it; whether the circles clear and the bones resolve is the producer's call.
    let bust: BustSpec;
    try { bust = parseBustSpec(v.bust); } catch (e) { if (e instanceof BustSpecError) throw new RebuildError(e.code, e.message.slice(e.code.length + 2)); throw e; }
    return { part: v.part as string, regions: deriveBust(bust).regions.map(r => ({ ...r })), configHash: v.configHash as string, bust };
  }
  if (!Array.isArray(v.regions) || v.regions.length < 1 || v.regions.length > MAX_REGIONS) bad(`regions must hold 1–${MAX_REGIONS} entries`);
  const regions = (v.regions as unknown[]).map((r, i) => parseProducerRegion(r, `regions[${i}]`, bones));
  if (new Set(regions.map(r => r.name)).size !== regions.length) bad('regions: duplicate names');
  return { part: v.part as string, regions, configHash: v.configHash as string };
}

/** The part's config entry with `contour.regions` replaced by the designation (and, on a bust-only entry, `contour.bust` with it, #314) and every other field as written. */
export function meshEntryText(configText: string, part: string, regions: readonly ProducerRegion[]): string {
  const found = contourParts(configText).find(p => p.name === part);
  if (!found) throw new RebuildError('REBUILD_PART_NOT_CONTOUR', `config meshes.${part} is not a contour entry; regions apply to contour meshes only`);
  const entry = structuredClone(found.entry), contour = entry.contour as Record<string, unknown>;
  // #314: on a bust-only entry the editor's rows are the circles derived from `contour.bust`, so they replace the
  // shorthand (the mirror of `bustMeshEntry`); kept beside it, the producer would meet bust_r and bust_l twice.
  if (!found.regions.length) delete contour.bust;
  contour.regions = regions.map(r => ({ ...r }));
  return JSON.stringify(entry, null, 1) + '\n';
}

/** The part's config entry with `contour.bust` in place of `contour.regions` (#105) and every other field as written. */
export function bustEntryText(configText: string, part: string, bust: BustSpec): string {
  const found = contourParts(configText).find(p => p.name === part);
  if (!found) throw new RebuildError('REBUILD_PART_NOT_CONTOUR', `config meshes.${part} is not a contour entry; contour.bust applies to contour meshes only`);
  return JSON.stringify(bustMeshEntry(found.entry, bust), null, 1) + '\n';
}

/** Deterministic: the package, the config bytes, the part, the entry bytes and both tool versions. No clock. */
export function designationId(input: { sourceHash: string; configHash: string; part: string; entry: string; producer: string; compiler: string }): string {
  return sha256(JSON.stringify([REBUILD_SCHEMA, input.sourceHash, input.configHash, input.part, input.entry, input.producer, input.compiler]));
}

/** #112: the exported schedule an Apply's check reads, as written into the scratch directory, and what the job records of it. */
export interface ApplyWorld { text: string; record: { sha256: string; steps: number } }

/** `{patch, environment}`'s schedule: parsed as data and re-serialized, so its hash is the exported bytes'. */
export function parseApplyWorld(value: unknown): ApplyWorld {
  try { const schedule = parseSchedule(value), text = scheduleText(schedule); return { text, record: { sha256: sha256(text), steps: schedule.steps.length } }; }
  catch (e) { if (e instanceof ScheduleError) throw new RebuildError('REBUILD_REQUEST_INVALID', `environment: ${e.message}`); throw e; }
}

/** The producer op a patch job ran (#136; `build` since #115). */
export type AppliedOp = 'rig' | 'retune' | 'remesh' | 'build' | 'cloth';

/** Deterministic: the package, the config bytes, the record's bytes and both tool versions. No clock. */
export function retargetId(input: { sourceHash: string; configHash: string; record: RetargetRecord; producer: string; compiler: string }): string {
  return sha256(JSON.stringify([REBUILD_SCHEMA, 'retarget', input.sourceHash, input.configHash, retargetRecordText(input.record), input.producer, input.compiler]));
}

/**
 * #135: Edit Mesh's Apply · Rebuild — `{part, delta, configHash}`, the delta being the `rig-review-mesh-edit/1` document
 * the editor exports (`src/mesh-edit.ts`, `basis: "setup"`). Review checks only the envelope: the document's schema,
 * basis, source counts and hash and every op are the producer's to judge (`rig-parts remesh --delta`), and its
 * `REMESH_DELTA_*` / `REMESH_*` line comes back verbatim. The delta is written as `meshEditText` writes the download,
 * so `deltaSha256` is the `mesh-edit.binding.json` file hash of the same document.
 */
export interface DeltaRequest { part: string; delta: Record<string, unknown>; configHash: string }

export function parseDeltaRequest(input: unknown): DeltaRequest {
  const v = object(input, 'rebuild'), keys = Object.keys(v).sort().join(',');
  if (keys !== 'configHash,delta,part') bad('expected exactly {part, delta, configHash}');
  if (typeof v.part !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(v.part)) bad('part');
  if (typeof v.configHash !== 'string' || !/^[a-f0-9]{64}$/.test(v.configHash)) bad('configHash');
  if (!v.delta || typeof v.delta !== 'object' || Array.isArray(v.delta)) bad('delta must be one rig-review-mesh-edit/1 document');
  return { part: v.part as string, delta: v.delta as Record<string, unknown>, configHash: v.configHash as string };
}

/** Deterministic: the package, the config bytes, the part, the delta's bytes and both tool versions. No clock. */
export function deltaId(input: { sourceHash: string; configHash: string; part: string; deltaText: string; producer: string; compiler: string }): string {
  return sha256(JSON.stringify([REBUILD_SCHEMA, 'delta', input.sourceHash, input.configHash, input.part, input.deltaText, input.producer, input.compiler]));
}

/** #235: keyed animation Apply — `{animation: {configHash, animationsFromHash, ops, args?}}`, spliced onto a scratch copy of `animations_from` and built with `rig-parts rig` + `check`. */
export interface AnimationRequest { configHash: string; animationsFromHash: string; ops: AnimationSourceOp[]; args: string[] }

function parseAnimationArgs(args: unknown): string[] {
  if (args === undefined) return [];
  if (!Array.isArray(args) || args.length > 16 || !args.every(a => typeof a === 'string')) bad('args must be an array of at most 16 strings');
  const list = args as string[], seen = new Set<string>();
  for (let i = 0; i < list.length; i += 2) {
    const flag = list[i]!, value = list[i + 1];
    if (seen.has(flag)) bad(`args: ${flag} given twice`);
    seen.add(flag);
    if (value === undefined) bad(`args: ${flag} has no value`);
    const allowed = Object.hasOwn(PATCH_FLAGS, flag) ? PATCH_FLAGS[flag] : undefined;
    if (!allowed) return bad(`args: ${flag} is not a flag an animation Apply may pass to rig (allowed: ${Object.keys(PATCH_FLAGS).join(', ')})`);
    if (!allowed.includes(value)) bad(`args: ${flag} ${value} (allowed: ${allowed.join(' | ')})`);
  }
  return [...list];
}

export function parseAnimationRequest(input: unknown): AnimationRequest {
  const v = object(input, 'animation'), keys = Object.keys(v).sort().join(',');
  if (keys !== 'animationsFromHash,configHash,ops' && keys !== 'animationsFromHash,args,configHash,ops') bad('expected {configHash, animationsFromHash, ops, args?}');
  if (typeof v.configHash !== 'string' || !/^[a-f0-9]{64}$/.test(v.configHash)) bad('configHash');
  if (typeof v.animationsFromHash !== 'string' || !/^[a-f0-9]{64}$/.test(v.animationsFromHash)) bad('animationsFromHash');
  const args = parseAnimationArgs(v.args);
  if (!Array.isArray(v.ops)) return bad('ops must be an array');
  if (v.ops.length > MAX_ANIMATION_OPS) throw new RebuildError('ANIMATION_OPS_TOO_MANY', `ops must hold at most ${MAX_ANIMATION_OPS} entries (got ${v.ops.length})`);
  if (v.ops.length === 0) throw new RebuildError('ANIMATION_OPS_EMPTY', 'ops must hold at least 1 operation; nothing to apply');
  const ops = v.ops.map((op, i) => {
    try { return parseAnimationSourceOp(op, `ops[${i}]`); }
    catch (e) { return bad(e instanceof Error ? e.message : String(e)); }
  });
  return { configHash: v.configHash as string, animationsFromHash: v.animationsFromHash as string, ops, args };
}

/** Deterministic: the package, the config bytes, the handoff animations_from bytes, the canonical ops bytes, both tool versions, any non-default rig flags, and any exported environment schedule. No clock. */
export function animationId(input: { sourceHash: string; configHash: string; animationsFromHash: string; opsText: string; producer: string; compiler: string; args?: readonly string[]; environment?: string }): string {
  return sha256(JSON.stringify([REBUILD_SCHEMA, 'animation', input.sourceHash, input.configHash, input.animationsFromHash, input.opsText, input.producer, input.compiler, ...(input.args?.length ? [input.args] : []), ...(input.environment ? ['environment', input.environment] : [])]));
}

/**
 * Deterministic: the package, the config bytes, the patch's own bytes and both tool versions. No clock. A retune-routed
 * patch adds its op (#136), so a scratch build the whole-rig path left for the same patch is never reused as retune's.
 */
export function patchId(input: { sourceHash: string; configHash: string; patch: ConfigPatch; producer: string; compiler: string; op?: AppliedOp; buildInputs?: string; environment?: string; cloth?: string }): string {
  // #115: a build-routed patch adds its op and the hash of the files assemble reads (painting, runs, named files).
  // #112: an Apply whose check reads a schedule adds the schedule's hash, so a default-world build is never reused for it.
  return sha256(JSON.stringify([REBUILD_SCHEMA, 'patch', input.sourceHash, input.configHash, patchText(input.patch), input.producer, input.compiler, ...(input.op === 'retune' ? ['retune'] : []), ...(input.op === 'build' ? ['build', input.buildInputs ?? ''] : []), ...(input.op === 'cloth' ? ['cloth', input.cloth ?? '', input.buildInputs ?? ''] : []), ...(input.environment ? ['environment', input.environment] : [])]));
}
