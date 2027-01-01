import { cleanMotionNumber } from './animation-ops-curves.ts';
import { resolveEditableTrack } from './animation-ops-gate.ts';
import { orderedDeleteKeys } from './animation-ops-selection.ts';

export function selectionMoveTargets(
  text: string,
  animation: string,
  tracks: readonly number[],
  byTrack: ReadonlyMap<number, number[]>,
  deltaTime: number,
): Map<string, number> {
  const targetTimes = new Map<string, number>();
  for (const track of tracks) {
    const { classification, keys } = resolveEditableTrack(text, animation, track);
    for (const key of byTrack.get(track)!) {
      const sourceKey = keys[key];
      if (!sourceKey) {
        throw new Error(
          `ANIMATION_KEY_OUT_OF_RANGE: animation "${animation}" track ${track} ("${classification.target}.${classification.property}") key index ${key} out of [0, ${keys.length - 1}]`,
        );
      }
      targetTimes.set(`${track}:${key}`, cleanMotionNumber(sourceKey.t + deltaTime));
    }
  }
  return targetTimes;
}

interface MoveHistoryEntry {
  op: { op: string; animation: string; track: number; key?: number };
  undoGroupId?: number;
  explicitGroup?: boolean;
}

/** Coalesce only when the trailing group covers the exact selection and undo context. */
export function matchingSelectionMove(
  history: readonly MoveHistoryEntry[],
  animation: string,
  targetTimes: ReadonlyMap<string, number>,
  activeGroupId: number | undefined,
): { start: number; groupId: number } | undefined {
  const last = history.at(-1);
  if (last?.undoGroupId === undefined) return;
  const groupId = last.undoGroupId;
  if (activeGroupId !== undefined ? groupId !== activeGroupId : last.explicitGroup) return;

  const matchedTargets = new Set<string>();
  let start = history.length;
  while (start > 0 && history[start - 1]!.undoGroupId === groupId) {
    const prev = history[start - 1]!.op;
    const target = `${prev.track}:${prev.key}`;
    if (prev.op !== 'set_key_time' || prev.animation !== animation ||
        !targetTimes.has(target) || matchedTargets.has(target)) return;
    matchedTargets.add(target);
    start--;
  }
  if (matchedTargets.size === targetTimes.size) return { start, groupId };
}

export function planSelectionDeletion(text: string, animation: string, byTrack: ReadonlyMap<number, number[]>) {
  const keysByTrack = new Map<number, number[]>();
  let totalSelected = 0;
  for (const track of [...byTrack.keys()].sort((a, b) => a - b)) {
    const { classification, keys } = resolveEditableTrack(text, animation, track);
    const trackLabel = `animation "${animation}" track ${track} ("${classification.target}.${classification.property}")`;
    const keyIndices = orderedDeleteKeys(byTrack.get(track)!, keys.length, trackLabel);
    keysByTrack.set(track, keyIndices);
    totalSelected += keyIndices.length;
  }
  return { keysByTrack, totalSelected };
}
