import {expect} from 'bun:test';
import {cp, readFile, stat, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {PNG} from 'pngjs';
import {loadCompare, type ComparePackage} from '../src/compare.ts';
import {startCompareServer} from '../src/compare-server.ts';
import {compareSessionFile, freshCompareSession, type CompareFeedback} from '../src/compare-session.ts';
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
import {interviewOpenFixture} from './helpers/interview-open-fixture.ts';
import {joinedVerdictFixture} from './helpers/joined-verdict-fixture.ts';
import {commentFixture} from './helpers/parts-comments-package.ts';
import {
  local, paired, cap, foreign, staleHash, workspaceDenied, capabilityRequired, sameOrigin, commentText,
  sendId, iso, mib, json, sha, err, type Policy, type Lane, type Row, stableBytes, assertTime, pad, wire,
  uuidToken,
} from './comment-route-parity-wire.ts';

async function localGates(send: ReturnType<typeof wire>, mounted: boolean, capError: string, body: string, limit: number,
    wrongMethod: string, otherCapability: string) {
  const front = mounted ? 'workspace' : undefined;
  await send.exact('wrong-verb', {method: send.method === 'POST' ? 'PUT' : 'POST', origin: null, body: '{'},
    mounted || wrongMethod === 'Not found' ? 404 : 405, err(mounted ? workspaceDenied : wrongMethod), front);
  await send.exact('absent-origin', {origin: null, body}, 403, err(sameOrigin));
  await send.exact('wrong-origin', {origin: foreign, body}, 403, err(sameOrigin));
  await send.exact('absent-capability', {capability: null, body}, 403, err(capabilityRequired), 'capability');
  await send.exact('wrong-capability', {capability: otherCapability, body}, 403, err(capabilityRequired), 'capability');
  await send.exact('origin-capability-precedence', {origin: null, capability: null, body: pad(body, limit + 1)},
    403, err(capabilityRequired), 'capability');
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

export async function localLanes(rows: Row[], root: string) {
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
    await noModelSend.exact('fallback-without-origin', {origin: null, body: '{'}, 404, err('Not found'));
    await noModelSend.exact('fallback', {body: '{'}, 404, err('Not found'));
    await joined.assertFixture();
  } finally {
    for (const close of cleanup.reverse()) await close();
  }
}
