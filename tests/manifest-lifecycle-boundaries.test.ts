import {expect, test} from 'bun:test';
import {mkdir, symlink, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {parseCommentOnlyValue} from '../src/job-api.ts';
import {JOB_PREVIOUS_BUILD_SCHEMA} from '../src/job-contract.ts';
import {createLiveLifecycle} from '../src/live-lifecycle.ts';
import {
  loadReview, packagePath, parseManifest, parsePreviousBuild, previousBuildByteLimit,
  previousBuildFiles, readPreviousBuildFile,
} from '../src/manifest.ts';
import {lifecycleFixture, sha256} from './helpers/server-lifecycle.ts';

const {makeTempRoot} = lifecycleFixture();
const manifest = {schema:'rig-review/1', id:'sample', title:'Sample', revision:'one'};
const asset = {path:'page.png', sha256:sha256('abc')};
const previous = {
  schema:JOB_PREVIOUS_BUILD_SCHEMA, label:'Previous', currentLabel:'Current',
  model:{...asset, path:'old.model.json'}, atlas:{...asset, path:'old.atlas'}, pages:[asset], clipMap:{},
};

for (const name of ['constructor', '__proto__', 'toString']) {
  test('previous clip map validates and retains own key ' + name, () => {
    const {clipMap} = parsePreviousBuild({...previous, clipMap:{[name]:'idle'}});
    expect(Object.hasOwn(clipMap, name)).toBe(true);
    expect(clipMap[name]).toBe('idle');
    expect(() => parsePreviousBuild({...previous, clipMap:{[name]:' '}})).toThrow('JOB_PREVIOUS_BUILD_INVALID');
  });

  test('record comments reject unexpected own field ' + name, () => {
    const value = {comments:[{text:name}]};
    expect(parseCommentOnlyValue(value, asset.sha256)).toEqual(value);
    expect(() => parseCommentOnlyValue({...value, [name]:true}, asset.sha256)).toThrow('JOB_ACT_INVALID');
  });
}

test('checkpoint reference requires a declared id even for Object members', () => {
  const checkpoints = [{id:'a', title:'A', reference:'constructor'}];
  const references = [{id:'constructor', label:'Image', type:'image', path:asset.path}];
  expect(parseManifest({...manifest, checkpoints, references}).references[0].id).toBe('constructor');
  expect(() => parseManifest({...manifest, checkpoints})).toThrow('declared reference id');
});

test('literal package paths refuse traversal before normalization', () => {
  expect(packagePath('images/page.png')).toBe('images/page.png');
  expect(() => packagePath('images/../page.png')).toThrow('no traversal');
});

test('loadReview hashes the declared reference and refuses an escaping symlink to identical bytes', async () => {
  const root = await makeTempRoot(), pkg = join(root, 'pkg');
  await mkdir(pkg);
  const ref = {id:'toString', label:'Image', type:'image', path:asset.path};
  const save = (path:string) => writeFile(join(pkg, 'review.json'), JSON.stringify({...manifest, references:[{...ref, path}]}));
  await writeFile(join(pkg, asset.path), 'abc');
  await save(asset.path);
  const loaded = await loadReview(pkg);
  expect(loaded.referenceHashes?.[ref.id]).toBe(asset.sha256);
  await writeFile(join(root, asset.path), 'abc');
  await symlink(join(root, asset.path), join(pkg, 'link.png'));
  await save('link.png');
  await expect(loadReview(pkg)).rejects.toThrow('symlinks may not escape');
});

test('folder loading refuses a directory named review.json instead of opening its contents', async () => {
  const root = await makeTempRoot(), nested = join(root, 'review.json');
  await mkdir(nested);
  await writeFile(join(nested, 'review.json'), JSON.stringify(manifest));
  await expect(loadReview(root, {handoff: false})).rejects.toThrow('review.json: expected regular file');
});

test('folder loading requires an existing review.json link to resolve inside the package', async () => {
  const root = await makeTempRoot(), pkg = join(root, 'pkg');
  await mkdir(pkg);
  const sibling = join(root, 'manifest.json'), local = join(pkg, 'manifest.json');
  await writeFile(local, JSON.stringify(manifest));
  const entry = join(pkg, 'review.json');
  await symlink(local, entry);
  expect((await loadReview(pkg, {handoff: false})).manifest.id).toBe(manifest.id);
  await mkdir(join(root, 'other'));
  await writeFile(sibling, JSON.stringify(manifest));
  const other = join(root, 'other');
  await symlink(sibling, join(other, 'review.json'));
  await expect(loadReview(other, {handoff: false})).rejects.toThrow('symlinks may not escape');
});

test('folder loading refuses a dangling review.json instead of adapting other files', async () => {
  const root = await makeTempRoot();
  await writeFile(join(root, 'motion.json'), '{}');
  expect((await loadReview(root, {handoff: false})).manifest.revision).toBe('folder-adapter/1');
  await symlink('missing-manifest.json', join(root, 'review.json'));
  await expect(loadReview(root, {handoff: false})).rejects.toThrow('review.json: expected regular file');
});

test('previous files retain declaration order and reject duplicate page paths', () => {
  expect(previousBuildFiles(parsePreviousBuild(previous))).toEqual([previous.model, previous.atlas, asset]);
  expect(() => parsePreviousBuild({...previous, pages:[asset, asset]})).toThrow('duplicate asset');
});

test('previous bytes require the declared digest', async () => {
  const root = await makeTempRoot();
  await writeFile(join(root, asset.path), 'abc');
  expect(readPreviousBuildFile(root, asset).toString()).toBe('abc');
  expect(() => readPreviousBuildFile(root, {...asset, sha256:sha256('abd')})).toThrow('hash mismatch');
});

test('previous closure admits the last byte and refuses one byte over', async () => {
  const root = await makeTempRoot();
  await writeFile(join(root, asset.path), 'abc');
  expect(readPreviousBuildFile(root, asset, previousBuildByteLimit - 3).length).toBe(3);
  expect(() => readPreviousBuildFile(root, asset, previousBuildByteLimit - 2)).toThrow('closure bytes through asset');
});

test('closing one tab twice cannot release the other tab', () => {
  const life = createLiveLifecycle();
  try {
    const first = life.attachSocket(), second = life.attachSocket();
    first.close();
    expect(life.connections).toBe(1);
    first.close();
    expect(life.connections).toBe(1);
    second.close();
    expect(life.connections).toBe(0);
  } finally { life.stop(); }
});
