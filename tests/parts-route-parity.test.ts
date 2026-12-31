import {afterAll, expect, test} from 'bun:test';
import {readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {startPartsServer} from '../src/parts-server.ts';
import {loadPartsView, verdictSource} from '../src/parts-view.ts';
import {writeDifferencePackage} from './helpers/parts-difference-package.ts';
import {
  capability, foreign, partsPath, stagePath, suffixes, absent, missing, needsCapability, rows, sha, read,
  refusal, type Metadata, asset, ranges, authorized, closed, temp,
} from './parts-route-parity-fixture.ts';
import {registerStageParts} from './parts-route-parity-stage.ts';
import {registerRetainedParts} from './parts-route-parity-retained.ts';

test('standalone Parts metadata, media and neighboring reads over HTTP', () => temp(async root => {
  const path = join(root, 'standalone');
  await writeDifferencePackage(path, true);
  const painting = join(path, 'painting.png'), part = join(path, 'parts/body.png');
  const image = await readFile(part);
  const pkg = await loadPartsView(path, {painting});
  const server = await startPartsServer(pkg, {port: 0, capability, exitOnClose: false});
  try {
    const lane = {label: 'standalone', origin: server.url.origin, prefix: '', base: partsPath, capability};
    const get = await read(lane, 'metadata/get', partsPath, {status: 200, policy: 'parts'});
    const data = JSON.parse(get.bytes.toString('utf8')) as Metadata;
    expect(data).toMatchObject({mode: 'parts', sourceHash: verdictSource(pkg).sha256, verdict: null, differenceAvailable: true});
    expect(data.items[0]?.imageHash).toBe(sha(image));
    await read(lane, 'review/embedded', '/api/review', {
      status: 200, policy: 'parts', body: '{"subject":"parts","parts":' + get.bytes.toString('utf8') + '}',
    });
    await refusal(lane, 'metadata/head', partsPath, 404, missing, 'parts', {method: 'HEAD'});
    await asset(lane, 'image/get', '/image/0', 'parts', image);
    await asset(lane, 'image/head', '/image/0', 'parts', image, {method: 'HEAD'});
    await asset(lane, 'image/last', '/image/1', 'parts', await readFile(join(path, 'parts/front.png')));
    await ranges(lane, '/image/0', 'parts', image);
    for (const method of ['GET', 'HEAD'] as const) {
      await refusal(lane, 'page/' + method, partsPath + '/page/0', 404, missing, 'parts', {method});
    }
    for (const suffix of suffixes) {
      const label = suffix || '/metadata', target = partsPath + suffix;
      await refusal(lane, 'no-cap' + label, target, 403, needsCapability, 'capability', {method: 'POST', headers: foreign});
      await refusal(lane, 'wrong-cap' + label, target, 403, needsCapability, 'capability', {method: 'PUT', headers: {...authorized(lane), 'X-Review-Capability': 'wrong'}});
      await refusal(lane, 'authorized-write' + label, target, 404, missing, 'parts', {method: 'POST', headers: authorized(lane), body: '{'});
    }
    await read(lane, 'metadata/foreign-query-range', partsPath + '?unused=1',
      {status: 200, policy: 'parts', body: get.bytes}, {headers: {...foreign, Range: 'bytes=0-3'}});
    await asset(lane, 'image/leading-zero', '/image/00?unused=1', 'parts', image, {headers: foreign});
    await refusal(lane, 'page/leading-zero', partsPath + '/page/00', 404, missing, 'parts', {headers: foreign});
    for (const suffix of ['/image/2', '/image/' + absent, '/image/-1', '/page/0.0', '/page/0/extra']) {
      await refusal(lane, 'index' + suffix, partsPath + suffix, 404, missing, 'parts');
    }
    await closed(lane, stagePath, missing, 'parts', 'closed-stage');
    await asset(lane, 'neighbor/painting', '/painting', 'parts', await readFile(painting));
    await refusal(lane, 'neighbor/painting-head', partsPath + '/painting', 404, missing, 'parts', {method: 'HEAD'});
    await read(lane, 'neighbor/difference', partsPath + '/difference/0?threshold=16&footprints=true', {
      status: 200, policy: 'parts', type: 'image/png',
      extra: {'x-difference-count': '1', 'x-difference-covered': '80', 'x-difference-compared': '239'},
    });
    await refusal(lane, 'neighbor/export', partsPath + '/export?format=json', 409, 'PARTS_VERDICT_UNAVAILABLE: no saved verdict to read', 'parts');
    await refusal(lane, 'neighbor/verdict-write', partsPath + '/verdict', 404, missing, 'parts', {method: 'POST', headers: authorized(lane), body: '{'});
    try {
      await writeFile(part, Buffer.concat([image, Buffer.from('changed')]));
      await refusal(lane, 'metadata/changed-file', partsPath, 409,
        'PARTS_VIEW_SOURCE_CHANGED: body.png changed after the view opened; reopen it to review what is on disk', 'parts');
    } finally {await writeFile(part, image);}
  } finally {await server.stop(true);}
}), 15_000);

registerStageParts();
registerRetainedParts();

afterAll(async () => {
  const receipt = process.env.REVIEW_PARTS_ROUTE_PARITY_RECEIPT;
  if (receipt) await writeFile(receipt, rows.map(row => JSON.stringify(row)).join('\n') + '\n', {flag: 'wx', mode: 0o600});
  console.log('Parts route parity: ' + rows.length + ' HTTP rows');
});
