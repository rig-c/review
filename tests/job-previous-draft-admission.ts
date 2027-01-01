import { readPreviousDraftBytes } from '../src/job-source.ts';
import {expect, test} from 'bun:test';
import {mkdirSync, readFileSync, symlinkSync, truncateSync, unlinkSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {PNG} from 'pngjs';
import {readCheckpointEvidenceBytes} from '../src/job-checkpoint-evidence.ts';
import {type JobPreviousDraft, type JobPublishedContext} from '../src/job-host.ts';
import {makeSyntheticPngBytes, writeWorkspaceFile} from './helpers/job-record-fixture.ts';
import {fixture, type Fixture} from './job-previous-draft-fixture.ts';

function withCurrent({context, previousDraft}: Awaited<ReturnType<typeof fixture>>, current: JobPreviousDraft['composites']['current']) {
  return {...context, files: [current, previousDraft.composites.previous],
    previousDraft: {...previousDraft, composites: {...previousDraft.composites, current}}};
}

function withDiff({f, context, previousDraft}: Awaited<ReturnType<typeof fixture>>, bytes: Buffer | string) {
  const diff = writeWorkspaceFile(f.root, 'evidence/diff.json', bytes);
  return {...context, files: [...context.files, diff], previousDraft: {...previousDraft, diff}};
}

const refusalPlants: {detail: string; plant: (setup: Awaited<ReturnType<typeof fixture>>) => JobPublishedContext}[] = [
  {detail: 'INVALID', plant: ({context, previousDraft}) => ({...context, previousDraft: {...previousDraft,
    composites: {...previousDraft.composites, current: {...previousDraft.composites.current, path: '../outside.png'}}}})},
  {detail: 'SELECTOR', plant: ({context}) => ({...context, selector: {kind: 'rig', version: 1}})},
  {detail: 'SELF', plant: ({context, previousDraft}) => ({...context, previousDraft: {...previousDraft,
    draft: {...previousDraft.draft, id: 'synthetic-draft'}}})},
  {detail: 'UNSEALED operand=current', plant: ({context, previousDraft}) => ({...context, files: [
    {...previousDraft.composites.current, sha256: '1'.repeat(64)}, previousDraft.composites.previous]})},
  {detail: 'MISSING operand=current path="current/render/recomposite_rig.png"', plant: ({f, context, previousDraft}) => {
    unlinkSync(join(f.root, previousDraft.composites.current.path));
    return context;
  }},
  {detail: 'HASH_MISMATCH operand=current', plant: ({f, context, previousDraft}) => {
    writeWorkspaceFile(f.root, previousDraft.composites.current.path, makeSyntheticPngBytes(55));
    return context;
  }},
  {detail: 'PNG_INVALID operand=current', plant: s => {
    const rgba = PNG.sync.read(makeSyntheticPngBytes());
    return withCurrent(s, writeWorkspaceFile(s.f.root, s.previousDraft.composites.current.path,
      PNG.sync.write(rgba, {colorType: 2, inputColorType: 6})));
  }},
  {detail: 'SIZE operand=current expected=2x2 received=3x3', plant: s => withCurrent(s,
    writeWorkspaceFile(s.f.root, s.previousDraft.composites.current.path, PNG.sync.write(new PNG({width: 3, height: 3}))))},
  {detail: 'LIMIT operand=current', plant: ({f, context, previousDraft}) => {
    truncateSync(join(f.root, previousDraft.composites.current.path), 64 * 1024 * 1024 + 1);
    return context;
  }},
  {detail: 'DIFF_INVALID', plant: s => withDiff(s, '{"schema":"rig-parts-draft-diff/1"}')},
];

async function expectRefusal(f: Fixture, detail: string) {
  const generation = f.session.status().generation;
  const response = await f.call(await f.publishRequest());
  const code = detail.startsWith('LIMIT') ? 'JOB_SOURCE_UNRETAINABLE' : 'JOB_SOURCE_MISMATCH';
  expect(await response.json()).toMatchObject({ok: false, error: {code, message: 'PREVIOUS_DRAFT_' + detail}});
  expect(f.session.status().generation).toBe(generation);
}

export function registerPreviousDraftAdmission() {
for (const {detail, plant} of refusalPlants) {
  test(`previous draft admission refuses PREVIOUS_DRAFT_${detail}`, async () => {
    const setup = await fixture();
    setup.f.setContext(plant(setup));
    await expectRefusal(setup.f, detail);
  });
}

for (const [label, badFiles] of [
  ['null', null],
  ['undefined', undefined],
  ['non-array', {}],
  ['null row', [null]],
  ['traversal path', [{path: '../outside.png', sha256: '1'.repeat(64)}]],
  ['invalid hash', [{path: 'outside.png', sha256: 'invalid'}]],
] as const) {
  test(`previous draft admission refuses malformed published files (${label}) before checking operand seals`, async () => {
    const {f, context} = await fixture();
    f.setContext({...context, files: badFiles as unknown as JobPublishedContext['files']});
    const generation = f.session.status().generation;
    const response = await f.call(await f.publishRequest());
    expect(await response.json()).toMatchObject({ok: false, error: {code: 'JOB_SOURCE_MISMATCH', message: 'JOB_SOURCE_MISMATCH'}});
    expect(f.session.status().generation).toBe(generation);
  });
}

for (const replacement of ['in-root symlink', 'out-of-root symlink', 'directory'] as const) {
  test(`previous draft admission reports ${replacement} as a missing operand`, async () => {
    const {f, previousDraft} = await fixture();
    const file = previousDraft.composites.current, path = join(f.root, file.path);
    const bytes = readFileSync(path);
    unlinkSync(path);
    if (replacement === 'directory') mkdirSync(path);
    else {
      const target = join(replacement === 'in-root symlink' ? f.root : f.scratch, 'alternate.png');
      writeFileSync(target, bytes);
      symlinkSync(target, path);
    }
    await expectRefusal(f, `MISSING operand=current path=${JSON.stringify(file.path)}`);
  });
}

test('the shared reader preserves checkpoint path, byte limit and hash refusals', async () => {
  const {f, previousDraft} = await fixture();
  const file = previousDraft.composites.current;
  const pathRefused = {code: 'JOB_SOURCE_UNRETAINABLE', message: 'CHECKPOINT_EVIDENCE_PATH_REFUSED'};
  const read = async (identity: typeof file, limit: number) => readCheckpointEvidenceBytes(f.root, identity, limit);
  await expect(read(file, 1)).rejects.toMatchObject(pathRefused);
  await expect(read({...file, path: 'missing.png'}, 1024)).rejects.toMatchObject(pathRefused);
  await expect(read({...file, sha256: '1'.repeat(64)}, 1024)).rejects.toMatchObject({
    code: 'JOB_SOURCE_MISMATCH', message: 'CHECKPOINT_EVIDENCE_HASH_MISMATCH',
  });
});

test('previous draft declaration, decoded raster and diff each have a bound', async () => {
  const s = await fixture();
  s.f.setContext(withCurrent(s, {...s.previousDraft.composites.current, path: 'p'.repeat(4096)}));
  await expectRefusal(s.f, 'LIMIT operand=declaration');
  const wide = makeSyntheticPngBytes();
  wide.writeUInt32BE(16384, 16);
  wide.writeUInt32BE(16384, 20);
  s.f.setContext(withCurrent(s, writeWorkspaceFile(s.f.root, s.previousDraft.composites.current.path, wide)));
  await expectRefusal(s.f, 'LIMIT operand=current');
  writeWorkspaceFile(s.f.root, s.previousDraft.composites.current.path, makeSyntheticPngBytes());
  const diff = writeWorkspaceFile(s.f.root, 'evidence/diff.json', Buffer.alloc(1024 * 1024 + 1));
  s.f.setContext({...s.context, files: [...s.context.files, diff], previousDraft: {...s.previousDraft, diff}});
  await expectRefusal(s.f, 'LIMIT operand=diff');
});

test('sealed diff admits the stock Parts report and binds both composite hashes', async () => {
  const s = await fixture(), {current, previous} = s.previousDraft.composites;
  // Minimal standalone assemble layouts using the same synthetic PNGs that Review will seal.
  const manifest = JSON.stringify({rig_size: [2, 2], scale_rig_per_source: 1, ghost_px: {},
    parts: [{name: 'body', from: 'painting:body', x: 0, y: 0, w: 2, h: 2, opaque_px: 4,
      projected_core_px: 4, source_px_taken: 4, refused_drift_px: 0, merged_px: 0, seam_override_px: 0}]});
  for (const [side, file] of Object.entries(s.previousDraft.composites)) {
    const raster = PNG.sync.read(readFileSync(join(s.f.root, file.path)));
    writeWorkspaceFile(s.f.root, `${side}/rig/parts.json`, manifest);
    // Encode the crop separately so its raw hash cannot stand in for the composite hash.
    writeWorkspaceFile(s.f.root, `${side}/rig/parts/body.png`, PNG.sync.write(raster, {deflateLevel: 0}));
  }
  const out = join(s.f.scratch, 'stock-diff.json');
  const partsCli = join(import.meta.dir, '../node_modules/@rig-c/parts/cli.ts');
  const result = Bun.spawnSync([process.execPath, partsCli, 'diff-drafts', '--left', 'previous', '--right', 'current', '--out', out],
    {cwd: s.f.root});
  expect(result.exitCode, result.stderr.toString()).toBe(0);
  const bytes = readFileSync(out), report = JSON.parse(bytes.toString('utf8'));
  expect(report).toMatchObject({spec: 'rig-parts-draft-diff/1',
    left: {composite_sha256: previous.sha256}, right: {composite_sha256: current.sha256}});
  expect(report).not.toHaveProperty('schema');
  expect(current.sha256).not.toBe(previous.sha256);

  const context = withDiff(s, bytes);
  s.f.setContext(context);
  const publication = await s.f.publish(), retained = s.f.session.retainedSource(publication.publicationId);
  const diff = context.previousDraft.diff;
  expect(publication.source.previousDraft).toEqual(context.previousDraft);
  expect(retained.seals).toContainEqual(diff);
  expect(readPreviousDraftBytes(retained.snapshotRoot, diff, 'diff')).toEqual(bytes);

  for (const operand of ['current', 'previous'] as const) {
    const substitute = writeWorkspaceFile(s.f.root, `substitute/${operand}.png`, makeSyntheticPngBytes(56));
    const composites = {...s.previousDraft.composites, [operand]: substitute};
    s.f.setContext({...context, files: [composites.current, composites.previous, diff],
      previousDraft: {...context.previousDraft, composites}});
    await expectRefusal(s.f, 'DIFF_INVALID');
  }
});

test('sealed diff admits exact hash values at arbitrary object and array depths and preserves its bytes', async () => {
  const s = await fixture(), {current, previous} = s.previousDraft.composites;
  const schema = 'rig-parts-draft-diff/1', depth = 24_000;
  const bytes = Buffer.from(`{"schema":"${schema}","opaque":${'['.repeat(depth)}{"pair":["${current.sha256}",{"value":"${previous.sha256}"}]}${']'.repeat(depth)}}`);
  // jscpd:ignore-start -- deep-nesting sealed-diff test asserts identical publish/retained seal invariants as top-level diff case
  const context = withDiff(s, bytes);
  s.f.setContext(context);
  const publication = await s.f.publish(), retained = s.f.session.retainedSource(publication.publicationId);
  const diff = context.previousDraft.diff;
  expect(publication.source.previousDraft).toEqual(context.previousDraft);
  expect(retained.seals).toContainEqual(diff);
  expect(readPreviousDraftBytes(retained.snapshotRoot, diff, 'diff')).toEqual(bytes);
  // jscpd:ignore-end
});

test('sealed diff admits equal spec and schema markers', async () => {
  const s = await fixture(), {current, previous} = s.previousDraft.composites;
  const schema = 'rig-parts-draft-diff/1';
  const context = withDiff(s, JSON.stringify({schema, spec: schema, hashes: [current.sha256, previous.sha256]}));
  s.f.setContext(context);
  expect((await s.f.publish()).source.previousDraft).toEqual(context.previousDraft);
});

test('sealed diff names missing and conflicting markers', async () => {
  const s = await fixture(), {current, previous} = s.previousDraft.composites;
  const schema = 'rig-parts-draft-diff/1', hashes = [current.sha256, previous.sha256];
  s.f.setContext(withDiff(s, JSON.stringify({payload: {schema, spec: schema}, hashes})));
  await expectRefusal(s.f, 'DIFF_INVALID reason=marker-missing');
  for (const markers of [
    {schema, spec: 'rig-parts-draft-diff/2'},
    {schema: 'rig-parts-draft-diff/2', spec: schema},
    {schema, spec: null},
  ]) {
    s.f.setContext(withDiff(s, JSON.stringify({...markers, hashes})));
    await expectRefusal(s.f, 'DIFF_INVALID reason=marker-conflict');
  }
});

test('sealed diff refuses wrong markers, missing or inexact hash values, JSON keys alone and invalid UTF-8', async () => {
  const s = await fixture(), {current, previous} = s.previousDraft.composites;
  const schema = 'rig-parts-draft-diff/1';
  const hashes = [current.sha256, previous.sha256];
  for (const value of [
    {schema: 'rig-parts-draft-diff/2', hashes},
    {spec: 'rig-parts-draft-diff/2', hashes},
    {schema: 'rig-parts-draft-diff/2', spec: 'rig-parts-draft-diff/2', hashes},
    {schema, hashes: [previous.sha256]},
    {schema, hashes: [current.sha256, current.sha256]},
    {schema, hashes: [current.sha256, 'sha256:' + previous.sha256]},
    {schema, hashes: [current.sha256, previous.sha256.toUpperCase()]},
    {schema, [current.sha256]: previous.sha256},
    [{schema, hashes}],
  ]) {
    s.f.setContext(withDiff(s, JSON.stringify(value)));
    await expectRefusal(s.f, 'DIFF_INVALID');
  }
  for (const bytes of [Buffer.from('{'), Buffer.from([0xff])]) {
    s.f.setContext(withDiff(s, bytes));
    await expectRefusal(s.f, 'DIFF_INVALID');
  }
});
}
