import {expect, test} from 'bun:test';
import {AnimationOpBuilder} from '../src/animation-ops.ts';
import {AnimationInspectionPanel} from '../web/animation-inspection.ts';
import {selectedTilt} from './animation-selected-tilt.ts';
import {StubElement} from './helpers/animation-ops-fixture.ts';

test('a rejected hierarchy stays unavailable through source reload and recovers on a valid model', () => {
  using f = selectedTilt(AnimationInspectionPanel);
  f.panel.model({...f.model, bones: [{name: 'head', parent: 'missing'}]}, 'tilt');
  expect(f.host.querySelector('[data-inspection-status]')?.textContent).toContain('bone hierarchy is not parent-first');
  expect(f.panel.overlaidInspection()).toBeNull();
  f.panel.loadSource(f.source);
  expect(f.panel.overlaidInspection()).toBeNull();
  expect(f.host.querySelectorAll('.animation-key')).toHaveLength(0);
  f.panel.model(f.model, 'tilt');
  expect(f.host.querySelectorAll('.animation-key')).toHaveLength(3);
});

test('a model that drops the selected bone renders the cleared selection once', () => {
  using f = selectedTilt(AnimationInspectionPanel);
  f.panel.select({kind: 'bone', name: 'head'});
  let redraws = 0;
  const draw = f.panel.redraw.bind(f.panel);
  f.panel.redraw = () => { redraws++; draw(); };
  const clip = {...f.model.animations[0], bones: []};
  f.panel.model({...f.model, bones: [], animations: [clip]}, 'tilt');
  expect(f.panel.value()).toBeNull();
  expect(f.host.dataset.selectedName).toBe('');
  expect(redraws).toBe(1);
});

for (const method of ['syncApplied', 'clearPending', 'resetEdits'] as const) {
  test(`${method} retires a held curve gesture`, () => {
    using f = selectedTilt(AnimationInspectionPanel);
    const keys = [{time: 0, value: 0, curve: [.0875, 0, .2625, 10]}, {time: .35, value: 10}];
    const bones = [{name: 'head', timelines: [{name: 'rotate', keys}]}];
    f.panel.model({...f.model, animations: [{...f.model.animations[0], bones}]}, 'tilt');
    expect(f.panel.setKeyCurve(0, 0, [.0875, 0, .2625, 14]).ok).toBe(true);
    const plot = f.host.querySelector('[data-curve-plot]')!;
    Object.assign(plot, {getScreenCTM: () => ({inverse: () => ({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0})})});
    const point = (node: StubElement, type: string, clientX: number) => node.dispatchEvent(
      Object.assign(new Event(type, {cancelable: true}), {pointerId: 7, isPrimary: true, button: 0, clientX, clientY: 80}),
    );
    const down = () => point(plot.querySelector('[data-curve-handle="1"]')!, 'pointerdown', 120);
    down();
    if (method === 'syncApplied') f.panel.syncApplied(null);
    else f.panel[method]();
    expect(f.panel.ops()).toEqual([]);
    point(plot, 'pointermove', 170);
    expect(f.panel.ops()).toEqual([]);
    down();
    point(plot, 'pointermove', 170);
    expect(f.panel.ops()[0]?.op).toBe('set_key_curve');
  });
}

test('sparse bone and slot catalogs never reach the tree or stage', () => {
  using f = selectedTilt(AnimationInspectionPanel);
  for (const key of ['bones', 'slots']) {
    f.panel.model({...f.model, [key]: new Array(2)}, 'tilt');
    expect(f.panel.overlaidInspection()).toBeNull();
    expect(f.host.querySelectorAll('[data-tree-kind]')).toHaveLength(0);
    f.panel.model(f.model, 'tilt');
    expect(f.panel.overlaidInspection()?.bones[0]?.name).toBe('head');
  }
});

test('an empty timeline cannot resolve a channel through the object prototype', () => {
  using f = selectedTilt(AnimationInspectionPanel);
  const clip = f.model.animations[0];
  for (const name of ['constructor', '__proto__', 'toString']) {
    const bones = [{name: 'head', timelines: [{name, keys: []}]}];
    f.panel.model({...f.model, animations: [{...clip, bones}]}, 'tilt');
    expect(f.panel.overlaidInspection()).toBeNull();
    expect(f.host.querySelectorAll('.animation-key')).toHaveLength(0);
  }
  f.panel.model(f.model, 'tilt');
  expect(f.panel.overlaidInspection()?.tracks[0]?.name).toBe('rotate');
});

test('batch selection skips absent entries and malformed indices just like unknown tracks', () => {
  using f = selectedTilt(AnimationInspectionPanel);
  const picks = new Array<{track:number;key:number}>(2);
  picks.push({track: -1, key: 0}, {track: 0, key: NaN}, {track: 0, key: 2}, {track: Infinity, key: 99});
  expect(f.panel.selectKeys(picks)).toBe(true);
  expect(f.panel.selectedKeysInfo().map(key => key.keyIndex)).toEqual([2]);
  expect(f.panel.selectKeys([])).toBe(false);
  expect(f.panel.selectedKeysInfo()).toEqual([]);
});

test('batch selection requires own numeric indices and ignores inherited array entries', () => {
  using f = selectedTilt(AnimationInspectionPanel);
  const picks = new Array<{track:number;key:number}>(1);
  Object.setPrototypeOf(picks, Object.assign(Object.create(Array.prototype), {0: {track: 0, key: 0}}));
  picks.push(Object.create({track: 0, key: 0}), {track: 0, key: 'constructor' as unknown as number}, {track: 0, key: 2});
  expect(f.panel.selectKeys(picks)).toBe(true);
  expect(f.panel.selectedKeysInfo().map(key => key.keyIndex)).toEqual([2]);
});

for (const method of ['selectKey', 'toggleKeySelection'] as const) {
  test(`${method} refuses prototype members and numeric strings without replacing the anchor`, () => {
    using f = selectedTilt(AnimationInspectionPanel);
    const anchor = f.panel.selectedKeyInfo();
    const selected = f.panel.selectedKeysInfo();
    for (const raw of ['constructor', '2']) {
      const index = raw as unknown as number;
      expect(f.panel[method](0, index)).toBe(false);
      expect(f.panel.exportSideState().editorStatus.text).toBe(`ANIMATION_KEY_OUT_OF_RANGE: key ${raw} on track 0`);
      expect(f.panel[method](index, 0)).toBe(false);
      expect(f.panel.exportSideState().editorStatus.text).toBe(`ANIMATION_TRACK_OUT_OF_RANGE: track ${raw}`);
      expect(f.panel.selectedKeyInfo()).toEqual(anchor);
      expect(f.panel.selectedKeysInfo()).toEqual(selected);
    }
    expect(f.panel[method](0, 2)).toBe(true);
    expect(f.panel.selectedKeyInfo()?.keyIndex).toBe(2);
  });
}

test('repeated key selection does not redraw an unchanged pose mode, and explicit locks still win', () => {
  using f = selectedTilt(AnimationInspectionPanel);
  let redraws = 0;
  const draw = f.panel.redraw.bind(f.panel);
  f.panel.redraw = () => { redraws++; draw(); };
  f.panel.selectKey(0, 2);
  f.panel.setStagePoseMode('rotate');
  expect(redraws).toBe(0);
  expect(f.panel.exportSideState().poseModeLockedByUser).toBe(true);
  f.panel.setStagePoseMode('translate');
  f.panel.selectKey(0, 1);
  expect(redraws).toBe(1);
  expect(f.panel.stagePoseMode()).toBe('translate');
});

test('a remounted dock handles delete once, ignores fields and releases stage and keyboard bindings', () => {
  using f = selectedTilt(AnimationInspectionPanel);
  const host = f.host, stage = new StubElement();
  const focus = new StubElement('button');
  Object.assign(host, {contains: () => true});
  Object.assign(document, {activeElement: focus});
  const press = () => window.dispatchEvent(Object.assign(new Event('keydown', {cancelable:true}), {key:'Delete'}));
  f.panel.dispose();
  for (let mount = 0; mount < 2; mount++) {
    const panel = new AnimationInspectionPanel({
      host: host as unknown as HTMLElement, stage: stage as unknown as HTMLElement,
      select() {}, seek() {}, enabled: () => true, project: (x, y) => ({x, y}), preview() {}, async apply() {},
    });
    try {
      panel.loadSource(f.source);
      panel.model(f.model, 'tilt');
      expect(panel.selectKey(0, 1)).toBe(true);
      Object.assign(focus, {closest: () => focus});
      expect(press()).toBe(true);
      Object.assign(focus, {closest: () => null});
      expect(press()).toBe(false);
      expect(panel.ops()).toHaveLength(1);
    } finally {
      panel.dispose();
    }
    expect(press()).toBe(true);
    expect(stage.querySelectorAll('.animation-stage-picks')).toHaveLength(0);
  }
  expect(f.panel.ops()).toEqual([]);
});

test('unapplied ops use one history snapshot and distinguish an undo from an unchanged draft', () => {
  using f = selectedTilt(AnimationInspectionPanel);
  expect(f.panel.setKeyTime(0, 1, 0.5).ok).toBe(true);
  const applied = f.panel.ops();
  class CountingBuilder extends AnimationOpBuilder {
    reads = 0;
    override get ops() { this.reads++; return super.ops; }
  }
  const builder = new CountingBuilder(f.source.text);
  builder.apply(applied[0]!);
  f.panel.importSideState({...f.panel.exportSideState(), builder});
  builder.reads = 0;
  expect(f.panel.unappliedOps()).toEqual(applied);
  expect(builder.reads).toBe(1);
  f.panel.markApplied(applied, '');
  expect(f.panel.hasUnappliedPreview()).toBe(false);
  expect(f.panel.undoOp()).toBe(true);
  expect(f.panel.hasUnappliedPreview()).toBe(true);
  f.panel.clearPending();
  expect(f.panel.ops()).toEqual(applied);
  expect(f.panel.hasUnappliedPreview()).toBe(false);
});
