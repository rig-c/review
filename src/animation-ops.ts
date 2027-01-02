import { applyAnimationOp, type AppliedAnimationOpsResult } from './animation-ops-apply.ts';
import {
  checkSelectionIndices,
  checkUndoGroup,
  coalesceSetKeyValueOp,
  nextAvailableUndoGroupId,
  tryCoalesceInsertValueOp,
  type AnimationHistoryEntry,
} from './animation-ops-builder-coalesce.ts';
import type { EasingTuple } from './animation-ops-curves.ts';
import { resolveEditableTrack } from './animation-ops-gate.ts';
import { groupSelectionsByTrack, orderedMoveKeys } from './animation-ops-selection.ts';
import { matchingSelectionMove, planSelectionDeletion, selectionMoveTargets } from './animation-ops-selection-plan.ts';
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

/**
 * Stateful builder over an immutable base `animations_from` text.
 * Supports applying, coalescing, undoing, and reverting edits while guaranteeing
 * that reverting all ops yields the exact original bytes.
 */
export class AnimationOpBuilder {
  readonly baseText: string;
  readonly fallbackEasings?: Readonly<Record<string, EasingTuple>>;
  private currentText: string;
  private readonly history: AnimationHistoryEntry[] = [];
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
    this.nextUndoGroupId = nextAvailableUndoGroupId(
      this.nextUndoGroupId,
      this.activeUndoGroupId,
      this.history,
    );
    return this.nextUndoGroupId++;
  }

  /** Roll back this synchronous batch on refusal, including any replaced history entries. */
  withUndoGroup<T>(groupId: number, fn: () => T): T {
    checkUndoGroup(groupId);
    this.explicitGroupDepth++;
    try {
      return this.withSnapshot(() => this.withInternalUndoGroup(groupId, fn));
    } finally {
      this.explicitGroupDepth--;
    }
  }

  private withSnapshot<T>(fn: () => T): T {
    const savedText = this.currentText;
    const savedHistory = this.history.slice();
    try {
      return fn();
    } catch (err) {
      this.currentText = savedText;
      this.history.length = 0;
      this.history.push(...savedHistory);
      throw err;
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

  private pushHistory(op: AnimationSourceOp, textBefore: string, nextText: string): void {
    this.history.push({
      op,
      textBefore,
      undoGroupId: this.activeUndoGroupId,
      explicitGroup: this.explicitGroupDepth > 0,
    });
    this.currentText = nextText;
  }

  unwindUndoGroup(groupId: number): void {
    checkUndoGroup(groupId);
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
      Number.isInteger(op.key) &&
      last.op.animation === op.animation &&
      last.op.track === op.track
    ) {
      const coalesced = tryCoalesceInsertValueOp(
        this.currentText,
        this.baseText,
        this.fallbackEasings,
        last.textBefore,
        last.op,
        op,
        hasTurnDial,
      );
      if (coalesced) {
        this.history.pop();
        this.pushHistory(coalesced.op, last.textBefore, coalesced.result.text);
        return coalesced.result;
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
          ? coalesceSetKeyValueOp(replayFrom, last.op, op, hasTurnDial)
          : op;
      const res = applyAnimationOp(replayFrom, coalescedOp, this.baseText, this.fallbackEasings, hasTurnDial);
      this.history.pop();
      if (res.text === replayFrom) {
        this.currentText = replayFrom;
        return { text: replayFrom, changedSpans: [] };
      }
      this.pushHistory(coalescedOp, replayFrom, res.text);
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
    this.pushHistory(op, this.currentText, res.text);
    return res;
  }

  private runSelectionGroup(
    groupId: number,
    run: (record: (res: AppliedAnimationOpsResult) => void) => void,
  ): AppliedAnimationOpsResult {
    const changedSpans: { start: number; end: number }[] = [];
    this.withInternalUndoGroup(groupId, () => {
      run((res) => changedSpans.push(...res.changedSpans));
    });
    return { text: this.currentText, changedSpans };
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
    checkSelectionIndices(selections);
    const byTrack = groupSelectionsByTrack(selections);
    const totalSelected = [...byTrack.values()].reduce((acc, a) => acc + a.length, 0);
    if (totalSelected > MAX_ANIMATION_OPS) {
      throw new Error(
        `ANIMATION_OPS_TOO_MANY: animation "${animation}" selection move of ${totalSelected} keys exceeds MAX_ANIMATION_OPS (${MAX_ANIMATION_OPS})`,
      );
    }
    return this.withSnapshot(() => {
      const sortedTracks = [...byTrack.keys()].sort((a, b) => a - b);
      const targetTimes = selectionMoveTargets(this.currentText, animation, sortedTracks, byTrack, deltaTime);
      const previousMove = matchingSelectionMove(this.history, animation, targetTimes, this.activeUndoGroupId);
      if (previousMove) {
        this.currentText = this.history[previousMove.start]!.textBefore;
        this.history.length = previousMove.start;
      }
      if (this.history.length + totalSelected > MAX_ANIMATION_OPS) {
        throw new Error(
          `ANIMATION_OPS_TOO_MANY: animation "${animation}" selection move of ${totalSelected} keys with ${this.history.length} pending op(s) exceeds MAX_ANIMATION_OPS (${MAX_ANIMATION_OPS})`,
        );
      }

      const groupId = this.activeUndoGroupId ?? previousMove?.groupId ?? this.beginUndoGroup();
      return this.runSelectionGroup(groupId, (record) => {
        for (const track of sortedTracks) {
          const { keys } = resolveEditableTrack(this.currentText, animation, track);
          const keyIndices = orderedMoveKeys(byTrack.get(track)!, track, keys, targetTimes);
          for (const key of keyIndices) {
            record(this.apply({ op: 'set_key_time', animation, track, key, time: targetTimes.get(`${track}:${key}`)! }));
          }
        }
      });
    });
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
    checkSelectionIndices(selections);
    const { keysByTrack, totalSelected } = planSelectionDeletion(this.currentText, animation, groupSelectionsByTrack(selections));
    if (this.history.length + totalSelected > MAX_ANIMATION_OPS) {
      throw new Error(
        `ANIMATION_OPS_TOO_MANY: animation "${animation}" selection delete of ${totalSelected} keys with ${this.history.length} pending op(s) exceeds MAX_ANIMATION_OPS (${MAX_ANIMATION_OPS})`,
      );
    }

    return this.withSnapshot(() => {
      const groupId = this.activeUndoGroupId ?? this.beginUndoGroup();
      return this.runSelectionGroup(groupId, (record) => {
        for (const [track, keyIndices] of keysByTrack) {
          for (const key of keyIndices) {
            record(this.apply({ op: 'delete_key', animation, track, key }));
          }
        }
      });
    });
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
