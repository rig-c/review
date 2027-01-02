import {expect, test} from 'bun:test';
import {
  bindOwnedHandler,
  createManagedControlBinder,
  createScreenLanguageRegistry,
  disposeAudioElements,
  mountPairedChromeCleanup,
  scheduleNextFrame,
} from '../web/main-dom-lifecycle.ts';
import {createRigStageContext, type RigStageDirectDeps} from '../web/main-stage-context.ts';
import {createPairScreenContext, type PairScreenExtraDeps} from '../web/main-pair-wiring.ts';
import {createMainAnimationInspectionHandlers, mountMainOverlays, readMainDirectionSnapshot} from '../web/main-screen-bindings.ts';
import type {RigScreenPorts} from '../web/rig-screen-ports.ts';
import type {ControlCommand} from '../src/control.ts';

test('language registry deduplicates subscriptions and releases every listener on dispose', () => {
  let active = true;
  let domApplies = 0;
  const listeners = new Set<() => void>();
  let unsubs = 0;
  const subscribe = (fn: () => void) => {
    listeners.add(fn);
    let gone = false;
    return () => {
      if (gone) return;
      gone = true;
      unsubs++;
      listeners.delete(fn);
    };
  };
  const registry = createScreenLanguageRegistry(() => active, () => { domApplies++; }, subscribe);
  let alpha = 0;
  let beta = 0;
  const onAlpha = () => { alpha++; };
  const onBeta = () => { beta++; };

  const releaseAlpha = registry.onScreenLanguage(onAlpha);
  expect(registry.onScreenLanguage(onAlpha)).toBe(releaseAlpha);
  registry.onScreenLanguage(onBeta);
  expect(listeners.size).toBe(2);

  for (const fn of listeners) fn();
  expect([alpha, beta]).toEqual([1, 1]);

  active = false;
  for (const fn of listeners) fn();
  expect([alpha, beta]).toEqual([1, 1]);

  registry.setLanguageOnScreen();
  expect([domApplies, alpha, beta]).toEqual([1, 2, 2]);

  releaseAlpha();
  releaseAlpha();
  expect([listeners.size, unsubs]).toEqual([1, 1]);

  registry.dispose();
  registry.dispose();
  expect([listeners.size, unsubs]).toEqual([0, 2]);

  registry.setLanguageOnScreen();
  const postDisposeRelease = registry.onScreenLanguage(() => { alpha++; });
  postDisposeRelease();
  expect([domApplies, alpha, listeners.size]).toEqual([1, 2, 0]);
});

test('disposeAudioElements clears the set before pausing so reentrant callbacks stay safe', () => {
  const paused: string[] = [];
  const audioSet = new Set<HTMLAudioElement>();
  const makeAudio = (id: string) => ({
    pause() {
      paused.push(id + ':' + audioSet.size);
    },
  }) as unknown as HTMLAudioElement;
  audioSet.add(makeAudio('intro'));
  audioSet.add(makeAudio('step'));

  disposeAudioElements(audioSet);
  disposeAudioElements(audioSet);
  expect(audioSet.size).toBe(0);
  expect(paused).toEqual(['intro:0', 'step:0']);
});

test('bindOwnedHandler releases only its own callback and preserves replacements', () => {
  const target: {onclick: (() => void) | null} = {onclick: null};
  const first = () => {};
  const replacement = () => {};

  const releaseFirst = bindOwnedHandler(target, 'onclick', first);
  expect(target.onclick).toBe(first);
  target.onclick = replacement;
  releaseFirst();
  expect(target.onclick).toBe(replacement);

  const releaseSecond = bindOwnedHandler(target, 'onclick', first);
  releaseSecond();
  expect(target.onclick).toBeNull();
});

test('scheduleNextFrame suppresses follow-up frames once eligibility drops', () => {
  const queued: FrameRequestCallback[] = [];
  const request = (cb: FrameRequestCallback) => {
    queued.push(cb);
    return queued.length;
  };
  const tick: FrameRequestCallback = () => {};

  expect(scheduleNextFrame(() => false, request, tick)).toBe(0);
  expect(queued).toHaveLength(0);
  expect(scheduleNextFrame(() => true, request, tick)).toBe(1);
  expect(queued).toEqual([tick]);
});

test('managed control binder replaces prior connections and balances work count on rejection', async () => {
  const events: string[] = [];
  let work = 0;
  let capturedApply: ((cmd: ControlCommand, signal: AbortSignal) => Promise<void>) | undefined;
  let seq = 0;
  const connect = (adapter: {apply: (cmd: ControlCommand, signal: AbortSignal) => Promise<void>}) => {
    const id = ++seq;
    capturedApply = adapter.apply;
    events.push('connect:' + id);
    return () => { events.push('dispose:' + id); };
  };
  const binder = createManagedControlBinder({
    managed: true,
    screenRoot: {} as HTMLElement,
    isActive: () => true,
    onWorkChange: delta => { work += delta; },
    connect: connect as unknown as typeof import('../web/control.ts').connectControl,
  });

  binder.bind({
    sourceHash: 'h1',
    mode: 'single',
    route: path => path,
    headers: () => new Headers(),
    observe: () => ({} as never),
    apply: async () => { throw new Error('boom'); },
    onStatus: () => {},
  });
  await expect(capturedApply!({type: 'layout'} as ControlCommand, new AbortController().signal)).rejects.toThrow('boom');
  expect(work).toBe(0);

  binder.bind({
    sourceHash: 'h2',
    mode: 'single',
    route: path => path,
    headers: () => new Headers(),
    observe: () => ({} as never),
    apply: async () => { events.push('applied'); },
    onStatus: () => {},
  });
  await capturedApply!({type: 'layout'} as ControlCommand, new AbortController().signal);
  expect(work).toBe(0);
  expect(events).toEqual(['connect:1', 'dispose:1', 'connect:2', 'applied']);

  binder.dispose();
  binder.dispose();
  expect(events).toEqual(['connect:1', 'dispose:1', 'connect:2', 'applied', 'dispose:2']);
});

test('mountPairedChromeCleanup removes footer, hides single-only nodes, and relabels shared transport', () => {
  const attrs = new Map<string, Map<string, string>>();
  let footerRemoved = false;
  const nodeFor = (key: string) => ({
    id: key,
    setAttribute(name: string, value: string) {
      let map = attrs.get(key);
      if (!map) attrs.set(key, map = new Map());
      map.set(name, value);
    },
    remove() {
      if (key === '.stage-footer') footerRemoved = true;
    },
  });
  const nodes = new Map<string, ReturnType<typeof nodeFor>>();
  const lookup = (key: string) => {
    let node = nodes.get(key);
    if (!node) nodes.set(key, node = nodeFor(key));
    return node;
  };
  const app = {
    querySelector: (selector: string) => lookup(selector),
  } as unknown as HTMLElement;
  const el = (id: string) => lookup(id) as unknown as HTMLElement;
  const screenDom = {
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
  } as unknown as Pick<Document, 'getElementById' | 'querySelector' | 'querySelectorAll'>;

  mountPairedChromeCleanup(app, el, screenDom);

  expect(footerRemoved).toBe(true);
  expect(lookup('time-label').id).toBe('time');
  expect(attrs.get('scrub')?.get('aria-label')).toBe('Shared comparison time');
  expect(attrs.get('.review-summary')?.get('hidden')).toBe('');
  expect(attrs.get('#animation-select')?.get('hidden')).toBe('');
  expect(attrs.get('#block-tab-report-panel')?.get('hidden')).toBe('');
});

test('stage and pair contexts keep live getters/setters without copying snapshots', () => {
  let time = 1.5;
  let duration = 4;
  let partsOnly = false;
  let mayRenderNow = false;
  let pairDataValue: RigScreenPorts['pairData'] = null;
  let editSideValue: RigScreenPorts['editSide'] = 'a';
  let switchingSideValue = false;
  let idleAdjustValue: RigScreenPorts['idleAdjust'] = null;

  const ports = {
    get time() { return time; },
    set time(v: number) { time = v; },
    get duration() { return duration; },
    set duration(v: number) { duration = v; },
    get pairData() { return pairDataValue; },
    get editSide() { return editSideValue; },
    get idleAdjust() { return idleAdjustValue; },
  } as unknown as RigScreenPorts;

  const direct = {
    getPartsOnly: () => partsOnly,
    getMayRender: () => mayRenderNow,
    getViewDisposers: () => [],
    getLayers: () => ({images: true, mesh: false, bones: false, meshOpacity: 0.65}),
    setLastOverlay: () => {},
  } as unknown as RigStageDirectDeps;

  const stage = createRigStageContext(() => ports, direct);
  expect(stage.time).toBe(1.5);
  time = 2.25;
  expect(stage.time).toBe(2.25);
  stage.duration = 6;
  expect(duration).toBe(6);
  expect(stage.partsOnly).toBe(false);
  partsOnly = true;
  expect(stage.partsOnly).toBe(true);
  expect(stage.mayRender()).toBe(false);
  mayRenderNow = true;
  expect(stage.mayRender()).toBe(true);
  expect(stage.previousBuildCamera).toBeNull();
  stage.previousBuildSelection = 3;
  expect(stage.previousBuildSelection).toBe(3);

  const pairContext = createPairScreenContext(ports, {
    getActivation: () => 7,
    getEditRevision: () => 2,
    setEditRevision: () => {},
    setEditSide: (value: RigScreenPorts['editSide']) => { editSideValue = value; },
    getSwitchingSide: () => switchingSideValue,
    setSwitchingSide: (value: boolean) => { switchingSideValue = value; },
    setPairData: (value: RigScreenPorts['pairData']) => { pairDataValue = value; },
    setPairRebuildOwner: () => {},
    setOverlays: () => {},
    setPairTransport: () => {},
    setPairReview: () => {},
    setReferenceSize: () => {},
    setIdleAdjust: (value: RigScreenPorts['idleAdjust']) => { idleAdjustValue = value; },
    setDialAdjust: () => {},
    setAnimAdjust: () => {},
    setData: () => {},
  } as unknown as PairScreenExtraDeps);

  expect(pairContext.activation).toBe(7);
  pairContext.editSide = 'b';
  expect(editSideValue as RigScreenPorts['editSide']).toBe('b');
  pairContext.switchingSide = true;
  expect(switchingSideValue).toBe(true);
  const adjustFn = () => ({});
  pairContext.idleAdjust = adjustFn;
  expect(idleAdjustValue as RigScreenPorts['idleAdjust']).toBe(adjustFn);
});

test('mountMainOverlays creates one single overlay or both paired overlays', () => {
  const mkNode = () => ({style: {visibility: '', pointerEvents: ''}, getContext: () => null}) as unknown as HTMLElement;
  const nodes = new Map<string, HTMLElement>();
  const el = <T extends HTMLElement = HTMLElement>(id: string): T => {
    let node = nodes.get(id);
    if (!node) nodes.set(id, node = mkNode());
    return node as T;
  };
  const pairOverlays: Partial<Record<'a' | 'b', import('../web/rig-overlays.ts').RigOverlays>> = {};

  const single = mountMainOverlays(false, el, pairOverlays);
  expect(single).not.toBeNull();
  expect(Object.keys(pairOverlays)).toEqual([]);
  single?.dispose();

  const paired = mountMainOverlays(true, el, pairOverlays);
  expect(paired).toBeNull();
  expect(Object.keys(pairOverlays).sort()).toEqual(['a', 'b']);
  pairOverlays.a?.dispose();
  pairOverlays.b?.dispose();
});

test('direction snapshot and animation inspection seek guard enforce live source bounds', () => {
  const messages: Array<[string, boolean | undefined]> = [];
  const ports = {
    inspectedModel: {url: 'https://example.test/rig.model.json'},
    stageSource: null,
    stageModelHash: 'abc123',
    player: {sets: () => [{name: 'default'}]},
    turnPad: {state: {dials: ['yaw']}},
    data: {
      manifest: {model: 'rig.model.json', revision: 'r1'},
      sourceHash: 'src',
      reviewedSource: {runtimeVersion: '4.3'},
      direction: undefined,
      scene: undefined,
    },
    select: () => ({value: 'default'}),
    duration: 2.5,
    pairTransport: null,
    animation: 'walk',
    message: (value: string, error?: boolean) => { messages.push([value, error]); },
  } as unknown as RigScreenPorts;

  const snap = readMainDirectionSnapshot(ports);
  expect(snap.model).toEqual({path: 'rig.model.json', sha256: 'abc123', inspected: true});
  expect(snap.dials).toEqual(['yaw'] as unknown as typeof snap.dials);
  expect(snap.sets).toEqual(['default']);

  const sought: number[] = [];
  const handlers = createMainAnimationInspectionHandlers(ports, {
    setAnimAdjust: () => {},
    stageJobs: () => ({} as never),
    seekMarker: (_anim, exact) => { sought.push(exact); },
  });
  handlers.seek(-0.1);
  handlers.seek(Number.NaN);
  handlers.seek(3);
  handlers.seek(1.25);
  expect(sought).toEqual([1.25]);
  expect(messages).toHaveLength(3);
  expect(messages.every(([msg, err]) => msg.startsWith('KEY_TIME_OUT_OF_DOMAIN') && err === true)).toBe(true);
});
