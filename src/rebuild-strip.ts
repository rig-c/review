import { join } from 'node:path';
import { availableParallelism } from 'node:os';
import { type ConfigPatch, patchText } from './config-patch.ts';
import { sha256 } from './retarget.ts';
import { DENSITY_STRIP_SCHEMA, type DensityField, type StripRow } from './density-strip.ts';

/** #173: a density strip's scratch — one folder per package, holding at most the one strip on screen. */
export const stripRoot = (stateDir: string, sourceHash: string) => join(stateDir, 'density-strip', sourceHash);

export const defaultStripConcurrency = () => Math.min(4, Math.max(1, Math.floor(availableParallelism() / 2)));

export const boundedStripConcurrency = (value = defaultStripConcurrency()) => Number.isFinite(value) ? Math.min(4, Math.max(1, Math.floor(value))) : defaultStripConcurrency();

/** parts#617: the input check is reusable only over the same inspected directories, bytes, options and tools. */
export const INPUT_CHECK_SINCE = '1.55.0';

export interface StripInputCheck {
  path: string; record: boolean; recorded?: () => void; problem?: string;
}

/** Deterministic: the package, the config bytes, every candidate's patch bytes in order and both tool versions. */
export function stripId(input: { sourceHash: string; configHash: string; patches: readonly ConfigPatch[]; producer: string; compiler: string }): string {
  return sha256(JSON.stringify([DENSITY_STRIP_SCHEMA, input.sourceHash, input.configHash, input.patches.map(patchText), input.producer, input.compiler]));
}

/** `GET /api/density-strip/<id>`: the strip, one row per candidate in the request's order, and the two labels. */
export interface DensityStripView {
  schema: typeof DENSITY_STRIP_SCHEMA; id: string; status: 'running' | 'done'; part: string; field: DensityField;
  concurrency: number; configHash: string; producer: { package: string; version: string }; compiler: { package: string; version: string };
  wallMs: number | null; rows: StripRow[]; labels: { fewest: number | null; widest: number | null };
}
