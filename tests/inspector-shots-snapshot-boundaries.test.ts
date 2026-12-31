import {afterEach, expect, test} from 'bun:test';
import {readFile} from 'node:fs/promises';
import {JobStore} from '../src/job-store.ts';
import {jobSnapshotHash} from '../src/job-source.ts';
import {activeBlocksUI, inspectorBlocksKey, mountActBar, parseActiveBlocks, renderInspectorDropNotices, restoreActiveBlocksUI} from '../web/inspector-blocks.ts';
import {sampleRecords} from './helpers/cross-panel-records.ts';
import {statusDom} from './helpers/workspace-status-dom.ts';
import {atlas, measured} from './helpers/parts-view-shot-fixtures.ts';
import {assertPartsViewAtlasFrame} from './helpers/parts-view-shots.ts';
import {closeRequest, createLifecycleFixtures} from './helpers/job-snapshot-lifecycle.ts';

const {fixture, cleanup} = createLifecycleFixtures();
afterEach(cleanup);
const shadows = ['constructor', '__proto__', 'toString'];

test('draft selection preserves only own keys matching the section grammar', () => {
  for (const key of shadows) {
    const ui = activeBlocksUI({[key]: 'motion-tools', rig: 'bones'});
    const restored = restoreActiveBlocksUI(ui);
    expect(Object.keys(ui)).toEqual([inspectorBlocksKey]);
    expect(Object.hasOwn(restored, key)).toBe(key === 'constructor');
    expect(restored.rig).toBe('bones');
    expect(restoreActiveBlocksUI({[key]: ui[inspectorBlocksKey]})).toEqual({});
  }
});

test('section and block limits are independent and malformed saved values restore nothing', () => {
  const section = 'a'.repeat(32), id = 'b'.repeat(64);
  expect(parseActiveBlocks(JSON.stringify({[section]: id, [section + 'a']: id, rig: id + 'b'}))).toEqual({[section]: id});
  for (const invalid of ['{', '[]', 'null', 0]) expect(parseActiveBlocks(invalid)).toEqual({});
});

test('act bar renders literal diagnostic text and clears stale titles on save', async () => {
  const {doc} = await statusDom(), saved = doc.createElement('span'), copy = doc.createElement('span');
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', {configurable: true, value: doc});
  try {
    const bar = mountActBar({id: 'constructor', saveState: saved, saveStateCopies: [{node: copy, title: true}]});
    const text = '<b>__proto__ & "toString"</b>';
    bar.setSaveState({kind: 'failed', text, title: 'constructor'});
    expect(saved.getAttribute('title')).toBe('constructor');
    for (const node of [saved, copy]) {
      expect(node.textContent).toBe(text);
      expect(node.children.length).toBe(0);
    }
    bar.setSaveState({kind: 'saved', text: 'Saved'});
    expect(saved.getAttribute('title')).toBeNull();
    expect(copy.dataset.saveState).toBe('saved');
    bar.dispose();
  } finally {
    if (previous) Object.defineProperty(globalThis, 'document', previous);
    else Reflect.deleteProperty(globalThis, 'document');
  }
});

test('mesh edit notices use the selected slot and refuse unknown panel names as text', async () => {
  const {doc} = await statusDom(), node = doc.createElement('span');
  const root = {querySelectorAll: () => [node]} as unknown as Document;
  const sample = sampleRecords['mesh-edit'];
  function render(panel: string, slot: string) {
    node.dataset.rebuildDrop = panel;
    renderInspectorDropNotices({root, slot, meshPart: null, chestPart: null, appliedOnStage: sample.record,
      rebuildStatus: null, errorText: () => '<invalid panel>'});
    return node.textContent;
  }
  for (const key of shadows) {
    expect(render(key, key)).toBe('<invalid panel>');
    expect(render('mesh-edit', key)).toContain(sample.expectedSummary);
    expect(render('mesh-edit', sample.part!)).toBe('');
    expect(node.hidden).toBe(true);
  }
});

test('atlas source references distinguish prototype names even when the label matches', () => {
  for (const key of shadows) {
    const shot = measured(atlas), frame = shot.atlasFrame!;
    frame.regions[0].name = frame.regions[0].labelText = key;
    expect(() => assertPartsViewAtlasFrame(shot, atlas)).toThrow('PARTS_SHOT_SOURCE_MISMATCH');
    frame.source!.regions![0].name = key;
    expect(() => assertPartsViewAtlasFrame(shot, atlas)).not.toThrow();
  }
});

test('atlas refuses zero or nonfinite label extents even with the original envelope', () => {
  const shot = measured(atlas), label = shot.atlasFrame!.regions[0].labelRect;
  expect(() => assertPartsViewAtlasFrame(shot, atlas)).not.toThrow();
  for (const width of [0, NaN, Infinity]) {
    label.width = width;
    expect(() => assertPartsViewAtlasFrame(shot, atlas)).toThrow('PARTS_SHOT_GEOMETRY_INVALID');
  }
});

test('failed snapshot identity checks roll back without a pin and foreign read IDs cannot release a valid pin', async () => {
  const f = await fixture(), {publicationId} = await f.publish(), retained = f.session.retainedSource(publicationId);
  const store = new JobStore(f.state), request = closeRequest(f);
  const start = (hash: string) => store.beginSnapshotRead(f.session.jobId, publicationId, hash, retained.snapshotRoot);
  try {
    for (const key of shadows) expect(() => start(key)).toThrow('JOB_SOURCE_MISMATCH');
    const id = start(jobSnapshotHash(retained.seals));
    for (const key of shadows) store.endSnapshotRead(key);
    expect((await (await f.call(request)).json()).ok).toBe(true);
    expect(await readFile(retained.manifestPath)).toBeInstanceOf(Buffer);
    store.endSnapshotRead(id);
    expect((await (await f.call(request)).json()).ok).toBe(true);
    await expect(readFile(retained.manifestPath)).rejects.toMatchObject({code: 'ENOENT'});
  } finally { store.close(); }
});

test('cancelling one response twice cannot drain a sibling read pin', async () => {
  const f = await fixture(), {publicationId} = await f.publish(), {manifestPath} = f.session.retainedSource(publicationId);
  const open = () => f.session.readPublicationResponse(publicationId, async () => new Response(new ReadableStream<Uint8Array>()));
  const first = await open(), second = await open();
  expect((await (await f.call(closeRequest(f))).json()).ok).toBe(true);
  await first.body!.cancel();
  await first.body!.cancel();
  expect(await readFile(manifestPath)).toBeInstanceOf(Buffer);
  await second.body!.cancel();
  await expect(readFile(manifestPath)).rejects.toMatchObject({code: 'ENOENT'});
});
