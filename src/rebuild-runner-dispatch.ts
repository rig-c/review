import { type ReviewPackage } from './manifest.ts';
import { type RebuildOptions } from './rebuild-inputs.ts';
import { bad } from './rebuild-common.ts';
import { parseApplyWorld } from './rebuild-requests.ts';
import { createRunnerSession } from './rebuild-runner-session.ts';
import { requestBody } from './rebuild-runner-boundary.ts';
import { createRunnerStrip } from './rebuild-runner-strip.ts';
import { startDesignation, startDelta } from './rebuild-runner-mesh.ts';
import { startAnimation } from './rebuild-runner-animation.ts';
import { startPatch } from './rebuild-runner-patch.ts';
import { startRetarget } from './rebuild-runner-retarget.ts';

/** One rebuild at a time per review instance; finished jobs stay readable by id. */
export function createRebuilds(p: ReviewPackage, options: RebuildOptions) {
  const session = createRunnerSession(p, options, input => dispatch(input, true),
    () => strip.stripBusy(), id => strip.adopt(id));
  const strip = createRunnerStrip(session);

  async function dispatch(raw: unknown, replaying: boolean): Promise<{ status: number; body: unknown }> {
    const input = requestBody(raw);
    if (Object.hasOwn(input, 'animation')) {
      const keys = Object.keys(input).sort().join(',');
      if (keys !== 'animation' && keys !== 'animation,environment') bad('expected exactly {animation} or {animation, environment}');
      const rawEnv = Object.hasOwn(input, 'environment') ? input.environment : undefined;
      const world = rawEnv !== undefined ? parseApplyWorld(rawEnv) : null;
      return startAnimation(session, replaying, input.animation, world, rawEnv);
    }
    if (Object.hasOwn(input, 'retarget')) {
      if (Object.keys(input).length !== 1) bad('expected exactly {retarget}');
      return startRetarget(session, replaying, input.retarget, input);
    }
    if (Object.hasOwn(input, 'delta')) return startDelta(session, replaying, input);
    if (Object.hasOwn(input, 'patch')) {
      const keys = Object.keys(input).sort().join(',');
      if (keys !== 'patch' && keys !== 'environment,patch') bad('expected exactly {patch}, {patch, environment} or {part, regions, configHash}');
      const world = Object.hasOwn(input, 'environment') ? parseApplyWorld(input.environment) : null;
      return startPatch(session, replaying, input.patch, world, input);
    }
    return startDesignation(session, replaying, input);
  }
  const start = (input: unknown) => dispatch(input, false);
  const { describe, read, file, running, busy, baseline, inspectedCheck, latest, stageDraft, validateApplied, correctionEvidence, undo, history } = session.api;
  return { describe, start, read, file, running, busy, baseline, inspectedCheck, latest, stageDraft, validateApplied, correctionEvidence, undo, history, ...strip.api };
}
