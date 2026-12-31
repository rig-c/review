import {expect, test} from 'bun:test';
import {readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {PNG} from 'pngjs';
import {type JobSession} from '../src/job-session.ts';
import {recordScreenFixture} from './helpers/job-record-screen-fixture.ts';
import {realJobWindowFixture} from './helpers/job-window-fixture.ts';
import {partsDifferenceJobFixture} from './helpers/parts-difference-job-fixture.ts';
import {
  foreign, partsPath, stagePath, suffixes, navigation, absent, jobInvalid, jobMissing, type Lane, sha, read,
  refusal, type Metadata, metadata, asset, ranges, authorized, closed,
} from './parts-route-parity-fixture.ts';

function published(session: JobSession, origin: string, id: string, label: string) {
  const display = session.displayPublication(id);
  const lane: Lane = {origin, prefix: display.routes.apiBase.slice(0, -'/api/'.length), label, base: stagePath};
  expect(display.routes.apiBase).toBe('/jobs/' + session.jobId + '/publications/' + id + '/instances/' + display.publication.instanceKey + '/api/');
  const retained = session.retainedSourceV3(id);
  expect(display.publication.source.sourceHash).toBe(retained.source.sourceHash);
  return {lane, retained, key: display.publication.instanceKey};
}

async function retainedParts(lane: Lane, sourceHash: string, image: Buffer, firstMissing: number, previousDraft?: Metadata['previousDraft']) {
  const {get, data} = await metadata(lane, 'job', {
    mode: 'parts', sourceHash, inspectionSourceHash: sourceHash, readOnly: true, pages: [],
  });
  expect(data.previousDraft).toEqual(previousDraft);
  expect(data.items[0]?.imageHash).toBe(sha(image));
  await asset(lane, 'image/get', '/image/0', 'job', image);
  await asset(lane, 'image/head', '/image/0', 'job', image, {method: 'HEAD'});
  await ranges(lane, '/image/0', 'job', image);
  for (const method of ['GET', 'HEAD'] as const) {
    await read(lane, 'cache/' + method, lane.base + '/image/0', {
      status: 304, policy: 'job', type: null, body: '', length: null, seal: sha(image),
    }, {method, headers: {'If-None-Match': '"' + sha(image) + '"'}});
    await refusal(lane, 'page/' + method, lane.base + '/page/0', 404, jobMissing, 'job', {method});
  }
  for (const suffix of suffixes) {
    const target = lane.base + suffix, label = suffix || '/metadata';
    if (!suffix) await read(lane, 'foreign' + label, target, {status: 200, policy: 'job', body: get.bytes}, {headers: foreign});
    else if (suffix === '/image/0') await asset(lane, 'foreign' + label, suffix, 'job', image, {headers: foreign});
    else await refusal(lane, 'foreign' + label, target, 404, jobMissing, 'job', {headers: foreign});
    await refusal(lane, 'query' + label, target + '?unused=1', 400, jobInvalid, 'job');
    await refusal(lane, 'write/no-cap' + label, target, 405, jobInvalid, 'job', {method: 'POST', body: '{'});
    await refusal(lane, 'write/valid-cap' + label, target, 405, jobInvalid, 'job', {method: 'PUT', headers: authorized(lane), body: '{'});
  }
  await asset(lane, 'cross-site', '/image/0', 'job', image, navigation);
  await read(lane, 'metadata/same-origin-range', lane.base, {status: 200, policy: 'job', body: get.bytes},
    {headers: {Origin: lane.origin, Range: 'bytes=0-3'}});
  for (const suffix of ['/image/' + firstMissing, '/image/' + absent]) {
    await refusal(lane, 'index' + suffix, lane.base + suffix, 404, jobMissing, 'job');
  }
  for (const suffix of ['/image/00', '/image/-1', '/page/00', '/page/0.0', '/page/0/extra']) {
    await refusal(lane, 'index' + suffix, lane.base + suffix, 404, jobInvalid, 'job');
  }
  await closed(lane, partsPath, jobInvalid, 'job', 'closed-parts');
  return get;
}

export const registerRetainedParts = () => test('retained package and record Parts over publication-scoped HTTP', async () => {
  const pkg = await partsDifferenceJobFixture({previousDraft: true});
  try {
    const {session, origin} = pkg.host;
    const first = published(session, origin, pkg.publication.publicationId, 'job-package');
    first.lane.capability = pkg.credentials.ui;
    const p1 = await retainedParts(first.lane, first.retained.source.sourceHash, pkg.operand, 2, pkg.previousDraft?.draft);
    const partPath = 'parts/body.png', editedPath = 'edited/body.png';
    const retainedImage = first.retained.seals.find(file => file.path === 'out/' + editedPath);
    expect(retainedImage?.sha256).toBe(sha(pkg.operand));
    await asset(first.lane, 'image/last', '/image/1', 'job', await readFile(join(pkg.packageRoot, 'parts/front.png')));
    const difference = await read(first.lane, 'neighbor/difference-query', stagePath + '/difference/0?threshold=16&footprints=true', {
      status: 200, policy: 'job', type: 'image/png',
      extra: {'x-difference-count': '3', 'x-difference-covered': '80', 'x-difference-compared': '240'},
    });
    expect(PNG.sync.read(difference.bytes)).toMatchObject({width: pkg.part.width, height: pkg.part.height});

    const changed = PNG.sync.read(pkg.operand);
    changed.data[0]! ^= 255;
    const secondImage = PNG.sync.write(changed, {colorType: 2, inputColorType: 6});
    expect(sha(secondImage)).not.toBe(sha(pkg.operand));
    for (const path of [partPath, editedPath]) await writeFile(join(pkg.packageRoot, path), secondImage);
    const context = pkg.input.getContext();
    pkg.input.setContext({...context, parts: {...context.parts!, images: context.parts!.images.map(file =>
      file.path === partPath ? {...file, sha256: sha(secondImage)} : file)},
      files: context.files.map(file => file.path === 'out/' + editedPath ? {...file, sha256: sha(secondImage)} : file),
    });
    const next = await pkg.publish('parts', 'parts-second');
    const second = published(session, origin, next.publicationId, 'job-package-second');
    expect(second.retained.source.sourceHash).not.toBe(first.retained.source.sourceHash);
    const p2 = await metadata(second.lane, 'job', {sourceHash: second.retained.source.sourceHash, inspectionSourceHash: second.retained.source.sourceHash});
    expect(p2.data.items[0]?.imageHash).toBe(sha(secondImage));
    await asset(second.lane, 'prior-etag', '/image/0', 'job', secondImage, {headers: {'If-None-Match': '"' + sha(pkg.operand) + '"'}});
    await read(first.lane, 'isolation/metadata', stagePath, {status: 200, policy: 'job', body: p1.bytes});
    await asset(first.lane, 'isolation/image', '/image/0', 'job', pkg.operand);
    const mixed = {...first.lane, prefix: first.lane.prefix.slice(0, -first.key.length) + second.key};
    for (const suffix of ['', '/image/0']) await refusal(mixed, 'isolation/mixed' + (suffix || '/metadata'), stagePath + suffix, 409, 'JOB_DISPLAY_MISMATCH', 'job');
    const jobPrefix = '/jobs/' + session.jobId;
    await closed({...first.lane, prefix: jobPrefix}, stagePath, jobInvalid, 'job-front', 'closed-unpinned');
    await refusal({...first.lane, prefix: first.lane.prefix.replace('/publications/' + pkg.publication.publicationId + '/', '/publications/absent/'),
    }, 'unknown-publication', stagePath, 404, 'JOB_PUBLICATION_UNKNOWN', 'job');
    await refusal({...first.lane, prefix: '/jobs/absent' + first.lane.prefix.slice(jobPrefix.length)},
      'unknown-job', stagePath, 404, 'JOB_UNKNOWN', 'job');
    await refusal(first.lane, 'neighbor/old-publication-crop', stagePath + '/comment', 409, 'JOB_ACT_SOURCE_STALE', 'job',
      {method: 'POST', headers: authorized(first.lane), body: '{'});
  } finally {await pkg.close();}

  const record = await recordScreenFixture('option-set', false, undefined, 'plan-approved', true);
  try {
    const {lane, retained} = published(record.session, record.origin, record.display.publication.publicationId, 'job-record');
    lane.capability = record.session.hostCredentials().ui;
    const relative = 'derived/drafts/synthetic/parts/body.png';
    const original = await readFile(join(record.root, relative));
    const sealed = join(retained.snapshotRoot, relative);
    expect(retained.questions.some(question => question.hasParts)).toBe(true);
    expect(retained.seals.find(file => file.path === relative)?.sha256).toBe(sha(original));
    await retainedParts(lane, retained.source.sourceHash, original, 1);
    await refusal(lane, 'neighbor/closed-difference', stagePath + '/difference/0?threshold=16&footprints=true', 404, jobInvalid, 'job');
    try {
      await writeFile(sealed, Buffer.concat([original, Buffer.from('changed')]));
      await refusal(lane, 'seal/changed', stagePath + '/image/0', 409, 'JOB_SOURCE_MISMATCH', 'job');
    } finally {await writeFile(sealed, original);}
  } finally {await record.close();}

  const noPartsRecord = await recordScreenFixture('option-set');
  try {
    const {lane, retained} = published(noPartsRecord.session, noPartsRecord.origin, noPartsRecord.display.publication.publicationId, 'job-record-without-parts');
    expect(retained.questions.some(question => question.hasParts)).toBe(false);
    await closed(lane, stagePath, jobInvalid, 'job', 'missing-question');
  } finally {await noPartsRecord.close();}

  const noPartsPackage = await realJobWindowFixture();
  try {
    const id = (await noPartsPackage.publish()).publicationId;
    const {lane} = published(noPartsPackage.host.session, noPartsPackage.host.origin, id, 'job-package-without-parts');
    await refusal(lane, 'metadata', stagePath, 409, jobMissing, 'job');
    await refusal(lane, 'image', stagePath + '/image/0', 404, jobInvalid, 'job');
    await refusal(lane, 'page', stagePath + '/page/0', 404, jobInvalid, 'job');
  } finally {await noPartsPackage.close();}
}, 18_000);
