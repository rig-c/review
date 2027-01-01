import { constants } from 'node:fs';
import { readFile, lstat, realpath } from 'node:fs/promises';
import { dirname, resolve, relative, sep, posix, join } from 'node:path';
import { type HandoffRecord, HANDOFF_DECLARATION, type Handoff, configNamedReferences,
  DIRECTORY_INPUT_RECEIPT, plateReceiptSpec, receiptSpec } from './handoff.ts';
import { safeFile } from './manifest-folder.ts';
import { within } from './state-dir.ts';
import { sha256 } from './retarget.ts';
import { RebuildError } from './rebuild-common.ts';
import { namedFile } from './rebuild-inputs-config.ts';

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

const changed = (path: string) => new RebuildError('REBUILD_INPUTS_CHANGED', `${path} changed since the review was opened; restart review`);

/** The loader retained canonical absolute paths, even for a parent config above a check package. */
async function checkDirectory(root: string, path: string, label: string): Promise<void> {
  try {
    if (within(root, path) && await realpath(path) === path && (await lstat(path)).isDirectory()) return;
  } catch { /* use the same refusal for missing and redirected inputs */ }
  throw changed(label);
}

async function handoffBytes(root: string, path: string, binding: HandoffRecord['config']): Promise<Buffer> {
  try {
    if (within(root, path) && await realpath(path) === path && (await lstat(path)).isFile()) {
      const bytes = await readFile(path, {flag: constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK});
      if (sha256(bytes) === binding.sha256) return bytes;
    }
  } catch { /* the bound file is no longer readable */ }
  throw changed(binding.path);
}

/** The handoff's config, parts and inspected rig, the config read and checked against the bytes the session is bound to. */
export async function producerInputs(handoff: Handoff | null, reason: string | null, starts?: readonly string[]): Promise<ProducerInputs> {
  if (!handoff) throw new RebuildError('MODELING_HANDOFF_MISSING', modelingHandoffMissing(reason).slice('MODELING_HANDOFF_MISSING: '.length));
  const gap = handoffGap(handoff);
  if (gap) throw new RebuildError('MODELING_INPUT_UNAVAILABLE', gap.slice('MODELING_INPUT_UNAVAILABLE: '.length));
  const bytes = await handoffBytes(handoff.root, handoff.config, handoff.record.config);
  const configHash = handoff.record.config.sha256;
  let configText: string;
  try { configText = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(bytes); }
  catch { throw changed(handoff.record.config.path); }
  await checkDirectory(handoff.root, handoff.parts!, handoff.record.parts ?? 'parts');
  await checkDirectory(handoff.root, handoff.rig!, handoff.record.rig ?? 'rig');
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
      await checkDirectory(handoff.root, lexical, receiptPath);
      const receipt = await handoffBytes(handoff.root, join(lexical, DIRECTORY_INPUT_RECEIPT), binding);
      const expectedSpec = plateReceiptSpec(partsRoot, `config ${ref.at}`);
      if (binding.spec !== expectedSpec || receiptSpec(receipt) !== expectedSpec) throw changed(receiptPath);
      continue;
    }
    const binding = handoff.record.files.find(file => file.path === recordedRel && file.directory === undefined);
    if (!binding) throw new RebuildError('MODELING_INPUT_UNAVAILABLE', `${ref.at} ${recordedRel}`);
    await handoffBytes(handoff.root, lexical, binding);
  }
  return { config: handoff.config, parts: handoff.parts!, rig: handoff.rig!, configText, configHash, handoff: handoff.record, ...(requirements ? { requirements } : {}) };
}
