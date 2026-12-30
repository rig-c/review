export const finite = (value: unknown, min: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= min;

export { record as object } from './report.ts';

export const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;

export const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function isPlainObject(value: unknown): value is Record<string, unknown> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
}

/** Detach a JSON request before awaiting work. Never invoke accessors or flatten inherited fields. */
export function snapshotData(value: unknown, parents = new Set<object>()): unknown {
  if (value === null || typeof value === 'boolean' || typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value))) return value;
  if (!value || typeof value !== 'object' || parents.has(value)) throw new TypeError('expected JSON data');
  const array = Array.isArray(value);
  if (array ? Object.getPrototypeOf(value) !== Array.prototype : !isPlainObject(value)) throw new TypeError('expected JSON data');
  parents.add(value);
  const entries: [string, unknown][] = [];
  for (const key of Reflect.ownKeys(value)) {
    if (array && key === 'length') continue;
    const field = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key !== 'string' || !field?.enumerable || !('value' in field) || (array && key !== String(entries.length))) throw new TypeError('expected JSON data');
    entries.push([key, snapshotData(field.value, parents)]);
  }
  parents.delete(value);
  if (!array) return Object.fromEntries(entries);
  if (!Array.isArray(value) || entries.length !== value.length) throw new TypeError('expected JSON data');
  return entries.map(([, item]) => item);
}
