/**
 * What a feedback record's `context.applied` holds: the exact last applied state that was on the stage when the note was
 * written, or null. `rig-review-applied/1` is #99's region designation; `rig-review-applied/2` (#102) is a config patch
 * with its hash, the producer's line, the scratch `check.json` summary and the structural diff against the inspected
 * rig.json. A remesh patch from the Mesh panel (#106) adds `mesh`: the part and its vertex / triangle / hull counts before
 * and after, as the revision's `remesh.json` states them. #125 adds `files`: the diff of every document the producer
 * writes (`src/producer-files.ts`), per file, and its images by hash; records without it (older ones) stay valid. #136
 * adds `op`: the producer op that ran (`rig`, `retune` or `remesh`); records without it stay valid.
 * `rig-review-applied/3` (#135) is Edit Mesh's delta, run by `rig-parts remesh --delta`: the `rig-review-mesh-edit/1`
 * document as sent (by content) and the SHA-256 of its bytes (`deltaSha256`, the download's file hash), the part, the
 * producer's line, `op` "remesh", the per-file diff and the part's counts.
 * `rig-review-applied/4` (#114) is a retarget: the `rig-review-retarget/1` record (the sequence by reference, path and
 * hash; the map by content and hash; the typed flags and their argv in `op`), the producer's line, what the scratch
 * motion holds against the inspected rig's (`motion`), the per-file diff and the run's FEET / STANCE / FLIP / SHORT /
 * END-ON / LEG-SCALE / REACH lines with their frames.
 * Records without `applied`, or with null, stay valid. Pure.
 */
import { CONFIG_PATCH_SCHEMA, parseConfigPatch, type ConfigPatch } from './config-patch.ts';
import { parseBustSpec } from './chest-landmarks.ts';
import { MESH_EDIT_BASIS, MESH_EDIT_MAX_OPS, MESH_EDIT_SCHEMA } from './mesh-edit.ts';
import { assertRetargetRecord, hex, RETARGET_LINE_CODES, type MotionSummary, type RetargetLine, type RetargetRecord } from './retarget.ts';
import { MAX_ANIMATION_OPS, parseAnimationSourceOp, type AnimationSourceOp } from './animation-ops.ts';
import { isObject } from './setup-mesh.ts';
import { isPlainObject, snapshotData } from './value-checks.ts';
import { hasOperations } from './applied-patch-panels.ts';
import { denseStrings as stringList } from './mesh-entry-fields.ts';
import { count, type MeshCounts } from './mesh-entry-counts.ts';
import {
  exact, filesDiffText, lineOrNull, MAX_DIFF_PATHS, meshCounts, parseAssembled, parseCheck,
  parseCloth, parseFilesDiff, tool, validDiff,
  type AppliedAssembled, type AppliedCloth, type CheckSummary, type FilesDiff,
} from './applied-context-fields.ts';
export { CHECK_SUMMARY_SCHEMA, checkSummary } from './applied-context-fields.ts';
export { filesDiffText, MAX_DIFF_PATHS, type AppliedAssembled, type CheckSummary, type FilesDiff };

export const APPLIED_REGIONS_SCHEMA = 'rig-review-applied/1';
export const APPLIED_PATCH_SCHEMA = 'rig-review-applied/2';
export const APPLIED_DELTA_SCHEMA = 'rig-review-applied/3';
export const APPLIED_RETARGET_SCHEMA = 'rig-review-applied/4';
export const APPLIED_ANIMATION_SCHEMA = 'rig-review-applied/5';
/** At most this many animation source ops are kept in a record. */
export { MAX_ANIMATION_OPS } from './animation-ops.ts';
/** At most this many retarget lines are kept in a record. */
export const MAX_RETARGET_LINES = 200;
interface Tool { package: string; version: string }
export interface AppliedPatch {
  stageInputHash?: string;
  schema: typeof APPLIED_PATCH_SCHEMA;
  buildId: string;
  patch: ConfigPatch;
  patchSha256: string;
  configHash: string;
  producer: Tool; compiler: Tool;
  line: string | null;
  check: CheckSummary | null;
  /** rig.json's diff (#102), kept as it was for older readers; `files` carries it too. */
  diff: { count: number; paths: string[] } | null;
  modelHash: string;
  /** #106, a remesh patch only: `remesh.json`'s part counts. */
  mesh?: { part: string; before: MeshCounts; after: MeshCounts };
  /** #125: every producer document's diff, per file, and the images by hash. Absent in older records. */
  files?: FilesDiff | null;
  /** #136: the producer op that ran — `retune`, `rig` or (#115) `build` for a `rig` patch, `remesh` for a remesh patch. Absent in older records. */
  op?: 'rig' | 'retune' | 'remesh' | 'build' | 'cloth';
  /** #111, a `cloth` op only: how the config propose wrote was built, the keypoints it read and where the written config differs from its input. */
  cloth?: AppliedCloth;
  /** #115, a `build` op only: the build's wall clock, the recomposite figures before and after, the parts it changed and its `seam pair` lines. */
  assembled?: AppliedAssembled;
  /** #112: the `rigc-environment/1` schedule the Apply's check read (`--environment`), by hash and step count. Absent: the default world. */
  environment?: { sha256: string; steps: number };
}
/** #135: Edit Mesh's delta as applied by `rig-parts remesh --delta`. */
export interface AppliedDelta {
  stageInputHash?: string;
  check?: CheckSummary | null;
  schema: typeof APPLIED_DELTA_SCHEMA;
  buildId: string;
  part: string;
  /** The `rig-review-mesh-edit/1` document as sent to the producer. */
  delta: Record<string, unknown>;
  /** SHA-256 of the delta's bytes as written (`meshEditText`): the binding's `file.sha256` for the same document. */
  deltaSha256: string;
  configHash: string;
  producer: Tool; compiler: Tool;
  line: string | null;
  op: 'remesh';
  files: FilesDiff | null;
  mesh?: { part: string; before: MeshCounts; after: MeshCounts };
  modelHash: string;
}
/** #114: a retarget as applied by `rig-pose clean` + `rig-pose retarget`, compiled in scratch. */
export interface AppliedRetarget {
  schema: typeof APPLIED_RETARGET_SCHEMA;
  buildId: string;
  retarget: RetargetRecord;
  /** SHA-256 of the record's bytes as review hashes them (`retargetRecordText`). */
  recordSha256: string;
  configHash: string;
  producer: Tool; compiler: Tool;
  line: string | null;
  motion: MotionSummary;
  files: FilesDiff | null;
  readings: RetargetLine[];
  modelHash: string;
}
/** #235: keyed animation edits applied to a scratch copy of `config.motion.animations_from`, rebuilt with `rig-parts rig` and `check`. */
export interface AppliedAnimation {
  schema: typeof APPLIED_ANIMATION_SCHEMA;
  buildId: string;
  configHash: string;
  animationsFrom: { path: string; beforeSha256: string; afterSha256: string };
  ops: AnimationSourceOp[];
  opsSha256: string;
  /** The rig flags this Apply passed, empty when none; they are part of what rebuilds this state. */
  args: string[];
  producer: Tool; compiler: Tool;
  line: string | null;
  check: CheckSummary | null;
  files: FilesDiff | null;
  modelHash: string;
  /** #112: the exported `rigc-environment/1` schedule Apply's check read, when "Use for readings" was on. */
  environment?: { sha256: string; steps: number };
}

/** Preserve older empty lists. The producer owns geometry, but each recorded entry must be JSON object data. */
function producerEntries(entries: unknown[], field: string): void {
  if (!entries.length) return;
  if (!hasOperations(entries)) throw new Error(`${field}: expected a list of objects`);
  try { snapshotData(entries); } catch { throw new Error(`${field}: expected JSON data`); }
}

/** Null, #99's region record or #102's patch record, each exactly its shape. */
export function parseAppliedContext(value: unknown): void {
  if (value === null) return;
  if (!isObject(value)) throw new Error('feedback.context.applied: expected an applied record or null');
  const field = 'feedback.context.applied';
  if(Object.hasOwn(value,'stageInputHash')&&!hex(value.stageInputHash))throw new Error(`${field}.stageInputHash: SHA-256 required`);
  if (value.schema === APPLIED_REGIONS_SCHEMA) {
    // #105: a landmarks Apply adds `bust` (the contour.bust entry as sent); its `regions` are review's derived circles.
    const keys = Object.hasOwn(value, 'bust') ? 'buildId,bust,compiler,configHash,entrySha256,line,modelHash,part,producer,regions,schema' : 'buildId,compiler,configHash,entrySha256,line,modelHash,part,producer,regions,schema';
    const v = exact(value, keys + ['check','stageInputHash','files','mesh'].filter(k=>Object.hasOwn(value,k)).map(k=>','+k).join(''), field);
    if (Object.hasOwn(v, 'check')) parseCheck(v.check, `${field}.check`);
    if (Object.hasOwn(v, 'stageInputHash')&&!hex(v.stageInputHash))throw new Error(`${field}.stageInputHash: SHA-256 required`);
    if(Object.hasOwn(v,'files'))parseFilesDiff(v.files,`${field}.files`);
    if(Object.hasOwn(v,'mesh')){const m=exact(v.mesh,'after,before,part',`${field}.mesh`);if(m.part!==v.part)throw new Error(`${field}.mesh.part: expected the designated part`);meshCounts(m.before,`${field}.mesh.before`);meshCounts(m.after,`${field}.mesh.after`);}
    if (Object.hasOwn(v, 'bust')) { try { parseBustSpec(v.bust, `${field}.bust`); } catch (e) { throw new Error(e instanceof Error ? e.message : String(e)); } }
    if (![v.buildId, v.configHash, v.entrySha256, v.modelHash].every(hex)) throw new Error(`${field}: buildId, configHash, entrySha256 and modelHash are SHA-256 hex`);
    if (typeof v.part !== 'string' || !Array.isArray(v.regions)) throw new Error(`${field}: part and regions`);
    producerEntries(v.regions, `${field}.regions`);
    tool(v.producer, `${field}.producer`); tool(v.compiler, `${field}.compiler`); lineOrNull(v.line, `${field}.line`);
    return;
  }
  if (value.schema === APPLIED_PATCH_SCHEMA) {
    const v = exact(value, `${Object.hasOwn(value, 'stageInputHash')?'stageInputHash,':''}${Object.hasOwn(value, 'assembled') ? 'assembled,' : ''}buildId,check,${Object.hasOwn(value, 'cloth') ? 'cloth,' : ''}compiler,configHash,diff,${Object.hasOwn(value, 'environment') ? 'environment,' : ''}${Object.hasOwn(value, 'files') ? 'files,' : ''}line,${Object.hasOwn(value, 'mesh') ? 'mesh,' : ''}modelHash,${Object.hasOwn(value, 'op') ? 'op,' : ''}patch,patchSha256,producer,schema`, field);
    if (![v.buildId, v.configHash, v.patchSha256, v.modelHash].every(hex)) throw new Error(`${field}: buildId, configHash, patchSha256 and modelHash are SHA-256 hex`);
    let patch: ConfigPatch;
    try { patch = parseConfigPatch(v.patch); } catch (e) { throw new Error(`${field}.patch: ${e instanceof Error ? e.message : String(e)}`); }
    if (!hasOperations(patch.ops)) throw new Error(`${field}.patch: expected a dense list of operations`);
    if (patch.config_sha256 !== v.configHash) throw new Error(`${field}: patch.config_sha256 is not configHash`);
    tool(v.producer, `${field}.producer`); tool(v.compiler, `${field}.compiler`); lineOrNull(v.line, `${field}.line`);
    parseCheck(v.check, `${field}.check`);
    if (Object.hasOwn(v, 'mesh')) {
      const m = exact(v.mesh, 'after,before,part', `${field}.mesh`);
      if (patch.op.cmd !== 'remesh' || patch.op.args[patch.op.args.indexOf('--part') + 1] !== m.part) throw new Error(`${field}.mesh.part: the part the patch's remesh names`);
      meshCounts(m.before, `${field}.mesh.before`); meshCounts(m.after, `${field}.mesh.after`);
    }
    if (Object.hasOwn(v, 'files')) parseFilesDiff(v.files, `${field}.files`);
    if (Object.hasOwn(v, 'environment')) { const e = exact(v.environment, 'sha256,steps', `${field}.environment`); if (!hex(e.sha256) || !Number.isSafeInteger(e.steps) || (e.steps as number) < 1) throw new Error(`${field}.environment: {sha256 (SHA-256 hex), steps ≥ 1}`); }
    // #136: a remesh patch ran remesh; a rig patch ran rig, retune or (#115) build.
    if (Object.hasOwn(v, 'op') && !(patch.op.cmd === 'remesh' ? ['remesh'] : ['rig', 'retune', 'build', 'cloth']).includes(v.op as string)) throw new Error(`${field}.op: ${patch.op.cmd === 'remesh' ? '"remesh" for a remesh patch' : '"rig", "retune", "build" or "cloth" for a rig patch'}`);
    // #111: a cloth op carries its record, and only a cloth op; its ops are all under /cloth.
    if (Object.hasOwn(v, 'cloth') !== (v.op === 'cloth')) throw new Error(`${field}.cloth: present exactly when op is "cloth"`);
    const cloth = Object.hasOwn(v, 'cloth') ? parseCloth(v.cloth, `${field}.cloth`) : null;
    if (cloth && !patch.ops.every(o => o.path.split('/')[1] === 'cloth')) throw new Error(`${field}.patch: a cloth op's patch edits /cloth only`);
    // #115: the build's measurements ride with a build op only (and #111, a cloth op built as build), and such an op carries them.
    if (Object.hasOwn(v, 'assembled') !== (v.op === 'build' || cloth?.route === 'build')) throw new Error(`${field}.assembled: present exactly when op is "build" (or "cloth" built as build)`);
    if (Object.hasOwn(v, 'assembled')) parseAssembled(v.assembled, `${field}.assembled`);
    if (v.diff !== null) {
      const d = exact(v.diff, 'count,paths', `${field}.diff`);
      if (!validDiff(d.count, d.paths)) throw new Error(`${field}.diff: {count, paths ≤ ${MAX_DIFF_PATHS}}`);
    }
    return;
  }
  if (value.schema === APPLIED_DELTA_SCHEMA) {
    const v = exact(value, `${Object.hasOwn(value,'stageInputHash')?'stageInputHash,':''}buildId,${Object.hasOwn(value, 'check') ? 'check,' : ''}compiler,configHash,delta,deltaSha256,files,line,${Object.hasOwn(value, 'mesh') ? 'mesh,' : ''}modelHash,op,part,producer,schema`, field);
    if (![v.buildId, v.configHash, v.deltaSha256, v.modelHash].every(hex)) throw new Error(`${field}: buildId, configHash, deltaSha256 and modelHash are SHA-256 hex`);
    if (typeof v.part !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(v.part)) throw new Error(`${field}.part: the part remesh --delta ran on`);
    const d = v.delta;
    if (!isPlainObject(d) || d.schema !== MESH_EDIT_SCHEMA || d.basis !== MESH_EDIT_BASIS || d.slot !== v.part || !isPlainObject(d.source) || !Object.hasOwn(d.source, 'hash') || !hex(d.source.hash) || !Array.isArray(d.ops) || d.ops.length > MESH_EDIT_MAX_OPS) throw new Error(`${field}.delta: a ${MESH_EDIT_SCHEMA} document (basis "${MESH_EDIT_BASIS}", slot the part, source.hash, at most ${MESH_EDIT_MAX_OPS} ops)`);
    producerEntries(d.ops, `${field}.delta.ops`);
    if (v.op !== 'remesh') throw new Error(`${field}.op: "remesh" for a mesh-edit delta`);
    tool(v.producer, `${field}.producer`); tool(v.compiler, `${field}.compiler`); lineOrNull(v.line, `${field}.line`);
    if (Object.hasOwn(v, 'check')) parseCheck(v.check, `${field}.check`);
    parseFilesDiff(v.files, `${field}.files`);
    if (Object.hasOwn(v, 'mesh')) {
      const m = exact(v.mesh, 'after,before,part', `${field}.mesh`);
      if (m.part !== v.part) throw new Error(`${field}.mesh.part: the delta's part`);
      meshCounts(m.before, `${field}.mesh.before`); meshCounts(m.after, `${field}.mesh.after`);
    }
    return;
  }
  if (value.schema === APPLIED_RETARGET_SCHEMA) {
    const v = exact(value, 'buildId,compiler,configHash,files,line,modelHash,motion,producer,readings,recordSha256,retarget,schema', field);
    if (![v.buildId, v.configHash, v.recordSha256, v.modelHash].every(hex)) throw new Error(`${field}: buildId, configHash, recordSha256 and modelHash are SHA-256 hex`);
    const record = assertRetargetRecord(v.retarget, `${field}.retarget`);
    if (record.config_sha256 !== v.configHash) throw new Error(`${field}: retarget.config_sha256 is not configHash`);
    tool(v.producer, `${field}.producer`); tool(v.compiler, `${field}.compiler`); lineOrNull(v.line, `${field}.line`);
    const m = exact(v.motion, 'animation,animationSha256,animations,changed,kept,motionSha256', `${field}.motion`);
    if (m.animation !== record.flags.animation || typeof m.kept !== 'boolean' || !hex(m.motionSha256) || (m.animationSha256 !== null && !hex(m.animationSha256)) || !stringList(m.animations) || !stringList(m.changed)) throw new Error(`${field}.motion: {animation (the record's), animations, kept, changed, animationSha256, motionSha256}`);
    parseFilesDiff(v.files, `${field}.files`);
    if (!Array.isArray(v.readings) || v.readings.length > MAX_RETARGET_LINES) throw new Error(`${field}.readings: at most ${MAX_RETARGET_LINES} lines`);
    for (const [i, r] of v.readings.entries()) {
      const x = exact(r, 'code,frame,line,time', `${field}.readings[${i}]`);
      if (!(RETARGET_LINE_CODES as readonly string[]).includes(x.code as string) || typeof x.line !== 'string' || x.line.length > 4000 || (x.frame !== null && !count(x.frame)) || (x.time !== null && (typeof x.time !== 'number' || !Number.isFinite(x.time)))) throw new Error(`${field}.readings[${i}]: {code, line, frame, time}`);
    }
    return;
  }
  if (value.schema === APPLIED_ANIMATION_SCHEMA) {
    const v = exact(value, `animationsFrom,args,buildId,check,compiler,configHash,${Object.hasOwn(value, 'environment') ? 'environment,' : ''}files,line,modelHash,ops,opsSha256,producer,schema`, field);
    if (![v.buildId, v.configHash, v.opsSha256, v.modelHash].every(hex)) throw new Error(`${field}: buildId, configHash, opsSha256 and modelHash are SHA-256 hex`);
    const af = exact(v.animationsFrom, 'afterSha256,beforeSha256,path', `${field}.animationsFrom`);
    if (typeof af.path !== 'string' || !af.path || !hex(af.beforeSha256) || !hex(af.afterSha256)) throw new Error(`${field}.animationsFrom: {path, beforeSha256, afterSha256 (SHA-256 hex)}`);
    if (!Array.isArray(v.ops) || v.ops.length < 1 || v.ops.length > MAX_ANIMATION_OPS) throw new Error(`${field}.ops: 1–${MAX_ANIMATION_OPS} animation ops`);
    for (const [i, op] of v.ops.entries()) parseAnimationSourceOp(op, `${field}.ops[${i}]`);
    if (!stringList(v.args, 16)) throw new Error(`${field}.args: at most 16 strings`);
    tool(v.producer, `${field}.producer`); tool(v.compiler, `${field}.compiler`); lineOrNull(v.line, `${field}.line`);
    parseCheck(v.check, `${field}.check`);
    parseFilesDiff(v.files, `${field}.files`);
    if (Object.hasOwn(v, 'environment')) { const e = exact(v.environment, 'sha256,steps', `${field}.environment`); if (!hex(e.sha256) || !Number.isSafeInteger(e.steps) || (e.steps as number) < 1) throw new Error(`${field}.environment: {sha256 (SHA-256 hex), steps ≥ 1}`); }
    return;
  }
  throw new Error(`${field}.schema: expected ${APPLIED_REGIONS_SCHEMA}, ${APPLIED_PATCH_SCHEMA} (patch ${CONFIG_PATCH_SCHEMA}), ${APPLIED_DELTA_SCHEMA} (mesh-edit delta), ${APPLIED_RETARGET_SCHEMA} (retarget) or ${APPLIED_ANIMATION_SCHEMA} (animation)`);
}

/** The export's one readable line for a valid applied record; the raw context still follows it. */
export function appliedSummary(value: unknown): string | null {
  try { parseAppliedContext(value); } catch { return null; }
  if (value === null) return 'the inspected build (nothing applied)';
  const v = value as Record<string, unknown>, producer = v.producer as Tool, model = String(v.modelHash).slice(0, 12);
  if (v.schema === APPLIED_REGIONS_SCHEMA && v.bust) return `contour.bust landmarks on ${String(v.part)} with ${producer.package} ${producer.version} · model ${model}…`;
  if (v.schema === APPLIED_REGIONS_SCHEMA) return `regions on ${String(v.part)} with ${producer.package} ${producer.version} · model ${model}…`;
  if (v.schema === APPLIED_RETARGET_SCHEMA) {
    const r = value as AppliedRetarget, seq = r.retarget.sequence;
    return `retarget "${r.motion.animation}" from ${seq.reference} (${seq.sha256.slice(0, 12)}…) with map ${r.retarget.map_sha256.slice(0, 12)}… and ${producer.package} ${producer.version} (${r.retarget.op.clean ? 'clean, ' : ''}retarget ${r.retarget.op.args.join(' ')})${r.motion.kept ? '' : ` · changed ${r.motion.changed.join(', ')}`} · ${r.readings.length} line(s) · model ${model}…`;
  }
  if (v.schema === APPLIED_DELTA_SCHEMA) {
    const d = value as AppliedDelta, ops = (d.delta.ops as unknown[]).length;
    const mesh = d.mesh ? ` · ${d.mesh.part} v ${d.mesh.before.vertices} t ${d.mesh.before.triangles} → v ${d.mesh.after.vertices} t ${d.mesh.after.triangles}` : '';
    return `mesh edit ${d.deltaSha256.slice(0, 12)}… (remesh --delta; ${ops} op(s) on ${d.part}) with ${producer.package} ${producer.version}${d.files ? ` · ${filesDiffText(d.files)}` : ''}${mesh} · model ${model}…`;
  }
  if (v.schema === APPLIED_ANIMATION_SCHEMA) {
    const a = value as AppliedAnimation;
    const anims = [...new Set(a.ops.map(o => o.animation))];
    const check = a.check ? `check ${a.check.pass === null ? 'not read' : a.check.pass ? 'PASS' : 'FAIL'}` : 'check not run';
    const env = a.environment ? ` under the exported world (${a.environment.steps} step(s), sha256 ${a.environment.sha256.slice(0, 16)})` : '';
    const diff = a.files ? ` · ${filesDiffText(a.files)}` : '';
    return `animation ${a.opsSha256.slice(0, 12)}… (${a.ops.length} op(s) on ${anims.join(', ')}; ${a.animationsFrom.path} ${a.animationsFrom.beforeSha256.slice(0, 12)}… → ${a.animationsFrom.afterSha256.slice(0, 12)}…) with ${producer.package} ${producer.version} · ${check}${env}${diff} · model ${model}…`;
  }
  const a = value as AppliedPatch, paths = a.patch.ops.map(o => `${o.op} ${o.path}`);
  const check = a.check ? `check ${a.check.pass === null ? 'not read' : a.check.pass ? 'PASS' : 'FAIL'}` : 'check not run';
  const diff = a.files ? ` · ${filesDiffText(a.files)}` : a.diff ? ` · rig.json differs at ${a.diff.count} path(s)` : '';
  const mesh = a.mesh ? ` · ${a.mesh.part} v ${a.mesh.before.vertices} t ${a.mesh.before.triangles} → v ${a.mesh.after.vertices} t ${a.mesh.after.triangles}` : '';
  const assembled = a.assembled ? ` · build ${a.assembled.wallMs === null ? '—' : `${(a.assembled.wallMs / 1000).toFixed(1)} s`}${a.assembled.partsChanged.length ? ` · parts changed: ${a.assembled.partsChanged.slice(0, 6).join(', ')}${a.assembled.partsChanged.length > 6 ? ', …' : ''}` : ''}${a.assembled.recomposite.before && a.assembled.recomposite.after ? ` · recomposite error px ${a.assembled.recomposite.before.error_px} → ${a.assembled.recomposite.after.error_px}` : ''}` : '';
  const cloth = a.cloth ? ` · propose --cloth wrote a config differing at ${a.cloth.written.count} path(s), built by ${a.cloth.route === 'build' ? 'build' : 'rig --config'} · keypoints ${a.cloth.keypoints.path} (${a.cloth.keypoints.sha256.slice(0, 12)}…)` : '';
  return `patch ${a.patchSha256.slice(0, 12)}… (${a.op ?? a.patch.op.cmd}; ${paths.slice(0, 3).join(', ')}${paths.length > 3 ? `, +${paths.length - 3}` : ''}) with ${producer.package} ${producer.version} · ${check}${diff}${mesh}${cloth}${assembled} · model ${model}…`;
}

/**
 * HQ ruling on #103: a scratch build whose `rig-parts check` FAILed may be loaded and looked at, but a review whose
 * applied state failed check is not submitted. The refusal names check's FAIL line — the summary's `check: FAIL …` line,
 * else the first bar check.json marks FAIL — verbatim. Null when the record is not a patch or its check did not FAIL.
 */
export function appliedCheckRefusal(value: unknown): string | null {
  if (isObject(value) && [APPLIED_REGIONS_SCHEMA, APPLIED_DELTA_SCHEMA].includes(String(value.schema)) && Object.hasOwn(value, 'check')) {
    if (!isObject(value.check) || !Object.hasOwn(value.check, 'pass') || !Object.hasOwn(value.check, 'exitCode') || value.check.pass !== true || value.check.exitCode !== 0) return 'EDIT_SUBMIT_UNCHECKED: applied mesh has no successful producer check';
  }
  if (!isObject(value) || (value.schema !== APPLIED_PATCH_SCHEMA && value.schema !== APPLIED_ANIMATION_SCHEMA) || !isObject(value.check) || value.check.pass !== false) return null;
  const check = value.check as unknown as CheckSummary;
  const bar = Object.entries(check.bars ?? {}).find(([, status]) => status === 'FAIL')?.[0];
  const line = typeof check.line === 'string' && /\bFAIL\b/.test(check.line) ? check.line : bar ? `${bar}: FAIL` : `check exited ${check.exitCode}`;
  return `EDIT_SUBMIT_UNCHECKED: applied build failed check — ${line}`;
}
