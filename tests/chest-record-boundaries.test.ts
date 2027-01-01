import { expect, test } from 'bun:test';
import {
  buildChestRegions, cropWorldMapping, ellipsePolygon, fitChestEllipse,
  type ChestEllipseFit, type ChestRegionsInput, type CropPoint,
} from '../src/chest-regions.ts';
import { buildRecordSource, isRecordSource, parseRecordSource, serializeRecordSourceDigestPayload } from '../src/job-api-record.ts';
import type { JobFileIdentity, RecordOptionSetBinding } from '../src/job-contract.ts';
import { chestSeed } from '../web/rebuild-client-chest.ts';
import { optionFile, optionSelection, recordIdentity, sealedParts, sha } from './helpers/job-record-contract-fixture.ts';

test('#1495 a nonfinite drawn root cannot establish a crop frame', () => {
  const stage = { x: -32, y: 0, width: 64, height: 48 };
  expect(cropWorldMapping(stage, { x: -1e-6, y: 0 }).available).toBe(true);
  for (const n of [Infinity, -Infinity, NaN]) {
    for (const root of [{ x: n, y: 0 }, { x: 0, y: n }]) {
      expect(cropWorldMapping(stage, root)).toMatchObject({
        available: false, reason: expect.stringContaining('CHEST_REGION_MAPPING_UNAVAILABLE'),
      });
    }
  }
});

test('#1495 a missing polygon ordinate must not seed the editor as a measured zero', () => {
  const points: CropPoint[] = ellipsePolygon([24, 8], [12, 8], 16);
  const seed = (vertices: unknown[]) => {
    const region = { name: 'core', bone: 'root', shape: 'polygon', spacing: 2, band: 1, points: vertices };
    return chestSeed({ parts: [{ name: 'panel', regions: [region] }], contour: { panel: {} } });
  };
  expect(points[12]).toEqual([24, 0]);
  const fit: ChestEllipseFit = fitChestEllipse(points);
  expect(fit).toMatchObject({ ok: true, cx: 24, cy: 8, ax: 12, ay: 8 });
  expect(seed(points).refusals).toEqual([]);
  const malformed = points.map(([x, y], index) => [x, index === 12 ? null : y]);
  expect(seed(malformed).refusals).toEqual([expect.stringContaining('CHEST_REGION_NOT_ELLIPSE')]);
});

const chest: ChestRegionsInput = {
  generator: 'example', crop: { w: 64, h: 48 }, contour: { tolerance: 1, margin: 0, spacing: 3 },
  regions: [{ name: '__proto__', bone: 'constructor', center: [24, 16], semiAxes: [8, 6], spacing: 2, band: 1 }],
};

test('#1495 a sparse segment list cannot produce empty entries in exported JSON', () => {
  const segments = ['__proto__', 'constructor'];
  expect(buildChestRegions({ ...chest, segments }).mesh.value.segments).toEqual(segments);
  expect(() => buildChestRegions({ ...chest, segments: new Array<string>(2) })).toThrow('CHEST_SEGMENTS_INVALID');
});

test('#1495 both segment endpoint coordinates must be own finite values', () => {
  class InheritedPoint extends Array<number> {
    get 0() { return 2; }
    get 1() { return 3; }
  }
  const build = (point: number[]) => buildChestRegions({ ...chest, segments: [['root', point, [5, 6]]] });
  expect(() => build([-2, 3])).not.toThrow();
  for (const point of [[2, NaN], new Array<number>(2), new InheritedPoint(2)]) {
    expect(() => build(point)).toThrow('CHEST_SEGMENTS_INVALID');
  }
});

const { questionId, setId } = optionSelection;
const second = { path: 'options/final.json', sha256: sha('f') };
const publication = {
  record: recordIdentity,
  selection: { ...optionSelection, sets: [{ questionId, setId }, { questionId: 'constructor', setId: 'next' }] },
  optionSetFile: optionFile,
  optionSetFiles: [optionFile, second],
  context: { label: 'Two pictures', parts: sealedParts, plan: null, subjects: [], files: [optionFile, second, recordIdentity], inputs: [] },
};
const source = buildRecordSource(publication);
const mismatch = expect.objectContaining({ code: 'JOB_SOURCE_MISMATCH' });

test('#1495 only an own subject identifies a record source', () => {
  expect(isRecordSource(source)).toBe(true);
  expect(parseRecordSource(source)).toEqual(source);
  for (const key of ['__proto__', 'constructor']) {
    expect(() => parseRecordSource({ ...source, [key]: true })).toThrow(mismatch);
  }
  const inherited: unknown = Object.create(source);
  expect(() => parseRecordSource(inherited)).toThrow(mismatch);
  expect(isRecordSource(inherited)).toBe(false);
});

test('#1495 the digest cannot encode missing option bindings as null', () => {
  const optionSets = new Array<RecordOptionSetBinding>(2);
  expect(() => serializeRecordSourceDigestPayload({ ...source, optionSets })).toThrow(mismatch);
});

test('#1495 the digest cannot certify inherited option bindings even when their bytes match', () => {
  class InheritedBindings extends Array<RecordOptionSetBinding> {
    get 0() { return source.optionSets![0]!; }
    get 1() { return source.optionSets![1]!; }
  }
  expect(() => parseRecordSource({ ...source, optionSets: new InheritedBindings(2) })).toThrow(mismatch);
});

test('#1495 publication needs an own sealed file for every selected set', () => {
  class InheritedFiles extends Array<JobFileIdentity> {
    get 0() { return optionFile; }
    get 1() { return second; }
  }
  expect(() => buildRecordSource({ ...publication, optionSetFiles: new InheritedFiles(2) })).toThrow(mismatch);
});

test('#1495 matching gaps in selections and bindings cannot stand for a second option set', () => {
  const sets = source.selection.sets!.slice();
  const optionSets = source.optionSets!.slice();
  delete sets[1];
  delete optionSets[1];
  expect(() => serializeRecordSourceDigestPayload({
    ...source, selection: { ...source.selection, sets }, optionSets,
  })).toThrow(mismatch);
});
