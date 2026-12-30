import { expect, test } from 'bun:test';
import { readFile, symlink, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SCENE_CAMERA_REPORT_MAX_BYTES } from '@rig-c/play/composed-take';
import { jobHash } from '../src/job-api.ts';
import { retainedPublicationRoutes } from '../src/job-front.ts';
import { sourceFixtures } from './helpers/job-source-fixtures.ts';

const { fixture } = sourceFixtures();

test.each([1, 2])('#1316 a /%i report must be admitted before publication and is served from the retained seal', async (version) => {
  const f = await fixture();
  const manifestPath = join(f.root, 'out/review.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  const path = 'producer-scene.json';
  const report: Record<string, unknown> = {spec: `spine-parts-scene-report/${version}`};
  let writeTake: ((loop: boolean) => Promise<void>) | undefined;
  if (version === 2) {
    const modelPath = join(f.root, 'out', manifest.model);
    const model = JSON.parse(await readFile(modelPath, 'utf8'));
    model.animations[0].name = 'idle';
    model.editorOrder.animations[model.editorOrder.animations.indexOf('inspect')] = 'idle';
    const modelBytes = JSON.stringify(model) + '\n';
    const sha256 = jobHash(modelBytes);
    await writeFile(modelPath, modelBytes);
    const {width, height} = model.stage;
    report.canvas = {width, height};
    report.camera = {backdrop: 'synthetic', fps: 12, model_sha256: sha256,
      coverage: {status: 'PASS', max_edge_overrun_px: 0, nonopaque_source_texels: 0, nonopaque_output_pixels: 0},
      tracks: {idle: {duration: 1, compiled_duration: 1, loop: true,
        keys: [{t: 0, pan: [0, 0], zoom: 1}, {t: 1, pan: [0, 0], zoom: 1}], frames: []}}};
    manifest.direction = 'direction.json';
    writeTake = loop => writeFile(join(f.root, 'out', manifest.direction), JSON.stringify({
      schema: 'rig-create/direction@3', rig: {version: 1}, model: {path: manifest.model, sha256}, take: {duration: 1, loop},
    }));
    await writeTake(false);
  }
  const bytes = JSON.stringify(report) + '\n';
  const sceneReport = {path, sha256: jobHash(bytes)};
  await writeFile(manifestPath, JSON.stringify({...manifest, sceneReport}));
  const missing = await (await f.call(await f.publishRequest())).json();
  expect(missing).toMatchObject({ok: false, generation: 0, error: {code: 'SCENE_REQUIRED'}});

  const liveReport = join(f.root, 'out', path);
  const alternate = 'alternate-scene.json';
  await writeFile(join(f.root, 'out', alternate), bytes);
  await symlink(alternate, liveReport);
  const linked = await (await f.call(await f.publishRequest())).json();
  expect(linked).toMatchObject({ok: false, generation: 0, error: {code: 'SCENE_SOURCE_MISMATCH'}});
  await unlink(liveReport);
  if (version === 1) {
    const oversized = Buffer.alloc(SCENE_CAMERA_REPORT_MAX_BYTES + 1, ' ');
    oversized.write(bytes);
    await writeFile(liveReport, oversized);
    await writeFile(manifestPath, JSON.stringify({...manifest, sceneReport: {path, sha256: jobHash(oversized)}}));
    const refusal = await (await f.call(await f.publishRequest())).json();
    expect(refusal).toMatchObject({ok: false, generation: 0, error: {code: 'SCENE_CAMERA_REPORT_TOO_LARGE'}});
    await writeFile(manifestPath, JSON.stringify({...manifest, sceneReport}));
  }
  await writeFile(liveReport, bytes);
  if (writeTake) {
    const mismatch = await (await f.call(await f.publishRequest())).json();
    expect(mismatch).toMatchObject({ok: false, generation: 0, error: {code: 'DIRECTION_TAKE_MISMATCH'}});
    await writeTake(true);
  }
  const publication = await f.publish();
  const retained = f.session.retainedSource(publication.publicationId);
  expect(retained.seals).toContainEqual({path: 'out/' + path, sha256: sceneReport.sha256});
  await writeFile(liveReport, 'changed after publication');
  await writeFile(join(retained.snapshotRoot, 'out/undeclared-scene.json'), bytes);
  const route = retainedPublicationRoutes(f.session);
  const fetch = (asset: string) => route(f.session.jobId, publication.publicationId, publication.instanceKey,
    asset, new Request(f.origin + '/' + asset));
  const metadata = await fetch('api/review');
  expect((await metadata.json()).manifest.sceneReport).toEqual(sceneReport);
  const reportResponse = await fetch('assets/' + path);
  expect(reportResponse.status).toBe(200);
  expect(await reportResponse.text()).toBe(bytes);
  expect((await fetch('assets/undeclared-scene.json')).status).toBe(404);
});
