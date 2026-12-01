import { findInstalledParts, HandoffError } from '../../src/handoff.ts';
import { MODELING_PRODUCER_NOT_INSTALLED } from '../../src/producer.ts';

/** Resolve the nearest installed `@rig-c/parts` package directory, or refuse by name when absent. */
export function locateInstalledParts(starts: readonly string[] = [process.cwd()]): string {
  const found = findInstalledParts(starts);
  if (!found) throw new HandoffError('HANDOFF_INPUT_INVALID', 'config', MODELING_PRODUCER_NOT_INSTALLED);
  return found;
}
