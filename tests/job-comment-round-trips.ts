import {expect, test} from 'bun:test';
import {Database} from 'bun:sqlite';
import {join} from 'node:path';
import {readFile, writeFile} from 'node:fs/promises';
import {jobFixture, syntheticJobParts, growJobRigFixture} from './helpers/job-api-fixture.ts';
import {syntheticPinnedFeedback} from './helpers/job-pinned-comments.ts';
import {jobHash, parseCommentOnlyAct, jobBodyLimit} from '../src/job-api.ts';
import {jobCaptureBodyLimit, jobRawActMediaType} from '../src/job-contract.ts';
import {jobCropReferences} from '../src/job-store.ts';
import {feedbackContextComments, feedbackItemComments, region, unprojectMark, type StageComment} from '../src/stage-comment.ts';
import {partsIssueComments} from '../src/parts-comment.ts';
import {jobCommand} from '../src/job-cli.ts';
import {jobWindowEvents} from '../web/job-session.ts';
import {loadPartsView} from '../src/parts-view.ts';
import {preparePartsComment} from '../src/parts-comment-crops.ts';
import {JobSession} from '../src/job-session.ts';
import {createJobFront} from '../src/job-front.ts';
import {PNG} from 'pngjs';
import {parseBookmark} from '../web/inspection-persistence.ts';

// Candidate-labelled sizing uses the existing synthetic rig fixture and its 1920 × 1080
// painting as a take raster proxy. Sample it at DPR 2 without rendering a browser frame.
function takeSizedPinnedFeedback(source: Parameters<typeof syntheticPinnedFeedback>[0], take: Buffer, count: number) {
  const ratio = 2, padding = 24, markSize = 48;
  const raster = PNG.sync.read(take);
  const viewport = {width: raster.width / ratio, height: raster.height / ratio};
  return syntheticPinnedFeedback(source, count).map((row, i) => {
    const mark = (row.context as unknown as {comment: StageComment}).comment;
    const reference = mark.viewport === 'reference';
    mark.camera = reference
      ? {space: 'image', center: {x: raster.width / 2, y: raster.height / 2}, zoom: 1 / ratio, viewport,
        visible: {x: 0, y: 0, width: raster.width, height: raster.height}}
      : {space: 'world', center: {x: 0, y: 0}, zoom: 1, viewport,
        visible: {x: -viewport.width / 2, y: -viewport.height / 2, ...viewport}};
    const x = 64 + i % 4 * 160, y = 64 + Math.floor(i / 4) * 144;
    mark.screen = {x, y, width: markSize, height: markSize};
    mark.world = region(unprojectMark(mark.screen, mark.camera), unprojectMark({x: x + markSize, y: y + markSize}, mark.camera));
    mark.referenceId = reference ? 'original-painting' : null;
    mark.referenceHash = reference ? jobHash(take) : null;
    const bookmark = parseBookmark(mark.bookmark);
    bookmark.view.activeCamera = reference ? 'reference' : 'rig';
    bookmark.view.cameras[bookmark.view.activeCamera] = mark.camera;
    bookmark.selection.reference = mark.referenceId;
    mark.bookmark = bookmark;

    const size = (markSize + 2 * padding) * ratio;
    const crop = new PNG({width: size, height: size});
    const left = (x - padding) * ratio, top = (y - padding) * ratio;
    for (let row = 0; row < size; row++) {
      const start = ((top + row) * raster.width + left) * 4;
      raster.data.copy(crop.data, row * size * 4, start, start + size * 4);
    }
    const png = PNG.sync.write(crop), sha256 = jobHash(png);
    mark.crop = {path: `comment-crops/${sha256}.png`, sha256, png: 'data:image/png;base64,' + png.toString('base64'),
      width: crop.width, height: crop.height};
    return row;
  });
}

export function registerCommentRoundTrips() {
for (const count of [1, 3, 6, 12]) test(`#1350 candidate-labelled DPR 2 ${count}-pin comments preserve exact full acts through every consumer`, async () => {
  const f = await jobFixture({scratchParent: process.env.TMPDIR});
  const front = createJobFront({origin: f.origin, ports: f.ports, resource: async () => ''});
  try {
    const takeWidth = 1920, takeHeight = 1080;
    const {bytes: take, slots} = await growJobRigFixture(f, takeWidth, takeHeight);
    const publication = await f.publish(), page = await f.display(publication);
    if (!publication.source.model) throw new Error('synthetic model missing');
    const feedback = takeSizedPinnedFeedback({...publication.source, model: publication.source.model}, take, count);
    const payload = {...page, expectedGeneration: f.session.status().generation, submissionId: 'comment-pins',
      kind: 'comments' as const, value: {comments: feedbackContextComments(feedback)}};
    const requestBytes = Buffer.byteLength(JSON.stringify(payload));
    expect(requestBytes > jobBodyLimit).toBe(count > 1);
    expect(requestBytes).toBeLessThanOrEqual(jobCaptureBodyLimit);
    const response = (await front.fetch(f.uiRequest(payload)))!;
    const saved = await response.json();
    console.log('COMMENT_ADMISSION_1350 ' + JSON.stringify({fixture: 'candidate-labelled', takePixels: [takeWidth, takeHeight],
      takePngBytes: take.length, slots, dpr: 2, cropPixels: [192, 192], count, requestBytes,
      status: response.status, code: saved.error?.code ?? null}));
    expect(response.status).toBe(200);
    expect(saved.ok).toBe(true);
    const stored = saved.value;
    const act = parseCommentOnlyAct(stored), raw = JSON.stringify(stored), hash = jobHash(raw);
    expect(act.value.comments.map(({context, ...comment}) => {
      expect(context).not.toHaveProperty('subject');
      return comment;
    })).toEqual(feedbackItemComments(feedback));
    const fetched = await (await f.call({...f.base(), verb: 'fetch-act', actId: act.actId},
      f.session.writerGrant().fetchCapability)).json();
    expect(jobHash(JSON.stringify(fetched.value))).toBe(hash);
    expect(jobHash(f.session.readActExport(act.actId, false))).toBe(hash);
    const nextResponse = await f.call({...f.base(), verb: 'next', after: null, waitMs: 0});
    const nextText = await nextResponse.text(), next = JSON.parse(nextText);
    const event = next.value.events.find((event: {type: string}) => event.type === 'act');
    expect(jobHash(JSON.stringify(event.act))).toBe(hash);
    const nextOutput: string[] = [];
    await jobCommand(['next', f.origin + '/jobs/' + f.session.jobId, '--wait-ms', '0'], {
      agentCapability: f.credentials.agent, write: text => {nextOutput.push(text);},
      fetch: (async (url: string | URL | Request, init?: RequestInit) => f.ports.handleJobApi(new Request(url, init))) as typeof fetch,
    });
    expect(jobHash(JSON.stringify(JSON.parse(nextOutput[0]!).value.events.find((entry: {type: string}) => entry.type === 'act').act))).toBe(hash);

    const rawRequest = new Request(f.origin + `/jobs/${f.session.jobId}/api`, {method: 'POST',
      headers: {'Content-Type': 'application/json', Accept: jobRawActMediaType,
        Authorization: 'Bearer ' + f.session.writerGrant().fetchCapability},
      body: JSON.stringify({...f.base(), verb: 'fetch-act', actId: act.actId})});
    expect(jobHash(await (await f.ports.handleJobApi(rawRequest)).text())).toBe(hash);
    const state = f.session.attestation().stateDir;
    const db = new Database(join(state, 'jobs.sqlite'), {readonly: true});
    let storedEventBytes: number;
    try {
      expect(db.query('SELECT count(*) AS n FROM job_comment_crops').get()).toEqual({n: count});
      const document = db.query<{document: string}, []>('SELECT document FROM jobs').get()!.document;
      expect(document).not.toContain('data:image/png;base64,');
      expect(document).toContain('job-crop:');
      const storedEvent = JSON.parse(document).events.find((entry: {type: string}) => entry.type === 'act');
      expect(storedEvent).toMatchObject({cursor: event.cursor, act: {actId: act.actId}});
      const { _jobCommentCrops: references, ...referencedEvent } = JSON.parse(jobCropReferences(event));
      expect(references).toHaveLength(count);
      expect(storedEvent).toEqual(referencedEvent);
      storedEventBytes = Buffer.byteLength(JSON.stringify(storedEvent));
    } finally {db.close();}
    const stream = jobCropReferences(event) + '\n';
    const crop = (feedback[0]!.context as unknown as {comment: {crop: {png: string; sha256: string}}}).comment.crop;
    const access = {jobId: f.session.jobId, base: f.origin + '/jobs/' + f.session.jobId, capability: f.credentials.ui, route: (path: string) => f.origin + `/jobs/${f.session.jobId}/` + path,
      headers: () => new Headers({'X-Review-Capability': f.credentials.ui})};
    const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).endsWith('/events')) return new Response(stream);
      return front.fetch(new Request(url, init));
    }) as typeof fetch;
    for await (const restored of jobWindowEvents(access, null, new AbortController().signal, fetcher)) {
      expect(restored.type).toBe('act');
      expect(jobHash(JSON.stringify((restored as typeof event).act))).toBe(hash);
    }
    if (count === 12) {
      const url = access.route('comment-crops/' + crop.sha256 + '.png');
      expect((await front.fetch(new Request(url)))!.status).toBe(403);
      const foreignCrop = await front.fetch(new Request(url, {headers: {...Object.fromEntries(access.headers()),
        Origin: 'https://example.invalid'}}));
      expect(foreignCrop?.status).toBe(200);
      expect(jobHash(Buffer.from(await foreignCrop!.arrayBuffer()))).toBe(crop.sha256);
      const unknown = await front.fetch(new Request(access.route('comment-crops/' + '0'.repeat(64) + '.png'),
        {headers: access.headers()}));
      expect(unknown!.status).toBe(409);
    }
    const replay = (await front.fetch(f.uiRequest(payload)))!;
    expect(replay.status).toBe(200);
    expect((await replay.json()).value).toEqual(stored);
    const chunks: Uint8Array[] = [];
    await jobCommand(['fetch-act', f.origin + '/jobs/' + f.session.jobId, '--act', act.actId], {
      consumerCapability: f.session.writerGrant().fetchCapability,
      fetch: (async (url: string | URL | Request, init?: RequestInit) => f.ports.handleJobApi(new Request(url, init))) as typeof fetch,
      writeBytes(bytes) {chunks.push(bytes.slice()); return bytes.length;},
    });
    expect(jobHash(Buffer.concat(chunks))).toBe(hash);
    const reopened = new JobSession({root: f.root, stateDir: f.state, fingerprint: 'f'.repeat(64),
      reviewer: {id: 'declared-owner', role: 'owner'}});
    try {expect(jobHash(reopened.readActExport(act.actId, false))).toBe(hash);}
    finally {reopened.dispose();}
    console.log('COMMENT_STORAGE_1350 ' + JSON.stringify({count, requestBytes, storedEventBytes,
      actBytes: Buffer.byteLength(raw), hydratedEventBytes: Buffer.byteLength(JSON.stringify(event)),
      nextResponseBytes: Buffer.byteLength(nextText), nextCLIBytes: Buffer.byteLength(nextOutput[0]!),
      rawCLIBytes: Buffer.concat(chunks).length, browserEventBytes: Buffer.byteLength(stream), inlineCropChars: crop.png.length,
      hash, readers: ['fetch-act', 'export', 'next', 'raw', 'cli', 'browser-hydrated']}));
  } finally {front.stop(); await f.close();}
}, 20_000);

for (const count of [1, 6, 12]) test(`#790 ${count} pointed Parts comments respect the request limit and round-trip through readers`, async () => {
  const f = await jobFixture({scratchParent: process.env.TMPDIR});
  const front = createJobFront({origin: f.origin, ports: f.ports, resource: async () => ''});
  try {
    const parts = await syntheticJobParts(f, {project: true, painting: true});
    await writeFile(join(f.root, 'out/parts.json'), JSON.stringify({rig_size: [30, 20], parts: [
      {name: 'body', x: 0, y: 0, w: 20, h: 20}, {name: 'head', x: 10, y: 0, w: 20, h: 20}]}));
    parts.manifest.sha256 = jobHash(await readFile(join(f.root, 'out/parts.json')));
    f.setContext({...f.getContext(), parts});
    const publication = await f.publish();
    const page = await f.display(publication), retained = f.session.retainedSource(publication.publicationId);
    const pkg = await loadPartsView(join(retained.snapshotRoot, 'out'));
    const crop = (syntheticPinnedFeedback({sourceHash: publication.source.sourceHash,
      package: publication.source.package, model: {sha256: 'a'.repeat(64)}}, 1)[0]!.context as unknown as
      {comment: {crop: {path: string; sha256: string; png: string; width: number; height: number}}}).comment.crop;
    const prepared = await preparePartsComment(pkg, {schema: 'rig-review-parts-comment/2', id: 'assembled-0',
      summary: 'Synthetic overlap', parts: ['body', 'head'].map(name => ({name,
        imageHash: parts.images.find(image => image.path === `parts/${name}.png`)!.sha256})),
      sourceHash: publication.source.sourceHash, rigRegion: {x: 1, y: 2, width: 3, height: 4}, imageRegion: null,
      view: {mode: 'assembled', cameraSync: false, referenceCamera: null,
        camera: {zoom: 1, center: {x: 10, y: 10}, viewport: {width: 100, height: 100}},
        background: 'checker', alpha: false, footprints: true, mesh: false}, crop, nativeCrop: null},
      false, {sourceHash: publication.source.sourceHash});
    const issues = Array.from({length: count}, (_, i) => ({...structuredClone(prepared), id: 'assembled-' + i}));
    const payload = {...page, expectedGeneration: f.session.status().generation, submissionId: 'parts-pins',
      kind: 'comments' as const, value: {comments: partsIssueComments(issues)}};
    const requestBytes = Buffer.byteLength(JSON.stringify(payload));
    expect(requestBytes > jobBodyLimit).toBe(count > 1);
    expect(requestBytes).toBeLessThanOrEqual(jobCaptureBodyLimit);
    const response = (await front.fetch(f.uiRequest(payload)))!;
    const saved = await response.json();
    console.log('PARTS_COMMENT_ADMISSION_1350 ' + JSON.stringify({count, requestBytes, status: response.status,
      code: saved.error?.code ?? null}));
    expect(response.status).toBe(200);
    expect(saved.ok).toBe(true);
    const act = parseCommentOnlyAct(saved.value);
    const raw = JSON.stringify(act), hash = jobHash(raw);
    expect(act.value.comments).toEqual(payload.value.comments);
    expect(jobHash(f.session.readActExport(act.actId, false))).toBe(hash);
    const fetched = await (await f.call({...f.base(), verb: 'fetch-act', actId: act.actId},
      f.session.writerGrant().fetchCapability)).json();
    // jscpd:ignore-start -- multi-consumer act-hash assertions mirror #1350 rig-comment consumer sweep for parts comments
    expect(jobHash(JSON.stringify(fetched.value))).toBe(hash);
    const nextResponse = await f.call({...f.base(), verb: 'next', after: null, waitMs: 0});
    const nextText = await nextResponse.text(), next = JSON.parse(nextText);
    const event = next.value.events.find((event: {type: string}) => event.type === 'act');
    expect(jobHash(JSON.stringify(event.act))).toBe(hash);
    const nextOutput: string[] = [];
    await jobCommand(['next', f.origin + '/jobs/' + f.session.jobId, '--wait-ms', '0'], {
      agentCapability: f.credentials.agent, write: text => {nextOutput.push(text);},
      fetch: (async (url: string | URL | Request, init?: RequestInit) => f.ports.handleJobApi(new Request(url, init))) as typeof fetch,
    });
    expect(jobHash(JSON.stringify(JSON.parse(nextOutput[0]!).value.events.find((entry: {type: string}) => entry.type === 'act').act))).toBe(hash);
    // jscpd:ignore-end

    const chunks: Uint8Array[] = [];
    await jobCommand(['fetch-act', f.origin + '/jobs/' + f.session.jobId, '--act', act.actId], {
      consumerCapability: f.session.writerGrant().fetchCapability,
      fetch: (async (url: string | URL | Request, init?: RequestInit) => f.ports.handleJobApi(new Request(url, init))) as typeof fetch,
      writeBytes(bytes) {chunks.push(bytes.slice()); return bytes.length;},
    });
    expect(jobHash(Buffer.concat(chunks))).toBe(hash);
    const db = new Database(join(f.state, 'jobs.sqlite'), {readonly: true});
    try {expect(db.query('SELECT count(*) AS n FROM job_comment_crops').get()).toEqual({n: 1});}
    finally {db.close();}
    console.log(JSON.stringify({kind: act.kind, count, requestBytes,
      actBytes: Buffer.byteLength(raw), eventBytes: Buffer.byteLength(JSON.stringify(event)),
      nextResponseBytes: Buffer.byteLength(nextText), nextCLIBytes: Buffer.byteLength(nextOutput[0]!),
      rawCLIBytes: Buffer.concat(chunks).length, browserEventBytes: Buffer.byteLength(jobCropReferences(event)),
      hash}));
  } finally {front.stop(); await f.close();}
});
}
