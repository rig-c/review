import {expect, test} from 'bun:test';
import {Database} from 'bun:sqlite';
import {createHash} from 'node:crypto';
import {cp, mkdtemp, readFile, realpath, rm, stat, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {PNG} from 'pngjs';
import {loadCompare, type ComparePackage} from '../src/compare.ts';
import {startCompareServer} from '../src/compare-server.ts';
import {compareSessionFile, freshCompareSession, type CompareFeedback} from '../src/compare-session.ts';
import {startJobHost, type JobHostOptions} from '../src/job-front.ts';
import type {JobCommentOnlyAct} from '../src/job-contract.ts';
import {partsCommentsPath} from '../src/local-comments.ts';
import {loadReview} from '../src/manifest.ts';
import {loadOpenPackage, prepareOpenTarget} from '../src/open.ts';
import {startOpenWorkspace} from '../src/open-workspace.ts';
import {WORKSPACE_SCHEMA} from '../src/open-workspace-contract.ts';
import {targetCapability} from '../src/open-workspace-state.ts';
import {startPartsServer} from '../src/parts-server.ts';
import {verdictSource} from '../src/parts-view.ts';
import {startServer} from '../src/server.ts';
import {sessionFile} from '../src/session.ts';
import {feedbackContextComments} from '../src/stage-comment.ts';
import {interviewOpenFixture} from './helpers/interview-open-fixture.ts';
import {jobFixture} from './helpers/job-api-fixture.ts';
import {syntheticPinnedFeedback} from './helpers/job-pinned-comments.ts';
import {joinedVerdictFixture} from './helpers/joined-verdict-fixture.ts';
import {commentFixture} from './helpers/parts-comments-package.ts';

const local = '/api/local-comments', paired = '/api/compare/session';
const cap = 'a'.repeat(64), foreign = 'http://127.0.0.1:1', staleHash = '0'.repeat(64);
const workspaceDenied = 'WORKSPACE_ROUTE_REFUSED';
const capabilityRequired = 'REVIEW_CAPABILITY_REQUIRED: reopen with rig-review open to edit';
const sameOrigin = 'Same-origin Origin required';
const commentText = '  경계 🐈  edge\t ';
const sendId = '10000000-0000-4000-8000-000000000001';
const iso = '2000-01-01T00:00:00.000Z';
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const mib = 1024 * 1024, ordinaryLimit = 256 * 1024, captureLimit = 12 * mib;
const json = JSON.stringify;
const sha = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const octets = (value: string) => Buffer.byteLength(value);
const err = (error: string) => json({error});

type Policy = 'review' | 'parts' | 'workspace' | 'capability' | 'job' | 'agent';
const policies: Record<Policy, {csp?: string; referrer?: string; media: string}> = {
  review: {csp: "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self'; frame-src 'self'; connect-src 'self'; font-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'", referrer: 'no-referrer', media: 'application/json;charset=utf-8'},
  parts: {csp: "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'", media: 'application/json;charset=utf-8'},
  workspace: {csp: "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'", referrer: 'no-referrer', media: 'application/json'},
  capability: {media: 'application/json;charset=utf-8'},
  job: {csp: "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'", referrer: 'no-referrer', media: 'application/json;charset=utf-8'},
  agent: {media: 'application/json;charset=utf-8'},
};

type Lane = {name: string; origin: string; prefix: string; capability: string; policy: Policy};
type Refusal = Parameters<NonNullable<JobHostOptions['onRefusal']>>[0];
type RequestCase = {
  method?: 'GET' | 'HEAD' | 'POST' | 'PUT';
  path?: string;
  body?: string;
  chunked?: boolean;
  origin?: string | null;
  capability?: string | null;
  media?: string;
  headers?: Record<string, string>;
};
type Row = {
  label: string;
  method: string;
  requestBody: 'none' | 'declared' | 'chunked';
  requestBytes: number;
  status: number;
  headers: Record<string, string>;
  bodyBytes: number;
  bodySha256: string;
  observer?: Refusal[];
  storedSha256?: string;
};

/** Change only the exact occurrences of fields already checked against the backing record. */
function stableBytes(raw: string, fields: readonly (readonly [key: string, actual: string, stable: string])[]) {
  for (const [key, actual, stable] of fields) {
    const spelling = json(key) + ':';
    const compact = spelling + json(actual);
    const indented = spelling + ' ' + json(actual);
    const token = raw.includes(compact) ? compact : indented;
    expect(raw.split(token)).toHaveLength(2);
    expect(octets(actual)).toBe(octets(stable));
    raw = raw.replace(token, token.replace(json(actual), json(stable)));
  }
  return raw;
}

function assertTime(value: string) {
  expect(value).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  expect(new Date(value).toISOString()).toBe(value);
}

function pad(raw: string, size: number) {
  expect(octets(raw)).toBeLessThan(size);
  const body = raw + ' '.repeat(size - octets(raw));
  expect(octets(body)).toBe(size);
  return body;
}

function streamed(raw: string) {
  const bytes = Buffer.from(raw);
  // Split the encoded comment mid-codepoint when present, before sending the padding.
  const split = Math.max(1, bytes.indexOf(Buffer.from('경')) + 1);
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes.subarray(0, split));
      controller.enqueue(bytes.subarray(split));
      controller.close();
    },
  });
}

function wire(rows: Row[], lane: Lane, method: NonNullable<RequestCase['method']>, path: string) {
  async function read(label: string, request: RequestCase, status: number, policy: Policy) {
    label = lane.name + '/' + label;
    const headers = new Headers(request.headers);
    if (request.origin !== null) headers.set('Origin', request.origin ?? lane.origin);
    if (request.capability !== null) headers.set('X-Review-Capability', request.capability ?? lane.capability);
    headers.set('Content-Type', request.media ?? 'application/json');
    const body = request.body === undefined ? undefined : request.chunked ? streamed(request.body) : Buffer.from(request.body);
    const verb = request.method ?? method;
    const response = await fetch(lane.origin + lane.prefix + (request.path ?? path), {
      method: verb, headers, body, redirect: 'manual',
    });
    const bytes = Buffer.from(await response.arrayBuffer());
    const raw = bytes.toString('utf8');
    expect(Buffer.from(raw).equals(bytes), label + ' UTF-8').toBe(true);
    expect(response.status, label + ' ' + (response.status === status ? '' : raw.slice(0, 250))).toBe(status);

    const {csp, referrer, media} = policies[policy];
    const application = Object.fromEntries([...response.headers].filter(([key]) =>
      !['date', 'connection', 'keep-alive', 'transfer-encoding'].includes(key)));
    const chunkedResponse = lane.name === 'managed-compare' && status === 200 && verb !== 'HEAD';
    expect(application, label + ' headers').toEqual({
      'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-type': media,
      ...(csp ? {'content-security-policy': csp} : {}),
      ...(referrer ? {'referrer-policy': referrer} : {}),
      ...(!chunkedResponse ? {'content-length': verb === 'HEAD' ? application['content-length'] : String(bytes.length)} : {}),
    });
    const row: Row = {label, method: verb,
      requestBody: request.body === undefined ? 'none' : request.chunked ? 'chunked' : 'declared',
      requestBytes: octets(request.body ?? ''), status: response.status, headers: application,
      bodyBytes: bytes.length, bodySha256: sha(bytes)};
    rows.push(row);
    return {row, raw};
  }

  async function exact(label: string, request: RequestCase, status: number, expected: string, policy = lane.policy) {
    const result = await read(label, request, status, policy);
    const head = request.method === 'HEAD';
    expect(result.raw, result.row.label).toBe(head ? '' : expected);
    if (head) expect(result.row.headers['content-length'], result.row.label).toBe(String(octets(expected)));
    return result;
  }
  return {read, exact, method};
}

async function localGates(send: ReturnType<typeof wire>, mounted: boolean, capError: string, body: string, limit: number,
    wrongMethod: string, otherCapability: string) {
  const front = mounted ? 'workspace' : undefined;
  const origin = mounted ? 'WORKSPACE_SAME_ORIGIN_REQUIRED' : sameOrigin;
  await send.exact('wrong-verb', {method: send.method === 'POST' ? 'PUT' : 'POST', origin: null, body: '{'},
    mounted || wrongMethod === 'Not found' ? 404 : 405, err(mounted ? workspaceDenied : wrongMethod), front);
  await send.exact('absent-origin', {origin: null, body}, 403, err(origin), front);
  await send.exact('wrong-origin', {origin: foreign, body}, 403, err(origin), front);
  await send.exact('absent-capability', {capability: null, body}, 403, err(capabilityRequired), 'capability');
  await send.exact('wrong-capability', {capability: otherCapability, body}, 403, err(capabilityRequired), 'capability');
  await send.exact('origin-capability-precedence', {origin: null, capability: null, body: pad(body, limit + 1)},
    403, err(mounted ? origin : capabilityRequired), mounted ? 'workspace' : 'capability');
  await send.exact('invalid-media', {media: 'text/plain', body: '{'}, 400, err('Expected application/json'));
  await send.exact('invalid-json', {body: '{'}, 400, err("JSON Parse error: Expected '}'"));
  await send.exact('cap-plus-one-declared', {body: pad(body, limit + 1)}, 400, err(capError));
  await send.exact('cap-plus-one-chunked', {body: pad(body, limit + 1), chunked: true}, 400, err(capError));
}

async function appendLane(rows: Row[], lane: Lane, source: object & {sourceHash: string}, file: string,
    limit: number, otherCapability: string, by?: string) {
  const send = wire(rows, lane, 'POST', local);
  const mounted = !!lane.prefix;
  const payload = {sendId, sourceHash: source.sourceHash, value: {comments: [{text: commentText}]}};
  const body = json(payload);
  await localGates(send, mounted, 'LOCAL_COMMENTS_BODY_LIMIT', body, limit,
    lane.policy === 'parts' ? 'Not found' : 'Method not allowed', otherCapability);
  await send.exact('stale-source', {body: json({...payload, sourceHash: staleHash})}, 409, err('JOB_ACT_SOURCE_STALE'));
  const query = local + '?unused=1';
  if (mounted) await send.exact('query-before-origin-capability', {path: query, origin: null, capability: null, body},
    400, err('FRONT_QUERY_REFUSED'), 'workspace');
  expect(await Bun.file(file).exists()).toBe(false);

  const {row, raw} = await send.read(mounted ? 'cap-exact-declared' : 'query-cap-exact-declared',
    {path: mounted ? local : query, body: pad(body, limit)}, 200, lane.policy);
  const stored = await readFile(file, 'utf8');
  const {at} = JSON.parse(stored).sends[0] as {at: string};
  assertTime(at);
  const expected = json({sendId, at});
  expect(raw).toBe(expected);
  expect(stored).toBe(json({schema: 'rig-review/local-comments@1',
    sends: [{sendId, source, at, ...(by === undefined ? {} : {by}), value: payload.value}]}, null, 2) + '\n');
  const fields = [['at', at, iso]] as const;
  row.bodySha256 = sha(stableBytes(raw, fields));
  row.storedSha256 = sha(stableBytes(stored, fields));

  const first = await stat(file);
  const replay = await send.exact('cap-exact-chunked-replay', {body: pad(body, limit), chunked: true}, 200, expected);
  replay.row.bodySha256 = row.bodySha256;
  await send.exact('conflicting-replay', {body: json({...payload, value: {comments: [{text: 'changed'}]}})},
    409, err('JOB_IDEMPOTENCY_CONFLICT'));
  const last = await stat(file);
  expect([last.ino, last.mtimeMs]).toEqual([first.ino, first.mtimeMs]);
  expect(await readFile(file, 'utf8')).toBe(stored);
}

function comparePin(pair: ComparePackage): CompareFeedback {
  const {sourceHash, reference, animation} = pair.response;
  const side = 'b', time = 0.5, index = 1;
  const camera = {space: 'image', center: {x: 50, y: 50}, zoom: 1,
    viewport: {width: 100, height: 100}, visible: {x: 0, y: 0, width: 100, height: 100}};
  const point = {x: 50, y: 50, width: 0, height: 0};
  const png = PNG.sync.write(new PNG({width: 1, height: 1})), hash = sha(png);
  return {id: 'pair-pin', frameStart: index, frameEnd: index, target: {kind: 'rig', name: pair.b.feedbackCatalog.rig},
    category: 'quality', summary: commentText,
    context: {time, animation, frame: null, interval: {frameStart: index, frameEnd: index, inclusive: true},
      comment: {schema: 'rig-review-comment/1', mode: 'compare', viewport: 'reference', frame: {index, basis: 'reference'},
        time, animation, sourceHash: pair.b.sourceHash, modelHash: null, referenceHash: reference.sha256,
        referenceId: reference.sha256, camera, screen: point, world: point, slots: [],
        crop: {path: 'comment-crops/' + hash + '.png', sha256: hash, png: 'data:image/png;base64,' + png.toString('base64'), width: 1, height: 1},
        bookmark: {schema: 'rig-review-inspection/1', binding: {mode: 'compare', sourceHash,
          rigs: [pair.a.reviewedSource.rig!.sha256, pair.b.reviewedSource.rig!.sha256]}, time, animation, theme: 'light',
          layers: {images: true, meshes: false, bones: false}, view: {schema: 'rig-review-view/1', activeCamera: 'reference',
            cameras: {rig: null, a: null, b: null, reference: camera}}, selection: {inspector: 'view', mode: 'compare', side, reference: reference.sha256}},
      }},
    side,
  };
}

async function compareLane(rows: Row[], lane: Lane, pair: ComparePackage, state: string, otherCapability: string) {
  const send = wire(rows, lane, 'PUT', paired), mounted = !!lane.prefix;
  const fresh = freshCompareSession(pair), pin = comparePin(pair);
  const input = {...fresh, status: 'changes-requested', feedback: [pin]};
  const body = json(input), file = compareSessionFile(pair, state);
  await localGates(send, mounted, 'Session payload exceeds 1 MiB', body, mib, 'Method not allowed', otherCapability);
  await send.exact('wrong-side', {body: json({...input, feedback: [{...pin, side: 'both'}]})}, 400,
    err('feedback.side: expected a | b'));
  await send.exact('swapped-binding', {body: json({...input, binding: {...fresh.binding, a: fresh.binding.b, b: fresh.binding.a}})},
    400, err('compare session.binding: does not match both source hashes, rig/motion identities, reference hash and animation'));
  await send.exact('side-scoped-alias', {path: '/api/compare/b/session', body}, mounted ? 404 : 405,
    err(mounted ? workspaceDenied : 'Method not allowed'), mounted ? 'workspace' : undefined);
  await send.exact('local-comment-alias', {method: 'POST', path: local, body}, mounted ? 404 : 405,
    err(mounted ? workspaceDenied : 'Method not allowed'), mounted ? 'workspace' : undefined);
  const query = paired + '?unused=1';
  if (mounted) await send.exact('query-before-origin-capability', {path: query, origin: null, capability: null, body},
    400, err('FRONT_QUERY_REFUSED'), 'workspace');
  expect(await Bun.file(file).exists()).toBe(false);

  let stored = '', saved = '';
  for (const chunked of [false, true]) {
    const label = 'cap-exact-' + (chunked ? 'chunked' : 'declared');
    const result = await send.read(!mounted && !chunked ? 'query-' + label : label,
      {path: !mounted && !chunked ? query : paired, body: pad(body, mib), chunked}, 200, lane.policy);
    stored = await readFile(file, 'utf8');
    const {updatedAt} = JSON.parse(stored) as {updatedAt: string};
    assertTime(updatedAt);
    const {status: _status, ...withoutStatus} = fresh;
    expect(stored).toBe(json({...withoutStatus, feedback: [pin], updatedAt}, null, 2) + '\n');
    saved = json({...fresh, feedback: [pin], updatedAt});
    expect(result.raw).toBe(saved);
    const fields = [['updatedAt', updatedAt, iso]] as const;
    result.row.bodySha256 = sha(stableBytes(result.raw, fields));
    result.row.storedSha256 = sha(stableBytes(stored, fields));
  }
  const get = await send.exact('retained-get', {method: 'GET', origin: null, capability: null}, 200, saved);
  get.row.bodySha256 = sha(stableBytes(saved, [['updatedAt', JSON.parse(stored).updatedAt, iso]]));
  await send.exact('retained-head', {method: 'HEAD', origin: null, capability: null}, 200, saved);
  await send.exact('submitted-pin-delete', {body: json({...input, feedback: []})}, 400,
    err('COMMENT_SUBMITTED: submitted comments cannot be edited or deleted; add a new comment'));
  expect(await readFile(file, 'utf8')).toBe(stored);
}

async function localLanes(rows: Row[], root: string) {
  const a = join(root, 'a'), b = join(root, 'b'), reference = join(root, 'reference.mov');
  const state = join(root, 'direct-state'), mountedState = join(root, 'mounted-state');
  for (const dir of [a, b]) await cp(new URL('../examples/demo/', import.meta.url), dir, {recursive: true});
  const secondModel = join(b, 'skeleton.model.json');
  await writeFile(secondModel, (await readFile(secondModel, 'utf8')) + '\n');
  await writeFile(reference, 'Parity fixture reference bytes');
  const pkg = await loadReview(a), pair = await loadCompare({a, b, reference, animation: 'idle'});
  expect(pair.a.sourceHash).not.toBe(pair.b.sourceHash);
  const parts = await commentFixture(join(root, 'parts'));
  const joined = await joinedVerdictFixture(join(root, 'joined'), 'reopened');
  const recorded = await loadOpenPackage({input: join(joined.project.root, 'derived/review/v2/out'),
    project: {root: joined.project.root, version: 2}});
  if (recorded.mode !== 'single' || !recorded.p.manifest.model || !recorded.joined || recorded.joined.draft) {
    throw new Error('Expected model-backed joined source');
  }
  const interview = await interviewOpenFixture();
  const cleanup: (() => unknown)[] = [interview.close];
  const options = {stateDir: state, cwd: root, capability: cap, port: 0, exitOnClose: false, unopenedTimeoutMs: 60_000};
  const record = (listener: {url: URL; stop(close: boolean): unknown}, name: string, policy: Policy): Lane => {
    cleanup.push(() => listener.stop(true));
    return {name, origin: listener.url.origin, prefix: '', capability: cap, policy};
  };
  try {
    const single = record(await startServer(pkg, {...options, viewOnly: true}), 'direct-package', 'review');
    const standalone = record(await startPartsServer(parts, {...options, by: 'Parts reviewer'}), 'standalone-parts', 'parts');
    const compare = record(await startCompareServer(pair, options), 'direct-compare', 'review');
    const draft = record(await startServer(joined.p, {...options, joined: joined.joined}), 'joined-pre-rig', 'review');
    const recordedLane = record(await startServer(recorded.p, {...options, joined: recorded.joined}), 'direct-package/joined', 'review');
    const modelFree = await loadOpenPackage(interview.inputs);
    if (modelFree.mode !== 'interview') throw new Error('Expected model-free source');
    const modelFreeLane = record(await startServer(null, {...options, joined: modelFree.joined}), 'model-free', 'review');

    const fingerprint = 'f'.repeat(64);
    const host = await startOpenWorkspace({stateDir: mountedState, fingerprint, port: 0, idleMs: 60_000});
    cleanup.push(host.stop);
    const targets = [];
    for (const [inputs, viewOnly] of [
      [{input: a, animation: 'idle'}, true],
      [{input: a, compare: b, reference, animation: 'idle'}, false],
    ] as const) {
      const target = await prepareOpenTarget(inputs, {stateDir: mountedState, cwd: root, viewOnly}, fingerprint);
      targets.push({key: target.key, contentHash: target.package.contentHash, cwd: target.cwd, viewOnly,
        inputs: {...target.package.inputs, ...(viewOnly ? {viewOnly: true} : {})}});
    }
    const {origin, registrationCapability, ownerCapability, incarnation} = host.record;
    const registration = await fetch(origin + '/workspace/api/register', {
      method: 'POST', redirect: 'manual',
      headers: {Authorization: 'Bearer ' + registrationCapability, 'Content-Type': 'application/json'},
      body: json({schema: WORKSPACE_SCHEMA, incarnation, targets}),
    });
    expect(registration.status).toBe(200);
    expect((await registration.json()).count).toBe(targets.length);
    const mount = (key: string, name: string): Lane =>
      ({name, origin, prefix: '/instances/' + key, capability: targetCapability(ownerCapability, incarnation, key), policy: 'review'});
    const mountedSingle = mount(targets[0]!.key, 'managed-package');
    const mountedPair = mount(targets[1]!.key, 'managed-compare');
    const packageSource = (p: typeof pkg) => ({kind: 'package', id: p.manifest.id, revision: p.manifest.revision,
      sourceHash: p.sourceHash, reviewedSource: p.reviewedSource});
    const pkgFile = (p: typeof pkg, dir: string) => sessionFile(p, dir).replace(/\.json$/, '.comments.json');
    const partsSource = {kind: 'parts', mode: parts.mode, sourceHash: verdictSource(parts).sha256};
    const unused = 'wrong-capability';
    await appendLane(rows, single, packageSource(pkg), pkgFile(pkg, state), mib, unused);
    await appendLane(rows, standalone, partsSource, partsCommentsPath(parts), 4 * mib, unused, 'Parts reviewer');
    await appendLane(rows, mountedSingle, packageSource(pkg), pkgFile(pkg, mountedState), mib, mountedPair.capability);
    const recordedFile = pkgFile(recorded.p, state);
    await appendLane(rows, recordedLane, packageSource(recorded.p), recordedFile, mib, unused);
    const modelPath = join(recorded.p.root, recorded.p.manifest.model), model = await readFile(modelPath);
    const recordedBytes = await readFile(recordedFile);
    await writeFile(modelPath, Buffer.concat([model, Buffer.from('\n')]));
    try {
      await wire(rows, recordedLane, 'POST', local).exact('changed-package', {body: json({sendId: uuidToken('5'),
        sourceHash: recorded.p.sourceHash, value: {comments: [{text: commentText}]}})},
      409, err('Package inputs changed or are unavailable. Restart review to bind feedback to current inputs.'));
      expect(await readFile(recordedFile)).toEqual(recordedBytes);
    } finally {await writeFile(modelPath, model);}
    await compareLane(rows, compare, pair, state, unused);
    await compareLane(rows, mountedPair, pair, mountedState, mountedSingle.capability);
    const originalReference = await readFile(reference);
    await writeFile(reference, Buffer.concat([originalReference, Buffer.from('changed')]));
    try {
      for (const lane of [compare, mountedPair]) {
        const file = compareSessionFile(pair, lane === compare ? state : mountedState);
        const before = await readFile(file);
        await wire(rows, lane, 'PUT', paired).exact('changed-reference', {body: json(freshCompareSession(pair))}, 409,
          err('Comparison inputs changed. Restart compare to bind feedback to current inputs. source hash differs'));
        expect(await readFile(file)).toEqual(before);
      }
    } finally {await writeFile(reference, originalReference);}

    for (const lane of [single, mountedSingle, standalone]) {
      const send = wire(rows, lane, 'PUT', '/api/session');
      const mounted = !!lane.prefix, standaloneParts = lane === standalone;
      await send.exact('read-only-session', {body: '{}'}, mounted || standaloneParts ? 404 : 405,
        err(mounted ? workspaceDenied : standaloneParts ? 'Not found' : 'Method not allowed'), mounted ? 'workspace' : undefined);
      await send.exact('paired-write-alias', {path: paired, body: '{}'}, mounted || standaloneParts ? 404 : 405,
        err(mounted ? workspaceDenied : standaloneParts ? 'Not found' : 'Method not allowed'), mounted ? 'workspace' : undefined);
    }
    const partsPrepare = '/api/parts/comment';
    await wire(rows, standalone, 'POST', partsPrepare).exact('crop-preparation', {body: '{'}, 400,
      err("JSON Parse error: Expected '}'"));
    for (const lane of [mountedSingle, mountedPair]) {
      await wire(rows, lane, 'POST', partsPrepare).exact('standalone-crop-alias', {body: '{'}, 404, err(workspaceDenied), 'workspace');
    }
    await wire(rows, standalone, 'GET', '/api/parts/comment-crops/' + staleHash + '.png').exact('crop-read-alias', {}, 404, err('Not found'));
    const draftSend = wire(rows, draft, 'POST', local);
    await draftSend.exact('draft-before-origin', {origin: null, body: '{'}, 409, err('MODEL_UNAVAILABLE'));
    await draftSend.exact('capability-before-draft', {origin: null, capability: null, body: '{'}, 403, err(capabilityRequired), 'capability');
    expect(await Bun.file(pkgFile(joined.p, state)).exists()).toBe(false);
    const noModelSend = wire(rows, modelFreeLane, 'POST', local);
    await noModelSend.exact('origin-before-fallback', {origin: null, body: '{'}, 403, err(sameOrigin));
    await noModelSend.exact('fallback', {body: '{'}, 404, err('Not found'));
    await joined.assertFixture();
  } finally {
    for (const close of cleanup.reverse()) await close();
  }
}

const jobError = (code: string) => json({ok: false, error: {code, message: code}});
const uuidToken = (suffix: string) => '10000000-0000-4000-8000-00000000000' + suffix;

async function jobLane(rows: Row[], root: string) {
  const f = await jobFixture({scratchParent: root}), events: Refusal[] = [];
  try {
    const host = await startJobHost({root: f.root, stateDir: f.state, fingerprint: 'f'.repeat(64), port: 0,
      reviewer: {id: 'declared-owner', role: 'owner'}, onRefusal: event => events.push(event)});
    try {
      const jobId = host.session.jobId, jobPrefix = '/jobs/' + jobId;
      expect(jobId).toBe(f.session.jobId);
      const lane: Lane = {name: 'owner-job', origin: host.origin, prefix: '', capability: f.credentials.ui, policy: 'job'};
      const send = wire(rows, lane, 'POST', jobPrefix + '/ui/acts');
      const ref = async (label: string, request: RequestCase, status: number, code: Refusal['code'],
          observed: number | null, limit?: number) => {
        const before = events.length;
        const {row} = await send.exact(label, request, status, jobError(code));
        row.observer = events.slice(before);
        expect(row.observer, row.label).toEqual(observed === null ? [] :
          [{route: '/jobs/:jobId/ui/acts', code, bytes: observed, ...(limit === undefined ? {} : {limit})}]);
      };
      const publication = await f.publish(), page = await f.display(publication);
      const ordinary = {publicationId: publication.publicationId, pageId: page.pageId, displayedNonce: page.displayedNonce,
        expectedGeneration: host.session.status().generation, submissionId: 'ordinary-comment', kind: 'comments',
        value: {comments: [{text: commentText}]}};
      const body = json(ordinary);
      const ordinaryOverflow = pad(body, ordinaryLimit + 1);
      await ref('wrong-verb', {method: 'PUT', body}, 405, 'JOB_REQUEST_INVALID', null);
      await ref('invalid-job-grammar', {path: '/jobs/_invalid/ui/acts', body}, 404, 'JOB_REQUEST_INVALID', null);
      await ref('wrong-job', {path: '/jobs/unknown-job/ui/acts', capability: null, body}, 404, 'JOB_UNKNOWN', 0);
      await ref('query-before-origin-capability', {path: jobPrefix + '/ui/acts?unused=1', origin: null, capability: null, body},
        405, 'JOB_REQUEST_INVALID', 0);
      await ref('cross-site-before-query', {path: jobPrefix + '/ui/acts?unused=1', body, headers: {'Sec-Fetch-Site': 'cross-site'}},
        403, 'JOB_SAME_ORIGIN_REQUIRED', 0);
      await ref('absent-origin', {origin: null, body: ordinaryOverflow}, 403, 'JOB_SAME_ORIGIN_REQUIRED', 0);
      await ref('wrong-origin', {origin: foreign, body: ordinaryOverflow}, 403, 'JOB_SAME_ORIGIN_REQUIRED', 0);
      await ref('absent-capability', {capability: null, body: ordinaryOverflow}, 403, 'JOB_CAPABILITY_REQUIRED', 0);
      await ref('agent-capability', {capability: f.credentials.agent, body: ordinaryOverflow}, 403, 'JOB_CAPABILITY_REQUIRED', 0);
      await ref('invalid-media', {media: 'text/plain', body}, 400, 'JOB_REQUEST_INVALID', 0);
      await ref('empty-body', {}, 400, 'JOB_REQUEST_INVALID', 0);
      await ref('invalid-json', {body: body + '{'}, 400, 'JOB_REQUEST_INVALID', octets(body) + 1);
      await ref('ordinary-cap-plus-one', {body: ordinaryOverflow}, 413, 'JOB_BODY_LIMIT', ordinaryLimit + 1, ordinaryLimit);
      await ref('ordinary-chunked-cap-plus-one', {body: ordinaryOverflow, chunked: true}, 413, 'JOB_BODY_LIMIT', ordinaryLimit + 1, ordinaryLimit);
      const refuseAct = async (label: string, payload: object, code: Refusal['code']) => {
        const raw = json(payload);
        await ref(label, {body: raw}, 409, code, octets(raw));
      };
      await refuseAct('future-generation', {...ordinary, expectedGeneration: ordinary.expectedGeneration + 1}, 'JOB_GENERATION_STALE');
      await refuseAct('wrong-publication', {...ordinary, publicationId: 'unknown-publication'}, 'JOB_DISPLAY_MISMATCH');
      await refuseAct('wrong-displayed-nonce', {...ordinary, displayedNonce: 'wrong-nonce'}, 'JOB_DISPLAY_MISMATCH');
      await refuseAct('retired-kind', {...ordinary, kind: 'mesh-edit'}, 'JOB_ACT_KIND_DISABLED');
      await refuseAct('empty-comments', {...ordinary, value: {comments: []}}, 'JOB_ACT_INVALID');

      const manifestPath = join(f.root, 'out/review.json'), manifest = await readFile(manifestPath);
      await writeFile(manifestPath, json({...JSON.parse(manifest.toString()), revision: 'changed-source'}));
      try {await refuseAct('changed-retained-source', ordinary, 'JOB_SOURCE_MISMATCH');}
      finally {await writeFile(manifestPath, manifest);}

      const model = publication.source.model;
      if (!model) throw new Error('Expected retained job model');
      const pin = syntheticPinnedFeedback({...publication.source, model}, 1)[0]!;
      pin.summary = commentText;
      const secondPin = {...pin, id: 'pin-1', summary: '  같은 crop, second pin  '};
      const capture = {...ordinary, submissionId: 'inline-comment',
        value: {comments: feedbackContextComments([pin, secondPin])}};
      const captured = json(capture);
      expect(octets(captured)).toBeGreaterThan(ordinaryLimit);
      const outerOverflow = pad(captured, captureLimit + 1);
      const db = new Database(join(f.state, 'jobs.sqlite'), {readonly: true});
      try {
        const document = db.query<{document: string}, [string]>('SELECT document FROM jobs WHERE job_id = ?');
        const counts = () => ({acts: Object.keys(JSON.parse(document.get(jobId)!.document).acts).length,
          crops: db.query<{n: number}, []>('SELECT count(*) AS n FROM job_comment_crops').get()!.n});
        const before = document.get(jobId)!.document;
        await ref('capture-cap-plus-one', {body: outerOverflow}, 413, 'JOB_BODY_LIMIT', captureLimit + 1, captureLimit);
        await ref('capture-chunked-cap-plus-one', {body: outerOverflow, chunked: true}, 413, 'JOB_BODY_LIMIT', captureLimit + 1, captureLimit);
        expect(document.get(jobId)!.document).toBe(before);
        expect(counts()).toEqual({acts: 0, crops: 0});

        async function commit(label: string, request: RequestCase, payload: Pick<typeof ordinary, 'publicationId'> & {value: JobCommentOnlyAct['value']}) {
          const before = events.length;
          const {row, raw} = await send.read(label, request, 200, 'job');
          const {value: returned} = JSON.parse(raw) as {value: JobCommentOnlyAct};
          const disk = host.session.readActExport(returned.actId, false).toString('utf8');
          const stored = JSON.parse(disk) as JobCommentOnlyAct;
          expect(raw).toBe('{"ok":true,"value":' + disk + '}');
          expect(stored).toMatchObject({kind: 'comments', publicationId: payload.publicationId, jobId,
            authority: {actor: 'human', channel: 'review-ui', reviewer: {id: 'declared-owner', role: 'owner'}},
            source: publication.source});
          expect(stored.value).toEqual(payload.value);
          for (const id of [stored.actId, stored.jobId, stored.publicationId]) expect(id).toMatch(uuid);
          assertTime(stored.at);
          const fields = [['actId', stored.actId, uuidToken('2')], ['jobId', jobId, uuidToken('3')],
            ['publicationId', publication.publicationId, uuidToken('4')], ['at', stored.at, iso]] as const;
          row.bodySha256 = sha(stableBytes(raw, fields));
          row.storedSha256 = sha(stableBytes(disk, fields));
          row.observer = events.slice(before);
          expect(row.observer).toEqual([]);
          return {raw, row};
        }
        const ordinaryRequest = {body: pad(body, ordinaryLimit)};
        const original = await commit('ordinary-cap-exact', ordinaryRequest, ordinary);
        expect(counts()).toEqual({acts: 1, crops: 0});
        const captureRequest = {body: pad(captured, captureLimit), chunked: true};
        const inline = await commit('capture-cap-exact', captureRequest, capture);
        expect(counts()).toEqual({acts: 2, crops: 1});
        const committed = document.get(jobId)!.document;
        for (const [label, request, first] of [
          ['ordinary-replay', {...ordinaryRequest, chunked: true}, original],
          ['capture-replay', {...captureRequest, chunked: false}, inline],
        ] as const) {
          const n = events.length;
          const {row} = await send.exact(label, request, 200, first.raw);
          row.bodySha256 = first.row.bodySha256;
          row.observer = events.slice(n);
          expect(row.observer).toEqual([]);
        }
        await refuseAct('conflicting-replay', {...ordinary, value: {comments: [{text: 'changed'}]}}, 'JOB_IDEMPOTENCY_CONFLICT');
        expect(document.get(jobId)!.document).toBe(committed);
        expect(counts()).toEqual({acts: 2, crops: 1});
      } finally {db.close();}

      await ref('displayed-neighbor', {path: jobPrefix + '/ui/displayed', body: '{}'}, 400, 'JOB_REQUEST_INVALID', null);
      async function agentNeighbor(label: string, request: RequestCase, status: number, code: string, message = code) {
        const before = events.length;
        const result = await send.exact(label, request, status,
          json({schema: 'rig-review/job-api@2', verb: null, jobId, requestId: null, generation: ordinary.expectedGeneration + 2,
            ok: false, error: {code, message}}), 'agent');
        result.row.bodySha256 = sha(stableBytes(result.raw, [['jobId', jobId, uuidToken('3')]]));
        result.row.observer = events.slice(before);
        expect(result.row.observer).toEqual([]);
      }
      await agentNeighbor('agent-neighbor', {path: jobPrefix + '/api', body: '{}'}, 400, 'JOB_REQUEST_INVALID', 'JOB_API_SCHEMA_MISMATCH');
      await ref('retained-crop-preparation', {path: jobPrefix + '/publications/' + publication.publicationId +
        '/instances/' + publication.instanceKey + '/api/stage-parts/comment', origin: null, body: '{}'},
      403, 'JOB_SAME_ORIGIN_REQUIRED', null);
      await agentNeighbor('crop-read-neighbor', {method: 'GET', path: jobPrefix + '/comment-crops/' + staleHash + '.png'},
        409, 'JOB_ACT_UNKNOWN');
      await f.publish();
      await refuseAct('superseded-publication', {...ordinary, submissionId: 'old-publication'}, 'JOB_ACT_SOURCE_STALE');
      const closed = await f.call({...f.base(), verb: 'close', expectedGeneration: host.session.status().generation,
        idempotencyKey: 'close-job', reason: 'parity fixture complete'});
      expect((await closed.json()).ok).toBe(true);
      await ref('closed-job', {body}, 409, 'JOB_CLOSED', 0);
    } finally {host.stop();}
  } finally {await f.close();}
}

test('#1363 3F comment writer routes preserve native HTTP and persisted bytes', async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'review-comment-parity-'));
  const rows: Row[] = [];
  try {
    await localLanes(rows, root);
    await jobLane(rows, root);
    expect(new Set(rows.map(row => row.label)).size).toBe(rows.length);
    const receipt = process.env.REVIEW_COMMENT_ROUTE_PARITY_RECEIPT;
    if (receipt) await writeFile(receipt, rows.map(row => json(row)).join('\n') + '\n', {flag: 'wx', mode: 0o600});
    console.log('comment route parity: ' + rows.length + ' HTTP cases');
  } finally {await rm(root, {recursive: true, force: true});}
}, 55_000);
