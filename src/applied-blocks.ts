/**
 * #172: what the Cuts and Cloth blocks mark as applied, derived from the stage's current applied record — the same
 * record the draft keeps and feedback carries as `context.applied`. After an undo that record is the predecessor's (or
 * none on the inspected build), so a reverted Apply's ops are never marked.
 *
 * The rule: a patch record (`rig-review-applied/2`) belongs to the Cloth block when its op is `cloth` (the server runs
 * a patch whose every op is under `/cloth` as `propose --cloth --write-config`) and to the Cuts block when its op is
 * `build` (a cut, patch, limb or joint edit is read by assemble, so it runs `rig-parts build`). Any other record — a
 * physics or bones `rig` patch, a remesh, a regions, delta or retarget record, or none — marks nothing in either block.
 * A pending op is applied when the block's applied ops hold an op with the same op, path, value and name.
 */

import {
  APPLIED_ANIMATION_SCHEMA,
  APPLIED_DELTA_SCHEMA,
  APPLIED_PATCH_SCHEMA,
  APPLIED_REGIONS_SCHEMA,
  APPLIED_RETARGET_SCHEMA,
} from './applied-context.ts';
import type { PatchOp } from './config-patch.ts';
import { isPlainObject } from './value-checks.ts';
import { hasOperations, patchOpPanel, type AppliedPatchPanel } from './applied-patch-panels.ts';
import {
  describePatch, refuseDropStatement, summarizeList, REBUILD_PANEL_KINDS, type RebuildHandoffContext, type RebuildPanelKind,
} from './applied-record-description.ts';

export { APPLIED_REGIONS_SCHEMA } from './applied-context.ts';
export { itemApplied, opKey, type AppliedPatchPanel } from './applied-patch-panels.ts';
export { REBUILD_PANEL_KINDS, type RebuildHandoffContext, type RebuildPanelKind } from './applied-record-description.ts';

export type AppliedBlock = 'cuts' | 'cloth';
const APPLIED_BLOCKS: readonly AppliedBlock[] = ['cuts', 'cloth'];

/** The record op each block owns. */
const BLOCK_OP: Record<AppliedBlock, string> = { cuts: 'build', cloth: 'cloth' };

/** The block a record belongs to, or null when it marks nothing in the Cuts or Cloth block. */
export function recordBlock(record: unknown): AppliedBlock | null {
  if (!isPlainObject(record) || record.schema !== APPLIED_PATCH_SCHEMA) return null;
  return APPLIED_BLOCKS.find(b => record.op === BLOCK_OP[b]) ?? null;
}

/**
 * #250: the stage record's applied ops across all six patch-producing panels (`cuts`, `cloth`, `physics`, `bones`,
 * `idle`, `rig-fields`). When another panel's Apply replaces the stage record, superseded panels receive `[]` so their
 * items stop reading as `applied` while keeping their in-panel edits intact.
 */
export function appliedPanelOps(record: unknown): Record<AppliedPatchPanel, PatchOp[]> {
  const out: Record<AppliedPatchPanel, PatchOp[]> = {
    cuts: [],
    cloth: [],
    physics: [],
    bones: [],
    idle: [],
    'rig-fields': [],
  };
  if (!isPlainObject(record) || record.schema !== APPLIED_PATCH_SCHEMA) return out;
  const patch = record.patch;
  const ops = isPlainObject(patch) && Array.isArray(patch.ops) ? (patch.ops as PatchOp[]) : [];
  if (!hasOperations(ops)) return out;
  for (const op of ops) {
    const panel = patchOpPanel(record.op, op);
    if (panel && panel !== 'mesh') out[panel].push({ ...op });
  }
  return out;
}

/** The stage's identity for a readout: the applied record's build id, or null on the inspected build. */
const stageId = (record: unknown): string | null =>
  isPlainObject(record) && typeof record.buildId === 'string' ? record.buildId : null;

/**
 * #186: the blocks whose result readout goes stale when the stage changes from `previous` to `next` — every block the
 * new stage record does not belong to (a Cuts readout after a Cloth Apply, both after a Reset or another kind of Apply).
 * Nothing while the stage is unchanged, so a refused Apply's readout stays; the owning block shows its own new job.
 */
export function staleReadouts(previous: unknown, next: unknown): AppliedBlock[] {
  if (stageId(previous) === stageId(next)) return [];
  const owner = recordBlock(next);
  return APPLIED_BLOCKS.filter(b => b !== owner);
}

export interface AppliedStageOwner {
  panel: RebuildPanelKind;
  part?: string;
  summary: string;
}

/**
 * #250: derives the owning panel and plain-words summary for the stage's current applied record.
 * Returns `null` when nothing is applied (`null` / `undefined`). Refuses by name (`APPLIED_DROP_STATEMENT_UNAVAILABLE`)
 * when the record has an unknown schema or lacks the fields needed to state what will be dropped.
 */
export function describeAppliedRecord(
  record: unknown,
  handoff?: RebuildHandoffContext | null,
): AppliedStageOwner | null {
  if (record === null || record === undefined) return null;
  if (!isPlainObject(record) || typeof record.schema !== 'string') {
    return refuseDropStatement('stage record is not a schema-tagged object');
  }
  const schema = record.schema;
  if (schema === APPLIED_REGIONS_SCHEMA) {
    const part = typeof record.part === 'string' && record.part.trim() ? record.part.trim() : null;
    if (!part) return refuseDropStatement(`${APPLIED_REGIONS_SCHEMA} is missing part`);
    if (isPlainObject(record.bust)) {
      return { panel: 'chest', part, summary: `Chest landmarks on ${part}` };
    }
    const regions = Array.isArray(record.regions) ? record.regions : null;
    if (!regions || !regions.length) {
      return refuseDropStatement(`${APPLIED_REGIONS_SCHEMA} has neither bust landmarks nor regions`);
    }
    const names = regions
      .map(r => (isPlainObject(r) && typeof r.name === 'string' && r.name.trim() ? r.name.trim() : null))
      .filter((n): n is string => n !== null);
    if (!names.length) return refuseDropStatement(`${APPLIED_REGIONS_SCHEMA} regions have no names`);
    return { panel: 'chest', part, summary: `Chest regions on ${part} (${summarizeList(names, 3)})` };
  }

  if (schema === APPLIED_PATCH_SCHEMA) return describePatch(schema, record, handoff);

  if (schema === APPLIED_DELTA_SCHEMA) {
    const part = typeof record.part === 'string' && record.part.trim() ? record.part.trim() : null;
    const delta = isPlainObject(record.delta) ? record.delta : null;
    const ops = delta && Array.isArray(delta.ops) ? delta.ops : null;
    if (!part || !ops || !hasOperations(ops)) {
      return refuseDropStatement(`${APPLIED_DELTA_SCHEMA} is missing part or delta ops`);
    }
    return {
      panel: 'mesh-edit',
      part,
      summary: `Edit mesh on ${part} (${ops.length} ${ops.length === 1 ? 'op' : 'ops'})`,
    };
  }

  if (schema === APPLIED_RETARGET_SCHEMA) {
    const motion = isPlainObject(record.motion) ? record.motion : null;
    const retarget = isPlainObject(record.retarget) ? record.retarget : null;
    const flags = retarget && isPlainObject(retarget.flags) ? retarget.flags : null;
    const seq = retarget && isPlainObject(retarget.sequence) ? retarget.sequence : null;
    const animation =
      (typeof motion?.animation === 'string' && motion.animation.trim()) ||
      (typeof flags?.animation === 'string' && flags.animation.trim()) ||
      null;
    const reference = typeof seq?.reference === 'string' && seq.reference.trim() ? seq.reference.trim() : null;
    if (!animation || !reference) {
      return refuseDropStatement(`${APPLIED_RETARGET_SCHEMA} is missing animation or sequence reference`);
    }
    return { panel: 'retarget', summary: `Retarget ${animation} from ${reference}` };
  }

  if (schema === APPLIED_ANIMATION_SCHEMA) {
    const ops = Array.isArray(record.ops) ? record.ops : null;
    if (!ops || !hasOperations(ops)) return refuseDropStatement(`${APPLIED_ANIMATION_SCHEMA} has no ops`);
    let parsedMotion: Record<string, unknown> | null = null;
    if (typeof handoff?.animations?.text === 'string' && handoff.animations.text.trim()) {
      try {
        const doc = JSON.parse(handoff.animations.text);
        if (isPlainObject(doc) && isPlainObject(doc.animations)) parsedMotion = doc.animations;
      } catch {
        parsedMotion = null;
      }
    }
    const items = ops.map((raw, i) => {
      if (!isPlainObject(raw) || typeof raw.op !== 'string' || typeof raw.animation !== 'string' || !raw.animation.trim()) {
        return refuseDropStatement(`${APPLIED_ANIMATION_SCHEMA} ops[${i}] is missing op or animation`);
      }
      const animName = raw.animation.trim();
      let bone = typeof raw.bone === 'string' && raw.bone.trim() ? raw.bone.trim() : '';
      if (!bone && typeof raw.track === 'number' && parsedMotion) {
        const animObj = Object.hasOwn(parsedMotion, animName) ? parsedMotion[animName] : undefined;
        const tracks = isPlainObject(animObj) && Array.isArray(animObj.tracks) ? animObj.tracks : null;
        const tr = tracks?.[raw.track];
        if (isPlainObject(tr) && typeof tr.bone === 'string' && tr.bone.trim()) bone = tr.bone.trim();
      }
      return `${raw.op} ${animName}${bone ? ` ${bone}` : ''}`;
    });
    return { panel: 'animation', summary: `Animation ${summarizeList(items)}` };
  }

  return refuseDropStatement(`unknown stage record schema ${JSON.stringify(schema)}`);
}

/**
 * #250: plain-words statement shown beside `panel`'s Apply button before the click when the stage carries an applied
 * edit from another panel (or another part on a per-part panel). Empty string when nothing will be dropped (including
 * `panel`'s own second Apply). Refuses by name (`APPLIED_DROP_STATEMENT_UNAVAILABLE`) when the stage record cannot
 * derive a statement.
 */
export function dropNoticeForPanel(
  record: unknown,
  panel: RebuildPanelKind,
  options?: { part?: string | null; handoff?: RebuildHandoffContext | null },
): string {
  if (!REBUILD_PANEL_KINDS.includes(panel)) {
    return refuseDropStatement(`unknown panel kind ${JSON.stringify(panel)}`);
  }
  const owner = describeAppliedRecord(record, options?.handoff);
  if (!owner) return '';
  if (owner.panel === panel) {
    const targetPart = typeof options?.part === 'string' && options.part.trim() ? options.part.trim() : null;
    if (!targetPart || !owner.part || targetPart === owner.part) return '';
  }
  return `This rebuild starts from the handoff and drops: ${owner.summary}`;
}

export interface PanelStatusSnapshot {
  text: string;
  part?: string | null;
}

export interface RestoredPanelOutcome {
  panel: RebuildPanelKind;
  part?: string;
  text: string;
}

/**
 * #250: whether `text` on `panel`'s status line claims an applied scratch build as the current stage state.
 * In-panel preview lines (such as Animation's `Applied <op> on <anim> track <i > (<n> pending op(s), preview active).`)
 * are not applied-build outcome lines and return false.
 */
export function isAppliedOutcomeStatus(panel: RebuildPanelKind, text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  switch (panel) {
    case 'chest':
      return (
        (trimmed.startsWith('Applied ') &&
          trimmed.includes(' with ') &&
          trimmed.includes('Reset returns to the inspected build')) ||
        trimmed.startsWith('Applied patch ')
      );
    case 'mesh-edit':
      return trimmed.startsWith('Applied mesh edit ');
    case 'mesh':
      return trimmed.startsWith('Remeshed ') || trimmed.startsWith('Applied patch ');
    case 'bones':
    case 'rig-fields':
    case 'cuts':
    case 'cloth':
    case 'physics':
    case 'idle':
      return trimmed.startsWith('Applied patch ');
    case 'retarget':
      return trimmed.startsWith('Retargeted ');
    case 'animation':
      return (
        /^Applied [0-9a-f]{6,}…/.test(trimmed) ||
        (trimmed.startsWith('Applied ') &&
          trimmed.includes(' with ') &&
          trimmed.includes('Reset returns to the inspected build'))
      );
  }
}

/**
 * #250: return `{ panel, part? }` for the stage's applied record, or `null` when no known applied record is on the stage.
 */
export function appliedBuildOwner(record: unknown): { panel: RebuildPanelKind; part?: string } | null {
  try {
    const d = describeAppliedRecord(record);
    return d ? { panel: d.panel, ...(d.part ? { part: d.part } : {}) } : null;
  } catch {
    return null;
  }
}

/**
 * #250: reconcile every panel's status line against the record currently on the stage (`record`) and an optional
 * restored build outcome (`restored`, supplied when Undo returns to an earlier applied build). Any non-owning panel
 * whose status line still claims an applied build is cleared (`''`); non-applied status text (pre-checks, preview notes,
 * errors) stays untouched; when Undo restores `panel`'s build, `restored.text` is restored onto `panel`.
 */
export function reconcilePanelStatuses(
  current: Partial<Record<RebuildPanelKind, string | PanelStatusSnapshot>>,
  record: unknown,
  restored?: RestoredPanelOutcome | null,
): Record<RebuildPanelKind, string> {
  const owner = appliedBuildOwner(record);
  const out = {} as Record<RebuildPanelKind, string>;
  for (const panel of REBUILD_PANEL_KINDS) {
    const entry = Object.hasOwn(current, panel) ? current[panel] : undefined;
    const text = typeof entry === 'string' ? entry : (entry?.text ?? '');
    const currentPart =
      typeof entry === 'object' && entry !== null && typeof entry.part === 'string' && entry.part.trim()
        ? entry.part.trim()
        : undefined;
    const ownsStage =
      owner !== null &&
      owner.panel === panel &&
      (owner.part === undefined || currentPart === undefined || owner.part === currentPart);
    if (ownsStage) {
      if (
        restored &&
        restored.panel === panel &&
        (restored.part === undefined || owner.part === undefined || restored.part === owner.part) &&
        (restored.part === undefined || currentPart === undefined || restored.part === currentPart)
      ) {
        out[panel] = restored.text;
      } else {
        out[panel] = text;
      }
    } else {
      out[panel] = isAppliedOutcomeStatus(panel, text) ? '' : text;
    }
  }
  return out;
}
