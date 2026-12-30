import { resolveProducer, type CompileRequest, type ProcessResult, firstRefusal, runTool, compileArgs, remeshArgs, versionAtLeast, modelingProducerTooOld, remeshDeltaArgs, REMESH_DELTA_SINCE, resolvePose } from './producer.ts';
import { type FilesDiff, type CheckSummary, filesDiffText, checkSummary, MAX_RETARGET_LINES } from './applied-context.ts';
import { type ApplyWorld, type AppliedOp, patchId, parseDeltaRequest, deltaId, retargetId, parseAnimationRequest, animationId, parseApplyWorld, parseRebuildRequest, bustEntryText, meshEntryText, designationId } from './rebuild-requests.ts';
import { type CarryingOp, provenanceFile, carriedCheck, RETUNE_CHECK_SINCE, REMESH_CHECK_SINCE, revisionBinding, carriedCheckSummary } from './retune-check.ts';
import { readFile, rm, mkdir, writeFile, lstat, rename, realpath, readdir, copyFile } from 'node:fs/promises';
import { join, relative, sep, isAbsolute, resolve, dirname } from 'node:path';
import { type ReviewPackage, object, safeFile, packagePath } from './manifest.ts';
import { type RebuildOptions, type ProducerInputs, draftProducerInputs, producerInputs } from './rebuild-inputs.ts';
import { type JsonValue, type ConfigPatch, parseConfigPatch, ConfigPatchError, assertPatchFresh, assertOpNames, applyConfigPatch, remeshPart, patchSha256 } from './config-patch.ts';
import { buildPlan, stageInputDigest, hashBuild, CONFIG_INPUTS, type BuildPlan, type ClothPlan, scratchConfigText, stageRequirements, CLOTH_WRITTEN_OUTSIDE_DRAFTED, clothAssemblyChanges, assertNamedFilesHeld, assembledView, assembledAfter, flagValue, clothTargets, hasAssemblyConfig, rebuildConfigIdentity, RECOMPOSITE_ERROR_MAP } from './rebuild-config.ts';
import { type ApplyJob, type PatchJob, type RebuildBuild, snapshot, type RebuildStatus, type RebuildJob, type DeltaJob, type AnimationJob, type RetargetJob } from './rebuild-jobs.ts';
import { createRebuildStatus } from './rebuild-status.ts';
import { createAppliedEvidence } from './rebuild-evidence.ts';
import { type DensityField, stripPatches, DensityStripError, stripShape, candidateRow, DENSITY_STRIP_SCHEMA, stripLabels } from './density-strip.ts';
import { createRebuildHistory, rebuildDir, rebuildRoot } from './rebuild-history.ts';
import { assertScratchPath, RebuildError, tool, REBUILD_SCHEMA, bad } from './rebuild-common.ts';
import { assertStateOutside as assertStateDirOutside } from './state-dir.ts';
import { producerHint } from './baseline-reach.ts';
import { producerDiff, assertWholeRigBaseline, BaselineError } from './baseline.ts';
import { exists } from './path-exists.ts';
import { type RemeshCounts, remeshCounts, modelMeshTriangles } from './mesh-entry.ts';
import { type StripInputCheck, stripId, stripRoot, boundedStripConcurrency, INPUT_CHECK_SINCE, type DensityStripView } from './rebuild-strip.ts';
import { buildReadout, buildLines, absolutizeBuildFiles, MAX_BUILD_READOUT, newBuildFile, needsBuild, buildNamedFiles } from './build-route.ts';
import { writtenDiff, clothLinks, clothPatchKind, CLOTH_PATCH_MIXED, CLOTH_KEYPOINTS_UNDECLARED, CLOTH_WRITE_SINCE, CLOTH_SOURCE_UNAVAILABLE, configClothTags, clothTargetsUnavailable, CLOTH_TARGETS_UNAVAILABLE } from './cloth-recipe.ts';
import { CHECK_ENVIRONMENT_SINCE } from './environment-schedule.ts';
import { patchRoute } from './retune-route.ts';
import { meshEditText } from './mesh-edit.ts';
import { MESH_DELTA_APPLIED_SOURCE } from '../web/rebuild-client.ts';
import { sha256, mapText, cleanArgs, retargetArgs, retargetLines, motionSummary, parseRetargetRequest, RetargetError, retargetRecord, retargetRecordText } from './retarget.ts';
import { samplesClock } from './frame-clock.ts';
import { AnimationOpBuilder, animationOpsText } from './animation-ops.ts';

const MAX_LINES = 4000;

type Resolved = Extract<ReturnType<typeof resolveProducer>, { ok: true }>;

type PageEdges = CompileRequest['pageEdges'];

type PackShape = CompileRequest['packShape'];

/** A runner's producer op (#121): the one step the two Apply paths do not share. */
interface ProducerOp {
  /** The producer command, for the unnamed-refusal line. */
  cmd: string;
  /** The producer's binary name, for the unnamed-refusal line (`rig-parts` unless stated). */
  tool?: string;
  /** The rig spec directory the op writes under the scratch directory. */
  spec: string;
  /** Writes the op's inputs into the scratch directory, says what runs, runs it. */
  run: (push: (line: string) => void) => Promise<ProcessResult>;
  /** Where the job records the op's wall clock. */
  wallMs: (ms: number) => void;
  /** After a clean op: the pack flags the build compiles with, and what the compile line adds about them. */
  flags: (push: (line: string) => void) => Promise<{ pageEdges: PageEdges; packShape: PackShape; note: string }>;
}

/** The tail's optional steps; each receives what it measured for the job to record. */
interface ApplySteps {
  /** #125: diff every producer document against the inspected rig, before the compile. */
  diff?: (files: FilesDiff) => void;
  /** #102: check the scratch rig after the compile. */
  check?: (summary: CheckSummary, wallMs: number | null) => void;
  /**
   * #139 / #174: the check the producer op (retune, remesh) already ran on the spec it wrote, read instead of running check again: a summary
   * (recorded through `check`, no wall clock), a refusal line (nothing recorded, the build refused), or null — the op
   * carries none, so check runs as for any other Apply.
   */
  carried?: (push: (line: string) => void) => Promise<{ summary: CheckSummary } | { refused: string } | null>;
  /** After the build is hashed, before result.json is written. */
  hashed?: () => Promise<void>;
  /** #112: the schedule check reads (`--environment environment.json`, written into the scratch directory first). */
  world?: ApplyWorld | null;
  /**
   * #173: a density strip's candidate — built and hashed and its result.json written exactly as an Apply's, but it does
   * not land: no applied record, no stage, no scratch-root arrangement. Its build waits in the strip's own folder.
   */
  candidate?: boolean;
}

/**
 * #139 / #174: the check `rig-parts retune` (or `remesh`) ran on the revision it wrote into `spec`, as review's check
 * summary, bound to the revision's files by the provenance's hash rows (`RETUNE_CHECK_STALE` / `REMESH_CHECK_STALE`
 * refuses the Apply). Null — check runs as before — when the Apply checks under an exported world (the op's check read
 * the default one) or the provenance carries no `line` / `status` (a producer before `RETUNE_CHECK_SINCE` /
 * `REMESH_CHECK_SINCE`, both 1.49.0).
 */
async function opCarried(op: CarryingOp, spec: string, world: ApplyWorld | null, push: (line: string) => void): Promise<{ summary: CheckSummary } | { refused: string } | null> {
  const file = provenanceFile(op);
  if (world) { push(`review: ${op}'s own check read the default world and this Apply checks under the exported schedule, so check runs on the revision`); return null; }
  const provenance = JSON.parse(await readFile(join(spec, file), 'utf8')) as unknown;
  const carried = carriedCheck(provenance, op);
  if (!carried) { push(`review: ${file} carries no check line or block statuses (@rig-c/parts before ${op === 'retune' ? RETUNE_CHECK_SINCE : REMESH_CHECK_SINCE}), so check runs on the revision`); return null; }
  const stale = await revisionBinding(spec, provenance, op);
  if (stale) return { refused: stale };
  const rows = (provenance as { revision: unknown[] }).revision.length;
  push(`review: check not run again — ${file} carries ${op}'s check of this revision, bound to it by ${rows} revision hash row(s): ${carried.line}`);
  return { summary: carriedCheckSummary(carried, op) };
}

/** One rebuild at a time per review instance; finished jobs stay readable by id. */
export function createRebuilds(p: ReviewPackage, options: RebuildOptions) {
  const originalConfigStarts = p.handoff?.originalConfigStarts;
  const handoffBuildPlan = (config: JsonValue) => buildPlan(p.handoff!, config, abs => relative(p.root, abs).split(sep).join('/'));
  const assetPrefix = options.assetPrefix ?? '/rebuild', stripPrefix = options.stripPrefix ?? '/density-strip';
  const jobs = new Map<string, ApplyJob>();
  let running: string | null = null;
  const { describe, settledBaseline, settledInspectedCheck } = createRebuildStatus(p, options, assertStateOutside, activeProducerInputs, () => running);
  const { sealApplied, validateApplied, correctionEvidence } = createAppliedEvidence(p, options, assetPrefix);
  /** #173: the density strip on screen (at most one per review): its candidates run beside each other, none of them applied. */
  interface StripCandidate { value: number; id: string; entry: JsonValue; dir: string; job: PatchJob; applied: boolean }
  let strip: { id: string; status: 'running' | 'done'; part: string; field: DensityField; concurrency: number; configHash: string; producer: { package: string; version: string }; compiler: { package: string; version: string }; started: number; wallMs: number | null; candidates: StripCandidate[] } | null = null;
  /** One producer workload at a time per review: an Apply (or undo's re-run) or a strip; the line refusing the other. */
  /**
   * #183: a workload that passed `busy()` and has not yet set `running` or `strip` (its awaits — adopt, unkeep, reuse, the
   * strip's scratch removal — come between). Taken synchronously right after `busy()`, so no second workload passes in that
   * window; released when the workload is set or refused. Holds the line `busy()` refuses others with.
   */
  let reserved: string | null = null;
  const busy = (): string | null => (running ? `REBUILD_BUSY: rebuild ${running} is still running` : reserved ?? (strip?.status === 'running' ? `REBUILD_BUSY: density strip ${strip.id} is still running` : null));
  /** #183: run `body` holding the reservation; `body` sets `running` / `strip` synchronously before it returns. */
  async function reserve<T>(line: string, body: () => Promise<T>): Promise<T> {
    reserved = line;
    try { return await body(); } finally { if (reserved === line) reserved = null; }
  }

  const { bodies, latest, restoredDifference, guardRestore, cancelRestore, unkeep, landed, history, undo, reuse, deltaOnAppliedDraft } =
    createRebuildHistory(p, options, assetPrefix, jobs, busy, assertStateOutside, sealApplied, start);

  /** The state directory may not sit inside the package, the handoff's root, or a designated Create project root. */
  function assertStateOutside(): void {
    const make = (message: string, code?: 'STATE_DIRECTORY_INVALID') => new RebuildError(code ?? 'REBUILD_STATE_INSIDE_PACKAGE', message);
    assertStateDirOutside(options.stateDir, p, make);
    for (const folder of ['rebuild', 'rebuild-kept', 'density-strip', 'applied-evidence']) {
      assertScratchPath(options.stateDir, folder, p.sourceHash);
    }
    assertScratchPath(options.stateDir, 'baseline');
    if (options.draft) {
      assertStateDirOutside(options.stateDir, { root: options.draft.root }, make);
    }
  }
  async function activeProducerInputs(requireEditable = true): Promise<ProducerInputs> {
    if (options.draft) {
      if (requireEditable && (options.viewOnly ?? p.viewOnly)) {
        throw new RebuildError('PARTS_VERDICT_READ_ONLY', 'Stage 1 draft is inspection-only');
      }
      const inputs = await draftProducerInputs(options.draft, requireEditable, options.starts);
      try {
        await options.unchanged();
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (msg.startsWith('INTERVIEW_OPTIONS_STALE:')) {
          throw new RebuildError('REBUILD_INPUTS_CHANGED', msg.slice('INTERVIEW_OPTIONS_STALE: '.length));
        }
        throw e;
      }
      return inputs;
    }
    await options.unchanged();
    return producerInputs(p.handoff, p.handoffReason, options.starts);
  }
  /** Stage 1 can read only the revision explicitly drawn by the page, never a pending candidate. */
  async function stageDraft(id: string) {
    const assertSource = async () => {
      await options.unchanged();
      if (options.draft) {
        if (options.viewOnly ?? p.viewOnly) throw new RebuildError('STAGE_DRAFT_UNAVAILABLE', 'Stage 1 draft is inspection-only');
        await draftProducerInputs(options.draft, true, options.starts);
      }
    };
    const assertCurrentSelection = () => {
      const active = latest();
      if (!active || active.id !== id || busy()) throw new RebuildError('STAGE_DRAFT_STALE', 'the requested scratch build is not the settled applied revision');
      return active;
    };
    await assertSource();
    const current = assertCurrentSelection();
    const job = jobs.get(id)!;
    let now: RebuildBuild;
    try {
      if (!job.stageInputHash || await stageInputDigest(rebuildDir(options.stateDir,p.sourceHash,id),current.spec) !== job.stageInputHash) throw new RebuildError('STAGE_DRAFT_CHANGED', 'scratch revision bytes differ from Apply');
      now = await hashBuild(current.build, id, assetPrefix);
      if (JSON.stringify(now.files) !== JSON.stringify(job.build!.files)) throw new RebuildError('STAGE_DRAFT_CHANGED', 'scratch build bytes differ from the applied record');
      if (!('check' in job) || !job.check || job.check.pass !== true || job.check.exitCode !== 0) throw new RebuildError('STAGE_DRAFT_UNCHECKED', 'this revision has no successful recorded producer check');
      if (!('kind' in job) || job.kind === 'delta' || (job.kind === 'patch' && job.op === 'remesh')) {
        const carried = await opCarried('remesh', current.spec, null, () => {});
        if (carried && 'refused' in carried) throw new RebuildError('STAGE_DRAFT_CHANGED', carried.refused);
      } else throw new RebuildError('STAGE_DRAFT_OPERATION', 'only applied mesh corrections belong to this inspection');
    } catch (error) {
      assertCurrentSelection();
      if (error instanceof RebuildError) throw error;
      throw new RebuildError('STAGE_DRAFT_CHANGED', 'scratch revision bytes differ from Apply');
    }
    await assertSource();
    const settled = assertCurrentSelection();
    const settledJob = jobs.get(id)!;
    if (settled.spec !== current.spec || settled.build !== current.build || settled.modelHash !== current.modelHash || settledJob !== job || JSON.stringify(now.files) !== JSON.stringify(settledJob.build?.files)) {
      throw new RebuildError('STAGE_DRAFT_STALE', 'the requested scratch build is not the settled applied revision');
    }
    return {id, spec: settled.spec, model: join(settled.build, 'skeleton.model.json'), evidence: snapshot(settledJob)};
  }

  /**
   * The tail every Apply shares (#121), once its producer op has written a rig spec into `<dir>/<op.spec>`: the per-file
   * diff when asked (#125), the compile with the revision's own pack flags, check when asked (#102), the build hashed,
   * result.json written, the package's other scratch builds replaced (#166: the applied records' earlier builds kept
   * beside the scratch root for undo); anything but a built job leaves nothing behind.
   * Each runner passes only its producer op and the optional steps it records.
   */
  async function apply(job: ApplyJob, dir: string, inputs: ProducerInputs, resolved: Resolved, op: ProducerOp, steps: ApplySteps = {}): Promise<void> {
    const push = (line: string) => { if (job.lines.length < MAX_LINES) job.lines.push(line); };
    const producer = resolved.producer;
    // #180: a refusal or failure is published only after its scratch is removed (as "built" is published last, #146),
    // so a reader that sees the outcome never finds a folder mid-removal.
    let outcome: RebuildStatus | null = null;
    try {
      await rm(dir, { recursive: true, force: true });
      await mkdir(dir, { recursive: true, mode: 0o700 });
      const run = await op.run(push);
      job.exitCode = run.exitCode; op.wallMs(run.wallMs);
      if (run.exitCode !== 0) {
        job.producerLine = firstRefusal(run.lines) ?? `${op.tool ?? 'rig-parts'} ${op.cmd} exited ${run.exitCode} without a named refusal`;
        // #148: the producer's line stays as printed; review adds what it means here, when it knows.
        const hint = producerHint(job.producerLine);
        if (hint && !('refusals' in job)) { (job as RebuildJob | PatchJob | DeltaJob | AnimationJob).hint = hint; push(`review: ${hint}`); }
        outcome = 'refused'; return;
      }
      job.producerLine = run.stdout.filter(l => l.trim()).at(-1)?.trim() ?? null;
      const { pageEdges, packShape, note } = await op.flags(push);
      if (steps.diff) {
        // #125: the structural diff of every document the producer writes against the inspected rig's, file by file.
        const files = await producerDiff(inputs.rig, join(dir, op.spec));
        steps.diff(files);
        push(`review: against the inspected rig — ${filesDiffText(files)}`);
        for (const d of files.documents) if (d.count) push(`review: ${d.file}: ${d.paths.slice(0, 8).join(', ')}${d.count > 8 ? ', …' : ''}`);
        if (files.images.changed) push(`review: images changed: ${files.images.names.slice(0, 8).join(', ')}${files.images.changed > 8 ? ', …' : ''}`);
      }
      push(`review: ${resolved.compiler.package} ${resolved.compiler.version} build --profile rig-play --pack --page-edges ${pageEdges} --pack-shape ${packShape}${note}`);
      const compile = await runTool(resolved.compiler.bin, compileArgs({ rig: `${op.spec}/rig.json`, motion: `${op.spec}/motion.json`, out: 'build', pageEdges, packShape }), { cwd: dir, onLine: push });
      job.wallMs.compile = compile.wallMs;
      if (compile.exitCode !== 0) { job.exitCode = compile.exitCode; job.producerLine = firstRefusal(compile.lines) ?? `rigc build exited ${compile.exitCode} without a named refusal`; outcome = 'refused'; return; }
      const carried = steps.check && steps.carried ? await steps.carried(push) : null;
      if (carried && 'refused' in carried) { job.producerLine = carried.refused; outcome = 'refused'; push(`review: ${carried.refused}`); return; }
      if (steps.check && carried) steps.check(carried.summary, null);
      else if (steps.check) {
        // check measures the scratch rig; a FAIL is its judgment, recorded beside the build, not a refusal of the build.
        if (steps.world) await writeFile(join(dir, 'environment.json'), steps.world.text, { mode: 0o600 });
        push(`review: ${producer.package} ${producer.version} check --rig ${op.spec} --out check --parts <handoff parts>${steps.world ? ` --environment environment.json (the exported schedule, ${steps.world.record.steps} step(s), sha256 ${steps.world.record.sha256.slice(0, 16)})` : ''}`);
        const check = await runTool(producer.bin, ['check', '--rig', op.spec, '--out', 'check', '--parts', inputs.parts, '--page-edges', pageEdges, '--pack-shape', packShape, ...(steps.world ? ['--environment', 'environment.json'] : [])], { cwd: dir, onLine: push });
        let checkJson: unknown = null;
        try { checkJson = JSON.parse(await readFile(join(dir, 'check', 'check.json'), 'utf8')); } catch { /* check refused before writing it; its line says why */ }
        steps.check({ ...checkSummary(checkJson, check.exitCode, check.lines, firstRefusal(check.lines)), source: 'check' }, check.wallMs);
      }
      // The package and its producer inputs must still be the bytes the request was made against.
      // The handoff files are in the reviewed identity, so this also catches a config, parts or rig change.
      try {
        await options.unchanged();
        if (options.draft) await draftProducerInputs(options.draft, true, options.starts);
      } catch {
        throw new RebuildError('REBUILD_INPUTS_CHANGED', 'the package or its producer handoff changed during the rebuild');
      }
      if(!('kind' in job)||job.kind==='delta'||(job.kind==='patch'&&job.op==='remesh')||await exists(join(dir,CONFIG_INPUTS))) {
        job.stageInputHash = await stageInputDigest(dir, join(dir, op.spec));
      }
      job.build = await hashBuild(join(dir, 'build'), job.id, assetPrefix);
      if (steps.hashed) await steps.hashed();
      // #166: an undo's re-run must reproduce the build its record names, file for file; otherwise it is refused, not guessed.
      const changed = steps.candidate ? null : restoredDifference(job.id, job.build.files);
      if (changed) { job.producerLine = changed; outcome = 'refused'; push(`review: ${changed}`); return; }
      await writeFile(join(dir, 'result.json'), JSON.stringify({ ...job, status: 'built', reused: false }, null, 1) + '\n', { mode: 0o600 });
      // Each Apply replaces the previous scratch build of this package in the scratch root; #166 keeps the applied records'
      // earlier builds beside it (keptRoot) for undo. #173: a strip candidate lands nowhere until its row is Applied.
      if (!steps.candidate) await landed({ ...job, status: 'built' });
      // "built" is published last: a reader that sees it finds the scratch root already settled (no sibling mid-removal).
      job.status = 'built';
    } catch (error) {
      outcome = 'failed'; job.producerLine = error instanceof Error ? error.message : String(error); push(`review: ${job.producerLine}`);
    } finally {
      const built = job.status === 'built';
      if (!built) cancelRestore(job.id);
      // Only a built Apply keeps its scratch directory; a refusal or failure leaves nothing behind — removed before it is published.
      if (!built) { await rm(dir, { recursive: true, force: true }).catch(() => {}); job.status = outcome ?? 'failed'; }
    }
  }

  /** #99: the designation's entry → `rig-parts remesh` → a scratch revision, compiled with the revision's own pack flags. */
  function execute(job: RebuildJob, dir: string, inputs: ProducerInputs, resolved: Resolved, entry: string): Promise<void> {
    let counts:RemeshCounts|null=null;
    return apply(job, dir, inputs, resolved, {
      cmd: 'remesh', spec: 'revision',
      async run(push) {
        await writeFile(join(dir, 'mesh.json'), entry, { mode: 0o600 });
        push(`review: ${resolved.producer.package} ${resolved.producer.version} remesh ${job.request.part} → scratch revision`);
        return runTool(resolved.producer.bin, remeshArgs({ rig: inputs.rig, config: inputs.config, parts: inputs.parts, part: job.request.part, mesh: 'mesh.json', out: 'revision' }), { cwd: dir, onLine: push });
      },
      wallMs: ms => { job.wallMs.remesh = ms; },
      async flags() {
        const provenance = object(JSON.parse(await readFile(join(dir, 'revision', 'remesh.json'), 'utf8')), 'remesh.json'), request = object(provenance.request, 'remesh.json request');
        counts = remeshCounts(provenance);
        return { pageEdges: request.page_edges === 'pot' ? 'pot' : 'free', packShape: request.pack_shape === 'rect' ? 'rect' : 'polygon', note: ' (the revision\'s own pack flags)' };
      },
    }, {
      check: summary => { job.check = summary; },
      carried: push => opCarried('remesh', join(dir, 'revision'), null, push),
      diff: files => {job.files=files;},
      hashed: async()=>{if(counts)job.remesh={...counts,modelTriangles:modelMeshTriangles(JSON.parse(await readFile(join(dir,'build/skeleton.model.json'),'utf8')),counts.part)};},
    });
  }

  /**
   * #102: the patched config → `rig-parts rig` (whole rig), `retune` (#136: the constraints and the idle spliced onto the
   * inspected rig) or `remesh` (one part's patched entry) → `<dir>/rig`; the tail adds the diff and check.
   */
  function executePatch(job: PatchJob, dir: string, inputs: ProducerInputs, resolved: Resolved, patched: JsonValue, part: string | null, plan: BuildPlan | null = null, world: ApplyWorld | null = null, cloth: ClothPlan | null = null, candidate = false, inputCheck?: StripInputCheck): Promise<void> {
    const args = job.request.patch.op.args, producer = resolved.producer;
    let counts: RemeshCounts | null = null;
    let built: ProcessResult | null = null;
    async function writePatchConfig(): Promise<void> {
      const doc = JSON.parse(scratchConfigText(inputs.config, patched, options.starts, originalConfigStarts)) as Record<string, unknown>;
      await stageRequirements(dir, inputs.requirements, doc);
      await writeFile(join(dir, 'config.json'), JSON.stringify(doc, null, 2) + '\n', { mode: 0o600 });
    }
    /** #111: a cloth job whose written config declares limbs is built as `build` does; otherwise as `rig --config`. */
    const building = () => job.op === 'build' || job.cloth?.route === 'build';
    /** #115 (and #111's build route): assemble → rig → check on `config.json`, already written into the scratch directory. */
    async function runBuild(push: (line: string) => void, what: string, { source, full, head }: BuildPlan): Promise<ProcessResult> {
      // #112: build forwards `--environment` to its check stage (rig-parts build --help, 1.48.0).
      if (world) await writeFile(join(dir, 'environment.json'), world.text, { mode: 0o600 });
      push(`review: ${producer.package} ${producer.version} build --config config.json (${what}) --source <handoff source> --full <handoff full>${head ? ' --head <handoff head>' : ''} --seam-pairs${world ? ` --environment environment.json (the exported schedule, ${world.record.steps} step(s), sha256 ${world.record.sha256.slice(0, 16)})` : ''} → scratch out (assemble → rig → check)`);
      // `--seam-pairs` (forwarded to check): the setup-pose seam split by pair on a pass too, so every Apply shows its `seam pair` lines.
      built = await runTool(producer.bin, ['build', '--config', 'config.json', '--source', source, '--full', full, ...(head ? ['--head', head] : []), '--out', 'out', '--seam-pairs', ...(world ? ['--environment', 'environment.json'] : []), ...args], { cwd: dir, onLine: push });
      const readout = buildReadout(built.lines);
      // A check that ran and found a bar not met is check's judgment, kept beside the build (as for a `rig` patch):
      // build prints "stopped at check; N bar(s) not met" (a check that refused its input says "no later stage ran").
      const stoppedAtCheck = built.exitCode !== 0 && built.lines.some(l => /^build: stopped at check; \d+ bar\(s\) not met/.test(l.trim())) && (await exists(join(dir, 'out', 'rig', 'rig.json')));
      job.assembled = { ...job.assembled!, refusals: stoppedAtCheck ? [] : readout.refusals, checkFails: stoppedAtCheck ? readout.refusals : [], lines: readout.assemble, seam: readout.seam, seamPairs: readout.seamPairs, recomposite: { ...job.assembled!.recomposite, line: readout.recomposite } };
      const lines = buildLines(built.lines);
      return { ...built, exitCode: stoppedAtCheck ? 0 : built.exitCode, lines, stdout: lines };
    }
    /** #111: propose writes the config, review checks the written diff, then the written config is built. */
    async function runCloth(push: (line: string) => void): Promise<ProcessResult> {
      const c = job.cloth!, plan2 = cloth!;
      // cloth.json: the patched handoff config with every path it names made absolute (the scratch copy reads the
      // handoff's files), so the config propose writes beside it builds from the same files.
      const input = JSON.parse(scratchConfigText(inputs.config, patched, options.starts, originalConfigStarts)) as Record<string, unknown>;
      absolutizeBuildFiles(input, value => (isAbsolute(value) ? value : resolve(dirname(inputs.config), value)));
      await stageRequirements(dir, inputs.requirements, input);
      await writeFile(join(dir, 'cloth.json'), JSON.stringify(input, null, 2) + '\n', { mode: 0o600 });
      push(`review: ${producer.package} ${producer.version} propose --parts <handoff parts> --source <handoff source> --keypoints <handoff keypoints> --out propose --cloth cloth.json (the handoff config with ${job.request.patch.ops.length} patch op(s)) --write-config config.json`);
      const proposed = await runTool(producer.bin, ['propose', '--parts', inputs.parts, '--source', plan2.source, '--keypoints', plan2.keypoints, '--out', 'propose', '--cloth', 'cloth.json', '--write-config', 'config.json'], { cwd: dir, onLine: push });
      c.wallMs.propose = proposed.wallMs;
      if (proposed.exitCode !== 0) { c.refusals = proposed.lines.filter(l => /^\s*FAIL\s/.test(l)).map(l => l.trim()).slice(0, MAX_BUILD_READOUT); return proposed; }
      c.line = proposed.stdout.map(l => l.trim()).find(l => l.startsWith('wrote config.json:')) ?? null;
      const written = JSON.parse(await readFile(join(dir, 'config.json'), 'utf8')) as unknown;
      c.written = writtenDiff(input, written);
      c.links = clothLinks(written, plan2.partsJson, plan2.targets);
      if (c.written.outside.length) {
        const line = `${CLOTH_WRITTEN_OUTSIDE_DRAFTED}: the config propose wrote differs from cloth.json outside the sections it splices, at ${c.written.outside.slice(0, 8).join(', ')}${c.written.outside.length > 8 ? ', …' : ''}; not built`;
        push(`review: ${line}`);
        return { exitCode: 1, lines: [line], stdout: [], wallMs: proposed.wallMs };
      }
      push(`review: the written config differs from cloth.json at ${c.written.count} path(s), every one under the sections propose splices${c.written.sections.length ? ` (${c.written.sections.join(', ')})` : ''}`);
      let op: ProcessResult;
      if (c.route === 'build') op = await runBuild(push, 'the config propose wrote', plan!);
      else {
        const changes = clothAssemblyChanges(producer, join(dir, 'config.json'), plan2.partsJson);
        if (changes.length) {
          let rebuild: BuildPlan;
          try {
            if (plan2.namedAssembly instanceof RebuildError) throw plan2.namedAssembly;
            rebuild = await handoffBuildPlan(patched);
            assertNamedFilesHeld(input, written, [dir, ...options.starts]);
            const held = newBuildFile(input as JsonValue, written as JsonValue);
            if (held) throw new RebuildError('EDIT_PATCH_PATH_HELD', `${held} names a file the handoff config does not; a patch may not name a new file (review sends no path)`);
            if (plan2.namedAssembly && rebuild.inputsHash !== plan2.namedAssembly.inputsHash) {
              throw new RebuildError('REBUILD_INPUTS_CHANGED', 'the package or its producer handoff changed during the rebuild');
            }
          } catch (error) {
            if (!(error instanceof RebuildError)) throw error;
            push(`review: ${error.message}`);
            return { exitCode: 1, lines: [error.message], stdout: [], wallMs: proposed.wallMs };
          }
          c.route = 'build';
          job.assembled = assembledView(rebuild);
          op = await runBuild(push, 'the config propose wrote', rebuild);
          if (op.exitCode === 0 && plan2.namedAssembly && (await handoffBuildPlan(patched)).inputsHash !== rebuild.inputsHash) {
            throw new RebuildError('REBUILD_INPUTS_CHANGED', 'the package or its producer handoff changed during the rebuild');
          }
        } else {
          push(`review: ${producer.package} ${producer.version} rig --config config.json (the config propose wrote) → scratch rig`);
          op = await runTool(producer.bin, ['rig', '--config', 'config.json', '--parts', inputs.parts, '--out', 'rig', ...args], { cwd: dir, onLine: push });
        }
      }
      c.wallMs.build = op.wallMs;
      return { ...op, wallMs: proposed.wallMs + op.wallMs };
    }
    return apply(job, dir, inputs, resolved, {
      cmd: job.op === 'cloth' ? 'propose' : job.op,
      get spec() { return building() ? 'out/rig' : 'rig'; },
      async run(push) {
        if (job.op === 'cloth' && cloth) return runCloth(push);
        if (job.op === 'build' && plan) {
          // #115: assemble → rig → check from the painting and the runs, the patched config's assemble-read files absolute.
          const doc = JSON.parse(scratchConfigText(inputs.config, patched, options.starts, originalConfigStarts)) as Record<string, unknown>;
          absolutizeBuildFiles(doc, value => (isAbsolute(value) ? value : resolve(dirname(inputs.config), value)));
          await stageRequirements(dir, inputs.requirements, doc);
          await writeFile(join(dir, 'config.json'), JSON.stringify(doc, null, 2) + '\n', { mode: 0o600 });
          return runBuild(push, `the handoff config with ${job.request.patch.ops.length} patch op(s)`, plan);
        }
        if (job.op === 'retune') {
          // retune reads the inspected rig and writes only --out; what it holds it refuses by name (RETUNE_REQUEST_HELD).
          await writePatchConfig();
          push(`review: ${producer.package} ${producer.version} retune --rig <handoff rig> --config config.json (the handoff config with ${job.request.patch.ops.length} patch op(s)) → scratch rig`);
          return runTool(producer.bin, ['retune', '--rig', inputs.rig, '--config', 'config.json', '--parts', inputs.parts, '--out', 'rig', ...args], { cwd: dir, onLine: push });
        }
        if (part === null) {
          await writePatchConfig();
          push(`review: ${producer.package} ${producer.version} rig --config config.json (the handoff config with ${job.request.patch.ops.length} patch op(s)) → scratch rig`);
          return runTool(producer.bin, ['rig', '--config', 'config.json', '--parts', inputs.parts, '--out', 'rig', ...args], { cwd: dir, onLine: push });
        }
        // remesh takes the one entry and reads the handoff config as written (REMESH_BASELINE_MISMATCH otherwise).
        const entry = (patched as Record<string, Record<string, JsonValue>>).meshes?.[part];
        if (entry === undefined) throw new RebuildError('EDIT_PATCH_PATH_MISSING', `the patched config has no meshes.${part}`);
        await writeFile(join(dir, 'mesh.json'), JSON.stringify(entry, null, 1) + '\n', { mode: 0o600 });
        const rest = args.filter((_, i) => args[i] !== '--part' && args[i - 1] !== '--part');
        push(`review: ${producer.package} ${producer.version} remesh ${part} (its patched meshes entry) → scratch rig`);
        const checkArgs = inputCheck ? inputCheck.record ? ['--record-input-check'] : ['--input-check', inputCheck.path] : [];
        const run = await runTool(producer.bin, [...remeshArgs({ rig: inputs.rig, config: inputs.config, parts: inputs.parts, part, mesh: 'mesh.json', out: 'rig' }), ...rest, ...checkArgs], { cwd: dir, onLine: push });
        if (run.exitCode === 0 && inputCheck?.record) {
          // The record is beside remesh.json but is not in its revision hash rows. Move only this auxiliary file;
          // revisionBinding must still reject every extra or changed revision file. Keep it outside any candidate,
          // so a failed compile's cleanup or a later Apply's adoption cannot remove the shared input check.
          try {
            const record = join(dir, 'rig', 'input-check.json');
            if (!(await lstat(record)).isFile()) throw new Error('not a regular file');
            await rename(record, inputCheck.path);
          } catch {
            const line = 'DENSITY_STRIP_INPUT_CHECK_MISSING: the producer succeeded without an available regular input-check.json; no unrecorded retry was run';
            inputCheck.problem = line; push(line);
            return { ...run, exitCode: 1, lines: [...run.lines, line] };
          }
          inputCheck.recorded?.();
        }
        return run;
      },
      wallMs: ms => { job.wallMs.op = ms; },
      async flags(push) {
        if (building() && built) {
          job.exitCode = built.exitCode;
          const lines = buildLines(built.lines);
          job.producerLine = lines.filter(l => /^build:\s/.test(l)).at(-1) ?? job.producerLine;
          let checkJson: unknown = null;
          try { checkJson = JSON.parse(await readFile(join(dir, 'out', 'check', 'check.json'), 'utf8')); } catch { /* check wrote none; its line says why */ }
          job.check = checkSummary(checkJson, built.exitCode, lines, firstRefusal(lines));
          await assembledAfter(job, dir, inputs);
          for (const l of job.assembled!.seamPairs.slice(0, 8)) push(`review: ${l}`);
          return { pageEdges: flagValue(args, '--page-edges', 'free') as PageEdges, packShape: flagValue(args, '--pack-shape', 'polygon') as PackShape, note: ' (the build\'s pack flags)' };
        }
        if (job.op === 'retune') {
          const request = object(object(JSON.parse(await readFile(join(dir, 'rig', 'retune.json'), 'utf8')) as unknown, 'retune.json').request, 'retune.json request');
          return { pageEdges: request.page_edges === 'pot' ? 'pot' : 'free', packShape: request.pack_shape === 'rect' ? 'rect' : 'polygon', note: ' (retune.json\'s pack flags)' };
        }
        if (part === null) return { pageEdges: flagValue(args, '--page-edges', 'free') as PageEdges, packShape: flagValue(args, '--pack-shape', 'polygon') as PackShape, note: '' };
        const provenance = JSON.parse(await readFile(join(dir, 'rig', 'remesh.json'), 'utf8')) as unknown;
        const request = object(object(provenance, 'remesh.json').request, 'remesh.json request');
        counts = remeshCounts(provenance);
        if (counts) push(`review: remesh.json ${counts.part}: v ${counts.before.vertices} t ${counts.before.triangles} → v ${counts.after.vertices} t ${counts.after.triangles}`);
        return { pageEdges: request.page_edges === 'pot' ? 'pot' : 'free', packShape: request.pack_shape === 'rect' ? 'rect' : 'polygon', note: '' };
      },
    }, {
      diff: files => { const rigJson = files.documents.find(d => d.file === 'rig.json'); job.files = files; job.diff = rigJson ? { count: rigJson.count, paths: rigJson.paths } : null; },
      // #115: build runs check itself, on the parts it assembled; its check.json is read after the op (flags).
      get check() {
        return building() ? undefined : (summary: CheckSummary, wallMs: number | null) => { job.wallMs.check = wallMs; job.check = summary; };
      },
      // #139: a retune Apply reads the check retune ran on its revision (retune.json, bound by its hash rows) unless the
      // Apply checks under an exported world (retune's check reads the default one) or the producer carries no line.
      // #174: a remesh patch the same, from remesh.json — remesh checked the revision with the request's pack flags,
      // the ones `flags` reads for review's own check, and the same `--parts`; a patch passes no `--requirements`.
      ...(job.op === 'retune' || job.op === 'remesh' ? { carried: (push: (line: string) => void) => opCarried(job.op as CarryingOp, join(dir, 'rig'), world, push) } : {}),
      hashed: async () => { if (counts) job.remesh = { ...counts, modelTriangles: modelMeshTriangles(JSON.parse(await readFile(join(dir, 'build', 'skeleton.model.json'), 'utf8')), counts.part) }; },
      world,
      ...(candidate ? { candidate: true } : {}),
    });
  }

  /**
   * `POST /api/rebuild` with `{patch}`: the patch is checked against the handoff config's bytes (`EDIT_PATCH_STALE`),
   * applied to a scratch copy, and the op it names runs on that copy. A `rig` patch inside retune's scope runs `retune`
   * on a producer that has it (#136, `src/retune-route.ts`); any other `rig` patch rebuilds the whole rig and first needs
   * the baseline to have reproduced the inspected rig (`EDIT_BASELINE_MISMATCH` naming the path). Refusals come before anything is run.
   */
  async function startPatch(input: unknown, world: ApplyWorld | null = null, body: unknown = { patch: input }): Promise<{ status: number; body: unknown }> {
    let patch: ConfigPatch;
    try { patch = parseConfigPatch(input); } catch (e) { if (e instanceof ConfigPatchError) throw new RebuildError(e.code, e.message.slice(e.code.length + 2)); throw e; }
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
    const current = jobs.get(id);
    if (current?.status === 'running') return { status: 202, body: snapshot(current) };
    if (busy()) return { status: 200, body: { status: 'refused', error: busy(), producerLine: null } };
    return reserve(`REBUILD_BUSY: rebuild ${id} is still running`, async () => {
      guardRestore(id);
      const dir = rebuildDir(options.stateDir, p.sourceHash, id);
      await adopt(id);
      await unkeep(id);
      const reused = await reuse<PatchJob>(dir, id, resolved);
      if (reused) { jobs.set(id, reused); bodies.set(id, body); await landed(reused); return { status: 200, body: snapshot(reused) }; }
      const job: PatchJob = { schema: REBUILD_SCHEMA, kind: 'patch', id, status: 'running', reused: false, op, request: { patch, patchSha256: patchSha256(patch), configHash: inputs.configHash }, producer: tool(resolved.producer), compiler: tool(resolved.compiler), lines: [], producerLine: null, exitCode: null, wallMs: { op: null, compile: null, check: null }, check: null, diff: null, files: null, remesh: null, build: null,
        ...(plan ? { assembled: assembledView(plan) } : {}),
        ...(world ? { environment: world.record } : {}),
        ...(clothPlan ? { cloth: { route: building ? 'build' as const : 'rig' as const, inputs: { source: p.handoff!.record.source?.path ?? '', keypoints: { ...p.handoff!.record.keypoints! } }, refusals: [], line: null, written: null, links: [], wallMs: { propose: null, build: null } } } : {}) };
      jobs.set(id, job); running = id; bodies.set(id, body);
      void executePatch(job, dir, inputs, resolved, patched, part, plan, world, clothPlan).finally(() => { if (running === id) running = null; });
      return { status: 202, body: snapshot(job) };
    });
  }

  /**
   * #173 · `POST /api/density-strip` with `{patches}`: 2–5 Mesh-panel patches for one part that differ only at its density
   * field (`src/density-strip.ts`). Each is checked as an Apply checks it (fresh config bytes, names, held files, the
   * installed producer) and runs through the same patch runner — remesh, the compile, #174's carried check — into its own
   * folder under `stripRoot`, at most `concurrency` at once. Nothing lands: no applied record, no stage, no undo entry.
   * A new strip replaces the folder of the one before it; refused while an Apply runs (and an Apply is refused while a
   * strip runs: `REBUILD_BUSY`).
   */
  async function startStrip(input: unknown): Promise<{ status: number; body: unknown }> {
    let patches: ConfigPatch[];
    try { patches = stripPatches(input).map(parseConfigPatch); }
    catch (e) { if (e instanceof ConfigPatchError || e instanceof DensityStripError) throw new RebuildError(e.code, e.message.slice(e.code.length + 2)); throw e; }
    let shape: ReturnType<typeof stripShape>;
    try { shape = stripShape(patches); } catch (e) { if (e instanceof DensityStripError) throw new RebuildError(e.code, e.message.slice(e.code.length + 2)); throw e; }
    assertStateOutside();
    const inputs = await activeProducerInputs();
    const original = JSON.parse(inputs.configText) as JsonValue;
    const planned: { patch: ConfigPatch; patched: JsonValue }[] = [];
    for (const patch of patches) {
      let patched: JsonValue;
      try { assertPatchFresh(patch, inputs.configHash); assertOpNames(original, patch.ops); patched = applyConfigPatch(original, patch.ops); remeshPart(patch); }
      catch (e) { if (e instanceof ConfigPatchError) throw new RebuildError(e.code, e.message.slice(e.code.length + 2)); throw e; }
      assertNamedFilesHeld(original, patched, originalConfigStarts ?? [dirname(inputs.config), ...options.starts]);
      planned.push({ patch, patched });
    }
    const resolved = resolveProducer(options.starts);
    if (!resolved.ok) return { status: 200, body: { status: 'refused', error: resolved.error, producerLine: resolved.error } };
    const first = patches[0]!;
    if (first.producer.name !== resolved.producer.package || first.producer.version !== resolved.producer.version) throw new RebuildError('EDIT_PRODUCER_MISMATCH', `the patch was made for ${first.producer.name} ${first.producer.version}; the installed producer is ${resolved.producer.package} ${resolved.producer.version}`);
    const producer = `${resolved.producer.package}@${resolved.producer.version}`, compiler = `${resolved.compiler.package}@${resolved.compiler.version}`;
    const id = stripId({ sourceHash: p.sourceHash, configHash: rebuildConfigIdentity(inputs), patches, producer, compiler });
    if (strip?.id === id) return { status: strip.status === 'running' ? 202 : 200, body: stripView() };
    const refusal = busy();
    if (refusal) return { status: 200, body: { status: 'refused', error: refusal, producerLine: null } };
    // #183: own the workload before the first await below; `strip = current` takes over before the reservation ends.
    return reserve(`REBUILD_BUSY: density strip ${id} is still running`, async () => {
      // Bounded disk: the strip on screen is the only one this package keeps; its predecessor's folder goes first.
      const root = stripRoot(options.stateDir, p.sourceHash);
      await rm(root, { recursive: true, force: true });
      const concurrency = boundedStripConcurrency(options.stripConcurrency);
      const candidates: StripCandidate[] = planned.map(({ patch }, i) => {
        const cid = patchId({ sourceHash: p.sourceHash, configHash: rebuildConfigIdentity(inputs), patch, producer, compiler, op: 'remesh' });
        const job: PatchJob = { schema: REBUILD_SCHEMA, kind: 'patch', id: cid, status: 'running', reused: false, op: 'remesh', request: { patch, patchSha256: patchSha256(patch), configHash: inputs.configHash }, producer: tool(resolved.producer), compiler: tool(resolved.compiler), lines: [], producerLine: null, exitCode: null, wallMs: { op: null, compile: null, check: null }, check: null, diff: null, files: null, remesh: null, build: null };
        return { value: shape.values[i]!, id: cid, entry: shape.entries[i]!, dir: join(root, id, cid), job, applied: false };
      });
      const current = { id, status: 'running' as const, part: shape.part, field: shape.field, concurrency, configHash: inputs.configHash, producer: tool(resolved.producer), compiler: tool(resolved.compiler), started: performance.now(), wallMs: null, candidates };
      strip = current;
      // A bounded pool: each worker takes the next candidate in order; the strip is done when every candidate settled.
      let next = 0;
      const shared = versionAtLeast(resolved.producer.version, INPUT_CHECK_SINCE) ? join(root, id, 'input-check.json') : null;
      const runCandidate = (i: number, check?: StripInputCheck) => {
        const c = candidates[i]!;
        return executePatch(c.job, c.dir, inputs, resolved, planned[i]!.patched, shape.part, null, null, null, true, check);
      };
      const worker = async () => {
        for (let i = next++; i < candidates.length; i = next++) {
          await runCandidate(i, shared ? { path: shared, record: false } : undefined);
        }
      };
      const runStrip = async () => {
        if (!shared) { await Promise.all(Array.from({ length: Math.min(concurrency, candidates.length) }, worker)); return; }
        let ready!: (recorded: boolean) => void;
        const recorded = new Promise<boolean>(resolve => { ready = resolve; });
        // A refused revision writes no record. Preserve its refusal and let the next candidate try to record.
        // Once a producer succeeds, release the other slots before its Review compile finishes (still at most four).
        const seed = (async () => {
          for (let i = next++; i < candidates.length; i = next++) {
            let hasRecord = false;
            const check: StripInputCheck = { path: shared, record: true, recorded: () => { hasRecord = true; ready(true); } };
            await runCandidate(i, check);
            if (hasRecord) return;
            if (check.problem) {
              for (; next < candidates.length; next++) {
                const job = candidates[next]!.job;
                job.status = 'refused'; job.producerLine = check.problem; job.lines.push(check.problem);
              }
              return;
            }
          }
        })().finally(() => ready(false));
        if (await recorded) {
          const others = Array.from({ length: Math.min(concurrency - 1, candidates.length - next) }, worker);
          await seed;
          await Promise.all([...others, worker()]);
        } else await seed;
      };
      void runStrip().finally(() => {
        if (strip === current) { (current as { status: 'running' | 'done' }).status = 'done'; (current as { wallMs: number | null }).wallMs = Math.round(performance.now() - current.started); }
      });
      return { status: 202, body: stripView() };
    });
  }
  function stripView(): DensityStripView | null {
    if (!strip) return null;
    const s = strip;
    const rows = s.candidates.map(c => candidateRow({ value: c.value, id: c.id, entry: c.entry, job: c.job, part: s.part, modelUrl: c.job.build ? `${stripPrefix}/${s.id}/${c.id}/${c.job.build.model}` : null, applied: c.applied }));
    return { schema: DENSITY_STRIP_SCHEMA, id: s.id, status: s.status, part: s.part, field: s.field, concurrency: s.concurrency, configHash: s.configHash, producer: s.producer, compiler: s.compiler, wallMs: s.wallMs, rows, labels: s.status === 'done' ? stripLabels(rows) : { fewest: null, widest: null } };
  }
  /** `GET /api/density-strip/<id>` (and `GET /api/density-strip`: the strip on screen, or null). */
  function readStrip(id?: string): DensityStripView | null {
    if (id !== undefined && strip?.id !== id) throw new RebuildError('DENSITY_STRIP_NOT_FOUND', id);
    return stripView();
  }
  /** A candidate's job as it settled (its lines in full), for the row's log. */
  function stripJob(id: string, cid: string): PatchJob {
    const c = strip?.id === id ? strip.candidates.find(x => x.id === cid) : undefined;
    if (!c) throw new RebuildError('DENSITY_STRIP_NOT_FOUND', `${id}/${cid}`);
    return snapshot(c.job);
  }
  /** `POST /api/density-strip/close` with `{id}`: the strip's folder is removed; refused while its candidates run. */
  async function closeStrip(input: unknown): Promise<{ status: number; body: unknown }> {
    const v = object(input, 'density strip close');
    if (Object.keys(v).join(',') !== 'id' || typeof v.id !== 'string' || !/^[a-f0-9]{64}$/.test(v.id)) throw new RebuildError('REBUILD_REQUEST_INVALID', 'expected exactly {id: <the strip id>}');
    if (strip?.id !== v.id) throw new RebuildError('DENSITY_STRIP_NOT_FOUND', `${v.id.slice(0, 12)}… is not the strip on screen`);
    if (strip.status === 'running') return { status: 200, body: { status: 'refused', error: `DENSITY_STRIP_BUSY: strip ${strip.id} is still running; close it when its candidates settle`, producerLine: null } };
    const applied = strip.candidates.filter(c => c.applied).length;
    strip = null;
    assertScratchPath(options.stateDir, 'density-strip', p.sourceHash);
    await rm(stripRoot(options.stateDir, p.sourceHash), { recursive: true, force: true });
    return { status: 200, body: { status: 'closed', id: v.id, applied } };
  }
  /** A served candidate file: only a built, not-applied candidate's hashed model and pages, read-only. */
  async function stripFile(id: string, cid: string, name: string): Promise<string> {
    const c = strip?.id === id ? strip.candidates.find(x => x.id === cid) : undefined;
    if (!c || c.applied || c.job.status !== 'built' || !c.job.build || !Object.hasOwn(c.job.build.files, name)) throw new RebuildError('DENSITY_STRIP_NOT_FOUND', `${id}/${cid}/${name}`);
    assertScratchPath(options.stateDir, 'density-strip', p.sourceHash, id, cid, 'build');
    return safeFile(await realpath(join(c.dir, 'build')), packagePath(name));
  }
  /**
   * #173: an Apply whose build id is a settled strip candidate's takes that candidate's build: the folder moves into the
   * scratch root, where the ordinary reuse reads and re-hashes it and lands it as any Apply lands. The row then reads
   * "applied" and is no longer served from the strip.
   */
  async function adopt(id: string): Promise<void> {
    const c = strip && strip.status === 'done' ? strip.candidates.find(x => x.id === id && !x.applied && x.job.status === 'built') : undefined;
    if (!c || !strip) return;
    assertScratchPath(options.stateDir, 'density-strip', p.sourceHash, strip.id, id, 'build');
    const to = rebuildDir(options.stateDir, p.sourceHash, id);
    if (await exists(to)) return;
    await mkdir(rebuildRoot(options.stateDir, p.sourceHash), { recursive: true, mode: 0o700 });
    await rename(c.dir, to);
    c.applied = true;
  }

  /** #135: the delta → `rig-parts remesh --delta mesh-edit.json --part <part>` → `<dir>/rig`; the tail adds the per-file diff. */
  function executeDelta(job: DeltaJob, dir: string, inputs: ProducerInputs, resolved: Resolved, text: string): Promise<void> {
    const producer = resolved.producer, part = job.request.part;
    let counts: RemeshCounts | null = null;
    return apply(job, dir, inputs, resolved, {
      cmd: 'remesh', spec: 'rig',
      async run(push) {
        await writeFile(join(dir, 'mesh-edit.json'), text, { mode: 0o600 });
        const ops = Array.isArray(job.request.delta.ops) ? job.request.delta.ops.length : '?';
        push(`review: ${producer.package} ${producer.version} remesh --delta mesh-edit.json --part ${part} (Edit Mesh's delta, ${ops} op(s), sha256 ${job.request.deltaSha256.slice(0, 12)}…) → scratch rig`);
        return runTool(producer.bin, remeshDeltaArgs({ rig: inputs.rig, config: inputs.config, parts: inputs.parts, part, delta: 'mesh-edit.json', out: 'rig' }), { cwd: dir, onLine: push });
      },
      wallMs: ms => { job.wallMs.op = ms; },
      async flags(push) {
        const provenance = JSON.parse(await readFile(join(dir, 'rig', 'remesh.json'), 'utf8')) as unknown;
        const request = object(object(provenance, 'remesh.json').request, 'remesh.json request');
        counts = remeshCounts(provenance);
        if (counts) push(`review: remesh.json ${counts.part}: v ${counts.before.vertices} t ${counts.before.triangles} → v ${counts.after.vertices} t ${counts.after.triangles}`);
        return { pageEdges: request.page_edges === 'pot' ? 'pot' : 'free', packShape: request.pack_shape === 'rect' ? 'rect' : 'polygon', note: ' (remesh.json\'s pack flags)' };
      },
    }, {
      check: summary => { job.check = summary; },
      carried: push => opCarried('remesh', join(dir, 'rig'), null, push),
      diff: files => { job.files = files; },
      hashed: async () => { if (counts) job.remesh = { ...counts, modelTriangles: modelMeshTriangles(JSON.parse(await readFile(join(dir, 'build', 'skeleton.model.json'), 'utf8')), counts.part) }; },
    });
  }

  /**
   * `POST /api/rebuild` with `{part, delta, configHash}` (#135): the config hash the editor read must still be the
   * handoff's (`REBUILD_CONFIG_STALE`), and the installed producer must read `--delta` (`MODELING_PRODUCER_TOO_OLD`,
   * the version from its own manifest). Everything about the delta itself is the producer's judgment, verbatim.
   */
  async function startDelta(input: unknown): Promise<{ status: number; body: unknown }> {
    const request = parseDeltaRequest(input);
    assertStateOutside();
    const inputs = await activeProducerInputs();
    if (inputs.configHash !== request.configHash) throw new RebuildError('REBUILD_CONFIG_STALE', 'the producer config changed since the editor read it; reload');
    const resolved = resolveProducer(options.starts);
    if (!resolved.ok) return { status: 200, body: { status: 'refused', error: resolved.error, producerLine: resolved.error } };
    if (!versionAtLeast(resolved.producer.version, REMESH_DELTA_SINCE)) {
      const error = modelingProducerTooOld(resolved.producer.version || 'unknown', REMESH_DELTA_SINCE, 'rig-parts remesh --delta');
      return { status: 200, body: { status: 'refused', error, producerLine: error } };
    }
    const text = meshEditText(request.delta);
    const id = deltaId({ sourceHash: p.sourceHash, configHash: rebuildConfigIdentity(inputs), part: request.part, deltaText: text, producer: `${resolved.producer.package}@${resolved.producer.version}`, compiler: `${resolved.compiler.package}@${resolved.compiler.version}` });
    const current = jobs.get(id);
    if (current?.status === 'running') return { status: 202, body: snapshot(current) };
    if (busy()) return { status: 200, body: { status: 'refused', error: busy(), producerLine: null } };
    return reserve(`REBUILD_BUSY: rebuild ${id} is still running`, async () => {
      if (await deltaOnAppliedDraft(request)) {
        return { status: 200, body: { status: 'refused', error: MESH_DELTA_APPLIED_SOURCE, producerLine: null } };
      }
      guardRestore(id);
      const dir = rebuildDir(options.stateDir, p.sourceHash, id);
      await adopt(id);
      await unkeep(id);
      const reused = await reuse<DeltaJob>(dir, id, resolved);
      if (reused) { jobs.set(id, reused); bodies.set(id, input); await landed(reused); return { status: 200, body: snapshot(reused) }; }
      const job: DeltaJob = { schema: REBUILD_SCHEMA, kind: 'delta', id, status: 'running', reused: false, op: 'remesh', request: { part: request.part, delta: request.delta, deltaSha256: sha256(text), configHash: inputs.configHash }, producer: tool(resolved.producer), compiler: tool(resolved.compiler), lines: [], producerLine: null, exitCode: null, wallMs: { op: null, compile: null }, files: null, remesh: null, build: null };
      if (!('kind' in job) || job.kind === 'delta') job.check = null;
      jobs.set(id, job); running = id; bodies.set(id, input);
      void executeDelta(job, dir, inputs, resolved, text).finally(() => { if (running === id) running = null; });
      return { status: 202, body: snapshot(job) };
    });
  }

  /**
   * #114: clean (unless skipped) → retarget onto the handoff rig → `<dir>/motion.json`; the handoff rig's files are
   * copied beside it into `<dir>/rig/` so the shared tail diffs and compiles a whole rig spec. Nothing is read from or
   * written to the package but the declared sequence, read once into scratch.
   */
  function executeRetarget(job: RetargetJob, dir: string, inputs: ProducerInputs, resolved: Resolved, sequence: Uint8Array): Promise<void> {
    const pose = resolved.producer, record = job.request.record;
    let retargetRun: ProcessResult | null = null;
    const op: ProducerOp = {
      cmd: 'retarget', tool: 'rig-pose', spec: 'rig',
      async run(push) {
        await writeFile(join(dir, 'pose.json'), sequence, { mode: 0o600 });
        await writeFile(join(dir, 'map.json'), mapText(record.map), { mode: 0o600 });
        let input = 'pose.json';
        if (record.op.clean) {
          const args = cleanArgs({ pose: 'pose.json', out: 'pose.clean.json', argv: record.op.clean });
          push(`review: ${pose.package} ${pose.version} ${args.join(' ')}`);
          const clean = await runTool(pose.bin, args, { cwd: dir, onLine: push });
          job.wallMs.clean = clean.wallMs;
          if (clean.exitCode !== 0) { op.cmd = 'clean'; job.refusals = clean.lines.filter(l => /^\s*FAIL\s/.test(l)).map(l => l.trim()); return clean; }
          input = 'pose.clean.json';
        } else push(`review: clean skipped — the sequence goes to retarget as the package holds it`);
        const args = retargetArgs({ rig: inputs.rig, map: 'map.json', sequence: input, out: 'motion.json', argv: record.op.args });
        push(`review: ${pose.package} ${pose.version} retarget --rig <handoff rig> ${args.slice(3).join(' ')}`);
        retargetRun = await runTool(pose.bin, args, { cwd: dir, onLine: push });
        if (retargetRun.exitCode !== 0) job.refusals = retargetRun.lines.filter(l => /^\s*FAIL\s/.test(l)).map(l => l.trim());
        return retargetRun;
      },
      wallMs: ms => { if (retargetRun) job.wallMs.retarget = ms; },
      async flags(push) {
        // The handoff rig as a rig spec beside the retarget's motion: every regular file but motion.json, and images/.
        const out = join(dir, 'rig');
        await mkdir(join(out, 'images'), { recursive: true, mode: 0o700 });
        for (const [from, to] of [[inputs.rig, out], [join(inputs.rig, 'images'), join(out, 'images')]] as const) {
          let entries: import('node:fs').Dirent[] = [];
          try { entries = await readdir(from, { withFileTypes: true }); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
          for (const e of entries) if (e.isFile() && !(from === inputs.rig && e.name === 'motion.json')) await copyFile(join(from, e.name), join(to, e.name));
        }
        const text = await readFile(join(dir, 'motion.json'), 'utf8');
        await writeFile(join(out, 'motion.json'), text, { mode: 0o600 });
        let frameTimes: number[] | null = null;
        try { const report = JSON.parse(await readFile(join(dir, 'motion.report.json'), 'utf8')) as { frameTimes?: unknown }; if (Array.isArray(report.frameTimes) && report.frameTimes.every(t => typeof t === 'number')) frameTimes = report.frameTimes as number[]; } catch { /* no report: the lines' own t= */ }
        const clock = samplesClock(frameTimes); job.frameTimes = clock?.kind === 'samples' ? clock.frameTimes : null;
        job.readings = retargetLines(retargetRun?.lines ?? [], frameTimes).slice(0, MAX_RETARGET_LINES);
        let inspected: unknown = null;
        try { inspected = JSON.parse(await readFile(join(inputs.rig, 'motion.json'), 'utf8')); } catch { /* a rig without motion.json: nothing to keep */ }
        job.motion = motionSummary(inspected, JSON.parse(text), text, record.flags.animation);
        push(`review: motion.json holds ${job.motion.animations.length} animation(s), "${record.flags.animation}" added${job.motion.kept ? '; the rig\'s own animations unchanged' : `; changed: ${job.motion.changed.join(', ')}`}`);
        return { pageEdges: 'free', packShape: 'polygon', note: ' (Apply\'s default pack flags)' };
      },
    };
    return apply(job, dir, inputs, resolved, op, { diff: files => { job.files = files; } });
  }

  /**
   * `POST /api/rebuild` with `{retarget: {sequence, map, flags, configHash}}` (#114): the config hash the editor read must
   * still be the handoff's, the sequence a declared `rig-pose-sequence/1` reference, and `@rig-c/pose` installed. The
   * map's resolution against the rig, the flags' combinations and the pose are the producer's to judge, verbatim.
   */
  async function startRetarget(input: unknown, body: unknown = { retarget: input }): Promise<{ status: number; body: unknown }> {
    assertStateOutside();
    if (options.draft) {
      await activeProducerInputs();
      throw new RebuildError('STAGE_DRAFT_OPERATION', 'only applied mesh corrections belong to this inspection');
    }
    let request: ReturnType<typeof parseRetargetRequest>;
    try { request = parseRetargetRequest(input); } catch (e) { if (e instanceof RetargetError) throw new RebuildError(e.code, e.message.slice(e.code.length + 2)); throw e; }
    await options.unchanged();
    const inputs = await producerInputs(p.handoff, p.handoffReason);
    if (inputs.configHash !== request.configHash) throw new RebuildError('REBUILD_CONFIG_STALE', 'the producer config changed since the editor read it; reload');
    const reference = p.manifest.references.find(r => r.id === request.sequence && r.type === 'pose');
    if (!reference) throw new RebuildError('RETARGET_SEQUENCE_UNKNOWN', `${request.sequence} is not a pose reference the package declares`);
    const sequence = await readFile(await safeFile(p.root, reference.path));
    let spec: unknown;
    try { spec = (JSON.parse(Buffer.from(sequence).toString('utf8')) as { spec?: unknown }).spec; } catch { spec = null; }
    if (spec !== 'rig-pose-sequence/1') throw new RebuildError('RETARGET_SEQUENCE_UNSUPPORTED', `${reference.id} is not a rig-pose-sequence/1 (a static pose cannot be retargeted)`);
    const resolved = resolvePose(options.starts);
    if (!resolved.ok) return { status: 200, body: { status: 'refused', error: resolved.error, producerLine: resolved.error } };
    const rigJson = await readFile(join(inputs.rig, 'rig.json'));
    const record = retargetRecord(request, { rig: { path: inputs.handoff?.rig ?? '', sha256: sha256(rigJson) }, sequence: { path: reference.path, sha256: sha256(sequence) }, producer: { name: resolved.producer.package, version: resolved.producer.version } });
    const id = retargetId({ sourceHash: p.sourceHash, configHash: rebuildConfigIdentity(inputs), record, producer: `${resolved.producer.package}@${resolved.producer.version}`, compiler: `${resolved.compiler.package}@${resolved.compiler.version}` });
    const current = jobs.get(id);
    if (current?.status === 'running') return { status: 202, body: snapshot(current) };
    if (busy()) return { status: 200, body: { status: 'refused', error: busy(), producerLine: null } };
    return reserve(`REBUILD_BUSY: rebuild ${id} is still running`, async () => {
      guardRestore(id);
      const dir = rebuildDir(options.stateDir, p.sourceHash, id);
      await adopt(id);
      await unkeep(id);
      const reused = await reuse<RetargetJob>(dir, id, resolved);
      if (reused) { jobs.set(id, reused); bodies.set(id, body); await landed(reused); return { status: 200, body: snapshot(reused) }; }
      const job: RetargetJob = { schema: REBUILD_SCHEMA, kind: 'retarget', id, status: 'running', reused: false, op: 'retarget', request: { record, recordSha256: sha256(retargetRecordText(record)), configHash: inputs.configHash }, producer: tool(resolved.producer), compiler: tool(resolved.compiler), lines: [], producerLine: null, refusals: [], exitCode: null, wallMs: { clean: null, retarget: null, compile: null }, files: null, motion: null, readings: [], frameTimes: null, build: null };
      jobs.set(id, job); running = id; bodies.set(id, body);
      void executeRetarget(job, dir, inputs, resolved, sequence).finally(() => { if (running === id) running = null; });
      return { status: 202, body: snapshot(job) };
    });
  }

  /** #235: spliced `animations_from` → `<dir>/animations.json`, `<dir>/config.json` pointing at it → `rig-parts rig` → compile → `rig-parts check`. */
  function executeAnimation(job: AnimationJob, dir: string, inputs: ProducerInputs, resolved: Resolved, scratchConfig: string, splicedAnimations: string, world: ApplyWorld | null = null): Promise<void> {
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
  async function startAnimation(input: unknown, world: ApplyWorld | null = null, rawEnvironment?: unknown): Promise<{ status: number; body: unknown }> {
    assertStateOutside();
    if (options.draft) {
      await activeProducerInputs();
      throw new RebuildError('STAGE_DRAFT_OPERATION', 'only applied mesh corrections belong to this inspection');
    }
    const request = parseAnimationRequest(input);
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
    const current = jobs.get(id);
    if (current?.status === 'running') return { status: 202, body: snapshot(current) };
    if (busy()) return { status: 200, body: { status: 'refused', error: busy(), producerLine: null } };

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

    return reserve(`REBUILD_BUSY: rebuild ${id} is still running`, async () => {
      guardRestore(id);
      const dir = rebuildDir(options.stateDir, p.sourceHash, id);
      await adopt(id);
      await unkeep(id);
      const reused = await reuse<AnimationJob>(dir, id, resolved);
      if (reused) { jobs.set(id, reused); bodies.set(id, recordedBody); await landed(reused); return { status: 200, body: snapshot(reused) }; }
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
      jobs.set(id, job); running = id; bodies.set(id, recordedBody);
      void executeAnimation(job, dir, inputs, resolved, scratchCfgText, splicedAnimText, world).finally(() => { if (running === id) running = null; });
      return { status: 202, body: snapshot(job) };
    });
  }

  /** `POST /api/rebuild`: refusals are returned before anything is written or run. */
  async function start(input: unknown): Promise<{ status: number; body: unknown }> {
    if (input && typeof input === 'object' && !Array.isArray(input) && Object.hasOwn(input, 'animation')) {
      const keys = Object.keys(input).sort().join(',');
      if (keys !== 'animation' && keys !== 'animation,environment') bad('expected exactly {animation} or {animation, environment}');
      const rawEnv = Object.hasOwn(input, 'environment') ? (input as { environment: unknown }).environment : undefined;
      const world = rawEnv !== undefined ? parseApplyWorld(rawEnv) : null;
      return startAnimation((input as { animation: unknown }).animation, world, rawEnv);
    }
    if (input && typeof input === 'object' && !Array.isArray(input) && Object.hasOwn(input, 'retarget')) {
      if (Object.keys(input).length !== 1) bad('expected exactly {retarget}');
      return startRetarget((input as { retarget: unknown }).retarget, input);
    }
    if (input && typeof input === 'object' && !Array.isArray(input) && Object.hasOwn(input, 'delta')) return startDelta(input);
    if (input && typeof input === 'object' && !Array.isArray(input) && Object.hasOwn(input, 'patch')) {
      // #112: `{patch, environment}` — the exported schedule Apply's check reads.
      const keys = Object.keys(input).sort().join(',');
      if (keys !== 'patch' && keys !== 'environment,patch') bad('expected exactly {patch}, {patch, environment} or {part, regions, configHash}');
      const world = Object.hasOwn(input, 'environment') ? parseApplyWorld((input as { environment: unknown }).environment) : null;
      return startPatch((input as { patch: unknown }).patch, world, input);
    }
    const request = parseRebuildRequest(input, options.bones);
    assertStateOutside();
    const inputs = await activeProducerInputs();
    if (inputs.configHash !== request.configHash) throw new RebuildError('REBUILD_CONFIG_STALE', 'the producer config changed since the editor read it; reload');
    const entry = request.bust ? bustEntryText(inputs.configText, request.part, request.bust) : meshEntryText(inputs.configText, request.part, request.regions);
    const resolved = resolveProducer(options.starts);
    if (!resolved.ok) return { status: 200, body: { status: 'refused', error: resolved.error, producerLine: resolved.error } };
    const id = designationId({ sourceHash: p.sourceHash, configHash: rebuildConfigIdentity(inputs), part: request.part, entry, producer: `${resolved.producer.package}@${resolved.producer.version}`, compiler: `${resolved.compiler.package}@${resolved.compiler.version}` });
    const current = jobs.get(id);
    if (current?.status === 'running') return { status: 202, body: snapshot(current) };
    if (busy()) return { status: 200, body: { status: 'refused', error: busy(), producerLine: null } };
    return reserve(`REBUILD_BUSY: rebuild ${id} is still running`, async () => {
      guardRestore(id);
      const dir = rebuildDir(options.stateDir, p.sourceHash, id);
      await adopt(id);
      await unkeep(id);
      const reused = await reuse(dir, id, resolved);
      if (reused) { jobs.set(id, reused); bodies.set(id, input); await landed(reused); return { status: 200, body: snapshot(reused) }; }
      const job: RebuildJob = { schema: REBUILD_SCHEMA, id, status: 'running', reused: false, request: { ...request, entrySha256: sha256(entry) }, producer: tool(resolved.producer), compiler: tool(resolved.compiler), lines: [], producerLine: null, exitCode: null, wallMs: { remesh: null, compile: null }, build: null };
      if (!('kind' in job) || job.kind === 'delta') job.check = null;
      jobs.set(id, job); running = id; bodies.set(id, input);
      void execute(job, dir, inputs, resolved, entry).finally(() => { if (running === id) running = null; });
      return { status: 202, body: snapshot(job) };
    });
  }

  function read(id: string): ApplyJob {
    const job = jobs.get(id);
    if (!job) throw new RebuildError('REBUILD_NOT_FOUND', id);
    return snapshot(job);
  }

  /** A served scratch file: only a built job's hashed model and pages, read-only. */
  async function file(id: string, name: string): Promise<string> {
    const job = jobs.get(id);
    if (job) assertScratchPath(options.stateDir, 'rebuild', p.sourceHash, job.id, name === RECOMPOSITE_ERROR_MAP ? 'out' : 'build');
    // #115: a built build job's scratch error map, read-only, by its one served name.
    if (name === RECOMPOSITE_ERROR_MAP && job && job.status === 'built' && 'kind' in job && job.kind === 'patch' && job.assembled?.recomposite.errorMap) return safeFile(await realpath(join(rebuildDir(options.stateDir, p.sourceHash, id), 'out')), 'recomposite_error_rig.png');
    if (!job || job.status !== 'built' || !job.build || !Object.hasOwn(job.build.files, name)) throw new RebuildError('REBUILD_NOT_FOUND', `${id}/${name}`);
    return safeFile(await realpath(join(rebuildDir(options.stateDir, p.sourceHash, id), 'build')), packagePath(name));
  }

  return { describe, start, read, file, running: () => running, busy: () => busy() !== null, baseline: settledBaseline, inspectedCheck: settledInspectedCheck, latest, stageDraft, validateApplied, correctionEvidence, undo, history, startStrip, readStrip, stripJob, closeStrip, stripFile };
}
