import {expect, test} from 'bun:test';
import {readFileSync} from 'node:fs';

const main = readFileSync(new URL('../web/main.ts', import.meta.url), 'utf8');
const transpiler = new Bun.Transpiler({loader:'ts'});

function between(start: string, end: string): string {
  const first = main.indexOf(start), last = main.indexOf(end, first);
  if (first < 0 || last <= first) throw new Error(`Missing rig lifecycle slice ${start} … ${end}`);
  return main.slice(first, last);
}

test('a disposed hosted rig releases late persistence without restarting playback', async () => {
  const resumed = Promise.withResolvers<void>();
  const events: string[] = [];
  const scope = {
    managed:false, suspended:true, disposed:false, editorWindow:{}, publicEditor:{},
    document:{body:{removeAttribute(){}}}, screenRoot:{inert:false}, workspace:null,
    host:null, partsOnly:false, persistence:null as {dispose():void}|null,
    rigActState:{jobProgress:null}, frameHandle:0, tick(){},
    requestAnimationFrame(){events.push('frame');return 1;},
    markScreenReady(){events.push('ready');},
    async setupPersistence(){
      await resumed.promise;
      scope.persistence = {dispose(){events.push('released');}};
    },
  };
  const body = transpiler.transformSync(between('async function resumeScreen()', 'function disposeScreen()'));
  const resume = new Function('scope', `with(scope){${body};return resumeScreen;}`)(scope);
  const pending = resume();
  await Promise.resolve();
  scope.disposed = true;
  resumed.resolve();
  await pending;
  expect(events).toEqual(['released']);
  expect(scope.persistence).toBeNull();
  expect(scope.suspended).toBe(true);
  expect(scope.screenRoot.inert).toBe(true);
});

test('a disposed rig cannot attach or acknowledge its hosted publication after navigation restores', async () => {
  const noop = () => {};
  const setup = between('      await restorePublicationNavigation();', '\n    }\n  } catch (error)');
  const body = transpiler.transformSync(`async function settle(){${setup}}`);
  const settle = new Function('scope', `with(scope){${body};return settle();}`);
  for (const replace of [false,true]) {
    const restored = Promise.withResolvers<void>();
    const events: string[] = [];
    const scope = {
      restorePublicationNavigation:()=>restored.promise, disposed:false,
      markScreenReady:()=>events.push('ready'),
      host:{record:{},attach:()=>events.push('attach'),displayed:()=>events.push('displayed')},
      data:{manifest:{model:'rig.json'}}, hostAttached:false,
      renderRecordForms:noop, renderPendingSubjects:noop, setJobProgress:noop, syncJobActRow:noop,
      suspendScreen:noop, resumeScreen:noop, disposeScreen:noop, showInspector:noop,
    };
    const pending = settle(scope);
    scope.disposed = replace;
    restored.resolve();
    await pending;
    expect(events).toEqual(replace?[]:['ready','attach','displayed']);
  }
});

test('disposing a rig invalidates queued reference callbacks and releases its video', () => {
  const generation = between('let referenceGeneration = 0;', 'const audioPlaying = new Set<HTMLAudioElement>();');
  const disposeBody = between('function disposeScreen()', "window.addEventListener('pagehide',disposeScreen");
  const body = transpiler.transformSync(generation + disposeBody);
  for (const managed of [false,true]) {
    const events: string[] = [];
    const noop = () => {};
    const video = {
      onloadedmetadata:noop as (()=>void)|null, onerror:noop as (()=>void)|null,
      pause:()=>events.push('pause'), removeAttribute:(name:string)=>events.push(name),
      load:()=>events.push('load'),
    };
    const scope = {
      managed, video, viewDisposers:[] as (()=>void)[], disposed:false, paired:false,
      checkpointPair:null, releaseInterview:null, suspendScreen:noop, lifecycle:new AbortController(),
      releaseResume:undefined, persistence:null, disconnectLive:undefined, comments:null, partsSubject:null,
      parts:{dispose:()=>events.push('parts')},
      turnPad:null, inspectorBlocks:null, inspectorTabs:null, workspace:null, controlDispose:null, appearance:null,
      rigInspector:{actBar:{dispose:noop}}, shell:{dispose:noop}, handoffRefresh:{cancel:noop},
      overlays:null, player:null, assets:null,
    };
    const mount = new Function('scope', `with(scope){${body};return {disposeScreen,generation:()=>referenceGeneration};}`)(scope);
    const held = mount.generation();
    const pending = () => {if(mount.generation()===held)events.push('stale');};
    video.onloadedmetadata = pending;
    mount.disposeScreen();
    mount.disposeScreen();
    pending();
    expect(events).toEqual(['parts','pause','src','load']);
    expect(video.onloadedmetadata).toBeNull();
    expect(video.onerror).toBeNull();
  }
});
