import {afterAll, expect, test} from 'bun:test';
import {createHash} from 'node:crypto';
import {cp, mkdtemp, readFile, realpath, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {PNG} from 'pngjs';
import {loadCompare} from '../src/compare.ts';
import {createCompareRequestContext} from '../src/compare-server.ts';
import type {JobSession} from '../src/job-session.ts';
import {loadReview} from '../src/manifest.ts';
import {loadOpenPackage, prepareOpenTarget} from '../src/open.ts';
import {startOpenWorkspace} from '../src/open-workspace.ts';
import {WORKSPACE_SCHEMA} from '../src/open-workspace-contract.ts';
import {targetCapability} from '../src/open-workspace-state.ts';
import {startPartsServer} from '../src/parts-server.ts';
import {loadPartsAtlas, loadPartsView, verdictSource} from '../src/parts-view.ts';
import {bindLocalServer, createReviewRequestContext} from '../src/server.ts';
import {interviewOpenFixture} from './helpers/interview-open-fixture.ts';
import {recordScreenFixture} from './helpers/job-record-screen-fixture.ts';
import {realJobWindowFixture} from './helpers/job-window-fixture.ts';
import {joinedVerdictFixture} from './helpers/joined-verdict-fixture.ts';
import {partsDifferenceJobFixture} from './helpers/parts-difference-job-fixture.ts';
import {writeDifferencePackage} from './helpers/parts-difference-package.ts';

const capability = 'a'.repeat(64);
const foreign = {Origin: 'https://foreign.invalid'};
const partsPath = '/api/parts';
const stagePath = '/api/stage-parts';
const suffixes = ['', '/image/0', '/page/0'];
const navigation = {headers: {'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document'}};
const absent = '9'.repeat(80);
const missing = 'Not found';
const unavailable = 'PARTS_IMAGE_UNAVAILABLE';
const workspaceRefusal = 'WORKSPACE_ROUTE_REFUSED';
const jobInvalid = 'JOB_REQUEST_INVALID';
const jobMissing = 'JOB_SOURCE_UNRETAINABLE';
const needsCapability = 'REVIEW_CAPABILITY_REQUIRED: reopen with rig-review open to edit';
const draftUnavailable = 'STAGE_DRAFT_UNAVAILABLE: no producer-compatible draft is supplied.';
const draftStale = 'STAGE_DRAFT_STALE: the requested revision is pending or no longer applied.';
const documentCsp = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors ";
const reviewCsp = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self'; frame-src 'self'; connect-src 'self'; font-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";
const jobCsp = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";
const frontCsp = "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";
const sandboxCsp = "default-src 'none'; script-src 'none'; sandbox";
type Policy = 'parts' | 'stage' | 'review' | 'workspace' | 'job' | 'job-front' | 'capability';
const policies: Record<Policy, [csp: string | null, referrer: string | null]> = {
  parts: [documentCsp + "'none'", null],
  stage: [documentCsp + "'self'", 'no-referrer'],
  review: [reviewCsp, 'no-referrer'],
  workspace: [frontCsp, 'no-referrer'],
  job: [jobCsp, 'no-referrer'],
  'job-front': [jobCsp, 'no-referrer'],
  capability: [null, null],
};
type Lane = {label: string; origin: string; prefix: string; base: string; capability?: string};
type Check = {
  status: number;
  policy: Policy;
  body?: string | Buffer;
  type?: string | null;
  length?: string | null;
  range?: string | null;
  media?: boolean;
  seal?: string;
  extra?: Record<string, string>;
};
type RequestOptions = {method?: 'GET' | 'HEAD' | 'POST' | 'PUT'; headers?: Record<string, string>; body?: string};
const applicationHeaders = [
  'content-type', 'content-length', 'content-disposition', 'content-encoding', 'content-security-policy',
  'cache-control', 'x-content-type-options', 'referrer-policy', 'accept-ranges', 'content-range',
  'etag', 'allow', 'vary', 'access-control-allow-origin',
  'x-difference-count', 'x-difference-covered', 'x-difference-compared',
];
const rows: {label: string; status: number; headers: Record<string, string | null>; bodyBytes: number; bodySha256: string}[] = [];
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const numberHeader = (bytes: Buffer) => String(bytes.length);

// Keep the wire body intact. Request origins, capabilities and random routing keys never enter the receipt.
async function read(lane: Lane, label: string, path: string, check: Check, request: RequestOptions = {}) {
  label = lane.label + '/' + label;
  const response = await fetch(lane.origin + lane.prefix + path, {
    ...request, redirect: 'manual', signal: AbortSignal.timeout(4_000),
  });
  const bytes = Buffer.from(await response.arrayBuffer());
  const headers = response.headers;
  const [csp, referrer] = policies[check.policy];
  for (const name of ['location', 'x-review-open-key', 'set-cookie', 'authorization', 'x-review-capability']) {
    expect(headers.get(name), label + ' ' + name).toBeNull();
  }
  const application = Object.fromEntries(applicationHeaders.map(name => [name, headers.get(name)]));
  rows.push({label, status: response.status, headers: application, bodyBytes: bytes.length, bodySha256: sha(bytes)});
  expect(response.status, label + ' body=' + (response.status === check.status ? '' : bytes.toString('utf8').slice(0, 250))).toBe(check.status);
  if (check.body !== undefined) expect(bytes.equals(Buffer.from(check.body)), label + ' exact body').toBe(true);
  const expectedHeaders = {
    'cache-control': check.seal ? 'private, max-age=31536000, immutable' : 'no-store',
    'x-content-type-options': 'nosniff',
    'content-security-policy': check.media ? sandboxCsp : csp,
    'referrer-policy': referrer,
    'content-type': check.type === undefined
      ? check.policy === 'workspace' || check.policy === 'job' && check.status === 200 ? 'application/json' : 'application/json;charset=utf-8'
      : check.type,
    'accept-ranges': check.media ? 'bytes' : null,
    'content-range': check.range ?? null,
    'etag': check.seal ? '"' + check.seal + '"' : null,
    'allow': null,
    'content-disposition': null,
    'access-control-allow-origin': null,
    ...check.extra,
  };
  for (const [name, value] of Object.entries(expectedHeaders)) expect(headers.get(name), label + ' ' + name).toBe(value);
  if (check.length !== undefined) expect(headers.get('content-length'), label + ' content-length').toBe(check.length);
  if (request.method !== 'HEAD' && headers.has('content-length')) {
    expect(headers.get('content-length'), label + ' body length').toBe(numberHeader(bytes));
  }
  return {bytes};
}

function refusal(lane: Lane, label: string, path: string, status: number, message: string, policy: Policy, request: RequestOptions = {}, jobMessage = message) {
  const body = policy === 'job' || policy === 'job-front'
    ? JSON.stringify({ok: false, error: {code: message, message: jobMessage}})
    : JSON.stringify({error: message});
  const head = request.method === 'HEAD';
  return read(lane, label, path, {
    status, policy, body: head ? '' : body,
    ...(head ? {length: policy === 'job' ? null : String(Buffer.byteLength(body))} : {}),
  }, request);
}

type Metadata = {
  schema: string; mode: 'parts' | 'atlas'; sourceHash: string; inspectionSourceHash?: string;
  readOnly?: boolean; differenceAvailable: boolean; draftUnavailable?: string;
  previousDraft?: {id: string; revision: string}; joinedVerdictBinding?: string; verdictFile: string;
  verdict: null; verdictStale: null; items: {imageHash?: string}[]; pages: unknown[];
};
async function metadata(lane: Lane, policy: Policy, expected: Partial<Metadata>, request: RequestOptions = {}) {
  const get = await read(lane, 'metadata/get', lane.base, {status: 200, policy}, request);
  const data = JSON.parse(get.bytes.toString('utf8')) as Metadata;
  expect(data, lane.label).toMatchObject({schema: 'rig-review-parts-view/1', verdict: null, verdictStale: null, ...expected});
  // The job route sets no HEAD content-length; whether one appears is up to the Bun version.
  await read(lane, 'metadata/head', lane.base, {status: 200, policy, body: '', ...(policy === 'job' ? {} : {length: numberHeader(get.bytes)})}, {...request, method: 'HEAD'});
  return {get, data};
}

function asset(lane: Lane, label: string, suffix: string, policy: Policy, bytes: Buffer, request: RequestOptions = {}) {
  return read(lane, label, lane.base + suffix, {
    status: 200, policy, body: request.method === 'HEAD' ? '' : bytes, type: 'image/png', media: true,
    ...(request.method === 'HEAD' ? {length: numberHeader(bytes)} : {}), ...(policy === 'job' ? {seal: sha(bytes)} : {}),
  }, request);
}

async function ranges(lane: Lane, suffix: string, policy: Policy, bytes: Buffer) {
  const path = lane.base + suffix, size = bytes.length;
  const check = {policy, type: 'image/png', media: true, ...(policy === 'job' ? {seal: sha(bytes)} : {})};
  for (const method of ['GET', 'HEAD'] as const) {
    await read(lane, 'range/' + method, path, {
      ...check, status: 206, body: method === 'GET' ? bytes.subarray(0, 4) : '', range: 'bytes 0-3/' + size,
      ...(method === 'HEAD' ? {length: '4'} : {}),
    }, {method, headers: {Range: 'bytes=0-3'}});
  }
  await read(lane, 'range/eof', path, {...check, status: 416, body: '', length: '0', range: 'bytes */' + size},
    {headers: {Range: 'bytes=' + size + '-'}});
}

const authorized = (lane: Lane) => ({
  Origin: lane.origin, 'X-Review-Capability': lane.capability ?? capability, 'Content-Type': 'application/json',
});
async function closed(lane: Lane, base: string, message: string, policy: Policy, label: string) {
  for (const suffix of suffixes) {
    for (const method of ['GET', 'HEAD'] as const) {
      await refusal(lane, label + (suffix || '/metadata') + '/' + method, base + suffix, 404, message, policy, {method});
    }
  }
}

async function temp<T>(run: (root: string) => Promise<T>) {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'review-parts-wire-'));
  try {return await run(root);}
  finally {await rm(root, {recursive: true, force: true});}
}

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

async function stage(lane: Lane, mounted: boolean, kind: 'image' | 'page', bytes: Buffer, expected: Partial<Metadata>, lastIndex: number) {
  const compare = lane.base.includes('/compare/');
  const media = '/' + kind + '/0', noMedia = kind === 'page' ? '/image/0' : '/page/0';
  const fallback = mounted ? 'workspace' : 'review';
  const absentRoute = mounted ? workspaceRefusal : missing;
  // Cold media first on the direct listeners. Warm metadata first on registered targets.
  if (!mounted) await asset(lane, 'media/cold', media, 'stage', bytes);
  const {get, data} = await metadata(lane, 'stage', expected);
  if (kind === 'image') expect(data.items[0]?.imageHash, lane.label).toBe(sha(bytes));
  if (mounted) await asset(lane, 'media/warm', media, 'stage', bytes);
  await asset(lane, 'media/head', media, 'stage', bytes, {method: 'HEAD'});
  await ranges(lane, media, 'stage', bytes);
  for (const method of ['GET', 'HEAD'] as const) {
    await refusal(lane, 'missing-kind/' + method, lane.base + noMedia, 404, unavailable, 'stage', {method});
  }
  await asset(lane, 'index/leading-zero', '/' + kind + '/00', 'stage', bytes);
  const mediaBase = lane.base + '/' + kind + '/';
  for (const index of [String(lastIndex + 1), absent]) {
    await refusal(lane, 'index/' + index, mediaBase + index, 404, unavailable, 'stage');
  }
  for (const index of ['-1', '0.0', '0/extra']) {
    await refusal(lane, 'index/' + index, mediaBase + index, 404, absentRoute, fallback);
  }
  for (const suffix of suffixes) {
    const target = lane.base + suffix, label = suffix || '/metadata';
    await refusal(lane, 'no-cap' + label, target, mounted ? 404 : 403, mounted ? absentRoute : needsCapability, mounted ? fallback : 'capability', {method: 'POST'});
    await refusal(lane, 'authorized-write' + label, target, mounted || compare ? 404 : 405,
      mounted ? absentRoute : compare ? missing : 'Method not allowed', fallback, {method: 'POST', headers: authorized(lane), body: '{'});
    if (mounted) {
      if (!suffix) await read(lane, 'foreign' + label, target, {status: 200, policy: 'stage', body: get.bytes}, {headers: foreign});
      else if (suffix === media) await asset(lane, 'foreign' + label, suffix, 'stage', bytes, {headers: foreign});
      else await refusal(lane, 'foreign' + label, target, 404, unavailable, 'stage', {headers: foreign});
      await refusal(lane, 'query' + label, target + '?unused=1', 400, 'FRONT_QUERY_REFUSED', 'workspace');
    } else {
      if (compare) await refusal(lane, 'unknown-write' + label, target, 404, missing, 'review',
        {method: 'POST', headers: {...authorized(lane), ...foreign}, body: '{'});
      if (!suffix) await read(lane, 'foreign-query' + label, target + '?unused=1', {status: 200, policy: 'stage', body: get.bytes},
        {headers: {...foreign, Range: 'bytes=0-3'}});
      else if (suffix === media) await asset(lane, 'foreign-query' + label, suffix + '?unused=1', 'stage', bytes, {headers: foreign});
      else await refusal(lane, 'foreign-query' + label, target + '?unused=1', 404, unavailable, 'stage', {headers: foreign});
    }
  }
  if (mounted) await asset(lane, 'cross-site', media, 'stage', bytes, navigation);
  else if (compare) await refusal(lane, 'put', lane.base + media, 405, 'Method not allowed', 'review', {method: 'PUT', headers: authorized(lane), body: '{'});
  await closed(lane, compare ? lane.base.replace(/stage-parts$/, 'parts') : partsPath, absentRoute, fallback, 'closed-alias');
  for (const suffix of ['/painting', '/difference/0', '/comment']) {
    await refusal(lane, 'neighbor' + suffix, lane.base + suffix, 404, absentRoute, fallback);
  }
  return {get, data};
}

test('Stage Parts over direct and registered single, joined and A/B HTTP routes', () => temp(async root => {
  const stateDir = join(root, 'state');
  const a = join(root, 'a'), b = join(root, 'b'), joinedRoot = join(root, 'joined');
  const reference = join(import.meta.dir, 'fixtures/strip-probe/reference.mov');
  for (const path of [a, b]) await cp(new URL('../examples/demo/', import.meta.url), path, {recursive: true});
  const aPage = await readFile(join(a, 'lantern.png')), bPagePath = join(b, 'lantern.png');
  const png = PNG.sync.read(aPage);
  png.data[0]! ^= 255;
  const bPage = PNG.sync.write(png);
  await writeFile(bPagePath, bPage);
  const p = await loadReview(a), pair = await loadCompare({a, b, reference, animation: 'idle'});
  expect(pair.a.sourceHash).not.toBe(pair.b.sourceHash);
  expect(sha(aPage)).not.toBe(sha(bPage));
  const joined = await joinedVerdictFixture(joinedRoot);
  const modelFree = await interviewOpenFixture();
  const cleanup: (() => unknown)[] = [modelFree.close];
  try {
    const options = {stateDir, cwd: root, capability, bundle: new Blob(), unopenedTimeoutMs: 60_000};
    const openInterview = await loadOpenPackage(modelFree.inputs);
    if (openInterview.mode !== 'interview') throw new Error('Expected model-free fixture');
    const direct = async (context: Awaited<ReturnType<typeof createReviewRequestContext>>) => {
      cleanup.push(() => context.stop());
      const server = bindLocalServer(0, context.live, context.handle);
      cleanup.push(() => server.stop(true));
      return {origin: server.url.origin, prefix: '', capability};
    };
    const single = await direct(await createReviewRequestContext(p, {...options, viewOnly: true}));
    const compare = await direct(await createCompareRequestContext(pair, options));
    const joinedDirect = await direct(await createReviewRequestContext(joined.p, {...options, joined: joined.joined}));
    const viewOnly = await direct(await createReviewRequestContext(joined.p, {...options, joined: joined.joined, viewOnly: true}));
    const noModel = await direct(await createReviewRequestContext(null, {...options, joined: openInterview.joined}));
    const fingerprint = 'f'.repeat(64);
    const host = await startOpenWorkspace({stateDir, fingerprint, port: 0, idleMs: 60_000});
    cleanup.push(host.stop);
    const targets = [];
    for (const [inputs, viewOnly] of [
      [{input: a, animation: 'idle'}, true],
      [{input: a, compare: b, reference, animation: 'idle'}, false],
      [{input: joined.input, project: joined.project}, false],
      [modelFree.inputs, false],
    ] as const) {
      const prepared = await prepareOpenTarget(inputs, {stateDir, cwd: root, viewOnly}, fingerprint);
      targets.push({key: prepared.key, contentHash: prepared.package.contentHash, cwd: prepared.cwd, viewOnly,
        inputs: {...prepared.package.inputs, ...(viewOnly ? {viewOnly: true} : {})}});
    }
    const {origin, registrationCapability, ownerCapability, incarnation} = host.record;
    const registration = await fetch(origin + '/workspace/api/register', {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10_000),
      headers: {Authorization: 'Bearer ' + registrationCapability, 'Content-Type': 'application/json'},
      body: JSON.stringify({schema: WORKSPACE_SCHEMA, incarnation, targets}),
    });
    expect(registration.status).toBe(200);
    expect((await registration.json()).count).toBe(targets.length);
    const mount = (key: string) => ({origin, prefix: '/instances/' + key, capability: targetCapability(ownerCapability, incarnation, key)});
    const joinedParts = await loadPartsView(joined.draft.parts, {rig: joined.draft.rig, meshReport: joined.draft.meshReport});
    const joinedImage = await readFile(joinedParts.imagePaths[0]!);
    const joinedLanes = [];
    const sides = [];
    for (const mounted of [false, true]) {
      const label = mounted ? 'mounted' : 'direct';
      const noRoute = mounted ? workspaceRefusal : missing;
      const fallback = mounted ? 'workspace' : 'review';
      for (const [name, inspected, base, bytes, target] of [
        ['single', p, stagePath, aPage, mounted ? mount(targets[0]!.key) : single],
        ['compare-a', pair.a, '/api/compare/a/stage-parts', aPage, mounted ? mount(targets[1]!.key) : compare],
        ['compare-b', pair.b, '/api/compare/b/stage-parts', bPage, mounted ? mount(targets[1]!.key) : compare],
      ] as const) {
        const atlas = await loadPartsAtlas(inspected);
        const lane = {...target, label: label + '-' + name, base};
        const result = await stage(lane, mounted, 'page', bytes, {
          mode: 'atlas', sourceHash: verdictSource(atlas).sha256, inspectionSourceHash: inspected.sourceHash,
          readOnly: true, differenceAvailable: false, draftUnavailable, pages: atlas.pages,
        }, atlas.pagePaths.length - 1);
        if (name !== 'single') sides.push({lane, result, bytes});
      }
      const compareLane = {...(mounted ? mount(targets[1]!.key) : compare), label: label + '-compare', base: stagePath};
      await closed(compareLane, partsPath, noRoute, fallback, 'closed-parts');
      await closed(compareLane, stagePath, noRoute, fallback, 'closed-unscoped');
      await closed(compareLane, '/api/compare/c/stage-parts', noRoute, fallback, 'closed-unknown-side');

      const joinedLane = {...(mounted ? mount(targets[2]!.key) : joinedDirect), label: label + '-joined', base: stagePath};
      joinedLanes.push({lane: joinedLane, mounted});
      const result = await stage(joinedLane, mounted, 'image', joinedImage, {
        mode: 'parts', sourceHash: verdictSource(joinedParts).sha256, inspectionSourceHash: joined.p.sourceHash,
        readOnly: false, differenceAvailable: false, pages: [],
      }, joinedParts.imagePaths.length - 1);
      expect(result.data.joinedVerdictBinding).toMatch(/^[a-f0-9]{64}$/);
      expect(result.data.verdictFile).toBe('parts-review-' + result.data.joinedVerdictBinding + '.json');
      const inspected = {headers: {'X-Review-Stage-Build': 'inspected'}};
      await read(joinedLane, 'build/inspected', stagePath, {status: 200, policy: 'stage', body: result.get.bytes}, inspected);
      await asset(joinedLane, 'build/inspected-image', '/image/0', 'stage', joinedImage, inspected);
      for (const [label, build] of [['malformed', 'invalid'], ['nonactive', '0'.repeat(64)]] as const) {
        for (const suffix of ['', '/image/0']) {
          await refusal(joinedLane, 'build/' + label + (suffix || '/metadata'), stagePath + suffix, 409, draftStale, 'stage', {headers: {'X-Review-Stage-Build': build}});
        }
      }
      await refusal(joinedLane, 'neighbor/export', stagePath + '/export/json', 409, 'PARTS_VERDICT_UNAVAILABLE', 'stage');
      await refusal(joinedLane, 'neighbor/verdict-write', stagePath + '/verdict', mounted ? 404 : 405,
        mounted ? workspaceRefusal : 'Method not allowed', fallback, {method: 'POST', headers: authorized(joinedLane), body: '{'});

      const modelFreeLane = {...(mounted ? mount(targets[3]!.key) : noModel), label: label + '-model-free', base: stagePath};
      for (const suffix of suffixes) {
        await refusal(modelFreeLane, 'read' + (suffix || '/metadata'), stagePath + suffix, 409, 'MODEL_UNAVAILABLE', 'review');
      }
      await closed(modelFreeLane, partsPath, noRoute, fallback, 'closed-parts');
      await refusal(modelFreeLane, 'write', stagePath, mounted ? 404 : 409, mounted ? workspaceRefusal : 'MODEL_UNAVAILABLE', fallback,
        {method: 'POST', headers: authorized(modelFreeLane), body: '{'});
    }
    const viewOnlyLane = {...viewOnly, label: 'direct-inspection-only', base: stagePath};
    for (const suffix of ['', '/image/0']) {
      await refusal(viewOnlyLane, 'build/nonactive' + (suffix || '/metadata'), stagePath + suffix, 409, draftUnavailable, 'stage',
        {headers: {'X-Review-Stage-Build': '0'.repeat(64)}});
    }

    const projectPath = join(joinedRoot, 'project.json'), project = await readFile(projectPath);
    try {
      await writeFile(projectPath, Buffer.concat([project, Buffer.from('\n')]));
      for (const {lane, mounted} of joinedLanes) {
        await refusal(lane, 'stale/metadata', stagePath, 409, 'INTERVIEW_OPTIONS_STALE', 'review');
        await refusal(lane, 'stale/image', stagePath + '/image/0', 409, 'INTERVIEW_OPTIONS_STALE', 'review');
        if (!mounted) await refusal(lane, 'stale/write', stagePath, 409, 'INTERVIEW_OPTIONS_STALE', 'review',
          {method: 'POST', headers: authorized(lane), body: '{'});
      }
    } finally {await writeFile(projectPath, project);}

    try {
      await writeFile(bPagePath, aPage);
      for (const {lane, result, bytes} of sides) {
        if (lane.label.endsWith('-b')) {
          for (const suffix of ['', '/page/0']) await refusal(lane, 'side-isolation' + (suffix || '/metadata'), lane.base + suffix, 409,
            'PARTS_ATLAS_UNAVAILABLE: the inspected package has no usable atlas or its source changed.', 'stage');
        } else {
          await read(lane, 'side-isolation/metadata', lane.base, {status: 200, policy: 'stage', body: result.get.bytes});
          await asset(lane, 'side-isolation/page', '/page/0', 'stage', bytes);
        }
      }
    } finally {await writeFile(bPagePath, bPage);}
  } finally {
    for (const close of cleanup.reverse()) await close();
  }
}), 25_000);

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

test('retained package and record Parts over publication-scoped HTTP', async () => {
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

afterAll(async () => {
  const receipt = process.env.REVIEW_PARTS_ROUTE_PARITY_RECEIPT;
  if (receipt) await writeFile(receipt, rows.map(row => JSON.stringify(row)).join('\n') + '\n', {flag: 'wx', mode: 0o600});
  console.log('Parts route parity: ' + rows.length + ' HTTP rows');
});
