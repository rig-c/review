import { framesSetClock, type DeclaredFrameClock } from './frame-clock.ts';
import type { ReportSeeds } from './report.ts';

export interface ReviewFrameSet { animation: string; fps: number; written: number; stride: number; duration: number }
export interface ReviewFrames { path: string; sha256: string; sets: ReviewFrameSet[] }

export function parseFrames(text: string, path: string, sha256: string): ReviewFrames {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch (e) { throw new Error(`FRAMES_JSON: ${path}: ${e instanceof Error ? e.message : String(e)}`); }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`FRAMES_FIELD: ${path}: expected object`);
  const doc = raw as Record<string, unknown>;
  if (doc.spec !== 'rigc-frames/1') throw new Error(`FRAMES_SPEC: ${path}.spec: expected rigc-frames/1`);
  if (!Array.isArray(doc.sets) || doc.sets.length > 10000) throw new Error(`FRAMES_FIELD: ${path}.sets: expected array of at most 10000 entries`);
  const seen = new Set<string>();
  const sets = doc.sets.map((entry, i): ReviewFrameSet => {
    const f = `${path}.sets[${i}]`;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error(`FRAMES_FIELD: ${f}: expected object`);
    const s = entry as Record<string, unknown>;
    if (typeof s.animation !== 'string' || !s.animation.trim() || s.animation.length > 10000) throw new Error(`FRAMES_FIELD: ${f}.animation: expected nonempty string`);
    if (seen.has(s.animation)) throw new Error(`FRAMES_DUPLICATE_ANIMATION: ${f}.animation: duplicate animation ${JSON.stringify(s.animation)}`);
    seen.add(s.animation);
    if (typeof s.fps !== 'number' || !Number.isSafeInteger(s.fps) || s.fps <= 0) throw new Error(`FRAMES_FIELD: ${f}.fps: expected integer > 0`);
    if (typeof s.written !== 'number' || !Number.isSafeInteger(s.written) || s.written < 0) throw new Error(`FRAMES_FIELD: ${f}.written: expected integer >= 0`);
    if (typeof s.stride !== 'number' || !Number.isSafeInteger(s.stride) || s.stride <= 0) throw new Error(`FRAMES_FIELD: ${f}.stride: expected integer > 0`);
    if (typeof s.duration !== 'number' || !Number.isFinite(s.duration) || s.duration < 0) throw new Error(`FRAMES_FIELD: ${f}.duration: expected finite number >= 0`);
    return { animation: s.animation, fps: s.fps, written: s.written, stride: s.stride, duration: s.duration };
  });
  return { path, sha256, sets };
}
/** Seconds a set's `duration` may differ from the producer's last sample time: float rounding only (#1018). */
export const FRAMES_DURATION_TOLERANCE = 1e-9;
/**
 * #1018: one clock per set of the declared record, each checked against the compiled model's animation before it
 * indexes anything. The producer samples an animation of duration D at fps to round(D * fps) + 1 frames, frame i at
 * i / fps, writes every stride-th one from frame 0, and records the last sample's time as `duration`; a set that is
 * not that schedule for the model's animation is refused by name. An animation the report's clock names keeps the
 * report's clock, so its set adds none. A package without a compiled model plays nothing, so its record adds no clock.
 */
export function declaredFrameClocks(frames: ReviewFrames, animations: {name: string; duration: number}[], report: ReportSeeds | null): DeclaredFrameClock[] {
  return frames.sets.flatMap(set => {
    const where = `${frames.path}: set ${JSON.stringify(set.animation)}`;
    const clip = animations.find(value => value.name === set.animation);
    if (!clip) throw new Error(`FRAMES_ANIMATION_UNKNOWN: ${where} names no animation of the compiled model`);
    const last = Math.round(clip.duration * set.fps), written = Math.floor(last / set.stride) + 1;
    if (set.written !== written) throw new Error(`FRAMES_COUNT_MISMATCH: ${where} writes ${set.written} frame(s) at ${set.fps} fps stride ${set.stride}; the model's ${clip.duration} s animation samples to ${written}`);
    if (Math.abs(set.duration - last / set.fps) > FRAMES_DURATION_TOLERANCE) throw new Error(`FRAMES_DURATION_MISMATCH: ${where} lasts ${set.duration} s; the model's ${clip.duration} s animation at ${set.fps} fps ends its last sample at ${last / set.fps} s`);
    return report?.clock && report.animation === set.animation ? [] : [{animation: set.animation, clock: framesSetClock(set)}];
  });
}
