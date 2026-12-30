import {afterEach, expect, test} from 'bun:test';
import {Database} from 'bun:sqlite';
import {createHash} from 'node:crypto';
import {readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {JOB_API_SCHEMA, startJobHost, type JobHostOptions, type JobOwnerHost} from '../src/job-host.ts';
import type {jobFixture} from './helpers/job-api-fixture.ts';
import {baseOptions, createJobHostAttachFixtures, semantic} from './helpers/job-host-attach.ts';

const {createFixture, hosts, cleanup} = createJobHostAttachFixtures();
afterEach(cleanup);

const seeded1400 = {seed: 'review-1400', at: '2026-10-01T12:34:56.789Z'};
const otherSeed1400 = {...seeded1400, seed: 'review-1400-other'};

async function managedHost1400(options: JobHostOptions) {
  const host = await startJobHost(options);
  hosts.push(host);
  expect(host.reused).toBe(false);
  return host;
}

async function publishFields1400(f: Awaited<ReturnType<typeof jobFixture>>) {
  await writeFile(join(f.root, 'project.json'), '{"schema":"rig-create/project@0","interview":{}}\n');
  f.setRecordPath('project.json');
  const input = await f.publishRequest();
  if (input.verb !== 'publish') throw new Error('publish fixture');
  return {expectedGeneration: 0, idempotencyKey: 'publish-1400', result: input.result, freeze: input.freeze};
}

function storedBytes1400(host: JobOwnerHost, path: string): string {
  const db = new Database(join(host.session.attestation().stateDir, 'jobs.sqlite'), {readonly: true});
  try {
    const row = db.query<{bytes: string | null}, [string, string]>(
      'SELECT document -> ? AS bytes FROM jobs WHERE job_id = ?',
    ).get(path, host.session.jobId);
    if (!row?.bytes) throw new Error('Missing stored JSON at ' + path);
    return row.bytes;
  } finally {
    db.close();
  }
}

async function ui1400(host: JobOwnerHost, route: 'displayed' | 'acts', input: unknown) {
  return fetch(host.origin + '/jobs/' + host.session.jobId + '/ui/' + route, {
    method: 'POST',
    headers: {'Content-Type': 'application/json', Origin: host.origin,
      'X-Review-Capability': host.session.hostCredentials().ui},
    body: JSON.stringify(input),
  });
}

async function comment1400(host: JobOwnerHost, publication: {publicationId: string; source: {sourceHash: string}},
  pageId: string, text: string) {
  const response = await ui1400(host, 'displayed', {
    pageId, publicationId: publication.publicationId, sourceHash: publication.source.sourceHash,
  });
  const display = await response.json();
  expect(display).toMatchObject({ok: true, value: {pageId, publicationId: publication.publicationId}});
  return {...display.value, expectedGeneration: host.session.status().generation,
    submissionId: 'fixed-submission-1400', kind: 'comments', value: {comments: [{text}]}};
}

async function publication1400(host: JobOwnerHost, fields: Awaited<ReturnType<typeof publishFields1400>>,
  seeded?: typeof seeded1400) {
  const publish = () => fetch(host.origin + '/jobs/' + host.session.jobId + '/api', {
    method: 'POST',
    headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + host.session.hostCredentials().agent},
    body: JSON.stringify({schema: JOB_API_SCHEMA, jobId: host.session.jobId, requestId: 'publish-1400',
      verb: 'publish', ...fields}),
  });
  const receiptBytes = await (await publish()).text();
  const published = JSON.parse(receiptBytes);
  expect(published).toMatchObject({ok: true});
  const publication = published.value;
  const publicationBytes = storedBytes1400(host, '$.publications."' + publication.publicationId + '".publication');
  const eventBytes = storedBytes1400(host, '$.events[0]');
  const history = await semantic(host, 'next', {after: null, waitMs: 0});
  expect(history).toMatchObject({ok: true, value: {events: [{type: 'published'}]}});
  expect(JSON.stringify(history.value!.events[0])).toBe(eventBytes);
  const storedReceipt = storedBytes1400(host, '$.replays."agent:publish-1400".value');
  expect(await (await publish()).text()).toBe(receiptBytes);
  expect(storedReceipt).toBe(publicationBytes);
  expect(JSON.stringify(publication)).toBe(publicationBytes);
  const response = await fetch(host.origin + '/jobs/' + host.session.jobId + '/publications/' + publication.publicationId);
  const display = await response.json();
  expect(display).toMatchObject({ok: true, value: {publication}});
  for (const item of [JSON.parse(publicationBytes), publication, JSON.parse(eventBytes).publication,
    host.session.status().publication, display.value.publication]) {
    if (seeded) {
      expect(item).toMatchObject({seeded: true, publishedAt: seeded.at, interview: {evaluatedAt: seeded.at}});
    } else {
      expect(Object.hasOwn(item, 'seeded')).toBe(false);
    }
  }
  if (seeded) {
    const framed = JSON.stringify(['rig-review/seeded-instance@1', seeded.seed,
      host.session.jobId, publication.generation, publication.source.sourceHash]);
    expect(publication.instanceKey).toBe(createHash('sha256').update(framed, 'utf8').digest('hex'));
    const base = '/jobs/' + host.session.jobId + '/publications/' + publication.publicationId +
      '/instances/' + publication.instanceKey + '/';
    expect(display.value.routes).toEqual({entry: base, apiBase: base + 'api/', assetsBase: base + 'assets/'});
    const review = await fetch(host.origin + display.value.routes.apiBase + 'review');
    expect(review.status).toBe(200);
    await review.arrayBuffer();
  }
  return {publication, publicationBytes, eventBytes, receiptBytes};
}

async function submit1400(host: JobOwnerHost, input: Awaited<ReturnType<typeof comment1400>>,
  publicationId: string, pinnedAt?: string) {
  const response = await ui1400(host, 'acts', input);
  const receipt = await response.text();
  const saved = JSON.parse(receipt);
  expect(saved).toMatchObject({ok: true, value: {
    schema: 'rig-review/act@10', jobId: host.session.jobId, publicationId, kind: 'comments', value: input.value,
    ...(pinnedAt ? {at: pinnedAt} : {}),
  }});
  expect(Object.hasOwn(saved.value, 'seeded')).toBe(false);
  const actBytes = storedBytes1400(host, '$.acts."' + saved.value.actId + '"');
  expect(actBytes).toBe(JSON.stringify(saved.value));
  return {actId: saved.value.actId, actBytes, receipt};
}

test('#1400 seeded hosts reproduce durable publication, publish receipt, published event and act@10 across roots', async () => {
  const first = await createFixture();
  const second = await createFixture();
  expect(first.root).not.toBe(second.root);
  const run = async (f: typeof first, seeded: typeof seeded1400) => {
    const host = await managedHost1400({...baseOptions(f), seeded});
    const published = await publication1400(host, await publishFields1400(f), seeded);
    const input = await comment1400(host, published.publication, 'page-one', ' exact 한글\n');
    const act = await submit1400(host, input, published.publication.publicationId, seeded.at);
    return {jobId: host.session.jobId, ...published, ...act};
  };
  const a = await run(first, seeded1400);
  const b = await run(second, seeded1400);
  expect(b).toEqual(a);

  const otherSeed = await run(await createFixture(), otherSeed1400);
  expect(otherSeed.jobId).not.toBe(a.jobId);
  expect(otherSeed.publication.publicationId).not.toBe(a.publication.publicationId);
  expect(otherSeed.actId).not.toBe(a.actId);

  const changed = await createFixture();
  const manifest = join(changed.root, 'out/review.json');
  const sameManifest = await readFile(manifest, 'utf8');
  expect(sameManifest).toBe(await readFile(join(first.root, 'out/review.json'), 'utf8'));
  await writeFile(manifest, sameManifest + ' ');
  const otherBytes = await run(changed, seeded1400);
  expect(otherBytes.jobId).toBe(a.jobId);
  expect(otherBytes.publication.publicationId).not.toBe(a.publication.publicationId);
});

test('#1400 live publications omit seeded across all projections and reject request opt-in', async () => {
  const f = await createFixture();
  const options = baseOptions(f);
  const host = await managedHost1400(options);
  await expect(startJobHost({...options, seeded: seeded1400})).rejects.toMatchObject({
    code: 'JOB_HOST_REUSE_MISMATCH', option: 'seeded',
  });
  const fields = await publishFields1400(f);
  expect(await semantic(host, 'publish', {...fields, seeded: seeded1400}))
    .toMatchObject({ok: false, error: {code: 'JOB_REQUEST_INVALID'}});
  const {publication} = await publication1400(host, fields);
  const input = await comment1400(host, publication, 'page-one', 'live');
  await submit1400(host, input, publication.publicationId);
});

test('#1400 seeded startup refuses incompatible reuse, root collision, invalid inputs and closed reincarnation', async () => {
  const f = await createFixture();
  const other = await createFixture();
  const options = baseOptions(f);
  for (const seeded of [
    {...seeded1400, seed: ''}, {...seeded1400, seed: 'a/b'}, {...seeded1400, seed: 'a'.repeat(129)},
    {...seeded1400, at: 'invalid'}, {...seeded1400, at: '2026-10-01'},
    {...seeded1400, at: '2026-02-30T00:00:00.000Z'},
  ]) {
    await expect(managedHost1400({...options, seeded})).rejects.toMatchObject({code: 'JOB_REQUEST_INVALID'});
  }
  expect(await Bun.file(join(options.stateDir, 'jobs.sqlite')).exists()).toBe(false);
  const seededOptions = {...options, seeded: seeded1400};
  const host = await managedHost1400(seededOptions);
  for (const seeded of [undefined, otherSeed1400, {...seeded1400, at: '2026-10-01T12:34:57.789Z'}]) {
    await expect(startJobHost({...options, seeded})).rejects.toMatchObject({
      code: 'JOB_HOST_REUSE_MISMATCH', option: 'seeded',
    });
  }
  await expect(startJobHost({...baseOptions(other), stateDir: options.stateDir, seeded: seeded1400}))
    .rejects.toMatchObject({code: 'JOB_HOST_SEED_CONFLICT'});

  expect(await semantic(host, 'close', {expectedGeneration: 0, idempotencyKey: 'close-1400', reason: 'done'}))
    .toMatchObject({ok: true});
  host.stop();
  await expect(startJobHost(seededOptions)).rejects.toMatchObject({code: 'JOB_CLOSED'});
  const successor = await managedHost1400({...options, seeded: otherSeed1400});
  expect(successor.session.status()).toMatchObject({status: 'active', generation: 0, publication: null});
  expect(successor.session.jobId).not.toBe(host.session.jobId);
});

test('#1400 seeded submission ID conflict across pages preserves the first act, event and replay bytes', async () => {
  const f = await createFixture();
  const host = await managedHost1400({...baseOptions(f), seeded: seeded1400});
  const {publication} = await publication1400(host, await publishFields1400(f), seeded1400);
  const first = await comment1400(host, publication, 'page-one', 'first comment');
  const second = await comment1400(host, publication, 'page-two', 'second comment');
  expect(second.displayedNonce).not.toBe(first.displayedNonce);
  const saved = await submit1400(host, first, publication.publicationId, seeded1400.at);
  const paths = ['$.acts', '$.events', '$.replays'];
  const before = paths.map(path => storedBytes1400(host, path));
  const status = host.session.status();
  const response = await ui1400(host, 'acts', second);
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ok: false, error: {code: 'JOB_IDEMPOTENCY_CONFLICT'}});
  expect(paths.map(path => storedBytes1400(host, path))).toEqual(before);
  expect(host.session.status()).toEqual(status);
  expect(await (await ui1400(host, 'acts', first)).text()).toBe(saved.receipt);
  expect(paths.map(path => storedBytes1400(host, path))).toEqual(before);
});

test('#1400 matching seeded hosts reuse and strict attach refuses seeded/live mismatches in both directions', async () => {
  const f = await createFixture();
  const options = baseOptions(f);
  const seededOptions = {...options, seeded: seeded1400};
  const owner = await managedHost1400(seededOptions);
  const liveOptions = {...options, stateDir: join(f.scratch, 'live-state')};
  const live = await managedHost1400(liveOptions);
  expect(owner.attachment).not.toBeNull();
  expect(live.attachment).not.toBeNull();

  for (const options of [seededOptions, {...seededOptions, reuseOnly: {expected: owner.attachment!}}]) {
    const reused = await startJobHost(options);
    hosts.push(reused);
    expect(reused.reused).toBe(true);
    expect(reused.origin).toBe(owner.origin);
    expect(reused.session.jobId).toBe(owner.session.jobId);
    expect(reused.attachment).toEqual(owner.attachment);
  }

  await expect(startJobHost({...options, reuseOnly: {expected: owner.attachment!}}))
    .rejects.toMatchObject({code: 'JOB_HOST_REUSE_MISMATCH', field: 'seeded'});
  await expect(startJobHost({...liveOptions, seeded: seeded1400, reuseOnly: {expected: live.attachment!}}))
    .rejects.toMatchObject({code: 'JOB_HOST_REUSE_MISMATCH', field: 'seeded'});
});
