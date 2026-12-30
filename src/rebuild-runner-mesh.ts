import { type Runner } from './rebuild-runner-session.ts';
import { join } from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';
import { REBUILD_SCHEMA, RebuildError, tool, bad } from './rebuild-common.ts';
import { rebuildConfigIdentity } from './rebuild-config.ts';
import { type ProducerInputs } from './rebuild-inputs.ts';
import { sha256 } from './retarget.ts';
import { resolveProducer, runTool, remeshArgs, versionAtLeast, modelingProducerTooOld, remeshDeltaArgs, REMESH_DELTA_SINCE } from './producer.ts';
import { parseDeltaRequest, deltaId, parseRebuildRequest, bustEntryText, meshEntryText, designationId } from './rebuild-requests.ts';
import { object } from './manifest.ts';
import { type RebuildJob, type DeltaJob } from './rebuild-jobs.ts';
import { type RemeshCounts, remeshCounts, modelMeshTriangles } from './mesh-entry.ts';
import { meshEditText } from './mesh-edit.ts';
import { type Resolved, opCarried } from './rebuild-runner-apply.ts';

/** #99: the designation's entry → `rig-parts remesh` → a scratch revision, compiled with the revision's own pack flags. */
function execute(session: Runner, job: RebuildJob, dir: string, inputs: ProducerInputs, resolved: Resolved, entry: string): Promise<void> {
  const { apply } = session;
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

export async function startDesignation(session: Runner, replaying: boolean, input: Record<string, unknown>): Promise<{ status: number; body: unknown }> {
  const { p, options, assertStateOutside, activeProducerInputs, launch } = session;
  if (Array.isArray(input.regions)) {
    for (const [index, region] of input.regions.entries()) {
      if (!region || typeof region !== 'object' || Array.isArray(region)) bad(`regions[${index}]: expected object`);
    }
  }
  const request = parseRebuildRequest(input, options.bones);
  assertStateOutside();
  const inputs = await activeProducerInputs();
  if (inputs.configHash !== request.configHash) throw new RebuildError('REBUILD_CONFIG_STALE', 'the producer config changed since the editor read it; reload');
  const entry = request.bust ? bustEntryText(inputs.configText, request.part, request.bust) : meshEntryText(inputs.configText, request.part, request.regions);
  const resolved = resolveProducer(options.starts);
  if (!resolved.ok) return { status: 200, body: { status: 'refused', error: resolved.error, producerLine: resolved.error } };
  const id = designationId({ sourceHash: p.sourceHash, configHash: rebuildConfigIdentity(inputs), part: request.part, entry, producer: `${resolved.producer.package}@${resolved.producer.version}`, compiler: `${resolved.compiler.package}@${resolved.compiler.version}` });
  const job: RebuildJob = { schema: REBUILD_SCHEMA, id, status: 'running', reused: false, request: { ...request, entrySha256: sha256(entry) }, producer: tool(resolved.producer), compiler: tool(resolved.compiler), lines: [], producerLine: null, exitCode: null, wallMs: { remesh: null, compile: null }, build: null };
  job.check = null;
  return launch(job, resolved, input, replaying, dir => execute(session, job, dir, inputs, resolved, entry));
}

/** #135: the delta → `rig-parts remesh --delta mesh-edit.json --part <part>` → `<dir>/rig`; the tail adds the per-file diff. */
function executeDelta(session: Runner, job: DeltaJob, dir: string, inputs: ProducerInputs, resolved: Resolved, text: string): Promise<void> {
  const { apply } = session;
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
export async function startDelta(session: Runner, replaying: boolean, input: unknown): Promise<{ status: number; body: unknown }> {
  const { p, options, assertStateOutside, activeProducerInputs, launch } = session;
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
  const job: DeltaJob = { schema: REBUILD_SCHEMA, kind: 'delta', id, status: 'running', reused: false, op: 'remesh', request: { part: request.part, delta: request.delta, deltaSha256: sha256(text), configHash: inputs.configHash }, producer: tool(resolved.producer), compiler: tool(resolved.compiler), lines: [], producerLine: null, exitCode: null, wallMs: { op: null, compile: null }, files: null, remesh: null, build: null };
  job.check = null;
  return launch(job, resolved, input, replaying, dir => executeDelta(session, job, dir, inputs, resolved, text));
}
