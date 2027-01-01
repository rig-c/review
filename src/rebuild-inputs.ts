import { constants } from 'node:fs';
import { configNamedReferences, DIRECTORY_INPUT_RECEIPT, plateReceiptSpec, receiptSpec, type ConfigReference } from './handoff.ts';
import { literalPath, type SetRef } from './interview-project-files.ts';
import { RebuildError } from './rebuild-common.ts';
import { readFile, lstat, realpath } from 'node:fs/promises';
import { sha256 } from './retarget.ts';
import { dirname, resolve, relative, sep, join, isAbsolute } from 'node:path';
import { safeFile, type ReviewPackage } from './manifest.ts';
import { type JoinedProject } from './joined-project.ts';
import { resolveProducer } from './producer.ts';
import { type IdleStatus, idleSource, idleKeying } from './idle-tracks.ts';
import { type ProducerInputs, handoffGap, modelingHandoffMissing, producerInputs } from './rebuild-inputs-handoff.ts';
import { contourParts } from './rebuild-inputs-config.ts';

export { type ProducerInputs, handoffGap, modelingHandoffMissing, producerInputs, VIEW_ONLY_HANDOFF_STATUS } from './rebuild-inputs-handoff.ts';
export { type ContourPart, configBonesList, configConstraints, configCuts, configFields, configMeshes, contourParts, namedFile } from './rebuild-inputs-config.ts';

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

function assertDraftRef(entry: SetRef): void {
  if (!entry || !Object.hasOwn(entry, 'path') || !Object.hasOwn(entry, 'sha256') ||
      !literalPath(entry.path) || typeof entry.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(entry.sha256)) {
    const path = typeof entry?.path === 'string' ? entry.path : '';
    throw new RebuildError('INTERVIEW_SOURCE_MISMATCH', `${path} is not a canonical project-relative SetRef`);
  }
}

function draftInventory<T extends SetRef>(entries: T[]): T[] {
  if (!Array.isArray(entries)) throw new RebuildError('INTERVIEW_SOURCE_MISMATCH', 'draft file inventory is missing or invalid');
  for (let i = 0; i < entries.length; i++) {
    if (!Object.hasOwn(entries, i)) throw new RebuildError('INTERVIEW_SOURCE_MISMATCH', `missing draft file reference at index ${i}`);
  }
  return entries;
}

async function checkDraftRef(root: string, entry: SetRef): Promise<{ abs: string; bytes: Buffer }> {
  assertDraftRef(entry);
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
  const bytes = await readFile(real, {flag: constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK});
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
  const configInputs = draftInventory(record.config_inputs === undefined ? [] : record.config_inputs);
  // Validate every slot before searching the array. Array.find visits holes.
  for (const entry of configInputs) assertDraftRef(entry);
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
  for (const entry of draftInventory(record.parts?.files)) await checkDraftRef(root, entry);
  for (const entry of draftInventory(record.files)) await checkDraftRef(root, entry);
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

/**
 * The idle the Idle tracks panel edits (#104): the config's motion as written (shapes read by `idleSource`) and where
 * the inspected idle keys each track (`idleKeying`, read off the handoff rig's rig.json and motion.json).
 */
export async function idleStatus(inputs: Pick<ProducerInputs, 'configText' | 'rig'>): Promise<IdleStatus> {
  const read = async (name: string): Promise<unknown> => { try { return JSON.parse(await readFile(join(inputs.rig, name), 'utf8')); } catch { return null; } };
  return { source: idleSource(JSON.parse(inputs.configText)), keying: idleKeying(await read('rig.json'), await read('motion.json')) };
}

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
