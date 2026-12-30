import {controllerSource} from './helpers/rig-controller-source.ts';
import { expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { cropWorldMapping } from '../src/chest-regions.ts';
import { createWindModel, environmentFor, RUNTIME_START } from '../src/environment.ts';
import { chestField,populateChestBones as fillChestBones,renderChestForm } from '../web/chest-editor.ts';
import { createReadingSeek } from '../web/readings-panel.ts';
import { refreshPhysicsRows } from '../web/physics-panel.ts';
import { refreshIdleRows } from '../web/idle-panel.ts';
import { evaluateChestForm } from '../web/chest-regions-tool.ts';
import { bindEnvironmentInputs } from '../web/environment-world.ts';
import { composeStageAdjust } from '../web/preview.ts';
import { type RebuildStatusView } from '../web/rebuild-client.ts';

const workspaceSource = await readFile(new URL('../web/main.ts', import.meta.url), 'utf8')+controllerSource('playback-screen','stage-jobs-screen');
const pairSource = await readFile(new URL('../web/pair-screen.ts', import.meta.url), 'utf8');
const transpiler = new Bun.Transpiler({ loader: 'ts' });

function sliceBetween(source: string, startMarker: string, endMarker: string): string {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start);
  if (start < 0 || end <= start) {
    throw new Error(`Slice markers not found: ${startMarker} .. ${endMarker}`);
  }
  return source.slice(start, end);
}

class MockOption {
  value: string;
  textContent: string;
  constructor(value: string, label: string) {
    this.value = value;
    this.textContent = label;
  }
}

class MockElement {
  id: string;
  tagName: string;
  type = 'text';
  checked = false;
  readOnly = false;
  disabled = false;
  hidden = false;
  textContent = '';
  title = '';
  dataset: Record<string, string> = {};
  children: MockOption[] = [];
  private _value = '';
  private classes = new Set<string>();

  classList = {
    add: (...names: string[]) => { for (const n of names) this.classes.add(n); },
    remove: (...names: string[]) => { for (const n of names) this.classes.delete(n); },
    toggle: (name: string, force?: boolean) => {
      const on = force ?? !this.classes.has(name);
      if (on) this.classes.add(name);
      else this.classes.delete(name);
      return on;
    },
    contains: (name: string) => this.classes.has(name),
  };

  constructor(id: string, tagName = 'INPUT') {
    this.id = id;
    this.tagName = tagName;
  }

  get value(): string {
    return this._value;
  }

  set value(next: string) {
    if (this.tagName === 'SELECT') {
      if (this.children.some(opt => opt.value === next)) {
        this._value = next;
      } else if (next === '') {
        this._value = this.children[0]?.value ?? '';
      }
      return;
    }
    this._value = next;
  }

  replaceChildren(...nodes: MockOption[]): void {
    this.children = [...nodes];
    if (this.tagName === 'SELECT') {
      this._value = this.children[0]?.value ?? '';
    }
  }

  append(...nodes: MockOption[]): void {
    const wasEmpty = this.children.length === 0;
    this.children.push(...nodes);
    if (this.tagName === 'SELECT' && wasEmpty && this._value === '' && this.children.length > 0) {
      this._value = this.children[0]!.value;
    }
  }
}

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

test('#1305: Compare refreshPhysics tells the Idle panel why a side without a producer handoff is unavailable', () => {
  const physicsCode = transpiler.transformSync(
    sliceBetween(workspaceSource, 'function refreshPhysics()', 'function boneSetup('),
  );
  expect(sliceBetween(pairSource,'function setEditSide(', 'let pairGesture:').includes('refreshPhysics();')).toBe(true);
  const makeFns = new Function('scope', `with (scope) { ${physicsCode}; return { refreshPhysics }; }`);

  let state: any;
  const physicsLoads: unknown[] = [];
  const idleLoads: Array<{ idle: unknown; reason: string | null }> = [];
  const texts = new Map<string, string>();

  const { refreshPhysics } = makeFns({
    physicsPanel: { load: (rows: unknown) => physicsLoads.push(rows) },
    idlePanel: {
      load: (idle: unknown, reason: string | null) => idleLoads.push({ idle, reason }),
      model: () => {},
    },
    get inspectedDocument(){ return state.inspectedDocument; },
    get inspectedDocumentReason(){ return state.inspectedDocumentReason; },
    get rebuildStatus(){ return state.rebuildStatus; },
    stageDocumentSet:false,
    text: (id: string, val: string) => texts.set(id, val),
    refreshPhysicsRows,refreshIdleRows,
    boneSetup: () => ({ names: [], get: () => undefined }),
  }) as { refreshPhysics: () => void };

  // Side A has a valid handoff and idle tracks.
  const idleTrackStatus = { source: { available: true, source: { duration: 2, tracks: [] } }, keying: { keys: 'direct', source: 'motion' } };
  state = {
    inspectedDocument: { bones: [{ name: 'root' }, { name: 'mesh', parent: 'root' }] },
    inspectedDocumentReason: null,
    rebuildStatus: {
      available: true,
      inputs: { config: 'rig/config.json', parts: 'rig/out', rig: 'rig/out/rig', configHash: 'h' },
      producer: { package: '@rig-c/parts', version: '1.42.0' },
      constraints: [],
      idle: idleTrackStatus,
      reason: null,
    },
  };
  refreshPhysics();
  expect(idleLoads).toEqual([{ idle: idleTrackStatus, reason: null }]);

  // Switching to Side B without a producer handoff clears Side A's tracks and passes Side B's refusal reason.
  const missingConfigReason = 'MODELING_INPUT_UNAVAILABLE: config.json — looked at config.json, rig/config.json';
  state = {
    inspectedDocument: { bones: [{ name: 'root' }, { name: 'mesh', parent: 'root' }] },
    inspectedDocumentReason: null,
    rebuildStatus: {
      available: false,
      inputs: null,
      producer: null,
      constraints: null,
      idle: null,
      reason: missingConfigReason,
    },
  };
  refreshPhysics();
  expect(idleLoads.at(-1)).toEqual({ idle: null, reason: missingConfigReason });

  // Fallback when reason is null on a handoff-less status uses the existing IDLE_TRACKS_UNAVAILABLE refusal.
  state = {
    ...state,
    rebuildStatus: { ...state.rebuildStatus, reason: null },
  };
  refreshPhysics();
  expect(idleLoads.at(-1)).toEqual({ idle: null, reason: 'IDLE_TRACKS_UNAVAILABLE: no producer handoff' });
});

test('#1363 C2: a paused Animate A→B switch transfers Environment before presenting the held pose', () => {
  const code = transpiler.transformSync([
    sliceBetween(pairSource, 'const pairMode=', 'const pairBinding='),
    sliceBetween(workspaceSource, 'const toolSide=', 'const pairToolBusy='),
    sliceBetween(pairSource, 'function setEditSide(', 'let pairGesture:'),
    sliceBetween(workspaceSource, 'function applyEnvironment(', 'const environmentPanel='),
    sliceBetween(workspaceSource, 'function setAdjust(', '/** #106:'),
  ].join('\n'));
  const makeSwitch = new Function('scope', `const live=scope; with (scope) { ${code}; return setEditSide; }`);

  type Side = 'a' | 'b';
  type World = ReturnType<typeof environmentFor>;
  const held = 1.25;
  const wind = createWindModel();
  wind.setBase(12);
  const engaged: World = { wind: [12, 0], gravity: [0, 1.5] };
  const actions: unknown[][] = [];
  const makePlayer = (side: Side, initial: World) => {
    let world = initial;
    return {
      current: 'inspect',
      time: held,
      adjust: null,
      environment(next?: World | null) {
        if (next !== undefined) {
          actions.push([side, 'environment', next]);
          world = next ?? RUNTIME_START;
        }
        return world;
      },
      seek(to: number) {
        actions.push([side, 'seek', to, world]);
        this.time = to;
      },
      draw() { actions.push([side, 'draw', this.time, world]); },
    };
  };
  const pairPlayers = { a: makePlayer('a', engaged), b: makePlayer('b', RUNTIME_START) };
  const referenceActions: string[] = [];
  const recordReference = (action: string) => () => { referenceActions.push(action); };
  const watchReference = <T extends object>(target: T): T => new Proxy(target, {
    set: (object, key, value) => {
      referenceActions.push(`write ${String(key)}`);
      return Reflect.set(object, key, value);
    },
  });
  const video = watchReference({
    currentTime: held, paused: true,
    play: recordReference('video.play'), pause: recordReference('video.pause'),
  });
  const pairTransport = watchReference({
    time: held,
    get playing() { return !video.paused; },
    play: recordReference('transport.play'), pause: recordReference('transport.pause'),
    seekTo: recordReference('transport.seekTo'),
  });
  const noop = () => {};
  const renderEnvironment = noop;
  const fields = new Map([['environment-applied', new MockElement('environment-applied')], ['gravity', new MockElement('gravity')]]);
  fields.get('environment-applied')!.checked = true;
  fields.get('gravity')!.value = '1.5';
  const environment = bindEnvironmentInputs(id => fields.get(id)!, wind, () => [], renderEnvironment);
  const stageLayout = new MockElement('stage-layout');
  const scope = {
    ...environment, wind, environmentFor, renderEnvironment, composeStageAdjust,
    paired: true, screenDom:{}, inputRoot:{}, selectedInspector: () => 'playback', pairTransport, video,
    editSide: 'a', editRevision: 0, switchingSide: false, pairGesture: null, pairStepped: false, time: 0,
    pairPlayers, player: pairPlayers.a, setData(value: unknown) { this.data = value; }, pairData: { b: { feedbackCatalog: {} } }, data: null as unknown,
    sideBuilds: { a: {}, b: {} }, sideInputs: {}, defaultSideInputs: {}, sideAnimation: {},
    pairAssets: {}, assets: null, pairOverlays: {}, overlays: null, pairScales: { b: 1 },
    viewport: { state: { rigScale: 1 } }, pairTurnAdjust: {},
    idleAdjust: null, dialAdjust: null, animAdjust: null, turnAdjust: null,
    parts: {
      value: () => null,
      present: (side: Side) => {
        const rig = pairPlayers[side];
        actions.push([side, 'present', rig.time, rig.environment()]);
      },
    },
    captureSideBuild: () => ({}), captureEditorInputs: () => ({}), restoreSideBuild: noop, restoreInputs: noop,
    pairJobsUI: { leave: noop, enter: noop }, pairSideData: (side: unknown) => side,
    el: (id: string) => id === 'stage-layout' ? stageLayout : null,
    animationPanel: null, physicsPanel: null, bonesPanel: null, cutsPanel: null, clothPanel: null,
    idlePanel: null, rigFieldsPanel: null, meshPanel: null, meshEditor: null, weightsView: null,
    readingsPanel: null, readingsJob: null, rebuildStatus: null, persistence: null,
    pairRequirementsCatalog: { b: {} }, requirementsPanel: null, appliedOnStage: null,
    movePairHandles: noop, populateChestBones: noop, refreshPhysics: noop, refreshAnimationInspection: noop,
    updateChestMapping: noop, renderReadingTicks: noop, writeRebuildDraft: noop, renderApplied: noop,
    renderStrip: noop, refreshDensityStrip: noop, projectPairParts: noop, redrawOverlay: noop,
  };

  makeSwitch(scope)('b');

  expect(scope.player).toBe(pairPlayers.b);
  expect(stageLayout.dataset.editSide).toBe('b');
  expect(actions).toEqual([
    ['a', 'environment', null],
    ['a', 'seek', held, RUNTIME_START],
    ['a', 'draw', held, RUNTIME_START],
    ['a', 'present', held, RUNTIME_START],
    ['b', 'environment', engaged],
    ['b', 'seek', held, engaged],
    ['b', 'draw', held, engaged],
    ['b', 'present', held, engaged],
  ]);
  expect(referenceActions).toEqual([]);
  expect(video.currentTime).toBe(held);
  expect(pairTransport.playing).toBe(false);
});
