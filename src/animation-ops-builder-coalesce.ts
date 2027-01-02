import { applyAnimationOp, type AppliedAnimationOpsResult } from './animation-ops-apply.ts';
import { cleanMotionNumber, isMotionArray, isMotionNumber, type EasingTuple } from './animation-ops-curves.ts';
import { resolveEditableTrack } from './animation-ops-gate.ts';
import type { AnimationSourceOp } from './animation-ops-parse.ts';

export interface AnimationHistoryEntry {
  op: AnimationSourceOp;
  textBefore: string;
  undoGroupId?: number;
  explicitGroup?: boolean;
}

export function checkUndoGroup(groupId: number): void {
  if (!Number.isSafeInteger(groupId) || groupId <= 0) {
    throw new Error('ANIMATION_UNDO_GROUP_INVALID: expected a positive safe integer');
  }
}

export function checkSelectionIndices(selections: ReadonlyArray<{ track: number; key: number }>): void {
  for (let i = 0; i < selections.length; i++) {
    const entry = Object.hasOwn(selections, i) ? selections[i] : undefined;
    if (!entry || !Object.hasOwn(entry, 'key') || !Number.isInteger(entry.key) || entry.key < 0) {
      throw new Error(`ANIMATION_KEY_OUT_OF_RANGE: selection entry ${i} requires a non-negative integer key index`);
    }
    if (!Object.hasOwn(entry, 'track') || !Number.isInteger(entry.track) || entry.track < 0) {
      throw new Error(`ANIMATION_TRACK_OUT_OF_RANGE: selection entry ${i} requires a non-negative integer track index`);
    }
  }
}

export function nextAvailableUndoGroupId(
  candidate: number,
  activeUndoGroupId: number | undefined,
  history: readonly AnimationHistoryEntry[],
): number {
  let id = candidate;
  // Explicit groups may supply their own IDs. Skip any group still in use.
  while (id === activeUndoGroupId || history.some((entry) => entry.undoGroupId === id)) {
    id++;
  }
  checkUndoGroup(id);
  return id;
}

export function coalesceSetKeyValueOp(
  textBefore: string,
  prevOp: Extract<AnimationSourceOp, { op: 'set_key_value' }>,
  nextOp: Extract<AnimationSourceOp, { op: 'set_key_value' }>,
  hasTurnDial?: boolean,
): Extract<AnimationSourceOp, { op: 'set_key_value' }> {
  if (nextOp.channel === undefined || prevOp.channel === nextOp.channel) {
    return nextOp;
  }
  const { classification, keys } = resolveEditableTrack(
    textBefore,
    nextOp.animation,
    nextOp.track,
    hasTurnDial,
  );
  const channels = classification.channels;
  const baseKey = Object.hasOwn(keys, nextOp.key) ? keys[nextOp.key] : undefined;
  if (!baseKey) return nextOp;
  if (
    !Number.isInteger(nextOp.channel) ||
    nextOp.channel < 0 ||
    nextOp.channel >= channels ||
    !isMotionNumber(nextOp.value)
  ) {
    return nextOp;
  }
  // The previous edit already passed Apply. Preserve its exact inputs so replay
  // can distinguish an unchanged authored channel from a computed value.
  const merged = typeof prevOp.value === 'number' ? [...baseKey.v] : [...prevOp.value];
  if (prevOp.channel !== undefined && typeof prevOp.value === 'number') {
    merged[prevOp.channel] = prevOp.value;
  }
  merged[nextOp.channel] = nextOp.value;
  return {
    op: 'set_key_value',
    animation: nextOp.animation,
    track: nextOp.track,
    key: nextOp.key,
    value: merged,
  };
}

export function tryCoalesceInsertValueOp(
  currentText: string,
  baseText: string,
  fallbackEasings: Readonly<Record<string, EasingTuple>> | undefined,
  replayFrom: string,
  insertOp: Extract<AnimationSourceOp, { op: 'insert_key' }>,
  valueOp: Extract<AnimationSourceOp, { op: 'set_key_value' }>,
  hasTurnDial?: boolean,
): { op: Extract<AnimationSourceOp, { op: 'insert_key' }>; result: AppliedAnimationOpsResult } | undefined {
  const { classification, keys } = resolveEditableTrack(
    currentText,
    valueOp.animation,
    valueOp.track,
    hasTurnDial,
  );
  const targetKey = Object.hasOwn(keys, valueOp.key) ? keys[valueOp.key] : undefined;
  // A plain stage insertion captures the final pose as one insert. An
  // explicitly authored cubic needs a separate value op to translate
  // its handles and preserve that translation on replay.
  if (
    !targetKey ||
    targetKey.t !== cleanMotionNumber(insertOp.time) ||
    Array.isArray(targetKey.curve)
  ) {
    return undefined;
  }
  const channels = classification.channels;
  const nextValues = [...insertOp.value];
  if (valueOp.channel !== undefined) {
    if (
      !Number.isInteger(valueOp.channel) ||
      valueOp.channel < 0 ||
      valueOp.channel >= channels ||
      !isMotionNumber(valueOp.value)
    ) {
      throw new Error(
        `ANIMATION_VALUE_INVALID: expected finite number for channel ${String(valueOp.channel)}`,
      );
    }
    nextValues[valueOp.channel] = valueOp.value;
  } else if (isMotionArray(valueOp.value) && valueOp.value.length === channels) {
    for (let c = 0; c < channels; c++) {
      nextValues[c] = valueOp.value[c]!;
    }
  } else {
    throw new Error(
      `ANIMATION_VALUE_INVALID: expected array of ${channels} finite number(s)`,
    );
  }
  const coalescedInsert: Extract<AnimationSourceOp, { op: 'insert_key' }> = {
    ...insertOp,
    value: nextValues,
  };
  const result = applyAnimationOp(
    replayFrom,
    coalescedInsert,
    baseText,
    fallbackEasings,
    hasTurnDial,
  );
  return { op: coalescedInsert, result };
}
