import { type Runner } from './rebuild-runner-session.ts';
import { requestBody, runnerPatch } from './rebuild-runner-boundary.ts';
import { executePatch } from './rebuild-runner-patch-op.ts';
import { resolveProducer, versionAtLeast } from './producer.ts';
import { patchId } from './rebuild-requests.ts';
import { rm, mkdir, rename, realpath } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { safeFile, packagePath } from './manifest.ts';
import { type JsonValue, type ConfigPatch, ConfigPatchError, assertPatchFresh, assertOpNames, applyConfigPatch, remeshPart, patchSha256 } from './config-patch.ts';
import { assertNamedFilesHeld, rebuildConfigIdentity } from './rebuild-config.ts';
import { type PatchJob } from './rebuild-jobs.ts';
import { type DensityField, stripPatches, DensityStripError, stripShape, candidateRow, DENSITY_STRIP_SCHEMA, stripLabels } from './density-strip.ts';
import { rebuildDir, rebuildRoot } from './rebuild-history.ts';
import { assertScratchPath, RebuildError, tool, REBUILD_SCHEMA } from './rebuild-common.ts';
import { exists } from './path-exists.ts';
import { type StripInputCheck, stripId, stripRoot, boundedStripConcurrency, INPUT_CHECK_SINCE, type DensityStripView } from './rebuild-strip.ts';

export function createRunnerStrip(session: Runner) {
  const { p, options, busy, reserve, assertStateOutside, activeProducerInputs, originalConfigStarts } = session;
  const stripPrefix = options.stripPrefix ?? '/density-strip';
  /** #173: the density strip on screen (at most one per review): its candidates run beside each other, none of them applied. */
  interface StripCandidate { value: number; id: string; entry: JsonValue; dir: string; job: PatchJob; applied: boolean }
  let strip: { id: string; status: 'running' | 'done'; part: string; field: DensityField; concurrency: number; configHash: string; producer: { package: string; version: string }; compiler: { package: string; version: string }; started: number; wallMs: number | null; candidates: StripCandidate[] } | null = null;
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
    try { patches = stripPatches(input && typeof input === 'object' && !Array.isArray(input) ? requestBody(input) : input).map(runnerPatch); }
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
        return executePatch(session, c.job, c.dir, inputs, resolved, planned[i]!.patched, shape.part, null, null, null, true, check);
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
    return structuredClone<DensityStripView>({ schema: DENSITY_STRIP_SCHEMA, id: s.id, status: s.status, part: s.part, field: s.field, concurrency: s.concurrency, configHash: s.configHash, producer: s.producer, compiler: s.compiler, wallMs: s.wallMs, rows, labels: s.status === 'done' ? stripLabels(rows) : { fewest: null, widest: null } });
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
    return structuredClone(c.job);
  }
  /** `POST /api/density-strip/close` with `{id}`: the strip's folder is removed; refused while its candidates run. */
  async function closeStrip(input: unknown): Promise<{ status: number; body: unknown }> {
    const v = requestBody(input);
    if (Object.keys(v).join(',') !== 'id' || typeof v.id !== 'string' || !/^[a-f0-9]{64}$/.test(v.id)) throw new RebuildError('REBUILD_REQUEST_INVALID', 'expected exactly {id: <the strip id>}');
    if (strip?.id !== v.id) throw new RebuildError('DENSITY_STRIP_NOT_FOUND', `${v.id.slice(0, 12)}… is not the strip on screen`);
    if (strip.status === 'running') return { status: 200, body: { status: 'refused', error: `DENSITY_STRIP_BUSY: strip ${strip.id} is still running; close it when its candidates settle`, producerLine: null } };
    const refusal = busy();
    if (refusal) return { status: 200, body: { status: 'refused', error: refusal, producerLine: null } };
    const current = strip;
    return reserve(`REBUILD_BUSY: density strip ${current.id} is still running`, async () => {
      const applied = current.candidates.filter(c => c.applied).length;
      assertScratchPath(options.stateDir, 'density-strip', p.sourceHash);
      await rm(stripRoot(options.stateDir, p.sourceHash), { recursive: true, force: true });
      strip = null;
      return { status: 200, body: { status: 'closed', id: current.id, applied } };
    });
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

  const stripBusy = () => strip?.status === 'running' ? `REBUILD_BUSY: density strip ${strip.id} is still running` : null;
  return { stripBusy, adopt, api: { startStrip, readStrip, stripJob, closeStrip, stripFile } };
}
