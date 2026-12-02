export const finite = (value: unknown, min: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= min;

export { record as object } from './report.ts';

export const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;

export const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
