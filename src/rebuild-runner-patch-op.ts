import { type Runner } from './rebuild-runner-session.ts';
import { type Resolved, type PageEdges, type PackShape, opCarried } from './rebuild-runner-apply.ts';
import { type ProcessResult, firstRefusal, runTool, remeshArgs } from './producer.ts';
import { checkSummary, type CheckSummary } from './applied-context.ts';
import { type ApplyWorld } from './rebuild-requests.ts';
import { type CarryingOp } from './retune-check.ts';
import { readFile, writeFile, lstat, rename } from 'node:fs/promises';
import { join, isAbsolute, resolve, dirname } from 'node:path';
import { object } from './manifest.ts';
import { type ProducerInputs } from './rebuild-inputs.ts';
import { type JsonValue } from './config-patch.ts';
import { type BuildPlan, type ClothPlan, scratchConfigText, stageRequirements, CLOTH_WRITTEN_OUTSIDE_DRAFTED, clothAssemblyChanges, assertNamedFilesHeld, assembledView, assembledAfter, flagValue } from './rebuild-config.ts';
import { type PatchJob } from './rebuild-jobs.ts';
import { RebuildError } from './rebuild-common.ts';
import { exists } from './path-exists.ts';
import { type RemeshCounts, remeshCounts, modelMeshTriangles } from './mesh-entry.ts';
import { type StripInputCheck } from './rebuild-strip.ts';
import { buildReadout, buildLines, absolutizeBuildFiles, MAX_BUILD_READOUT, newBuildFile } from './build-route.ts';
import { writtenDiff, clothLinks } from './cloth-recipe.ts';

/**
 * #102: the patched config → `rig-parts rig` (whole rig), `retune` (#136: the constraints and the idle spliced onto the
 * inspected rig) or `remesh` (one part's patched entry) → `<dir>/rig`; the tail adds the diff and check.
 */
export function executePatch(session: Runner, job: PatchJob, dir: string, inputs: ProducerInputs, resolved: Resolved, patched: JsonValue, part: string | null, plan: BuildPlan | null = null, world: ApplyWorld | null = null, cloth: ClothPlan | null = null, candidate = false, inputCheck?: StripInputCheck): Promise<void> {
  const { apply, options, originalConfigStarts, handoffBuildPlan } = session;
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
      const meshes = (patched as Record<string, Record<string, JsonValue>>).meshes;
      const entry = meshes && Object.hasOwn(meshes, part) ? meshes[part] : undefined;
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
    hashed: async () => {
      if (counts) job.remesh = { ...counts, modelTriangles: modelMeshTriangles(JSON.parse(await readFile(join(dir, 'build', 'skeleton.model.json'), 'utf8')), counts.part) };
      // Named assembly inputs can live outside the handoff's hashed run directories.
      const identity = plan ?? cloth?.namedAssembly;
      if (identity && !(identity instanceof RebuildError)) {
        const current = await handoffBuildPlan(patched).catch(() => null);
        if (current?.inputsHash !== identity.inputsHash) {
          throw new RebuildError('REBUILD_INPUTS_CHANGED', 'the package or its producer handoff changed during the rebuild');
        }
      }
    },
    world,
    ...(candidate ? { candidate: true } : {}),
  });
}
