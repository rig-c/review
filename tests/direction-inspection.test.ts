import {controllerSource} from './helpers/rig-controller-source.ts';
import { expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { cp, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadReview, parseManifest } from '../src/manifest.ts';
import { assertReviewUnchanged } from '../src/reference.ts';
import { startServer } from '../src/server.ts';
import { freshSession } from '../src/session.ts';
import { verifyCompiledModel } from '../src/strip-render.ts';
import { directionRows, directionSummary } from '../web/direction-panel.ts';
import { formatSeconds } from '../web/animation-inspection.ts';
import { t, tr } from '../web/i18n.ts';
import { frameAtTime, lastFrame as lastProducerFrame } from '../src/frame-clock.ts';
import { formatTurnValue, TurnState } from '../src/turn-pad.ts';

const fixture = 'tests/fixtures/direction-inspection';
const expected = {
  'derived/review/v1/out/check/build/skeleton.model.json': '63190ec6746bafbc73847fa6c6905b5811cc0adb41897dfed923fe802e4dc261',
  'derived/review/v1/out/check/build/rectangle.png': '6030af0b8c57d0f6f3a25cf417b7d4fb3b442c1e0a4f441e4918623db571e511',
  'evidence/direction/v2.json': '9bec50f753d4790ee0d9dde824a612126ed37e7b0e63d393505ac836118c50a4',
};

const fractionalTake = { duration: 10 / 3, loop: false };
async function frameTransportRenderer() {
  const main = controllerSource('playback-screen');
  const inspector = await Bun.file(new URL('../web/inspector-transport.ts', import.meta.url)).text();
  const start = main.indexOf('function renderFrameTransport(): void {');
  const end = main.indexOf('function activeTransportClock()', start);
  const ownerStart = inspector.indexOf('export function renderRigFrameTransport(');
  const ownerEnd = inspector.indexOf('export function createRigSound(', ownerStart);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);
  expect(ownerStart).toBeGreaterThanOrEqual(0);
  expect(ownerEnd).toBeGreaterThan(ownerStart);
  const code = new Bun.Transpiler({loader:'ts'}).transformSync(inspector.slice(ownerStart, ownerEnd).replace('export function','function') + main.slice(start, end));
  return new Function('scope', `with (scope) { ${code} renderFrameTransport(); }`);
}

for (const { language, summary, composed, label } of [
  { language: 'en', summary: 'Direction · 3.3333 s · once · fixed camera', composed: 'Direction · 3.3333 s · once', label: 'Take · 3.3333 s' },
  { language: 'ko', summary: '연출 · 3.3333초 · 한 번 · 카메라 고정', composed: '연출 · 3.3333초 · 한 번', label: '테이크 · 3.3333초' },
] as const) {
  test(`#1200 formats the direction summary in ${language}`, () => {
    expect(directionSummary({ take: fractionalTake, camera: 'fixed' }, language)).toBe(summary);
  });

  test(`#1200 formats the composed direction summary in ${language}`, () => {
    expect(directionSummary({ take: fractionalTake, camera: 'composed' }, language)).toBe(composed);
  });

  test(`#1200 formats the direction take label in ${language}`, async () => {
    const render = await frameTransportRenderer();
    const labels = new Map<string, string>();
    render({
      player: null, animation: '',
      host: { direction: true },
      data: { direction: { take: fractionalTake } },
      time: 0,
      formatSeconds,
      activeTransportClock: () => null,
      lastProducerFrame: () => null,
      frameAtTime: () => null,
      el: () => ({ hidden: false }),
      input: () => ({ hidden: false }),
      text: (id: string, value: string) => labels.set(id, tr(value, language)),
    });
    expect(labels.get('rig-label')).toBe(label);
  });
}

test('#1200 formats the frame0 label while mapping the original clock', async () => {
  const render = await frameTransportRenderer();
  const clock = { kind: 'uniform', fps: 24, frame0: 10 / 3, frameCount: 25 } as const;
  const labels = new Map<string, string>();
  const getField = () => ({ hidden: false, disabled: false, max: '', value: '' });
  render({
    host: null, player: null, animation: '', time: clock.frame0, data: {report:null},
    rigPaneLabel: () => '',
    formatSeconds,
    activeTransportClock: () => ({ clock }),
    lastProducerFrame,
    frameAtTime,
    el: getField,
    input: getField,
    document: { activeElement: null },
    text: (id: string, value: string) => labels.set(id, value),
  });
  expect(labels.get('frame-label')).toBe('F0 / 24');
  expect(labels.get('frame-clock-label')).toBe('24 fps · frame0 3.3333 s');
});

test('pinned Create output loads in published Play and reports only its actual direction capabilities', async () => {
  const pkg = await loadReview(fixture);
  await verifyCompiledModel(pkg.root, pkg.manifest.model, 'turn');
  expect(pkg.feedbackCatalog.turnDials?.map(d => d.axis)).toEqual(['yaw']);
  const rig = pkg.reviewedSource.rig!;
  expect(rig.sha256).toBe(expected['derived/review/v1/out/check/build/skeleton.model.json']);
  expect(pkg.direction?.camera.keys.map(k => k.time)).toEqual([0, 4]);
  expect(pkg.direction?.camera.keys[1]?.box).toEqual({ x: -18, y: 4, width: 36, height: 72 });
  const view = {
    model: { ...rig, inspected: true }, revision: pkg.manifest.revision, sourceHash: pkg.sourceHash,
    runtime: pkg.reviewedSource.runtimeVersion, dials: pkg.feedbackCatalog.turnDials!, sets: [], authored: pkg.direction,
  };
  const rows = directionRows(view);
  for (const lang of ['en', 'ko'] as const) {
    const labels = rows.map(row => t(row.key, row.values, lang));
    expect(labels.join('\n')).toContain('yaw');
    expect(labels.join('\n')).toContain(rig.sha256);
    expect(labels.join('\n')).toContain(pkg.direction!.file.sha256);
    for (const code of ['DEPTH_UNAVAILABLE', 'SETS_UNAVAILABLE', 'CAMERA_PLAYBACK_UNAVAILABLE', 'CAMERA_APPLY_UNSUPPORTED'])
      expect(labels.join('\n')).toContain(code);
    expect(labels.some(label => label.startsWith('direction.'))).toBe(false);
  }
  expect(directionRows({ ...view, model: { ...view.model, inspected: false } }).map(row => row.key))
    .toContain('direction.authoredUnavailable');
  const referenceOnly = directionRows({ ...view, model: null, dials: [], sets: [], authored: undefined });
  expect(referenceOnly.map(row => row.key)).toEqual([
    'direction.modelUnavailable', 'direction.package', 'direction.turnUnavailable',
    'direction.depthUnavailable', 'direction.setsUnavailable', 'direction.authoredUnavailable',
    'direction.runtimeCameraUnavailable', 'direction.cameraApplyUnavailable',
  ]);
  expect(freshSession(pkg).status).toBe('pending');
  for (const [path, sha256] of Object.entries(expected))
    expect(createHash('sha256').update(await readFile(join(fixture, path))).digest('hex'), path).toBe(sha256);
});

test('direction yaw displays a rounded endpoint while enforcing the compiled bound', async () => {
  const pkg = await loadReview(fixture);
  const yaw = pkg.feedbackCatalog.turnDials![0]!;
  const exactMax = 29.999995200000384;
  const turn = new TurnState([yaw]);
  expect(yaw.max).toBe(exactMax);
  expect(formatTurnValue(yaw.max, yaw)).toBe('30');
  turn.exact('yaw', exactMax);
  expect(() => turn.exact('yaw', 30)).toThrow('TURN_VALUE_OUT_OF_RANGE');
  expect(turn.snapshot().values.yaw).toBe(exactMax);
  expect(turn.targets.yaw).toBe(exactMax);
});

test('direction metadata is package-contained, model-bound and part of the rechecked source identity', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'direction-inspection-'));
  try {
    const root = join(temp, 'package');
    await cp(fixture, root, { recursive: true });
    const pkg = await loadReview(root);
    const dirFile = join(root, pkg.manifest.direction!);
    const original = await readFile(dirFile, 'utf8');
    await writeFile(dirFile, original + '\n');
    expect((await loadReview(root)).sourceHash).not.toBe(pkg.sourceHash);
    await expect(assertReviewUnchanged(pkg)).rejects.toThrow('Package inputs changed');

    const doc = JSON.parse(original);
    doc.rig.model.sha256 = '0'.repeat(64);
    await writeFile(dirFile, JSON.stringify(doc));
    await expect(loadReview(root)).rejects.toThrow('DIRECTION_MODEL_MISMATCH');
    await writeFile(dirFile, ' '.repeat(256 * 1024 + 1));
    await expect(loadReview(root)).rejects.toThrow('DIRECTION_SIZE');

    const outside = join(temp, 'outside.json');
    await writeFile(outside, original);
    await rm(dirFile);
    await symlink(outside, dirFile);
    await expect(loadReview(root)).rejects.toThrow('symlinks may not escape');
    for (const field of ['direction', 'sets'])
      expect(() => parseManifest({ ...pkg.manifest, [field]: '../outside.json' })).toThrow('literal relative path');
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test('the single-package API binds declared attachment sets and direction to the inspected model', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'direction-sets-'));
  let server: Awaited<ReturnType<typeof startServer>> | undefined;
  try {
    const root = join(temp, 'package');
    await cp(fixture, root, { recursive: true });
    const path = join(root, 'review.json');
    const manifest = JSON.parse(await readFile(path, 'utf8'));
    const sets = JSON.stringify({ spec: 'rig-parts-sets/1', sets: { 'hide-rectangle': { slots: {}, hides: ['rectangle'] } } });
    await writeFile(path, JSON.stringify({ ...manifest, sets: 'sets.json' }));
    await writeFile(join(root, 'sets.json'), sets);
    const pkg = await loadReview(root);
    await verifyCompiledModel(pkg.root, pkg.manifest.model, 'turn', pkg.manifest.sets);
    server = await startServer(pkg, { port: 0, stateDir: join(temp, 'state'), viewOnly: true });
    const origin = `http://127.0.0.1:${server.port}`;
    const response = await fetch(origin + '/api/review');
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.direction).toEqual(pkg.direction);
    expect(body.setsHash).toBe(createHash('sha256').update(sets).digest('hex'));
    expect(await (await fetch(origin + '/assets/sets.json')).text()).toBe(sets);
    expect((await (await fetch(origin + '/api/session')).json()).status).toBe('pending');
    await writeFile(join(root, 'sets.json'), sets + '\n');
    expect((await fetch(origin + '/api/review')).status).toBe(409);
  } finally {
    server?.stop(true);
    await rm(temp, { recursive: true, force: true });
  }
});

test('joined Made correction refusal uses the direction catalog ID in both languages', async () => {
  const main = controllerSource('feedback-screen');
  const start = main.indexOf('function correctionSelection(');
  const selection = main.slice(start, main.indexOf('function download(', start));
  const refusal = /if \(stage === 'direction-review' && joined\) \{\s*if \(path === 'made'\) throw new Error\(t\('([^']+)'\)\)/.exec(selection);
  expect(refusal?.[1]).toBe('direction.cameraApplyUnavailable');
  const id = refusal![1]!;
  expect(t(id, undefined, 'en')).toBe('CAMERA_APPLY_UNSUPPORTED · Camera Apply is unavailable.');
  expect(t(id, undefined, 'ko')).toBe('CAMERA_APPLY_UNSUPPORTED · 카메라 적용을 지원하지 않아요.');
});

 test('direction summary uses authored take, camera and optional joined post version in EN/KO', async () => {
  const pkg = await loadReview(fixture);
  const view = { model: { ...pkg.reviewedSource.rig!, inspected: true }, revision: pkg.manifest.revision,
    sourceHash: pkg.sourceHash, runtime: pkg.reviewedSource.runtimeVersion, dials: [], sets: [], authored: pkg.direction! };
  expect(directionSummary(view, 'en')).toBe('Direction · 4 s · once · moving camera');
  expect(directionSummary(view, 'ko')).toBe('연출 · 4초 · 한 번 · 카메라 이동');
  const authored = { ...pkg.direction!, joined: { postVersion: 16, projectHash: 'project', packageSourceHash: 'package',
    packageRoot: 'out', projectModel: pkg.reviewedSource.rig! }, take: { duration: 8, loop: true },
    camera: { ...pkg.direction!.camera, keys: [pkg.direction!.camera.keys[0]!] } };
  expect(directionSummary({ ...view, authored }, 'en')).toBe('Direction v16 · 8 s · loop · fixed camera');
  expect(directionSummary({...view,authored:{...authored,joined:undefined,postVersion:16}},'ko')).toBe('연출 v16 · 8초 · 반복 · 카메라 고정');
  expect(directionSummary({ ...view, authored }, 'ko')).toBe('연출 v16 · 8초 · 반복 · 카메라 고정');
  expect(directionSummary({ ...view, authored, model: { ...view.model, inspected: false } }, 'en')).toBe('Direction inspection');
  expect(directionRows(view)).toEqual(directionRows({ ...view, authored: { ...view.authored, take: { duration: 8, loop: true } } }));
 });
