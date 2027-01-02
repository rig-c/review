/**
 * Producer handoff (#101): which producer config, parts and inspected rig the package was built from, so an Apply can
 * rebuild through the installed producer and the AI receiving the review can rebuild exactly that state.
 *
 * Declared first — `rig-review open <dir> --config <path> …`, else the `producer` block in review.json — then a fixed
 * discovery order, never a search: `config.json`, then `rig/config.json` inside the opened folder, and as the last step
 * `../config.json` beside an opened `out/`. That last one sits outside the opened folder, so the record names it
 * `discovered` with `outside: true`, its path and its hash. Every path is literal and must stay inside its root (the
 * package root; for the `../config.json` step, the folder that holds `out/`); a symlink that leaves it is refused by name.
 * The record (paths relative to the package root, hashes, how it was found) is part of `reviewedSource`, so changing a
 * handoff file's bytes starts a new pending session.
 *
 * A rig-parts build root (#149, {@link isBuildRoot}) opens as its `check/` package. For that package the producer's own
 * config for the build is the regular file `config.json` in the build root, else in the folder that holds it — the two
 * places `rig-parts build --config <dir>/config.json --out <dir>/out` leaves it. The build writes no record of its
 * config, so this is a location rule bounded by the build's own files, not a proof: the session baseline (the producer
 * rebuilding the inspected rig from that config) is the check. Discovered there, or declared with `--config` at exactly
 * one of those two files, the handoff's root is that file's folder and the parts directory is the build root.
 *
 * #329: a discovered handoff knows its source painting by one fixed name beside the config it found, `painting.png`
 * (so `../painting.png` beside an opened `out/`, `../../painting.png` beside a build root), never by a search. It is
 * held to the config's own refusals at that place — inside the same root, and at the two places outside the opened
 * folder no symlink at all — and when present it is the record's `source` like a declared one.
 */
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import {
  CONFIG_NAMED_FILES, CONFIG_SKELETON_NAMES, DIRECTORY_INPUT_RECEIPT, HandoffError, configNamedReferences,
  findInstalledParts, plateReceiptSpec, receiptSpec, type ConfigReference,
} from './handoff-config.ts';
import {
  blockPath, contained, discoveredPainting, entryIs, exists, flagPath, hashFile, inside,
  isPortableConfigRelative, listed, readRegularBytes, writtenPath,
} from './handoff-paths.ts';
import { sha256 } from './retarget.ts';

export {
  CONFIG_NAMED_FILES, CONFIG_SKELETON_NAMES, DIRECTORY_INPUT_RECEIPT, HandoffError, configNamedReferences,
  findInstalledParts, plateReceiptSpec, receiptSpec, type ConfigReference,
};

const HANDOFF_SCHEMA = 'rig-review-handoff/1';
/** The fixed discovery order, as the refusal names it. */
export const DISCOVERY_PLACES = ['config.json', 'rig/config.json', '../config.json (beside an opened out/)'] as const;
export const HANDOFF_DECLARATION = 'rig-review open <dir> --config <path> [--parts <dir>] or the review.json "producer" block';
export const MODELING_INPUT_UNAVAILABLE = `MODELING_INPUT_UNAVAILABLE: config.json — looked at ${DISCOVERY_PLACES.join(', ')}; declare it with ${HANDOFF_DECLARATION}`;
/** #149: the places looked at for the check package of a rig-parts build root, after the in-folder ones. */
export const BUILD_DISCOVERY_PLACES = ['../config.json (in the build root)', '../../config.json (beside the build root)'] as const;
export const BUILD_ROOT_FILES = ['parts.json', 'rig/rig.json', 'check/build/skeleton.model.json'] as const;
export const BUILD_MODELING_INPUT_UNAVAILABLE = `MODELING_INPUT_UNAVAILABLE: config.json — looked at ${[...DISCOVERY_PLACES.slice(0, 2), ...BUILD_DISCOVERY_PLACES].join(', ')}; declare it with ${HANDOFF_DECLARATION}`;
/** What `rig-parts rig` writes into its --out and remesh reads from --rig: the rig spec, its motion, the mesh report and the part images. */
const RIG_FILES = ['rig.json', 'motion.json', 'mesh_report.json'] as const;

export interface HandoffDeclaration { config: string; parts?: string; source?: string; full?: string; head?: string; keypoints?: string }
export type HandoffFlags = HandoffDeclaration;
export const HANDOFF_FLAGS = ['config', 'parts', 'source', 'full', 'head', 'keypoints'] as const;
interface HandoffFile { path: string; sha256: string; directory?: string; spec?: string }
/** The identity record: paths relative to the package root (`../` only for the discovered parent config), every hashed file. */
export interface HandoffRecord {
  schema: typeof HANDOFF_SCHEMA;
  how: 'declared' | 'discovered';
  via: 'open --config' | 'review.json producer' | 'discovery';
  outside: boolean;
  config: HandoffFile;
  parts: string | null; rig: string | null; source: HandoffFile | null; full: string | null; head: string | null;
  /** #111: the declared body-18 keypoint file `rig-parts propose --keypoints` reads; the key is absent when none is declared, so an undeclared handoff's identity is unchanged. */
  keypoints?: HandoffFile;
  files: HandoffFile[];
  missing: string[];
}
/** The record plus the absolute paths the producer is run with (never served, never in the identity). */
/** `source` (#109): the declared source painting's absolute path, which `propose --from-config` reads; null when none was declared. */
/** `full` / `head` (#115): the declared See-through runs' absolute paths, which `rig-parts build` reads; null when none was declared. */
/** `keypoints` (#111): the declared keypoint file's absolute path, which a cloth recipe Apply's `propose --keypoints` reads; null when none was declared. */
export interface Handoff { record: HandoffRecord; config: string; parts: string | null; rig: string | null; root: string; flags?: HandoffFlags; source?: string | null; full?: string | null; head?: string | null; keypoints?: string | null; starts?: readonly string[]; originalConfigStarts?: readonly string[] }
export interface ResolveHandoffOptions { starts?: readonly string[]; originalProducerRoot?: string }

/**
 * #149: a rig-parts build root — the folder `rig-parts build --out` wrote — recognised by fixed names the build owns, never
 * by a search: regular `parts.json` and `rig/rig.json`, a real (not symlinked) `check/` directory, and an existing
 * `check/build/skeleton.model.json` entry (its validity is the package adapter's to refuse). A folder lacking any of
 * these is not a build root.
 */
export async function isBuildRoot(dir: string): Promise<boolean> {
  const [parts, rig, model] = BUILD_ROOT_FILES;
  if (!(await entryIs(join(dir, parts), 'file')) || !(await entryIs(join(dir, 'rig'), 'dir')) || !(await entryIs(join(dir, rig), 'file')) || !(await entryIs(join(dir, 'check'), 'dir'))) return false;
  return exists(join(dir, model));
}
/** The producer's own config places for the build whose check package is `root` (canonical), or null when `root` is not one. */
interface BuildPlace { config: string; base: string; field: string }
async function buildPlaces(root: string): Promise<{ build: string; places: BuildPlace[] } | null> {
  if (basename(root) !== 'check' || !(await isBuildRoot(dirname(root)))) return null;
  const build = dirname(root);
  return { build, places: [{ config: join(build, 'config.json'), base: build, field: '../config.json' }, { config: join(dirname(build), 'config.json'), base: dirname(build), field: '../../config.json' }] };
}

/** `producer: {config, parts?, source?, full?, head?, keypoints?}` — strings only, no other key. Paths are checked at load. */
export function parseHandoffDeclaration(value: unknown): HandoffDeclaration | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new HandoffError('HANDOFF_PATH_INVALID', 'producer', 'expected an object {config, parts?, source?, full?, head?, keypoints?}');
  const v = value as Record<string, unknown>;
  for (const key of Object.keys(v)) if (!(HANDOFF_FLAGS as readonly string[]).includes(key)) throw new HandoffError('HANDOFF_PATH_INVALID', `producer.${key}`, 'unknown key; expected config, parts, source, full, head, keypoints');
  if (!Object.hasOwn(v, 'config') || typeof v.config !== 'string') throw new HandoffError('HANDOFF_PATH_INVALID', 'producer.config', 'required: the producer config path');
  const out: HandoffDeclaration = { config: v.config };
  for (const key of ['parts', 'source', 'full', 'head', 'keypoints'] as const) if (Object.hasOwn(v, key) && v[key] !== undefined) { if (typeof v[key] !== 'string') throw new HandoffError('HANDOFF_PATH_INVALID', `producer.${key}`, 'expected a string path'); out[key] = v[key] as string; }
  return out;
}
/** `--source` and `--full` travel together, `--head` only with them, and everything else only with `--config`. */
export function checkHandoffFlags(flags: Partial<HandoffFlags>): string | null {
  const present = HANDOFF_FLAGS.filter(f => Object.hasOwn(flags, f) && flags[f] !== undefined);
  if (!present.length) return null;
  if (!Object.hasOwn(flags, 'config') || flags.config === undefined) return `--${present[0]}: requires --config <path>`;
  const hasSource = Object.hasOwn(flags, 'source') && flags.source !== undefined;
  const hasFull = Object.hasOwn(flags, 'full') && flags.full !== undefined;
  const hasHead = Object.hasOwn(flags, 'head') && flags.head !== undefined;
  if (hasSource !== hasFull) return `--${hasSource ? 'source' : 'full'}: --source <png> and --full <dir> are given together`;
  if (hasHead && !hasFull) return '--head: requires --source <png> --full <dir>';
  return null;
}

/** Hash every handoff file and build the record. `root` is the package root (display paths are relative to it). */
async function record(root: string, base: string, how: HandoffRecord['how'], via: HandoffRecord['via'], config: string, partsPath: string | null, extra: { source?: string; full?: string; head?: string; keypoints?: string }, partsDeclared: boolean, options: ResolveHandoffOptions = {}): Promise<Handoff> {
  const show = (path: string) => relative(root, path).split(sep).join('/') || '.';
  const files = new Map<string, HandoffFile>(), missing: string[] = [];
  const add = async (path: string) => { const p = show(path); files.set(p, { path: p, sha256: await hashFile(path, p) }); };
  // Read config once through a single descriptor so the hashed bytes and parsed references always match.
  const configRel = show(config);
  const configBytes = await readRegularBytes(config, configRel);
  files.set(configRel, { path: configRel, sha256: sha256(configBytes) });
  // Files the config names that the producer reads, resolved against the config's own directory.
  let parsed: unknown = null;
  try { parsed = JSON.parse(configBytes.toString('utf8')); } catch { /* the producer refuses an unreadable config by name */ }
  const localStarts = [dirname(config), base, root];
  const originalRoot = options.originalProducerRoot;
  const configStarts = originalRoot ? localStarts.map(path => resolve(originalRoot, relative(root, path))) : localStarts;
  const searchStarts = [...configStarts, ...(options.starts ?? [process.cwd()])];
  const { partsRoot, references } = configNamedReferences(parsed, searchStarts);
  for (const ref of references) {
    const field = `config ${ref.at}`, lexical = resolve(dirname(config), ref.value);
    if (!inside(base, lexical)) throw new HandoffError('HANDOFF_PATH_OUTSIDE_ROOT', field, `${ref.value} resolves outside ${base}`);
    if (ref.kind === 'requirements' && !isPortableConfigRelative(ref.value)) {
      throw new HandoffError('HANDOFF_PATH_INVALID', field, 'expected a literal portable config-relative path');
    }
    if (ref.kind === 'plate') {
      if (!(await exists(lexical))) { missing.push(`${ref.at} ${show(lexical)}/${DIRECTORY_INPUT_RECEIPT}`); continue; }
      const dir = await contained(base, lexical, field, 'dir', true);
      const dirRel = show(dir), receiptLexical = join(dir, DIRECTORY_INPUT_RECEIPT), boundRel = `${dirRel}/${DIRECTORY_INPUT_RECEIPT}`;
      if (!(await exists(receiptLexical))) {
        throw new HandoffError('HANDOFF_INPUT_INVALID', field, `${dirRel} holds no regular-file ${DIRECTORY_INPUT_RECEIPT}; a directory input binds its producer's receipt, such as a comfy plate --mode occluder output`);
      }
      const receiptReal = await contained(base, receiptLexical, `${field}/${DIRECTORY_INPUT_RECEIPT}`, 'file', true);
      if (receiptReal !== receiptLexical || !(await entryIs(receiptLexical, 'file'))) {
        throw new HandoffError('HANDOFF_INPUT_INVALID', field, `${boundRel} is not a regular file`);
      }
      const bytes = await readRegularBytes(receiptReal, `${field}/${DIRECTORY_INPUT_RECEIPT}`);
      const spec = plateReceiptSpec(partsRoot, field);
      const declared = receiptSpec(bytes);
      if (declared !== spec) {
        throw new HandoffError('HANDOFF_INPUT_INVALID', field, `${boundRel} declares spec ${JSON.stringify(declared)}; a directory input binds a ${spec} receipt, such as a comfy plate --mode occluder output`);
      }
      files.set(boundRel, { path: boundRel, sha256: sha256(bytes), directory: dirRel, spec });
      continue;
    }
    if (!(await exists(lexical))) { missing.push(`${ref.at} ${show(lexical)}`); continue; }
    const file = await contained(base, lexical, field, 'file', true);
    if (ref.kind === 'requirements' && file !== lexical) {
      throw new HandoffError('HANDOFF_PATH_INVALID', field, 'expected a regular file without a symlink alias');
    }
    await add(file);
  }
  let parts: string | null = null, rig: string | null = null;
  if (partsPath && (partsDeclared || await exists(partsPath))) {
    parts = await contained(base, partsPath, partsDeclared ? '--parts' : 'parts', 'dir', true);
    const partsJson = join(parts, 'parts.json');
    if (await exists(partsJson)) await add(await contained(base, partsJson, 'parts.json', 'file', true)); else missing.push(`parts.json ${show(partsJson)}`);
    if (await exists(join(parts, 'parts'))) for (const file of await listed(base, await contained(base, join(parts, 'parts'), 'parts/', 'dir', true), 'parts')) await add(file);
    const rigDir = join(parts, 'rig');
    if (await exists(rigDir)) {
      rig = await contained(base, rigDir, 'rig', 'dir', true);
      for (const name of RIG_FILES) if (!(await exists(join(rig, name)))) missing.push(`rig ${show(join(rig, name))}`);
      // Every file remesh carries over: the rig directory's regular files (rig.json, motion.json, mesh_report.json, sets.json, …) and images/.
      for (const file of await listed(base, rig, 'rig')) await add(file);
      if (await exists(join(rig, 'images'))) for (const file of await listed(base, await contained(base, join(rig, 'images'), 'rig/images', 'dir', true), 'rig/images')) await add(file);
    } else missing.push(`rig ${show(rigDir)}`);
  } else missing.push(`parts ${partsPath ? show(partsPath) : '(none)'}`);
  let source: HandoffFile | null = null;
  if (extra.source) { await add(extra.source); source = { path: show(extra.source), sha256: files.get(show(extra.source))!.sha256 }; }
  for (const dir of [extra.full, extra.head]) if (dir) for (const file of await listed(base, dir, show(dir))) await add(file);
  // #111: hashed only when declared — an undeclared handoff's record (and so its identity) holds no keypoints key at all.
  if (extra.keypoints) await add(extra.keypoints);
  const sorted = [...files.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return {
    record: { schema: HANDOFF_SCHEMA, how, via, outside: !inside(root, config), config: { path: show(config), sha256: files.get(show(config))!.sha256 }, parts: parts ? show(parts) : null, rig: rig ? show(rig) : null, source, full: extra.full ? show(extra.full) : null, head: extra.head ? show(extra.head) : null, ...(extra.keypoints ? { keypoints: { path: show(extra.keypoints), sha256: files.get(show(extra.keypoints))!.sha256 } } : {}), files: sorted, missing },
    config, parts, rig, root: base, source: extra.source ?? null, full: extra.full ?? null, head: extra.head ?? null, keypoints: extra.keypoints ?? null,
    starts: searchStarts,
    ...(originalRoot ? { originalConfigStarts: searchStarts } : {}),
  };
}

/**
 * The one handoff lookup (used by load, identity and `/api/rebuild`): CLI flags, else the review.json block, else the
 * fixed discovery order. `root` is the canonical package root (the opened folder). A declared path that is missing,
 * outside its root or a symlink escape is refused by name; nothing found is `{handoff: null}` with the refusal line.
 */
export async function resolveHandoff(root: string, declared: HandoffDeclaration | undefined, flags: HandoffFlags | undefined, options: ResolveHandoffOptions = {}): Promise<{ handoff: Handoff | null; reason: string | null }> {
  if (flags) {
    const problem = checkHandoffFlags(flags);
    if (problem) throw new HandoffError('HANDOFF_FLAGS_INVALID', problem.split(':')[0]!, problem);
    // #149: a --config written as exactly one of the build's own config places takes that place's folder as its root.
    const build = await buildPlaces(root), written = build ? await writtenPath(flags.config) : null;
    const place = build?.places.find(p => p.config === written) ?? null, base = place?.base ?? root;
    const config = await flagPath(base, flags.config, '--config', 'file');
    if (place && config !== place.config) throw new HandoffError('HANDOFF_SYMLINK_ESCAPE', '--config', `${flags.config} is a symlink; only the build's own ${place.field} is taken`);
    const parts = flags.parts !== undefined ? await flagPath(base, flags.parts, '--parts', 'dir') : place ? build!.build : join(dirname(config), 'out');
    const source = flags.source !== undefined ? await flagPath(base, flags.source, '--source', 'file') : undefined;
    const full = flags.full !== undefined ? await flagPath(base, flags.full, '--full', 'dir') : undefined;
    const head = flags.head !== undefined ? await flagPath(base, flags.head, '--head', 'dir') : undefined;
    const keypoints = flags.keypoints !== undefined ? await flagPath(base, flags.keypoints, '--keypoints', 'file') : undefined;
    const handoff = await record(root, base, 'declared', 'open --config', config, parts, { source, full, head, keypoints }, flags.parts !== undefined, options);
    // Canonical absolute flags: the background worker and later reloads read exactly these.
    handoff.flags = { config, ...(flags.parts !== undefined ? { parts } : {}), ...(source ? { source } : {}), ...(full ? { full } : {}), ...(head ? { head } : {}), ...(keypoints ? { keypoints } : {}) };
    return { handoff, reason: null };
  }
  if (declared) {
    const config = await blockPath(root, declared.config, 'producer.config', 'file');
    const parts = declared.parts !== undefined ? await blockPath(root, declared.parts, 'producer.parts', 'dir') : join(dirname(config), 'out');
    const source = declared.source !== undefined ? await blockPath(root, declared.source, 'producer.source', 'file') : undefined;
    const full = declared.full !== undefined ? await blockPath(root, declared.full, 'producer.full', 'dir') : undefined;
    const head = declared.head !== undefined ? await blockPath(root, declared.head, 'producer.head', 'dir') : undefined;
    const keypoints = declared.keypoints !== undefined ? await blockPath(root, declared.keypoints, 'producer.keypoints', 'file') : undefined;
    if ((full !== undefined && source === undefined) || (head !== undefined && full === undefined)) throw new HandoffError('HANDOFF_FLAGS_INVALID', 'producer', 'full requires source, and head requires full');
    return { handoff: await record(root, root, 'declared', 'review.json producer', config, parts, { source, full, head, keypoints }, declared.parts !== undefined, options), reason: null };
  }
  for (const name of ['config.json', 'rig/config.json']) {
    const path = join(root, name);
    if (!(await exists(path))) continue;
    const config = await contained(root, path, name, 'file', true);
    const source = await discoveredPainting(root, path, name, false);
    return { handoff: await record(root, root, 'discovered', 'discovery', config, join(dirname(path), 'out'), { source }, false, options), reason: null };
  }
  // #149: the check package of a rig-parts build root — the build's own config, in the build root, else beside it.
  const build = await buildPlaces(root);
  if (build) {
    for (const place of build.places) {
      if (!(await exists(place.config))) continue;
      const config = await contained(place.base, place.config, place.field, 'file', true);
      if (config !== place.config) throw new HandoffError('HANDOFF_SYMLINK_ESCAPE', place.field, `${place.config} is a symlink; only the build's own config file is discovered`);
      const source = await discoveredPainting(place.base, config, place.field, true);
      return { handoff: await record(root, place.base, 'discovered', 'discovery', config, build.build, { source }, false, options), reason: null };
    }
    return { handoff: null, reason: BUILD_MODELING_INPUT_UNAVAILABLE };
  }
  // The last step: an opened `out/` whose config sits beside it, one level up. Outside the folder, so named.
  if (basename(root) === 'out') {
    const parent = dirname(root), path = join(parent, 'config.json');
    if (await exists(path)) {
      const config = await contained(parent, path, '../config.json', 'file', true);
      if (config !== path) throw new HandoffError('HANDOFF_SYMLINK_ESCAPE', '../config.json', `${path} is a symlink; only the file beside out/ is discovered`);
      const source = await discoveredPainting(parent, config, '../config.json', true);
      return { handoff: await record(root, parent, 'discovered', 'discovery', config, root, { source }, false, options), reason: null };
    }
  }
  return { handoff: null, reason: MODELING_INPUT_UNAVAILABLE };
}
