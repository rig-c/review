import {expect, test} from 'bun:test';
import {join} from 'node:path';
import {readFile} from 'node:fs/promises';
import {waitForActBatch} from '../src/job-cli.ts';
import {JOB_API_SCHEMA} from '../src/job-contract.ts';
import {partsCommentsPath} from '../src/local-comments.ts';
import {startPartsServer} from '../src/parts-server.ts';
import {loadPartsView, verdictSource} from '../src/parts-view.ts';
import {envelope} from './job-next-wait-fixture.ts';
import {capability, partsPath, temp} from './parts-route-parity-fixture.ts';
import {err, local, sendId, wire} from './comment-route-parity-wire.ts';
import {writeDifferencePackage} from './helpers/parts-difference-package.ts';

const shadows = ['constructor', '__proto__', 'toString'];
const initial = {schema: JOB_API_SCHEMA, verb: 'next', jobId: 'job-1', requestId: 'request-one',
  after: 'cursor-1', waitMs: 1000} as const;
const closed = {events: [], cursor: initial.after, status: 'closed'};
const respond = (batch: object) => Response.json(envelope(batch));

test('next rejects cursor movement without events and own shadow fields on a closed batch', async () => {
  for (const batch of [{...closed, cursor: 'cursor-2'}, ...shadows.map(key => ({...closed, [key]: true}))]) {
    await expect(waitForActBatch(async () => respond(batch), initial, 1000)).rejects.toThrow('JOB_REQUEST_INVALID');
  }
  expect((await waitForActBatch(async () => respond(closed), initial, 1000)).kind).toBe('closed');
});

test('zero budget preserves the cursor without dispatch, positive budget admits the same response', async () => {
  let sent = 0;
  const send = async () => {sent++; return respond(closed);};
  expect(await waitForActBatch(send, initial, 0)).toMatchObject({kind: 'timeout', cursor: initial.after, batch: null});
  expect(sent).toBe(0);
  expect((await waitForActBatch(send, initial, 1000)).kind).toBe('closed');
  expect(sent).toBe(1);
});

test('caller abort during dispatch wins over a completed response and releases its body', async () => {
  for (const abort of [true, false]) {
    const controller = new AbortController();
    const response = respond(closed);
    const pending = waitForActBatch(async () => {
      if (abort) controller.abort(new Error('cancel at dispatch'));
      return response;
    }, initial, 1000, controller.signal);
    if (abort) await expect(pending).rejects.toThrow('cancel at dispatch');
    else expect((await pending).kind).toBe('closed');
    expect(response.bodyUsed).toBe(true);
  }
});

function withParts(run: (origin: string, pkg: Awaited<ReturnType<typeof loadPartsView>>, path: string) => Promise<void>) {
  return temp(async root => {
    const path = join(root, 'parts');
    await writeDifferencePackage(path, true);
    const pkg = await loadPartsView(path, {painting: join(path, 'painting.png')});
    const server = await startPartsServer(pkg, {port: 0, capability, exitOnClose: false});
    try {await run(server.url.origin, pkg, path);}
    finally {await server.stop(true);}
  });
}

test('comment method, origin, media and own shadow fields refuse before a valid append', () => withParts(async (origin, pkg) => {
  const send = wire([], {name: 'boundary', origin, prefix: '', capability, policy: 'parts'}, 'POST', local);
  const payload = {sendId, sourceHash: verdictSource(pkg).sha256, value: {comments: [{text: 'boundary'}]}};
  const body = JSON.stringify(payload);
  await send.exact('method', {body, method: 'PUT'}, 404, err('Not found'));
  await send.exact('origin', {body, origin: null}, 403, err('Same-origin Origin required'));
  await send.exact('media', {body, media: 'text/plain'}, 400, err('Expected application/json'));
  for (const key of shadows) {
    await send.exact(key, {body: JSON.stringify({...payload, [key]: true})}, 400, err('JOB_ACT_INVALID'));
  }
  const path = partsCommentsPath(pkg);
  expect(await Bun.file(path).exists()).toBe(false);
  const {raw} = await send.read('append', {body}, 200, 'parts');
  expect(JSON.parse(raw).sendId).toBe(sendId);
  expect(JSON.parse(await readFile(path, 'utf8')).sends).toMatchObject([{sendId, value: payload.value}]);
}));

test('Parts image index refuses inherited names and accepts zero with the same extra query', () => withParts(async (origin, _, path) => {
  const image = await readFile(join(path, 'parts/body.png'));
  for (const key of shadows) {
    const query = new URLSearchParams({[key]: '0'});
    const get = (index: string) => fetch(origin + partsPath + '/image/' + index + '?' + query);
    const bad = await get(key);
    expect(bad.status).toBe(404);
    expect(await bad.text()).toBe(err('Not found'));
    const good = await get('0');
    expect(good.status).toBe(200);
    expect(Buffer.from(await good.arrayBuffer())).toEqual(image);
  }
}));

test('Parts Difference requires its own threshold even with a shadow query key', () => withParts(async origin => {
  for (const key of shadows) {
    const query = new URLSearchParams({[key]: '16', footprints: 'true'});
    const get = () => fetch(origin + partsPath + '/difference/0?' + query);
    const bad = await get();
    expect(bad.status).toBe(400);
    expect(await bad.text()).toBe(err('PARTS_COMPARISON_INVALID: threshold and footprints required'));
    query.set('threshold', '16');
    const good = await get();
    expect(good.status).toBe(200);
    expect(good.headers.get('x-difference-count')).toBe('1');
    expect((await good.arrayBuffer()).byteLength).toBeGreaterThan(0);
  }
}));
