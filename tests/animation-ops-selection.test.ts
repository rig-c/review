import { expect, test } from 'bun:test';
import { sha256, StubElement } from './helpers/animation-ops-fixture.ts';
import './animation-ops-selection-curves.ts';
import './animation-ops-selection-stage.ts';
import { selectedTilt, type PanelClass } from './animation-selected-tilt.ts';
import { readWeb, withController } from './animation-selection-mutants.ts';

async function selectionMutant(before: string, after: string, name = 'animation-panel-selection'): Promise<PanelClass> {
  const source = readWeb(name);
  expect(source.split(before)).toHaveLength(2);
  return (await withController(name, source.replace(before, after))).AnimationInspectionPanel;
}

test('#1452 a late retime cannot write through a rapid key selection round trip', async () => {
  function lateMove(Panel: PanelClass, reselect: boolean) {
    using f = selectedTilt(Panel);
    const mark = f.host.querySelectorAll('.animation-key')[1]!;
    const send = (type: string, clientX: number) => mark.dispatchEvent(Object.assign(new Event(type), {
      pointerId: 17, isPrimary: true, button: 0, clientX,
    }));
    send('pointerdown', 175);
    if (reselect) {
      for (const index of [2, 1]) {
        expect(f.panel.selectKey(0, index)).toBe(true);
        expect(f.panel.selectedKeyInfo()?.keyIndex).toBe(index);
      }
    }
    send('pointermove', 250);
    send('pointerup', 250);
    return { ops: f.panel.ops(), anchor: f.panel.selectedKeyInfo()?.time };
  }
  const { AnimationInspectionPanel } = await import('../web/animation-inspection.ts');
  const retimed: ReturnType<typeof lateMove> = { ops: [{ op: 'set_key_time', animation: 'tilt', track: 0, key: 1, time: 0.5 }], anchor: 0.5 };
  expect(lateMove(AnimationInspectionPanel, false)).toEqual(retimed);
  expect(lateMove(AnimationInspectionPanel, true)).toEqual({ ops: [], anchor: 0.35 });
  const stale = await selectionMutant('this.cancelDrags();\n  const {cls,track,key,time}', 'const {cls,track,key,time}');
  expect(lateMove(stale, true)).toEqual(retimed);
});

function submitField(host: StubElement, selector: string, value: string) {
  const field = host.querySelector(selector)!;
  field.value = value;
  const insert = selector === '[data-insert-time]';
  const target = insert ? host.querySelector('[data-insert-key]')! : field;
  if (insert) target.onclick!();
  else target.onchange!();
}

test('#1452 malformed fields preserve draft, selection and alert through a side switch', async () => {
  const { AnimationInspectionPanel } = await import('../web/animation-inspection.ts');
  const unchecked = await selectionMutant('input.value.trim()?Number(input.value):NaN', 'Number(input.value)', 'animation-panel-keys');
  const channel = '[data-key-channel="0"]';
  {
    using mutant = selectedTilt(unchecked);
    submitField(mutant.host, channel, '');
    expect(mutant.panel.selectedKeyInfo()?.values).toEqual([0]);
    expect(mutant.panel.ops()).toHaveLength(1);
  }
  using f = selectedTilt(AnimationInspectionPanel);
  const { host, panel, model, source } = f;
  submitField(host, channel, '14');
  expect(panel.selectedKeyInfo()?.values).toEqual([14]);
  const anchor = panel.selectedKeyInfo();
  const draft = panel.ops();
  const status = host.querySelector('[data-animation-editor-status]')!;
  for (const [field, value] of [[channel, ''], ['[data-key-time-input]', ' '], ['[data-insert-time]', '1e999']] as const) {
    submitField(host, field, value);
    expect(host.querySelector(field)?.value).toBe(value);
    expect(panel.ops()).toEqual(draft);
    expect(panel.selectedKeyInfo()).toEqual(anchor);
    expect(status.textContent).toStartWith('ANIMATION_NUMBER_NONFINITE: ');
    expect(status.title).toBe(status.textContent);
    expect(status.getAttribute('role')).toBe('alert');
  }
  const saved = panel.exportSideState();
  expect(saved.editorStatus).toEqual({ text: 'ANIMATION_NUMBER_NONFINITE: Infinity', error: true });
  panel.importSideState(null);
  panel.loadSource(source);
  panel.model(model, 'look_l');
  panel.setStagePoseMode('translate');
  expect(panel.selectedKeyInfo()).toBeNull();
  panel.importSideState(saved);
  panel.model(model, 'tilt');
  expect(panel.exportSideState().editorStatus).toEqual(saved.editorStatus);
  expect(panel.exportSideState().poseModeLockedByUser).toBe(false);
  expect(panel.selectedKeyInfo()).toEqual(anchor);
  expect(panel.ops()).toEqual(draft);
  expect(status.getAttribute('role')).toBe('alert');
  submitField(host, channel, '0');
  expect(panel.selectedKeyInfo()?.values).toEqual([0]);
  expect(status.getAttribute('role')).toBe('status');
});

test('#1452 a refused second pose axis leaves the previous key anchor and history intact', async () => {
  const { AnimationInspectionPanel } = await import('../web/animation-inspection.ts');
  using f = selectedTilt(AnimationInspectionPanel);
  const tracks = ['rotate', 'translatex', 'translatey'].map(property => ({
    bone: 'head', property, keys: [{ t: 0, v: [0] }, { t: 0.35, v: [10] }],
  }));
  tracks[2]!.keys[1]!.t = 0;
  const text = JSON.stringify({ spec: 'rigc-motion/1', animations: { tilt: { duration: 1.6, tracks } } });
  f.panel.loadSource({ ...f.source, text, sha256: sha256(text) });
  expect(f.panel.selectKey(0, 1)).toBe(true);
  const selected = f.panel.selectedKeysInfo();
  expect(f.panel.poseBoneOnStage('head', 'translate', 25, 30)).toEqual({
    ok: false, error: 'ANIMATION_KEY_ORDER: invalid segment [0, 0]',
  });
  expect(f.panel.selectedKeysInfo()).toEqual(selected);
  expect(f.panel.selectedKeyInfo()?.property).toBe('rotate');
  expect(f.panel.ops()).toEqual([]);
  expect(f.panel.undoOp()).toBe(false);
});
