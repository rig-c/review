import { expect, test } from 'bun:test';
import {
  assertMeshPatch, entryChanges, entrySegments, entryValue, meshMode, meshPatchOps, modelMeshTriangles,
  precheckEntry, remeshCounts, setEntryValue, setRibs, triangleAgreement,
} from '../src/mesh-entry.ts';
import type { PatchOp } from '../src/config-patch.ts';

const contour = { tolerance: 0, margin: 1, spacing: 2 };
const mesh = { contour, r: 0, segments: ['__proto__', 'constructor'] };
const region = { shape: 'polygon', name: 'zone', bone: 'arm', spacing: 1, band: 0, points: [[0, 0], [1, 0], [0, 1]] };

test('rib edits round trip literal prototype names and preserve unrelated keys', () => {
  const first = setRibs(mesh, 'constructor', 1);
  const second = setRibs(first, '__proto__', 0);
  expect(entryChanges(first, second)).toEqual([{ path: '/ribs/__proto__', before: undefined, after: { stations: 0 } }]);
  expect(entryValue(second, ['ribs', 'constructor', 'stations'])).toBe(1);
  expect(Object.getPrototypeOf(second.ribs)).toBe(Object.prototype);
  expect(precheckEntry('part', second)).toEqual([]);
  expect(setRibs(second, '__proto__', null)).toEqual(first);
});

test('reordering an entry preserves an own __proto__ and does not change its prototype', () => {
  const updated = setEntryValue({ ['__proto__']: { grid: 2 }, r: 1 }, ['grid'], 4);
  expect(entryValue(updated, ['__proto__'])).toEqual({ grid: 2 });
  expect(Object.getPrototypeOf(updated)).toBe(Object.prototype);
});

test('an empty or sparse edit path cannot create a field named undefined', () => {
  for (const path of [[], Array<string>(1)]) expect(setEntryValue(mesh, path, 2)).toEqual(mesh);
});

test('a prototype cannot supply a mode, required fields or optional rib station values', () => {
  const inherited = Object.create(mesh);
  expect(meshMode(inherited, 'part')).toHaveProperty('error');
  expect(entrySegments(inherited)).toEqual([]);
  expect(precheckEntry('part', { ...mesh, contour: Object.create(contour) })[0]).toContain('.contour.tolerance');
  expect(precheckEntry('part', { ...mesh, ribs: { constructor: Object.create({ stations: 2 }) } })[0]).toContain('.ribs.constructor.stations');
  expect(precheckEntry('part', { ...mesh, influences: Object.create({ floor: 'cut' }) })[0]).toContain('.influences');
});

test.each([
  { segments: Array<string>(1) },
  { segments: [['arm', Array<number>(2), [1, 2]]] },
  { segments: [['', [0, 0], [1, 2]]] },
  { segments: Object.setPrototypeOf(Array<string>(1), ['arm']) },
])('invalid or missing segment data produces an indexed refusal %#', value => {
  expect(precheckEntry('part', { ...mesh, ...value })[0]).toContain('.segments[0]');
});

test.each([
  { regions: Array<unknown>(1) }, { regions: [Object.create(region)] }, { regions: [{ ...region, points: Array<unknown>(3) }] },
  { regions: [{ ...region, points: [[0, 0], [1, 0], [0, Infinity]] }] },
])('a missing or malformed region or polygon point produces an indexed refusal %#', ({ regions }) => {
  expect(precheckEntry('part', { ...mesh, contour: { ...contour, regions } })[0]).toContain('.regions[0]');
});

test('valid coordinates, empty optional regions and named chains stay valid', () => {
  for (const regions of [[], [region]]) expect(precheckEntry('part', { ...mesh, contour: { ...contour, regions } })).toEqual([]);
  expect(precheckEntry('part', { ...mesh, segments: [] })[0]).toContain('.segments');
  for (const r of [-1, Infinity, NaN]) expect(precheckEntry('part', { ...mesh, r })[0]).toContain('.r —');
});

const ops = meshPatchOps('part', mesh);
test.each([
  { args: ['part'] }, { args: ['--part', 'part', '--part', 'other'] }, { args: ['--idle-keys', '--part', 'part'] },
])('scope needs one actual part flag %#', ({ args }) => {
  expect(() => assertMeshPatch({ op: { cmd: 'remesh', args: [...args] }, ops }, 'part')).toThrow('MESH_PATCH_SCOPE');
});

test('sparse operations give the named scope refusal while real flags and escaped pointers still work', () => {
  const op = { cmd: 'remesh' as const, args: ['--idle-keys', 'ctl', '--part', 'part'] };
  expect(() => assertMeshPatch({ op, ops }, 'part')).not.toThrow();
  expect(meshPatchOps('a/b~', mesh)[0]?.path).toBe('/meshes/a~1b~0');
  expect(() => assertMeshPatch({ op, ops: Array<PatchOp>(1) }, 'part')).toThrow('MESH_PATCH_SCOPE');
});

const counts = { vertices: 3, triangles: 1, hull: 3 };
const report = { spec: 'rig-parts-remesh/1', request: { part: 'arm' }, target: { before: counts, after: counts } };

test('remesh counts require own, safe and nonnegative counts and an own part', () => {
  expect(remeshCounts(report)?.after).toEqual(counts);
  for (const triangles of [-1, NaN, Infinity, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    expect(remeshCounts({ ...report, target: { before: counts, after: { ...counts, triangles } } })).toBeNull();
  }
});

function model(attachments: unknown) {
  return { skins: [{ attachments }] };
}

test('model counts require an own slot but allow literal own prototype names', () => {
  const slot = { mesh: { kind: 'mesh', triangles: [0, 1, 2] } };
  expect(modelMeshTriangles(model(Object.create({ arm: slot })), 'arm')).toBeNull();
  for (const name of ['__proto__', 'constructor']) expect(modelMeshTriangles(model({ [name]: slot }), name)).toBe(1);
});

test.each([
  { indices: [0, 1] }, { indices: [0, -1, 2] }, { indices: [0, NaN, 2] },
  { indices: [0, Infinity, 2] }, { indices: [0, 1.5, 2] }, { indices: [0, Number.MAX_VALUE, 2] },
  { indices: Array<number>(3) },
])('invalid triangle indices cannot substantiate an agreement %#', ({ indices }) => {
  const doc = model({ arm: { arm: { kind: 'mesh', triangles: indices }, other: { kind: 'mesh', triangles: [0, 1, 2] } } });
  const value = modelMeshTriangles(doc, 'arm');
  expect(value).toBeNull();
  expect(triangleAgreement(remeshCounts(report), value, 1).ok).toBe(false);
});

test.each([
  { input: Object.create(report) },
  { input: { ...report, request: { part: '' } } },
  { input: { ...report, request: Object.create(report.request) } },
  { input: { ...report, target: Object.create(report.target) } },
  { input: { ...report, target: { before: Object.create(counts), after: counts } } },
])('a missing report field cannot be recovered from a prototype or empty identity %#', ({ input }) => {
  expect(remeshCounts(input)).toBeNull();
});

test('an inherited points array cannot supply a polygon', () => {
  const { points, ...fields } = region;
  const inherited = Object.setPrototypeOf(fields, { points });
  expect(precheckEntry('part', { ...mesh, contour: { ...contour, regions: [inherited] } })[0]).toContain('.points');
});

test('scope refuses an inherited operation or a replace without an entry', () => {
  const op = { cmd: 'remesh' as const, args: ['--part', 'part'] };
  for (const change of [Object.create(ops[0]!), { op: 'replace', path: '/meshes/part' }]) {
    expect(() => assertMeshPatch({ op, ops: [change] }, 'part')).toThrow('MESH_PATCH_SCOPE');
  }
});

test('equal invalid counts cannot establish triangle agreement', () => {
  for (const triangles of [-1, Infinity, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    const result = { part: 'arm', before: counts, after: { ...counts, triangles } };
    expect(triangleAgreement(result, triangles, triangles).ok).toBe(false);
  }
});

test('an absent path token cannot address a literal undefined field', () => {
  expect(entryValue({ undefined: 1 }, Array<string>(1))).toBeUndefined();
  expect(entryValue({ undefined: 1 }, ['undefined'])).toBe(1);
});

test('an intermediate __proto__ is a literal own holder', () => {
  const updated = setEntryValue(mesh, ['ribs', '__proto__', 'stations'], 2);
  expect(entryValue(updated, ['ribs', '__proto__', 'stations'])).toBe(2);
  expect(Object.getPrototypeOf(updated.ribs)).toBe(Object.prototype);
});

test('the remesh command cannot borrow its flags from the prototype', () => {
  const op = Object.create({ cmd: 'remesh', args: ['--part', 'part'] });
  expect(() => assertMeshPatch({ op, ops }, 'part')).toThrow('MESH_PATCH_SCOPE');
});

test('a sparse flag list cannot supply a remesh scope', () => {
  const args = Array<string>(2).concat('--part', 'part');
  const op = { cmd: 'remesh' as const, args };
  expect(() => assertMeshPatch({ op, ops }, 'part')).toThrow('MESH_PATCH_SCOPE');
});
