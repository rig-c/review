import { describe, expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { loadModel, RigPlayer, type ModelAssets } from '@rig-c/play';
import { commonDomain, compareSeekStep, feedbackTrace, inspectionFrame, seekSynchronizedPair, type CompareTrace } from '../src/compare-playhead.ts';
import { bindPairTransport } from '../web/pair-transport.ts';

async function fixture(): Promise<ModelAssets> {
  const bytes = await readFile(new URL('./fixtures/compare-probe/skeleton.model.json', import.meta.url), 'utf8');
  // Keep fetch's actual public type/properties; only this fixture's file IO is
  // substituted. The published loader/parser and player/poser run unchanged.
  const fileFetch = new Proxy(fetch, { apply: () => Promise.resolve(new Response(bytes)) });
  return loadModel({ modelUrl: 'http://fixture.invalid/probe.model.json', fetch: fileFetch, setsUrl: null });
}

function player(assets: ModelAssets): RigPlayer {
  // Bone-only fixture has no slots/pages. This is a layout boundary, not a
  // player, bone, time, seek, renderer or core-method mock.
  const root = { style: { clipPath: '' } } as unknown as HTMLElement;
  const value = new RigPlayer(root, assets, { seekStep: compareSeekStep, meshBackend: 'canvas2d' });
  value.environment(null); value.play('inspect', { loop: false }); value.pause(); return value;
}

describe('reference-locked compare playhead', () => {
  test('#1200 formats the shared range label and preserves the exact input bounds', async () => {
    const end = 10 / 3, assets = await fixture(), a = player(assets), b = player(assets);
    try {
      await withPairTransport(bindPairTransport, {a, b}, end, app => {
        expect(app.labels.get('domain')).toBe('Shared range 0–3.3333 s · Neither side is independently clamped or looped');
        expect(['scrub', 'time-input'].map(id => app.control(id).max)).toEqual([String(end), String(end)]);
      });
    } finally {
      a.dispose(); b.dispose(); assets.dispose();
    }
  });

  test('feedback requires a current successful pair and becomes ineligible after a seek or failure', () => {
    const success: CompareTrace = { reference: .25, a: .25, b: .25, source: 'video-frame' };
    expect(feedbackTrace(false, false, null)).toBeNull();
    expect(feedbackTrace(true, false, success)).toBe(success);
    expect(feedbackTrace(true, true, success)).toBeNull();
    // A failed pair clears its trace and readiness; the previous success cannot
    // supply feedback context even if retained in the diagnostic history.
    expect(feedbackTrace(false, false, null)).toBeNull();
    expect(feedbackTrace(false, false, success)).toBeNull();
    expect(feedbackTrace(true, false, null)).toBeNull();
  });

  test('frame badges interpret the validated reference timestamp, preserving actual runtime ULP separately', () => {
    const mediaTime = 100 / 24;
    const success: CompareTrace = { reference: mediaTime, a: mediaTime - 1e-14, b: mediaTime - 1e-14, source: 'video-frame' };
    expect(inspectionFrame({ kind: 'uniform', fps: 24, frame0: 0, frameCount: 101 }, success)).toBe(100);
    expect(inspectionFrame({ kind: 'samples', frameTimes: [0, mediaTime] }, success)).toBe(1);
    expect(success.a).toBeLessThan(success.reference);
    expect(inspectionFrame(null, success)).toBeNull();
    expect(inspectionFrame({ kind: 'uniform', fps: 24, frame0: 0, frameCount: 101 }, null)).toBeNull();
  });

  test('shared domain is the intersection and never accepts an individual overrun', async () => {
    const assets = await fixture(), a = player(assets), b = player(assets);
    try {
      const domain = commonDomain(2.4, 2, 1.5); expect(domain).toEqual({ start: 0, end: 1.5 });
      expect(() => commonDomain(Infinity, 2, 2)).toThrow('finite');
      expect(() => commonDomain(2, -1, 2)).toThrow('finite');
      expect(() => seekSynchronizedPair({ time: 1.501, source: 'video-frame' }, a, b, domain)).toThrow('outside shared domain');
      expect(a.time).toBe(0); expect(b.time).toBe(0);
      expect(() => seekSynchronizedPair({ time: -.001, source: 'current-time' }, a, b, domain)).toThrow('outside shared domain');
      expect(a.time).toBe(0); expect(b.time).toBe(0);
    } finally { a.dispose(); b.dispose(); assets.dispose(); }
  });

  test('actual public RigPlayers seek equal media times with fresh-control bone poses, including backward/repeated/end samples', async () => {
    const assetsA = await fixture(), assetsB = await fixture(), a = player(assetsA), b = player(assetsB);
    const traces: { reference: number; a: number; b: number; source: string }[] = [];
    try {
      const durationA = assetsA.animations.find(value => value.name === 'inspect')!.duration;
      const durationB = assetsB.animations.find(value => value.name === 'inspect')!.duration;
      const domain = commonDomain(2.4, durationA, durationB);
      const poses = new Map<number, ReturnType<RigPlayer['bone']>>();
      for (const time of [0, .037, 1.001, .25, 1.001, 0, domain.end]) {
        const trace = seekSynchronizedPair({ time, source: 'video-frame' }, a, b, domain); traces.push(trace);
        expect(trace.reference).toBe(time); expect(trace.a).toBeCloseTo(time, 12); expect(trace.b).toBe(trace.a);
        const control = player(assetsA);
        try {
          control.seek(time); control.draw();
          expect(a.bone('probe')).toEqual(control.bone('probe'));
          expect(b.bone('probe')).toEqual(control.bone('probe'));
          expect(a.posedFrame().order).toHaveLength(0);
          const previous = poses.get(time);
          if (previous !== undefined) expect(a.bone('probe')).toEqual(previous);
          poses.set(time, { ...a.bone('probe') });
        } finally { control.dispose(); }
      }
      expect(poses.get(0)).not.toEqual(poses.get(1.001));
      console.log('compare public-runtime traces (reference / a / b):', JSON.stringify(traces));
    } finally { a.dispose(); b.dispose(); assetsA.dispose(); assetsB.dispose(); }
  });

  test('a real player seek refusal produces no successful pair', async () => {
    const assets = await fixture(), a = player(assets), b = player(assets);
    try {
      b.play('inspect', { track: 1, loop: false });
      expect(b.composed).toBe(true);
      expect(() => seekSynchronizedPair({ time: .2, source: 'video-frame' }, a, b, commonDomain(2, 2, 2))).toThrow('seek');
    } finally { a.dispose(); b.dispose(); assets.dispose(); }
  });
});

class VideoAdapter extends EventTarget {
  paused = true;
  seeking = false;
  actual = .5;
  private position = 0;
  private serial = 0;
  private callbacks = new Map<number, VideoFrameRequestCallback>();

  pause() { this.paused = true; }
  get currentTime() { return this.position; }
  set currentTime(value: number) {
    this.position = value;
    this.seeking = true;
    queueMicrotask(() => {
      this.seeking = false;
      this.dispatchEvent(new Event('seeked'));
      for (const [id, callback] of this.callbacks) {
        this.callbacks.delete(id);
        callback(0, {mediaTime: this.actual} as VideoFrameCallbackMetadata);
      }
    });
  }
  requestVideoFrameCallback(callback: VideoFrameRequestCallback) {
    const id = ++this.serial;
    this.callbacks.set(id, callback);
    return id;
  }
  cancelVideoFrameCallback(id: number) { this.callbacks.delete(id); }
  get pendingCallbacks() { return this.callbacks.size; }
}

async function withPairTransport(
  bind: typeof bindPairTransport,
  players: Record<'a' | 'b', RigPlayer>,
  end: number,
  check: (app: {
    video: VideoAdapter;
    transport: ReturnType<typeof bindPairTransport>;
    labels: Map<string, string>;
    control: (id: string) => {max: string; disabled: boolean};
  }) => void | Promise<void>,
) {
  const video = new VideoAdapter(), labels = new Map<string, string>(), lifetime = new AbortController();
  const makeControl = () => ({
    max: '', value: '', textContent: '', disabled: false,
    setAttribute() {}, querySelector() { return null; }, classList: {toggle() {}},
  });
  const controls = new Map<string, ReturnType<typeof makeControl>>();
  const control = (id: string) => {
    let value = controls.get(id);
    if (!value) controls.set(id, value = makeControl());
    return value;
  };
  type Host = Parameters<typeof bindPairTransport>[0];
  const data = {a: {}, b: {}, animation: 'inspect', sourceHash: 'pair', reference: {sha256: 'ref'}};
  const oldDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', {configurable: true, value: new EventTarget()});
  try {
    const transport = bind({
      data: data as Host['data'], access: {route: path => path} as Host['access'],
      video: video as unknown as HTMLVideoElement, signal: lifetime.signal,
      el: <T extends HTMLElement>(id: string) => control(id) as unknown as T,
      input: id => control(id) as unknown as HTMLInputElement,
      select: id => control(id) as unknown as HTMLSelectElement,
      button: id => control(id) as unknown as HTMLButtonElement,
      api: async <T>() => ({
        available: true, sourceHash: data.sourceHash, referenceSha256: data.reference.sha256,
        video: {frames: [0, .5, 1].map((time, index) => ({index, time})), duration: 1.5},
      }) as T,
      text: (id, value) => { labels.set(id, value); }, message() {},
      players, player: side => players[side], seekMode: () => 'seek', repeat: () => false,
      presented() {}, redraw() {}, labels() {}, clear() {},
    });
    const duration = {status: 'fulfilled', value: end} as const;
    transport.initialize([duration, duration, duration]);
    await Promise.resolve();
    expect(labels.get('frame-index-status')).toContain('Exact selection');
    await check({video, transport, labels, control});
  } finally {
    lifetime.abort();
    if (oldDocument) Object.defineProperty(globalThis, 'document', oldDocument);
    else Reflect.deleteProperty(globalThis, 'document');
  }
}

test('actual compare seek adapter refuses mismatched decoded frame without disabling transport, then recovers on a supported seconds seek', async () => {
  const sourceUrl = new URL('../web/pair-transport.ts', import.meta.url);
  const source = await readFile(sourceUrl, 'utf8');
  const planted = source.replace("new ReferenceSelectionUnavailable('REFERENCE_FRAME_MISMATCH:", "new Error('REFERENCE_FRAME_MISMATCH:");
  if (planted === source) throw new Error('legacy mismatch mutant was not applied');
  const absoluteImports = planted.replace(/from '([.][^']+)'/g, (_, specifier: string) => `from '${new URL(specifier, sourceUrl).href}'`);
  const moduleText = new Bun.Transpiler({loader: 'ts', target: 'bun'}).transformSync(absoluteImports);
  const mutant = await import('data:text/javascript;base64,' + Buffer.from(moduleText).toString('base64')) as {
    bindPairTransport: typeof bindPairTransport;
  };
  const assets = await fixture(), a = player(assets), b = player(assets);
  try {
    await withPairTransport(bindPairTransport, {a, b}, 2, async ({video, transport, control}) => {
      video.actual = 1;
      await transport.seekTo(.5);
      expect({ready: transport.ready, seeking: transport.seeking, trace: transport.trace}).toEqual({ready: true, seeking: false, trace: null});
      for (const id of ['play', 'seek', 'scrub']) expect(control(id).disabled).toBe(false);
      expect(video.pendingCallbacks).toBe(0);
      expect([a.time, b.time]).toEqual([0, 0]);

      video.actual = .5;
      await transport.seekTo(.5);
      expect(transport.ready).toBe(true);
      expect(transport.trace?.reference).toBe(.5);
      expect(a.time).toBeCloseTo(.5, 12);
      expect(b.bone('probe')).toEqual(a.bone('probe'));
      expect(video.pendingCallbacks).toBe(0);
    });

    await withPairTransport(mutant.bindPairTransport, {a, b}, 2, async ({video, transport, control}) => {
      video.actual = 1;
      await transport.seekTo(.5);
      expect(transport.ready).toBe(false);
      for (const id of ['play', 'seek', 'scrub']) expect(control(id).disabled).toBe(true);
      video.actual = .5;
      await transport.seekTo(.5);
      expect(transport.trace).toBeNull();
      expect(video.pendingCallbacks).toBe(0);
    });
  } finally {
    a.dispose(); b.dispose(); assets.dispose();
  }
});

test('actual idle restart cancellation aborts its old generation and restores a held inspection; uncancelled restart resumes once',async()=>{
 const source=await readFile(new URL('../web/pair-transport.ts',import.meta.url),'utf8');
 const start=source.indexOf('async function cancelPendingPlayback('),end=source.indexOf('async function hold(',start);
 if(start<0||end<start)throw new Error('idle restart adapter boundary missing');
 // Exercise the actual app orchestration, including its post-await guard. The
 // browser's asynchronous reference-seek boundary is deliberately held here;
 // public poser/actual seek accuracy is covered by the adjacent real-player test.
 const body=source.slice(start,end);
 const script=`function open(){let idleHeld=false,loopRestarting=false,latestSeek=0,seeking=false,requestedProducer=null,ready=true,disposed=false,resumes=0,trace={reference:.5};let release;const gate=new Promise(resolve=>release=resolve),seekAbort=new AbortController(),document={hidden:false};const presentation={snapshot:()=>({lastDrawn:{reference:.5}})},stop=()=>{},invalidateTrace=()=>{trace=null;},frameControls=()=>{},message=()=>{},describe=e=>String(e),host={repeat:()=>true};let calls=[];async function seekTo(target){calls.push(target);const generation=++latestSeek;if(target===0)await gate;if(generation===latestSeek){trace={reference:target};seeking=false;}}async function playComparison(){resumes++;}${body};return {start:restartIdle,cancel:cancelPendingPlayback,release:()=>release(),state:()=>({idleHeld,loopRestarting,latestSeek,aborted:seekAbort.signal.aborted,resumes,trace,calls})};}`;
 const code=new Bun.Transpiler({loader:'ts',target:'bun'}).transformSync(script);
 type Harness={start():Promise<void>;cancel():Promise<void>;release():void;state():{idleHeld:boolean;loopRestarting:boolean;latestSeek:number;aborted:boolean;resumes:number;trace:{reference:number}|null;calls:number[]}};
 const open=()=>new Function(code+';return open();')() as Harness;
 const cancelled=open(),pending=cancelled.start();await Promise.resolve();expect(cancelled.state().loopRestarting).toBe(true);await cancelled.cancel();expect(cancelled.state().aborted).toBe(true);expect(cancelled.state().calls).toEqual([0,.5]);cancelled.release();await pending;expect(cancelled.state()).toMatchObject({idleHeld:true,loopRestarting:false,resumes:0,trace:{reference:.5}});
 const normal=open(),running=normal.start();normal.release();await running;expect(normal.state()).toMatchObject({idleHeld:false,loopRestarting:false,resumes:1,trace:{reference:0}});
});
