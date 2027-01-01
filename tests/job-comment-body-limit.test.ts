import {expect, test} from 'bun:test';
import {Database} from 'bun:sqlite';
import {join} from 'node:path';
import {readFile} from 'node:fs/promises';
import {jobFixture, growJobRigFixture, padSyntheticPng} from './helpers/job-api-fixture.ts';
import {rigStillInput} from './helpers/job-rig-still.ts';
import {syntheticPinnedFeedback} from './helpers/job-pinned-comments.ts';
import {jobHash, parseCommentOnlyAct, createJobHostPorts, jobBodyLimit} from '../src/job-api.ts';
import {jobCaptureBodyLimit} from '../src/job-contract.ts';
import {jobCropReferences, JobStore} from '../src/job-store.ts';
import {feedbackContextComments, feedbackItemComments} from '../src/stage-comment.ts';
import {jobWindowEvents} from '../web/job-session.ts';
import {useTemporaryReviewState} from './helpers/temporary-review-state.ts';
import {createJobFront} from '../src/job-front.ts';
import {PNG} from 'pngjs';
import {encodeBookmark} from '../web/inspection-persistence.ts';
import {registerCommentRoundTrips} from './job-comment-round-trips.ts';

useTemporaryReviewState();
for (const unavailable of [false, true]) test(`#790 close then consume reaches the act and closure with crop ${unavailable ? 'unavailable' : 'retained'}`, async () => {
  const f = await jobFixture({scratchParent: process.env.TMPDIR});
  const front = createJobFront({origin: f.origin, ports: f.ports, resource: async () => ''});
  try {
    const publication = await f.publish(), page = await f.display(publication);
    const feedback = syntheticPinnedFeedback({...publication.source, model: publication.source.model!}, 1);
    const payload = {...page, expectedGeneration: f.session.status().generation, submissionId: 'comment-pins',
      kind: 'comments' as const, value: {comments: feedbackContextComments(feedback)}};
    const saved = await f.ports.commitUIAct(f.session.jobId, f.uiRequest(payload));
    if (!saved.ok) throw new Error(saved.error.code);
    const grant = f.session.writerGrant().fetchCapability, hash = jobHash(JSON.stringify(saved.value));
    const close = await f.call({...f.base(), verb: 'close', expectedGeneration: f.session.status().generation,
      idempotencyKey: 'close-after-comment', reason: 'synthetic test complete'});
    expect((await close.json()).ok).toBe(true);
    const access = {jobId: f.session.jobId, base: f.origin + '/jobs/' + f.session.jobId, capability: f.credentials.ui,
      route: (path: string) => f.origin + `/jobs/${f.session.jobId}/` + path,
      headers: () => new Headers({'X-Review-Capability': f.credentials.ui})};
    const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {
      if (unavailable && String(url).includes('/comment-crops/')) return new Response(null, {status: 503});
      return front.fetch(new Request(url, init));
    }) as typeof fetch;
    const events = [];
    for await (const event of jobWindowEvents(access, null, new AbortController().signal, fetcher)) events.push(event);
    expect(events.map(event => event.type)).toEqual(['published', 'act', 'closed']);
    const act = events.find(event => event.type === 'act');
    if (!act || act.type !== 'act') throw new Error('missing act');
    if (unavailable) {
      const crop = (act.act as any).value.comments[0].anchor.context.comment.crop;
      expect(crop.png).toBeNull();
      expect(crop.unavailable).toBe('COMMENT_CROP_STATE_UNAVAILABLE: stored crop cannot be read');
      expect(jobHash(JSON.stringify(saved.value))).toBe(hash);
    } else expect(jobHash(JSON.stringify(act.act))).toBe(hash);
    const crop = (feedback[0]!.context as any).comment.crop;
    const url = access.route('comment-crops/' + crop.sha256 + '.png');
    expect(jobHash(Buffer.from(await (await front.fetch(new Request(url, {headers: access.headers()})))!.arrayBuffer()))).toBe(crop.sha256);
    expect((await front.fetch(new Request(url)))!.status).toBe(403);
    const foreignCrop = await front.fetch(new Request(url, {headers: {...Object.fromEntries(access.headers()),
      Origin: 'https://example.invalid'}}));
    expect(foreignCrop?.status).toBe(200);
    expect(jobHash(Buffer.from(await foreignCrop!.arrayBuffer()))).toBe(crop.sha256);
    const revoked = await (await f.call({...f.base(), verb: 'fetch-act', actId: saved.value.actId}, grant)).json();
    expect(revoked.error.code).toBe('JOB_CLOSED');
    const mutation = await f.ports.commitUIAct(f.session.jobId, f.uiRequest(payload));
    expect(mutation.ok).toBe(false);
    if (!mutation.ok) expect(mutation.error.code).toBe('JOB_CLOSED');
  } finally {front.stop(); await f.close();}
});

registerCommentRoundTrips();

for (const {label, limit, pins} of [
  {label: 'general comments at the ordinary limit', limit: jobBodyLimit, pins: 0},
  {label: 'pinned comments at the capture limit', limit: jobCaptureBodyLimit, pins: 12},
]) test(`#1350 one byte over ${label} returns 413 without persisting an act or crops`, async () => {
  const f = await jobFixture({scratchParent: process.env.TMPDIR});
  const refusals: unknown[] = [];
  const front = createJobFront({origin: f.origin, ports: f.ports, resource: async () => '',
    onRefusal: refusal => {refusals.push(refusal);}});
  const db = new Database(join(f.state, 'jobs.sqlite'), {readonly: true});
  try {
    const publication = await f.publish(), page = await f.display(publication);
    const comments = pins ? feedbackContextComments(syntheticPinnedFeedback({...publication.source, model: publication.source.model!}, pins))
      : [{text: 'A general comment without a crop'}];
    const payload = {...page, expectedGeneration: f.session.status().generation, submissionId: 'over-limit',
      kind: 'comments', value: {comments}};
    const json = JSON.stringify(payload);
    expect(Buffer.byteLength(json)).toBeLessThan(limit);
    // JSON whitespace makes the transport limit exact while preserving valid comments and PNGs.
    const body = json + ' '.repeat(limit + 1 - Buffer.byteLength(json));
    const requestBytes = Buffer.byteLength(body);
    const job = db.query<{document: string}, []>('SELECT document FROM jobs');
    const crops = db.query('SELECT count(*) AS n FROM job_comment_crops');
    const before = job.get()!.document;
    expect(JSON.parse(before).acts).toEqual({});
    const request = new Request(f.uiRequest(payload), {body});
    const response = (await front.fetch(request))!;
    const result = await response.json();
    expect(response.status).toBe(413);
    expect(result).toMatchObject({ok: false, error: {code: 'JOB_BODY_LIMIT'}});
    expect(refusals).toEqual([{code: 'JOB_BODY_LIMIT', route: '/jobs/:jobId/ui/acts', bytes: requestBytes, limit}]);
    expect(job.get()!.document).toBe(before);
    expect(crops.get()).toEqual({n: 0});
    console.log('COMMENT_REFUSAL_1350 ' + JSON.stringify({pins, requestBytes, limit, status: response.status,
      code: result.error.code, persistedActs: 0, persistedCrops: 0}));
  } finally {db.close(); front.stop(); await f.close();}
});

test('#790 a large legacy direction request with image feedback reaches the disabled-kind verdict gate', async () => {
  const f = await jobFixture({scratchParent: process.env.TMPDIR});
  try {
    const {input, publication} = await rigStillInput(f);
    const feedback = syntheticPinnedFeedback({...publication.source, model: publication.source.model!}, 12);
    const {capture: _capture, ...withoutCapture} = input;
    const submission = {...withoutCapture, value: {stage: 'direction-review', verdict: 'changes-requested', words: '', feedback}};
    expect(Buffer.byteLength(JSON.stringify(submission))).toBeGreaterThan(1024 * 1024);
    const before = f.session.status();
    expect(await f.ports.commitUIAct(f.session.jobId, f.uiRequest(submission)))
      .toMatchObject({ok: false, error: {code: 'JOB_ACT_KIND_DISABLED'}});
    expect(f.session.status()).toEqual(before);
  } finally {await f.close();}
});

test('#790 crop storage preserves literal marker-shaped data and rolls blobs back with refused state', async () => {
  const f = await jobFixture({scratchParent: process.env.TMPDIR});
  const store = new JobStore<Record<string, unknown>>(join(f.scratch, 'crop-store'));
  try {
    const row = syntheticPinnedFeedback({sourceHash: 'a'.repeat(64), package: {id: 'synthetic'},
      model: {sha256: 'b'.repeat(64)}}, 1)[0]!;
    const crop = (row.context as unknown as {comment: {crop: Record<string, unknown>}}).comment.crop;
    const opened = store.open('synthetic', () => ({}));
    expect(() => store.update(opened.jobId, null, () => ({data: {crop, invalid: undefined}}))).toThrow('JOB_STORAGE_FAILED');
    const db = new Database(join(f.scratch, 'crop-store/jobs.sqlite'), {readonly: true});
    try {expect(db.query('SELECT count(*) AS n FROM job_comment_crops').get()).toEqual({n: 0});}
    finally {db.close();}
    const data = {crop, literal: {...crop, png: 'job-crop:' + crop.sha256}};
    store.update(opened.jobId, null, () => ({data}));
    expect(store.get(opened.jobId).data).toEqual(data);
  } finally {store.close(); await f.close();}
});


/** Legal ancillary padding makes the server-side encoded crop ceiling exact; no browser raster claim. */
function singleRegionPng(length: number): Buffer {
  const image = new PNG({width: 192, height: 193});
  let seed = 791;
  for (let i = 0; i < image.data.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    image.data[i] = i % 4 === 3 ? 255 : seed >>> 24;
  }
  return padSyntheticPng(PNG.sync.write(image), length);
}

// The already-written large-region regression retained when the broader measurement was withdrawn.
for (const scenario of [
  {pane: 'rig', text: 1, slots: 24, cropBytes: 149982},
  {pane: 'reference', text: 1, slots: 0, cropBytes: 149982},
  {pane: 'rig', text: 1000, slots: 24, cropBytes: 149982},
  {pane: 'reference', text: 1000, slots: 0, cropBytes: 149982},
] as const) test(`#790 single-region ${scenario.pane} text=${scenario.text} slots=${scenario.slots} crop=${scenario.cropBytes}`, async () => {
  const f = await jobFixture({scratchParent: process.env.TMPDIR});
  let front: ReturnType<typeof createJobFront> | undefined;
  let receivedHash = 'not-received';
  const server = Bun.serve({hostname: '127.0.0.1', port: 0, fetch: async request => {
    receivedHash = new URL(request.url).hash;
    return await front?.fetch(request) ?? new Response(null, {status: 404});
  }});
  const origin = server.url.origin;
  front = createJobFront({origin, ports: createJobHostPorts(f.session, origin), resource: async () => ''});
  try {
    await growJobRigFixture(f, 32, 32);
    const publication = await f.publish(), page = await f.display(publication);
    const [feedback] = syntheticPinnedFeedback({...publication.source, model: publication.source.model!}, 1);
    const row = feedback!, context = row.context as any, mark = context.comment;
    row.summary = '한'.repeat(scenario.text);
    mark.viewport = scenario.pane; mark.time = context.time = 0; mark.animation = context.animation = 'idle';
    mark.frame.index = context.frame = row.frameStart = row.frameEnd = 0;
    context.interval = {frameStart: 0, frameEnd: 0, inclusive: true};
    mark.screen = {x: 12, y: 12, width: 743, height: 746};
    mark.world = {x: -370, y: -370, width: 743 / .84, height: 746 / .84};
    mark.camera = {space: scenario.pane === 'rig' ? 'world' : 'image', center: {x: 0, y: 0}, zoom: .84,
      viewport: {width: 767, height: 770}, visible: {x: -383.5 / .84, y: -385 / .84, width: 767 / .84, height: 770 / .84}};
    const model = JSON.parse(await readFile(join(f.root, 'out/skeleton.model.json'), 'utf8'));
    mark.slots = scenario.pane === 'rig' ? model.slots.map((slot: {name: string}, i: number) =>
      ({slot: slot.name, z: model.slots.length - i - 1})) : [];
    if (mark.slots.length) row.target = {kind: 'slot', name: mark.slots[0].slot};
    mark.referenceId = 'original-painting'; mark.referenceHash = jobHash(await readFile(join(f.root, 'out/painting.png')));
    const bookmark = mark.bookmark;
    bookmark.time = 0; bookmark.animation = 'idle'; bookmark.view.activeCamera = scenario.pane;
    bookmark.view.cameras.rig = {...mark.camera, space: 'world'};
    bookmark.view.cameras.reference = {...mark.camera, space: 'image'};
    bookmark.selection = {inspector: 'playback', workspace: 'motion', mode: 'animate', view: scenario.pane,
      checkpoint: 'step-one', reference: 'original-painting', person: 'synthetic-owner', axis: {id: 'turn', value: .84}};
    let link = '', distance = Infinity;
    for (let length = 0; length <= 256; length++) {
      bookmark.selection.partSet = 's'.repeat(length);
      const candidate = encodeBookmark(bookmark);
      if (Math.abs(candidate.length - 2300) < distance) {link = candidate; distance = Math.abs(candidate.length - 2300);}
    }
    // Restore exactly the state represented by the selected ~2.3 KiB link.
    const binary = atob(link.slice(8).replaceAll('-', '+').replaceAll('_', '/'));
    mark.bookmark = JSON.parse(new TextDecoder().decode(Uint8Array.from(binary, c => c.charCodeAt(0))));
    const cropBytes = singleRegionPng(scenario.cropBytes), cropSha = jobHash(cropBytes);
    mark.crop = {path: `comment-crops/${cropSha}.png`, sha256: cropSha, png: 'data:image/png;base64,' + cropBytes.toString('base64'), width: 192, height: 193};
    const payload = {...page, expectedGeneration: f.session.status().generation, submissionId: 'single-region',
      kind: 'comments', value: {comments: feedbackContextComments([row])}};
    expect(Buffer.byteLength(JSON.stringify(payload))).toBeLessThan(jobBodyLimit);
    const response = await fetch(origin + `/jobs/${f.session.jobId}/ui/acts` + link, {method: 'POST',
      headers: {'Content-Type': 'application/json', Origin: origin, 'X-Review-Capability': f.credentials.ui}, body: JSON.stringify(payload)});
    const result = await response.json();
    expect(response.status).toBe(200);
    {
      expect(result.ok).toBe(true);
      const act = parseCommentOnlyAct(result.value);
      const [{context, ...comment}] = act.value.comments;
      expect([comment]).toEqual(feedbackItemComments([row]));
      expect(context).toMatchObject({mode: 'animate', tab: 'playback', region: mark.world,
        camera: mark.camera, frame: mark.frame});
      expect(JSON.parse(f.session.readActExport(result.value.actId, false).toString())).toEqual(result.value);
      expect(act).not.toHaveProperty('still');
    }
    expect(receivedHash).toBe('');
    expect(Object.hasOwn(mark, 'nativeCrop')).toBe(false);
    console.log('SINGLE_COMMENT_790 ' + JSON.stringify({runtime: 'candidate', pane: scenario.pane,
      commentCount: 1, slots: mark.slots.length, slotNameUnits: mark.slots[0]?.slot.length ?? 0, textUnits: row.summary.length,
      textBytes: Buffer.byteLength(row.summary), ratio: 2, paneCSS: [767, 770],
      cropPngBytes: cropBytes.length,
      cropChars: mark.crop.png.length, cropPixels: [192, 193], nativeCrop: 'absent', nativeCropBytes: 0,
      requestBytes: Buffer.byteLength(JSON.stringify(payload)), browserEventBytes: result.ok ? Buffer.byteLength(jobCropReferences({type: 'act', act: result.value, cursor: f.session.status().cursor, jobId: f.session.jobId, generation: f.session.status().generation})) : null,
      bookmarkBytes: Buffer.byteLength(JSON.stringify(mark.bookmark)), linkChars: link.length,
      slotsBytes: Buffer.byteLength(JSON.stringify(mark.slots)), selectionBytes: Buffer.byteLength(JSON.stringify(mark.bookmark.selection)),
      viewBytes: Buffer.byteLength(JSON.stringify(mark.bookmark.view)), contextBytesWithoutComment: Buffer.byteLength(JSON.stringify({...context, comment: undefined})),
      sourceBytes: result.ok ? Buffer.byteLength(JSON.stringify(result.value.source)) : null,
      status: response.status, code: result.error?.code ?? null}));
  } finally {front!.stop(); await server.stop(true); await f.close();}
});
