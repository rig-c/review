import {expect, test} from 'bun:test';
import {
  appliedBuildOwner, appliedPanelOps, describeAppliedRecord, itemApplied, reconcilePanelStatuses, recordBlock,
} from '../src/applied-blocks.ts';
import {APPLIED_ANIMATION_SCHEMA, APPLIED_DELTA_SCHEMA} from '../src/applied-context.ts';
import type {PatchOp} from '../src/config-patch.ts';
import {makePatchRecord, sampleRecords} from './helpers/cross-panel-records.ts';

test('applied marks require actual operations and never equate nonfinite values or holes with null', () => {
  const op: PatchOp = {op: 'replace', path: '/cloth/scarf/chain', value: [null]};
  expect(itemApplied([op], [op])).toBe(true);
  expect(itemApplied([], [op])).toBe(false);
  expect(itemApplied(new Array<PatchOp>(1), [op])).toBe(false);
  for (const value of [[NaN], [Infinity], [-Infinity], new Array<null>(1)]) {
    const invalid = {...op, value};
    expect(itemApplied([invalid], [op])).toBe(false);
    expect(itemApplied([op], [invalid])).toBe(false);
  }
  const remove: PatchOp = {op: 'remove', path: op.path};
  expect(itemApplied([remove], [remove])).toBe(true);
});

test('inherited stage records cannot claim a block, its ops or its applied status', () => {
  const {record} = sampleRecords.cloth;
  const inherited: unknown = Object.create(record as object);
  expect(recordBlock(record)).toBe('cloth');
  expect(appliedPanelOps(record).cloth.length).toBeGreaterThan(0);
  expect(recordBlock(inherited)).toBeNull();
  expect(appliedPanelOps(inherited).cloth).toEqual([]);
  expect(appliedBuildOwner(inherited)).toBeNull();
});

test('a missing animation or mesh edit op cannot produce a drop statement', () => {
  for (const ops of [[], new Array<unknown>(1)]) {
    for (const record of [
      {schema: APPLIED_ANIMATION_SCHEMA, ops},
      {schema: APPLIED_DELTA_SCHEMA, part: 'topwear', delta: {ops}},
    ]) {
      expect(() => describeAppliedRecord(record)).toThrow('APPLIED_DROP_STATEMENT_UNAVAILABLE');
      expect(appliedBuildOwner(record)).toBeNull();
    }
  }
  for (const panel of ['animation', 'mesh-edit'] as const) {
    expect(appliedBuildOwner(sampleRecords[panel].record)?.panel).toBe(panel);
  }
});

test('handoff array lookups require own canonical indexes and retain own shadowing part names', () => {
  for (const name of ['constructor', '__proto__']) {
    const mesh = makePatchRecord('aa', 'remesh', [{op: 'replace', path: `/meshes/${name}/spacing`, value: 8}],
      'remesh', ['--part', name]);
    expect(describeAppliedRecord(mesh, {meshes: {[name]: {spacing: 5}}})?.summary).toContain('5 → 8');
    expect(describeAppliedRecord(mesh, {meshes: {}})?.summary).toEndWith('spacing → 8');
  }
  const summary = (index: string, constraints: unknown[]) => describeAppliedRecord(
    makePatchRecord('bb', 'rig', [{op: 'replace', path: `/constraints/${index}/damping`, value: 2}]),
    {constraints},
  )?.summary;
  const entries = [{damping: 1}];
  expect(summary('0', entries)).toBe('Physics damping 1 → 2');
  for (const token of ['', '00', '0e0', '-0']) expect(summary(token, entries)).toBe('Physics damping → 2');
  const sparse = new Array<unknown>(1);
  Object.setPrototypeOf(sparse, entries);
  expect(summary('0', sparse)).toBe('Physics damping → 2');
});

test('Undo only restores a mesh outcome for the part actually on stage', () => {
  const {record} = sampleRecords.mesh;
  const restored = {panel: 'mesh' as const, part: 'topwear', text: 'Remeshed topwear'};
  const shown = (part: string, text: string) => reconcilePanelStatuses({mesh: {part, text}}, record, restored).mesh;
  expect(shown('topwear', '')).toBe(restored.text);
  expect(shown('scarf', 'Remeshed scarf')).toBe('');
  expect(shown('scarf', 'Preview only')).toBe('Preview only');
  expect(reconcilePanelStatuses({}, record, {...restored, part: 'scarf'}).mesh).toBe('');
});
