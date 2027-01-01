/** Mesh panel field metadata and immutable, ordered entry edits. */
import type { JsonValue } from './config-patch.ts';
import { isJsonObject as isObject } from './setup-mesh.ts';

export type MeshMode = 'grid' | 'contour' | 'auto' | 'influence';
const MESH_MODES: readonly MeshMode[] = ['grid', 'contour', 'auto', 'influence'];
/** The panel's supported keys on `meshes.<part>` (parts `checkMeshes`), in its order. */
export const ENTRY_KEYS = ['grid', 'r', 'segments', 'contour', 'auto', 'exponent', 'rule', 'ribs', 'influences', 'stray', 'influence'] as const;
/** `contour`'s keys, in the loader's order. */
export const CONTOUR_KEYS = ['tolerance', 'margin', 'spacing', 'maxEdge', 'budget', 'stray', 'bridges', 'regions', 'bust'] as const;

export type MeshEntry = Record<string, JsonValue>;

/** The entry's mode, or the loader's refusal when it states none or several. */
export function meshMode(entry: unknown, part: string): { mode: MeshMode } | { error: string } {
  if (!isObject(entry)) return { error: `CONFIG_FIELD_TYPE: config.meshes.${part} — is not an object` };
  const modes = MESH_MODES.filter(m => Object.hasOwn(entry, m));
  if (modes.length === 1) return { mode: modes[0]! };
  return { error: `CONFIG_MESH_MODE: config.meshes.${part} — ${modes.length ? `has ${modes.join(' and ')}` : 'has no mode'}; exactly one of grid, contour, auto and influence is required` };
}
/** Why the panel draws no controls for a mode (null when it does). */
export function modeNotEditable(mode: MeshMode): string | null {
  if (mode === 'auto') return 'MESH_PANEL_MODE: an auto entry is remeshed by the producer but this panel draws no auto controls; edit it in the config';
  if (mode === 'influence') return 'MESH_PANEL_MODE: remesh --help names grid, contour and auto entries, not influence; an influence entry waits for the producer to document it';
  return null;
}

/** A slider: review's drawing range (never a bound — the number field takes any value), and the producer's rule in its words. */
export interface MeshParam {
  key: string; path: readonly string[]; mode: 'grid' | 'contour' | 'both';
  min: number; max: number; step: number; optional: boolean; integer: boolean; rule: string;
}
/** AUTHORING §3, `meshes.<part>` and `meshes.<part>.contour`: what each field is, as the producer states it. */
const MESH_PARAMS: readonly MeshParam[] = [
  { key: 'tolerance', path: ['contour', 'tolerance'], mode: 'contour', min: 0, max: 10, step: 0.5, optional: false, integer: false, rule: "rig-c's Douglas–Peucker tolerance on the traced outline, px, 0 or more" },
  { key: 'margin', path: ['contour', 'margin'], mode: 'contour', min: 0, max: 10, step: 1, optional: false, integer: false, rule: 'how far the silhouette grows before it is traced, px: 0, or 1 or more' },
  { key: 'spacing', path: ['contour', 'spacing'], mode: 'contour', min: 4, max: 80, step: 1, optional: false, integer: false, rule: 'the background interior spacing, px, above 0' },
  { key: 'maxEdge', path: ['contour', 'maxEdge'], mode: 'contour', min: 4, max: 160, step: 1, optional: true, integer: false, rule: 'the longest outline edge, px, above 0 (absent: nothing is cut)' },
  { key: 'budget', path: ['contour', 'budget'], mode: 'contour', min: 3, max: 2000, step: 1, optional: true, integer: true, rule: 'the most vertices the mesh may have (refused above it, nothing thinned)' },
  { key: 'stray', path: ['contour', 'stray'], mode: 'contour', min: 0, max: 2000, step: 1, optional: true, integer: true, rule: 'the largest island, in art pixels, that may be left out of the mesh' },
  { key: 'grid', path: ['grid'], mode: 'grid', min: 2, max: 80, step: 1, optional: false, integer: true, rule: 'the lattice: cell size, px (a whole number, 1 or more)' },
  { key: 'stray', path: ['stray'], mode: 'grid', min: 0, max: 2000, step: 1, optional: true, integer: true, rule: 'the largest island, in art pixels, that may be left out of the lattice' },
  { key: 'r', path: ['r'], mode: 'both', min: 0, max: 60, step: 1, optional: false, integer: false, rule: 'added to every distance before weighting: w = 1/(d + r)²' },
  { key: 'exponent', path: ['exponent'], mode: 'both', min: 0.5, max: 8, step: 0.1, optional: true, integer: false, rule: 'a number above 0 that replaces the 2 in w = 1/(d + r)^exponent (absent is 2)' },
  { key: 'maxInfluences', path: ['influences', 'maxInfluences'], mode: 'both', min: 1, max: 8, step: 1, optional: true, integer: true, rule: 'the most bones that pull one vertex (absent is 4)' },
];
export const RULES = ['distance', 'heat'] as const;
export const FLOORS = ['cut', 'continuous'] as const;
export const paramsFor = (mode: MeshMode) => MESH_PARAMS.filter(p => p.mode === 'both' || p.mode === mode);

/** Paths, argv and producer records use dense lists of literal strings. */
export function denseStrings(list: unknown, limit = Infinity, width = Infinity): boolean {
  if (!Array.isArray(list) || list.length > limit) return false;
  for (let i = 0; i < list.length; i++) {
    if (!Object.hasOwn(list, i) || typeof list[i] !== 'string' || list[i].length > width) return false;
  }
  return true;
}

/** The value at a path inside the entry, or undefined. */
export function entryValue(entry: MeshEntry, path: readonly string[]): JsonValue | undefined {
  if (!denseStrings(path)) return undefined;
  let at: JsonValue | undefined = entry;
  for (const key of path) at = isObject(at) && Object.hasOwn(at, key) ? at[key] : undefined;
  return at;
}

// Literal chain names can include __proto__. Assignment would invoke its inherited setter.
function put(holder: MeshEntry, key: string, value: JsonValue): void {
  Object.defineProperty(holder, key, { value, enumerable: true, configurable: true, writable: true });
}

/**
 * A copy of the entry with one field set (or removed with undefined). A new key goes where the loader lists it, so
 * the pending entry keeps the config's order and only the edited field differs. An emptied `influences` is removed.
 */
export function setEntryValue(entry: MeshEntry, path: readonly string[], value: JsonValue | undefined): MeshEntry {
  const out = structuredClone(entry);
  if (!path.length || !denseStrings(path)) return out;
  let holder: MeshEntry = out;
  for (const key of path.slice(0, -1)) {
    if (!Object.hasOwn(holder, key) || !isObject(holder[key])) {
      if (value === undefined) return out;
      put(holder, key, {});
    }
    holder = holder[key] as Record<string, JsonValue>;
  }
  const last = path.at(-1)!;
  if (value === undefined) delete holder[last];
  else put(holder, last, value);
  const order = path.length === 1 ? ENTRY_KEYS as readonly string[] : path[0] === 'contour' ? CONTOUR_KEYS as readonly string[] : path[0] === 'influences' ? ['maxInfluences', 'floor'] : null;
  if (order && value !== undefined) reorder(holder, order);
  if (isObject(out.influences) && !Object.keys(out.influences).length) delete out.influences;
  if (isObject(out.ribs) && !Object.keys(out.ribs).length) delete out.ribs;
  return out;
}
/** Keys the order names first, in that order; any other key keeps its place after them. */
function reorder(holder: Record<string, JsonValue>, order: readonly string[]): void {
  const known = order.filter(k => Object.hasOwn(holder, k)), rest = Object.keys(holder).filter(k => !order.includes(k));
  const before = Object.keys(holder);
  // An entry as written keeps its own order: only a key that was not there moves into the loader's place.
  const sorted = [...known, ...rest];
  if (before.join() === sorted.join()) return;
  const copy = { ...holder };
  for (const k of before) delete holder[k];
  for (const k of sorted) put(holder, k, copy[k]!);
}
