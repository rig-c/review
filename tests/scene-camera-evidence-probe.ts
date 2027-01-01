import assert from 'node:assert/strict';
import {near, type Point, type Rect, type Sample, type Stage} from './helpers/scene-camera-evidence.ts';
import type {InputCdpSession} from './parts-explorer-browser.ts';

type Reading = {
  time: number; duration: number; compiled: number | null; trackTime: number | null;
  playing: boolean; animation: string; modelHash: string; language: string; dpr: number;
  phase: {authored: number; compiled: number; zoom: number; view: Rect} | null;
  canvas: Rect | null; pane: Rect; slots: {slot: string; points: number[]}[];
};
type Wrap = {before: Reading; after: Reading};
const key = 'window.__reviewSceneCamera';
const probe = `
const readSceneCameraEvidence = () => {
  const pane = el('rig-viewport'), rect = pane.getBoundingClientRect();
  const drawn = drawnSceneCamera;
  const entry = player?.entry(0);
  const canvas = drawn?.canvas.getBoundingClientRect();
  return {
    time, duration, compiled: entry?.animationTime ?? null, trackTime: entry?.trackTime ?? null,
    playing, animation, modelHash: stageModelHash, language: document.documentElement.lang, dpr: devicePixelRatio,
    phase: drawn ? {authored: drawn.frame.authoredSeconds, compiled: drawn.frame.compiledSeconds,
      zoom: drawn.frame.zoom, view: drawn.frame.viewWorld} : null,
    canvas: canvas?.toJSON() ?? null,
    pane: {x: rect.left + pane.clientLeft, y: rect.top + pane.clientTop, width: pane.clientWidth, height: pane.clientHeight},
    slots: drawn?.pose.order.map(row => ({slot: row.slot, points: Array.from(row.kind === 'mesh' ? row.vertices : row.corners)})) ?? [],
  };
};
let observedSceneCameraWrap = null, watchSceneCameraWrap = false;
const originalSceneCameraTick = tickPlaying;
tickPlaying = (now, useReference) => {
  const before = watchSceneCameraWrap && time > duration - .2 ? readSceneCameraEvidence() : null;
  originalSceneCameraTick(now, useReference);
  if (before && time < before.time) {
    observedSceneCameraWrap = {before, after: readSceneCameraEvidence()};
    watchSceneCameraWrap = false;
  }
};
Object.assign(window, {__reviewSceneCamera: {
  playCoverage: readPlayCoverageFrame,
  read: readSceneCameraEvidence,
  ready: () => !!player?.current && !!comments && !persistence?.restoring() && el('rig-empty').hidden,
  comment: summary => {
    const row = session?.feedback.find(row => row.summary === summary);
    return row ? {id: row.id, comment: row.context.comment} : null;
  },
  armWrap: () => { observedSceneCameraWrap = null; watchSceneCameraWrap = true; },
  wrap: () => observedSceneCameraWrap,
}});
`;

async function wait(page: InputCdpSession, expression: string) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (await page.evaluate<boolean>(expression)) return;
    await Bun.sleep(40);
  }
  throw new Error(`SCENE_CAMERA_BROWSER_WAIT: ${expression}`);
}

const reading = (page: InputCdpSession) => page.evaluate<Reading>(`${key}.read()`);
const settle = (page: InputCdpSession) => page.evaluate('new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))');

async function scrub(page: InputCdpSession, seconds: number) {
  await page.evaluate(`(() => {
    const input = document.getElementById('scrub');
    input.value = ${JSON.stringify(String(seconds))};
    input.dispatchEvent(new Event('input', {bubbles:true}));
  })()`);
  await settle(page);
  const state = await reading(page);
  assert.equal(state.playing, false);
  near(state.time, seconds, 1e-10, 'authored transport time');
  return state;
}

async function choose(page: InputCdpSession, animation: string) {
  await page.evaluate(`(() => {
    const input = document.getElementById('animation-select');
    input.value = ${JSON.stringify(animation)};
    if (input.value !== ${JSON.stringify(animation)}) throw new Error('Animation option missing');
    input.dispatchEvent(new Event('change', {bubbles:true}));
  })()`);
  await settle(page);
}

function outputPoint(stage: Stage, sample: Sample, x: number, y: number): Point {
  const [left, top] = sample.view;
  return {x: (x - stage.x - left) * sample.zoom, y: (stage.y + stage.height - y - top) * sample.zoom};
}

function checkGeometry(state: Reading, stage: Stage, sample: Sample, label: string) {
  assert.ok(state.phase && state.canvas, label + ' authored draw');
  near(state.phase.authored, sample.authored_time, 1e-9, label + ' held authored phase');
  near(state.phase.compiled, sample.compiled_time, 1e-9, label + ' held compiled phase');
  near(state.compiled ?? NaN, sample.compiled_time, 1e-8, label + ' pose phase');
  near(state.phase.zoom, sample.zoom, 1e-6, label + ' zoom');
  const [left, top, right, bottom] = sample.view;
  const expectedView: Rect = {x: stage.x + left, y: stage.y + stage.height - bottom,
    width: right - left, height: bottom - top};
  for (const axis of ['x', 'y', 'width', 'height'] as const)
    near(state.phase.view[axis], expectedView[axis], .001, label + ' camera window ' + axis);
  near(state.canvas.width / state.canvas.height, stage.width / stage.height, .001, label + ' authored output aspect');
  const project = ({points}: Reading['slots'][number]) => Array.from({length: points.length / 2}, (_, i) =>
    outputPoint(stage, sample, points[2 * i]!, points[2 * i + 1]!));
  const actor = state.slots.filter(row => row.slot.startsWith('actor:')).flatMap(project);
  assert.ok(actor.length > 0, label + ' figure');
  const xs = actor.map(point => point.x), ys = actor.map(point => point.y);
  const bounds = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  const expected = sample.figures.find(item => item.id === 'actor')?.bounds;
  assert.ok(expected);
  bounds.forEach((value, i) => near(value, expected[i]!, .001, label + ' projected actor bounds'));
  const backdrop = state.slots.find(row => row.slot === 'backdrop');
  assert.ok(backdrop);
  const projected = project(backdrop);
  assert.equal(projected.length, 4);
  for (const [x, y] of sample.backdrop_quad) {
    const target = [(x - sample.view[0]) * sample.zoom, (y - sample.view[1]) * sample.zoom];
    near(Math.min(...projected.map(point => Math.hypot(point.x - target[0]!, point.y - target[1]!))), 0, .001,
      label + ' projected moving backdrop vertex');
  }
  return {bounds, backdrop: projected};
}

async function gesture(page: InputCdpSession, a: Point, b = a) {
  await page.mouse('mouseMoved', a.x, a.y);
  await page.mouse('mousePressed', a.x, a.y);
  if (a !== b) await page.mouse('mouseMoved', b.x, b.y);
  await page.mouse('mouseReleased', b.x, b.y);
  await settle(page);
}

export {checkGeometry, choose, gesture, key, probe, reading, scrub, settle, wait, type Wrap};
