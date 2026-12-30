import { refuse } from './correction-handoff.ts';
import { resolve, dirname, join, basename, relative, sep, posix } from 'node:path';
import { destinationDirectory } from './destination-directory.ts';
import { readFile, realpath, lstat, stat } from 'node:fs/promises';
import { type PartsViewOptions, type ProducerFlag, type LocalFile, type ViewItem, type PartsViewPackage, PARTS_VERDICT_FILE, type ViewPage } from './parts-view-types.ts';
import { existsSync } from 'node:fs';
import { insideRoot, hashBytes, hashFile } from './parts-view-source.ts';
import { meshReportFlags, checkFlags, checkReadings } from './parts-view-flags.ts';
import { record, finite as finiteAtLeast } from './value-checks.ts';
import { safeFile, packagePath, loadReview, type ReviewPackage } from './manifest.ts';
import { PNG } from 'pngjs';
import { createHash } from 'node:crypto';
import { assertOriginalPaintingSize } from './parts-comparison.ts';

/** A part name is a file stem under `parts/`: no separators, no traversal. */
function partFileName(name: string): string {
  if (!name || name === '.' || name === '..' || /[/\\\x00-\x1f]/.test(name)) refuse('PARTS_NAME_INVALID', `part name ${JSON.stringify(name)} is not a file name under parts/`);
  return name + '.png';
}

/** Match canonical input paths, resolving only the destination's parent. Missing
 * directories retain their suffix; the output leaf is never followed through a symlink. */
function verdictDestination(path: string): string {
  const absolute = resolve(path);
  const parent = destinationDirectory(dirname(absolute), 'PARTS_VERDICT_DESTINATION_INVALID: the verdict parent path has a non-directory component or a symlink loop');
  return join(parent, basename(absolute));
}

function parseJson(bytes: Buffer, what: string): unknown {
  try { return JSON.parse(bytes.toString('utf8')); } catch (e) { return refuse('PARTS_FLAGS_MALFORMED', `${what}: ${e instanceof Error ? e.message : String(e)}`); }
}

async function readJsonBytes(abs: string, what: string): Promise<{ bytes: Buffer; value: unknown }> {
  try { const bytes = await readFile(abs); return { bytes, value: JSON.parse(bytes.toString('utf8')) }; }
  catch (e) { return refuse('PARTS_FLAGS_MALFORMED', `${what}: ${e instanceof Error ? e.message : String(e)}`); }
}

/**
 * Flags from the producer files: explicit paths win; otherwise where rig-parts writes them in a build root — `rig`
 * writes `mesh_report.json` beside `parts.json` in `rig/`, and `check` writes `check/check.json` beside `rig/`.
 * `rigDir` is that `rig/` directory (parts mode) or null (atlas mode: explicit paths only, or `buildRoot`'s files).
 */
async function producerFlags(rigDir: string | null, buildRoot: string | null, names: ReadonlySet<string>, options: PartsViewOptions): Promise<{ flags: ProducerFlag[]; readings: ProducerFlag[]; files: LocalFile[]; notes: string[]; meshReport: unknown }> {
  const flags: ProducerFlag[] = [], readings: ProducerFlag[] = [], files: LocalFile[] = [], notes: string[] = [];
  let meshReport: unknown = null;
  // A discovered file must resolve inside the directory it was discovered in; a path given on the command line is the user's own choice.
  const pick = async (explicit: string | undefined, candidates: ([string, string] | null)[], what: string): Promise<string | null> => {
    if (explicit !== undefined) return realpath(resolve(explicit));
    const found = candidates.find((c): c is [string, string] => !!c && existsSync(c[1]));
    return found ? insideRoot(found[0], found[1], 'PARTS_FLAGS_OUTSIDE', what) : null;
  };
  const mesh = await pick(options.meshReport, [rigDir ? [rigDir, join(rigDir, 'mesh_report.json')] : null, buildRoot ? [buildRoot, join(buildRoot, 'rig', 'mesh_report.json')] : null], 'mesh_report.json');
  if (mesh) { const bytes = await readFile(mesh); files.push(hashBytes(mesh, bytes)); meshReport = parseJson(bytes, 'mesh_report.json'); flags.push(...meshReportFlags(meshReport, names)); }
  else notes.push('mesh_report.json');
  const check = await pick(options.check, [rigDir ? [dirname(rigDir), join(dirname(rigDir), 'check', 'check.json')] : null, buildRoot ? [buildRoot, join(buildRoot, 'check', 'check.json')] : null], 'check/check.json');
  if (check) { const bytes = await readFile(check); files.push(hashBytes(check, bytes)); const doc = parseJson(bytes, 'check.json'); flags.push(...checkFlags(doc, names)); readings.push(...checkReadings(doc, names)); }
  else notes.push('check.json');
  return { flags, readings, files, notes, meshReport };
}

/** Exact attachment identity and UV-derived geometry; never reconstruct through weights. */
export function readPartMeshes(raw: unknown, items: ViewItem[], reports: unknown): void {
  const skins = record(record(raw)?.skins);
  if (!skins) refuse('PARTS_MESH_MALFORMED', 'rig.json requires skins object');
  const byName = new Map(items.map(i => [i.name, i]));
  for (const slots of Object.values(skins!)) for (const attachments of Object.values(record(slots) ?? {})) {
    for (const [name, value] of Object.entries(record(attachments) ?? {})) {
      const a = record(value);
      if (a?.type !== 'mesh') continue;
      const item = byName.get(name);
      if (!item) refuse('PARTS_MESH_UNKNOWN_PART', `${name}: found mesh; required a part in parts.json`);
      if (item!.mesh || item!.meshUnavailable) refuse('PARTS_MESH_AMBIGUOUS', `${name}: found multiple meshes; required one attachment`);
      if (!finiteAtLeast(a.width, 1) || !Number.isInteger(a.width) || !finiteAtLeast(a.height, 1) || !Number.isInteger(a.height) || typeof a.image !== 'string') refuse('PARTS_MESH_SIZE', `${name}: found invalid raster declaration; required image and positive integer dimensions`);
      if (Object.hasOwn(a, 'generator')) {
        if (!record(a.generator) || Object.hasOwn(a, 'uvs')) refuse('PARTS_MESH_UV', `${name}: found invalid uvs; required nonempty coordinate pairs in [0,1]`);
        if (Object.hasOwn(a, 'triangles')) refuse('PARTS_MESH_TRIANGLE', `${name}: found invalid triangles; required nonempty index triples`);
        const rows = Array.isArray(reports) ? reports.filter(r => record(r)?.part === name) : [];
        if (rows.length > 1) refuse('PARTS_MESH_REPORT_AMBIGUOUS', `${name}: found ${rows.length} report rows; required at most one`);
        item!.meshUnavailable = 'PARTS_MESH_GENERATED';
        continue;
      }
      const uv = a.uvs, triangles = a.triangles;
      if (!Array.isArray(uv) || !uv.length || uv.length % 2) refuse('PARTS_MESH_UV', `${name}: found invalid uvs; required nonempty coordinate pairs in [0,1]`);
      for (const v of uv as unknown[]) if (!finiteAtLeast(v, 0) || v > 1) refuse('PARTS_MESH_UV', `${name}: found ${String(v)}; required UV in [0,1]`);
      const count = (uv as number[]).length / 2;
      if (!Array.isArray(triangles) || !triangles.length || triangles.length % 3) refuse('PARTS_MESH_TRIANGLE', `${name}: found invalid triangles; required nonempty index triples`);
      for (const v of triangles as unknown[]) if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v >= count) refuse('PARTS_MESH_TRIANGLE', `${name}: found ${String(v)}; required integer index in [0,${count - 1}]`);
      const rows = Array.isArray(reports) ? reports.filter(r => record(r)?.part === name) : [];
      if (rows.length > 1) refuse('PARTS_MESH_REPORT_AMBIGUOUS', `${name}: found ${rows.length} report rows; required at most one`);
      const row = record(rows[0]) ?? {}, figures: Record<string, unknown> = {};
      for (const field of ['mode', 'vertices', 'triangles', 'art_coverage', 'stray_cleared']) if (Object.hasOwn(row, field)) figures[field] = row[field];
      item!.mesh = { vertices: (uv as number[]).map((v, i) => v * (i % 2 ? a.height as number : a.width as number)), triangles: triangles as number[], figures, width: a.width as number, height: a.height as number, image: a.image as string };
    }
  }
}

/** Prove the crop window in the mesh raster byte-for-byte; accept no inferred producer padding. */
async function locateMeshRasters(rig: unknown, root: string, items: ViewItem[], images: string[], files: LocalFile[]): Promise<void> {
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

/** Resolve the existing inline declaration, or the frozen adjacent sidecar only when absent. */
export async function resolvePartsPaintingInRig(root: string, manifestBytes: Buffer,
  read: (absolute: string, kind: 'sidecar' | 'painting') => Promise<Buffer> = absolute => readFile(absolute),
): Promise<{paintingInRig?: PartsViewPackage['paintingInRig']; files: LocalFile[]; sidecar?: true}> {
  const doc = record(JSON.parse(manifestBytes.toString('utf8')));
  if (!doc) return refuse('PARTS_JSON_MALFORMED', 'parts.json must be an object');
  const size = doc.rig_size;
  const rigSize = Array.isArray(size) && size.length === 2 && size.every(n => finiteAtLeast(n, 1)) ? size : null;
  const files: LocalFile[] = [];
  let d = record(doc.painting_in_rig), sidecar: true | undefined;
  if (Object.hasOwn(doc, 'painting_in_rig')) {
    if (!d || Object.keys(d).length !== 3) refuse('PARTS_DIFFERENCE_PROVENANCE', 'declared path, lowercase SHA-256 and lanczos3-rgb-opaque required');
  } else {
    const declaredPath = join(root, 'painting_in_rig.json');
    const info = await lstat(declaredPath).catch(error => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      return refuse('PARTS_DIFFERENCE_PATH', 'sidecar must be readable inside the package');
    });
    if (!info) return {files};
    const abs = await safeFile(root, 'painting_in_rig.json').catch(() => refuse('PARTS_DIFFERENCE_PATH', 'sidecar must be readable inside the package'));
    const bytes = await read(abs, 'sidecar').catch(error => {
      if (['ENOENT', 'EACCES', 'EPERM', 'EISDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) return refuse('PARTS_DIFFERENCE_PATH', 'sidecar must be readable inside the package');
      throw error;
    });
    try { d = record(JSON.parse(bytes.toString('utf8'))); }
    catch { refuse('PARTS_DIFFERENCE_PROVENANCE', 'sidecar must be a JSON declaration'); }
    const keys = ['schema', 'manifest_sha256', 'path', 'sha256', 'resample', 'rig_size'];
    if (!d || Object.keys(d).length !== keys.length || !keys.every(key => Object.hasOwn(d!, key)) ||
        d.schema !== 'rig-parts-painting-reference/1' || typeof d.manifest_sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(d.manifest_sha256)) {
      refuse('PARTS_DIFFERENCE_PROVENANCE', 'sidecar requires the six frozen painting reference fields');
    }
    if (d!.manifest_sha256 !== hashBytes(join(root, 'parts.json'), manifestBytes).sha256) refuse('PARTS_DIFFERENCE_HASH', 'sidecar manifest hash differs');
    const declaredSize = d!.rig_size;
    if (!Array.isArray(declaredSize) || declaredSize.length !== 2 || !declaredSize.every(n => Number.isSafeInteger(n) && n > 0) ||
        !rigSize || declaredSize.some((n, i) => n !== rigSize[i])) refuse('PARTS_DIFFERENCE_SIZE', 'sidecar rig_size must equal parts.json rig_size');
    files.push({...hashBytes(abs, bytes), declaredPath});
    sidecar = true;
  }
  if (!d || typeof d.path !== 'string' || typeof d.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(d.sha256) || d.resample !== 'lanczos3-rgb-opaque') {
    refuse('PARTS_DIFFERENCE_PROVENANCE', 'declared path, lowercase SHA-256 and lanczos3-rgb-opaque required');
  }
  try { packagePath(d!.path, 'painting_in_rig'); } catch { refuse('PARTS_DIFFERENCE_PATH', 'literal portable inside-package path required'); }
  const declaredPath = join(root, d!.path as string);
  const unreadable = () => refuse('PARTS_DIFFERENCE_PATH', 'declared painting must be readable inside the package');
  const abs = await safeFile(root, d!.path as string).catch(unreadable);
  const bytes = await read(abs, 'painting').catch(error => {
    if (['ENOENT', 'EACCES', 'EPERM', 'EISDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) return unreadable();
    throw error;
  }), sha256 = hashBytes(abs, bytes).sha256;
  if (sha256 !== d!.sha256) refuse('PARTS_DIFFERENCE_HASH', 'declared painting hash differs');
  let png: PNG;
  try { png = PNG.sync.read(bytes); } catch { return refuse('PARTS_DIFFERENCE_PNG', 'declared painting must be RGBA8 PNG'); }
  if (bytes[24] !== 8 || bytes[25] !== 6) refuse('PARTS_DIFFERENCE_PNG', 'declared painting must be RGBA8 PNG');
  if (!rigSize || !rigSize.every(Number.isSafeInteger) || png.width !== rigSize[0] || png.height !== rigSize[1]) refuse('PARTS_DIFFERENCE_SIZE', 'declared painting dimensions must equal integer rig_size');
  for (let i = 3; i < png.data.length; i += 4) if (png.data[i] !== 255) refuse('PARTS_DIFFERENCE_ALPHA', 'declared painting must have alpha 255');
  const paintingInRig = {abs, declaredPath, bytes: bytes.length, sha256, width: png.width, height: png.height};
  files.push(paintingInRig);
  return {paintingInRig, files, ...(sidecar ? {sidecar} : {})};
}

async function loadPartsMode(root: string, options: PartsViewOptions): Promise<PartsViewPackage> {
  const partsJson = await insideRoot(root, join(root, 'parts.json'), 'PARTS_FILE_OUTSIDE', 'parts.json');
  const { bytes: partsBytes, value: partsRaw } = await readJsonBytes(partsJson, 'parts.json');
  const doc = record(partsRaw);
  const list = doc?.parts;
  if (!doc || !Array.isArray(list)) return refuse('PARTS_JSON_MALFORMED', 'parts.json has no parts[] array');
  const size = doc.rig_size;
  const rigSize: [number, number] | null = Array.isArray(size) && size.length === 2 && finiteAtLeast(size[0], 1) && finiteAtLeast(size[1], 1) ? [size[0], size[1]] : null;
  const items: ViewItem[] = [], imagePaths: string[] = [], files: LocalFile[] = [hashBytes(partsJson, partsBytes)];
  const seen = new Set<string>();
  for (const [index, raw] of list.entries()) {
    const p = record(raw);
    if (!p || typeof p.name !== 'string' || !finiteAtLeast(p.x, -1e9) || !finiteAtLeast(p.y, -1e9) || !finiteAtLeast(p.w, 1) || !finiteAtLeast(p.h, 1)) refuse('PARTS_JSON_MALFORMED', `parts[${index}] needs name, x, y, w, h`);
    const part = p as { name: string; x: number; y: number; w: number; h: number };
    if (seen.has(part.name)) refuse('PARTS_JSON_MALFORMED', `part ${part.name} appears twice`);
    seen.add(part.name);
    const abs = join(root, 'parts', partFileName(part.name));
    if (!existsSync(abs)) refuse('PARTS_IMAGE_MISSING', `parts/${part.name}.png is named in parts.json and is not on disk`);
    // Resolved to its current real path inside root before hashing; full path-replacement pinning stays tracked in #479.
    const real = await insideRoot(root, abs, 'PARTS_IMAGE_OUTSIDE', `parts/${part.name}.png`);
    files.push(await hashFile(real));
    imagePaths.push(real);
    items.push({ name: part.name, index, x: part.x, y: part.y, w: part.w, h: part.h, image: true });
  }
  const {paintingInRig, files: paintingFiles} = await resolvePartsPaintingInRig(root, partsBytes);
  files.push(...paintingFiles);
  let painting:PartsViewPackage['painting'];if(options.painting){
    // Both paths are physical: a user-designated alias to an inside file is valid,
    // while a link reaching outside is refused before any painting bytes are read.
    let abs:string,bytes:Buffer;try{
      const paintingRoot = options.paintingRoot !== undefined ? await realpath(resolve(options.paintingRoot)) : root;
      abs = await insideRoot(paintingRoot, resolve(options.painting), 'PARTS_PAINTING_OUTSIDE', 'painting');
      packagePath(relative(paintingRoot, abs).split(sep).join('/'), 'painting');
      bytes = await readFile(abs);
    }catch(error){if(error instanceof Error&&error.message.startsWith('PARTS_PAINTING_OUTSIDE:'))throw error;refuse('PARTS_PAINTING_UNAVAILABLE','painting must be a readable portable package PNG');}
    let png:PNG;try{png=PNG.sync.read(bytes!);}catch{refuse('PARTS_PAINTING_PNG','painting must be a valid PNG');}
    assertOriginalPaintingSize(png!.width,png!.height,rigSize,doc.scale_rig_per_source);
    const file={abs:abs!,bytes:bytes!.length,sha256:createHash('sha256').update(bytes!).digest('hex')};painting={...file,width:png!.width,height:png!.height};files.push(file);
  }
  const { flags, readings, files: flagFiles, notes, meshReport } = await producerFlags(root, null, seen, options);
  const protectedPaths = [join(root, 'rig.json'), join(root, 'config.json'), join(root, 'review.json'), join(root, 'report.json')];
  if (basename(root) === 'rig') protectedPaths.push(...['parts.json', 'config.json', 'review.json', 'report.json'].map(name => join(dirname(root), name)));
  if (options.rig !== undefined) protectedPaths.push(resolve(options.rig));
  const verdictPath = options.verdict ? verdictDestination(options.verdict) : join(root, PARTS_VERDICT_FILE);
  await assertVerdictDestination({ files, flagFiles, protectedPaths, verdictPath });
  const rigPath = options.rig !== undefined ? await realpath(resolve(options.rig)) : existsSync(join(root, 'rig.json')) ? await insideRoot(root, join(root, 'rig.json'), 'PARTS_MESH_OUTSIDE', 'rig.json') : null;
  if (rigPath) {
    const report = notes.includes('mesh_report.json') ? undefined : flagFiles[0];
    const rigBytes = await readFile(rigPath);
    let rig: unknown;
    try { rig = JSON.parse(rigBytes.toString('utf8')); }
    catch (e) { return refuse('PARTS_MESH_MALFORMED', `rig.json: ${e instanceof Error ? e.message : String(e)}`); }
    readPartMeshes(rig, items, report ? meshReport : null);
    await locateMeshRasters(rig, dirname(rigPath), items, imagePaths, files);
    // Bind exactly the bytes parsed above, even if the path is replaced during raster checks.
    files.push({ abs: rigPath, bytes: rigBytes.length, sha256: createHash('sha256').update(rigBytes).digest('hex') });
    if (report) files.push(report);
  }
  return { ...(paintingInRig?{paintingInRig}:{}),...(painting?{painting}:{}),mode: 'parts', root, title: basename(root) === 'rig' ? basename(dirname(root)) : basename(root), rigSize, items, pages: [], flags, readings, files, flagFiles, flagNotes: notes, protectedPaths, verdictPath, imagePaths, pagePaths: [] };
}

async function loadAtlasMode(input: string, options: PartsViewOptions): Promise<PartsViewPackage> {
  if(options.painting)refuse('PARTS_PAINTING_UNAVAILABLE','atlas regions have no rig placement; use a pre-rig parts package');
  const p = await loadReview(input);
  if (!p.manifest.model) return refuse('PARTS_VIEW_NO_ATLAS', `${input} holds neither parts.json nor a compiled model with pages`);
  return loadPartsAtlas(p, options);
}

/** Atlas inspector bound to an already loaded package; never rediscover a different source. */
export async function loadPartsAtlas(p: ReviewPackage, options: PartsViewOptions = {}): Promise<PartsViewPackage> {
  const modelPath = p.manifest.model;
  if (!modelPath) return refuse('PARTS_VIEW_NO_ATLAS', `The inspected package holds no compiled model with pages`);
  const modelAbs = await safeFile(p.root, modelPath);
  const modelBytes = await readFile(modelAbs);
  const model = record(JSON.parse(modelBytes.toString('utf8')));
  const pagesRaw = model?.pages;
  if (!Array.isArray(pagesRaw)) return refuse('PARTS_VIEW_NO_ATLAS', `${modelPath} declares no pages`);
  const pages: ViewPage[] = [], pagePaths: string[] = [], items: ViewItem[] = [], files: LocalFile[] = [hashBytes(modelAbs, modelBytes)];
  const names = new Set<string>();
  for (const raw of pagesRaw) {
    const page = record(raw);
    if (!page || typeof page.name !== 'string' || !finiteAtLeast(page.width, 1) || !finiteAtLeast(page.height, 1) || !Array.isArray(page.regions)) continue;
    const abs = await safeFile(p.root, posix.join(posix.dirname(modelPath), page.name));
    const index = pages.length;
    pages.push({ name: page.name, width: page.width, height: page.height, index });
    pagePaths.push(abs);
    files.push(await hashFile(abs));
    for (const value of page.regions) {
      const r = record(value);
      if (!r || typeof r.name !== 'string' || !finiteAtLeast(r.x, 0) || !finiteAtLeast(r.y, 0) || !finiteAtLeast(r.width, 1) || !finiteAtLeast(r.height, 1)) continue;
      items.push({ name: r.name, index: items.length, x: r.x, y: r.y, w: r.width, h: r.height, page: page.name, degrees: typeof r.degrees === 'number' ? r.degrees : 0 });
      names.add(r.name);
    }
  }
  // A build root opens as its check package (#149); its own rig/ and check/ hold the flags.
  const buildRoot = p.buildRoot ?? null;
  const { flags, readings, files: flagFiles, notes } = await producerFlags(null, buildRoot, names, options);
  const protectedPaths = [...p.files].map(path => resolve(p.root, path));
  protectedPaths.push(...['rig.json', 'config.json', 'report.json', 'review.json'].map(name => join(p.root, name)));
  if (p.handoff) protectedPaths.push(...p.handoff.record.files.map(file => resolve(p.root, file.path)));
  if (buildRoot) protectedPaths.push(...['parts.json', 'config.json', 'rig/rig.json', 'rig/parts.json'].map(name => join(buildRoot, name)));
  return { mode: 'atlas', root: p.root, title: p.manifest.title, rigSize: null, items, pages, flags, readings, files, flagFiles, flagNotes: notes, protectedPaths, verdictPath: options.verdict ? verdictDestination(options.verdict) : join(dirname(modelAbs), PARTS_VERDICT_FILE), imagePaths: [], pagePaths };
}

/**
 * Parts mode: a directory holding `parts.json`, or a build root whose `rig/` holds it (assemble writes
 * `<out>/rig/parts.json`). Anything else — a review package, a `check/` folder — is read for its atlas.
 */
export async function loadPartsView(input: string, options: PartsViewOptions = {}): Promise<PartsViewPackage> {
  const abs = await realpath(resolve(input)).catch(() => refuse('PARTS_VIEW_INPUT_MISSING', `${input} does not exist`));
  if ((await stat(abs)).isDirectory()) {
    if (existsSync(join(abs, 'parts.json'))) return checkedVerdict(await loadPartsMode(abs, options));
    if (existsSync(join(abs, 'rig', 'parts.json')) && !existsSync(join(abs, 'review.json'))) return checkedVerdict(await loadPartsMode(join(abs, 'rig'), options));
  }
  return checkedVerdict(await loadAtlasMode(input, options));
}

/** Opening is narrower than loading: keep embedded atlas inspection and saved verdict reads available. */
export function assertPartsCanOpen(pkg: Pick<PartsViewPackage, 'mode'>): void {
  if (pkg.mode === 'atlas') refuse('PARTS_ATLAS_NOT_CARRIED', 'atlas inspection is not available in the parts workspace; open the rig review instead.');
}

/** Compare names, real paths (including parent links), and filesystem identities before creating output. */
export async function assertVerdictDestination(pkg: Pick<PartsViewPackage, 'files' | 'flagFiles' | 'protectedPaths' | 'verdictPath'>, destination = pkg.verdictPath): Promise<void> {
  const target = resolve(destination);
  const targetReal = await realpath(target).catch((e: NodeJS.ErrnoException) => { if (e.code !== 'ENOENT') throw e; return null; });
  const targetStat = await stat(target, { bigint: true }).catch((e: NodeJS.ErrnoException) => { if (e.code !== 'ENOENT') throw e; return null; });
  const parent = await realpath(dirname(target)).catch((e: NodeJS.ErrnoException) => { if (e.code !== 'ENOENT') throw e; return null; });
  for (const path of [...pkg.files, ...pkg.flagFiles].map(file => file.abs).concat(pkg.protectedPaths ?? [])) {
    const input = resolve(path);
    const real = await realpath(input).catch((e: NodeJS.ErrnoException) => { if (e.code !== 'ENOENT') throw e; return null; });
    const sameName = target === input || (real !== null && (targetReal === real || (parent !== null && join(parent, basename(target)) === real)));
    const identity = targetStat && real ? await stat(real, { bigint: true }) : null;
    if (sameName || (targetStat && identity && targetStat.dev === identity.dev && targetStat.ino === identity.ino)) refuse('PARTS_VERDICT_INPUT_COLLISION', `${basename(target)} is a protected input; choose a separate verdict file`);
  }
}

async function checkedVerdict(pkg: PartsViewPackage): Promise<PartsViewPackage> {
  await assertVerdictDestination(pkg);
  return pkg;
}
