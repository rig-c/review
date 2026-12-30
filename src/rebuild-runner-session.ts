import { join, relative, sep } from 'node:path';
import { realpath } from 'node:fs/promises';
import { type ReviewPackage, safeFile, packagePath } from './manifest.ts';
import { type RebuildOptions, type ProducerInputs, draftProducerInputs, producerInputs } from './rebuild-inputs.ts';
import { type JsonValue } from './config-patch.ts';
import { buildPlan, stageInputDigest, hashBuild, RECOMPOSITE_ERROR_MAP } from './rebuild-config.ts';
import { type ApplyJob } from './rebuild-jobs.ts';
import { createRebuildStatus } from './rebuild-status.ts';
import { createAppliedEvidence } from './rebuild-evidence.ts';
import { createRebuildHistory, rebuildDir } from './rebuild-history.ts';
import { assertScratchPath, RebuildError } from './rebuild-common.ts';
import { assertStateOutside as assertStateDirOutside } from './state-dir.ts';
import { MESH_DELTA_APPLIED_SOURCE } from '../web/rebuild-client.ts';
import { type Resolved, createApply, opCarried } from './rebuild-runner-apply.ts';
import { requestBody } from './rebuild-runner-boundary.ts';

type Reply = { status: number; body: unknown };
export type Runner = ReturnType<typeof createRunnerSession>;

/** One shared reservation covers Apply, strip replacement, adoption, close and Undo. */
export function createRunnerSession(p: ReviewPackage, options: RebuildOptions,
  replay: (input: unknown) => Promise<Reply>, stripBusy: () => string | null, adopt: (id: string) => Promise<void>) {
  const originalConfigStarts = p.handoff?.originalConfigStarts;
  const handoffBuildPlan = (config: JsonValue) => buildPlan(p.handoff!, config, abs => relative(p.root, abs).split(sep).join('/'));
  const assetPrefix = options.assetPrefix ?? '/rebuild';
  const jobs = new Map<string, ApplyJob>();
  let running: string | null = null;
  const { describe, settledBaseline, settledInspectedCheck } = createRebuildStatus(p, options, assertStateOutside, activeProducerInputs, () => running);
  const { sealApplied, validateApplied, correctionEvidence } = createAppliedEvidence(p, options, assetPrefix);
  /**
   * #183: a workload that passed `busy()` and has not yet set `running` or `strip` (its awaits — adopt, unkeep, reuse, the
   * strip's scratch removal — come between). Taken synchronously right after `busy()`, so no second workload passes in that
   * window; released when the workload is set or refused. Holds the line `busy()` refuses others with.
   */
  let reserved: string | null = null;
  let undoing: string | null = null;
  const producerBusy = () => running ? `REBUILD_BUSY: rebuild ${running} is still running` : reserved ?? stripBusy();
  const busy = () => producerBusy() ?? undoing;
  /** #183: run `body` holding the reservation; `body` sets `running` / `strip` synchronously before it returns. */
  async function reserve<T>(line: string, body: () => Promise<T>): Promise<T> {
    reserved = line;
    try { return await body(); } finally { if (reserved === line) reserved = null; }
  }

  const records = createRebuildHistory(p, options, assetPrefix, jobs, producerBusy, assertStateOutside, sealApplied, replay);
  const { bodies, latest, guardRestore, unkeep, landed, reuse, deltaOnAppliedDraft } = records;
  const { apply, assertCurrentInputs } = createApply(options, assetPrefix, records);

  async function undo(input: unknown): Promise<Reply> {
    const body = requestBody(input);
    if (undoing) return { status: 200, body: { status: 'refused', error: undoing, producerLine: null } };
    // History checks producerBusy itself. Only its own evicted-record replay can
    // enter launch while the predecessor is being moved and re-hashed.
    undoing = `REBUILD_BUSY: rebuild ${latest()?.id ?? ''} is still running`;
    try { return structuredClone(await records.undo(body)); }
    finally { undoing = null; }
  }

  async function launch(job: ApplyJob, resolved: Resolved, body: unknown, replaying: boolean,
    execute: (dir: string) => Promise<void>): Promise<Reply> {
    const { id } = job;
    const current = jobs.get(id);
    if (current?.status === 'running') return { status: 202, body: structuredClone(current) };
    const refusal = replaying ? producerBusy() : busy();
    if (refusal) return { status: 200, body: { status: 'refused', error: refusal, producerLine: null } };
    return reserve(`REBUILD_BUSY: rebuild ${id} is still running`, async () => {
      if ('kind' in job && job.kind === 'delta' && await deltaOnAppliedDraft(job.request)) {
        return { status: 200, body: { status: 'refused', error: MESH_DELTA_APPLIED_SOURCE, producerLine: null } };
      }
      guardRestore(id);
      const dir = rebuildDir(options.stateDir, p.sourceHash, id);
      await adopt(id);
      await unkeep(id);
      const reused = await reuse<ApplyJob>(dir, id, resolved);
      if (reused) {
        await assertCurrentInputs();
        bodies.set(id, body);
        await landed(reused);
        jobs.set(id, reused);
        return { status: 200, body: structuredClone(reused) };
      }
      jobs.set(id, job);
      running = id;
      bodies.set(id, body);
      void execute(dir).finally(() => { if (running === id) running = null; });
      return { status: 202, body: structuredClone(job) };
    });
  }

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
    const assertRevision = async () => {
      const dir = rebuildDir(options.stateDir, p.sourceHash, id);
      if (!job.stageInputHash || await stageInputDigest(dir, current.spec) !== job.stageInputHash) {
        throw new RebuildError('STAGE_DRAFT_CHANGED', 'scratch revision bytes differ from Apply');
      }
      const now = await hashBuild(current.build, id, assetPrefix);
      if (JSON.stringify(now.files) !== JSON.stringify(job.build!.files)) {
        throw new RebuildError('STAGE_DRAFT_CHANGED', 'scratch build bytes differ from the applied record');
      }
    };
    try {
      await assertRevision();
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
    // The last source check yields to other writers even if the selection stays the same.
    assertCurrentSelection();
    try { await assertRevision(); }
    catch (error) {
      assertCurrentSelection();
      if (error instanceof RebuildError) throw error;
      throw new RebuildError('STAGE_DRAFT_CHANGED', 'scratch revision bytes differ from Apply');
    }
    const settled = assertCurrentSelection();
    const settledJob = jobs.get(id)!;
    if (settled.spec !== current.spec || settled.build !== current.build || settled.modelHash !== current.modelHash || settledJob !== job) {
      throw new RebuildError('STAGE_DRAFT_STALE', 'the requested scratch build is not the settled applied revision');
    }
    return {id, spec: settled.spec, model: join(settled.build, 'skeleton.model.json'), evidence: structuredClone(settledJob)};
  }

  function read(id: string): ApplyJob {
    const job = jobs.get(id);
    if (!job) throw new RebuildError('REBUILD_NOT_FOUND', id);
    return structuredClone(job);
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

  return {
    p, options, originalConfigStarts, handoffBuildPlan, assertStateOutside, activeProducerInputs,
    busy, reserve, launch, apply, settledBaseline,
    api: {
      describe, read, file, running: () => running, busy: () => busy() !== null,
      baseline: settledBaseline, inspectedCheck: settledInspectedCheck, latest, stageDraft, validateApplied,
      correctionEvidence, undo, history: async () => structuredClone(await records.history()),
    },
  };
}
