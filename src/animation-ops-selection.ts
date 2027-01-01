export function groupSelectionsByTrack(selections: ReadonlyArray<{ track: number; key: number }>): Map<number, number[]> {
  const byTrack = new Map<number, number[]>();
  for (const sel of selections) {
    const arr = byTrack.get(sel.track) ?? [];
    if (arr.length === 0) byTrack.set(sel.track, arr);
    if (!arr.includes(sel.key)) arr.push(sel.key);
  }
  return byTrack;
}

export function orderedMoveKeys(
  indices: readonly number[],
  track: number,
  keys: readonly { t: number }[],
  targetTimes: ReadonlyMap<string, number>,
): number[] {
  return [...indices].sort((a, b) => {
    const shiftA = targetTimes.get(`${track}:${a}`)! - keys[a]!.t;
    return shiftA >= 0 ? b - a : a - b;
  });
}

export function orderedDeleteKeys(indices: readonly number[], keyCount: number, trackLabel: string): number[] {
  const keyIndices = [...indices].sort((a, b) => b - a);
  for (const k of keyIndices) {
    if (!Number.isInteger(k) || k < 0 || k >= keyCount) {
      throw new Error(
        `ANIMATION_KEY_OUT_OF_RANGE: ${trackLabel} key index ${k} out of [0, ${keyCount - 1}]`,
      );
    }
  }
  if (keyCount - keyIndices.length < 1) {
    throw new Error(
      `ANIMATION_TRACK_MIN_KEYS: ${trackLabel} cannot delete ${keyIndices.length} of ${keyCount} key(s); cannot delete the only key on a track`,
    );
  }
  return keyIndices;
}
