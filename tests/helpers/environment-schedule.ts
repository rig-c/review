import { environmentFrame, SCHEDULE_FPS, type EnvironmentSchedule } from '../../src/environment-schedule.ts';

/**
 * The world as rigc reads the schedule at time `t` on the `fps` grid: the physics step that ends on frame
 * `environmentFrame(t)` runs under every step that lands on that frame or before (the runtime's world before the first).
 */
export function scheduleWorldAt(
  s: EnvironmentSchedule,
  t: number,
  fps = SCHEDULE_FPS
): { wind: [number, number]; gravity: [number, number] } {
  const frame = environmentFrame(t, fps);
  let wind: [number, number] = [1, 0];
  let gravity: [number, number] = [0, 1];
  for (const step of s.steps) {
    if (environmentFrame(step.t, fps) > frame) break;
    if (step.wind) wind = step.wind;
    if (step.gravity) gravity = step.gravity;
  }
  return { wind, gravity };
}
