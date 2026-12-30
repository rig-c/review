import { type Handoff, configNamedReferences, CONFIG_NAMED_FILES } from './handoff.ts';
import { RebuildError } from './rebuild-common.ts';
import { configClothTags, clothTargetsUnavailable, CLOTH_TARGETS_INVALID, CLOTH_TARGETS_EXPORT, parseClothTargets, ClothTargetsError } from './cloth-recipe.ts';
import { object, safeFile, packagePath } from './manifest.ts';
import { realpath, readFile, mkdir, writeFile, readdir, lstat } from 'node:fs/promises';
import { join, dirname, resolve, isAbsolute, relative, sep } from 'node:path';
import { type JsonValue, jsonDiff } from './config-patch.ts';
import { existsSync, realpathSync } from 'node:fs';
import { type ProducerInputs, namedFile } from './rebuild-inputs.ts';
import { sha256 } from './retarget.ts';
import { exists } from './path-exists.ts';
import { type AssembledView, type PatchJob, type RebuildBuild } from './rebuild-jobs.ts';
import { type InstalledTool } from './producer.ts';
import { createRequire } from 'node:module';
import { buildNamedFiles, recompositeFigures } from './build-route.ts';

/** #115: why a build-routed Apply cannot run here (the handoff declares no painting and full run), or null. */
export const buildGap = (handoff: Handoff | null) => (handoff && handoff.source && handoff.full ? null : BUILD_SOURCE_UNAVAILABLE);

/** #111: what a cloth Apply runs with — the handoff's painting and keypoints (absolute), parts.json and the reader's tags; never from the client. */
export interface ClothPlan { source: string; keypoints: string; partsJson: unknown; targets: string[]; namedAssembly?: BuildPlan | RebuildError }

/**
 * The tags the installed reader accepts, resolved from its `package.json` `exports["./cloth-targets.json"]`
 * (`rig-parts/cloth-targets@1`) inside the package directory; when that export key is absent on an older producer,
 * the tags the config's `cloth` block already declares (`read: false` and `CLOTH_TARGETS_UNAVAILABLE` naming the version).
 */
export async function clothTargets(producerRoot: string | null, configText: string): Promise<{ tags: string[]; read: boolean; reason: string | null }> {
  const fallback = () => configClothTags(object(JSON.parse(configText), 'config'));
  if (!producerRoot) return { tags: fallback(), read: false, reason: null };
  let pkgReal: string, pkgText: string;
  try { pkgReal = await realpath(producerRoot); pkgText = await readFile(join(pkgReal, 'package.json'), 'utf8'); }
  catch { return { tags: fallback(), read: false, reason: clothTargetsUnavailable('unknown') }; }
  let pkg: Record<string, unknown>;
  try { pkg = object(JSON.parse(pkgText), 'package.json'); }
  catch { throw new RebuildError(CLOTH_TARGETS_INVALID, 'package.json is not a JSON object'); }
  const version = typeof pkg.version === 'string' && pkg.version.trim() ? pkg.version.trim() : 'unknown';
  const exportsMap = pkg.exports && typeof pkg.exports === 'object' && !Array.isArray(pkg.exports) ? pkg.exports as Record<string, unknown> : null;
  if (!exportsMap || exportsMap[CLOTH_TARGETS_EXPORT] === undefined) {
    return { tags: fallback(), read: false, reason: clothTargetsUnavailable(version) };
  }
  const entry = exportsMap[CLOTH_TARGETS_EXPORT];
  if (typeof entry !== 'string' || !entry.startsWith('./')) {
    throw new RebuildError(CLOTH_TARGETS_INVALID, `exports[${JSON.stringify(CLOTH_TARGETS_EXPORT)}] must be a string path starting with "./"`);
  }
  let text: string;
  try { text = await readFile(await safeFile(pkgReal, entry.slice(2)), 'utf8'); }
  catch (e) { throw new RebuildError(CLOTH_TARGETS_INVALID, e instanceof Error ? e.message : String(e)); }
  let parsed: unknown;
  try { parsed = JSON.parse(text); }
  catch { throw new RebuildError(CLOTH_TARGETS_INVALID, `exports[${JSON.stringify(CLOTH_TARGETS_EXPORT)}] is not valid JSON`); }
  try { return { tags: parseClothTargets(parsed), read: true, reason: null }; }
  catch (e) { if (e instanceof ClothTargetsError) throw new RebuildError(CLOTH_TARGETS_INVALID, e.message.slice(CLOTH_TARGETS_INVALID.length + 2)); throw e; }
}

/** A written config that differs from its input outside the drafted sections is not built (bar 1, #111). */
export const CLOTH_WRITTEN_OUTSIDE_DRAFTED = 'CLOTH_WRITTEN_OUTSIDE_DRAFTED';

/** The scratch error map's served name (`/rebuild/<id>/<name>`), read from `<dir>/out/recomposite_error_rig.png`. */
export const RECOMPOSITE_ERROR_MAP = 'recomposite/recomposite_error_rig.png';

/** A build's refusal before it runs: the handoff declares no painting or See-through run for assemble to read. */
export const BUILD_SOURCE_UNAVAILABLE = 'MODELING_INPUT_UNAVAILABLE: source painting and See-through runs — rig-parts build reassembles the parts from the painting (--source) and the runs (--full, --head) before the rig, and the handoff declares none; declare them with rig-review open <dir> --config <path> --source <png> --full <dir> [--head <dir>] or the review.json "producer" block';

/**
 * The patched config as the producer's own scratch configs are written (rig-parts `scratchConfig`): every path the
 * loader resolves against the config's directory made
 * absolute when it names a file there, so the scratch copy reads the same files as the handoff config.
 */
export function scratchConfigText(configPath: string, doc: JsonValue, starts: readonly string[] = [process.cwd()], originalConfigStarts?: readonly string[]): string {
  const configDir = dirname(resolve(configPath)), out = structuredClone(doc) as Record<string, unknown>;
  const { references } = configNamedReferences(out, originalConfigStarts ?? [configDir, ...starts]);
  for (const ref of references) {
    if (!isAbsolute(ref.value) && existsSync(resolve(configDir, ref.value))) {
      ref.set(resolve(configDir, ref.value));
    }
  }
  return JSON.stringify(out, null, 2) + '\n';
}

export const CONFIG_INPUTS = 'config-inputs';

/** Copy the exact bound requirements into this Apply's private scratch config layout. */
export async function stageRequirements(dir: string, requirements: ProducerInputs['requirements'], doc: Record<string, unknown>): Promise<void> {
  if (!requirements) return;
  let bytes: Buffer;
  try {
    if (await realpath(requirements.source) !== requirements.source) throw new Error('source redirected');
    bytes = await readFile(requirements.source);
  } catch { throw new RebuildError('REBUILD_REQUIREMENTS_UNAVAILABLE', 'the bound config.requirements file is no longer readable'); }
  if (sha256(bytes) !== requirements.sha256) throw new RebuildError('REBUILD_INPUTS_CHANGED', 'config.requirements changed since the review was opened; restart review');
  const name = `requirements-${requirements.sha256}.json`;
  await mkdir(join(dir, CONFIG_INPUTS), { mode: 0o700 });
  await writeFile(join(dir, CONFIG_INPUTS, name), bytes, { mode: 0o600, flag: 'wx' });
  doc.requirements = `${CONFIG_INPUTS}/${name}`;
}

/** Scope scratch reuse to the newly bound input without changing legacy config hashes. */
export function rebuildConfigIdentity(inputs: ProducerInputs): string {
  return inputs.requirements ? sha256(JSON.stringify([inputs.configHash, inputs.requirements.sha256])) : inputs.configHash;
}

/** A patch may not change which files the config names (they are the handoff's hashed files): `EDIT_PATCH_PATH_HELD`. */
export function assertNamedFilesHeld(before: unknown, after: unknown, starts: readonly string[] = [process.cwd()]): void {
  for (const keys of CONFIG_NAMED_FILES) {
    if (JSON.stringify(namedFile(before, keys)) !== JSON.stringify(namedFile(after, keys))) {
      throw new RebuildError('EDIT_PATCH_PATH_HELD', `${keys.join('.')} names a handoff file; a patch may not change it`);
    }
  }
  const beforeRefs = configNamedReferences(before, starts).references;
  const afterRefs = configNamedReferences(after, starts).references;
  const byAt = new Map(beforeRefs.map(ref => [ref.at, ref.value]));
  for (const ref of afterRefs) {
    if (byAt.get(ref.at) !== ref.value) {
      throw new RebuildError('EDIT_PATCH_PATH_HELD', `${ref.at} names a handoff file; a patch may not change it`);
    }
    byAt.delete(ref.at);
  }
  for (const [at] of byAt) {
    throw new RebuildError('EDIT_PATCH_PATH_HELD', `${at} names a handoff file; a patch may not change it`);
  }
}

/** The value of a flag in the patch's args, or the producer's default. */
export const flagValue = (args: readonly string[], flag: string, fallback: string) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1]! : fallback; };

/** #185: the most files, and the deepest nesting, a config-named run directory may hold to be hashed into the build inputs. */
const MAX_NAMED_DIR_FILES = 4096, MAX_NAMED_DIR_DEPTH = 8;

/**
 * #185: a config-named run directory (an alternate's `full` / `head`) as one digest: every regular file under it, at most
 * `MAX_NAMED_DIR_DEPTH` levels down and `MAX_NAMED_DIR_FILES` in all, each resolved and held inside the package root and
 * hashed, in path order. Over the bound refuses (`BUILD_INPUT_TOO_LARGE`) rather than hash part of it.
 */
async function namedDirDigest(root: string, dir: string, field: string): Promise<string> {
  const rows: [string, string][] = [];
  const walk = async (at: string, depth: number): Promise<void> => {
    const entries = (await readdir(at, { withFileTypes: true })).map(e => e.name).sort();
    for (const name of entries) {
      const lexical = join(at, name);
      const real = await realpath(lexical);
      const rel = relative(root, real);
      if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) throw new RebuildError('BUILD_INPUT_OUTSIDE_ROOT', `config ${field} holds ${relative(dir, lexical).split(sep).join('/')}, which resolves outside the package root`);
      const st = await lstat(real);
      if (st.isDirectory()) {
        if (depth >= MAX_NAMED_DIR_DEPTH) throw new RebuildError('BUILD_INPUT_TOO_LARGE', `config ${field} nests deeper than ${MAX_NAMED_DIR_DEPTH} levels`);
        await walk(lexical, depth + 1);
      } else if (st.isFile()) {
        if (rows.length >= MAX_NAMED_DIR_FILES) throw new RebuildError('BUILD_INPUT_TOO_LARGE', `config ${field} holds more than ${MAX_NAMED_DIR_FILES} files`);
        rows.push([relative(dir, lexical).split(sep).join('/'), sha256(await readFile(real))]);
      }
    }
  };
  await walk(dir, 1);
  return sha256(JSON.stringify(rows));
}

/** Inputs and produced spec share a revision pin; result.json and compiled outputs have their separate records. */
export async function stageInputDigest(dir:string,spec:string):Promise<string>{
 const root=await realpath(dir);
 const rows:[string,string][]=[['revision',await namedDirDigest(root,spec,'scratch revision')]];
 for(const name of ['mesh.json','mesh-edit.json','config.json','patch.json','environment.json','animations.json']){
  if(await exists(join(dir,name))){const path=await safeFile(await realpath(dir),name);rows.push([name,sha256(await readFile(path))]);}
 }
 const staged=join(root,CONFIG_INPUTS);
 if(await exists(staged)){
  if(await realpath(staged)!==staged)throw new RebuildError('STAGE_DRAFT_CHANGED','scratch config inputs were redirected');
  const entries=await readdir(staged,{withFileTypes:true});
  const entry=entries[0], expected=/^requirements-([a-f0-9]{64})\.json$/.exec(entry?.name??'')?.[1];
  if(entries.length!==1||!entry?.isFile()||!expected)throw new RebuildError('STAGE_DRAFT_CHANGED','scratch requirements file is missing or redirected');
  const path=`${CONFIG_INPUTS}/${entry.name}`, actual=sha256(await readFile(await safeFile(root,path)));
  if(actual!==expected)throw new RebuildError('STAGE_DRAFT_CHANGED','scratch requirements bytes changed');
  rows.push([path,actual]);
 }
 return sha256(JSON.stringify(rows));
}

/** #115: what a build-routed patch runs with — the handoff's painting and runs, absolute; never from the client. */
export interface BuildPlan { source: string; full: string; head: string | null; inputsHash: string; inputs: AssembledView['inputs'] }

export const assembledView = (plan: BuildPlan): AssembledView => ({
  inputs: plan.inputs, refusals: [], checkFails: [], lines: [], seam: [], seamPairs: [],
  recomposite: { line: null, before: null, after: null, errorMap: null }, parts: null,
});

/** Read the assembly stamp with the same installation that runs the producer CLI. */
export function clothAssemblyChanges(producer: InstalledTool, config: string, manifest: unknown): string[] {
  if (!hasAssemblyConfig(manifest)) return [];
  const root = realpathSync(producer.root), requireProducer = createRequire(join(root, 'package.json'));
  const reader = realpathSync(requireProducer.resolve('@rig-c/parts/assembly-reading'));
  if (!reader.startsWith(root + sep)) throw new Error('The installed producer does not supply @rig-c/parts/assembly-reading');
  const { assemblyConfigChanges } = requireProducer(reader) as {
    assemblyConfigChanges(config: string, parts: unknown): string[];
  };
  // The successful propose command has already validated its parts manifest.
  return assemblyConfigChanges(config, manifest);
}

export const hasAssemblyConfig = (manifest: unknown) => !!manifest && typeof manifest === 'object' && Object.hasOwn(manifest, 'assembly_config');

/**
 * The build's inputs for a patch (refused without a painting and full run): the painting
 * and the runs, and every config-relative file the patched config names for assemble, each resolved against the handoff
 * config's directory and held inside the handoff root (`BUILD_INPUT_OUTSIDE_ROOT`, `BUILD_INPUT_MISSING`) and hashed — a named
 * directory outside the declared runs by its contents (`namedDirDigest`, #185); a declared run is in the record already.
 */
export async function buildPlan(handoff: Handoff, patched: JsonValue, show: (abs: string) => string): Promise<BuildPlan> {
  if (!handoff.source || !handoff.full) throw new RebuildError('MODELING_INPUT_UNAVAILABLE', BUILD_SOURCE_UNAVAILABLE.slice('MODELING_INPUT_UNAVAILABLE: '.length));
  const root = await realpath(handoff.root), configDir = dirname(handoff.config), named: AssembledView['inputs']['named'] = [];
  // The declared runs' files are already in the handoff record (and so in the hash below); any other named directory is hashed here.
  const declaredRuns = new Set<string>();
  for (const run of [handoff.full, handoff.head]) if (run) declaredRuns.add(await realpath(run).catch(() => resolve(run)));
  for (const f of buildNamedFiles(patched)) {
    if (isAbsolute(f.value)) throw new RebuildError('BUILD_INPUT_OUTSIDE_ROOT', `config ${f.field} is an absolute path; the handoff config names its files relative to its own directory`);
    const lexical = resolve(configDir, f.value);
    let real: string;
    try { real = await realpath(lexical); } catch { throw new RebuildError('BUILD_INPUT_MISSING', `config ${f.field} names ${show(lexical)}, which does not exist`); }
    const rel = relative(root, real);
    if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) throw new RebuildError('BUILD_INPUT_OUTSIDE_ROOT', `config ${f.field} resolves outside the package root`);
    named.push({ field: f.field, path: show(real), sha256: f.kind === 'file' ? sha256(await readFile(real)) : declaredRuns.has(real) ? null : await namedDirDigest(root, real, f.field) });
  }
  const inputs = { source: handoff.record.source?.path ?? show(handoff.source), full: handoff.record.full ?? show(handoff.full), head: handoff.head ? handoff.record.head ?? show(handoff.head) : null, named };
  // The painting, the runs' hashed files (the handoff record's) and the named files: an identical build reuses its scratch build.
  const inputsHash = sha256(JSON.stringify([handoff.record.files, named]));
  return { source: handoff.source, full: handoff.full, head: handoff.head ?? null, inputsHash, inputs };
}

/** After a build ran: the recomposite figures before (the handoff's parts.json) and after, the error map, the parts diff. */
export async function assembledAfter(job: PatchJob, dir: string, inputs: ProducerInputs): Promise<void> {
  const read = async (path: string): Promise<unknown> => { try { return JSON.parse(await readFile(path, 'utf8')); } catch { return null; } };
  const before = await read(join(inputs.parts, 'parts.json')), after = await read(join(dir, 'out', 'parts.json'));
  let errorMap: { url: string; sha256: string } | null = null;
  try { errorMap = { url: `/rebuild/${job.id}/${RECOMPOSITE_ERROR_MAP}`, sha256: sha256(await readFile(join(dir, 'out', 'recomposite_error_rig.png'))) }; } catch { /* assemble wrote none */ }
  const pngs = async (d: string) => { const m = new Map<string, string>(); let names: string[] = []; try { names = (await readdir(d)).filter(n => n.endsWith('.png')).sort(); } catch { /* none */ } for (const n of names) m.set(n, sha256(await readFile(join(d, n)))); return m; };
  const was = await pngs(join(inputs.parts, 'parts')), now = await pngs(join(dir, 'out', 'parts'));
  const names = [...new Set([...was.keys(), ...now.keys()])].sort(), changed = names.filter(n => was.get(n) !== now.get(n));
  const docPaths = before !== null && after !== null ? jsonDiff(before, after) : [''];
  job.assembled = { ...job.assembled!, recomposite: { ...job.assembled!.recomposite, before: recompositeFigures(before), after: recompositeFigures(after), errorMap },
    parts: { changed: changed.map(n => n.replace(/\.png$/, '')).slice(0, 200), unchanged: names.length - changed.length, partsJson: { count: docPaths.length, paths: docPaths.slice(0, 200) } } };
}

/** Hash every page the compiled model names and the model itself; names are literal relative paths inside the build. */
export async function hashBuild(build: string, id: string, assetPrefix = '/rebuild'): Promise<RebuildBuild> {
  const dir = await realpath(build), model = 'skeleton.model.json', bytes = await readFile(await safeFile(dir, model)), doc = object(JSON.parse(bytes.toString('utf8')), 'model');
  if (doc.spec !== 'rigc-compiled/3' || !Array.isArray(doc.pages)) throw new RebuildError('REBUILD_BUILD_INVALID', 'the compiled scratch model is not rigc-compiled/3 with pages');
  const files: Record<string, string> = { [model]: sha256(bytes) };
  for (const page of doc.pages) { const name = packagePath(object(page, 'model.pages[]').name, 'model.pages[].name'); files[name] = sha256(await readFile(await safeFile(dir, name))); }
  return { model, modelUrl: `${assetPrefix}/${id}/${model}`, modelHash: files[model]!, files };
}
