import { type ProducerFlag } from './parts-view-types.ts';
import { refuse } from './correction-handoff.ts';
import { record, finite as finiteAtLeast } from './value-checks.ts';

/** Faint islands (rig-parts #326) from `mesh_report.json` rows, on the parts the view holds. */
export function meshReportFlags(rows: unknown, names: ReadonlySet<string>): ProducerFlag[] {
  if (!Array.isArray(rows)) refuse('PARTS_FLAGS_MALFORMED', 'mesh_report.json is not an array of rows');
  const flags: ProducerFlag[] = [];
  for (const raw of rows as unknown[]) {
    const row = record(raw);
    if (!row || typeof row.part !== 'string' || !names.has(row.part)) continue;
    const faint = record(record(row.contour)?.bridges)?.faint;
    if (!Array.isArray(faint)) continue;
    faint.forEach((value, i) => {
      const f = record(value), box = f?.box;
      if (!f || !finiteAtLeast(f.art, 0) || !finiteAtLeast(f.maxAlpha, 0) || !Array.isArray(box) || box.length !== 4 || !box.every(n => finiteAtLeast(n, 0))) return;
      flags.push({ id: `faint:${i}`, item: row.part as string, source: 'mesh_report', kind: 'faint', art: f.art, maxAlpha: f.maxAlpha, box: box as [number, number, number, number] });
    });
  }
  return flags;
}

/** check.json fields that hold a bone name, never a part's, even when a bone shares a part's name (`hairpin`). */
const BONE_FIELDS = new Set(['bone', 'bones', 'root', 'tip', 'link', 'links', 'head_bone']);
/** check.json lists that are problem lines by themselves (rig-parts STABILITY: written when a bar fails or on request). */
const PROBLEM_LISTS = new Set(['seam_pairs', 'figure_openings']);
/** Gate statuses that report a problem; PASS, CLEAR, SKIP and REPORTED do not (rig-parts `CheckStatus`). */
export const PROBLEM_STATUSES = new Set(['FAIL', 'WARN']);

/**
 * The lines of `check.json` that report a problem and name a held part: a gate whose `status` is FAIL or WARN, or an
 * entry of `seam_pairs` / `figure_openings`. Every object inside that names a part by a string field (or a string in
 * an array field), bone fields excepted, is quoted as the producer wrote it. A passing gate is not a flag.
 */
export function checkFlags(doc: unknown, names: ReadonlySet<string>): ProducerFlag[] {
  const flags: ProducerFlag[] = [];
  const walk = (value: unknown, path: string, depth: number, root: string, status: string | null): void => {
    if (depth > 32) return;
    if (Array.isArray(value)) { value.forEach((v, i) => walk(v, `${path}[${i}]`, depth + 1, root, status)); return; }
    const obj = record(value);
    if (!obj) return;
    const named = new Set<string>();
    for (const [k, v] of Object.entries(obj)) {
      if (BONE_FIELDS.has(k)) continue;
      if (typeof v === 'string' && names.has(v)) named.add(v);
      else if (Array.isArray(v)) for (const s of v) if (typeof s === 'string' && names.has(s)) named.add(s);
    }
    if (named.size) {
      const text = JSON.stringify(obj);
      const line = text.length > 600 ? text.slice(0, 599) + '…' : text;
      for (const item of named) flags.push({ id: `check:${path}`, item, source: 'check', kind: 'check', path, line, root, status, entry: obj });
    }
    for (const [k, v] of Object.entries(obj)) if (v && typeof v === 'object') walk(v, `${path}.${k}`, depth + 1, root, status);
  };
  for (const [key, value] of Object.entries(record(doc) ?? {})) {
    const status = record(value)?.status;
    if (typeof status === 'string' ? PROBLEM_STATUSES.has(status) : PROBLEM_LISTS.has(key)) walk(value, key, 0, key, typeof status === 'string' ? status : null);
  }
  return flags;
}

/** Additive check-row metadata is authoritative only as a complete valid tuple.
 * Walk all roots (including PASS/SKIP), nested arrays, sets and requirements.lines.
 * Legacy extraction and verdict IDs deliberately remain in checkFlags above.
 */
export function checkReadings(doc: unknown, names: ReadonlySet<string>): ProducerFlag[] {
  const rows: ProducerFlag[] = [];
  let labelled = false;
  const visit = (value: unknown, path: string, root: string, status: string | null, row = false, depth = 0): void => {
    if (depth > 32) return;
    if (Array.isArray(value)) { value.forEach((v, i) => visit(v, `${path}[${i}]`, root, status, true, depth + 1)); return; }
    const obj = record(value); if (!obj) return;
    const hasMetadata = ['row_scope', 'row_kind', 'row_subjects'].some(k => Object.hasOwn(obj, k));
    labelled ||= hasMetadata;
    // Preserve failed/warning root gates even when only their child rows carry metadata.
    const unlabelledProblemRoot = path === root && !hasMetadata && PROBLEM_STATUSES.has(String(obj.status));
    if (hasMetadata || row || unlabelledProblemRoot) {
      const scope = obj.row_scope, kind = obj.row_kind, subjects = obj.row_subjects;
      const valid = ['part', 'pair', 'rig'].includes(String(scope)) && ['finding', 'evidence'].includes(String(kind)) &&
        Array.isArray(subjects) && subjects.length === (scope === 'part' ? 1 : scope === 'pair' ? 2 : 0) &&
        subjects.every(s => typeof s === 'string' && s.length > 0 && names.has(s)) && new Set(subjects).size === subjects.length;
      const classification = !valid ? 'unclassified' : scope === 'rig' || kind === 'evidence' ? 'evidence' : scope === 'part' ? 'part' : 'pair';
      // Invalid/missing metadata or any unheld subject has no implied attribution. Keep the whole row globally unclassified.
      const items = valid ? (subjects as string[]).filter(s => names.has(s)) : [];
      for (const item of items.length ? items : ['']) rows.push({id: `check:${path}`, item, source:'check', kind:'check', path, root, status, entry:obj, line:JSON.stringify(obj), classification});
    }
    for (const [key, child] of Object.entries(obj)) {
      // requirements.lines is the producer's dictionary of individual rows, not an array.
      if (key === 'lines' && /(?:^|\.)requirements$/.test(path) && record(child)) {
        for (const [name, entry] of Object.entries(child as Record<string, unknown>)) visit(entry, `${path}.lines.${name}`, root, status, true, depth + 1);
      } else visit(child, path ? `${path}.${key}` : key, root, status, false, depth + 1);
    }
  };
  for (const [root, value] of Object.entries(record(doc) ?? {})) visit(value, root, root, typeof record(value)?.status === 'string' ? record(value)!.status as string : null);
  return labelled ? rows : checkFlags(doc, names).map(f => ({...f, classification:'unclassified' as const, ...(f.kind === 'check' ? {line:JSON.stringify(f.entry)} : {})}));
}
