import { type Runner } from './rebuild-runner-session.ts';
import { join, relative, sep, resolve, dirname } from 'node:path';
import { readFile, writeFile, realpath } from 'node:fs/promises';
import { REBUILD_SCHEMA, RebuildError, tool } from './rebuild-common.ts';
import { scratchConfigText, stageRequirements, flagValue, rebuildConfigIdentity } from './rebuild-config.ts';
import { type ProducerInputs, producerInputs } from './rebuild-inputs.ts';
import { sha256 } from './retarget.ts';
import { resolveProducer, runTool, versionAtLeast, modelingProducerTooOld } from './producer.ts';
import { type CheckSummary } from './applied-context.ts';
import { type ApplyWorld, animationId } from './rebuild-requests.ts';
import { object } from './manifest.ts';
import { type JsonValue } from './config-patch.ts';
import { type AnimationJob } from './rebuild-jobs.ts';
import { assertWholeRigBaseline, BaselineError } from './baseline.ts';
import { CHECK_ENVIRONMENT_SINCE } from './environment-schedule.ts';
import { AnimationOpBuilder, animationOpsText } from './animation-ops.ts';
import { type Resolved, type PageEdges, type PackShape } from './rebuild-runner-apply.ts';
import { runnerAnimation } from './rebuild-runner-boundary.ts';

/** #235: spliced `animations_from` → `<dir>/animations.json`, `<dir>/config.json` pointing at it → `rig-parts rig` → compile → `rig-parts check`. */
function executeAnimation(session: Runner, job: AnimationJob, dir: string, inputs: ProducerInputs, resolved: Resolved, scratchConfig: string, splicedAnimations: string, world: ApplyWorld | null = null): Promise<void> {
  const { apply } = session;
  const args = job.request.args ?? [], producer = resolved.producer;
  return apply(job, dir, inputs, resolved, {
    cmd: 'rig', spec: 'rig',
    async run(push) {
      await writeFile(join(dir, 'animations.json'), splicedAnimations, { mode: 0o600 });
      const doc = JSON.parse(scratchConfig) as Record<string, unknown>;
      await stageRequirements(dir, inputs.requirements, doc);
      await writeFile(join(dir, 'config.json'), JSON.stringify(doc, null, 2) + '\n', { mode: 0o600 });
      const anims = [...new Set(job.request.ops.map(o => o.animation))];
      push(`review: ${producer.package} ${producer.version} rig --config config.json (${job.request.ops.length} animation op(s) on ${anims.join(', ')}; ${job.request.animationsFrom.path} ${job.request.animationsFrom.beforeSha256.slice(0, 12)}… → ${job.request.animationsFrom.afterSha256.slice(0, 12)}…) → scratch rig`);
      return runTool(producer.bin, ['rig', '--config', 'config.json', '--parts', inputs.parts, '--out', 'rig', ...args], { cwd: dir, onLine: push });
    },
    wallMs: ms => { job.wallMs.op = ms; },
    async flags() {
      return { pageEdges: flagValue(args, '--page-edges', 'free') as PageEdges, packShape: flagValue(args, '--pack-shape', 'polygon') as PackShape, note: '' };
    },
  }, {
    diff: files => { job.files = files; },
    check: (summary: CheckSummary, wallMs: number | null) => { job.wallMs.check = wallMs; job.check = summary; },
    world,
  });
}

/**
 * `POST /api/rebuild` with `{animation: {configHash, animationsFromHash, ops, args?}, environment?}` (#235): applies the cumulative
 * span-preserving ops directly to the handoff's `motion.animations_from` text (`REBUILD_ANIMATIONS_STALE` when
 * `animationsFromHash` does not match the handoff file), writes `<dir>/animations.json` and `<dir>/config.json` in
 * scratch, and runs `rig-parts rig` + `rigc build` + `check`. Empty or no-op ops (leaving `animations_from` equal to
 * the handoff text) are refused before anything is written or run; producer refusals return by name with nothing landed.
 */
export async function startAnimation(session: Runner, replaying: boolean, input: unknown, world: ApplyWorld | null = null, rawEnvironment?: unknown): Promise<{ status: number; body: unknown }> {
  const { p, options, assertStateOutside, activeProducerInputs, launch, settledBaseline, originalConfigStarts } = session;
  assertStateOutside();
  if (options.draft) {
    await activeProducerInputs();
    throw new RebuildError('STAGE_DRAFT_OPERATION', 'only applied mesh corrections belong to this inspection');
  }
  const request = runnerAnimation(input);
  await options.unchanged();
  const inputs = await producerInputs(p.handoff, p.handoffReason);
  if (inputs.configHash !== request.configHash) throw new RebuildError('REBUILD_CONFIG_STALE', 'the producer config changed since the editor read it; reload');
  const configDoc = object(JSON.parse(inputs.configText), 'config');
  const motion = configDoc.motion && typeof configDoc.motion === 'object' && !Array.isArray(configDoc.motion) ? configDoc.motion as Record<string, unknown> : null;
  const relFrom = typeof motion?.animations_from === 'string' && motion.animations_from ? motion.animations_from : null;
  if (!relFrom) throw new RebuildError('ANIMATION_SOURCE_MISSING', 'the handoff config declares no motion.animations_from');
  // The handoff records a named file's canonical path, so an alias inside the package reads as the file it names.
  let absFrom: string;
  try { absFrom = await realpath(resolve(dirname(inputs.config), relFrom)); }
  catch { throw new RebuildError('ANIMATION_SOURCE_MISSING', `config motion.animations_from (${relFrom}) does not exist`); }
  const showFrom = relative(await realpath(p.root), absFrom).split(sep).join('/') || '.';
  const handoffFile = inputs.handoff!.files.find(f => f.path === showFrom);
  if (!handoffFile) throw new RebuildError('ANIMATION_SOURCE_MISSING', `config motion.animations_from (${showFrom}) is missing from the handoff`);
  const baseAnimText = await readFile(absFrom, 'utf8'), baseAnimHash = sha256(baseAnimText);
  if (baseAnimHash !== handoffFile.sha256) throw new RebuildError('REBUILD_INPUTS_CHANGED', `${showFrom} changed since the review was opened; restart review`);
  if (request.animationsFromHash !== baseAnimHash) {
    throw new RebuildError('REBUILD_ANIMATIONS_STALE', 'the animations_from file changed since the editor read it; reload');
  }

  let fallbackEasings: Record<string, [number, number, number, number]> | undefined;
  try {
    const rigMotion = JSON.parse(await readFile(join(inputs.rig, 'motion.json'), 'utf8')) as { easings?: unknown };
    if (rigMotion.easings && typeof rigMotion.easings === 'object' && !Array.isArray(rigMotion.easings)) {
      fallbackEasings = rigMotion.easings as Record<string, [number, number, number, number]>;
    }
  } catch { /* optional */ }

  const builder = new AnimationOpBuilder(baseAnimText, fallbackEasings);
  const hasTurnDial = p.reviewedSource.rig ? Boolean(p.feedbackCatalog.turnDials?.length) : undefined;
  try {
    for (const op of request.ops) builder.apply(op, hasTurnDial);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const colon = msg.indexOf(': ');
    if (colon > 0 && /^[A-Z][A-Z0-9_]+$/.test(msg.slice(0, colon))) {
      throw new RebuildError(msg.slice(0, colon), msg.slice(colon + 2));
    }
    throw new RebuildError('ANIMATION_OP_FAILED', msg);
  }

  const splicedAnimText = builder.text;
  const effectiveOps = [...builder.ops];
  if (!builder.dirty || splicedAnimText === baseAnimText || effectiveOps.length === 0) {
    throw new RebuildError('ANIMATION_OPS_NOOP', 'the animation operations leave animations_from byte-identical; nothing to apply');
  }

  const resolved = resolveProducer(options.starts);
  if (!resolved.ok) return { status: 200, body: { status: 'refused', error: resolved.error, producerLine: resolved.error } };
  if (world && !versionAtLeast(resolved.producer.version, CHECK_ENVIRONMENT_SINCE)) {
    const error = modelingProducerTooOld(resolved.producer.version || 'unknown', CHECK_ENVIRONMENT_SINCE, 'rig-parts check --environment');
    return { status: 200, body: { status: 'refused', error, producerLine: error } };
  }
  try { assertWholeRigBaseline(await settledBaseline()); } catch (e) { if (e instanceof BaselineError) throw new RebuildError(e.code, e.message.slice(e.code.length + 2)); throw e; }

  const opsText = animationOpsText(effectiveOps), opsSha256 = sha256(opsText), afterSha256 = sha256(splicedAnimText);
  const id = animationId({
    sourceHash: p.sourceHash,
    configHash: rebuildConfigIdentity(inputs),
    animationsFromHash: baseAnimHash,
    opsText,
    producer: `${resolved.producer.package}@${resolved.producer.version}`,
    compiler: `${resolved.compiler.package}@${resolved.compiler.version}`,
    args: request.args,
    ...(world ? { environment: world.record.sha256 } : {}),
  });
  const scratchDoc = JSON.parse(scratchConfigText(inputs.config, configDoc as unknown as JsonValue, options.starts, originalConfigStarts)) as Record<string, unknown>;
  (scratchDoc.motion as Record<string, unknown>).animations_from = 'animations.json';
  const scratchCfgText = JSON.stringify(scratchDoc, null, 2) + '\n';
  const recordedBody = {
    animation: {
      configHash: inputs.configHash,
      animationsFromHash: baseAnimHash,
      ops: effectiveOps,
      ...(request.args.length ? { args: request.args } : {}),
    },
    ...(world && rawEnvironment !== undefined ? { environment: rawEnvironment } : {}),
  };

  const job: AnimationJob = {
    schema: REBUILD_SCHEMA,
    kind: 'animation',
    id,
    status: 'running',
    reused: false,
    op: 'rig',
    request: {
      configHash: inputs.configHash,
      animationsFrom: { path: showFrom, beforeSha256: baseAnimHash, afterSha256 },
      ops: effectiveOps,
      opsSha256,
      ...(request.args.length ? { args: [...request.args] } : {}),
    },
    producer: tool(resolved.producer),
    compiler: tool(resolved.compiler),
    lines: [],
    producerLine: null,
    exitCode: null,
    wallMs: { op: null, compile: null, check: null },
    check: null,
    files: null,
    build: null,
    ...(world ? { environment: world.record } : {}),
  };
  return launch(job, resolved, recordedBody, replaying, dir => executeAnimation(session, job, dir, inputs, resolved, scratchCfgText, splicedAnimText, world));
}
