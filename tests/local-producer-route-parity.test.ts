import {expect, test} from 'bun:test';
import {createHash} from 'node:crypto';
import {cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile} from 'node:fs/promises';
import {availableParallelism, tmpdir} from 'node:os';
import {join} from 'node:path';
import {loadCompare} from '../src/compare.ts';
import {createCompareRequestContext} from '../src/compare-server.ts';
import {loadReview} from '../src/manifest.ts';
import {prepareOpenTarget} from '../src/open.ts';
import {startOpenWorkspace} from '../src/open-workspace.ts';
import {WORKSPACE_SCHEMA} from '../src/open-workspace-contract.ts';
import {targetCapability} from '../src/open-workspace-state.ts';
import {bindLocalServer, createReviewRequestContext} from '../src/server.ts';

const absent = '0'.repeat(64);
const otherAbsent = '1'.repeat(64);
const model = 'skeleton.model.json';
const sha = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');
const error = (message: string) => JSON.stringify({error: message});
const refused = (message: string, producerLine: boolean) =>
  JSON.stringify({status: 'refused', error: message, ...(producerLine ? {producerLine: null} : {})});
const needsCapability = error('REVIEW_CAPABILITY_REQUIRED: reopen with rig-review open to edit');
const wrongMethod = error('Method not allowed');
const notFound = error('Not found');
const noMountRoute = error('WORKSPACE_ROUTE_REFUSED');
const rebuildMiss = (id: string) => 'REBUILD_NOT_FOUND: ' + id;
const stripMiss = (id: string) => 'DENSITY_STRIP_NOT_FOUND: ' + id;
const history = '{"schema":"rig-review-applied-history/1","depth":0,"records":[]}';
const noStrip = '{"strip":null}';
const noInputs = 'MODELING_INPUT_UNAVAILABLE: config.json — looked at config.json, rig/config.json, ../config.json (beside an opened out/); declare it with rig-review open <dir> --config <path> [--parts <dir>] or the review.json "producer" block';
const noHandoff = 'MODELING_HANDOFF_MISSING: no producer handoff — declare it with rig-review open <dir> --config <path> [--parts <dir>] or the review.json "producer" block (' + noInputs + ')';
const requirements = JSON.stringify({
  status: 'unavailable', reason: noHandoff, bones: [], slots: [], meshes: {}, slotBones: {},
  constraints: [], animations: [], scratch: null,
});
function rebuildCatalog(reason: string, viewOnly: boolean) {
  return JSON.stringify({
    schema: 'rig-review-rebuild-status/1', available: false, ...(viewOnly ? {viewOnly: true} : {}),
    handoff: null, inputs: null, baseline: null, inspectedCheck: null, parts: [], contour: {}, meshes: {},
    constraints: null, bones: null, fields: null, cuts: null, idle: null, cloth: null, producer: null, compiler: null,
    retarget: {available: false, reason, producer: null, compiler: null, rig: null, sequences: [], bones: [], animations: []},
    animations: {available: false, reason, path: null, sha256: null, text: null, easings: null},
    reason, running: null,
  });
}

// The approved 3D aliases and byte caps. Keep these inputs independent of frontRoute and the dispatchers.
const writes = [
  ['rebuild', 65_536, 'REBUILD_BODY_LIMIT: maximum 64 KiB', 'REBUILD_REQUEST_INVALID: expected exactly {part, regions, configHash} or {part, bust, configHash}', true],
  ['rebuild/undo', 1_024, 'REBUILD_BODY_LIMIT: maximum 1 KiB', 'REBUILD_REQUEST_INVALID: expected exactly {from: <the build id on the stage>}', true],
  ['density-strip', 327_680, 'DENSITY_STRIP_BODY_LIMIT: maximum 320 KiB', 'DENSITY_STRIP_REQUEST_INVALID: expected exactly {patches}', true],
  ['density-strip/close', 1_024, 'DENSITY_STRIP_BODY_LIMIT: maximum 1 KiB', 'REBUILD_REQUEST_INVALID: expected exactly {id: <the strip id>}', true],
  ['bones-check', 65_536, 'BONES_CHECK_BODY_LIMIT: maximum 64 KiB', 'REBUILD_REQUEST_INVALID: expected exactly {ops, configHash}', false],
  ['requirements', 65_536, 'REQUIREMENTS_BODY_LIMIT: maximum 64 KiB', 'REQUIREMENTS_REQUEST_INVALID: expected exactly {fps, build, requirements}', false],
  ['environment-check', 65_536, 'ENVIRONMENT_CHECK_BODY_LIMIT: maximum 64 KiB', 'ENVIRONMENT_CHECK_REQUEST_INVALID: expected exactly {build, schedule}', false],
  ['readings', 65_536, 'READINGS_BODY_LIMIT: maximum 64 KiB', 'READINGS_REQUEST_INVALID: readings request holds exactly animation, readings, environment', false],
] as const;

type Side = 'a' | 'b';
type Lane = {label: string; origin: string; mount: string; capability: string; side?: Side};
const api = (lane: Lane, path: string) => (lane.side ? '/api/compare/' + lane.side + '/' : '/api/') + path;
const scratch = (lane: Lane, family: string, path: string) =>
  (lane.side ? '/compare-' + family + '/' + lane.side + '/' : '/' + family + '/') + path;

function reads(lane: Lane) {
  const viewOnly = !lane.side;
  return [
    [api(lane, 'rebuild'), 200, rebuildCatalog(viewOnly ? 'view only, no producer handoff' : noInputs, viewOnly), true],
    [api(lane, 'rebuild/history'), 200, history],
    [api(lane, 'rebuild/' + absent), 404, error(rebuildMiss(absent))],
    [api(lane, 'density-strip'), 200, noStrip, true],
    [api(lane, 'density-strip/' + absent), 404, error(stripMiss(absent))],
    [api(lane, 'density-strip/' + absent + '/' + otherAbsent), 404, error(stripMiss(absent + '/' + otherAbsent))],
    [api(lane, 'requirements'), 200, requirements, true],
    [api(lane, 'requirements/' + absent), 404, error('REQUIREMENTS_NOT_FOUND: ' + absent)],
    [api(lane, 'environment-check/' + absent), 404, error('ENVIRONMENT_CHECK_NOT_FOUND: ' + absent)],
    [api(lane, 'readings/' + absent), 404, error('READINGS_NOT_FOUND: ' + absent)],
    [scratch(lane, 'rebuild', absent + '/' + model), 404, error(rebuildMiss(absent + '/' + model))],
    [scratch(lane, 'density-strip', absent + '/' + otherAbsent + '/' + model), 404, error(stripMiss(absent + '/' + otherAbsent + '/' + model))],
  ] as const;
}

const applicationHeaders = [
  'content-type', 'content-length', 'content-disposition', 'content-security-policy',
  'cache-control', 'x-content-type-options', 'referrer-policy', 'accept-ranges', 'content-range',
  'etag', 'allow', 'location', 'access-control-allow-origin', 'x-review-open-key',
] as const;
const deadline = () => AbortSignal.timeout(3_000);
const authorized = (lane: Lane) => ({Origin: lane.origin, 'X-Review-Capability': lane.capability, 'Content-Type': 'application/json'});
const sandboxCsp = "default-src 'none'; script-src 'none'; sandbox";
type BodyLength = {raw: number; comparable: number};

function wireTable() {
  const rows = new Map<string, {status: number; headers: Record<string, string | null>; bodyBase64: string}>();
  async function send(lane: Lane, path: string, method: string, headers?: HeadersInit, body?: string) {
    return fetch(lane.origin + lane.mount + path, {method, headers, body, redirect: 'manual', signal: deadline()});
  }
  async function row(lane: Lane, variant: string, path: string, method: string, status: number,
    expected: string | Buffer | ((text: string) => string), headers?: HeadersInit, body?: string, headOf?: BodyLength) {
    const label = lane.label + ' ' + method + ' ' + path + ' ' + variant;
    const response = await send(lane, path, method, headers, body);
    const actual = Buffer.from(await response.arrayBuffer());
    expect(response.status, label + ' ' + actual.toString().slice(0, 500)).toBe(status);
    const captured = Object.fromEntries(applicationHeaders.map(name => [name, response.headers.get(name)]));
    let bytes = actual;
    if (typeof expected === 'function') {
      // Retain original JSON bytes around the explicitly validated timing spans.
      bytes = Buffer.from(expected(actual.toString('utf8')));
      if (captured['content-length'] !== null) {
        expect(captured['content-length'], label).toBe(String(actual.length));
        captured['content-length'] = String(bytes.length);
      }
    } else {
      expect(actual, label).toEqual(Buffer.from(expected));
    }
    if (headOf) {
      expect(captured['content-length'], label).toBe(String(headOf.raw));
      captured['content-length'] = String(headOf.comparable);
    }
    expect(rows.has(label), label).toBe(false);
    rows.set(label, {status, headers: captured, bodyBase64: bytes.toString('base64')});
    return {headers: response.headers, length: {raw: actual.length, comparable: bytes.length}};
  }
  return {rows, row, send};
}
type Wire = ReturnType<typeof wireTable>;

async function probe(wire: Wire, lane: Lane) {
  const {row} = wire;
  const mounted = !!lane.mount;
  const wrongOrigin = error(mounted ? 'WORKSPACE_SAME_ORIGIN_REQUIRED' : 'Same-origin Origin required');
  const headers = authorized(lane);
  for (const [tool, limit, overLimit, badRequest, producerLine] of writes) {
    const path = api(lane, tool);
    const exact = '{}'.padEnd(limit);
    await row(lane, 'cap', path, 'POST', 400, refused(badRequest, producerLine), headers, exact);
    await row(lane, 'cap+1', path, 'POST', 400, error(overLimit), headers, exact + ' ');
    await row(lane, 'missing-capability', path, 'POST', 403, needsCapability,
      {Origin: lane.origin, 'Content-Type': 'application/json'}, '{');
    await row(lane, 'foreign-origin', path, 'POST', 403, wrongOrigin, {...headers, Origin: 'http://foreign.test'}, '{');
    await row(lane, 'wrong-method', path, 'PUT', mounted ? 404 : 405, mounted ? noMountRoute : wrongMethod, headers);
  }
  for (const [path, status, body, writable] of reads(lane)) {
    await row(lane, 'public-read', path, 'GET', status, body);
    await row(lane, 'public-read', path, 'HEAD', status, '');
    if (writable) continue;
    const sideApi = !!lane.side && path.startsWith('/api/');
    await row(lane, 'wrong-method', path, 'POST', mounted || sideApi ? 404 : 405,
      mounted ? noMountRoute : sideApi ? notFound : wrongMethod, headers);
  }
}

async function installStandIns(pkg: string) {
  const rig = join(pkg, 'rig/out/rig');
  await mkdir(join(pkg, 'rig/out/parts'), {recursive: true});
  await mkdir(rig, {recursive: true});
  const entry = {grid: 31, r: 15, segments: ['skirt0a'], stray: 40};
  const config = JSON.stringify({key: 'k', meshes: {bottomwear: entry}});
  await writeFile(join(pkg, 'rig/config.json'), config);
  await writeFile(join(pkg, 'rig/out/parts.json'), '{}');
  await writeFile(join(rig, 'rig.json'), '{"bones":[{"name":"skirt0a"}]}');
  await writeFile(join(rig, 'motion.json'), '{"animations":{"idle":{}}}');
  await writeFile(join(rig, 'mesh_report.json'), '{"parts":{}}');

  // The density-strip and compare tests use installed producer/compiler doubles. These write only the
  // fixture files needed by the ordinary remesh, compile and Apply-reuse path.
  const tools = [
    ['@rig-c/parts', '1.49.1', 'rig-parts', `
      import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
      import {join} from 'node:path';
      const [op, ...args] = process.argv.slice(2);
      const flag = name => args[args.indexOf(name) + 1];
      if (op === 'check') { console.log('check: PASS; 0 of 0 bar(s) measured'); process.exit(0); }
      if (op !== 'remesh') throw Error('unexpected fixture operation: ' + op);
      const out = flag('--out'), grid = JSON.parse(readFileSync(flag('--mesh'), 'utf8')).grid;
      mkdirSync(out, {recursive: true});
      writeFileSync(join(out, 'rig.json'), JSON.stringify({grid}));
      writeFileSync(join(out, 'motion.json'), '{"animations":{"idle":{}}}');
      writeFileSync(join(out, 'remesh.json'), JSON.stringify({
        spec: 'rig-parts-remesh/1', request: {part: 'bottomwear', page_edges: 'free', pack_shape: 'polygon'},
        target: {before: {vertices: 10, triangles: 8, hull: 4}, after: {vertices: 12, triangles: 10, hull: 4}},
      }));
      console.log('rig-parts remesh: wrote fixture');
    `],
    ['@rig-c/core', '2.64.1', 'rigc', `
      import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
      import {join} from 'node:path';
      const [op, ...args] = process.argv.slice(2);
      const flag = name => args[args.indexOf(name) + 1];
      if (op !== 'build') throw Error('unexpected fixture operation: ' + op);
      const out = flag('--out'), {grid} = JSON.parse(readFileSync(flag('--rig'), 'utf8'));
      mkdirSync(out, {recursive: true});
      writeFileSync(join(out, '${model}'), JSON.stringify({spec: 'rigc-compiled/3', pages: [{name: 'page.png'}], grid}));
      writeFileSync(join(out, 'page.png'), 'fixture page ' + grid);
      console.log('rigc: wrote fixture');
    `],
  ] as const;
  for (const [name, version, bin, script] of tools) {
    const dir = join(pkg, 'node_modules', name);
    await mkdir(dir, {recursive: true});
    await writeFile(join(dir, 'package.json'), JSON.stringify({name, version, bin: {[bin]: 'fixture.mjs'}}));
    await writeFile(join(dir, 'fixture.mjs'), script);
  }
  return (grid: number) => ({
    schema: 'rig-review-config-patch/1', config_sha256: sha(config),
    ops: [{op: 'replace', path: '/meshes/bottomwear', value: {...entry, grid}}],
    producer: {name: '@rig-c/parts', version: '1.49.1'}, op: {cmd: 'remesh', args: ['--part', 'bottomwear']},
  });
}
type Patch = ReturnType<Awaited<ReturnType<typeof installStandIns>>>;

function wallMs(text: string, shape: 'strip' | 'job') {
  const pattern = shape === 'strip' ? /"wallMs":\d+/g : /"wallMs":\{"op":\d+,"compile":\d+,"check":\d+\}/g;
  expect([...text.matchAll(pattern)]).toHaveLength(1);
  return text.replace(pattern, field => field.replace(/\d+/g, '0'));
}

async function checkScratch(wire: Wire, a: Lane, b: Lane, stateDir: string, sourceHash: string, patches: Patch[]) {
  const {row, send} = wire;
  const headers = authorized(b);
  const stripPath = api(b, 'density-strip');
  const concurrency = Math.min(4, Math.max(1, Math.floor(availableParallelism() / 2)));
  let id = '';
  await row(b, 'start-strip', stripPath, 'POST', 202, text => {
    const start = JSON.parse(text);
    expect(start).toMatchObject({status: 'running', wallMs: null, concurrency});
    id = start.id;
    expect(id).toMatch(/^[a-f0-9]{64}$/);
    return text;
  }, headers, JSON.stringify({patches}));
  const stripStatus = stripPath + '/' + id;
  type View = {id: string; status: string; wallMs: number | null; concurrency: number; rows: {id: string; status: string; modelUrl: string; value: number}[]};
  const until = performance.now() + 10_000;
  let view: View;
  do {
    const response = await send(b, stripStatus, 'GET');
    expect(response.status).toBe(200);
    view = await response.json() as View;
    if (view.status === 'running') await Bun.sleep(20);
  } while (view.status === 'running' && performance.now() < until);
  expect(view, JSON.stringify(view)).toMatchObject({id, status: 'done'});
  expect(view.rows.map(r => [r.value, r.status])).toEqual([[40, 'built'], [60, 'built']]);
  const [first, second] = view.rows;
  expect(first!.id).toMatch(/^[a-f0-9]{64}$/);
  expect(second!.id).toMatch(/^[a-f0-9]{64}$/);
  expect(first!.id).not.toBe(second!.id);
  const kept = second!.id;
  const stripFile = scratch(b, 'density-strip', id + '/' + kept + '/' + model);
  expect(second!.modelUrl).toBe(stripFile);

  const strip = await row(b, 'settled-strip', stripStatus, 'GET', 200, text => {
    expect(JSON.parse(text)).toEqual(view);
    expect(view.concurrency).toBe(concurrency);
    return wallMs(text, 'strip');
  });
  await row(b, 'settled-strip', stripStatus, 'HEAD', 200, '', undefined, undefined, strip.length);
  const candidatePath = stripStatus + '/' + kept;
  const candidate = await row(b, 'settled-candidate', candidatePath, 'GET', 200, text => {
    expect(JSON.parse(text)).toMatchObject({id: kept, status: 'built', reused: false});
    return wallMs(text, 'job');
  });
  await row(b, 'settled-candidate', candidatePath, 'HEAD', 200, '', undefined, undefined, candidate.length);

  const applied = first!.id;
  const rebuiltFile = scratch(b, 'rebuild', applied + '/' + model);
  const applyResult = (text: string) => {
    expect(JSON.parse(text)).toMatchObject({id: applied, status: 'built', reused: true, build: {modelUrl: rebuiltFile}});
    return wallMs(text, 'job');
  };
  await row(b, 'apply-strip-candidate', api(b, 'rebuild'), 'POST', 200, applyResult, headers, JSON.stringify({patch: patches[0]}));
  const jobPath = api(b, 'rebuild/' + applied);
  const job = await row(b, 'applied-job', jobPath, 'GET', 200, applyResult);
  await row(b, 'applied-job', jobPath, 'HEAD', 200, '', undefined, undefined, job.length);

  for (const [url, dir, grid] of [
    [stripFile, join(stateDir, 'density-strip', sourceHash, id, kept), 60],
    [rebuiltFile, join(stateDir, 'rebuild', sourceHash, applied), 40],
  ] as const) {
    const file = await readFile(join(dir, 'build', model));
    expect(file.toString()).toBe(JSON.stringify({spec: 'rigc-compiled/3', pages: [{name: 'page.png'}], grid}));
    for (const method of ['GET', 'HEAD']) {
      const {headers: responseHeaders} = await row(b, 'declared-file', url, method, 200, method === 'GET' ? file : '', {Range: 'bytes=0-0'});
      expect(responseHeaders.get('Content-Type')).toBe('application/json;charset=utf-8');
      expect(responseHeaders.get('Content-Length')).toBe(String(file.length));
      expect(responseHeaders.get('Content-Security-Policy')).toBe(sandboxCsp);
      expect(responseHeaders.get('Content-Range')).toBeNull();
      expect(responseHeaders.get('Accept-Ranges')).toBeNull();
    }
  }
  await row(a, 'other-side-strip', api(a, 'density-strip/' + id), 'GET', 404, error(stripMiss(id)));
  const candidateFile = id + '/' + kept + '/' + model;
  await row(a, 'other-side-file', scratch(a, 'density-strip', candidateFile), 'GET', 404, error(stripMiss(candidateFile)));
  await row(a, 'other-side-history', api(a, 'rebuild/history'), 'GET', 200, history);
  await row(a, 'other-side-file', scratch(a, 'rebuild', applied + '/' + model), 'GET', 404, error(rebuildMiss(applied + '/' + model)));
  await row(b, 'close-settled-strip', api(b, 'density-strip/close'), 'POST', 200,
    JSON.stringify({status: 'closed', id, applied: 1}), headers, JSON.stringify({id}));
}

test('local producer wire contract on single, ordered A/B and mounted aliases', async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'review-producer-parity-'));
  const cleanup: (() => void | Promise<void>)[] = [];
  const wire = wireTable();
  try {
    const stateDir = join(root, 'state'), fixture = join(import.meta.dir, 'fixtures/strip-probe');
    const a = join(root, 'a'), b = join(root, 'b'), active = join(root, 'active');
    const reference = join(fixture, 'reference.mov');
    for (const [path, side] of [[a, 'a'], [b, 'b'], [active, 'active']] as const) {
      await cp(join(fixture, 'build'), join(path, 'build'), {recursive: true});
      await writeFile(join(path, 'motion.json'), JSON.stringify({side}));
    }
    // Reuse the inspected model fixture; the three packages and all state live under this test's temp root.
    const patch = await installStandIns(active);
    const single = await loadReview(a);
    const pair = await loadCompare({a, b, reference, animation: 'inspect'});
    const options = {stateDir, cwd: root, capability: 'a'.repeat(64), bundle: new Blob(), unopenedTimeoutMs: 60_000};
    const direct = await createReviewRequestContext(single, {...options, viewOnly: true});
    cleanup.push(() => direct.stop());
    const compared = await createCompareRequestContext(pair, options);
    cleanup.push(() => compared.stop());
    const singleServer = bindLocalServer(0, direct.live, direct.handle);
    cleanup.push(() => singleServer.stop(true));
    const compareServer = bindLocalServer(0, compared.live, compared.handle);
    cleanup.push(() => compareServer.stop(true));
    const directSingle = {label: 'direct-single', origin: singleServer.url.origin, mount: '', capability: options.capability};
    const directPair = {origin: compareServer.url.origin, mount: '', capability: options.capability};
    const sides = ['a', 'b'] as const;
    const scoped = (base: Omit<Lane, 'label' | 'side'>, label: string, side: Side): Lane =>
      ({...base, label: label + '-' + side, side});

    // The fixed fingerprint is a test identity. Keys and target capabilities still come from the real registration.
    const fingerprint = 'f'.repeat(64);
    const host = await startOpenWorkspace({stateDir, fingerprint, port: 0, idleMs: 60_000});
    cleanup.push(host.stop);
    const designations = [];
    for (const compare of [undefined, b, active]) {
      const viewOnly = compare === undefined;
      const prepared = await prepareOpenTarget({input: a, animation: 'inspect', ...(compare ? {compare, reference} : {})},
        {stateDir, cwd: root, viewOnly}, fingerprint);
      designations.push({key: prepared.key, contentHash: prepared.package.contentHash, cwd: prepared.cwd,
        viewOnly, inputs: {...prepared.package.inputs, ...(viewOnly ? {viewOnly} : {})}});
    }
    const {origin, registrationCapability, ownerCapability, incarnation} = host.record;
    const registered = await fetch(origin + '/workspace/api/register', {
      method: 'POST', signal: AbortSignal.timeout(10_000), redirect: 'manual',
      headers: {Authorization: 'Bearer ' + registrationCapability, 'Content-Type': 'application/json'},
      body: JSON.stringify({schema: WORKSPACE_SCHEMA, incarnation, targets: designations}),
    });
    const registration = await registered.text();
    expect(registered.status, 'workspace registration').toBe(200);
    expect(JSON.parse(registration).count).toBe(3);
    const mount = (key: string) => ({origin, mount: '/instances/' + key, capability: targetCapability(ownerCapability, incarnation, key)});
    const mountedSingle = {...mount(designations[0]!.key), label: 'mounted-single'};
    const mountedPair = mount(designations[1]!.key);
    const mountedActive = mount(designations[2]!.key);

    for (const lane of [directSingle, ...sides.map(side => scoped(directPair, 'direct-compare', side)),
      mountedSingle, ...sides.map(side => scoped(mountedPair, 'mounted-compare', side))]) {
      await probe(wire, lane);
    }
    const directB = scoped(directPair, 'direct-compare', 'b');
    const mountedB = scoped(mountedPair, 'mounted-compare', 'b');
    const withoutOrigin = {'X-Review-Capability': directB.capability, 'Content-Type': 'application/json'};
    await wire.row(directB, 'origin-before-unknown', api(directB, 'rebuild/history'), 'POST', 403, error('Same-origin Origin required'), withoutOrigin, '{');
    await wire.row(directB, 'unscoped', '/api/rebuild', 'POST', 405, wrongMethod, authorized(directB), '{');
    await wire.row(mountedB, 'no-origin-on-allowed', api(mountedB, 'rebuild'), 'POST', 403, error('WORKSPACE_SAME_ORIGIN_REQUIRED'));
    await wire.row(mountedB, 'unscoped', '/api/rebuild', 'POST', 404, noMountRoute, authorized(mountedB), '{');
    await wire.row(mountedB, 'query', api(mountedB, 'requirements') + '?unused=1', 'GET', 400, error('FRONT_QUERY_REFUSED'));
    await wire.row(mountedB, 'other-target-capability', api(mountedB, 'rebuild'), 'POST', 403, needsCapability,
      {...authorized(mountedB), 'X-Review-Capability': mountedSingle.capability}, '{');

    const activePair = await loadCompare({a, b: active, reference, animation: 'inspect'});
    expect(activePair.a.sourceHash).not.toBe(activePair.b.sourceHash);
    await checkScratch(wire, scoped(mountedActive, 'mounted-active', 'a'), scoped(mountedActive, 'mounted-active', 'b'),
      stateDir, activePair.b.sourceHash, [patch(40), patch(60)]);

    const receipt = process.env.REVIEW_LOCAL_PRODUCER_PARITY_RECEIPT;
    if (receipt) {
      // Stable case labels exclude workspace keys, origins and credentials. No request headers are recorded.
      const lines = [...wire.rows].map(([label, value]) => JSON.stringify({label, ...value}));
      await writeFile(receipt, lines.join('\n') + '\n', {flag: 'wx', mode: 0o600});
    }
    console.log('local producer parity: ' + wire.rows.size + ' wire rows');
  } finally {
    try {for (const close of cleanup.reverse()) await close();}
    finally {await rm(root, {recursive: true, force: true});}
  }
}, 45_000);
