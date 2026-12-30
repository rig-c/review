import { join } from 'node:path';
import { type ApplyJob, snapshot, type RetargetJob } from './rebuild-jobs.ts';
import { type CheckSummary } from './applied-context.ts';
import { type ReviewPackage, object, safeFile } from './manifest.ts';
import { type RebuildOptions } from './rebuild-inputs.ts';
import { assertScratchPath, RebuildError, bad, REBUILD_SCHEMA } from './rebuild-common.ts';
import { exists } from './path-exists.ts';
import { rm, mkdir, rename, readdir, readFile, realpath } from 'node:fs/promises';
import { barLine } from './physics-tuning.ts';
import { sha256 } from './retarget.ts';
import { resolvePose, resolveProducer } from './producer.ts';
import { stageInputDigest, hashBuild } from './rebuild-config.ts';
import { samplesClock } from './frame-clock.ts';
import { type DeltaRequest } from './rebuild-requests.ts';
import { MESH_EDIT_SCHEMA, MESH_EDIT_BASIS, MESH_EDIT_CODES, attachmentHashText } from './mesh-edit.ts';
import { readStoredSetupMesh } from './setup-mesh.ts';

export const rebuildRoot = (stateDir: string, sourceHash: string) => join(stateDir, 'rebuild', sourceHash);

export const rebuildDir = (stateDir: string, sourceHash: string, id: string) => join(rebuildRoot(stateDir, sourceHash), id);

/**
 * #166: where the applied records' earlier builds wait for an undo — outside the scratch root, so the scratch root still
 * holds only the build on the stage. At most `MAX_KEPT_BUILDS` builds are on disk per package (the stage's included);
 * an older record's build is evicted, and undoing to it re-runs its producer step from the record.
 */
export const keptRoot = (stateDir: string, sourceHash: string) => join(stateDir, 'rebuild-kept', sourceHash);

export const MAX_KEPT_BUILDS = 8;

/** The undo refusal: the predecessor cannot be restored byte for byte, and review does not guess. */
const UNDO_PREDECESSOR_CHANGED = 'UNDO_PREDECESSOR_CHANGED';

/** One applied record of the session's stack (#166): the request as sent (to re-run it), its inputs and its build by hash. */
interface AppliedEntry {
  id: string; body: unknown; configHash: string;
  producer: { package: string; version: string }; compiler: { package: string; version: string };
  files: Record<string, string>; modelHash: string;
  /** The job as it settled, served back on undo. */
  job: ApplyJob;
}

/** `GET /api/rebuild/history`: the applied records in order, the last one on the stage; `kept`: its build is still on disk. */
export interface AppliedHistory { schema: 'rig-review-applied-history/1'; depth: number; records: { id: string; kind: 'regions' | 'patch' | 'delta' | 'retarget' | 'animation'; op: string; what: string; modelHash: string; kept: boolean; check?: CheckSummary | null; failedBarLines?: string[] }[] }

/** Own the applied stack, retained builds and replay guards for one session. */
export function createRebuildHistory(p: ReviewPackage, options: RebuildOptions, assetPrefix: string,
  jobs: Map<string, ApplyJob>, busy: () => string | null, assertStateOutside: () => void,
  sealApplied: (job: ApplyJob) => Promise<void>, start: (input: unknown) => Promise<{ status: number; body: unknown }>) {

  /** #166: the session's applied records, in order; the last is on the stage. The request bodies by job id. */
  const stack: AppliedEntry[] = [];
  const bodies = new Map<string, unknown>();
  /** #166: an undo re-running an evicted predecessor: its id and the build files it must reproduce. */
  let restoring: { id: string; files: Record<string, string> } | null = null;

  /** The most recent built scratch build of this session (#108 readings run on it), or null. */
  let latestId: string | null = null;
  function latest(): { id: string; build: string; modelHash: string; spec: string } | null {
    const job = latestId ? jobs.get(latestId) : undefined;
    // `spec`: the rig spec directory the job's producer op wrote (#113 checks requirements on it) — a designation's `revision`, a patch's or delta's `rig`.
    const dir = job ? rebuildDir(options.stateDir, p.sourceHash, job.id) : '';
    return job && job.status === 'built' && job.build ? { id: job.id, build: join(dir, 'build'), modelHash: job.build.modelHash, spec: join(dir, !('kind' in job) ? 'revision' : job.op === 'build' || (job.kind === 'patch' && job.cloth?.route === 'build') ? 'out/rig' : 'rig') } : null;
  }

  /**
   * #166: the line refusing an undo's re-run whose build is not the one its record names (the first differing file by
   * hash), or null — also null for any job that is not an undo's re-run.
   */
  function restoredDifference(id: string, files: Record<string, string>): string | null {
    if (restoring?.id !== id) return null;
    const names = [...new Set([...Object.keys(restoring.files), ...Object.keys(files)])].sort();
    const file = names.find(n => restoring!.files[n] !== files[n]);
    if (!file) return null;
    const side = (h: string | undefined) => (h ? `${h.slice(0, 12)}…` : 'absent'), recorded = restoring.files[file];
    restoring = null;
    return `${UNDO_PREDECESSOR_CHANGED}: ${file} — the record's build has sha256 ${side(recorded)}, the re-run wrote ${side(files[file])}; the predecessor cannot be restored byte for byte, so the stage stays on the last Apply`;
  }
  /** #166: an undo's re-run computed another build id than its record's — some input it hashes is not what it was. */
  function guardRestore(id: string): void {
    if (!restoring || restoring.id === id) return;
    const was = restoring.id; restoring = null;
    throw new RebuildError(UNDO_PREDECESSOR_CHANGED, `build id ${was.slice(0, 12)}… → ${id.slice(0, 12)}… — an input the record's build id hashes (the package, the handoff config, the build's painting, runs or named files, the keypoints, the producer or the compiler) is not what it was; the stage stays on the last Apply`);
  }
  /** #166: a kept build asked for again moves back into the scratch root (where reuse reads it). */
  async function unkeep(id: string): Promise<void> {
    const from = join(keptRoot(options.stateDir, p.sourceHash), id), to = rebuildDir(options.stateDir, p.sourceHash, id);
    if (!(await exists(from))) return;
    if (await exists(to)) { await rm(from, { recursive: true, force: true }); return; }
    await mkdir(rebuildRoot(options.stateDir, p.sourceHash), { recursive: true, mode: 0o700 });
    await rename(from, to);
  }
  /**
   * #166: a built (or reused) Apply lands on the stack — or, for an undo's re-run or reuse of the predecessor, the undone
   * record leaves it — and the scratch tree is arranged: the stage's build in the scratch root, the other records' most
   * recent `MAX_KEPT_BUILDS - 1` builds in keptRoot, every other build removed.
   */
  async function landed(job: ApplyJob): Promise<void> {
    if (restoring?.id === job.id) { stack.pop(); restoring = null; }
    else if (stack.at(-1)?.id !== job.id && job.build) stack.push({ id: job.id, body: bodies.get(job.id) ?? null, configHash: job.request.configHash, producer: { ...job.producer }, compiler: { ...job.compiler }, files: { ...job.build.files }, modelHash: job.build.modelHash, job: snapshot(job) });
    latestId = stack.at(-1)?.id ?? null;
    await arrange();
    // Seal only after settlement succeeds; pending candidates and failed settlement have no authority.
    await sealApplied(job);
  }
  async function arrange(): Promise<void> {
    const root = rebuildRoot(options.stateDir, p.sourceHash), kept = keptRoot(options.stateDir, p.sourceHash);
    const top = stack.at(-1)?.id ?? null, order: string[] = [];
    for (let i = stack.length - 2; i >= 0; i--) { const id = stack[i]!.id; if (id !== top && !order.includes(id)) order.push(id); }
    const keep = new Set(order.slice(0, MAX_KEPT_BUILDS - 1));
    const list = async (dir: string) => { try { return (await readdir(dir)).filter(n => /^[a-f0-9]{64}$/.test(n)); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []; throw e; } };
    if (top) await unkeep(top);
    for (const id of await list(root)) {
      if (id === top) continue;
      if (keep.has(id) && !(await exists(join(kept, id)))) { await mkdir(kept, { recursive: true, mode: 0o700 }); await rename(join(root, id), join(kept, id)); }
      else await rm(join(root, id), { recursive: true, force: true });
      jobs.delete(id);
    }
    for (const id of await list(kept)) if (!keep.has(id)) await rm(join(kept, id), { recursive: true, force: true });
  }
  /** `GET /api/rebuild/history` (#166). */
  async function history(): Promise<AppliedHistory> {
    const records: AppliedHistory['records'] = [];
    for (const [i, e] of stack.entries()) {
      const job = e.job, last = i === stack.length - 1;
      const kind = !('kind' in job) ? 'regions' as const : job.kind;
      const what = !('kind' in job) ? `${job.request.bust ? 'contour.bust landmarks' : `${job.request.regions.length} region(s)`} on ${job.request.part}`
        : job.kind === 'patch' ? job.request.patch.ops.map(o => `${o.op} ${o.path}`).slice(0, 3).join(', ') + (job.request.patch.ops.length > 3 ? `, +${job.request.patch.ops.length - 3}` : '')
        : job.kind === 'delta' ? `mesh edit on ${job.request.part}`
        : job.kind === 'animation' ? `${job.request.ops.length} op(s) on ${[...new Set(job.request.ops.map(o => o.animation))].join(', ')}`
        : `retarget "${job.request.record.flags.animation}"`;
      const kept = await exists(join(last ? rebuildRoot(options.stateDir, p.sourceHash) : keptRoot(options.stateDir, p.sourceHash), e.id));
      const check = 'check' in job ? job.check : undefined;
      const failedBarLines = Object.entries(check?.bars ?? {})
        .filter(([, status]) => status === 'FAIL')
        .map(([name]) => barLine(name, job.lines, check ?? null));
      records.push({
        id: e.id, kind, op: 'op' in job ? job.op : 'remesh', what, modelHash: e.modelHash, kept,
        ...(check !== undefined ? {check} : {}),
        ...(failedBarLines.length ? {failedBarLines} : {}),
      });
    }
    return { schema: 'rig-review-applied-history/1', depth: stack.length, records };
  }
  /**
   * `POST /api/rebuild/undo` with `{from}` (#166): the last applied record leaves the stack and the stage returns to its
   * predecessor's build, or to the inspected build when none is left. `from` is the record the page shows on the stage
   * (`UNDO_STALE` otherwise). A kept predecessor is restored from disk after its files are re-hashed against its record;
   * an evicted one re-runs its recorded request through the same runner, refused before anything runs when the handoff
   * config or a tool version is not the record's, and refused after when the build is not byte-identical — either way
   * `UNDO_PREDECESSOR_CHANGED: <what>`, the stage left on the last Apply. Undo writes nothing into the package.
   */
  async function undo(input: unknown): Promise<{ status: number; body: unknown }> {
    const v = object(input, 'undo');
    if (Object.keys(v).join(',') !== 'from' || typeof v.from !== 'string' || !/^[a-f0-9]{64}$/.test(v.from)) bad('expected exactly {from: <the build id on the stage>}');
    assertStateOutside();
    if (busy()) return { status: 200, body: { status: 'refused', error: busy(), producerLine: null } };
    const top = stack.at(-1);
    if (!top) throw new RebuildError('UNDO_NOTHING_APPLIED', 'no Apply is on the stage; the inspected build is');
    if (top.id !== v.from) throw new RebuildError('UNDO_STALE', `the stage's last Apply is ${top.id.slice(0, 12)}…, not ${String(v.from).slice(0, 12)}…; reload`);
    const pred = stack.at(-2);
    if (!pred) { stack.pop(); latestId = null; await arrange(); return { status: 200, body: { status: 'inspected', undone: top.id, history: await history() } }; }
    // (i) the kept build: back into the scratch root, re-hashed against result.json and against the record.
    await unkeep(pred.id);
    const dir = rebuildDir(options.stateDir, p.sourceHash, pred.id);
    const kept = await reuse<ApplyJob>(dir, pred.id, pred);
    if (kept && JSON.stringify(kept.build!.files) === JSON.stringify(pred.files)) {
      jobs.set(pred.id, kept); stack.pop(); latestId = pred.id; await arrange();
      return { status: 200, body: { status: 'built', undone: top.id, job: snapshot(kept), history: await history() } };
    }
    await rm(dir, { recursive: true, force: true });
    // (ii) evicted (or not its record's bytes): re-run the record's request, only on the inputs it was built from.
    if (pred.body === null) throw new RebuildError(UNDO_PREDECESSOR_CHANGED, `${pred.id.slice(0, 12)}… — the record carries no request to re-run and its build is gone`);
    const handoff = p.handoff;
    if (handoff) {
      let now = 'unreadable';
      try { now = sha256(await readFile(handoff.config)); } catch { /* named below */ }
      if (now !== pred.configHash) throw new RebuildError(UNDO_PREDECESSOR_CHANGED, `${handoff.record.config.path} sha256 ${pred.configHash.slice(0, 12)}… → ${now === 'unreadable' ? now : `${now.slice(0, 12)}…`}; the evicted build was made from the config as it was`);
    } else if (options.draft) {
      const cfgRef = options.draft.source.record.config;
      let now = 'unreadable';
      try { now = sha256(await readFile(await safeFile(await realpath(options.draft.root), cfgRef.path))); } catch { /* named below */ }
      if (now !== pred.configHash) throw new RebuildError(UNDO_PREDECESSOR_CHANGED, `${cfgRef.path} sha256 ${pred.configHash.slice(0, 12)}… → ${now === 'unreadable' ? now : `${now.slice(0, 12)}…`}; the evicted build was made from the config as it was`);
    }
    const retargeting = 'kind' in pred.job && pred.job.kind === 'retarget';
    const resolved = retargeting ? resolvePose(options.starts) : resolveProducer(options.starts);
    if (!resolved.ok) throw new RebuildError(UNDO_PREDECESSOR_CHANGED, `${pred.producer.package} ${pred.producer.version} → ${resolved.error}`);
    for (const [was, now] of [[pred.producer, resolved.producer], [pred.compiler, resolved.compiler]] as const) {
      if (was.package !== now.package || was.version !== now.version) throw new RebuildError(UNDO_PREDECESSOR_CHANGED, `${was.package} ${was.version} → ${now.package} ${now.version}; the evicted build was made with the version its record names`);
    }
    restoring = { id: pred.id, files: { ...pred.files } };
    let started: { status: number; body: unknown };
    try { started = await start(pred.body); } catch (e) { restoring = null; throw e; }
    const body = started.body as { id?: string; status?: string };
    if (body.id !== pred.id) { restoring = null; return started; }
    return { status: started.status, body: { status: body.status === 'running' ? 'running' : body.status, undone: top.id, job: body, ...(body.status === 'running' ? {} : { history: await history() }) } };
  }


  async function reuse<J extends ApplyJob>(dir: string, id: string, expected: Pick<ApplyJob, 'producer' | 'compiler'>): Promise<J | null> {
    assertScratchPath(options.stateDir, 'rebuild', p.sourceHash, id, 'build');
    assertScratchPath(dir, 'result.json');
    const resultFile = join(dir, 'result.json');
    if (!(await exists(resultFile))) return null;
    try {
      const stored = JSON.parse(await readFile(resultFile, 'utf8')) as J;
      if (stored.schema !== REBUILD_SCHEMA || stored.id !== id || stored.status !== 'built' || !stored.build) return null;
      for (const key of ['producer', 'compiler'] as const) {
        if (stored[key]?.package !== expected[key].package || stored[key]?.version !== expected[key].version) {
          throw new RebuildError('REBUILD_TOOL_MISMATCH', `cached ${key} does not match the requested build`);
        }
      }
      if ((!('kind' in stored) || stored.kind === 'delta'||(stored.kind==='patch'&&stored.op==='remesh')) && (!Object.hasOwn(stored, 'check')||!stored.stageInputHash)) return null;
      if ('kind' in stored && (stored.kind==='patch'||stored.kind==='animation') && stored.stageInputHash) {
        const spec=stored.kind==='patch'&&(stored.op==='build'||stored.cloth?.route==='build')?'out/rig':'rig';
        if(await stageInputDigest(dir,join(dir,spec))!==stored.stageInputHash)return null;
      }
      const now = await hashBuild(join(dir, 'build'), id, assetPrefix);
      if (JSON.stringify(now.files) !== JSON.stringify(stored.build.files)) return null;
      const job = { ...stored, build: now, reused: true };
      // A retarget built before the job carried its report's frameTimes (#164): read them from the build's own report.
      if ('kind' in job && job.kind === 'retarget' && (job as RetargetJob).frameTimes === undefined) {
        let times: unknown = null;
        try { times = (JSON.parse(await readFile(join(dir, 'motion.report.json'), 'utf8')) as { frameTimes?: unknown }).frameTimes; } catch { /* no report: no clock */ }
        const clock = samplesClock(times); (job as RetargetJob).frameTimes = clock?.kind === 'samples' ? clock.frameTimes : null;
      }
      return job;
    } catch (error) {
      if (error instanceof RebuildError && error.code === 'REBUILD_TOOL_MISMATCH') throw error;
      return null;
    }
  }


  /** Only identify a retained scratch attachment. The producer still judges deltas over the inspected rig. */
  async function deltaOnAppliedDraft(request: DeltaRequest): Promise<boolean> {
    const draft = options.draft?.source;
    const delta = request.delta;
    const source = delta.source as { hash?: unknown } | null | undefined;
    const hash = source?.hash;
    if (!draft || !stack.length || delta.schema !== MESH_EDIT_SCHEMA || delta.basis !== MESH_EDIT_BASIS ||
        delta.slot !== request.part || typeof delta.skin !== 'string' || typeof delta.attachment !== 'string' ||
        typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash)) return false;
    const key = { skin: delta.skin, attachment: delta.attachment };
    async function matches(path: string, expected: string | undefined): Promise<boolean> {
      if (!expected) return false;
      try {
        const bytes = await readFile(path);
        if (sha256(bytes) !== expected) return false;
        const result = readStoredSetupMesh(JSON.parse(bytes.toString('utf8')), request.part, key, MESH_EDIT_CODES);
        return result.ok && !result.mesh.linked && sha256(attachmentHashText(result.mesh.entry)) === hash;
      } catch { return false; }
    }
    // Reset can leave the server stack intact. An inspected-compatible delta always goes to the producer.
    if (await matches(draft.model, draft.files.get(draft.model))) return false;
    for (const entry of stack.slice(-MAX_KEPT_BUILDS).reverse()) {
      const dir = entry === stack.at(-1) ? rebuildDir(options.stateDir, p.sourceHash, entry.id)
        : join(keptRoot(options.stateDir, p.sourceHash), entry.id);
      if (await matches(join(dir, 'build', 'skeleton.model.json'), entry.modelHash)) return true;
    }
    return false;
  }
  function cancelRestore(id: string) {
    if (restoring?.id === id) restoring = null;
  }
  return { bodies, latest, restoredDifference, guardRestore, cancelRestore, unkeep, landed, history, undo, reuse, deltaOnAppliedDraft };
}
