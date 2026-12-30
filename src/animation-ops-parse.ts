import { isRecord } from './checkpoint-evidence-packet.ts';
import { isMotionArray, isMotionNumber } from './animation-ops-curves.ts';

export type AnimationSourceOp =
  | {
      op: 'set_key_time';
      animation: string;
      track: number;
      key: number;
      time: number;
    }
  | {
      op: 'set_key_value';
      animation: string;
      track: number;
      key: number;
      channel?: number;
      value: number | readonly number[];
    }
  | {
      op: 'set_key_curve';
      animation: string;
      track: number;
      key: number;
      curve: readonly number[] | 'stepped' | null;
    }
  | {
      op: 'set_key_ease';
      animation: string;
      track: number;
      key: number;
      ease: string | null;
    }
  | {
      op: 'insert_key';
      animation: string;
      track: number;
      time: number;
      value: readonly number[];
      curve?: readonly number[] | 'stepped';
      ease?: string;
    }
  | {
      op: 'delete_key';
      animation: string;
      track: number;
      key: number;
    };

/** Canonical serialized form of an `AnimationSourceOp[]` list for deterministic hashing. */
export function animationOpsText(ops: readonly AnimationSourceOp[]): string {
  return JSON.stringify(ops);
}

/** Track width is checked on Apply. Each raw channel already needs both control points. */
function isRawCurve(value: unknown): value is number[] {
  return isMotionArray(value) && value.length > 0 && value.length % 4 === 0;
}

/** Validate and normalize one `AnimationSourceOp` from an untrusted request or applied record. */
export function parseAnimationSourceOp(value: unknown, field = 'op'): AnimationSourceOp {
  if (!isRecord(value) || !Object.hasOwn(value, 'op') || typeof value.op !== 'string') {
    throw new Error(`${field}: expected an animation op object`);
  }
  // Only fields present in the serialized operation can affect replay, including optional ones.
  const keys = Object.keys(value);
  const hasShape = (required: string[], optional: string[] = []) => {
    const fields = ['op', 'animation', 'track', ...required];
    return fields.every(name => keys.includes(name)) &&
      optional.every(name => !(name in value) || keys.includes(name)) &&
      keys.every(name => fields.includes(name) || optional.includes(name));
  };
  const checkBase = () => {
    if (typeof value.animation !== 'string' || !value.animation) {
      throw new Error(`${field}.animation: expected non-empty string`);
    }
    if (!Number.isSafeInteger(value.track) || (value.track as number) < 0) {
      throw new Error(`${field}.track: expected non-negative integer`);
    }
  };
  const checkKey = () => {
    if (!Number.isSafeInteger(value.key) || (value.key as number) < 0) {
      throw new Error(`${field}.key: expected non-negative integer`);
    }
  };

  if (value.op === 'set_key_time') {
    if (!hasShape(['key', 'time'])) {
      throw new Error(`${field}: set_key_time expects {op, animation, track, key, time}`);
    }
    checkBase();
    checkKey();
    if (!isMotionNumber(value.time) || value.time < 0) {
      throw new Error(`${field}.time: expected finite number >= 0`);
    }
    return {
      op: 'set_key_time',
      animation: value.animation as string,
      track: value.track as number,
      key: value.key as number,
      time: value.time,
    };
  }

  if (value.op === 'set_key_value') {
    if (!hasShape(['key', 'value'], ['channel'])) {
      throw new Error(`${field}: set_key_value expects {op, animation, track, key, channel?, value}`);
    }
    checkBase();
    checkKey();
    if (value.channel !== undefined) {
      if (!Number.isSafeInteger(value.channel) || (value.channel as number) < 0) {
        throw new Error(`${field}.channel: expected non-negative integer`);
      }
      if (!isMotionNumber(value.value)) {
        throw new Error(`${field}.value: expected finite number when channel is given`);
      }
      return {
        op: 'set_key_value',
        animation: value.animation as string,
        track: value.track as number,
        key: value.key as number,
        channel: value.channel as number,
        value: value.value,
      };
    }
    if (!isMotionArray(value.value) || value.value.length === 0) {
      throw new Error(`${field}.value: expected non-empty array of finite numbers`);
    }
    return {
      op: 'set_key_value',
      animation: value.animation as string,
      track: value.track as number,
      key: value.key as number,
      value: [...value.value],
    };
  }

  if (value.op === 'set_key_curve') {
    if (!hasShape(['key', 'curve'])) {
      throw new Error(`${field}: set_key_curve expects {op, animation, track, key, curve}`);
    }
    checkBase();
    checkKey();
    const c = value.curve;
    if (c !== null && c !== 'stepped' && !isRawCurve(c)) {
      throw new Error(`${field}.curve: expected "stepped", null, or array of finite numbers in groups of four`);
    }
    return {
      op: 'set_key_curve',
      animation: value.animation as string,
      track: value.track as number,
      key: value.key as number,
      curve: Array.isArray(c) ? [...c] : c,
    };
  }

  if (value.op === 'set_key_ease') {
    if (!hasShape(['key', 'ease'])) {
      throw new Error(`${field}: set_key_ease expects {op, animation, track, key, ease}`);
    }
    checkBase();
    checkKey();
    if (value.ease !== null && (typeof value.ease !== 'string' || !value.ease)) {
      throw new Error(`${field}.ease: expected non-empty string or null`);
    }
    return {
      op: 'set_key_ease',
      animation: value.animation as string,
      track: value.track as number,
      key: value.key as number,
      ease: value.ease,
    };
  }

  if (value.op === 'insert_key') {
    if (!hasShape(['time', 'value'], ['curve', 'ease'])) {
      throw new Error(`${field}: insert_key expects {op, animation, track, time, value, curve?, ease?}`);
    }
    checkBase();
    if (!isMotionNumber(value.time) || value.time < 0) {
      throw new Error(`${field}.time: expected finite number >= 0`);
    }
    if (!isMotionArray(value.value) || value.value.length === 0) {
      throw new Error(`${field}.value: expected non-empty array of finite numbers`);
    }
    const { curve, ease } = value;
    if (curve !== undefined && ease !== undefined) {
      throw new Error(`${field}: ANIMATION_KEY_EASING_AND_CURVE: a key cannot carry both ease and curve`);
    }
    if (curve !== undefined && curve !== 'stepped' && !isRawCurve(curve)) {
      throw new Error(`${field}.curve: expected "stepped" or array of finite numbers in groups of four`);
    }
    if (ease !== undefined && (typeof ease !== 'string' || !ease)) {
      throw new Error(`${field}.ease: expected non-empty string`);
    }
    return {
      op: 'insert_key',
      animation: value.animation as string,
      track: value.track as number,
      time: value.time,
      value: [...value.value],
      ...(curve !== undefined ? { curve: curve === 'stepped' ? 'stepped' as const : [...curve] } : {}),
      ...(ease !== undefined ? { ease } : {}),
    };
  }

  if (value.op === 'delete_key') {
    if (!hasShape(['key'])) {
      throw new Error(`${field}: delete_key expects {op, animation, track, key}`);
    }
    checkBase();
    checkKey();
    return {
      op: 'delete_key',
      animation: value.animation as string,
      track: value.track as number,
      key: value.key as number,
    };
  }

  throw new Error(`${field}.op: unknown operation "${String(value.op)}"`);
}
