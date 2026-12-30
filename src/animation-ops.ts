import { applyAnimationOp, type AppliedAnimationOpsResult } from './animation-ops-apply.ts';
import { cleanMotionNumber, isMotionArray, isMotionNumber, type EasingTuple } from './animation-ops-curves.ts';
import { resolveEditableTrack } from './animation-ops-gate.ts';
import type { AnimationSourceOp } from './animation-ops-parse.ts';

export { applyAnimationOp, type AppliedAnimationOpsResult } from './animation-ops-apply.ts';
export {
  cleanMotionNumber,
  compiledKeyTime,
  retimeCurveX,
  seedCubicCurve,
  translateCurveY,
  type EasingTuple,
} from './animation-ops-curves.ts';
export type { SpanReplacement } from './animation-ops-format.ts';
export {
  MOTION_SPEC_VERSION,
  checkAnimationEditGate,
  classifyAnimationTracks,
  findBoneConstraint,
  type AnimationEditGate,
  type BoneConstraintInfo,
  type TrackClassification,
} from './animation-ops-gate.ts';
export {
  draftTrackToInspectionTrack,
  overlayDraftOnInspection,
} from './animation-ops-overlay.ts';
export { animationOpsText, parseAnimationSourceOp, type AnimationSourceOp } from './animation-ops-parse.ts';
export { jsonValueSpan, type JsonSpan } from './animation-ops-spans.ts';

export const MAX_ANIMATION_OPS = 200;

function coalesceSetKeyValueOp(
  textBefore: string,
  prevOp: Extract<AnimationSourceOp, { op: 'set_key_value' }>,
  nextOp: Extract<AnimationSourceOp, { op: 'set_key_value' }>,
): Extract<AnimationSourceOp, { op: 'set_key_value' }> {
  if (nextOp.channel === undefined || prevOp.channel === nextOp.channel) {
    return nextOp;
  }
  const { classification, keys } = resolveEditableTrack(
    textBefore,
    nextOp.animation,
    nextOp.track,
  );
  const channels = classification.channels;
  const baseKey = keys[nextOp.key];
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

function groupSelectionsByTrack(selections: ReadonlyArray<{ track: number; key: number }>): Map<number, number[]> {
  const byTrack = new Map<number, number[]>();
  for (const sel of selections) {
    const arr = byTrack.get(sel.track) ?? [];
    if (arr.length === 0) byTrack.set(sel.track, arr);
    if (!arr.includes(sel.key)) arr.push(sel.key);
  }
  return byTrack;
}

/**
 * Stateful builder over an immutable base `animations_from` text.
 * Supports applying, coalescing, undoing, and reverting edits while guaranteeing
 * that reverting all ops yields the exact original bytes.
 */
export class AnimationOpBuilder {
  readonly baseText: string;
  readonly fallbackEasings?: Readonly<Record<string, EasingTuple>>;
  private currentText: string;
  private readonly history: Array<{
    op: AnimationSourceOp;
    textBefore: string;
    undoGroupId?: number;
    explicitGroup?: boolean;
  }> = [];
  private nextUndoGroupId = 1;
  private activeUndoGroupId: number | undefined = undefined;
  private explicitGroupDepth = 0;

  constructor(baseText: string, fallbackEasings?: Readonly<Record<string, EasingTuple>>) {
    this.baseText = baseText;
    this.fallbackEasings = fallbackEasings;
    this.currentText = baseText;
  }

  get text(): string {
    return this.currentText;
  }

  get ops(): readonly AnimationSourceOp[] {
    return structuredClone(this.history.map((h) => h.op));
  }

  get dirty(): boolean {
    return this.currentText !== this.baseText;
  }

  beginUndoGroup(): number {
    return this.nextUndoGroupId++;
  }

  /** Roll back this synchronous batch on refusal, including any replaced history entries. */
  withUndoGroup<T>(groupId: number, fn: () => T): T {
    const savedText = this.currentText;
    const savedHistory = this.history.slice();
    this.explicitGroupDepth++;
    try {
      return this.withInternalUndoGroup(groupId, fn);
    } catch (err) {
      this.currentText = savedText;
      this.history.splice(0, this.history.length, ...savedHistory);
      throw err;
    } finally {
      this.explicitGroupDepth--;
    }
  }

  private withInternalUndoGroup<T>(groupId: number, fn: () => T): T {
    const prev = this.activeUndoGroupId;
    this.activeUndoGroupId = groupId;
    try {
      return fn();
    } finally {
      this.activeUndoGroupId = prev;
    }
  }

  unwindUndoGroup(groupId: number): void {
    let earliestTextBefore: string | undefined;
    while (
      this.history.length > 0 &&
      this.history.at(-1)!.undoGroupId === groupId
    ) {
      earliestTextBefore = this.history.pop()!.textBefore;
    }
    if (earliestTextBefore !== undefined) {
      this.currentText = earliestTextBefore;
    }
  }

  apply(input: AnimationSourceOp, hasTurnDial?: boolean): AppliedAnimationOpsResult {
    // Own the exact operation used for replay, including value and curve arrays.
    const op = structuredClone(input);
    const last = this.history.at(-1);

    // Coalesce a set_key_value into a trailing insert_key on the same (animation, track)
    // only within the same explicit undo group (e.g. stage bone drag on an unkeyed frame).
    if (
      last !== undefined &&
      this.activeUndoGroupId !== undefined &&
      last.undoGroupId === this.activeUndoGroupId &&
      last.op.op === 'insert_key' &&
      op.op === 'set_key_value' &&
      last.op.animation === op.animation &&
      last.op.track === op.track
    ) {
      const { classification, keys } = resolveEditableTrack(
        this.currentText,
        op.animation,
        op.track,
        hasTurnDial,
      );
      const targetKey = keys[op.key];
      // A plain stage insertion captures the final pose as one insert. An
      // explicitly authored cubic needs a separate value op to translate
      // its handles and preserve that translation on replay.
      if (
        targetKey && targetKey.t === cleanMotionNumber(last.op.time) &&
        !Array.isArray(targetKey.curve)
      ) {
        const channels = classification.channels;
        const nextValues = [...last.op.value];
        if (op.channel !== undefined) {
          if (
            !Number.isInteger(op.channel) ||
            op.channel < 0 ||
            op.channel >= channels ||
            !isMotionNumber(op.value)
          ) {
            throw new Error(
              `ANIMATION_VALUE_INVALID: expected finite number for channel ${String(op.channel)}`,
            );
          }
          nextValues[op.channel] = op.value;
        } else if (isMotionArray(op.value) && op.value.length === channels) {
          for (let c = 0; c < channels; c++) {
            nextValues[c] = op.value[c]!;
          }
        } else {
          throw new Error(
            `ANIMATION_VALUE_INVALID: expected array of ${channels} finite number(s)`,
          );
        }
        const replayFrom = last.textBefore;
        const coalescedInsert: AnimationSourceOp = {
          ...last.op,
          value: nextValues,
        };
        const res = applyAnimationOp(
          replayFrom,
          coalescedInsert,
          this.baseText,
          this.fallbackEasings,
          hasTurnDial,
        );
        this.history.pop();
        this.history.push({
          op: coalescedInsert,
          textBefore: replayFrom,
          undoGroupId: this.activeUndoGroupId,
          explicitGroup: this.explicitGroupDepth > 0,
        });
        this.currentText = res.text;
        return res;
      }
    }

    const sameKeyTarget =
      last !== undefined &&
      last.undoGroupId === this.activeUndoGroupId &&
      last.op.animation === op.animation &&
      last.op.track === op.track &&
      'key' in last.op &&
      'key' in op &&
      last.op.key === op.key;

    if (
      sameKeyTarget &&
      ((op.op === 'set_key_time' && last.op.op === 'set_key_time') ||
        (op.op === 'set_key_value' && last.op.op === 'set_key_value') ||
        ((op.op === 'set_key_curve' || op.op === 'set_key_ease') &&
          (last.op.op === 'set_key_curve' || last.op.op === 'set_key_ease')))
    ) {
      const replayFrom = last.textBefore;
      const coalescedOp =
        op.op === 'set_key_value' && last.op.op === 'set_key_value'
          ? coalesceSetKeyValueOp(replayFrom, last.op, op)
          : op;
      const res = applyAnimationOp(replayFrom, coalescedOp, this.baseText, this.fallbackEasings, hasTurnDial);
      this.history.pop();
      if (res.text === replayFrom) {
        this.currentText = replayFrom;
        return { text: replayFrom, changedSpans: [] };
      }
      this.history.push({
        op: coalescedOp,
        textBefore: replayFrom,
        undoGroupId: this.activeUndoGroupId,
        explicitGroup: this.explicitGroupDepth > 0,
      });
      this.currentText = res.text;
      return res;
    }

    const res = applyAnimationOp(this.currentText, op, this.baseText, this.fallbackEasings, hasTurnDial);
    if (res.text === this.currentText) {
      return { text: this.currentText, changedSpans: [] };
    }
    if (this.history.length >= MAX_ANIMATION_OPS) {
      throw new Error(
        `ANIMATION_OPS_TOO_MANY: animation "${op.animation}" track ${op.track} operation "${op.op}" exceeds MAX_ANIMATION_OPS (${MAX_ANIMATION_OPS})`,
      );
    }
    this.history.push({
      op,
      textBefore: this.currentText,
      undoGroupId: this.activeUndoGroupId,
      explicitGroup: this.explicitGroupDepth > 0,
    });
    this.currentText = res.text;
    return res;
  }

  /**
   * Move a selection of `(track, key)` pairs in `animation` by `deltaTime` seconds
   * atomically as a single undo group. When `deltaTime > 0`, keys on the same track are moved
   * from right to left so an earlier key does not collide with its not-yet-moved right neighbor;
   * when `deltaTime < 0`, from left to right. Refuses with `ANIMATION_OPS_TOO_MANY` (restoring
   * the builder's prior state) if the move would exceed `MAX_ANIMATION_OPS`.
   */
  moveSelection(
    animation: string,
    selections: ReadonlyArray<{ track: number; key: number }>,
    deltaTime: number,
  ): AppliedAnimationOpsResult {
    if (!Number.isFinite(deltaTime)) {
      throw new Error(`ANIMATION_KEY_TIME_INVALID: animation "${animation}" deltaTime must be finite, got ${String(deltaTime)}`);
    }
    if (selections.length === 0 || deltaTime === 0) {
      return { text: this.currentText, changedSpans: [] };
    }
    const byTrack = groupSelectionsByTrack(selections);
    const totalSelected = [...byTrack.values()].reduce((acc, a) => acc + a.length, 0);
    if (totalSelected > MAX_ANIMATION_OPS) {
      throw new Error(
        `ANIMATION_OPS_TOO_MANY: animation "${animation}" selection move of ${totalSelected} keys exceeds MAX_ANIMATION_OPS (${MAX_ANIMATION_OPS})`,
      );
    }
    const savedText = this.currentText;
    const savedHistory = this.history.map((h) => ({ ...h }));
    const changedSpans: { start: number; end: number }[] = [];
    try {
      const sortedTracks = [...byTrack.keys()].sort((a, b) => a - b);
      const targetTimes = new Map<string, number>();
      for (const track of sortedTracks) {
        const { classification, keys } = resolveEditableTrack(this.currentText, animation, track);
        for (const key of byTrack.get(track)!) {
          const k = keys[key];
          if (!k) {
            throw new Error(
              `ANIMATION_KEY_OUT_OF_RANGE: animation "${animation}" track ${track} ("${classification.target}.${classification.property}") key index ${key} out of [0, ${keys.length - 1}]`,
            );
          }
          targetTimes.set(`${track}:${key}`, cleanMotionNumber(k.t + deltaTime));
        }
      }

      // Coalesce with a trailing batch of set_key_time ops on the exact same selection and undo context
      const last = this.history.at(-1);
      let suffixStart = this.history.length;
      let existingGroupId: number | undefined;
      const canTryCoalesce =
        last !== undefined &&
        last.undoGroupId !== undefined &&
        (this.activeUndoGroupId !== undefined
          ? last.undoGroupId === this.activeUndoGroupId
          : !last.explicitGroup);
      if (canTryCoalesce) {
        const candidateGroupId = last.undoGroupId!;
        const matchedTargets = new Set<string>();
        let candidateStart = this.history.length;
        let validBatch = true;
        while (
          candidateStart > 0 &&
          this.history[candidateStart - 1]!.undoGroupId === candidateGroupId
        ) {
          const prev = this.history[candidateStart - 1]!.op;
          const targetKey = `${prev.track}:${'key' in prev ? prev.key : -1}`;
          if (
            prev.op === 'set_key_time' &&
            prev.animation === animation &&
            targetTimes.has(targetKey) &&
            !matchedTargets.has(targetKey)
          ) {
            matchedTargets.add(targetKey);
            candidateStart--;
          } else {
            validBatch = false;
            break;
          }
        }
        if (validBatch && matchedTargets.size === targetTimes.size) {
          suffixStart = candidateStart;
          existingGroupId = candidateGroupId;
        }
      }
      if (suffixStart < this.history.length) {
        this.currentText = this.history[suffixStart]!.textBefore;
        this.history.length = suffixStart;
      }
      if (this.history.length + totalSelected > MAX_ANIMATION_OPS) {
        throw new Error(
          `ANIMATION_OPS_TOO_MANY: animation "${animation}" selection move of ${totalSelected} keys with ${this.history.length} pending op(s) exceeds MAX_ANIMATION_OPS (${MAX_ANIMATION_OPS})`,
        );
      }

      const groupId = this.activeUndoGroupId ?? existingGroupId ?? this.beginUndoGroup();
      this.withInternalUndoGroup(groupId, () => {
        for (const track of sortedTracks) {
          const { keys } = resolveEditableTrack(this.currentText, animation, track);
          const keyIndices = [...byTrack.get(track)!].sort((a, b) => {
            const shiftA = targetTimes.get(`${track}:${a}`)! - keys[a]!.t;
            return shiftA >= 0 ? b - a : a - b;
          });
          for (const key of keyIndices) {
            const res = this.apply({
              op: 'set_key_time',
              animation,
              track,
              key,
              time: targetTimes.get(`${track}:${key}`)!,
            });
            changedSpans.push(...res.changedSpans);
          }
        }
      });
      return { text: this.currentText, changedSpans };
    } catch (err) {
      this.currentText = savedText;
      this.history.length = 0;
      this.history.push(...savedHistory);
      throw err;
    }
  }

  /**
   * Delete a selection of `(track, key)` pairs in `animation` atomically as a single undo group.
   * Keys on the same track are deleted in descending index order so earlier indices remain stable.
   * Refuses with `ANIMATION_TRACK_MIN_KEYS` if any track would be left with `< 1` key, and
   * `ANIMATION_OPS_TOO_MANY` if the total pending ops would exceed `MAX_ANIMATION_OPS`.
   */
  deleteSelection(
    animation: string,
    selections: ReadonlyArray<{ track: number; key: number }>,
  ): AppliedAnimationOpsResult {
    if (selections.length === 0) {
      return { text: this.currentText, changedSpans: [] };
    }
    const byTrack = groupSelectionsByTrack(selections);
    const sortedTracks = [...byTrack.keys()].sort((a, b) => a - b);
    let totalSelected = 0;
    for (const track of sortedTracks) {
      const { classification, keys } = resolveEditableTrack(this.currentText, animation, track);
      const trackLabel = `animation "${animation}" track ${track} ("${classification.target}.${classification.property}")`;
      const keyIndices = [...byTrack.get(track)!].sort((a, b) => b - a);
      for (const k of keyIndices) {
        if (!Number.isInteger(k) || k < 0 || k >= keys.length) {
          throw new Error(
            `ANIMATION_KEY_OUT_OF_RANGE: ${trackLabel} key index ${k} out of [0, ${keys.length - 1}]`,
          );
        }
      }
      if (keys.length - keyIndices.length < 1) {
        throw new Error(
          `ANIMATION_TRACK_MIN_KEYS: ${trackLabel} cannot delete ${keyIndices.length} of ${keys.length} key(s); cannot delete the only key on a track`,
        );
      }
      byTrack.set(track, keyIndices);
      totalSelected += keyIndices.length;
    }
    if (this.history.length + totalSelected > MAX_ANIMATION_OPS) {
      throw new Error(
        `ANIMATION_OPS_TOO_MANY: animation "${animation}" selection delete of ${totalSelected} keys with ${this.history.length} pending op(s) exceeds MAX_ANIMATION_OPS (${MAX_ANIMATION_OPS})`,
      );
    }

    const savedText = this.currentText;
    const savedHistory = this.history.map((h) => ({ ...h }));
    const changedSpans: { start: number; end: number }[] = [];
    try {
      const groupId = this.activeUndoGroupId ?? this.beginUndoGroup();
      this.withInternalUndoGroup(groupId, () => {
        for (const track of sortedTracks) {
          const keyIndices = byTrack.get(track)!;
          for (const key of keyIndices) {
            const res = this.apply({
              op: 'delete_key',
              animation,
              track,
              key,
            });
            changedSpans.push(...res.changedSpans);
          }
        }
      });
      return { text: this.currentText, changedSpans };
    } catch (err) {
      this.currentText = savedText;
      this.history.length = 0;
      this.history.push(...savedHistory);
      throw err;
    }
  }

  undo(): boolean {
    const last = this.history.pop();
    if (!last) return false;
    let earliestTextBefore = last.textBefore;
    if (last.undoGroupId !== undefined) {
      while (
        this.history.length > 0 &&
        this.history.at(-1)!.undoGroupId === last.undoGroupId
      ) {
        earliestTextBefore = this.history.pop()!.textBefore;
      }
    }
    this.currentText = earliestTextBefore;
    return true;
  }

  revert(): string {
    this.history.length = 0;
    this.currentText = this.baseText;
    return this.currentText;
  }
}
