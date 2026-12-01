import { recordBlock, type AppliedBlock, type AppliedPatchPanel } from '../../src/applied-blocks.ts';
import type { PatchOp } from '../../src/config-patch.ts';

export const APPLIED_PATCH_PANELS: readonly AppliedPatchPanel[] = [
  'cuts',
  'cloth',
  'physics',
  'bones',
  'idle',
  'rig-fields',
];

/** The stage record's applied ops per block: the record's patch ops in the block it belongs to, none in the other. */
export function appliedBlockOps(record: unknown): Record<AppliedBlock, PatchOp[]> {
  const out: Record<AppliedBlock, PatchOp[]> = { cuts: [], cloth: [] };
  const block = recordBlock(record);
  if (!block) return out;
  const patch = (record as Record<string, unknown>).patch;
  const ops =
    typeof patch === 'object' && patch !== null && !Array.isArray(patch) && Array.isArray((patch as { ops?: unknown }).ops)
      ? ((patch as { ops: PatchOp[] }).ops)
      : [];
  out[block] = ops.map(o => ({ ...o }));
  return out;
}
