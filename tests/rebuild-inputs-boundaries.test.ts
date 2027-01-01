import {afterEach, expect, test} from 'bun:test';
import {rename, symlink, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {resolveHandoff} from '../src/handoff.ts';
import {configMeshes, contourParts, draftProducerInputs, type DraftRebuildOption, namedFile, producerInputs} from '../src/rebuild-inputs.ts';
import {pkg, scratch, sha} from './helpers/handoff-fixture.ts';

async function openInputs(text = '{}') {
  const {root, done} = await scratch();
  cleanups.push(done);
  const dir = await pkg(root, 'config.json');
  await writeFile(join(dir, 'config.json'), text);
  const {handoff} = await resolveHandoff(dir, undefined, undefined);
  if (!handoff) throw new Error('missing test handoff');
  return {root, handoff};
}
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => { for (const done of cleanups.splice(0)) await done(); });

test('config digest compares original bytes even if later bytes decode to the same text', async () => {
  const text = '{"key":"\ufffd"}';
  const {handoff} = await openInputs(text);
  const changed = Buffer.concat([Buffer.from('{"key":"'), Buffer.from([255]), Buffer.from('"}')]);
  expect(changed.toString('utf8')).toBe(text);
  expect(sha(changed)).not.toBe(handoff.record.config.sha256);
  await expect(producerInputs(handoff, null)).resolves.toMatchObject({configHash: sha(text)});
  await writeFile(handoff.config, changed);
  await expect(producerInputs(handoff, null)).rejects.toThrow('REBUILD_INPUTS_CHANGED: config.json changed');
});

for (const target of ['config', 'parts', 'rig'] as const) {
  test('rebuild rejects replacement of the canonical ' + target + ' with an outside symlink', async () => {
    const {root, handoff} = await openInputs();
    const path = handoff[target]!, moved = join(root, 'moved');
    await rename(path, moved);
    await symlink(moved, path, target === 'config' ? 'file' : 'dir');
    await expect(producerInputs(handoff, null)).rejects.toThrow('REBUILD_INPUTS_CHANGED');
  });
}

test('named file lookup only follows own keys, including literal prototype names', () => {
  const doc = JSON.parse('{"meshes":{"__proto__":{"contour":{"regions":[]}},"constructor":{"contour":{}}}}') as unknown;
  expect(namedFile(doc, ['meshes', 'toString'])).toBeUndefined();
  expect(namedFile({}, ['__proto__'])).toBeUndefined();
  expect(namedFile(doc, ['meshes', '__proto__', 'contour', 'regions'])).toEqual([]);
  expect(Object.keys(configMeshes(JSON.stringify(doc)))).toEqual(['__proto__', 'constructor']);
  expect(contourParts(JSON.stringify(doc)).map(p => p.name)).toEqual(['__proto__', 'constructor']);
});

async function draftFixture() {
  const text = '{"requirements":"clips.json"}';
  const {handoff} = await openInputs(text);
  const ref = (path: string) => handoff.record.files.find(f => f.path === path)!;
  const config = handoff.record.config;
  const rig = handoff.rig!;
  const draft: DraftRebuildOption = {
    root: handoff.root,
    source: {
      editable: true, parts: handoff.parts!, rig: join(rig, 'rig.json'),
      meshReport: join(rig, 'mesh_report.json'), model: join(rig, 'skeleton.model.json'), files: new Map(),
      record: {
        id: 'draft', kind: 'draft-rig', at: '2026-01-01T00:00:00Z', producer: {name: '@rig-c/parts', version: '1'},
        config, config_inputs: [ref('clips.json')], parts: {path: 'out', files: [ref('out/parts.json')]},
        files: [ref('out/rig/rig.json')],
      },
    },
  };
  await expect(draftProducerInputs(draft)).resolves.toMatchObject({configHash: sha(text)});
  return draft;
}

test('draft SetRefs require own path and digest', async () => {
  const draft = await draftFixture();
  const record = draft.source.record;
  record.config = Object.create(record.config) as typeof record.config;
  await expect(draftProducerInputs(draft)).rejects.toThrow('INTERVIEW_SOURCE_MISMATCH');
});

test('a sparse config inventory fails by name before looking up the requirements binding', async () => {
  const draft = await draftFixture();
  const record = draft.source.record;
  const originals = record.config_inputs!;
  record.config_inputs = new Array<typeof record.config>(1);
  await expect(draftProducerInputs(draft)).rejects.toThrow('INTERVIEW_SOURCE_MISMATCH');
  Object.setPrototypeOf(record.config_inputs, originals);
  await expect(draftProducerInputs(draft)).rejects.toThrow('INTERVIEW_SOURCE_MISMATCH');
});
