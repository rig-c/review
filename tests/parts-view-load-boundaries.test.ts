import { expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadPartsView, readPartMeshes, resolvePartsPaintingInRig } from '../src/parts-view-load.ts';
import type { ViewItem } from '../src/parts-view-types.ts';

async function fixture(check: (dir: string) => Promise<void>) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'parts-view-load-')));
  try { await check(dir); } finally { await rm(dir, { recursive: true, force: true }); }
}

test('discovered rig must stay in the selected build, including through a directory link', () => fixture(async dir => {
  const build = join(dir, 'build'), outside = join(dir, 'outside');
  await mkdir(build);
  await mkdir(outside);
  await writeFile(join(outside, 'parts.json'), '{"parts":[]}');
  await symlink(outside, join(build, 'rig'), 'dir');
  expect((await loadPartsView(join(build, 'rig'))).root).toBe(outside);
  await expect(loadPartsView(build)).rejects.toThrow('PARTS_FILE_OUTSIDE');
}));

test('inherited path options cannot choose external producer files or a verdict', () => fixture(async dir => {
  await writeFile(join(dir, 'parts.json'), '{"parts":[]}');
  const options = Object.setPrototypeOf({}, { rig: join(dir, 'absent'), verdict: join(dir, 'parts.json') });
  const pkg = await loadPartsView(dir, options);
  expect(pkg.verdictPath).toBe(join(dir, 'parts-review.json'));
  expect(pkg.files.map(f => f.abs)).toEqual([join(dir, 'parts.json')]);
}));

test('adjacent sidecar checks the exact manifest bytes before reading painting data', () => fixture(async dir => {
  const bytes = Buffer.from('{"rig_size":[1,1],"parts":[]}\n');
  const digest = createHash('sha256').update(bytes).digest('hex');
  await writeFile(join(dir, 'painting_in_rig.json'), JSON.stringify({
    schema: 'rig-parts-painting-reference/1', manifest_sha256: digest, rig_size: [1, 1],
    path: 'missing.png', sha256: 'a'.repeat(64), resample: 'lanczos3-rgb-opaque',
  }));
  await expect(resolvePartsPaintingInRig(dir, bytes.subarray(0, -1))).rejects.toThrow('PARTS_DIFFERENCE_HASH');
  await expect(resolvePartsPaintingInRig(dir, bytes)).rejects.toThrow('PARTS_DIFFERENCE_PATH');
}));

const mesh = { type: 'mesh', image: 'tile.png', width: 4, height: 2, uvs: [0, 0, 1, 0, 0, 1], triangles: [0, 1, 2] };
function attach(value: unknown, reports: unknown = [], name = 'tile') {
  const item: ViewItem = { name, index: 0, x: -1, y: 0, w: 4, h: 2 };
  readPartMeshes({ skins: { base: { slot: { [name]: value } } } }, [item], reports);
  return item.mesh;
}

test('mesh declarations must own raster fields and use safe positive integer dimensions', () => {
  const inherited = Object.setPrototypeOf({ type: 'mesh', uvs: mesh.uvs, triangles: mesh.triangles }, mesh);
  expect(() => attach(inherited)).toThrow('PARTS_MESH_SIZE');
});

test('unsafe mesh dimensions cannot define raster geometry', () => {
  for (const width of [-1, 0, 1.5, NaN, Infinity, 2 ** 53]) {
    expect(() => attach({ ...mesh, width })).toThrow('PARTS_MESH_SIZE');
  }
});

test('an inherited index cannot complete a sparse UV pair or triangle', () => {
  for (const field of ['uvs', 'triangles'] as const) {
    const values = mesh[field].slice();
    delete values[1];
    const code = field === 'uvs' ? 'PARTS_MESH_UV' : 'PARTS_MESH_TRIANGLE';
    expect(() => attach({ ...mesh, [field]: values })).toThrow(code);
    expect(() => attach({ ...mesh, [field]: Object.setPrototypeOf(values, mesh[field]) })).toThrow(code);
  }
});

test('report row identity must be own, including when the attachment name is a prototype key', () => {
  for (const name of ['__proto__', 'constructor']) {
    const inherited = Object.setPrototypeOf({ mode: 'wrong' }, { part: name });
    const result = attach(mesh, [inherited, { part: name, mode: 'inline' }], name);
    expect(result?.figures).toEqual({ mode: 'inline' });
    expect(result?.vertices).toEqual([0, 0, 4, 0, 0, 2]);
  }
});
