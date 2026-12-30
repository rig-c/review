import {expect, test} from 'bun:test';
import {commonDomain, feedbackTrace, requireCommonTime} from '../src/compare-playhead.ts';
import {ComparePresentation} from '../src/compare-presentation.ts';
import {coveringChange, sceneDocumentShape} from '../src/interview-scene.ts';
import {jobRigScreenAnswers} from '../web/job-rig-screen.ts';
import {sameCamera} from './helpers/job-rig-observations.ts';
import {sceneFixtures} from './helpers/scene-interview-fixtures.ts';

const {fixture, json} = await sceneFixtures();

test('compare admits the only shared instant on a zero-length side', () => {
  const domain = commonDomain(2, 0, 1);
  expect(() => requireCommonTime(0, domain)).not.toThrow();
  expect(() => requireCommonTime(Number.MIN_VALUE, domain)).toThrow('outside shared domain');
});

test('compare invalidates inspection after an out-of-domain seek and recovers at the end', () => {
  const state = new ComparePresentation();
  const player = () => ({time: 0, pause() {}, seek(time: number) {this.time = time;}, draw() {}});
  const a = player(), b = player(), domain = commonDomain(2, 1, 2);
  const inspect = (time: number) => state.inspect({time, source: 'video-frame'}, a, b, domain, () => 0);
  expect(inspect(0).inspection?.reference).toBe(0);
  expect(() => inspect(1 + Number.EPSILON)).toThrow('outside shared domain');
  expect(state.snapshot().inspection).toBeNull();
  const trace = inspect(1).inspection;
  expect(feedbackTrace(true, true, trace)).toBeNull();
  expect(feedbackTrace(true, false, trace)?.reference).toBe(1);
});

test('rig camera stability uses a strict center tolerance', () => {
  const camera = {space: 'world' as const, zoom: 1, center: {x: 0, y: 0},
    viewport: {width: 100, height: 100}, visible: {x: 0, y: 0, width: 100, height: 100}};
  const check = (x: number) => sameCamera({...camera, center: {x, y: 0}}, camera, 'rig');
  expect(() => check(9e-8)).not.toThrow();
  expect(() => check(1e-7)).toThrow('rig center');
});

test('scene changes exclude the draft instant and include the evaluation instant', () => {
  const changed = (time: number) => coveringChange({
    reopens: [{stage: 'rig-review', at: new Date(time).toISOString()}],
  }, 'post-interview', 10, 11);
  expect(changed(10)).toBe(false);
  expect(changed(11)).toBe(true);
  expect(changed(12)).toBe(false);
});

for (const key of ['constructor', '__proto__', 'toString']) {
  test('rig answers depend on the verdict kind despite an own ' + key, () => {
    const fields = {[key]: 'review-verdict', stage: 'rig-review' as const};
    const verdict = {...fields, kind: 'review-verdict' as const};
    const signoff = {...fields, kind: 'signoff' as const};
    expect(Object.hasOwn(signoff, key)).toBe(true);
    expect(jobRigScreenAnswers({subject: verdict}, new Set())).toBe(true);
    expect(jobRigScreenAnswers({subject: signoff}, new Set())).toBe(false);
  });

  test('closed scene rig binding refuses an own ' + key, () => {
    const scene = json(fixture(), 'evidence/scene/s1.json');
    const model = {...scene.rig.model, [key]: 'unexpected'};
    expect(Object.hasOwn(model, key)).toBe(true);
    expect(sceneDocumentShape(scene, scene.n)).toBe(true);
    expect(sceneDocumentShape({...scene, rig: {...scene.rig, model}}, scene.n)).toBe(false);
  });
}
