import { type HandoffRecord, HANDOFF_DECLARATION, type Handoff, configNamedReferences, DIRECTORY_INPUT_RECEIPT, plateReceiptSpec, receiptSpec, type ConfigReference } from './handoff.ts';
import { RebuildError } from './rebuild-common.ts';
import { readFile, lstat, realpath } from 'node:fs/promises';
import { sha256 } from './retarget.ts';
import { dirname, resolve, relative, sep, posix, join, isAbsolute } from 'node:path';
import { safeFile, type ReviewPackage, object } from './manifest.ts';
import { type JoinedProject } from './joined-project.ts';
import { resolveProducer } from './producer.ts';
import { type IdleStatus, idleSource, idleKeying } from './idle-tracks.ts';

export interface ProducerInputs { config: string; parts: string; rig: string; configText: string; configHash: string; handoff: HandoffRecord | null; requirements?: { source: string; sha256: string } }

/** Without any handoff, Apply refuses by this name and says which flag declares one. */
export const modelingHandoffMissing = (reason: string | null) => `MODELING_HANDOFF_MISSING: no producer handoff — declare it with ${HANDOFF_DECLARATION}${reason ? ` (${reason})` : ''}`;

/** Neutral status shown on `/api/rebuild` and the page when opened with `--view-only` and no producer handoff (#305). */
export const VIEW_ONLY_HANDOFF_STATUS = 'view only, no producer handoff';

/** What remesh needs from the handoff, or the line naming what is missing. */
export function handoffGap(handoff: Handoff): string | null {
  if (!handoff.parts) return `MODELING_INPUT_UNAVAILABLE: ${handoff.record.missing.join(', ')}`;
  const missing = handoff.record.missing.filter(m => m.startsWith('parts.json') || m.startsWith('rig ') || m.startsWith('requirements ') || m.startsWith('assemble.occluders['));
  return handoff.rig && !missing.length ? null : `MODELING_INPUT_UNAVAILABLE: ${missing.join(', ') || 'rig'}`;
}

/** The handoff's config, parts and inspected rig, the config read and checked against the bytes the session is bound to. */
export async function producerInputs(handoff: Handoff | null, reason: string | null, starts?: readonly string[]): Promise<ProducerInputs> {
  if (!handoff) throw new RebuildError('MODELING_HANDOFF_MISSING', modelingHandoffMissing(reason).slice('MODELING_HANDOFF_MISSING: '.length));
  const gap = handoffGap(handoff);
  if (gap) throw new RebuildError('MODELING_INPUT_UNAVAILABLE', gap.slice('MODELING_INPUT_UNAVAILABLE: '.length));
  const configText = await readFile(handoff.config, 'utf8'), configHash = sha256(configText);
  if (configHash !== handoff.record.config.sha256) throw new RebuildError('REBUILD_INPUTS_CHANGED', `${handoff.record.config.path} changed since the review was opened; restart review`);
  let config: unknown;
  try { config = JSON.parse(configText); } catch { /* the producer diagnoses invalid JSON */ }
  const searchStarts = handoff.originalConfigStarts ?? [dirname(handoff.config), handoff.root, ...(starts ?? handoff.starts ?? [process.cwd()])];
  const { partsRoot, references } = config !== undefined ? configNamedReferences(config, searchStarts) : { partsRoot: null, references: [] };
  const reqRef = references.find(ref => ref.kind === 'requirements');
  const value = reqRef?.value ?? namedFile(config, ['requirements']);
  let requirements: ProducerInputs['requirements'];
  if (typeof value === 'string' && value) {
    const lexical = resolve(dirname(handoff.config), value);
    const path = relative(handoff.root, lexical).split(sep).join('/');
    let source: string;
    try {
      source = await safeFile(handoff.root, path);
      if(source!==lexical)throw new Error('source redirected');
    }
    catch { throw new RebuildError('REBUILD_REQUIREMENTS_UNAVAILABLE', 'config.requirements is missing or outside the bound handoff'); }
    // The containment root can be above the inspected check package. Inventory paths are relative to the check package.
    const recordedPath = posix.join(posix.dirname(handoff.record.config.path), value);
    const binding = handoff.record.files.find(file => file.path === recordedPath);
    if (!binding) throw new RebuildError('REBUILD_REQUIREMENTS_UNAVAILABLE', 'config.requirements has no bound handoff hash');
    requirements = { source, sha256: binding.sha256 };
  }
  for (const ref of references) {
    if (!ref.at.startsWith('assemble.occluders[')) continue;
    const lexical = resolve(dirname(handoff.config), ref.value);
    const recordedRel = posix.join(posix.dirname(handoff.record.config.path), ref.value);
    if (ref.kind === 'plate') {
      const receiptPath = `${recordedRel}/${DIRECTORY_INPUT_RECEIPT}`;
      const binding = handoff.record.files.find(file => file.path === receiptPath && file.directory === recordedRel);
      if (!binding) throw new RebuildError('MODELING_INPUT_UNAVAILABLE', `${ref.at} ${receiptPath}`);
      let bytes: Buffer;
      try {
        const dirSt = await lstat(lexical);
        if (!dirSt.isDirectory() || await realpath(lexical) !== lexical) throw new Error('invalid dir');
        const receiptLexical = join(lexical, DIRECTORY_INPUT_RECEIPT);
        const fileSt = await lstat(receiptLexical);
        if (!fileSt.isFile() || await realpath(receiptLexical) !== receiptLexical) throw new Error('invalid file');
        bytes = await readFile(receiptLexical);
      } catch {
        throw new RebuildError('REBUILD_INPUTS_CHANGED', `${receiptPath} changed since the review was opened; restart review`);
      }
      const expectedSpec = plateReceiptSpec(partsRoot, `config ${ref.at}`);
      if (sha256(bytes) !== binding.sha256 || binding.spec !== expectedSpec || receiptSpec(bytes) !== expectedSpec) {
        throw new RebuildError('REBUILD_INPUTS_CHANGED', `${receiptPath} changed since the review was opened; restart review`);
      }
      continue;
    }
    const binding = handoff.record.files.find(file => file.path === recordedRel && file.directory === undefined);
    if (!binding) throw new RebuildError('MODELING_INPUT_UNAVAILABLE', `${ref.at} ${recordedRel}`);
    let bytes: Buffer;
    try {
      const fileSt = await lstat(lexical);
      if (!fileSt.isFile() || await realpath(lexical) !== lexical) throw new Error('invalid file');
      bytes = await readFile(lexical);
    } catch {
      throw new RebuildError('REBUILD_INPUTS_CHANGED', `${recordedRel} changed since the review was opened; restart review`);
    }
    if (sha256(bytes) !== binding.sha256) {
      throw new RebuildError('REBUILD_INPUTS_CHANGED', `${recordedRel} changed since the review was opened; restart review`);
    }
  }
  return { config: handoff.config, parts: handoff.parts!, rig: handoff.rig!, configText, configHash, handoff: handoff.record, ...(requirements ? { requirements } : {}) };
}

export interface DraftRebuildOption {
  root: string;
  draftId?: string;
  source: NonNullable<JoinedProject['draft']>;
  assertCurrent?: () => Promise<void>;
  starts?: readonly string[];
}

export function draftRebuildOption(joined?: JoinedProject, starts?: readonly string[]): DraftRebuildOption | undefined {
  if (!joined?.draft) return undefined;
  return { root: joined.opened.root, draftId: joined.designation.draftId, source: joined.draft, assertCurrent: joined.assertCurrent, ...(starts ? { starts } : {}) };
}

async function checkDraftRef(root: string, entry: { path: string; sha256: string }): Promise<{ abs: string; bytes: Buffer }> {
  if (!entry || typeof entry.path !== 'string' || !entry.path || isAbsolute(entry.path) || entry.path.split('/').some(seg => !seg || seg === '.' || seg === '..') || typeof entry.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(entry.sha256)) {
    throw new RebuildError('INTERVIEW_SOURCE_MISMATCH', `${String(entry?.path ?? '')} is not a canonical project-relative SetRef`);
  }
  const lexical = resolve(root, entry.path);
  let st: import('node:fs').Stats;
  try {
    st = await lstat(lexical);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new RebuildError('REBUILD_INPUTS_CHANGED', `${entry.path} is missing since the review was opened; restart review`);
    }
    throw new RebuildError('INTERVIEW_SOURCE_MISMATCH', `${entry.path} is not readable`);
  }
  if (!st.isFile()) throw new RebuildError('INTERVIEW_SOURCE_MISMATCH', `${entry.path} is not a regular file`);
  let real: string;
  try {
    real = await safeFile(root, entry.path);
  } catch {
    throw new RebuildError('INTERVIEW_SOURCE_MISMATCH', `${entry.path} escapes the project root`);
  }
  if (real !== lexical) throw new RebuildError('INTERVIEW_SOURCE_MISMATCH', `${entry.path} resolves through a symlink`);
  const bytes = await readFile(real);
  if (sha256(bytes) !== entry.sha256) {
    throw new RebuildError('REBUILD_INPUTS_CHANGED', `${entry.path} changed since the review was opened; restart review`);
  }
  return { abs: real, bytes };
}

/**
 * #562C: recorded Create Stage 1 draft adapter (`project.json` `drafts[]`). Validates in CP1 order (`config` ->
 * `config_inputs` -> `parts.files` -> `files`) with project-root containment and separate `parts` vs `rig` directories.
 */
export async function draftProducerInputs(draft: DraftRebuildOption, requireEditable = true, starts?: readonly string[]): Promise<ProducerInputs> {
  if (requireEditable && !draft.source.editable) {
    throw new RebuildError('PARTS_VERDICT_READ_ONLY', 'Stage 1 draft is inspection-only');
  }
  const record = draft.source.record;
  if (draft.draftId !== undefined && draft.draftId !== record.id) {
    throw new RebuildError('INTERVIEW_SOURCE_MISMATCH', `draft id ${draft.draftId} does not match ${record.id}`);
  }
  let root: string;
  try {
    root = await realpath(draft.root);
    if (root !== resolve(draft.root)) throw new Error('redirected');
  } catch {
    throw new RebuildError('INTERVIEW_SOURCE_MISMATCH', 'project root is missing or redirected');
  }
  const cfg = await checkDraftRef(root, record.config);
  const configText = cfg.bytes.toString('utf8'), configHash = record.config.sha256;
  let configDoc: unknown;
  try { configDoc = JSON.parse(configText); } catch { /* the producer diagnoses invalid JSON */ }
  const configInputs = record.config_inputs ?? [];
  let requirements: ProducerInputs['requirements'];
  let partsRoot: string | null = null;
  let references: ConfigReference[] = [];
  const searchStarts = [dirname(cfg.abs), root, ...(starts ?? draft.starts ?? draft.source.starts ?? [process.cwd()])];
  if (configDoc !== undefined) {
    try {
      ({ partsRoot, references } = configNamedReferences(configDoc, searchStarts));
    } catch (e) {
      throw new RebuildError('INTERVIEW_SOURCE_MISMATCH', e instanceof Error ? e.message : String(e));
    }
  }
  for (const ref of references) {
    const isReq = ref.kind === 'requirements';
    if (isAbsolute(ref.value)) {
      throw new RebuildError(isReq ? 'REBUILD_REQUIREMENTS_UNAVAILABLE' : 'INTERVIEW_SOURCE_MISMATCH', `config.${ref.at} must be relative to the config directory`);
    }
    const lexical = resolve(dirname(cfg.abs), ref.value);
    const rel = relative(root, lexical).split(sep).join('/');
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) {
      throw new RebuildError(isReq ? 'REBUILD_REQUIREMENTS_UNAVAILABLE' : 'INTERVIEW_SOURCE_MISMATCH', `config.${ref.at} is missing or outside the bound project`);
    }
    if (ref.kind === 'plate') {
      try {
        const st = await lstat(lexical);
        if (!st.isDirectory()) throw new Error('not a directory');
        const realDir = await realpath(lexical);
        if (realDir !== lexical) throw new Error('redirected');
      } catch {
        throw new RebuildError('INTERVIEW_SOURCE_MISMATCH', `config.${ref.at} is missing or outside the bound project`);
      }
      const receiptRel = `${rel}/${DIRECTORY_INPUT_RECEIPT}`;
      const binding = configInputs.find(file => file.path === receiptRel && file.directory === rel);
      if (!binding) {
        throw new RebuildError('INTERVIEW_SOURCE_MISMATCH', `config.${ref.at} has no bound draft config_inputs hash`);
      }
      const checked = await checkDraftRef(root, binding);
      let expectedSpec: string;
      try {
        expectedSpec = plateReceiptSpec(partsRoot, `config.${ref.at}`);
      } catch (e) {
        throw new RebuildError('INTERVIEW_SOURCE_MISMATCH', e instanceof Error ? e.message : String(e));
      }
      if (binding.spec !== expectedSpec || receiptSpec(checked.bytes) !== expectedSpec) {
        throw new RebuildError('INTERVIEW_SOURCE_MISMATCH', `config.${ref.at} receipt spec does not match ${expectedSpec}`);
      }
      continue;
    }
    let source: string;
    try {
      const st = await lstat(lexical);
      if (!st.isFile()) throw new Error('not a regular file');
      source = await safeFile(root, rel);
      if (source !== lexical) throw new Error('redirected');
    } catch {
      throw new RebuildError(isReq ? 'REBUILD_REQUIREMENTS_UNAVAILABLE' : 'INTERVIEW_SOURCE_MISMATCH', `config.${ref.at} is missing or outside the bound project`);
    }
    const binding = configInputs.find(file => file.path === rel && file.directory === undefined);
    if (!binding) {
      throw new RebuildError(isReq ? 'REBUILD_REQUIREMENTS_UNAVAILABLE' : 'INTERVIEW_SOURCE_MISMATCH', `config.${ref.at} has no bound draft config_inputs hash`);
    }
    if (isReq) requirements = { source, sha256: binding.sha256 };
  }
  for (const entry of configInputs) await checkDraftRef(root, entry);
  for (const entry of record.parts.files) await checkDraftRef(root, entry);
  for (const entry of record.files) await checkDraftRef(root, entry);
  const rigDir = dirname(draft.source.rig);
  try {
    const realParts = await realpath(draft.source.parts);
    const realRig = await realpath(rigDir);
    if (realParts !== resolve(draft.source.parts) || realRig !== resolve(rigDir)) throw new Error('redirected');
    const relParts = relative(root, realParts).split(sep).join('/');
    const relRig = relative(root, realRig).split(sep).join('/');
    if (!relParts || relParts.startsWith('..') || isAbsolute(relParts) || !relRig || relRig.startsWith('..') || isAbsolute(relRig)) {
      throw new Error('outside root');
    }
  } catch {
    throw new RebuildError('INTERVIEW_SOURCE_MISMATCH', 'draft parts or rig directory is missing or outside the project root');
  }
  if (draft.assertCurrent) {
    try {
      await draft.assertCurrent();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (msg.startsWith('INTERVIEW_OPTIONS_STALE:')) {
        throw new RebuildError('REBUILD_INPUTS_CHANGED', msg.slice('INTERVIEW_OPTIONS_STALE: '.length));
      }
      throw e;
    }
  }
  return {
    config: cfg.abs,
    parts: draft.source.parts,
    rig: rigDir,
    configText,
    configHash,
    handoff: null,
    ...(requirements ? { requirements } : {}),
  };
}

/**
 * #305: fast producer handoff readiness check for `open` (`handoffGap`, `producerInputs`, `resolveProducer`,
 * `contourParts`). With `viewOnly`, an absent handoff (`!p.handoff`) is permitted; a declared or partly discovered
 * handoff with gaps is still refused by name.
 */
export async function verifyHandoffReadiness(p: ReviewPackage, starts: readonly string[], viewOnly = false): Promise<string | null> {
  if (!p.handoff) return viewOnly ? null : (p.handoffReason ?? modelingHandoffMissing(null));
  const gap = handoffGap(p.handoff);
  if (gap) return gap;
  let inputs: ProducerInputs;
  try {
    inputs = await producerInputs(p.handoff, p.handoffReason, starts);
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
  const resolved = resolveProducer(starts);
  if (!resolved.ok) return resolved.error;
  // A config with no contour mesh is a loadable handoff: only the mesh rebuild has nothing to target, and its panel
  // says so (REBUILD_INPUTS_UNAVAILABLE). Refusing the open for it locked a review of a rig with no contour part out of
  // the page entirely. A config that does not parse is still a load failure.
  try {
    contourParts(inputs.configText);
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
  return null;
}

/** The config's `constraints` list as written, or null when it has none. */
export function configConstraints(configText: string): unknown[] | null {
  const list = object(JSON.parse(configText), 'config').constraints;
  return Array.isArray(list) ? list : null;
}

/**
 * The idle the Idle tracks panel edits (#104): the config's motion as written (shapes read by `idleSource`) and where
 * the inspected idle keys each track (`idleKeying`, read off the handoff rig's rig.json and motion.json).
 */
export async function idleStatus(inputs: Pick<ProducerInputs, 'configText' | 'rig'>): Promise<IdleStatus> {
  const read = async (name: string): Promise<unknown> => { try { return JSON.parse(await readFile(join(inputs.rig, name), 'utf8')); } catch { return null; } };
  return { source: idleSource(JSON.parse(inputs.configText)), keying: idleKeying(await read('rig.json'), await read('motion.json')) };
}

export interface ContourPart { name: string; regions: unknown[]; entry: Record<string, unknown> }

/** The config's `bones` list as written (#109), or null when it states none. */
export function configBonesList(configText: string): unknown[] | null {
  const list = object(JSON.parse(configText), 'config').bones;
  return Array.isArray(list) ? list : null;
}

/**
 * The config's sections the Rig fields block edits (#110), as written: `regions`, `motion.blink`, `stops`, `bones` and
 * `turn` (an absent section is left out). The block reads them with `rigFieldsSource` (`src/rig-fields.ts`).
 */
export function configFields(configText: string): Record<string, unknown> {
  const config = object(JSON.parse(configText), 'config'), motion = config.motion, out: Record<string, unknown> = {};
  for (const key of ['regions', 'stops', 'bones', 'turn']) if (config[key] !== undefined) out[key] = config[key];
  if (motion && typeof motion === 'object' && !Array.isArray(motion) && (motion as Record<string, unknown>).blink !== undefined) out.motion = { blink: (motion as Record<string, unknown>).blink };
  return out;
}

/**
 * #115: what the Cuts block edits, as written — `assemble.plan`, `assemble.cuts`, `assemble.patches` (each only when
 * the config states it) and `limbs` — read by `cutsSource` (`src/cut-edits.ts`).
 */
export function configCuts(configText: string): Record<string, unknown> {
  const config = object(JSON.parse(configText), 'config'), assemble = config.assemble, out: Record<string, unknown> = {};
  if (assemble && typeof assemble === 'object' && !Array.isArray(assemble)) {
    const a = assemble as Record<string, unknown>, kept: Record<string, unknown> = {};
    for (const key of ['plan', 'cuts', 'patches']) if (a[key] !== undefined) kept[key] = a[key];
    out.assemble = kept;
  }
  if (config.limbs !== undefined) out.limbs = config.limbs;
  // #184: the Cuts panel must see the config's `regions`, or a new part's `add /regions {}` replaces every existing one.
  if (config.regions !== undefined) out.regions = config.regions;
  return out;
}

/** Every `meshes.<part>` entry as written (#106: the Mesh panel starts from the config's own entry). */
export function configMeshes(configText: string): Record<string, unknown> {
  const meshes = object(JSON.parse(configText), 'config').meshes;
  return meshes && typeof meshes === 'object' && !Array.isArray(meshes) ? meshes as Record<string, unknown> : {};
}

/** Config meshes whose entry is a contour (the only mode with regions); its regions as written. */
export function contourParts(configText: string): ContourPart[] {
  const config = object(JSON.parse(configText), 'config'), meshes = config.meshes;
  if (!meshes || typeof meshes !== 'object' || Array.isArray(meshes)) return [];
  return Object.entries(meshes as Record<string, unknown>).flatMap(([name, entry]) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return [];
    const contour = (entry as Record<string, unknown>).contour;
    if (!contour || typeof contour !== 'object' || Array.isArray(contour)) return [];
    const regions = (contour as Record<string, unknown>).regions;
    return [{ name, regions: Array.isArray(regions) ? regions : [], entry: entry as Record<string, unknown> }];
  });
}

export const namedFile = (doc: unknown, keys: readonly string[]): unknown => keys.reduce<unknown>((v, k) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>)[k] : undefined), doc);

export interface RebuildOptions {
  stateDir: string; starts: readonly string[]; unchanged: () => Promise<void>; bones: readonly string[] | null;
  /** #179: how many strip candidates run at once, at most four including the recording candidate. */
  stripConcurrency?: number;
  assetPrefix?: string;
  stripPrefix?: string;
  /** #305: viewer-only mode (`--view-only`); when there is no handoff, reports neutral view-only status instead of `MODELING_*`. */
  viewOnly?: boolean;
  /** #562C: recorded Create Stage 1 draft (`project.json` `drafts[]`). */
  draft?: DraftRebuildOption;
}
