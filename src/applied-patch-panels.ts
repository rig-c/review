import { parsePointer, type PatchOp } from './config-patch.ts';
import { isPlainObject, snapshotData } from './value-checks.ts';

export type AppliedPatchPanel = 'cuts' | 'cloth' | 'physics' | 'bones' | 'idle' | 'rig-fields';

/** One op's identity for the applied mark: op, path, value and name. */
export const opKey = (o: PatchOp): string => JSON.stringify([o.op, o.path, o.value ?? null, o.name ?? null]);

/** Which patch panel a single `ConfigPatch` operation belongs to, or null when the pointer is outside every known panel. */
export function patchOpPanel(recordOp: unknown, op: PatchOp): AppliedPatchPanel | 'mesh' | null {
  if (!isPlainObject(op) || typeof op.path !== 'string') return null;
  let tokens: string[];
  try {
    tokens = parsePointer(op.path);
  } catch {
    return null;
  }
  if (!tokens.length) return null;
  if (recordOp === 'cloth') return tokens[0] === 'cloth' ? 'cloth' : null;
  if (recordOp === 'build') {
    return tokens[0] === 'assemble' || tokens[0] === 'limbs' || tokens[0] === 'joints' ? 'cuts' : null;
  }
  if (recordOp === 'remesh') return tokens[0] === 'meshes' && typeof tokens[1] === 'string' && tokens[1].length > 0 ? 'mesh' : null;
  if (recordOp === 'rig' || recordOp === 'retune' || recordOp === undefined) {
    if (tokens[0] === 'constraints') return 'physics';
    if (tokens[0] === 'bones' && (tokens[2] === 'at' || tokens[2] === 'points' || tokens[2] === 'tip')) return 'bones';
    if (tokens[0] === 'motion' && (tokens[1] === 'tracks' || (tokens[1] === 'blink' && tokens[2] !== 'still'))) return 'idle';
    if (
      tokens[0] === 'regions' ||
      tokens[0] === 'stops' ||
      tokens[0] === 'turn' ||
      (tokens[0] === 'motion' && tokens[1] === 'blink' && tokens[2] === 'still') ||
      (tokens[0] === 'bones' && (tokens[2] === 'inherit' || tokens[2] === 'link_inherit'))
    ) {
      return 'rig-fields';
    }
  }
  return null;
}

export function hasOperations(ops: readonly unknown[]): boolean {
  if (!ops.length) return false;
  for (let i = 0; i < ops.length; i++) {
    if (!Object.hasOwn(ops, i) || !isPlainObject(ops[i])) return false;
  }
  return true;
}

/** Whether a pending item (the ops it sends) is applied: it sends at least one op and every one is in `applied`. */
export function itemApplied(itemOps: readonly PatchOp[], applied: readonly PatchOp[]): boolean {
  if (!hasOperations(itemOps) || !hasOperations(applied)) return false;
  // JSON.stringify would otherwise make non-finite numbers and holes indistinguishable from null.
  try {
    for (const ops of [itemOps, applied]) {
      for (const op of ops) if (op.op !== 'remove') snapshotData(op.value);
    }
  } catch { return false; }
  const keys = new Set(applied.map(opKey));
  return itemOps.every(o => keys.has(opKey(o)));
}
