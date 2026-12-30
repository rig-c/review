import { join, relative, sep, dirname, resolve } from 'node:path';
import { type ReviewPackage, object, safeFile } from './manifest.ts';
import { type RebuildOptions, type ProducerInputs, contourParts, configMeshes, configBonesList, handoffGap, producerInputs, VIEW_ONLY_HANDOFF_STATUS, modelingHandoffMissing, configConstraints, configFields, configCuts, idleStatus } from './rebuild-inputs.ts';
import { type BaselineResult, type InspectedCheck, baselineKey, runBaseline, runningInspectedCheck, runInspectedCheck } from './baseline.ts';
import { resolveProducer, versionAtLeast, modelingProducerTooOld, resolvePose } from './producer.ts';
import { assertScratchPath, tool, RebuildError } from './rebuild-common.ts';
import { buildGap, clothTargets, BUILD_SOURCE_UNAVAILABLE } from './rebuild-config.ts';
import { type AnimationSourceStatus, type RetargetSequence } from './rebuild-jobs.ts';
import { readFile, realpath } from 'node:fs/promises';
import { sha256 } from './retarget.ts';
import { type Handoff } from './handoff.ts';
import { configClothTags, CLOTH_KEYPOINTS_UNDECLARED, CLOTH_WRITE_SINCE, CLOTH_SOURCE_UNAVAILABLE, clothLinks } from './cloth-recipe.ts';

const baselineDir = (stateDir: string, key: string) => join(stateDir, 'baseline', key);

/** Keep baseline promises and editor readouts scoped to one review session. */
export function createRebuildStatus(p: ReviewPackage, options: RebuildOptions, assertStateOutside: () => void,
  activeProducerInputs: (editable?: boolean) => Promise<ProducerInputs>, runningId: () => string | null) {

  /** Once per session: the first time the handoff and the producer both resolve, the baseline starts (or is reused). */
  let baseline: BaselineResult | null = null, baselineRun: Promise<BaselineResult> | null = null;
  /** #108 (HQ): the inspected build's check, started once the baseline reproduces; stored beside the baseline record. */
  let inspectedCheck: InspectedCheck | null = null, inspectedCheckRun: Promise<InspectedCheck> | null = null;
  function ensureBaseline(resolved: ReturnType<typeof resolveProducer>): BaselineResult | null {
    if (options.draft || baselineRun || !p.handoff || !resolved.ok) return baseline;
    try { assertStateOutside(); } catch { return null; }
    const handoff = p.handoff, key = baselineKey(p.sourceHash, handoff, resolved.producer, resolved.compiler), rig = handoff.rig ?? p.root;
    assertScratchPath(options.stateDir, 'baseline', key);
    const show = (rel: string) => relative(p.root, join(rig, rel)).split(sep).join('/');
    baseline = { schema: 'rig-review-baseline/1', key, status: 'running', producer: tool(resolved.producer), firstDifference: null, hashes: null, reach: null, line: `baseline: running ${resolved.producer.package} ${resolved.producer.version} rig into scratch…`, exitCode: null, wallMs: null };
    const started = baseline;
    baselineRun = runBaseline(baselineDir(options.stateDir, key), key, handoff, resolved.producer, show)
      .catch((error): BaselineResult => ({ ...started, status: 'failed', line: `baseline: failed — ${error instanceof Error ? error.message : String(error)}` }))
      .then(result => {
        baseline = result;
        // Only a reproduced baseline is the inspected rig; its check is the inspected build's check.
        if (result.status === 'reproduced' && handoff.parts) {
          inspectedCheck = runningInspectedCheck(key);
          const parts = handoff.parts, dir = baselineDir(options.stateDir, key);
          inspectedCheckRun = runInspectedCheck(dir, key, parts, resolved.producer)
            .catch((error): InspectedCheck => ({ ...runningInspectedCheck(key), status: 'failed', line: `inspected check: failed — ${error instanceof Error ? error.message : String(error)}` }))
            .then(checked => (inspectedCheck = checked));
        }
        return result;
      });
    return baseline;
  }

  /** `GET /api/rebuild`: whether Apply can run here, the handoff and its baseline, and what the config holds (so the editor can start from it). */
  async function describe() {
    if (options.draft) {
      const d = options.draft.source, rec = d.record;
      const viewOnly = Boolean(options.viewOnly ?? p.viewOnly);
      const editable = d.editable && !viewOnly;
      const inputs = await activeProducerInputs(false);
      const resolved = resolveProducer(options.starts);
      const parts = contourParts(inputs.configText).map(({ name, regions }) => ({ name, regions }));
      const contour = Object.fromEntries(contourParts(inputs.configText).map(({ name, entry }) => [name, entry]));
      const rigRel = relative(options.draft.root, dirname(d.rig)).split(sep).join('/');
      const reason = !editable
        ? 'PARTS_VERDICT_READ_ONLY: Stage 1 draft is inspection-only'
        : !resolved.ok
          ? resolved.error
          : parts.length
            ? null
            : 'REBUILD_INPUTS_UNAVAILABLE: the config states no contour mesh';
      return {
        schema: 'rig-review-rebuild-status/1',
        available: editable && resolved.ok && parts.length > 0,
        ...(viewOnly ? { viewOnly: true } : {}),
        handoff: null,
        draft: {
          id: rec.id,
          kind: rec.kind,
          at: rec.at,
          producer: { name: rec.producer.name, version: rec.producer.version },
          editable,
          config: rec.config,
          ...(rec.config_inputs ? { config_inputs: rec.config_inputs } : {}),
          parts: rec.parts,
          files: rec.files,
        },
        inputs: { config: rec.config.path, parts: rec.parts.path, rig: rigRel, configHash: inputs.configHash },
        baseline: null,
        inspectedCheck: null,
        parts,
        contour,
        meshes: configMeshes(inputs.configText),
        constraints: null,
        bones: configBonesList(inputs.configText),
        fields: null,
        cuts: null,
        idle: null,
        cloth: null,
        producer: resolved.ok ? tool(resolved.producer) : null,
        compiler: resolved.ok ? tool(resolved.compiler) : null,
        retarget: {
          available: false,
          reason: 'STAGE_DRAFT_OPERATION: only applied mesh corrections belong to this inspection',
          producer: null,
          compiler: null,
          rig: rigRel,
          sequences: [],
          bones: [],
          animations: [],
        },
        animations: {
          available: false,
          reason: 'STAGE_DRAFT_OPERATION: only applied mesh corrections belong to this inspection',
          path: null,
          sha256: null,
          text: null,
          easings: null,
        },
        reason,
        running: runningId(),
      };
    }
    await options.unchanged();
    const handoff = p.handoff, gap = handoff ? handoffGap(handoff) : null;
    const viewOnly = Boolean((options.viewOnly ?? p.viewOnly) && !handoff);
    const inputs = handoff && !gap ? await producerInputs(handoff, p.handoffReason, options.starts) : null;
    const resolved = resolveProducer(options.starts);
    const parts = inputs ? contourParts(inputs.configText).map(({ name, regions }) => ({ name, regions })) : [];
    const contour = inputs ? Object.fromEntries(contourParts(inputs.configText).map(({ name, entry }) => [name, entry])) : {};
    const reason = !handoff ? (viewOnly ? VIEW_ONLY_HANDOFF_STATUS : (p.handoffReason ?? modelingHandoffMissing(null))) : gap ?? (!resolved.ok ? resolved.error : parts.length ? null : 'REBUILD_INPUTS_UNAVAILABLE: the config states no contour mesh');
    return {
      schema: 'rig-review-rebuild-status/1', available: !!inputs && resolved.ok && parts.length > 0,
      ...(viewOnly ? { viewOnly: true } : {}),
      handoff: handoff ? handoff.record : null,
      inputs: inputs && handoff ? { config: handoff.record.config.path, parts: handoff.record.parts, rig: handoff.record.rig, configHash: inputs.configHash } : null,
      baseline: ensureBaseline(resolved),
      // #108 (HQ): the physics readout's BEFORE for the inspected build; null until the baseline reproduces.
      inspectedCheck,
      parts, contour,
      // #106: every meshes entry as written, for the Mesh panel's selected part.
      meshes: inputs ? configMeshes(inputs.configText) : {},
      // The config's constraints as written (#103: the physics panel patches them by index and name).
      constraints: inputs ? configConstraints(inputs.configText) : null,
      // #109: the config's bones as written (the Bones block drags their at / points / tip).
      bones: inputs ? configBonesList(inputs.configText) : null,
      // #110: the sections the Rig fields block edits (regions, motion.blink, stops, bones, turn) as written.
      fields: inputs ? configFields(inputs.configText) : null,
      // #115: the config's cuts, patches and limbs as written, and whether the handoff can run `rig-parts build`.
      cuts: inputs ? { config: configCuts(inputs.configText), build: buildGap(handoff) } : null,
      // #104: the config's idle (tracks, blink, bones, chains) and where the inspected idle keys each track.
      idle: inputs ? await idleStatus(inputs) : null,
      // #111: the cloth recipe form — the reader's tags, the config's recipes as written, each tag's parts and chains (the
      // link preview) and why a cloth Apply cannot run here (no keypoints, no painting, an older producer), or null.
      cloth: inputs && handoff ? await clothStatus(handoff, inputs, resolved) : null,
      producer: resolved.ok ? tool(resolved.producer) : null, compiler: resolved.ok ? tool(resolved.compiler) : null,
      // #114: what the retarget editor offers — the pose producer, the declared sequences, the rig's bones and animations.
      retarget: await retargetStatus(inputs, viewOnly),
      // #235: the handoff's motion.animations_from file (path, sha256, text) and the rig's easings table for the timeline editor.
      animations: await animationsStatus(inputs, viewOnly),
      reason,
      running: runningId(),
    };
  }
  /** #235: what the keyed animation editor starts from. */
  async function animationsStatus(inputs: ProducerInputs | null, viewOnly = false): Promise<AnimationSourceStatus> {
    if (!inputs) {
      return {
        available: false,
        reason: p.handoff ? handoffGap(p.handoff) : viewOnly ? VIEW_ONLY_HANDOFF_STATUS : (p.handoffReason ?? modelingHandoffMissing(null)),
        path: null,
        sha256: null,
        text: null,
        easings: null,
      };
    }
    let easings: Record<string, [number, number, number, number]> | null = null;
    try {
      const rigMotion = JSON.parse(await readFile(join(inputs.rig, 'motion.json'), 'utf8')) as { easings?: unknown };
      if (rigMotion.easings && typeof rigMotion.easings === 'object' && !Array.isArray(rigMotion.easings)) {
        easings = rigMotion.easings as Record<string, [number, number, number, number]>;
      }
    } catch { /* optional */ }
    const configDoc = object(JSON.parse(inputs.configText), 'config');
    const motion = configDoc.motion && typeof configDoc.motion === 'object' && !Array.isArray(configDoc.motion) ? configDoc.motion as Record<string, unknown> : null;
    const relFrom = typeof motion?.animations_from === 'string' && motion.animations_from.trim() ? motion.animations_from : null;
    if (!relFrom) {
      return {
        available: false,
        reason: 'ANIMATION_SOURCE_MISSING: config.json does not declare an "animations_from" motion spec file.',
        path: null,
        sha256: null,
        text: null,
        easings,
      };
    }
    let absFrom: string;
    try { absFrom = await realpath(resolve(dirname(inputs.config), relFrom)); }
    catch {
      return {
        available: false,
        reason: `ANIMATION_SOURCE_MISSING: config motion.animations_from (${relFrom}) does not exist`,
        path: relFrom,
        sha256: null,
        text: null,
        easings,
      };
    }
    const showFrom = relative(await realpath(p.root), absFrom).split(sep).join('/') || '.';
    const handoffFile = inputs.handoff!.files.find(f => f.path === showFrom);
    if (!handoffFile) {
      return {
        available: false,
        reason: `ANIMATION_SOURCE_MISSING: config motion.animations_from (${showFrom}) is missing from the handoff`,
        path: showFrom,
        sha256: null,
        text: null,
        easings,
      };
    }
    const text = await readFile(absFrom, 'utf8'), hash = sha256(text);
    if (hash !== handoffFile.sha256) {
      return {
        available: false,
        reason: `REBUILD_INPUTS_CHANGED: ${showFrom} changed since the review was opened; restart review`,
        path: showFrom,
        sha256: hash,
        text: null,
        easings,
      };
    }
    return { available: true, reason: null, path: showFrom, sha256: hash, text, easings };
  }
  /** #111: what the cloth recipe form starts from. */
  async function clothStatus(handoff: Handoff, inputs: ProducerInputs, resolved: ReturnType<typeof resolveProducer>) {
    const config = object(JSON.parse(inputs.configText), 'config');
    let partsJson: unknown = null;
    try { partsJson = JSON.parse(await readFile(join(inputs.parts, 'parts.json'), 'utf8')); } catch { /* none: no tag lists its parts */ }
    let targets: { tags: string[]; read: boolean; reason: string | null };
    let targetsInvalid: string | null = null;
    try { targets = await clothTargets(resolved.ok ? resolved.producer.root : null, inputs.configText); }
    catch (e) { if (!(e instanceof RebuildError)) throw e; targets = { tags: configClothTags(config), read: false, reason: e.message }; targetsInvalid = e.message; }
    const reason = !handoff.keypoints || !handoff.record.keypoints ? CLOTH_KEYPOINTS_UNDECLARED
      : !resolved.ok ? resolved.error
      : !versionAtLeast(resolved.producer.version, CLOTH_WRITE_SINCE) ? modelingProducerTooOld(resolved.producer.version || 'unknown', CLOTH_WRITE_SINCE, 'rig-parts propose --cloth --write-config (entry by entry)')
      : targetsInvalid ? targetsInvalid
      : !handoff.source ? CLOTH_SOURCE_UNAVAILABLE
      : config.limbs !== undefined && !handoff.full ? BUILD_SOURCE_UNAVAILABLE : null;
    return { targets: targets.tags, targetsRead: targets.read, targetsReason: targets.reason, recipes: config.cloth ?? null, tags: clothLinks(config, partsJson, targets.tags), keypoints: handoff.record.keypoints ?? null, route: config.limbs !== undefined ? 'build' : 'rig', reason };
  }
  /** The inspected build's check once it settles (tests); null when the baseline did not reproduce. */
  async function settledInspectedCheck(): Promise<InspectedCheck | null> { await settledBaseline(); return inspectedCheckRun ? await inspectedCheckRun : inspectedCheck; }

  /** The baseline once it settles (tests, and the whole-rig ops of #102/#103 through assertWholeRigBaseline). */
  async function settledBaseline(): Promise<BaselineResult | null> { if (!baselineRun) ensureBaseline(resolveProducer(options.starts)); return baselineRun ? await baselineRun : baseline; }


  /** The package's declared `rig-pose-sequence/1` references (validated at load), with whether clean's record is on them. */
  async function retargetSequences(): Promise<RetargetSequence[]> {
    const out: RetargetSequence[] = [];
    for (const r of p.manifest.references.filter(r => r.type === 'pose')) {
      let doc: Record<string, unknown>;
      try { doc = object(JSON.parse(await readFile(await safeFile(p.root, r.path), 'utf8')), r.id); } catch { continue; }
      if (doc.spec !== 'rig-pose-sequence/1' || !Array.isArray(doc.frames)) continue;
      const people = [...new Set((doc.frames as { people?: { id?: unknown }[] }[]).flatMap(f => (f.people ?? []).map(x => String(x.id))))];
      out.push({ id: r.id, label: r.label, path: r.path, cleaned: doc.cleaned !== undefined, frames: doc.frames.length, people });
    }
    return out;
  }
  /** `GET /api/rebuild`'s retarget section (#114): whether a retarget can run here and what the editor picks from. */
  async function retargetStatus(inputs: ProducerInputs | null, viewOnly = false) {
    const resolved = resolvePose(options.starts), sequences = await retargetSequences();
    const read = async (name: string): Promise<Record<string, unknown>> => { if (!inputs) return {}; try { const v = JSON.parse(await readFile(join(inputs.rig, name), 'utf8')); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; } };
    const rig = await read('rig.json'), motion = await read('motion.json');
    const bones = (Array.isArray(rig.bones) ? rig.bones : []).map(b => (b && typeof b === 'object' ? (b as Record<string, unknown>).name : null)).filter((n): n is string => typeof n === 'string');
    const animations = motion.animations && typeof motion.animations === 'object' && !Array.isArray(motion.animations) ? Object.keys(motion.animations) : [];
    const reason = !inputs ? (p.handoff ? handoffGap(p.handoff) : viewOnly ? VIEW_ONLY_HANDOFF_STATUS : p.handoffReason ?? modelingHandoffMissing(null)) : !resolved.ok ? resolved.error : sequences.length ? null : 'RETARGET_SEQUENCE_UNAVAILABLE: the package declares no rig-pose-sequence/1 reference (a pose reference in review.json, or a *pose*.json in the opened folder)';
    return { available: reason === null, reason, producer: resolved.ok ? tool(resolved.producer) : null, compiler: resolved.ok ? tool(resolved.compiler) : null, rig: p.handoff?.record.rig ?? null, sequences, bones, animations };
  }
  return { describe, settledBaseline, settledInspectedCheck };
}
