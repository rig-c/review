import { expect, test } from 'bun:test';
import { cropWorldMapping } from '../src/chest-regions.ts';
import { chestField,populateChestBones as fillChestBones,renderChestForm } from '../web/chest-editor.ts';
import { createReadingSeek } from '../web/readings-panel.ts';
import { evaluateChestForm } from '../web/chest-regions-tool.ts';
import { type RebuildStatusView } from '../web/rebuild-client.ts';
import { MockElement, MockOption, pairSource, sliceBetween, transpiler, workspaceSource } from './compare-picked-fixture.ts';

export function registerPickedControls() {
test('#1302: Compare seekReading refuses a reading time outside the shared domain without seeking', async () => {
  const wiring = sliceBetween(workspaceSource, 'const seekReading=createReadingSeek(', 'function drawRigSteps(');
  const makeSeekReading = new Function('scope', `with (scope) { ${wiring}; return seekReading; }`);

  const sought: number[] = [];
  const messages: Array<{ text: string; error: boolean }> = [];
  let pauses = 0;
  let messageElError = false;
  const fakeDoc = {
    getElementById: (id: string) =>
      id === 'message' ? { classList: { contains: (c: string) => c === 'error' && messageElError } } : null,
  };
  const prevDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { value: fakeDoc, configurable: true, writable: true });

  try {
    const seekReading = makeSeekReading({
      createReadingSeek,screenDom:fakeDoc,duration:1,clipDuration:()=>1,seekMarker:()=>{throw Error('ordered reading used the single seek');},
      message: (text: string, error = false) => {
        messageElError = error;
        messages.push({text, error});
      },
      pairTransport: {
        pause: async () => { pauses++; },
        seekTo: async (t: number) => {
          messageElError = false;
          sought.push(t);
        },
      },
    }) as (clip: string, frame: number, exact: number | null, label: string) => void;

    // 1. Out-of-domain reading time (1.5 s > 1.0 s shared domain end) is refused with no seek.
    seekReading('inspect', 36, 1.5, 'inspected · folds worst');
    await Promise.resolve();
    expect(sought).toEqual([]);
    expect(pauses).toBe(1);
    expect(messages).toEqual([
      {
        text: 'Explicit time 1.5 s is outside the current range of 1 s. No substitute time was used.',
        error: true,
      },
    ]);

    // 2. Negative or non-finite time is also refused without seeking.
    seekReading('inspect', 0, -0.25, 'inspected · folds worst');
    await Promise.resolve();
    expect(sought).toEqual([]);
    expect(messages.at(-1)).toEqual({
      text: 'Explicit time -0.25 s is outside the current range of 1 s. No substitute time was used.',
      error: true,
    });

    // 3. In-domain reading time seeks normally and reports the reading time.
    seekReading('inspect', 12, 0.5, 'inspected · folds worst');
    await Promise.resolve();
    expect(sought).toEqual([0.5]);
    expect(messages.at(-1)).toEqual({
      text: 'Reading · inspected · folds worst → F12 · 0.5000 s',
      error: false,
    });
  } finally {
    if (prevDoc) Object.defineProperty(globalThis, 'document', prevDoc);
    else Reflect.deleteProperty(globalThis, 'document');
  }
});

test('#1304: Compare populateChestBones keeps selected and disabled-seeded row bones across picked-side reloads', () => {
  const chestCode = transpiler.transformSync(
    sliceBetween(workspaceSource, 'function populateChestBones(', 'function editExportSource('),
  );
  expect(sliceBetween(pairSource,'function setEditSide(', 'let pairGesture:').includes('populateChestBones();')).toBe(true);
  const nodes = new Map<string, MockElement>();
  const getEl = (id: string): MockElement => {
    let found = nodes.get(id);
    if (!found) {
      const tag = id.endsWith('-bone') ? 'SELECT' : id === 'lm-bones' ? 'DATALIST' : 'INPUT';
      found = new MockElement(id, tag);
      nodes.set(id, found);
    }
    return found;
  };
  const fakeDoc = {
    getElementById: (id: string) => getEl(id),
    querySelectorAll: () => [],
  };

  const prevDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const prevInput = Object.getOwnPropertyDescriptor(globalThis, 'HTMLInputElement');
  Object.defineProperty(globalThis, 'document', { value: fakeDoc, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'HTMLInputElement', { value: MockElement, configurable: true, writable: true });

  try {
    let bonesCatalog: string[] | null = ['root', 'rigid', 'mesh'];
    const bust = { name: 'bust_r', shape: 'circle' as const, cx: 10, cy: 10, r: 8, bone: 'mesh', spacing: 4, band: 6 };
    const status = {
      available: true,
      handoff: null,
      baseline: null,
      inputs: { config: 'rig/config.json', parts: 'rig/out', rig: 'rig/out/rig', configHash: 'cfg-hash' },
      parts: [{ name: 'mesh', regions: [bust] }],
      contour: { mesh: { contour: { tolerance: 2, margin: 2, spacing: 8, bridges: true, regions: [bust] }, r: 6 } },
      producer: { package: '@rig-c/parts', version: '1.42.0' },
      compiler: { package: 'rig-c', version: '2.64.1' },
      reason: null,
    } as unknown as RebuildStatusView;

    const harness = new Function(
      'scope',
      `with (scope) { ${chestCode}\nreturn {populateChestBones, updateChestMapping, renderChest}; }`,
    )({
      screenDom:fakeDoc, fillChestBones, renderChestForm, chestField, cropWorldMapping,
      option: (value: string, label: string) => new MockOption(value, label),
      evaluateChestForm,
      activeSetupBones: () => bonesCatalog,
      chestEvaluation: () => evaluateChestForm(chestField, cropWorldMapping({x:-40,y:0,width:80,height:64},{x:0,y:0}), bonesCatalog),
      stageCorrectionPart: null, chestFormPart: 'mesh', rebuildStatus: status,
      el: getEl, input: getEl, select: getEl,
      text: (id: string, value: string) => { getEl(id).textContent = value; },
      player: {bone: () => ({x:0,y:0})}, assets: {stage: {x:-40,y:0,width:80,height:64}},
      chestMapping: {available:false,reason:'none'},
      chestEditor:null,meshEditor:null,weightsView:null,bonesPanel:null,cutsPanel:null,clothPanel:null,
      renderDropNotices:()=>{},redrawOverlay:()=>{},
    });

    // Seed valid chest row fields and initial bone dropdowns
    harness.populateChestBones();
    getEl('chest-generator').value = 'rig-parts';
    getEl('chest-tolerance').value = '2';
    getEl('chest-margin').value = '2';
    getEl('chest-spacing').value = '8';
    getEl('chest-0-name').value = 'bust_r';
    getEl('chest-0-bone').value = 'mesh';
    getEl('chest-0-cx').value = '12';
    getEl('chest-0-cy').value = '10';
    getEl('chest-0-ax').value = '8';
    getEl('chest-0-ay').value = '8';
    getEl('chest-0-spacing').value = '4';
    getEl('chest-0-band').value = '6';
    harness.updateChestMapping();
    expect(getEl('chest-0-bone').value).toBe('mesh');
    expect(getEl('chest-status').textContent).toBe('bust_r → mesh · valid for export');

    // 1. Refreshing the shared controls after the edit-side model changes preserves the selected bone.
    harness.populateChestBones();
    harness.updateChestMapping();
    expect(getEl('chest-0-bone').value).toBe('mesh');
    expect(getEl('chest-status').textContent).toBe('bust_r → mesh · valid for export');

    // 2. A bone removed on reload clears the selection AND updates #chest-status so status never claims valid on Select bone.
    bonesCatalog = ['root', 'rigid'];
    harness.populateChestBones();
    harness.updateChestMapping();
    expect(getEl('chest-0-bone').value).toBe('');
    expect(getEl('chest-status').classList.contains('error')).toBe(true);

    // 3. Disabled row seeded before model bones arrive recovers its seeded bone once bones populate.
    bonesCatalog = null;
    harness.populateChestBones();
    expect(getEl('chest-0-bone').disabled).toBe(true);
    expect(getEl('chest-0-bone').value).toBe('');
    bonesCatalog = ['root', 'rigid', 'mesh'];
    harness.populateChestBones();
    expect(getEl('chest-0-bone').disabled).toBe(false);
    expect(getEl('chest-0-bone').value).toBe('mesh');
  } finally {
    if (prevDoc) Object.defineProperty(globalThis, 'document', prevDoc);
    else Reflect.deleteProperty(globalThis, 'document');
    if (prevInput) Object.defineProperty(globalThis, 'HTMLInputElement', prevInput);
    else Reflect.deleteProperty(globalThis, 'HTMLInputElement');
  }
});
}
