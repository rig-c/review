import {expect, test} from 'bun:test';
import {Database} from 'bun:sqlite';
import {cp, mkdir, readFile, unlink, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import * as api from '../src/job-api.ts';
import * as host from '../src/job-host.ts';
import {JOB_COMMENT_ONLY_ACT_SCHEMA, type JobSelector} from '../src/job-contract.ts';
import {retainedPublicationRoutes} from '../src/job-front.ts';
import {frameAtTime, transportClock} from '../src/frame-clock.ts';
import {loadJobReview} from '../src/manifest.ts';
import {parseFeedback, validatePackageFeedback, type Feedback} from '../src/session.ts';
import {feedbackContextComments} from '../src/stage-comment.ts';
import {markedFeedback} from './helpers/verdict-feedback-746.ts';
import {useCurrentFixtures, createFixtureDir} from './helpers/job-current-selector.ts';

const createCurrentFixture = useCurrentFixtures();

async function prepareCurrentRigCheckFixture(withFrames: boolean) {
  const {f, recordHash} = await createCurrentFixture();
  const selector: JobSelector = {kind: 'current', output: 'rig', record: recordHash};
  const pkgRoot = join(f.root, 'out');
  const buildDir = join(pkgRoot, 'outputs/rig/check/build');
  const framesRelInPkg = 'outputs/rig/check/idle_frames/frames.json';
  const framesRelInRoot = `out/${framesRelInPkg}`;
  await mkdir(buildDir, {recursive: true});
  await mkdir(join(pkgRoot, 'outputs/rig/check/idle_frames'), {recursive: true});
  for (const name of ['skeleton.model.json', 'skeleton.atlas', 'skeleton.png']) {
    await cp(join(createFixtureDir, name), join(buildDir, name));
  }
  const framesBytes = JSON.stringify({
    spec: 'rigc-frames/1',
    sets: [{dir: 'idle', animation: 'idle', fps: 12, written: 49, stride: 1, duration: 4}],
  });
  const framesSha = api.jobHash(framesBytes);
  await writeFile(join(pkgRoot, framesRelInPkg), framesBytes);
  const manifestPath = join(pkgRoot, 'review.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  manifest.model = 'outputs/rig/check/build/skeleton.model.json';
  manifest.authoring = [];
  manifest.animations = [{id: 'idle', label: 'Idle', duration: 4}];
  manifest.checkpoints = [];
  if (withFrames) manifest.frames = framesRelInPkg;
  else delete manifest.frames;
  await writeFile(manifestPath, JSON.stringify(manifest));
  f.setContext({selector, plan: null, parts: null, subjects: [], partIds: [], files: []});
  return {f, recordHash, selector, manifestPath, framesRelInPkg, framesRelInRoot, framesBytes, framesSha};
}

test('#1397 (1, 2): current-rig source with manifest frames admits and seals rigc-frames/1, exposes 12 fps idle clock (t=5/12 -> 5, t=0.48 -> 5), and refuses JOB_ACT_SOURCE_STALE on record drift without writing', async () => {
  const {f, selector, manifestPath, framesRelInRoot, framesBytes, framesSha} = await prepareCurrentRigCheckFixture(true);
  const loaded = await loadJobReview(manifestPath, f.root, selector);
  expect(loaded.feedbackCatalog.frameClocks?.map(c => c.animation)).toEqual(['idle']);
  expect(loaded.feedbackCatalog.frameClocks).toEqual([
    {animation: 'idle', clock: {kind: 'uniform', fps: 12, frame0: 0, frameCount: 49}},
  ]);
  const clock = transportClock({
    clock: loaded.feedbackCatalog.clock,
    animation: loaded.feedbackCatalog.clockAnimation ?? undefined,
    frameClocks: loaded.feedbackCatalog.frameClocks,
  }, 'idle', true, null, null)?.clock;
  expect(frameAtTime(clock, 5 / 12)).toBe(5);
  expect(Math.round(0.48 * 12)).toBe(6);
  expect(frameAtTime(clock, 0.48)).toBe(5);

  const publication = await f.publish();
  const seals = f.session.retainedSource(publication.publicationId).seals.map(({path, sha256}) => ({path, sha256}));
  expect(seals).toContainEqual({path: framesRelInRoot, sha256: framesSha});

  const routes = retainedPublicationRoutes(f.session);
  const metaRes = await routes(f.session.jobId, publication.publicationId, publication.instanceKey, 'api/review', new Request(f.origin + '/api/review'));
  expect(metaRes.status).toBe(200);
  const meta = await metaRes.json() as {feedbackCatalog: {frameClocks?: unknown}};
  expect(meta.feedbackCatalog.frameClocks).toEqual(loaded.feedbackCatalog.frameClocks);

  const boundPackage = {...loaded, sourceHash: publication.source.sourceHash};
  const makeFramedPin = (id: string, time: number): Feedback => {
    const idx = frameAtTime(clock, time)!;
    const row = structuredClone(markedFeedback.feedback[0]) as unknown as Feedback;
    row.id = id;
    row.frameStart = idx;
    row.frameEnd = idx;
    row.target = {kind: 'rig', name: loaded.manifest.id};
    const ctx = row.context as Record<string, any>;
    ctx.time = time;
    ctx.frame = idx;
    ctx.animation = 'idle';
    ctx.interval = {frameStart: idx, frameEnd: idx, inclusive: true};
    ctx.comment.time = time;
    ctx.comment.animation = 'idle';
    ctx.comment.frame = {index: idx, basis: 'producer'};
    delete ctx.comment.timeBasis;
    ctx.comment.sourceHash = publication.source.sourceHash;
    ctx.comment.modelHash = publication.source.model!.sha256;
    ctx.comment.bookmark.binding = {mode: 'single', sourceHash: publication.source.sourceHash, rigs: [publication.source.model!.sha256]};
    ctx.comment.bookmark.time = time;
    ctx.comment.bookmark.animation = 'idle';
    return validatePackageFeedback(parseFeedback(row), boundPackage);
  };

  const pinExact = makeFramedPin('pin-exact', 5 / 12);
  const pinBetween = makeFramedPin('pin-between', 0.48);
  const page = await f.display(publication);
  const submit = (comments: unknown[], submissionId: string) =>
    f.ports.commitUIAct(f.session.jobId, f.uiRequest({
      ...page,
      expectedGeneration: f.session.status().generation,
      submissionId,
      kind: 'comments',
      value: {comments},
    }));

  const sent = await submit(feedbackContextComments([pinExact, pinBetween]), '1397-framed-pins');
  expect(sent).toMatchObject({ok: true, value: {schema: JOB_COMMENT_ONLY_ACT_SCHEMA, publicationId: publication.publicationId}});
  if (!sent.ok) throw new Error(sent.error.code);
  const act = host.parseCommentOnlyAct(sent.value);
  expect(act.source.files).toContainEqual({path: framesRelInRoot, sha256: framesSha});
  expect(act.value.comments).toHaveLength(2);
  for (const [item, expectedTime] of [[act.value.comments[0]!, 5 / 12], [act.value.comments[1]!, 0.48]] as const) {
    expect(item.context?.frame).toEqual({index: 5, basis: 'producer'});
    const anchor = item.anchor as {frameStart: number | null; frameEnd: number | null; context?: Record<string, any>};
    expect(anchor.frameStart).toBe(5);
    expect(anchor.frameEnd).toBe(5);
    expect(anchor.context?.time).toBe(expectedTime);
    expect(anchor.context?.comment.frame).toEqual({index: 5, basis: 'producer'});
    expect('timeBasis' in anchor.context?.comment).toBe(false);
  }

  // Changing the sealed frames record after publish makes comment send refuse JOB_ACT_SOURCE_STALE and writes no act.
  const db = new Database(join(f.state, 'jobs.sqlite'), {readonly: true});
  try {
    const stored = db.query<{document: string}, [string]>('SELECT document FROM jobs WHERE job_id = ?');
    const before = stored.get(f.session.jobId)!.document;
    await writeFile(join(f.root, framesRelInRoot), framesBytes + '\n');
    const refused = await submit([{text: 'after frames.json tamper'}], '1397-after-frames-tamper');
    expect(refused).toMatchObject({ok: false, error: {code: 'JOB_ACT_SOURCE_STALE'}});
    expect(stored.get(f.session.jobId)!.document).toBe(before);
  } finally {
    db.close();
  }
});

test('#1397 (3): without manifest frames, a current-rig source keeps today\'s bytes and time-only pins', async () => {
  const {f, selector, manifestPath, framesRelInPkg, framesRelInRoot} = await prepareCurrentRigCheckFixture(false);
  // Even with an unreferenced frames.json sitting in the check folder, omitting manifest.frames leaves bytes identical to no file at all.
  const loadedWithUnreferencedFile = await loadJobReview(manifestPath, f.root, selector);
  expect(loadedWithUnreferencedFile.frames).toBeNull();
  expect('frameClocks' in loadedWithUnreferencedFile.feedbackCatalog).toBe(false);
  const clock = transportClock({
    clock: loadedWithUnreferencedFile.feedbackCatalog.clock,
    animation: loadedWithUnreferencedFile.feedbackCatalog.clockAnimation ?? undefined,
    frameClocks: loadedWithUnreferencedFile.feedbackCatalog.frameClocks,
  }, 'idle', true, null, null)?.clock;
  expect(frameAtTime(clock, 5 / 12)).toBeNull();
  expect(frameAtTime(clock, 0.48)).toBeNull();

  await unlink(join(f.root, framesRelInRoot));
  const loadedClean = await loadJobReview(manifestPath, f.root, selector);
  expect(loadedWithUnreferencedFile.sourceHash).toBe(loadedClean.sourceHash);

  const pubClean = await f.publish();
  const sealsClean = f.session.retainedSource(pubClean.publicationId).seals.map(({path, sha256}) => ({path, sha256}));
  expect(sealsClean.some(seal => seal.path === framesRelInRoot || seal.path.endsWith(framesRelInPkg))).toBe(false);

  // Put unreferenced frames.json back on disk and publish in a second fixture: source bytes and seals match byte-for-byte.
  const second = await prepareCurrentRigCheckFixture(false);
  const pubWithUnreferenced = await second.f.publish();
  expect(JSON.stringify(pubWithUnreferenced.source)).toBe(JSON.stringify(pubClean.source));
  expect(second.f.session.retainedSource(pubWithUnreferenced.publicationId).seals.map(({path, sha256}) => ({path, sha256}))).toEqual(sealsClean);

  // Time-only pin is accepted on the clockless current-rig source, while a producer-frame reference pin or mixed pin is refused.
  const boundPackage = {...loadedClean, sourceHash: pubClean.source.sourceHash};
  const timedRow = structuredClone(markedFeedback.feedback[1]) as unknown as Feedback;
  timedRow.id = 'pin-timed';
  timedRow.target = {kind: 'rig', name: loadedClean.manifest.id};
  const ctx = timedRow.context as Record<string, any>;
  ctx.time = 5 / 12;
  ctx.animation = 'idle';
  ctx.comment.time = 5 / 12;
  ctx.comment.animation = 'idle';
  ctx.comment.sourceHash = pubClean.source.sourceHash;
  ctx.comment.modelHash = pubClean.source.model!.sha256;
  ctx.comment.bookmark.binding = {mode: 'single', sourceHash: pubClean.source.sourceHash, rigs: [pubClean.source.model!.sha256]};
  ctx.comment.bookmark.time = 5 / 12;
  ctx.comment.bookmark.animation = 'idle';
  const validatedTimed = validatePackageFeedback(parseFeedback(timedRow), boundPackage);
  expect(validatedTimed.frameStart).toBeNull();

  const forgedRefProducer = structuredClone(markedFeedback.feedback[0]) as unknown as Feedback;
  forgedRefProducer.target = {kind: 'rig', name: loadedClean.manifest.id};
  forgedRefProducer.frameStart = 5;
  forgedRefProducer.frameEnd = 5;
  const refCtx = forgedRefProducer.context as Record<string, any>;
  refCtx.time = 5 / 12;
  refCtx.frame = 5;
  refCtx.animation = 'idle';
  refCtx.interval = {frameStart: 5, frameEnd: 5, inclusive: true};
  refCtx.comment.viewport = 'reference';
  refCtx.comment.modelHash = null;
  refCtx.comment.referenceId = 'raster';
  refCtx.comment.referenceHash = loadedClean.referenceHashes!.raster;
  refCtx.comment.camera.space = 'image';
  refCtx.comment.camera.visible = {x: 0, y: 0, width: 100, height: 100};
  refCtx.comment.world = {x: 50, y: 50, width: 0, height: 0};
  refCtx.comment.time = 5 / 12;
  refCtx.comment.animation = 'idle';
  refCtx.comment.frame = {index: 5, basis: 'producer'};
  refCtx.comment.sourceHash = pubClean.source.sourceHash;
  refCtx.comment.bookmark.binding = {mode: 'single', sourceHash: pubClean.source.sourceHash, rigs: [pubClean.source.model!.sha256]};
  refCtx.comment.bookmark.time = 5 / 12;
  refCtx.comment.bookmark.animation = 'idle';
  refCtx.comment.bookmark.view.cameras = {rig: null, a: null, b: null, reference: refCtx.comment.camera};
  refCtx.comment.bookmark.selection.reference = 'raster';
  expect(() => validatePackageFeedback(parseFeedback(forgedRefProducer), boundPackage)).toThrow('COMMENT_FRAME_UNAVAILABLE');

  const page = await f.display(pubClean);
  const sent = await f.ports.commitUIAct(f.session.jobId, f.uiRequest({
    ...page,
    expectedGeneration: f.session.status().generation,
    submissionId: '1397-clockless-timed',
    kind: 'comments',
    value: {comments: feedbackContextComments([validatedTimed])},
  }));
  expect(sent).toMatchObject({ok: true, value: {schema: JOB_COMMENT_ONLY_ACT_SCHEMA, publicationId: pubClean.publicationId}});
  if (!sent.ok) throw new Error(sent.error.code);
  const act = host.parseCommentOnlyAct(sent.value);
  expect('frame' in (act.value.comments[0]!.context ?? {})).toBe(false);
  const anchor = act.value.comments[0]!.anchor as {frameStart: number | null; frameEnd: number | null; context?: Record<string, any>};
  expect(anchor.frameStart).toBeNull();
  expect(anchor.frameEnd).toBeNull();
  expect(anchor.context?.comment.frame).toBeNull();
  expect(anchor.context?.comment.timeBasis).toMatchObject({schema: 'rig-review-time-only/1', basis: 'seconds'});
});
