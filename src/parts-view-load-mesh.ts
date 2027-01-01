import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { PNG } from 'pngjs';
import { safeFile } from './manifest-folder.ts';
import { packagePath } from './manifest-path.ts';
import type { LocalFile, ViewItem } from './parts-view-types.ts';
import { record, finite as finiteAtLeast } from './value-checks.ts';

type Refuse = (code: string, reason: string) => never;

function reportRow(reports: unknown, name: string, refuse: Refuse): Record<string, unknown> {
  const rows = Array.isArray(reports) ? reports.filter((r, i) =>
    Object.hasOwn(reports, i) && record(r) && Object.hasOwn(r, 'part') && r.part === name) : [];
  if (rows.length > 1) refuse('PARTS_MESH_REPORT_AMBIGUOUS', `${name}: found ${rows.length} report rows; required at most one`);
  return record(rows[0]) ?? {};
}

/** Exact attachment identity and UV-derived geometry; never reconstruct through weights. */
export function attachPartMeshes(raw: unknown, items: ViewItem[], reports: unknown, refuse: Refuse): void {
  const rig = record(raw);
  const skins = rig && Object.hasOwn(rig, 'skins') && record(rig.skins);
  if (!skins) refuse('PARTS_MESH_MALFORMED', 'rig.json requires skins object');
  const byName = new Map(items.map(i => [i.name, i]));
  for (const slots of Object.values(skins!)) for (const attachments of Object.values(record(slots) ?? {})) {
    for (const [name, value] of Object.entries(record(attachments) ?? {})) {
      const a = record(value);
      if (!a || !Object.hasOwn(a, 'type') || a.type !== 'mesh') continue;
      const item = byName.get(name);
      if (!item) refuse('PARTS_MESH_UNKNOWN_PART', `${name}: found mesh; required a part in parts.json`);
      if (item!.mesh || item!.meshUnavailable) refuse('PARTS_MESH_AMBIGUOUS', `${name}: found multiple meshes; required one attachment`);
      if (!Object.hasOwn(a, 'width') || !finiteAtLeast(a.width, 1) || !Number.isSafeInteger(a.width) ||
          !Object.hasOwn(a, 'height') || !finiteAtLeast(a.height, 1) || !Number.isSafeInteger(a.height) ||
          !Object.hasOwn(a, 'image') || typeof a.image !== 'string') refuse('PARTS_MESH_SIZE', `${name}: found invalid raster declaration; required image and positive integer dimensions`);
      if (Object.hasOwn(a, 'generator')) {
        if (!record(a.generator) || Object.hasOwn(a, 'uvs')) refuse('PARTS_MESH_UV', `${name}: found invalid uvs; required nonempty coordinate pairs in [0,1]`);
        if (Object.hasOwn(a, 'triangles')) refuse('PARTS_MESH_TRIANGLE', `${name}: found invalid triangles; required nonempty index triples`);
        reportRow(reports, name, refuse);
        item!.meshUnavailable = 'PARTS_MESH_GENERATED';
        continue;
      }
      const uv = Object.hasOwn(a, 'uvs') ? a.uvs : undefined;
      const triangles = Object.hasOwn(a, 'triangles') ? a.triangles : undefined;
      if (!Array.isArray(uv) || !uv.length || uv.length % 2) refuse('PARTS_MESH_UV', `${name}: found invalid uvs; required nonempty coordinate pairs in [0,1]`);
      for (let i = 0; i < uv.length; i++) {
        const v: unknown = Object.hasOwn(uv, i) ? uv[i] : undefined;
        if (!finiteAtLeast(v, 0) || v > 1) refuse('PARTS_MESH_UV', `${name}: found ${String(v)}; required UV in [0,1]`);
      }
      const count = uv.length / 2;
      if (!Array.isArray(triangles) || !triangles.length || triangles.length % 3) refuse('PARTS_MESH_TRIANGLE', `${name}: found invalid triangles; required nonempty index triples`);
      for (let i = 0; i < triangles.length; i++) {
        const v: unknown = Object.hasOwn(triangles, i) ? triangles[i] : undefined;
        if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v >= count) refuse('PARTS_MESH_TRIANGLE', `${name}: found ${String(v)}; required integer index in [0,${count - 1}]`);
      }
      const row = reportRow(reports, name, refuse), figures: Record<string, unknown> = {};
      for (const field of ['mode', 'vertices', 'triangles', 'art_coverage', 'stray_cleared']) if (Object.hasOwn(row, field)) figures[field] = row[field];
      item!.mesh = { vertices: (uv as number[]).map((v, i) => v * (i % 2 ? a.height as number : a.width as number)), triangles: triangles as number[], figures, width: a.width as number, height: a.height as number, image: a.image as string };
    }
  }
}

/** Prove the crop window in the mesh raster byte-for-byte; accept no inferred producer padding. */
export async function locateMeshRasters(rig: unknown, root: string, items: ViewItem[], images: string[], files: LocalFile[], refuse: Refuse): Promise<void> {
  const directory = record(rig)?.images;
  for (const item of items) {
    const mesh = item.mesh; if (!mesh) continue;
    let path: string;
    try {
      // Validate both literal components before joining: normalization must not hide traversal.
      path = await safeFile(root, `${packagePath(directory, 'rig.images')}/${packagePath(mesh.image, 'mesh.image')}`);
    } catch { return refuse('PARTS_MESH_IMAGE_PATH', `${item.name}: found unavailable or unsafe rig image; required a literal local raster inside the rig directory`); }
    const bytes = await readFile(path);
    let image: ReturnType<typeof PNG.sync.read>, part: ReturnType<typeof PNG.sync.read>;
    try {
      const partBytes = await readFile(images[item.index]!);
      image = PNG.sync.read(bytes); part = PNG.sync.read(partBytes);
      // Retain all sixteen bits where present; 8-bit downsampling would hide a differing sample.
      if (image.depth === 16) image = PNG.sync.read(bytes, { skipRescale: true });
      if (part.depth === 16) part = PNG.sync.read(partBytes, { skipRescale: true });
    }
    catch { return refuse('PARTS_MESH_IMAGE_FORMAT', `${item.name}: found undecodable PNG; required PNG raster`); }
    if (image.width !== mesh.width || image.height !== mesh.height) refuse('PARTS_MESH_IMAGE_SIZE', `${item.name}: found ${image.width}×${image.height}; required ${mesh.width}×${mesh.height}`);
    const ox = (mesh.width - part.width) / 2, oy = (mesh.height - part.height) / 2;
    if (part.width !== item.w || part.height !== item.h || ox < 0 || oy < 0 || !Number.isInteger(ox) || !Number.isInteger(oy)) refuse('PARTS_MESH_IMAGE_MISMATCH', `${item.name}: found incompatible raster window ${ox},${oy}; required a centred integer window of ${item.w}×${item.h}`);
    const raster = image.data, original = part.data;
    const rasterScale = image.depth === 16 ? 1 : 257, partScale = part.depth === 16 ? 1 : 257;
    for (let y = 0; y < image.height; y++) for (let x = 0; x < image.width; x++) {
      const i = (y * image.width + x) * 4;
      const inside = x >= ox && x < ox + part.width && y >= oy && y < oy + part.height;
      const j = ((y - oy) * part.width + x - ox) * 4;
      if (inside ? [0, 1, 2, 3].some(c => raster[i + c]! * rasterScale !== original[j + c]! * partScale) : raster[i + 3] !== 0) refuse('PARTS_MESH_IMAGE_MISMATCH', `${item.name}: first differing rig pixel (${x},${y}) found RGBA [${[...raster.slice(i, i + 4)]}]; required ${inside ? `RGBA [${[...original.slice(j, j + 4)]}]` : 'border alpha 0'}`);
    }
    mesh.vertices = mesh.vertices.map((v, i) => v - (i % 2 ? oy : ox));
    files.push({ abs: path, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
  }
}
