import { type FilesDiff, type CheckSummary } from './applied-context.ts';
import { type RemeshCounts } from './mesh-entry.ts';
import { REBUILD_SCHEMA } from './rebuild-common.ts';
import { type ProducerRegion, type AppliedOp, type ApplyWorld } from './rebuild-requests.ts';
import { type BustSpec } from './chest-landmarks.ts';
import { type ConfigPatch } from './config-patch.ts';
import { type WrittenDiff, type ClothTagView } from './cloth-recipe.ts';
import { type RecompositeFigures } from './build-route.ts';
import { type RetargetRecord, type MotionSummary, type RetargetLine } from './retarget.ts';
import { type AnimationSourceOp } from './animation-ops.ts';

export type RebuildStatus = 'running' | 'built' | 'refused' | 'failed';

export interface RebuildBuild { model: string; modelUrl: string; modelHash: string; files: Record<string, string> }

export interface RebuildJob {
  files?: FilesDiff | null;
  remesh?: (RemeshCounts & {modelTriangles:number|null}) | null;
  stageInputHash?: string;
  check?: CheckSummary | null;
  schema: typeof REBUILD_SCHEMA; id: string; status: RebuildStatus; reused: boolean;
  request: { part: string; regions: ProducerRegion[]; configHash: string; entrySha256: string; bust?: BustSpec };
  producer: { package: string; version: string }; compiler: { package: string; version: string };
  lines: string[]; producerLine: string | null; exitCode: number | null; wallMs: { remesh: number | null; compile: number | null };
  build: RebuildBuild | null;
  /** #148: review's reading of a producer refusal it can explain (`producerHint`), beside the producer's line; absent otherwise. */
  hint?: string;
}

/**
 * A patch Apply (#102): the config patch, its hash and the config bytes it was made against; the op's, the compile's
 * and check's wall clocks; check's summary; and every JSON Pointer at which the scratch rig.json differs from the
 * inspected one (`diff`) — and, #125, every document the producer writes, per file, with the images by hash (`files`).
 */
export interface PatchJob {
  stageInputHash?: string;
  schema: typeof REBUILD_SCHEMA; kind: 'patch'; id: string; status: RebuildStatus; reused: boolean;
  /** #136: the producer op that ran — a `rig` patch runs `retune` when `patchRoute` routes it there, else `rig`; a remesh patch `remesh`. */
  op: AppliedOp;
  request: { patch: ConfigPatch; patchSha256: string; configHash: string };
  producer: { package: string; version: string }; compiler: { package: string; version: string };
  lines: string[]; producerLine: string | null; exitCode: number | null; wallMs: { op: number | null; compile: number | null; check: number | null };
  /** #148: as `RebuildJob.hint`. */
  hint?: string;
  check: CheckSummary | null; diff: { count: number; paths: string[] } | null;
  /** #125: the per-file diff of every producer document (`src/producer-files.ts`) and the images by hash. */
  files: FilesDiff | null;
  /** #106: a remesh patch's part counts from the revision's `remesh.json`, and the compiled model's triangles for the part. */
  remesh: (RemeshCounts & { modelTriangles: number | null }) | null;
  build: RebuildBuild | null;
  /** #115, a `build` job only: what the assemble stage read and wrote (absent on every other op, so their jobs are unchanged). */
  assembled?: AssembledView;
  /** #112: the `rigc-environment/1` schedule check read (`--environment`), by hash; absent when Apply ran under the default world. */
  environment?: ApplyWorld['record'];
  /** #111, a `cloth` job only: what `propose --cloth --write-config` wrote and how the written config was built. */
  cloth?: ClothJob;
}

/**
 * #111: a cloth recipe Apply — `rig-parts propose --cloth cloth.json --write-config config.json` on the handoff's parts,
 * painting and keypoints, then the written config built as `build` (the config declares `limbs`) or `rig --config`.
 * `refusals`: every FAIL line propose printed, verbatim; `line`: propose's own `wrote config.json: …` line; `written`:
 * every JSON Pointer at which the written config differs from cloth.json (the patched handoff config), and those outside
 * the sections propose splices (none, or the Apply is refused); `links`: the written config's chains per tag.
 */
export interface ClothJob {
  route: 'build' | 'rig';
  inputs: { source: string; keypoints: { path: string; sha256: string } };
  refusals: string[]; line: string | null; written: WrittenDiff | null; links: ClothTagView[];
  wallMs: { propose: number | null; build: number | null };
}

/**
 * #115: a `rig-parts build` job's assemble readout — the inputs it was run with (paths relative to the package root, the
 * assemble-read config files by hash), every FAIL line verbatim, the `cut:` / `limb cut:` / `limb cap:` / uncovered-hole
 * lines, the setup-pose seam and its `seam pair` lines, the recomposite figures before (the handoff's parts.json) and
 * after (the scratch one) with the scratch error map served read-only, and which parts changed against the handoff's.
 */
export interface AssembledView {
  inputs: { source: string; full: string; head: string | null; named: { field: string; path: string; sha256: string | null }[] };
  /** `refusals`: the FAIL lines of a stage that refused; `checkFails`: check's FAIL lines when its bars were not met (a judgment, the build kept). */
  refusals: string[]; checkFails: string[]; lines: string[]; seam: string[]; seamPairs: string[];
  recomposite: { line: string | null; before: RecompositeFigures | null; after: RecompositeFigures | null; errorMap: { url: string; sha256: string } | null };
  parts: { changed: string[]; unchanged: number; partsJson: { count: number; paths: string[] } } | null;
}

/**
 * #114: a retarget Apply's job — `rig-pose clean` (unless skipped), `rig-pose retarget` onto the handoff rig into
 * `<dir>/motion.json`, the handoff rig's files beside it as `<dir>/rig/` (motion.json the retarget's), then the shared
 * tail (per-file diff, compile). `refusals` holds every `FAIL` line the failing step printed, verbatim; `readings` the
 * run's FEET / STANCE / FLIP / SHORT / END-ON / LEG-SCALE / REACH lines with their frames; `motion` what the scratch
 * motion holds against the inspected rig's.
 */
export interface RetargetJob {
  stageInputHash?: string;
  schema: typeof REBUILD_SCHEMA; kind: 'retarget'; id: string; status: RebuildStatus; reused: boolean; op: 'retarget';
  request: { record: RetargetRecord; recordSha256: string; configHash: string };
  producer: { package: string; version: string }; compiler: { package: string; version: string };
  lines: string[]; producerLine: string | null; refusals: string[]; exitCode: number | null;
  wallMs: { clean: number | null; retarget: number | null; compile: number | null };
  files: FilesDiff | null; motion: MotionSummary | null; readings: RetargetLine[];
  /** The run's report `frameTimes` (`motion.report.json`): the new animation's own clock, null when absent or malformed (#164). */
  frameTimes: number[] | null;
  build: RebuildBuild | null;
}

/** A pose reference the retarget can read: a `rig-pose-sequence/1` the package declares. */
export interface RetargetSequence { id: string; label: string; path: string; cleaned: boolean; frames: number; people: string[] }

/** A delta Apply's job (#135): `remesh --delta`, then the shared tail with the per-file diff (#125); remesh's own gate holds check. */
export interface DeltaJob {
  stageInputHash?: string;
  check?: CheckSummary | null;
  schema: typeof REBUILD_SCHEMA; kind: 'delta'; id: string; status: RebuildStatus; reused: boolean; op: 'remesh';
  request: { part: string; delta: Record<string, unknown>; deltaSha256: string; configHash: string };
  producer: { package: string; version: string }; compiler: { package: string; version: string };
  lines: string[]; producerLine: string | null; exitCode: number | null; wallMs: { op: number | null; compile: number | null };
  /** #148: as `RebuildJob.hint`. */
  hint?: string;
  files: FilesDiff | null;
  remesh: (RemeshCounts & { modelTriangles: number | null }) | null;
  build: RebuildBuild | null;
}

export interface AnimationJob {
  stageInputHash?: string;
  schema: typeof REBUILD_SCHEMA; kind: 'animation'; id: string; status: RebuildStatus; reused: boolean; op: 'rig';
  request: { configHash: string; animationsFrom: { path: string; beforeSha256: string; afterSha256: string }; ops: AnimationSourceOp[]; opsSha256: string; args?: string[] };
  producer: { package: string; version: string }; compiler: { package: string; version: string };
  lines: string[]; producerLine: string | null; exitCode: number | null; wallMs: { op: number | null; compile: number | null; check: number | null };
  hint?: string;
  check: CheckSummary | null;
  files: FilesDiff | null;
  build: RebuildBuild | null;
  environment?: ApplyWorld['record'];
}

export interface AnimationSourceStatus {
  available: boolean;
  reason: string | null;
  path: string | null;
  sha256: string | null;
  text: string | null;
  easings: Record<string, [number, number, number, number]> | null;
}

export type ApplyJob = RebuildJob | PatchJob | DeltaJob | RetargetJob | AnimationJob;

export const snapshot = <J extends ApplyJob>(job: J): J => ({ ...job, lines: [...job.lines] });
