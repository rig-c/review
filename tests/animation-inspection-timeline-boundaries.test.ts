import { expect, test } from 'bun:test';
import { AnimationInspectionPanel } from '../web/animation-inspection.ts';
import { selectedTilt } from './animation-selected-tilt.ts';
import { sha256, type StubElement } from './helpers/animation-ops-fixture.ts';

const invalid = [NaN, Infinity, -Infinity, -1, 999];

test('clock rejects nonfinite samples without moving the playhead', () => {
  using f = selectedTilt(AnimationInspectionPanel);
  for (const n of invalid.slice(0, 3)) {
    for (const [time, duration] of [[n, 1.6], [0, n]]) {
      expect(() => f.panel.update(time, duration)).toThrow(new Error(`ANIMATION_NUMBER_NONFINITE: ${n}`));
      expect(f.host.querySelector('[data-curve-time]')?.value).toBe('0.35');
    }
  }
  f.panel.update(0.5, 1.6);
  expect(f.host.querySelector('[data-curve-time]')?.value).toBe('0.5');
});

test('track and key refusals preserve the valid anchor', () => {
  using f = selectedTilt(AnimationInspectionPanel);
  const anchor = f.panel.selectedKeysInfo();
  for (const n of invalid) {
    expect(f.panel.selectKey(n, 0)).toBe(false);
    expect(f.panel.exportSideState().editorStatus).toEqual({ text: `ANIMATION_TRACK_OUT_OF_RANGE: track ${n}`, error: true });
    expect(f.panel.selectKey(0, n)).toBe(false);
    expect(f.panel.exportSideState().editorStatus).toEqual({ text: `ANIMATION_KEY_OUT_OF_RANGE: key ${n} on track 0`, error: true });
    expect(f.panel.selectedKeysInfo()).toEqual(anchor);
  }
  expect(f.panel.selectKey(0, 2)).toBe(true);
  expect(f.panel.selectedKeyInfo()?.time).toBe(0.95);
});

test('retime refuses invalid seconds and serializes a valid edit exactly', () => {
  using f = selectedTilt(AnimationInspectionPanel);
  for (const n of invalid.slice(0, 4)) {
    expect(f.panel.setKeyTime(0, 1, n)).toEqual({
      ok: false, error: `ANIMATION_KEY_TIME_INVALID: animation "tilt" track 0 ("head.rotate") key 1 time must be a finite number >= 0, got ${n}`,
    });
    expect(f.panel.ops()).toEqual([]);
  }
  expect(f.panel.setKeyTime(0, 1, 0.5).ok).toBe(true);
  expect(JSON.stringify(f.panel.ops())).toBe('[{"op":"set_key_time","animation":"tilt","track":0,"key":1,"time":0.5}]');
});

test('empty and sparse timelines clear marks before recovery', () => {
  using f = selectedTilt(AnimationInspectionPanel);
  const clip = f.model.animations[0];
  const load = (timelines: unknown[]) => f.panel.model({
    ...f.model, animations: [{ ...clip, bones: [{ name: 'head', timelines }] }],
  }, 'tilt');
  load([]);
  expect(f.panel.overlaidInspection()?.tracks).toEqual([]);
  for (const [timelines, reason] of [[Array(2), 'invalid timeline'], [[{ name: 'rotate', keys: Array(2) }], 'invalid key time']] as const) {
    load([...timelines]);
    expect(f.host.querySelector('[data-inspection-status]')?.textContent).toBe(`ANIMATION_INSPECTION_UNAVAILABLE: ${reason}`);
    expect(f.host.querySelectorAll('.animation-key')).toHaveLength(0);
  }
  f.panel.model(f.model, 'tilt');
  expect(f.host.querySelectorAll('.animation-key')).toHaveLength(3);
});

test('a stored cubic must have four own values per channel', () => {
  using f = selectedTilt(AnimationInspectionPanel);
  const clip = f.model.animations[0];
  const sparse = Array<number>(4);
  const inherited = Array<number>(4);
  Object.setPrototypeOf(inherited, [0, 0, 0.25, 10]);
  for (const curve of [sparse, inherited]) {
    const keys = [{time: 0, value: 0, curve}, {time: .35, value: 10}];
    const bones = [{name: 'head', timelines: [{name: 'rotate', keys}]}];
    f.panel.model({...f.model, animations: [{...clip, bones}]}, 'tilt');
    expect(f.host.querySelector('[data-inspection-status]')?.textContent).toBe('ANIMATION_INSPECTION_UNAVAILABLE: invalid curve');
    expect(f.panel.overlaidInspection()).toBeNull();
    expect(f.host.querySelectorAll('.animation-key')).toHaveLength(0);
  }
  f.panel.model(f.model, 'tilt');
  expect(f.host.querySelectorAll('.animation-key')).toHaveLength(3);
});

for (const name of ['__proto__', 'constructor']) {
  test(`own animation and bone ${name} select literally while inherited channels refuse`, () => {
    using f = selectedTilt(AnimationInspectionPanel);
    const clip = f.model.animations[0];
    const model = { ...f.model, bones: [{ name }], animations: [{ ...clip, name, bones: [{ ...clip.bones[0], name }] }] };
    f.panel.model(model, name);
    expect(f.panel.gateInfo().reason).toBe(`Animation "${name}" is not declared in "demo.json".`);
    const load = (property: string) => {
      const tracks = [{ bone: name, property, keys: [{ t: 0, v: [0] }, { t: 0.35, v: [10] }] }];
      const text = JSON.stringify({ spec: 'rigc-motion/1', animations: { [name]: { duration: 1.6, tracks } } });
      f.panel.loadSource({ ...f.source, text, sha256: sha256(text) });
    };
    load(name);
    expect(f.panel.selectKey(0, 1)).toBe(false);
    expect(f.panel.exportSideState().editorStatus.text).toBe(`ANIMATION_TRACK_READ_ONLY: bone "${name}" property "${name}" is not an editable value timeline`);
    load('rotate');
    expect(f.panel.selectKey(0, 1)).toBe(true);
    expect(f.panel.selectedKeyInfo()).toMatchObject({ animation: name, bone: name, property: 'rotate', values: [10] });
  });
}

function pointer(node: StubElement, type: string, x: number) {
  node.dispatchEvent(Object.assign(new Event(type), { pointerId: 4, isPrimary: true, button: 0, clientX: x, clientY: x }));
}

test('bad mark indices cannot replace the anchor on click or pointerdown', () => {
  using f = selectedTilt(AnimationInspectionPanel);
  const mark = f.host.querySelectorAll('.animation-key')[0]!;
  for (const n of invalid) {
    mark.dataset.keyIndex = String(n);
    mark.dispatchEvent(new Event('click'));
    expect(f.panel.selectedKeysInfo().map(k => k.keyIndex)).toEqual([1]);
    pointer(mark, 'pointerdown', 1);
    expect(f.panel.selectedKeysInfo().map(k => k.keyIndex)).toEqual([1]);
  }
  mark.dataset.keyIndex = '0';
  pointer(mark, 'pointerdown', 1);
  expect(f.panel.selectedKeyInfo()?.keyIndex).toBe(0);
});

test('box ignores malformed marks and retains valid siblings', () => {
  using f = selectedTilt(AnimationInspectionPanel);
  const lanes = f.host.querySelector('.animation-lanes')!;
  const marks = f.host.querySelectorAll('.animation-key');
  marks[0]!.dataset.sourceTrack = 'constructor';
  marks[2]!.dataset.keyIndex = '999';
  pointer(lanes, 'pointerdown', 0);
  pointer(lanes, 'pointermove', 800);
  pointer(lanes, 'pointerup', 800);
  expect(f.panel.selectedKeysInfo().map(k => [k.trackIndex, k.keyIndex])).toEqual([[0, 1]]);
});
