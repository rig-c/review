import { expect, test } from 'bun:test';
import { createWindModel, environmentFor, RUNTIME_START } from '../src/environment.ts';
import { refreshPhysicsRows } from '../web/physics-panel.ts';
import { refreshIdleRows } from '../web/idle-panel.ts';
import { bindEnvironmentInputs } from '../web/environment-world.ts';
import { composeStageAdjust } from '../web/preview.ts';
import { MockElement, pairSource, sliceBetween, transpiler, workspaceSource } from './compare-picked-fixture.ts';
import { registerPickedControls } from './compare-picked-controls.ts';

registerPickedControls();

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
