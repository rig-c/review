import { isPlainObject, snapshotData } from './value-checks.ts';
import { bad, RebuildError } from './rebuild-common.ts';
import { PATCH_FLAGS, parseConfigPatch, parsePointer } from './config-patch.ts';
import { parseAnimationRequest } from './rebuild-requests.ts';

export function requestBody(input: unknown): Record<string, unknown> {
  try {
    const body = snapshotData(input);
    if (isPlainObject(body)) return body;
  } catch { return bad('expected JSON data'); }
  return bad('expected an object');
}

// Both flag parsers index PATCH_FLAGS directly. An inherited member is not a flag.
function inheritedFlag(args: unknown): string | undefined {
  if (!Array.isArray(args)) return;
  for (let i = 0; i < args.length; i += 2) {
    const flag: unknown = args[i];
    if (typeof flag === 'string' && !Object.hasOwn(PATCH_FLAGS, flag) && flag in PATCH_FLAGS) return flag;
  }
}

export function runnerPatch(input: unknown) {
  const op = isPlainObject(input) && isPlainObject(input.op) ? input.op : null;
  const flag = inheritedFlag(op?.args);
  if (flag && (op?.cmd === 'remesh' || op?.cmd === 'rig')) {
    const allowed = [...(op.cmd === 'remesh' ? ['--part'] : []), ...Object.keys(PATCH_FLAGS)];
    throw new RebuildError('EDIT_PATCH_ARG_UNKNOWN', `op.args: ${flag} is not a flag a patch may pass to ${op.cmd} (allowed: ${allowed.join(', ')})`);
  }
  const patch = parseConfigPatch(input);
  for (const op of patch.ops) {
    // An add to a missing __proto__ would invoke the setter, losing the edit in JSON.
    if (op.op === 'add' && parsePointer(op.path).at(-1) === '__proto__') {
      throw new RebuildError('EDIT_PATCH_POINTER_INVALID', op.path);
    }
  }
  return patch;
}

export function runnerAnimation(input: unknown) {
  if (!isPlainObject(input)) return bad('animation: expected object');
  const flag = inheritedFlag(input.args);
  if (flag) return bad(`args: ${flag} is not a flag an animation Apply may pass to rig (allowed: ${Object.keys(PATCH_FLAGS).join(', ')})`);
  return parseAnimationRequest(input);
}
