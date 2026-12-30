export type EasingTuple = readonly [number, number, number, number];

export function isMotionNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(Math.fround(value));
}

export function isMotionArray(value: unknown): value is number[] {
  if (!Array.isArray(value)) return false;
  for (let i = 0; i < value.length; i++) {
    if (!Object.hasOwn(value, i) || !isMotionNumber(value[i])) return false;
  }
  return true;
}

// The editor writes the shortest decimal naming a Float32, resolving decimal
// ties to even. Only the round-up case needs this check in compiledKeyTime.
function namesStoredTime(n: number, stored: number): boolean {
  for (let digits = 1; digits <= 9; digits++) {
    const nearest = Number(stored.toPrecision(digits));
    if (Math.fround(nearest) !== stored) continue;
    if (nearest === n) return true;
    // toPrecision rounds a positive tie up. Check the lower, even candidate.
    const [mantissa, exponent] = stored.toExponential(digits).split('e');
    if (!mantissa!.endsWith('5') || Number(stored.toPrecision(digits + 1)) !== stored) return false;
    const lower = Number(mantissa!.replace('.', '').slice(0, -1));
    return lower % 2 === 0 && Number(`${lower}e${Number(exponent) - digits + 1}`) === n;
  }
  return false;
}

/** Runtime Float32 for a nonnegative key time. Core preserves editor decimal
 * names and otherwise rounds down so that a stepped key never fires late. */
export function compiledKeyTime(n: number): number {
  const stored = Math.fround(n);
  if (stored <= n || !Number.isFinite(stored) || namesStoredTime(n, stored)) return stored;
  const time = new Float32Array([stored]);
  const bits = new Uint32Array(time.buffer);
  bits[0] = bits[0]! - 1;
  return time[0]!;
}

/**
 * Round to 12 significant digits when the stored Float32 is unchanged to remove noise
 * such as `0.08750000000000001` and normalize either signed zero to zero.
 */
export function cleanMotionNumber(n: number): number {
  if (!isMotionNumber(n)) {
    throw new Error(`ANIMATION_NUMBER_NONFINITE: ${String(n)}`);
  }
  if (n === 0) return 0;
  const cleaned = Number(n.toPrecision(12));
  return Math.fround(cleaned) === Math.fround(n) ? cleaned : n;
}

// ---------------------------------------------------------------------------
// The two independent curve laws + thirds-line cubic seeding
// ---------------------------------------------------------------------------

/**
 * Law 1 (Time-only affine retime):
 * When segment `[t0, t1]` becomes `[nextT0, nextT1]`, scale each channel's
 * `[cx1, cx2]` affinely with no clamp and without touching `[cy1, cy2]`.
 * Identity when `t0 === nextT0 && t1 === nextT1`.
 */
export function retimeCurveX(
  curve: readonly number[],
  channels: number,
  t0: number,
  t1: number,
  nextT0: number,
  nextT1: number,
): number[] {
  if (!Number.isInteger(channels) || channels <= 0 || curve.length !== channels * 4) {
    throw new Error(
      `ANIMATION_CURVE_INVALID: expected ${channels * 4} numbers for ${channels} channel(s), got ${curve.length}`,
    );
  }
  const dt = t1 - t0;
  const nextDt = nextT1 - nextT0;
  if (!Number.isFinite(dt) || dt <= 0 || !Number.isFinite(nextDt) || nextDt <= 0) {
    throw new Error(
      `ANIMATION_KEY_ORDER: segment [${t0}, ${t1}] -> [${nextT0}, ${nextT1}] must have positive duration`,
    );
  }
  if (t0 === nextT0 && t1 === nextT1) {
    return [...curve];
  }
  const out = [...curve];
  for (let c = 0; c < channels; c++) {
    const i1 = c * 4;
    const i2 = c * 4 + 2;
    const u1 = (curve[i1]! - t0) / dt;
    const u2 = (curve[i2]! - t0) / dt;
    out[i1] = cleanMotionNumber(nextT0 + u1 * nextDt);
    out[i2] = cleanMotionNumber(nextT0 + u2 * nextDt);
  }
  return out;
}

/**
 * Law 2 (Endpoint-owned value translation):
 * Translating a key's channel value by `dv` shifts only the handle owned by that
 * endpoint (`cy1` on the key's outgoing curve, or `cy2` on the previous key's
 * incoming curve). Never scales `cy` and never touches `cx1` or `cx2`.
 */
export function translateCurveY(
  curve: readonly number[],
  channels: number,
  endpoint: 'outgoing' | 'incoming',
  deltas: readonly number[],
): number[] {
  if (!Number.isInteger(channels) || channels <= 0 || curve.length !== channels * 4) {
    throw new Error(
      `ANIMATION_CURVE_INVALID: expected ${channels * 4} numbers for ${channels} channel(s), got ${curve.length}`,
    );
  }
  if (deltas.length !== channels) {
    throw new Error(
      `ANIMATION_CHANNEL_COUNT: expected ${channels} channel delta(s), got ${deltas.length}`,
    );
  }
  const out = [...curve];
  const offset = endpoint === 'outgoing' ? 1 : 3;
  for (let c = 0; c < channels; c++) {
    const dv = deltas[c]!;
    if (!Number.isFinite(dv)) {
      throw new Error(`ANIMATION_NUMBER_NONFINITE: channel ${c} delta is ${String(dv)}`);
    }
    if (dv === 0) continue;
    const idx = c * 4 + offset;
    out[idx] = cleanMotionNumber(out[idx]! + dv);
  }
  return out;
}

/**
 * Law 3 (Thirds-line cubic seed):
 * Converting a linear, stepped, or named-easing segment `(t0, v0) -> (t1, v1)`
 * to an explicit cubic `curve` places control points at 1/3 and 2/3 along the
 * segment for every channel.
 */
export function seedCubicCurve(
  t0: number,
  v0: readonly number[],
  t1: number,
  v1: readonly number[],
): number[] {
  if (!Number.isFinite(t0) || !Number.isFinite(t1) || t1 <= t0) {
    throw new Error(`ANIMATION_KEY_ORDER: invalid segment [${t0}, ${t1}]`);
  }
  if (v0.length === 0 || v0.length !== v1.length) {
    throw new Error(`ANIMATION_CHANNEL_COUNT: channel mismatch (${v0.length} vs ${v1.length})`);
  }
  const dt = t1 - t0;
  const cx1 = cleanMotionNumber(t0 + dt / 3);
  const cx2 = cleanMotionNumber(t0 + (2 * dt) / 3);
  const out: number[] = [];
  for (let c = 0; c < v0.length; c++) {
    const a = v0[c]!;
    const b = v1[c]!;
    if (!Number.isFinite(a) || !Number.isFinite(b)) {
      throw new Error(`ANIMATION_NUMBER_NONFINITE: channel ${c} endpoint is non-finite`);
    }
    const dv = b - a;
    out.push(
      cx1,
      cleanMotionNumber(a + dv / 3),
      cx2,
      cleanMotionNumber(a + (2 * dv) / 3),
    );
  }
  return out;
}
