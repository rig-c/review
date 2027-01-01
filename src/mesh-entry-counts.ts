/** Counts from the producer report and the selected compiled mesh attachment. */
import { isJsonObject as isObject } from './setup-mesh.ts';
import { entryValue } from './mesh-entry-fields.ts';

/** `remesh.json`'s part counts (spec `rig-parts-remesh/1`, `target.before` / `target.after`). */
export interface MeshCounts { vertices: number; triangles: number; hull: number }
export interface RemeshCounts { part: string; before: MeshCounts; after: MeshCounts }

export function count(n: unknown): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
}

function counts(v: unknown): MeshCounts | null {
  if (!isObject(v)) return null;
  const vertices = entryValue(v, ['vertices']), triangles = entryValue(v, ['triangles']), hull = entryValue(v, ['hull']);
  return count(vertices) && count(triangles) && count(hull) ? { vertices, triangles, hull } : null;
}

/** The part and its before/after counts, or null when the document does not carry them in that shape. */
export function remeshCounts(doc: unknown): RemeshCounts | null {
  if (!isObject(doc) || entryValue(doc, ['spec']) !== 'rig-parts-remesh/1') return null;
  const part = entryValue(doc, ['request', 'part']);
  if (typeof part !== 'string' || !part) return null;
  const before = counts(entryValue(doc, ['target', 'before'])), after = counts(entryValue(doc, ['target', 'after']));
  return before && after ? { part, before, after } : null;
}
export const countsText = (c: MeshCounts) => `v ${c.vertices} · t ${c.triangles} · hull ${c.hull}`;

function triangleCount(indices: unknown): number | null {
  if (!Array.isArray(indices) || indices.length % 3) return null;
  for (let i = 0; i < indices.length; i++) if (!Object.hasOwn(indices, i) || !count(indices[i])) return null;
  return indices.length / 3;
}

/**
 * The triangles of a slot's mesh attachment in a compiled model (`rigc-compiled/3`: `skins[].attachments.<slot>.<name>`
 * with `kind: "mesh"` and a flat `triangles` index list): the attachment named like the slot when there is one, else
 * the slot's only mesh attachment. Null when the slot draws no mesh.
 */
export function modelMeshTriangles(model: unknown, slot: string): number | null {
  const skins = isObject(model) ? entryValue(model, ['skins']) : undefined;
  if (!Array.isArray(skins)) return null;
  const found: { name: string; indices: unknown }[] = [];
  for (let i = 0; i < skins.length; i++) {
    if (!Object.hasOwn(skins, i)) continue;
    const skin = skins[i];
    const attachments = isObject(skin) ? entryValue(skin, ['attachments', slot]) : undefined;
    if (!isObject(attachments)) continue;
    for (const [name, a] of Object.entries(attachments)) {
      if (isObject(a) && entryValue(a, ['kind']) === 'mesh') found.push({ name, indices: entryValue(a, ['triangles']) });
    }
  }
  const chosen = found.find(f => f.name === slot) ?? (found.length === 1 ? found[0] : undefined);
  return triangleCount(chosen?.indices);
}
/**
 * Bar 1 (#106): the revision's triangle count — the compiled model's attachment — equals `remesh.json`'s after-count,
 * and the overlay draws that many triangles for the slot. Each figure is shown; a missing one is said by name.
 */
export function triangleAgreement(remesh: RemeshCounts | null, model: number | null, overlay: number | null): { ok: boolean; line: string } {
  if (!remesh) return { ok: false, line: 'MESH_COUNTS_UNAVAILABLE: remesh.json carries no part counts' };
  const after = remesh.after.triangles, show = (n: number | null) => (n === null ? 'not read' : String(n));
  const ok = count(after) && model === after && overlay === after;
  return { ok, line: `${ok ? 'MESH_COUNTS_AGREE' : 'MESH_COUNTS_DIFFER'}: remesh.json after t ${after} · revision model t ${show(model)} · overlay draws ${show(overlay)} triangle(s) on ${remesh.part}` };
}

/** What the panel says after an Apply: the producer's line verbatim on a refusal (bar 2), the counts on a build. */
export function meshApplyOutcome(result: { status: string; error?: string; producerLine?: string | null; exitCode?: number | null; remesh?: RemeshCounts | null; id?: string }): { text: string; error: boolean } {
  if (result.status !== 'built') return { text: result.producerLine ?? result.error ?? `REBUILD_FAILED: exit ${result.exitCode ?? '?'}`, error: true };
  const c = result.remesh;
  return { text: c ? `Remeshed ${c.part}: ${countsText(c.before)} → ${countsText(c.after)} (remesh.json) · Reset returns to the inspected build` : 'Remeshed · remesh.json carries no part counts', error: false };
}
