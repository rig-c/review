import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { findPackage, MODELING_PRODUCER_NOT_INSTALLED, PRODUCER_PACKAGE } from './producer.ts';

/** Files the producer reads by the config's own naming, resolved against the config's directory (rig-parts `relativeConfigPaths`). */
export const CONFIG_NAMED_FILES = [['requirements'], ['motion', 'animations_from'], ['generation', 'control', 'skeleton']] as const;
export const CONFIG_SKELETON_NAMES = ['stand_sides', 'stand_clasp'] as const;
/**
 * #591 (create#326, 93b361f8bfec0ec7e20318d9c8e643eef5d7a674): the file a directory reference binds.
 * A See-through occluder plate directory (`comfy plate --mode occluder`) is bound by its producer's receipt;
 * review never hashes or generates plate sibling files.
 */
export const DIRECTORY_INPUT_RECEIPT = 'receipt.json';

type ConfigReferenceKind = 'requirements' | 'file' | 'plate';
export interface ConfigReference { at: string; value: string; set: (value: string) => void; kind: ConfigReferenceKind }

export class HandoffError extends Error {
  constructor(readonly code: string, readonly field: string, readonly detail: string) { super(`${code} ${field}: ${detail}`); }
}
const load = createRequire(import.meta.url);
const isPlainObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function expandStarts(starts: readonly string[]): string[] {
  const roots: string[] = [];
  for (const start of starts) {
    if (!start) continue;
    const resolved = resolve(start);
    if (!roots.includes(resolved)) roots.push(resolved);
    try {
      const real = realpathSync(resolved);
      if (!roots.includes(real)) roots.push(real);
    } catch { /* non-existent start path */ }
  }
  return roots;
}

/** Resolve the nearest installed `@rig-c/parts` package directory using `findPackage` from `src/producer.ts`. */
export function findInstalledParts(starts: readonly string[] = [process.cwd()]): string | null {
  const manifest = findPackage(PRODUCER_PACKAGE, expandStarts(starts));
  if (!manifest) return null;
  try { return realpathSync(dirname(manifest)); } catch { return dirname(manifest); }
}

function classifyConfigReference(at: string): ConfigReferenceKind | null {
  if (at === 'requirements') return 'requirements';
  if (at === 'motion.animations_from' || at === 'generation.control.skeleton' || /^assemble\.occluders\[\d+\]\.image$/.test(at) || /^assemble\.edited_parts\.receipts\[\d+\]\.file$/.test(at)) return 'file';
  if (/^assemble\.occluders\[\d+\]\.plate$/.test(at)) return 'plate';
  return null;
}

function undeclaredOccluderReference(raw: unknown, declaredAt: ReadonlySet<string>): string | null {
  const assemble = isPlainObject(raw) ? raw.assemble : undefined;
  const occluders = isPlainObject(assemble) && Array.isArray(assemble.occluders) ? assemble.occluders : [];
  for (let i = 0; i < occluders.length; i++) {
    const entry = occluders[i];
    if (!isPlainObject(entry)) continue;
    if (typeof entry.image === 'string' && entry.image !== '' && !declaredAt.has(`assemble.occluders[${i}].image`)) {
      return `assemble.occluders[${i}].image`;
    }
    if (typeof entry.plate === 'string' && entry.plate !== '' && !declaredAt.has(`assemble.occluders[${i}].plate`)) {
      return `assemble.occluders[${i}].plate`;
    }
  }
  return null;
}

function fallbackNamedReferences(raw: Record<string, unknown>): ConfigReference[] {
  const out: ConfigReference[] = [];
  if (typeof raw.requirements === 'string' && raw.requirements !== '') {
    out.push({ at: 'requirements', value: raw.requirements, set: value => { raw.requirements = value; }, kind: 'requirements' });
  }
  const motion = isPlainObject(raw.motion) ? raw.motion : null;
  if (motion && typeof motion.animations_from === 'string' && motion.animations_from !== '') {
    out.push({ at: 'motion.animations_from', value: motion.animations_from, set: value => { motion.animations_from = value; }, kind: 'file' });
  }
  const generation = isPlainObject(raw.generation) ? raw.generation : null;
  const control = generation && isPlainObject(generation.control) ? generation.control : null;
  if (control && typeof control.skeleton === 'string' && control.skeleton !== '' && !(CONFIG_SKELETON_NAMES as readonly string[]).includes(control.skeleton)) {
    out.push({ at: 'generation.control.skeleton', value: control.skeleton, set: value => { control.skeleton = value; }, kind: 'file' });
  }
  return out;
}

/**
 * #591: enumerate config-named references from the installed `@rig-c/parts` `configFileReferences` export (stable since v2.23.0).
 * Refuses by name when a parts reference is unknown to the handoff or when an older/absent loader omits a declared occluder input,
 * while preserving read-only inspection for non-occluder configs when optional `@rig-c/parts` is not installed.
 */
export function configNamedReferences(
  raw: unknown,
  starts: readonly string[] = [process.cwd()],
): { partsRoot: string | null; references: ConfigReference[] } {
  const partsRoot = findInstalledParts(starts);
  if (!isPlainObject(raw)) return { partsRoot, references: [] };
  const configModulePath = partsRoot ? join(partsRoot, 'src', 'config.ts') : null;
  if (!partsRoot || !configModulePath || !existsSync(configModulePath)) {
    const missingOccluder = undeclaredOccluderReference(raw, new Set());
    if (missingOccluder) {
      if (!partsRoot) {
        throw new HandoffError('HANDOFF_INPUT_INVALID', `config ${missingOccluder}`, MODELING_PRODUCER_NOT_INSTALLED);
      }
      const pkg = JSON.parse(readFileSync(join(partsRoot, 'package.json'), 'utf8')) as { version?: string };
      throw new HandoffError('HANDOFF_INPUT_INVALID', `config ${missingOccluder}`, `@rig-c/parts ${pkg.version ?? 'unknown'} has no configFileReferences export; install a version providing occluder file declarations`);
    }
    return { partsRoot, references: fallbackNamedReferences(raw) };
  }
  const mod = load(configModulePath) as { configFileReferences?: (config: unknown) => { at: string; value: string; set: (value: string) => void }[] };
  if (typeof mod.configFileReferences !== 'function') {
    const missingOccluder = undeclaredOccluderReference(raw, new Set());
    const pkg = JSON.parse(readFileSync(join(partsRoot, 'package.json'), 'utf8')) as { version?: string };
    if (missingOccluder) {
      throw new HandoffError('HANDOFF_INPUT_INVALID', `config ${missingOccluder}`, `@rig-c/parts ${pkg.version ?? 'unknown'} has no configFileReferences export; install a version providing occluder file declarations`);
    }
    return { partsRoot, references: fallbackNamedReferences(raw) };
  }
  const rawRefs = mod.configFileReferences(raw);
  const missingOccluder = undeclaredOccluderReference(raw, new Set(rawRefs.map(r => r.at)));
  if (missingOccluder) {
    const pkg = JSON.parse(readFileSync(join(partsRoot, 'package.json'), 'utf8')) as { version?: string };
    throw new HandoffError('HANDOFF_INPUT_INVALID', `config ${missingOccluder}`, `@rig-c/parts ${pkg.version ?? 'unknown'} configFileReferences does not declare ${missingOccluder}; install a version providing occluder file declarations`);
  }
  const references: ConfigReference[] = [];
  for (const ref of rawRefs) {
    const kind = classifyConfigReference(ref.at);
    if (!kind) throw new HandoffError('HANDOFF_INPUT_INVALID', `config ${ref.at}`, `unsupported config file reference ${ref.at}`);
    references.push({ ...ref, kind });
  }
  return { partsRoot, references };
}

/** Read `PLATE_RECEIPT_SPEC` from the installed `@rig-c/parts/src/plate.ts` without copying the constant into review. */
export function plateReceiptSpec(partsRoot: string | null, field = 'config'): string {
  if (!partsRoot) throw new HandoffError('HANDOFF_INPUT_INVALID', field, MODELING_PRODUCER_NOT_INSTALLED);
  let spec: unknown;
  try { spec = (load(join(partsRoot, 'src', 'plate.ts')) as { PLATE_RECEIPT_SPEC?: unknown }).PLATE_RECEIPT_SPEC; } catch { spec = undefined; }
  if (typeof spec !== 'string' || !spec) {
    const pkg = JSON.parse(readFileSync(join(partsRoot, 'package.json'), 'utf8')) as { version?: string };
    throw new HandoffError('HANDOFF_INPUT_INVALID', field, `@rig-c/parts ${pkg.version ?? 'unknown'} has no PLATE_RECEIPT_SPEC export in src/plate.ts; install a version declaring the plate receipt spec before binding a directory input`);
  }
  return spec;
}

/** The `spec` a receipt's bytes declare, or null when they are not a JSON object with a string spec. */
export function receiptSpec(bytes: Uint8Array): string | null {
  let parsed: unknown;
  try { parsed = JSON.parse(Buffer.from(bytes).toString('utf8')); } catch { return null; }
  return isPlainObject(parsed) && typeof parsed.spec === 'string' ? parsed.spec : null;
}
