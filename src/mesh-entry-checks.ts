/** Pure loader pre-checks for the editable mesh entry and its contour regions. */
import type { JsonValue } from './config-patch.ts';
import { finite, isJsonObject as isObject } from './setup-mesh.ts';
import { onGrid } from './chest-regions.ts';
import { CONTOUR_KEYS, ENTRY_KEYS, FLOORS, RULES, meshMode } from './mesh-entry-fields.ts';

/** The 1/256 px grid every region number sits on (parts `GRID`). */
const MESH_GRID = 256;
const whole = (v: unknown, min: number) => typeof v === 'number' && Number.isInteger(v) && v >= min;

function pair(p: unknown): p is [unknown, unknown] {
  return Array.isArray(p) && p.length === 2 && Object.hasOwn(p, 0) && Object.hasOwn(p, 1);
}
const point = (p: unknown) => pair(p) && finite(p[0]) && finite(p[1]);

/**
 * The config loader's rules for one entry, each a line `CODE: config.meshes.<part>.<field> — <detail>` in the
 * loader's names. `bones`, when given, are the loaded model's bone names: a region bone outside them cannot be one
 * the config declares. Empty when nothing is refused here; the rig stage may still refuse, in its own words.
 */
export function precheckEntry(part: string, entry: unknown, bones: readonly string[] | null = null): string[] {
  const out: string[] = [], at = `config.meshes.${part}`;
  const fail = (code: string, path: string, detail: string) => out.push(`${code}: ${at}${path} — ${detail}`);
  if (!isObject(entry)) return [`CONFIG_FIELD_TYPE: ${at} — is not an object`];
  for (const key of Object.keys(entry)) if (!(ENTRY_KEYS as readonly string[]).includes(key)) fail('CONFIG_KEY_KNOWN', `.${key}`, 'is not a field of a mesh entry');
  const mode = meshMode(entry, part);
  if ('error' in mode) out.push(mode.error);
  if (!Object.hasOwn(entry, 'influence')) for (const key of ['r', 'segments']) if (!Object.hasOwn(entry, key)) fail('CONFIG_FIELD_PRESENT', `.${key}`, 'is absent and required');
  if (Object.hasOwn(entry, 'grid') && !whole(entry.grid, 1)) fail('CONFIG_FIELD_TYPE', '.grid', `is ${JSON.stringify(entry.grid)}; a whole number, 1 or more, is required`);
  if (Object.hasOwn(entry, 'r') && !(finite(entry.r) && entry.r >= 0)) fail('CONFIG_FIELD_TYPE', '.r', `is ${JSON.stringify(entry.r)}; a non-negative number is required`);
  if (Object.hasOwn(entry, 'exponent') && !(finite(entry.exponent) && entry.exponent > 0)) fail('CONFIG_FIELD_TYPE', '.exponent', `is ${JSON.stringify(entry.exponent)}; a positive number is required`);
  if (Object.hasOwn(entry, 'rule') && !(RULES as readonly unknown[]).includes(entry.rule)) fail('CONFIG_FIELD_TYPE', '.rule', `is ${JSON.stringify(entry.rule)}; "distance" or "heat" is required`);
  if (Object.hasOwn(entry, 'exponent') && Object.hasOwn(entry, 'rule') && entry.rule === 'heat') fail('CONFIG_FIELD_TYPE', '.exponent', 'is declared beside rule "heat"; the exponent belongs to the distance rule — remove exponent, or declare rule "distance"');
  const named = new Set<string>();
  if (Object.hasOwn(entry, 'segments')) {
    if (!Array.isArray(entry.segments) || !entry.segments.length) fail('CONFIG_FIELD_TYPE', '.segments', 'a non-empty list is required');
    else for (let i = 0; i < entry.segments.length; i++) {
      const s = Object.hasOwn(entry.segments, i) ? entry.segments[i] : undefined;
      if (typeof s === 'string' && s) { named.add(s); continue; }
      if (Array.isArray(s) && s.length === 3 && Object.hasOwn(s, 0) && typeof s[0] === 'string' && s[0] &&
          Object.hasOwn(s, 1) && point(s[1]) && Object.hasOwn(s, 2) && point(s[2])) {
        if (bones && !bones.includes(s[0])) fail('CONFIG_NAME_RESOLVES', `.segments[${i}][0]`, `names "${s[0]}", which is not a bone`);
        continue;
      }
      fail('CONFIG_FIELD_TYPE', `.segments[${i}]`, 'a chain name, a bone name, or [bone, [x, y], [x, y]] is required');
      if (s === undefined) break;
    }
  }
  if (Object.hasOwn(entry, 'ribs')) {
    if (Object.hasOwn(entry, 'grid')) fail('CONFIG_RIBS_MODE', '.ribs', 'is declared on a lattice mesh (grid); ribs are placed by the contour and auto modes');
    if (!isObject(entry.ribs) || !Object.keys(entry.ribs).length) fail('CONFIG_FIELD_TYPE', '.ribs', 'an object of chain name -> { stations } naming one or more chains is required');
    else for (const [chain, value] of Object.entries(entry.ribs)) {
      if (!named.has(chain)) fail('CONFIG_NAME_RESOLVES', `.ribs.${chain}`, `names "${chain}", which this mesh's segments do not name`);
      if (!isObject(value) || !Object.hasOwn(value, 'stations') || !whole(value.stations, 0)) fail('CONFIG_FIELD_TYPE', `.ribs.${chain}.stations`, 'a whole number, 0 or more, is required');
    }
  }
  if (Object.hasOwn(entry, 'influences')) {
    const l = entry.influences;
    if (!isObject(l) || (!Object.hasOwn(l, 'maxInfluences') && !Object.hasOwn(l, 'floor'))) fail('CONFIG_FIELD_TYPE', '.influences', 'names neither maxInfluences nor floor');
    else {
      if (Object.hasOwn(l, 'maxInfluences') && l.maxInfluences !== null && !whole(l.maxInfluences, 1)) fail('CONFIG_FIELD_TYPE', '.influences.maxInfluences', `is ${JSON.stringify(l.maxInfluences)}; an integer at or above 1, or null, is required`);
      if (Object.hasOwn(l, 'floor') && !(FLOORS as readonly unknown[]).includes(l.floor)) fail('CONFIG_FIELD_TYPE', '.influences.floor', `is ${JSON.stringify(l.floor)}; "cut" or "continuous" is required`);
    }
  }
  if (Object.hasOwn(entry, 'stray')) {
    if (Object.hasOwn(entry, 'contour') && !Object.hasOwn(entry, 'grid')) fail('CONFIG_STRAY_MODE', '.stray', 'is declared on a contour mesh; that mode states it in contour.stray');
    else if (!whole(entry.stray, 0)) fail('CONFIG_FIELD_TYPE', '.stray', 'a whole number, 0 or more, is required');
  }
  if (Object.hasOwn(entry, 'contour')) precheckContour(entry.contour, `${at}.contour`, bones, out);
  return out;
}
function precheckContour(v: JsonValue, at: string, bones: readonly string[] | null, out: string[]): void {
  const fail = (code: string, path: string, detail: string) => out.push(`${code}: ${at}${path} — ${detail}`);
  if (!isObject(v)) { out.push(`CONFIG_FIELD_TYPE: ${at} — an object is required`); return; }
  for (const key of Object.keys(v)) if (!(CONTOUR_KEYS as readonly string[]).includes(key)) fail('CONFIG_KEY_KNOWN', `.${key}`, 'is not a field of contour');
  for (const key of ['tolerance', 'margin', 'spacing']) if (!Object.hasOwn(v, key)) fail('CONFIG_FIELD_PRESENT', `.${key}`, 'is absent and required');
  if (Object.hasOwn(v, 'tolerance') && !(finite(v.tolerance) && v.tolerance >= 0)) fail('CONFIG_FIELD_TYPE', '.tolerance', `is ${JSON.stringify(v.tolerance)}; a non-negative number is required`);
  if (Object.hasOwn(v, 'margin')) {
    if (!(finite(v.margin) && v.margin >= 0)) fail('CONFIG_FIELD_TYPE', '.margin', `is ${JSON.stringify(v.margin)}; a non-negative number is required`);
    else if (v.margin > 0 && v.margin < 1) fail('CONFIG_FIELD_TYPE', '.margin', `is ${v.margin}; 0, or 1 px or more, is required`);
  }
  for (const key of ['spacing', 'maxEdge']) if (Object.hasOwn(v, key) && !(finite(v[key]) && (v[key] as number) > 0)) fail('CONFIG_FIELD_TYPE', `.${key}`, `is ${JSON.stringify(v[key])}; a positive number is required`);
  if (Object.hasOwn(v, 'budget') && !whole(v.budget, 3)) fail('CONFIG_FIELD_TYPE', '.budget', `is ${JSON.stringify(v.budget)}; a whole number, 3 or more, is required`);
  if (Object.hasOwn(v, 'stray') && !whole(v.stray, 0)) fail('CONFIG_FIELD_TYPE', '.stray', `is ${JSON.stringify(v.stray)}; a whole number, 0 or more, is required`);
  if (Object.hasOwn(v, 'bridges') && v.bridges !== true) fail('CONFIG_FIELD_TYPE', '.bridges', `is ${JSON.stringify(v.bridges)}; true is required — remove the field for the one-island rule`);
  if (!Object.hasOwn(v, 'regions')) return;
  if (!Array.isArray(v.regions)) { fail('CONFIG_FIELD_TYPE', '.regions', 'a list is required'); return; }
  const names = new Set<string>();
  for (let i = 0; i < v.regions.length; i++) {
    const rat = `.regions[${i}]`;
    if (!Object.hasOwn(v.regions, i)) { fail('CONFIG_FIELD_TYPE', rat, 'an object is required'); break; }
    const row = v.regions[i];
    if (!isObject(row)) { fail('CONFIG_FIELD_TYPE', rat, 'an object is required'); continue; }
    const rv = { ...row };
    const grid = (path: string, n: unknown, positive: boolean | null) => {
      if (!finite(n) || (positive === true && n <= 0) || (positive === false && n < 0)) fail('CONFIG_FIELD_TYPE', path, `is ${JSON.stringify(n)}; a ${positive === true ? 'positive ' : positive === false ? 'non-negative ' : ''}number is required`);
      else if (!onGrid(n)) fail('CONFIG_FIELD_TYPE', path, `is ${n}; a multiple of 1/${MESH_GRID} px is required`);
    };
    if (typeof rv.name !== 'string' || !rv.name) fail('CONFIG_FIELD_TYPE', `${rat}.name`, 'a string is required');
    else if (names.has(rv.name)) fail('CONFIG_REGION_NAME_UNIQUE', `${rat}.name`, `"${rv.name}" is declared twice in this mesh; each region needs its own name`);
    else names.add(rv.name);
    if (typeof rv.bone !== 'string' || !rv.bone || (bones && !bones.includes(rv.bone))) fail('CONFIG_NAME_RESOLVES', `${rat}.bone`, `is ${JSON.stringify(rv.bone)}; a bone config.bones declares is required — the region's control bone`);
    if (!(finite(rv.spacing) && rv.spacing > 0)) fail('CONFIG_FIELD_TYPE', `${rat}.spacing`, `is ${JSON.stringify(rv.spacing)}; a positive number is required`);
    grid(`${rat}.band`, rv.band, false);
    if (rv.shape === 'circle') { grid(`${rat}.cx`, rv.cx, null); grid(`${rat}.cy`, rv.cy, null); grid(`${rat}.r`, rv.r, true); }
    else if (rv.shape === 'polygon') {
      if (!Array.isArray(rv.points) || rv.points.length < 3) fail('CONFIG_FIELD_TYPE', `${rat}.points`, `has ${Array.isArray(rv.points) ? rv.points.length : 0} point(s); 3 or more [x, y] in rig pixels are required`);
      else for (let k = 0; k < rv.points.length; k++) {
        const path = `${rat}.points[${k}]`;
        if (!Object.hasOwn(rv.points, k)) { fail('CONFIG_FIELD_TYPE', path, '[x, y] is required'); break; }
        const p = rv.points[k];
        if (!pair(p)) fail('CONFIG_FIELD_TYPE', path, '[x, y] is required');
        else { grid(`${path}[0]`, p[0], null); grid(`${path}[1]`, p[1], null); }
      }
    } else fail('CONFIG_FIELD_TYPE', `${rat}.shape`, `is ${JSON.stringify(rv.shape)}; "circle" (with cx, cy, r) or "polygon" (with points) is required`);
  }
}
