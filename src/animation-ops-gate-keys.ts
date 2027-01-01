import { compiledKeyTime, isMotionArray, isMotionNumber } from './animation-ops-curves.ts';
import { isObject as isRecord } from './setup-mesh.ts';

export interface MotionKey {
  t: number;
  v: number[];
  ease?: string;
  curve?: number[] | 'stepped';
}

export function hasMotionKeys(keys: unknown[], channels: number): keys is MotionKey[] {
  if (!keys.length) return false;
  for (let i = 0; i < keys.length; i++) {
    if (!Object.hasOwn(keys, i)) return false;
    const key = keys[i];
    if (!isRecord(key) || typeof key.t !== 'number' || !Number.isFinite(key.t) ||
        !isMotionArray(key.v) || key.v.length !== channels) return false;
    // Sparse JS input cannot come from a JSON array. Leave serialized curve
    // validation to Apply so malformed literals keep ANIMATION_CURVE_INVALID.
    if (Array.isArray(key.curve)) {
      for (let j = 0; j < key.curve.length; j++) {
        if (!Object.hasOwn(key.curve, j)) return false;
      }
    }
  }
  return true;
}

/** Check only the edited track. A valid source interval must survive storage as well. */
export function validateMotionKeys(keys: readonly MotionKey[]): void {
  for (const [index, key] of keys.entries()) {
    if (!isMotionNumber(key.t) || key.t < 0) {
      throw new Error(`ANIMATION_KEY_TIME_INVALID: key time must be a finite number >= 0, got ${String(key.t)}`);
    }
    const previous = keys[index - 1];
    if (previous && (key.t <= previous.t || compiledKeyTime(key.t) <= compiledKeyTime(previous.t))) {
      throw new Error(`ANIMATION_KEY_ORDER: invalid segment [${previous.t}, ${key.t}]`);
    }
    if (key.ease !== undefined && key.curve !== undefined) {
      throw new Error('ANIMATION_KEY_EASING_AND_CURVE: a key cannot carry both ease and curve');
    }
  }
}
