import { expect, test } from 'bun:test';
import { mkdirSync, readFileSync, writeFileSync, symlinkSync, unlinkSync, statSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { jobHash } from '../src/job-api.ts';
import { retainedPublicationRoutes } from '../src/job-front.ts';
import { makeSyntheticPngBytes } from './helpers/job-record-fixture.ts';
import { checkpointFixtures } from './helpers/job-checkpoint-evidence-fixtures.ts';

const { packageFixture, contextWithEvidence, metadata } = checkpointFixtures();

for (const format of ['png', 'svg', 'SvG'] as const) test(`#636: ${format} original retains metadata and evidence without requiring a PNG comparison`, async () => {
  const f = await packageFixture(), out = join(f.root, 'out');
  const part = readFileSync(join(out, 'rigid.png'));
  const painting = format === 'png' ? makeSyntheticPngBytes(10, 100, 200)
    : Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><rect width="1" height="1" fill="red"/></svg>');
  mkdirSync(join(out, 'draft/parts'), {recursive: true});
  writeFileSync(join(out, 'draft/parts/body.png'), part);
  const partsBytes = JSON.stringify({rig_size: [2, 2], scale_rig_per_source: 1,
    parts: [{name: 'body', x: 0, y: 0, w: 1, h: 1}]});
  writeFileSync(join(out, 'draft/parts.json'), partsBytes);
  writeFileSync(join(out, 'config.json'), '{}');
  writeFileSync(join(out, `painting.${format}`), painting);
  const manifest = JSON.parse(readFileSync(join(out, 'review.json'), 'utf8'));
  writeFileSync(join(out, 'review.json'), JSON.stringify({...manifest,
    producer: {config: 'config.json', parts: 'draft', source: `painting.${format}`}}));
  const parts = {enumeratorVersion: f.partsEnumerator.version,
    manifest: {path: 'out/draft/parts.json' as const, sha256: jobHash(partsBytes)},
    images: [{path: 'parts/body.png', role: 'part', sha256: jobHash(part)}]};
  f.setPartsReferences(parts.images.map(({path, role}) => ({path, role})));
  f.setContext({...f.getContext(), parts, partIds: ['body']});
  const {packet} = contextWithEvidence(f), publication = await f.publish();
  const retained = f.session.retainedSource(publication.publicationId);
  const sourceBytes = JSON.stringify(retained.source);
  expect(retained.source.checkpointEvidence).toEqual([packet]);
  expect(publication.source.checkpointEvidence).toEqual([packet]);
  const response = await metadata(f.session, publication), body = await response.json();
  expect(response.status).toBe(200);
  expect(body.sourceHash).toBe(publication.source.sourceHash);
  expect(body.sourcePainting.sha256).toBe(jobHash(painting));
  const original = await metadata(f.session, publication, 'review-painting');
  expect(original.status).toBe(200);
  expect(Buffer.from(await original.arrayBuffer())).toEqual(Buffer.from(painting));
  const view = await metadata(f.session, publication, 'api/stage-parts');
  expect(view.status).toBe(200);
  const inventory = await view.json();
  expect(inventory.items.map((item: {name: string}) => item.name)).toEqual(['body']);
  expect(inventory.painting).toEqual(format === 'png' ? {sha256: jobHash(painting), width: 2, height: 2} : null);
  expect(inventory.differenceAvailable).toBe(false);
  for (const member of [...packet.tiles, packet.table]) {
    expect(retained.seals).toContainEqual({path: member.path, sha256: member.sha256});
  }
  for (const member of body.checkpointEvidence[0].tiles) {
    const tile = await metadata(f.session, publication, member.url.slice(1));
    expect(tile.status).toBe(200);
    expect(jobHash(new Uint8Array(await tile.arrayBuffer()))).toBe(member.sha256);
  }
  const table = await metadata(f.session, publication, body.checkpointEvidence[0].table.url.slice(1));
  expect(table.status).toBe(200);
  expect(jobHash(new Uint8Array(await table.arrayBuffer()))).toBe(packet.table.sha256);
  const retainedPainting = join(retained.snapshotRoot, `out/painting.${format}`);
  expect(readFileSync(retainedPainting)).toEqual(Buffer.from(painting));
  expect(readFileSync(join(out, `painting.${format}`))).toEqual(Buffer.from(painting));
  expect(JSON.stringify(f.session.retainedSource(publication.publicationId).source)).toBe(sourceBytes);
  // Omitting SVG from the optional comparison never removes its original seal.
  const changed = Buffer.from(painting); changed[changed.length - 1] ^= 1;
  writeFileSync(retainedPainting, changed);
  try {
    for (const path of ['api/review', 'api/stage-parts', 'review-painting']) {
      const refusal = await metadata(f.session, publication, path);
      expect(refusal.status).toBe(409);
      await refusal.text();
    }
  } finally { writeFileSync(retainedPainting, painting); }
  expect(readFileSync(retainedPainting)).toEqual(Buffer.from(painting));
  expect(readFileSync(join(out, `painting.${format}`))).toEqual(Buffer.from(painting));
});

const bindingMutations = [
  'removed', 'different size', 'same size and restored mtime', 'symlink escape',
  'recreated with identical bytes', 'recreated with different bytes',
] as const;

for (const mutation of bindingMutations) test(`pinned package recheck: ${mutation}`, async () => {
  const f = await packageFixture();
  const out = join(f.root, 'out');
  const manifestPath = join(out, 'review.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const member = 'binding-probe.bin';
  const original = Buffer.from('original');
  const different = Buffer.from('modified');
  writeFileSync(join(out, member), original);
  writeFileSync(manifestPath, JSON.stringify({...manifest,
    authoring: [...(manifest.authoring ?? []), {id: 'binding-probe', label: 'Binding probe', path: member}]}));
  const publication = await f.publish();
  const retained = f.session.retainedSource(publication.publicationId);
  const held = join(retained.snapshotRoot, 'out', member);
  const time = new Date('2024-01-01T00:00:00Z');
  utimesSync(held, time, time);
  const before = statSync(held);
  const route = retainedPublicationRoutes(f.session);
  const request = () => route(f.session.jobId, publication.publicationId, publication.instanceKey,
    'api/review', new Request('http://127.0.0.1/api/review'));
  const initial = await request();
  expect(initial.status).toBe(200);
  await initial.text();

  switch (mutation) {
    case 'removed':
      unlinkSync(held);
      break;
    case 'different size':
      writeFileSync(held, Buffer.concat([original, Buffer.from('!')]));
      break;
    case 'same size and restored mtime': {
      // A size/mtime shortcut would miss this change and incorrectly return HTTP 200.
      writeFileSync(held, different);
      utimesSync(held, time, time);
      const after = statSync(held);
      expect(after.size).toBe(before.size);
      expect(after.mtimeMs).toBe(before.mtimeMs);
      break;
    }
    case 'symlink escape':
      unlinkSync(held);
      symlinkSync(join(out, member), held);
      break;
    case 'recreated with identical bytes':
    case 'recreated with different bytes':
      unlinkSync(held);
      writeFileSync(held, mutation === 'recreated with identical bytes' ? original : different);
      break;
  }
  const next = await request();
  if (mutation === 'recreated with identical bytes') {
    expect(next.status).toBe(200);
    await next.text();
  } else {
    expect(next.status).toBe(409);
    expect(await next.json()).toMatchObject({error: {code: 'JOB_SOURCE_MISMATCH'}});
  }
});
