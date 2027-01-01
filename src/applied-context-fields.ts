/** Nested producer evidence shared by the applied record versions. */
import { PRODUCER_DOCUMENTS, type ProducerDocument } from './producer-files.ts';
import { hex } from './retarget.ts';
import { isObject } from './setup-mesh.ts';
import { isPlainObject } from './value-checks.ts';
import { denseStrings as stringList } from './mesh-entry-fields.ts';
import { count } from './mesh-entry-counts.ts';

export const CHECK_SUMMARY_SCHEMA = 'rig-review-check-summary/1';
/** At most this many differing paths are listed; `count` always holds the full number. */
export const MAX_DIFF_PATHS = 200;

export interface CheckSummary {
  schema: typeof CHECK_SUMMARY_SCHEMA;
  /** check.json's PASS, or null when check wrote no check.json. */
  pass: boolean | null;
  exitCode: number;
  /** check's last `check: …` line (or its first named refusal when it wrote nothing), verbatim. */
  line: string | null;
  /** Every bar check.json carries as `{status}`, by name. */
  bars: Record<string, string>;
  gate: boolean | null;
  /**
   * #139: where the summary came from. Absent: review read check's own output (`check.json` and its stdout). `"retune"`:
   * the check `rig-parts retune` ran on the revision it wrote, carried in `retune.json`'s `check.revision` (parts 1.49.0+)
   * and bound to the revision's files by its hash rows; no second check ran. `"remesh"` (#174): the same, from the check
   * `rig-parts remesh` ran, carried in `remesh.json`.
   */
  source?: 'retune' | 'remesh' | 'check';
}

export const exact = (v: unknown, keys: string, field: string): Record<string, unknown> => {
  const names = keys.split(',');
  if (!isPlainObject(v) || Reflect.ownKeys(v).length !== names.length || !names.every(name => Object.prototype.propertyIsEnumerable.call(v, name))) {
    throw new Error(`${field}: expected exactly {${names.join(', ')}}`);
  }
  return v;
};
export const tool = (v: unknown, field: string) => { const t = exact(v, 'package,version', field); if (typeof t.package !== 'string' || typeof t.version !== 'string') throw new Error(`${field}: package and version are strings`); };
export const lineOrNull = (v: unknown, field: string) => { if (v !== null && (typeof v !== 'string' || v.length > 4000)) throw new Error(`${field}: expected the producer's line or null`); };

/** check's summary from what it wrote and printed. */
export function checkSummary(checkJson: unknown, exitCode: number, lines: readonly string[], refusal: string | null): CheckSummary {
  const bars: Record<string, string> = {};
  const doc = isObject(checkJson) ? checkJson : null;
  if (doc) for (const [name, value] of Object.entries(doc)) if (/^[A-Z][A-Z0-9_]+$/.test(name) && isObject(value) && Object.hasOwn(value, 'status') && typeof value.status === 'string') bars[name] = value.status;
  const last = [...lines].reverse().find(l => /^check:\s/.test(l.trim()))?.trim() ?? null;
  return { schema: CHECK_SUMMARY_SCHEMA, pass: doc && Object.hasOwn(doc, 'PASS') && typeof doc.PASS === 'boolean' ? doc.PASS : null, exitCode, line: last ?? refusal, bars, gate: doc && Object.hasOwn(doc, 'gate_spine_html_green') && typeof doc.gate_spine_html_green === 'boolean' ? doc.gate_spine_html_green : null };
}

export function parseCheck(v: unknown, field: string): void {
  if (v === null) return;
  const c = exact(v, isObject(v) && Object.hasOwn(v, 'source') ? 'bars,exitCode,gate,line,pass,schema,source' : 'bars,exitCode,gate,line,pass,schema', field);
  if (Object.hasOwn(c, 'source') && c.source !== 'retune' && c.source !== 'remesh' && c.source !== 'check') throw new Error(`${field}.source: "retune", "remesh" or "check"`);
  if (c.schema !== CHECK_SUMMARY_SCHEMA) throw new Error(`${field}.schema: expected ${CHECK_SUMMARY_SCHEMA}`);
  if (c.pass !== null && typeof c.pass !== 'boolean') throw new Error(`${field}.pass: boolean or null`);
  if (c.gate !== null && typeof c.gate !== 'boolean') throw new Error(`${field}.gate: boolean or null`);
  if (!Number.isSafeInteger(c.exitCode)) throw new Error(`${field}.exitCode: integer`);
  lineOrNull(c.line, `${field}.line`);
  if (!isObject(c.bars) || !Object.values(c.bars).every(s => typeof s === 'string')) throw new Error(`${field}.bars: {name: status}`);
}

export const meshCounts = (v: unknown, field: string) => {
  const c = exact(v, 'hull,triangles,vertices', field);
  if (![c.vertices, c.triangles, c.hull].every(count)) throw new Error(`${field}: vertices, triangles and hull are whole numbers`);
};

export function validDiff(countValue: unknown, paths: unknown): boolean {
  return count(countValue) && stringList(paths, Math.min(countValue, MAX_DIFF_PATHS));
}

/** One producer document against the inspected one: `count` differing JSON Pointers, the first `MAX_DIFF_PATHS` listed. */
interface DocumentDiff { file: ProducerDocument; count: number; paths: string[] }
/** #125: the documents in `PRODUCER_DOCUMENTS` order (a document neither side has is left out) and the images by hash. */
export interface FilesDiff { documents: DocumentDiff[]; images: { changed: number; unchanged: number; names: string[] } }
export function parseFilesDiff(v: unknown, field: string): void {
  if (v === null) return;
  const f = exact(v, 'documents,images', field);
  if (!Array.isArray(f.documents)) throw new Error(`${field}.documents: expected [{file, count, paths}]`);
  let previous = -1;
  for (const [i, entry] of f.documents.entries()) {
    const d = exact(entry, 'count,file,paths', `${field}.documents[${i}]`);
    const index = typeof d.file === 'string' ? (PRODUCER_DOCUMENTS as readonly string[]).indexOf(d.file) : -1;
    if (index <= previous) throw new Error(`${field}.documents[${i}].file: one of ${PRODUCER_DOCUMENTS.join(', ')}, each once`);
    previous = index;
    if (!validDiff(d.count, d.paths)) throw new Error(`${field}.documents[${i}]: {count, paths ≤ ${MAX_DIFF_PATHS}}`);
  }
  const m = exact(f.images, 'changed,names,unchanged', `${field}.images`);
  if (!count(m.unchanged) || !validDiff(m.changed, m.names)) throw new Error(`${field}.images: {changed, unchanged, names ≤ ${MAX_DIFF_PATHS}}`);
}
/**
 * The diff in one line, e.g. `motion.json differs at 2 path(s) · rig.json, sets.json, mesh_report.json unchanged · 31
 * images unchanged`: each differing document by name, then the unchanged ones, then the images.
 */
export function filesDiffText(files: FilesDiff): string {
  const differs = files.documents.filter(d => d.count > 0).map(d => `${d.file} differs at ${d.count} path(s)`);
  const same = files.documents.filter(d => d.count === 0).map(d => d.file);
  const { changed, unchanged } = files.images;
  const images = changed ? `${changed} image(s) changed, ${unchanged} unchanged` : `${unchanged} images unchanged`;
  return [...differs, ...(same.length ? [`${same.join(', ')} unchanged`] : []), images].join(' · ');
}

/** #111: a cloth recipe Apply — the route the written config took, the keypoint file propose read and the written diff. */
export interface AppliedCloth { route: 'build' | 'rig'; keypoints: { path: string; sha256: string }; written: { count: number; paths: string[] } }
export function parseCloth(v: unknown, field: string): AppliedCloth {
  const c = exact(v, 'keypoints,route,written', field);
  if (c.route !== 'build' && c.route !== 'rig') throw new Error(`${field}.route: "build" or "rig"`);
  const k = exact(c.keypoints, 'path,sha256', `${field}.keypoints`);
  if (typeof k.path !== 'string' || !k.path || !hex(k.sha256)) throw new Error(`${field}.keypoints: {path, sha256 (SHA-256 hex)}`);
  const w = exact(c.written, 'count,paths', `${field}.written`);
  if (!validDiff(w.count, w.paths)) throw new Error(`${field}.written: {count, paths ≤ ${MAX_DIFF_PATHS}}`);
  return c as unknown as AppliedCloth;
}
/** #115: what a `rig-parts build` Apply measured, recorded per Apply. `wallMs` is the build's own wall clock (assemble → rig → check). */
export interface AppliedAssembled { wallMs: number | null; recomposite: { before: Record<string, number> | null; after: Record<string, number> | null }; partsChanged: string[]; seamPairs: string[] }
const MAX_SEAM_PAIR_LINES = 64;
const RECOMPOSITE_KEYS = 'error_px,hole_count,mean_abs,uncovered_error_px,within_share';
export function parseAssembled(v: unknown, field: string): void {
  const a = exact(v, 'partsChanged,recomposite,seamPairs,wallMs', field);
  if (a.wallMs !== null && !count(a.wallMs)) throw new Error(`${field}.wallMs: whole ms or null`);
  const r = exact(a.recomposite, 'after,before', `${field}.recomposite`);
  for (const side of ['before', 'after'] as const) if (r[side] !== null) { const f = exact(r[side], RECOMPOSITE_KEYS, `${field}.recomposite.${side}`); if (!Object.values(f).every(n => typeof n === 'number' && Number.isFinite(n))) throw new Error(`${field}.recomposite.${side}: numbers`); }
  if (!stringList(a.partsChanged, MAX_DIFF_PATHS)) throw new Error(`${field}.partsChanged: at most ${MAX_DIFF_PATHS} part names`);
  if (!stringList(a.seamPairs, MAX_SEAM_PAIR_LINES, 4000)) throw new Error(`${field}.seamPairs: at most ${MAX_SEAM_PAIR_LINES} lines`);
}
