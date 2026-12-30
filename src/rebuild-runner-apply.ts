import { type resolveProducer, type CompileRequest, type ProcessResult, firstRefusal, runTool, compileArgs } from './producer.ts';
import { type FilesDiff, type CheckSummary, filesDiffText, checkSummary } from './applied-context.ts';
import { type ApplyWorld } from './rebuild-requests.ts';
import { type CarryingOp, provenanceFile, carriedCheck, RETUNE_CHECK_SINCE, REMESH_CHECK_SINCE, revisionBinding, carriedCheckSummary } from './retune-check.ts';
import { readFile, rm, mkdir, writeFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { type RebuildOptions, type ProducerInputs, draftProducerInputs } from './rebuild-inputs.ts';
import { stageInputDigest, hashBuild, CONFIG_INPUTS } from './rebuild-config.ts';
import { type ApplyJob, type PatchJob, type RebuildStatus, type RebuildJob, type DeltaJob, type AnimationJob } from './rebuild-jobs.ts';
import { type createRebuildHistory } from './rebuild-history.ts';
import { RebuildError } from './rebuild-common.ts';
import { producerHint } from './baseline-reach.ts';
import { producerDiff } from './baseline.ts';
import { exists } from './path-exists.ts';

const MAX_LINES = 4000;

export type Resolved = Extract<ReturnType<typeof resolveProducer>, { ok: true }>;

export type PageEdges = CompileRequest['pageEdges'];

export type PackShape = CompileRequest['packShape'];

/** A runner's producer op (#121): the one step the two Apply paths do not share. */
export interface ProducerOp {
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
export async function opCarried(op: CarryingOp, spec: string, world: ApplyWorld | null, push: (line: string) => void): Promise<{ summary: CheckSummary } | { refused: string } | null> {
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


export function createApply(options: RebuildOptions, assetPrefix: string, history: ReturnType<typeof createRebuildHistory>) {
  const { restoredDifference, landed, cancelRestore } = history;
  async function assertCurrentInputs() {
    // The package and its producer inputs must still be the bytes the request was made against.
    // The handoff files are in the reviewed identity, so this also catches a config, parts or rig change.
    try {
      await options.unchanged();
      if (options.draft) await draftProducerInputs(options.draft, true, options.starts);
    } catch {
      throw new RebuildError('REBUILD_INPUTS_CHANGED', 'the package or its producer handoff changed during the rebuild');
    }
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
      if(!('kind' in job)||job.kind==='delta'||(job.kind==='patch'&&job.op==='remesh')||await exists(join(dir,CONFIG_INPUTS))) {
        job.stageInputHash = await stageInputDigest(dir, join(dir, op.spec));
      }
      try {
        job.build = await hashBuild(join(dir, 'build'), job.id, assetPrefix);
      } catch (error) {
        if (error instanceof RebuildError) throw error;
        throw new RebuildError('REBUILD_BUILD_INVALID', 'the compiled scratch model or its pages are incomplete');
      }
      if (steps.hashed) await steps.hashed();
      await assertCurrentInputs();
      // #166: an undo's re-run must reproduce the build its record names, file for file; otherwise it is refused, not guessed.
      const changed = steps.candidate ? null : restoredDifference(job.id, job.build.files);
      if (changed) { job.producerLine = changed; outcome = 'refused'; push(`review: ${changed}`); return; }
      const result = join(dir, 'result.json');
      const temporary = result + '.' + crypto.randomUUID() + '.tmp';
      try {
        await writeFile(temporary, JSON.stringify({ ...job, status: 'built', reused: false }, null, 1) + '\n', { mode: 0o600, flag: 'wx' });
        await rename(temporary, result);
      } catch {
        throw new RebuildError('REBUILD_BUILD_INVALID', 'could not publish the scratch result');
      }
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
      if (!built) {
        job.build = null;
        delete job.stageInputHash;
        try { await rm(dir, { recursive: true, force: true }); }
        catch (error) {
          outcome = 'failed';
          push(`review: scratch cleanup failed: ${error instanceof Error ? error.message : String(error)}`);
        }
        job.status = outcome ?? 'failed';
      }
    }
  }
  return { apply, assertCurrentInputs };
}
