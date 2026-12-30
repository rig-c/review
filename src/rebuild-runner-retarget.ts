import { type Runner } from './rebuild-runner-session.ts';
import { join } from 'node:path';
import { readFile, mkdir, writeFile, readdir, copyFile } from 'node:fs/promises';
import { REBUILD_SCHEMA, RebuildError, tool } from './rebuild-common.ts';
import { rebuildConfigIdentity } from './rebuild-config.ts';
import { type ProducerInputs, producerInputs } from './rebuild-inputs.ts';
import { sha256, mapText, cleanArgs, retargetArgs, retargetLines, motionSummary, parseRetargetRequest, RetargetError, retargetRecord, retargetRecordText } from './retarget.ts';
import { type ProcessResult, runTool, resolvePose } from './producer.ts';
import { MAX_RETARGET_LINES } from './applied-context.ts';
import { retargetId } from './rebuild-requests.ts';
import { safeFile } from './manifest.ts';
import { type RetargetJob } from './rebuild-jobs.ts';
import { samplesClock } from './frame-clock.ts';
import { type Resolved, type ProducerOp } from './rebuild-runner-apply.ts';

/**
 * #114: clean (unless skipped) → retarget onto the handoff rig → `<dir>/motion.json`; the handoff rig's files are
 * copied beside it into `<dir>/rig/` so the shared tail diffs and compiles a whole rig spec. Nothing is read from or
 * written to the package but the declared sequence, read once into scratch.
 */
function executeRetarget(session: Runner, job: RetargetJob, dir: string, inputs: ProducerInputs, resolved: Resolved, sequence: Uint8Array): Promise<void> {
  const { apply } = session;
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
export async function startRetarget(session: Runner, replaying: boolean, input: unknown, body: unknown = { retarget: input }): Promise<{ status: number; body: unknown }> {
  const { p, options, assertStateOutside, activeProducerInputs, launch } = session;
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
  const job: RetargetJob = { schema: REBUILD_SCHEMA, kind: 'retarget', id, status: 'running', reused: false, op: 'retarget', request: { record, recordSha256: sha256(retargetRecordText(record)), configHash: inputs.configHash }, producer: tool(resolved.producer), compiler: tool(resolved.compiler), lines: [], producerLine: null, refusals: [], exitCode: null, wallMs: { clean: null, retarget: null, compile: null }, files: null, motion: null, readings: [], frameTimes: null, build: null };
  return launch(job, resolved, body, replaying, dir => executeRetarget(session, job, dir, inputs, resolved, sequence));
}
