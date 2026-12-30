import { type Runner } from './rebuild-runner-session.ts';
import { runnerPatch } from './rebuild-runner-boundary.ts';
import { executePatch } from './rebuild-runner-patch-op.ts';
import { resolveProducer, versionAtLeast, modelingProducerTooOld } from './producer.ts';
import { type ApplyWorld, type AppliedOp, patchId } from './rebuild-requests.ts';
import { readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { type JsonValue, type ConfigPatch, ConfigPatchError, assertPatchFresh, assertOpNames, applyConfigPatch, remeshPart, patchSha256 } from './config-patch.ts';
import { type BuildPlan, type ClothPlan, assertNamedFilesHeld, assembledView, clothTargets, hasAssemblyConfig, rebuildConfigIdentity } from './rebuild-config.ts';
import { type PatchJob } from './rebuild-jobs.ts';
import { tool, RebuildError, REBUILD_SCHEMA } from './rebuild-common.ts';
import { assertWholeRigBaseline, BaselineError } from './baseline.ts';
import { needsBuild, newBuildFile, buildNamedFiles } from './build-route.ts';
import { clothPatchKind, CLOTH_PATCH_MIXED, CLOTH_KEYPOINTS_UNDECLARED, CLOTH_WRITE_SINCE, CLOTH_SOURCE_UNAVAILABLE, configClothTags, clothTargetsUnavailable, CLOTH_TARGETS_UNAVAILABLE } from './cloth-recipe.ts';
import { CHECK_ENVIRONMENT_SINCE } from './environment-schedule.ts';
import { patchRoute } from './retune-route.ts';

/**
 * `POST /api/rebuild` with `{patch}`: the patch is checked against the handoff config's bytes (`EDIT_PATCH_STALE`),
 * applied to a scratch copy, and the op it names runs on that copy. A `rig` patch inside retune's scope runs `retune`
 * on a producer that has it (#136, `src/retune-route.ts`); any other `rig` patch rebuilds the whole rig and first needs
 * the baseline to have reproduced the inspected rig (`EDIT_BASELINE_MISMATCH` naming the path). Refusals come before anything is run.
 */
export async function startPatch(session: Runner, replaying: boolean, input: unknown, world: ApplyWorld | null = null, body: unknown = { patch: input }): Promise<{ status: number; body: unknown }> {
  const { p, options, assertStateOutside, activeProducerInputs, launch, handoffBuildPlan, originalConfigStarts, settledBaseline } = session;
  let patch: ConfigPatch;
  try { patch = runnerPatch(input); } catch (e) { if (e instanceof ConfigPatchError) throw new RebuildError(e.code, e.message.slice(e.code.length + 2)); throw e; }
  assertStateOutside();
  const inputs = await activeProducerInputs();
  if (options.draft && (patch.op.cmd !== 'remesh' || world !== null)) {
    throw new RebuildError('STAGE_DRAFT_OPERATION', 'only applied mesh corrections belong to this inspection');
  }
  let patched: JsonValue, part: string | null = null;
  const original = JSON.parse(inputs.configText) as JsonValue;
  try {
    assertPatchFresh(patch, inputs.configHash);
    assertOpNames(original, patch.ops);
    patched = applyConfigPatch(original, patch.ops);
    if (patch.op.cmd === 'remesh') part = remeshPart(patch);
  } catch (e) { if (e instanceof ConfigPatchError) throw new RebuildError(e.code, e.message.slice(e.code.length + 2)); throw e; }
  assertNamedFilesHeld(original, patched, originalConfigStarts ?? [dirname(inputs.config), ...options.starts]);
  // #111: a cloth recipe patch (every op under /cloth) runs propose --cloth --write-config, then builds what it wrote.
  // Decision 1: without the declared keypoints the draft moves the body bones, so it is refused before anything else.
  const clothKind = clothPatchKind(patch.ops);
  if (clothKind === 'mixed') throw new RebuildError('CLOTH_PATCH_MIXED', CLOTH_PATCH_MIXED.slice('CLOTH_PATCH_MIXED: '.length));
  const clothing = clothKind === 'cloth' && patch.op.cmd === 'rig';
  if (clothing && (!p.handoff!.keypoints || !p.handoff!.record.keypoints)) throw new RebuildError('CLOTH_KEYPOINTS_UNDECLARED', CLOTH_KEYPOINTS_UNDECLARED.slice('CLOTH_KEYPOINTS_UNDECLARED: '.length));
  const resolved = resolveProducer(options.starts);
  if (!resolved.ok) return { status: 200, body: { status: 'refused', error: resolved.error, producerLine: resolved.error } };
  if (patch.producer.name !== resolved.producer.package || patch.producer.version !== resolved.producer.version) throw new RebuildError('EDIT_PRODUCER_MISMATCH', `the patch was made for ${patch.producer.name} ${patch.producer.version}; the installed producer is ${resolved.producer.package} ${resolved.producer.version}`);
  // #112: `check --environment` is @rig-c/parts 1.48.0's (parts#538); an older producer is refused by name, nothing run.
  if (world && !versionAtLeast(resolved.producer.version, CHECK_ENVIRONMENT_SINCE)) { const error = modelingProducerTooOld(resolved.producer.version || 'unknown', CHECK_ENVIRONMENT_SINCE, 'rig-parts check --environment'); return { status: 200, body: { status: 'refused', error, producerLine: error } }; }
  // #136: the whole-rig rebuild is the fast path (~18 s) and gives the same bytes when the baseline is reproduced,
  // so it stays the default. Only when the config cannot reproduce the inspected rig (a repaired build) does a
  // patch inside retune's scope run retune, which holds the rest of the inspected rig itself (~52 s).
  // #115: a cut, patch or limb edit (or a bone edit on a config with limbs) is read by assemble, so it runs `build`.
  let clothPlan: ClothPlan | null = null;
  if (clothing) {
    if (!versionAtLeast(resolved.producer.version, CLOTH_WRITE_SINCE)) { const error = modelingProducerTooOld(resolved.producer.version || 'unknown', CLOTH_WRITE_SINCE, 'rig-parts propose --cloth --write-config (entry by entry)'); return { status: 200, body: { status: 'refused', error, producerLine: error } }; }
    if (!p.handoff!.source) throw new RebuildError('MODELING_INPUT_UNAVAILABLE', CLOTH_SOURCE_UNAVAILABLE.slice('MODELING_INPUT_UNAVAILABLE: '.length));
    const targets = await clothTargets(resolved.producer.root, inputs.configText);
    if (!targets.read && configClothTags(patched).some(t => !targets.tags.includes(t))) {
      const error = targets.reason ?? clothTargetsUnavailable(resolved.producer.version);
      throw new RebuildError(CLOTH_TARGETS_UNAVAILABLE, error.slice(CLOTH_TARGETS_UNAVAILABLE.length + 2));
    }
    let partsJson: unknown = null;
    try { partsJson = JSON.parse(await readFile(join(inputs.parts, 'parts.json'), 'utf8')); } catch { /* propose reads parts.json itself and refuses by name */ }
    clothPlan = { source: p.handoff!.source, keypoints: p.handoff!.keypoints!, partsJson, targets: targets.tags };
  }
  // Decision 2 (#111): the written config is built as #115 builds when it declares limbs, else by `rig --config`.
  const building = patch.op.cmd === 'rig' && (needsBuild(patch.ops, original) || (clothing && !!original && typeof original === 'object' && !Array.isArray(original) && (original as Record<string, unknown>).limbs !== undefined));
  let plan: BuildPlan | null = null;
  if (building) {
    const held = newBuildFile(original, patched);
    if (held) throw new RebuildError('EDIT_PATCH_PATH_HELD', `${held} names a file the handoff config does not; a patch may not name a new file (review sends no path)`);
    plan = await handoffBuildPlan(patched);
  } else if (clothPlan && p.handoff!.full && hasAssemblyConfig(clothPlan.partsJson) && buildNamedFiles(patched).length) {
    // These assembly sidecars can sit outside the handoff's hashed run directories. Bind them before scratch reuse.
    try { clothPlan.namedAssembly = await handoffBuildPlan(patched); }
    catch (error) { if (!(error instanceof RebuildError)) throw error; clothPlan.namedAssembly = error; }
  }
  const route = patch.op.cmd === 'remesh' ? 'remesh' : clothing ? 'cloth' : building ? 'build' : patchRoute(patch.ops, resolved.producer.version);
  const baselineNow = route === 'retune' ? await settledBaseline() : null;
  const op: AppliedOp = route === 'retune' && baselineNow?.status === 'reproduced' ? 'rig' : route;
  if (op === 'rig' || op === 'build' || op === 'cloth') {
    try { assertWholeRigBaseline(await settledBaseline()); } catch (e) { if (e instanceof BaselineError) throw new RebuildError(e.code, e.message.slice(e.code.length + 2)); throw e; }
  }
  const buildIdentity = plan ?? clothPlan?.namedAssembly;
  const id = patchId({ sourceHash: p.sourceHash, configHash: rebuildConfigIdentity(inputs), patch, producer: `${resolved.producer.package}@${resolved.producer.version}`, compiler: `${resolved.compiler.package}@${resolved.compiler.version}`, op, ...(buildIdentity && !(buildIdentity instanceof RebuildError) ? { buildInputs: buildIdentity.inputsHash } : {}), ...(world ? { environment: world.record.sha256 } : {}), ...(clothPlan ? { cloth: p.handoff!.record.keypoints!.sha256 } : {}) });
  const job: PatchJob = { schema: REBUILD_SCHEMA, kind: 'patch', id, status: 'running', reused: false, op, request: { patch, patchSha256: patchSha256(patch), configHash: inputs.configHash }, producer: tool(resolved.producer), compiler: tool(resolved.compiler), lines: [], producerLine: null, exitCode: null, wallMs: { op: null, compile: null, check: null }, check: null, diff: null, files: null, remesh: null, build: null,
    ...(plan ? { assembled: assembledView(plan) } : {}),
    ...(world ? { environment: world.record } : {}),
    ...(clothPlan ? { cloth: { route: building ? 'build' as const : 'rig' as const, inputs: { source: p.handoff!.record.source?.path ?? '', keypoints: { ...p.handoff!.record.keypoints! } }, refusals: [], line: null, written: null, links: [], wallMs: { propose: null, build: null } } } : {}) };
  return launch(job, resolved, body, replaying, dir => executePatch(session, job, dir, inputs, resolved, patched, part, plan, world, clothPlan));
}
