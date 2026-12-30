import { expect, test } from 'bun:test';
import { cp, mkdir, readFile, symlink, truncate, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { jobInputHashes, syntheticJobParts } from './helpers/job-api-fixture.ts';
import { type JobPartsEnumerator, type JobPartsFileReference, type JobPartsIdentity } from '../src/job-contract.ts';
import { jobHash } from '../src/job-api.ts';
import { sourceFixtures } from './helpers/job-source-fixtures.ts';

const { fixture } = sourceFixtures();

// Runtime import of the approved dev-only public entry. Production Review has no Parts dependency.
const installedPartsEntry = '@rig-c/parts/src/parts.ts';
const installedParts = await import(installedPartsEntry);
const reviewManifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')) as {
  devDependencies: Record<string, string>;
};
const installedPartsPackage = JSON.parse(await readFile(new URL('../node_modules/@rig-c/parts/package.json', import.meta.url), 'utf8'));
const officialEnumerator: JobPartsEnumerator = {
  version: installedPartsPackage.version,
  enumerate: installedParts.partsFileReferences,
};

async function officialFixture() {
  const f = await fixture({partsEnumerator: officialEnumerator});
  const dir = join(f.root, 'standalone');
  await cp(new URL('./fixtures/job-parts-c4/standalone', import.meta.url), dir, {recursive: true});
  const references = officialEnumerator.enumerate(dir);
  const images = [];
  for (const reference of references) {
    images.push({...reference, sha256: jobHash(await readFile(join(dir, reference.path)))});
  }
  const parts: JobPartsIdentity = {enumeratorVersion: officialEnumerator.version,
    manifest: {path: 'standalone/parts.json', sha256: jobHash(await readFile(join(dir, 'parts.json')))}, images};
  f.setContext({...f.getContext(), parts});
  return {f, dir, references, parts};
}

test('C4 installed public enumeration binds five roles, shared roles and UTF-16 paths losslessly', async () => {
  expect(officialEnumerator.version).toBe(reviewManifest.devDependencies['@rig-c/parts']);
  const {f, references, parts} = await officialFixture();
  const before = await jobInputHashes(f.root);
  const publication = await f.publish();
  expect(publication.source.parts).toEqual(parts);
  expect(publication.source.parts!.images.map(({path, role}) => ({path, role}))).toEqual([...references]);
  expect(new Set(references.map(row => row.role))).toEqual(new Set(['part', 'alternate', 'depth', 'painting', 'figure_mask']));
  expect(references.filter(row => row.path === 'parts/body.png').map(row => row.role)).toEqual(['depth', 'part']);
  expect(references.filter(row => row.role === 'figure_mask')).toHaveLength(1);
  expect(references.findIndex(row => row.path === 'parts/𐀀.png')).toBeLessThan(references.findIndex(row => row.path === 'parts/\ue000.png'));
  const retained = f.session.retainedSource(publication.publicationId);
  expect(retained.seals.filter(row => row.path === 'standalone/parts/body.png')).toHaveLength(1);
  expect(retained.seals.some(row => row.path === 'standalone/render/figure_rig.png')).toBe(false);
  for (const row of parts.images) {
    expect(jobHash(await readFile(join(retained.snapshotRoot, 'standalone', row.path)))).toBe(row.sha256);
  }
  const expected = jobHash(JSON.stringify({schema: 'rig-review-job-source/2',
    packageSourceHash: (await (await import('../src/manifest.ts')).loadReview(join(f.root, 'out'))).sourceHash,
    record: retained.record, selector: publication.source.selector, plan: publication.source.plan,
    parts: publication.source.parts, files: retained.seals}));
  expect(publication.source.sourceHash).toBe(expected);
  await writeFile(join(f.root, 'standalone/unused.png'), 'unreferenced');
  const withExtra = await f.publish();
  expect(withExtra.source.sourceHash).toBe(publication.source.sourceHash);
  await unlink(join(f.root, 'standalone/unused.png'));
  expect(await jobInputHashes(f.root)).toEqual(before);
});

test('C4 standalone sibling removal names the official row even while render copy exists', async () => {
  const {f, dir, references} = await officialFixture();
  const original = await f.publish();
  const row = references.findIndex(reference => reference.role === 'figure_mask');
  const reference = references[row];
  await unlink(join(dir, reference.path));
  expect((await readFile(join(dir, 'render/figure_rig.png'))).length).toBeGreaterThan(0);
  const response = await (await f.call(await f.publishRequest())).json();
  expect(response.error).toEqual({code: 'JOB_SOURCE_MISMATCH',
    message: `PARTS_REFERENCE_MISSING row=${row} role=${reference.role} path=${JSON.stringify(reference.path)}`});
  expect(f.session.status().publication).toEqual(original);
});

test('C4 claimed inventory mutations refuse against the untouched public array', async () => {
  const {f, parts} = await officialFixture();
  const original = await f.publish();
  const images = parts.images;
  const mutations = [images.slice(1), [...images, images[0]], [...images].reverse(),
    images.map((row, index) => index ? row : {...row, role: 'part'}),
    [...images.slice(0, 1), images[0], ...images.slice(1)],
    [...images.slice(0, 1), {...images[1], path: 'unused.png'}, ...images.slice(2)]];
  for (const changed of mutations) {
    f.setContext({...f.getContext(), parts: {...parts, images: changed}});
    const response = await (await f.call(await f.publishRequest())).json();
    expect(response.error.code).toBe('JOB_SOURCE_MISMATCH');
    expect(response.error.message).toStartWith('PARTS_REFERENCE_SET_MISMATCH row=');
    expect(f.session.status().publication).toEqual(original);
  }
});

test('C4 PNG decode, decoded allocation and raw-hash refusals keep the committed publication', async () => {
  const {f, dir, parts} = await officialFixture();
  const original = await f.publish();
  const path = 'figure_rig.png';
  const bytes = await readFile(join(dir, path));
  const oversized = Buffer.from(bytes);
  oversized.writeUInt32BE(0xffffffff, 16);
  oversized.writeUInt32BE(0xffffffff, 20);
  for (const [data, name] of [[Buffer.from('invalid PNG'), 'PARTS_REFERENCE_PNG_INVALID'],
    [bytes.subarray(0, 33), 'PARTS_REFERENCE_PNG_INVALID'], [oversized, 'PARTS_REFERENCE_LIMIT']] as const) {
    await writeFile(join(dir, path), data);
    f.setContext({...f.getContext(), parts: {...parts,
      images: parts.images.map(row => row.path === path ? {...row, sha256: jobHash(data)} : row)}});
    const response = await (await f.call(await f.publishRequest())).json();
    expect(response.error.message).toStartWith(name + ' row=');
    expect(f.session.status().publication).toEqual(original);
  }
  await writeFile(join(dir, path), bytes);
  f.setContext({...f.getContext(), parts: {...parts,
    images: parts.images.map(row => row.path === path ? {...row, sha256: '0'.repeat(64)} : row)}});
  const response = await (await f.call(await f.publishRequest())).json();
  expect(response.error.message).toStartWith('PARTS_REFERENCE_HASH_MISMATCH row=');
  expect(f.session.status().publication).toEqual(original);
});

test('C4 bounds paths without role, filename, ordering or duplicate reclassification', async () => {
  let references: readonly JobPartsFileReference[] = [];
  const f = await fixture({partsEnumerator: {version: '2.25.1', enumerate: () => references}});
  const parts = await syntheticJobParts(f);
  const bytes = await readFile(join(f.root, 'out/rigid.png'));
  await mkdir(join(f.root, 'out/arbitrary'));
  await writeFile(join(f.root, 'out/arbitrary/image.bin'), bytes);
  references = [{path: 'arbitrary/image.bin', role: 'producer-owned-role'},
    {path: 'arbitrary/image.bin', role: 'another-role'}];
  f.setContext({...f.getContext(), parts: {...parts, images: references.map(row => ({...row, sha256: jobHash(bytes)}))}});
  const original = await f.publish();
  expect(original.source.parts?.images.map(({path, role}) => ({path, role}))).toEqual([...references]);
  for (const path of ['../escape.png', '/absolute.png', 'parts//x.png', 'parts/./x.png',
    'parts/%2e.png', 'parts\\escape.png', 'https://example.invalid/x.png', 'parts/x?.png', 'parts/x#.png', 'parts/x\n.png']) {
    references = [{path, role: 'bounded-role'}];
    f.setContext({...f.getContext(), parts: {...parts, images: references.map(row => ({...row, sha256: jobHash(bytes)}))}});
    const response = await (await f.call(await f.publishRequest())).json();
    expect(response.error).toEqual({code: 'JOB_SOURCE_UNRETAINABLE', message: 'PARTS_REFERENCE_PATH_REFUSED row=0'});
    expect(f.session.status().publication).toEqual(original);
  }
});

test('C4 refuses symlink leaves, symlink parents, special paths and byte/row/role overflow', async () => {
  let references: readonly JobPartsFileReference[] = [];
  const f = await fixture({partsEnumerator: {version: '2.25.1', enumerate: () => references}});
  const parts = await syntheticJobParts(f);
  const data = await readFile(join(f.root, 'out/rigid.png'));
  const outside = join(f.scratch, 'outside');
  await mkdir(outside);
  await writeFile(join(outside, 'image.png'), data);
  await symlink(join(outside, 'image.png'), join(f.root, 'out/parts/link.png'));
  await symlink(outside, join(f.root, 'out/link'));
  await mkdir(join(f.root, 'out/parts/directory.png'));
  async function refused(rows: readonly JobPartsFileReference[]) {
    references = rows;
    f.setContext({...f.getContext(), parts: {...parts, images: rows.map(row => ({...row, sha256: jobHash(data)}))}});
    const result = await (await f.call(await f.publishRequest())).json();
    expect(result.ok).toBe(false);
    expect(f.session.status().generation).toBe(0);
    return result.error;
  }
  for (const path of ['parts/link.png', 'link/image.png', 'parts/directory.png']) {
    expect((await refused([{path, role: 'part'}])).message).toStartWith('PARTS_REFERENCE_PATH_REFUSED row=0');
  }
  await truncate(join(f.root, 'out/parts/base.png'), 64 * 1024 * 1024 + 1);
  expect((await refused([{path: 'parts/base.png', role: 'part'}])).message).toStartWith('PARTS_REFERENCE_LIMIT row=0');
  for (const role of ['', 'x'.repeat(129), 'bad\nrole']) {
    expect((await refused([{path: 'parts/base.png', role}])).message).toBe('PARTS_REFERENCE_SET_MISMATCH row=0');
  }
  expect((await refused(Array.from({length: 4097}, () => ({path: 'parts/base.png', role: 'part'})))).message).toBe('PARTS_REFERENCE_LIMIT');
  f.setContext({...f.getContext(), parts: null, files: Array.from({length: 4096}, (_, i) => ({
    path: `extra/file-${i}.bin`, sha256: 'a'.repeat(64),
  }))});
  const overFilesResponse = await (await f.call(await f.publishRequest())).json();
  expect(overFilesResponse.ok).toBe(false);
  expect(overFilesResponse.error).toEqual({
    code: 'JOB_SOURCE_UNRETAINABLE',
    message: 'retained source files 4102 exceed the 4096-file limit',
  });
});

test('C4 preserves the public manifest reader refusal name', async () => {
  const {f, dir, parts} = await officialFixture();
  await writeFile(join(dir, 'parts.json'), '{');
  f.setContext({...f.getContext(), parts: {...parts, manifest: {...parts.manifest, sha256: jobHash('{')}}});
  const response = await (await f.call(await f.publishRequest())).json();
  expect(response.error).toEqual({code: 'JOB_SOURCE_MISMATCH', message: 'PARTS_ENUMERATION_REFUSED rule=PARTS_IS_JSON'});
  expect(f.session.status().generation).toBe(0);
});
