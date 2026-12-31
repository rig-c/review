import {expect, test} from 'bun:test';
import {cp, readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {PNG} from 'pngjs';
import {loadCompare} from '../src/compare.ts';
import {createCompareRequestContext} from '../src/compare-server.ts';
import {loadReview} from '../src/manifest.ts';
import {loadOpenPackage, prepareOpenTarget} from '../src/open.ts';
import {startOpenWorkspace} from '../src/open-workspace.ts';
import {WORKSPACE_SCHEMA} from '../src/open-workspace-contract.ts';
import {targetCapability} from '../src/open-workspace-state.ts';
import {loadPartsAtlas, loadPartsView, verdictSource} from '../src/parts-view.ts';
import {bindLocalServer, createReviewRequestContext} from '../src/server.ts';
import {interviewOpenFixture} from './helpers/interview-open-fixture.ts';
import {joinedVerdictFixture} from './helpers/joined-verdict-fixture.ts';
import {
  capability, foreign, partsPath, stagePath, suffixes, navigation, absent, missing, unavailable,
  workspaceRefusal, needsCapability, draftUnavailable, draftStale, type Lane, sha, read, refusal, type
  Metadata, metadata, asset, ranges, authorized, closed, temp,
} from './parts-route-parity-fixture.ts';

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

export const registerStageParts = () => test('Stage Parts over direct and registered single, joined and A/B HTTP routes', () => temp(async root => {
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
