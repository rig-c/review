import { launchChrome } from './helpers/software-capture.ts';
/**
 * Browser verification for issue #234:
 * - One shell: top switch reads Setup · Animate · Compare.
 * - Single session with no second build disables Compare with the required tooltip.
 * - Comparison session starts in Compare mode, switches Setup → Animate → Compare → Setup with no reload and time/selection preserved.
 * - Setup and Animate mount the shared panel modules on the active rig (Build A, then Build B):
 *   timeline, curve view, bone tree, parts editing panels (chest regions, mesh editor, mesh panel, density strip, weights,
 *   bones, rig fields, cuts, cloth), and animate blocks (physics, idle tracks, retarget, readings, requirements).
 * - Apply through the managed front rebuilds only the picked build in scratch while leaving both input packages on disk unchanged.
 * - Stage comments placed in Setup, Animate and Compare carry mode: 'setup' | 'animate' | 'compare'.
 * - Legacy compare deep link without selection.mode opens in Compare mode.
 */
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { loadReview } from '../src/manifest.ts';
import { startServer } from '../src/server.ts';
import { controlReview, openReview, prepareOpenTarget } from '../src/open.ts';
import { compareSessionFile, freshCompareSession } from '../src/compare-session.ts';
import { encodeBookmark, type InspectionBookmark } from '../web/inspection-persistence.ts';
import { findBrowserBinary } from './parts-explorer-browser.ts';

const activeBottomTabs = '.workspace-bottom-tabs > .block-row:not([hidden])';
const requireAnimationControl = `(selector) => {
  const control = document.querySelector(selector);
  if (!control) throw Error('COMPARE_ANIMATION_CONTROL_MISSING ' + selector);
  return control;
}`;

export const focusCompareSide = `(side) => {
  const viewport = document.getElementById(side + '-viewport');
  document.activeElement?.blur();
  let nativeFocusIn = false;
  const observeFocus = event => { if (event.target === viewport) nativeFocusIn = true; };
  document.addEventListener('focusin', observeFocus, true);
  try {
    viewport.focus({ preventScroll: true });
  } finally {
    document.removeEventListener('focusin', observeFocus, true);
  }
  // Headless CDP can update activeElement without delivering focusin.
  if (!nativeFocusIn && document.activeElement === viewport) {
    viewport.dispatchEvent(new window.FocusEvent('focusin', { bubbles: true, composed: true }));
  }
  const picked = window.rigReviewEditor.pickedSide();
  if (document.activeElement !== viewport || picked !== side) {
    throw Error('COMPARE_EDIT_SIDE_MISMATCH ' + JSON.stringify({
      requested: side, picked, focus: document.activeElement?.id, documentFocused: document.hasFocus(), nativeFocusIn,
    }));
  }
}`;

export const PROBE_MP4_BASE64 =
  'AAAAHGZ0eXBpc29tAAACAGlzb21pc28ybXA0MQAAA3Jtb292AAAAbG12aGQAAAAAAAAAAAAAAAAAAAPoAAAD6AABAAABAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAAACnXRyYWsAAABcdGtoZAAAAAMAAAAAAAAAAAAAAAEAAAAAAAAD6AAAAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAEAAAAAAIAAAACAAAAAAACRlZHRzAAAAHGVsc3QAAAAAAAAAAQAAA+gAAAAAAAEAAAAAAhVtZGlhAAAAIG1kaGQAAAAAAAAAAAAAAAAAADAAAAAwAFXEAAAAAAAtaGRscgAAAAAAAAAAdmlkZQAAAAAAAAAAAAAAAFZpZGVvSGFuZGxlcgAAAAHAbWluZgAAABR2bWhkAAAAAQAAAAAAAAAAAAAAJGRpbmYAAAAcZHJlZgAAAAAAAAABAAAADHVybCAAAAABAAABgHN0YmwAAACoc3RzZAAAAAAAAAABAAAAmHZwMDkAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAIAAgAEgAAABIAAAAAAAAAAEXTGF2YzYzLjEuMTAyIGxpYnZweC12cDkAAAAAAAAAAAAY//8AAAAUdnBjQwEAAAAACoICAgIAAAAAAApmaWVsAQAAAAAQcGFzcAAAAAEAAAABAAAAFGJ0cnQAAAAAAAB9AAAAAAAAAAAYc3R0cwAAAAAAAAABAAAAGAAAAgAAAAAUc3RzcwAAAAAAAAABAAAAAQAAABxzdHNjAAAAAAAAAAEAAAABAAAAGAAAAAEAAAB0c3RzegAAAAAAAAAAAAAAGAAAACgAAAAPAAAADwAAAA8AAAAPAAAADwAAAA8AAAAPAAAADwAAAA8AAAAPAAAADwAAAA8AAAAPAAAADwAAAA8AAAAPAAAADwAAAA8AAAAPAAAADgAAAA8AAAAPAAAADwAAABRzdGNvAAAAAAAAAAEAAAOeAAAAYXVkdGEAAABZbWV0YQAAAAAAAAAhaGRscgAAAAAAAAAAbWRpcmFwcGwAAAAAAAAAAAAAAAAsaWxzdAAAACSpdG9vAAAAHGRhdGEAAAABAAAAAExhdmY2My4xLjEwMgAAAAhmcmVlAAABiG1kYXSCSYNCAAHwAfYAOCQcGEIAADBgAAAQ3//81M3/////sUwf////joAAhgBAkpwASUAAAyAAAENAhgBAkpwASsAAAyAAAENAhgBAkpwAScAAAyAAAENAhgBAkpwASKAAAyAAAENAhgBAkpwAR4AAAyAAAENAhgBAkpwARuAAAyAAAENAhgBAkpwARkAAAyAAAENAhgBAkpwARcAAAyAAAENAhgBAkpwARUAAAyAAAENAhgDAkpwAQQAAAyAAAENAhgBAkpwAROAAAyAAAENAhgBAkpwARGAAAyAAAENAhgBAkpwARAAAAyAAAENAhgBAkpwAQ6AAAyAAAENAhgBAkpwAQ0AAAyAAAENAhgBAkpwAQwAAAyAAAENAhgBAkpwAQsAAAyAAAENAhgBAkpwAQoAAAyAAAENAhgBAkpwAQkAAAyAAAENAhgDAkpwAQAAAAgAAQ0CGAECSnABCAAADIAAAQ0CGAECSnABB4AADIAAAQ0CGAECSnABBwAADIAAAQ0A=';

interface CdpSession {
  setViewport(width: number, height: number): Promise<void>;
  goto(url: string): Promise<void>;
  evaluate<T>(expression: string): Promise<T>;
  dispatchMouseEvent(params: {
    type: 'mousePressed' | 'mouseMoved' | 'mouseReleased';
    x: number;
    y: number;
    button?: 'left' | 'none';
    buttons?: number;
    clickCount?: number;
    modifiers?: number;
  }): Promise<void>;
  screenshot(): Promise<Buffer>;
  close(): Promise<void>;
}

async function launchCdpSession(profileDir: string): Promise<CdpSession> {
  const bin = findBrowserBinary();
  const isHeadlessShell = bin.includes('headless');
  const childEnv: Record<string, string | undefined> = {
    ...process.env,
    DBUS_SESSION_BUS_ADDRESS: '/dev/null',
    DBUS_SYSTEM_BUS_ADDRESS: '/dev/null',
  };
  delete childEnv.DISPLAY;
  delete childEnv.WAYLAND_DISPLAY;
  const chrome = await launchChrome(
    [
      bin,
      isHeadlessShell ? '--headless' : '--headless=new',
      '--ozone-platform=headless',
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--in-process-gpu',
      '--use-gl=angle',
      '--use-angle=swiftshader-webgl',
      '--enable-unsafe-swiftshader',
      '--ignore-gpu-blocklist',
      `--user-data-dir=${profileDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--autoplay-policy=no-user-gesture-required',
      '--mute-audio',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
    ],
    { env: childEnv },
  );

  try {
    const wsUrl = new URL(chrome.endpoint), deadline = performance.now() + 10_000;
    let pageTarget: { type: string; webSocketDebuggerUrl?: string } | undefined;
    while (performance.now() < deadline && !pageTarget?.webSocketDebuggerUrl) {
      const targets = (await (await fetch(`http://${wsUrl.host}/json/list`)).json()) as Array<{ type: string; webSocketDebuggerUrl?: string }>;
      pageTarget = targets.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
      if (!pageTarget?.webSocketDebuggerUrl) await Bun.sleep(25);
    }
    if (!pageTarget?.webSocketDebuggerUrl) {
      await chrome.close();
      throw new Error('No page target found in DevTools JSON list');
    }

    const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
    await new Promise<void>((resolve, reject) => {
      ws.onopen = () => resolve();
      ws.onerror = err => reject(err);
    });

    let nextId = 0;
    const pending = new Map<number, { resolve: (val: any) => void; reject: (err: Error) => void }>();
    ws.onmessage = event => {
      const msg = JSON.parse(String(event.data));
      if (typeof msg.id === 'number' && pending.has(msg.id)) {
        const entry = pending.get(msg.id)!;
        pending.delete(msg.id);
        if (msg.error) entry.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else entry.resolve(msg.result);
      }
    };

    const send = (method: string, params: Record<string, unknown> = {}): Promise<any> => {
      const id = ++nextId;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          if (pending.delete(id)) {
            reject(new Error(`CDP ${method} timed out after 60s`));
          }
        }, 60_000);
        pending.set(id, {
          resolve: val => { clearTimeout(timer); resolve(val); },
          reject: err => { clearTimeout(timer); reject(err); },
        });
        ws.send(JSON.stringify({ id, method, params }));
      });
    };

    await send('Page.enable');
    await send('Runtime.enable');

    return {
      async setViewport(width: number, height: number) {
        await send('Emulation.setDeviceMetricsOverride', {
          width,
          height,
          deviceScaleFactor: 1,
          mobile: false,
        });
      },
      async goto(url: string) {
        await send('Page.navigate', { url });
        for (let i = 0; i < 100; i++) {
          const res = await send('Runtime.evaluate', {
            expression: 'document.readyState',
            returnByValue: true,
          });
          if (res?.result?.value === 'complete') break;
          await new Promise(r => setTimeout(r, 50));
        }
        await send('Page.bringToFront');
        const focus = await send('Runtime.evaluate', { expression: 'document.hasFocus()', returnByValue: true });
        if (focus?.result?.value !== true) await send('Emulation.setFocusEmulationEnabled', { enabled: true });
      },
      async evaluate<T>(expression: string): Promise<T> {
        const res = await send('Runtime.evaluate', {
          expression,
          awaitPromise: true,
          returnByValue: true,
        });
        if (res?.exceptionDetails) {
          throw new Error(
            `Runtime.evaluate exception: ${res.exceptionDetails.text} ${res.exceptionDetails.exception?.description || ''}`,
          );
        }
        return res?.result?.value as T;
      },
      async dispatchMouseEvent(params) {
        await send('Input.dispatchMouseEvent', {
          type: params.type,
          x: params.x,
          y: params.y,
          button: params.button ?? 'left',
          buttons: params.buttons ?? (params.type === 'mouseReleased' ? 0 : 1),
          clickCount: params.clickCount ?? 1,
          modifiers: params.modifiers ?? 0,
        });
      },
      async screenshot(): Promise<Buffer> {
        const res = await send('Page.captureScreenshot', { format: 'png' });
        return Buffer.from(res.data, 'base64');
      },
      async close() {
        try { ws.close(); } catch {}
        await chrome.close();
      },
    };
  } catch (error) {
    await chrome.close();
    throw error;
  }
}

async function treeHash(dir: string): Promise<string> {
  const h = createHash('sha256');
  for (const name of (await readdir(dir, { recursive: true })).sort()) {
    const full = join(dir, name);
    try {
      h.update(name);
      h.update(await readFile(full));
    } catch {}
  }
  return h.digest('hex');
}

export async function runCompareModeBrowserVerification() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'review-compare-mode-browser-')));
  const profileDir = join(root, 'chrome-profile');
  await mkdir(profileDir, { recursive: true });
  const stateDir = join(root, 'state');
  let session: CdpSession | null = null;
  let singleServer: Awaited<ReturnType<typeof startServer>> | null = null;

  try {
    const stripProbeDir = new URL('./fixtures/strip-probe/build/', import.meta.url);
    const baseModel = JSON.parse(await readFile(new URL('skeleton.model.json', stripProbeDir), 'utf8'));
    const rigidPng = await readFile(new URL('rigid.png', stripProbeDir));
    const meshPng = await readFile(new URL('mesh.png', stripProbeDir));

    // Stand-in producers in root/node_modules for Apply · Rebuild
    const fakeParts = `const fs=require('fs'),path=require('path');const a=process.argv.slice(2);const f=n=>a[a.indexOf(n)+1];
if(a[0]==='--version'){console.log('1.42.0');process.exit(0);}
if(a[0]==='rig'){const out=f('--out'),src=path.join(f('--parts'),'rig'),cfgPath=f('--config');fs.mkdirSync(out,{recursive:true});for(const n of fs.readdirSync(src))fs.copyFileSync(path.join(src,n),path.join(out,n));if(cfgPath){const cfg=JSON.parse(fs.readFileSync(cfgPath,'utf8'));if(cfg.motion&&cfg.motion.animations_from){const animPath=path.resolve(path.dirname(path.resolve(cfgPath)),cfg.motion.animations_from);if(fs.existsSync(animPath))fs.copyFileSync(animPath,path.join(out,'motion.json'));}}console.log('rig-parts rig: wrote '+out);process.exit(0);}
if(a[0]==='check'){const out=f('--out'),rig=JSON.parse(fs.readFileSync(path.join(f('--rig'),'rig.json'),'utf8'));fs.mkdirSync(out,{recursive:true});const fail=!!(rig.mesh&&rig.mesh.r===9);fs.writeFileSync(path.join(out,'check.json'),JSON.stringify({PASS:!fail,TEXTURE_STRETCH:{status:fail?'FAIL':'PASS'},gate_spine_html_green:!fail}));console.log(fail?'check: FAIL (TEXTURE_STRETCH)':'check: PASS');process.exit(fail?1:0);}
const out=f('--out');fs.mkdirSync(out,{recursive:true});const mesh=fs.readFileSync(f('--mesh'),'utf8');
fs.writeFileSync(path.join(out,'rig.json'),JSON.stringify({mesh:JSON.parse(mesh)}));fs.writeFileSync(path.join(out,'motion.json'),'{}');
fs.writeFileSync(path.join(out,'remesh.json'),JSON.stringify({spec:'rig-parts-remesh/1',request:{part:f('--part'),page_edges:'free',pack_shape:'polygon'},target:{before:{vertices:4,triangles:2,hull:4},after:{vertices:4,triangles:2,hull:4}}}));
console.log('rig-parts remesh: wrote 3 file(s) under '+out);`;

    const srcBuildDir = join(root, 'a/build');
    const fakeRigc = `const fs=require('fs'),path=require('path');const a=process.argv.slice(2);const f=n=>a[a.indexOf(n)+1];
const f32=n=>Math.fround(Number(n));const keyTime=n=>f32(Math.round(Number(n)*360000)/360000);
if(a[0]==='--version'){console.log('2.64.1');process.exit(0);}
const out=f('--out');fs.mkdirSync(out,{recursive:true});
const rigPath=f('--rig'),motionPath=f('--motion');const srcBuild=${JSON.stringify(srcBuildDir)};
for(const n of ['skeleton.model.json','rigid.png','mesh.png']){if(fs.existsSync(path.join(srcBuild,n)))fs.copyFileSync(path.join(srcBuild,n),path.join(out,n));}
const model=JSON.parse(fs.readFileSync(path.join(out,'skeleton.model.json'),'utf8'));
const rig=JSON.parse(fs.readFileSync(rigPath,'utf8'));
model.rig={...model.rig,rebuilt:rig,rebuiltRegions:rig.mesh?rig.mesh.contour.regions:null};
if(motionPath&&fs.existsSync(motionPath)){
  const motion=JSON.parse(fs.readFileSync(motionPath,'utf8'));
  if(motion&&motion.spec==='rigc-motion/1'&&motion.animations){
    const easings=motion.easings||{};const anims=[];
    for(const [name,anim] of Object.entries(motion.animations)){
      const dur=Number(anim.duration||0);const bonesMap={};
      for(const track of (anim.tracks||[])){
        if(!track.bone||track.property==='inherit')continue;
        if((track.keys||[]).some(k=>k&&typeof k==='object'&&'derive' in k))continue;
        const keys=track.keys.map((k,idx)=>{
          const entry={time:keyTime(k.t)};
          if(track.property==='translate'||track.property==='scale'||track.property==='shear'){entry.x=f32(k.v[0]);entry.y=f32(k.v[1]);}
          else{entry.value=f32(k.v[0]);}
          const next=track.keys[idx+1];
          if(next&&Array.isArray(next.v)){
            if(k.curve==='stepped')entry.curve='stepped';
            else if(Array.isArray(k.curve))entry.curve=k.curve.map(f32);
            else if(typeof k.ease==='string'&&Array.isArray(easings[k.ease])){
              const [hx1,hy1,hx2,hy2]=easings[k.ease];const dt=next.t-k.t;const cArr=[];
              for(let c=0;c<k.v.length;c++){const v1=k.v[c],dv=next.v[c]-v1;cArr.push(f32(k.t+dt*hx1),f32(v1+dv*hy1),f32(k.t+dt*hx2),f32(v1+dv*hy2));}
              entry.curve=cArr;
            }
          }
          return entry;
        });
        (bonesMap[track.bone]??=[]).push({name:track.property,keys});
      }
      anims.push({name,duration:f32(dur),bones:Object.entries(bonesMap).map(([bName,timelines])=>({name:bName,timelines})),slots:[],constraints:{ik:[],transform:[],path:[],physics:[],slider:[]},attachments:[],drawOrder:[],events:[]});
    }
    model.animations=anims;
    model.editorOrder={...model.editorOrder,animations:anims.map(x=>x.name)};
  }
}
fs.writeFileSync(path.join(out,'skeleton.model.json'),JSON.stringify(model));
console.log('rigc: wrote '+path.join(out,'skeleton.model.json'));`;

    const fakePose = `const fs=require('fs');const a=process.argv.slice(2);if(a[0]==='--version'){console.log('0.37.0');process.exit(0);}process.exit(0);`;

    await mkdir(join(root, 'node_modules/@rig-c/parts/bin'), { recursive: true });
    await mkdir(join(root, 'node_modules/rig-c/bin'), { recursive: true });
    await mkdir(join(root, 'node_modules/@rig-c/pose/bin'), { recursive: true });
    await writeFile(join(root, 'node_modules/@rig-c/parts/package.json'), JSON.stringify({ name: '@rig-c/parts', version: '1.42.0', bin: { 'rig-parts': './bin/rig-parts.cjs' } }));
    await writeFile(join(root, 'node_modules/@rig-c/parts/bin/rig-parts.cjs'), fakeParts);
    await writeFile(join(root, 'node_modules/rig-c/package.json'), JSON.stringify({ name: 'rig-c', version: '2.64.1', bin: { rigc: './bin/rigc.cjs' } }));
    await writeFile(join(root, 'node_modules/rig-c/bin/rigc.cjs'), fakeRigc);
    await writeFile(join(root, 'node_modules/@rig-c/pose/package.json'), JSON.stringify({ name: '@rig-c/pose', version: '0.37.0', bin: { 'rig-pose': './bin/rig-pose.cjs' } }));
    await writeFile(join(root, 'node_modules/@rig-c/pose/bin/rig-pose.cjs'), fakePose);

    const sequence = {
      spec: 'rig-pose-sequence/1',
      space: { units: 'picture-px', origin: 'top-left', y: 'down' },
      width: 80,
      height: 64,
      source: 'test',
      frames: [0, 1, 2].map(i => ({
        t: i * 0.1,
        people: [{ id: 'a', joints: { neck: { state: 'observed', at: [40, 20 + i], score: 0.9 }, r_shoulder: { state: 'observed', at: [30, 25], score: 0.9 }, r_elbow: { state: 'observed', at: [25, 35], score: 0.9 }, r_wrist: { state: 'observed', at: [20, 45], score: 0.9 } } }],
      })),
    };

    const compareAnimationsDoc = {
      spec: 'rigc-motion/1',
      easings: {
        easeOutQuad: [0.25, 0.46, 0.45, 0.94],
      },
      animations: {
        inspect: {
          duration: 1,
          tracks: [
            {
              bone: 'rigid',
              property: 'translatex',
              keys: [
                { t: 0, v: [0], curve: [0.1, 0, 0.4, 12] },
                { t: 0.5, v: [12], curve: [0.6, 12, 0.9, 0] },
                { t: 1, v: [0] },
              ],
            },
            {
              bone: 'rigid',
              property: 'rotate',
              keys: [
                { t: 0, v: [0], curve: [0.1, 0, 0.4, 10] },
                { t: 0.5, v: [10], curve: [0.6, 10, 0.9, 0] },
                { t: 1, v: [0] },
              ],
            },
            {
              bone: 'mesh',
              property: 'rotate',
              keys: [
                { t: 0, v: [0] },
                { t: 0.5, v: [35] },
                { t: 1, v: [-20] },
              ],
            },
          ],
        },
        still: {
          duration: 1,
          tracks: [
            {
              bone: 'root',
              property: 'translatex',
              keys: [
                { t: 0, v: [0] },
                { t: 1, v: [0] },
              ],
            },
          ],
        },
        short: {
          duration: 0.8,
          tracks: [
            {
              bone: 'root',
              property: 'translatex',
              keys: [
                { t: 0, v: [0] },
                { t: 0.8, v: [0] },
              ],
            },
          ],
        },
      },
    };
    const compareAnimationsText = JSON.stringify(compareAnimationsDoc, null, 2) + '\n';

    for (const [side, cx, strength] of [['a', 10, 100], ['b', 14, 140]] as const) {
      const pkg = join(root, side);
      await mkdir(join(pkg, 'build'), { recursive: true });
      await mkdir(join(pkg, 'images'), { recursive: true });
      await mkdir(join(pkg, 'rig/out/rig'), { recursive: true });
      await mkdir(join(pkg, 'rig/out/parts'), { recursive: true });

      const bust = { name: 'bust_r', shape: 'circle' as const, cx, cy: 10, r: 8, bone: 'mesh', spacing: 4, band: 6 };
      const cfg = {
        key: `rig-${side}`,
        bones: [
          { name: 'rigid', parent: 'root', at: [-18, 0], tip: [-18, 12] },
          { name: 'mesh', parent: 'root', at: [18, 0], points: [[18, 0], [18, 6]], tip: [18, 12] },
        ],
        regions: { rigid: 'rigid' },
        meshes: {
          mesh: {
            contour: { tolerance: 2, margin: 2, spacing: 8, maxEdge: 16, stray: 40, bridges: true, regions: [bust] },
            r: 6,
            segments: [['mesh', [10, 2], [10, 18]]],
          },
        },
        constraints: [
          { type: 'physics', name: 'mesh_physics', bone: 'mesh', x: 1, inertia: 1, rotate: 1, strength, damping: 0.85, wind: 1, gravity: 2 },
        ],
        motion: {
          animations_from: 'animations.json',
          duration: 1,
          tracks: [{ bone: 'mesh', prop: 'rotate', amp: 5, period: 1, phase: 0 }],
        },
        cloth: {
          hem: { parts: ['mesh'], chains: 2, links: 3, spacing: 8 },
        },
      };
      const model = structuredClone(baseModel);
      const meshBone = model.bones.find((b: { name?: string }) => b.name === 'mesh');
      if (meshBone) meshBone.length = 12;
      const inspectAnim = model.animations.find((a: { name?: string }) => a.name === 'inspect');
      const rigidAnimBone = inspectAnim?.bones?.find((b: { name?: string }) => b.name === 'rigid');
      if (rigidAnimBone) {
        rigidAnimBone.timelines = [
          {
            name: 'translatex',
            keys: [
              { time: 0, value: 0, curve: [Math.fround(0.1), 0, Math.fround(0.4), 12] },
              { time: 0.5, value: 12, curve: [Math.fround(0.6), 12, Math.fround(0.9), 0] },
              { time: 1, value: 0 },
            ],
          },
          {
            name: 'rotate',
            keys: [
              { time: 0, value: 0, curve: [Math.fround(0.1), 0, Math.fround(0.4), 10] },
              { time: 0.5, value: 10, curve: [Math.fround(0.6), 10, Math.fround(0.9), 0] },
              { time: 1, value: 0 },
            ],
          },
        ];
      }
      model.constraints = [
        { kind: 'physics', declaredIn: 'rig', name: 'mesh_physics', bone: 'mesh', x: 1, inertia: 1, rotate: 1, strength, damping: 0.85, wind: 1, gravity: 2 },
      ];

      await writeFile(join(pkg, 'rig/config.json'), JSON.stringify(cfg, null, 2));
      await writeFile(join(pkg, 'rig/animations.json'), compareAnimationsText);
      await writeFile(join(pkg, 'rig/out/parts.json'), JSON.stringify({ parts: [{ name: 'mesh', box: [0, 0, 20, 20] }, { name: 'rigid', box: [0, 0, 20, 20] }] }));
      await writeFile(join(pkg, 'rig/out/rig/rig.json'), JSON.stringify({ bones: [{ name: 'root' }, { name: 'rigid' }, { name: 'mesh' }] }));
      await writeFile(join(pkg, 'rig/out/rig/motion.json'), compareAnimationsText);
      await writeFile(join(pkg, 'rig/out/rig/mesh_report.json'), '{}');
      await writeFile(join(pkg, 'build/skeleton.model.json'), JSON.stringify(model, null, 2));
      await writeFile(join(pkg, 'build/rigid.png'), rigidPng);
      await writeFile(join(pkg, 'build/mesh.png'), meshPng);
      await writeFile(join(pkg, 'images/rigid.png'), rigidPng);
      await writeFile(join(pkg, 'images/mesh.png'), meshPng);
      await writeFile(join(pkg, 'motion.json'), JSON.stringify({ side, animations: { inspect: { duration: 1 } } }));
      await writeFile(join(pkg, 'report.json'), JSON.stringify({
        spec: 'rig-pose-report/1', animation: 'inspect',
        frameTimes: side === 'a' ? [0, 0.5, 1.1] : [0, 0.5, 0.8, 1.2],
      }));
      await writeFile(join(pkg, 'dance.pose.json'), JSON.stringify(sequence));
    }

    const refPath = join(root, 'ref.mp4');
    await writeFile(refPath, Buffer.from(PROBE_MP4_BASE64, 'base64'));

    const beforeHashA = await treeHash(join(root, 'a'));
    const beforeHashB = await treeHash(join(root, 'b'));

    // 1. Start single-review server on Build A and launch headless browser first
    const singlePkg = await loadReview(join(root, 'a'));
    singleServer = await startServer(singlePkg, { port: 0, stateDir: join(stateDir, 'single') });

    session = await launchCdpSession(profileDir);
    await session.setViewport(1440, 900);

    // Verify single-review top switch
    await session.goto(`http://127.0.0.1:${singleServer.port}/`);
    const singleCheck = await session.evaluate<{
      modes: Array<{ mode: string | null; text: string; disabled: boolean; pressed: string | null; title: string }>;
    }>(`(() => {
      const buttons = [...document.querySelectorAll('.mode-switch button')].map(b => ({
        mode: b.getAttribute('data-mode'),
        text: (b.textContent || '').trim(),
        disabled: b.disabled,
        pressed: b.getAttribute('aria-pressed'),
        title: b.getAttribute('title') || '',
      }));
      return { modes: buttons };
    })()`);

    // 2. Open the direct comparison session and navigate immediately
    const compareInputs = { input: join(root, 'a'), compare: join(root, 'b'), reference: refPath, animation: 'inspect', control: true };
    const preparedCompare = await prepareOpenTarget(compareInputs, { stateDir, direct: true });
    if (preparedCompare.package.mode !== 'compare') throw new Error('Expected compare target');
    const seededCompareFile = compareSessionFile(preparedCompare.package.p, preparedCompare.stateDir);
    await mkdir(join(seededCompareFile, '..'), { recursive: true });
    await writeFile(
      seededCompareFile,
      JSON.stringify(
        { ...freshCompareSession(preparedCompare.package.p), status: 'approved', updatedAt: '2026-10-01T00:00:00.000Z',
          feedback: [{ id: 'legacy-range', side: 'a', frameStart: 0, frameEnd: 1, target: { kind: 'rig', name: preparedCompare.package.p.a.manifest.id },
            category: 'quality', summary: 'Historical range', context: { animation: 'inspect' } }] },
        null,
        2,
      ) + '\n',
    );
    const opened = await openReview(
      compareInputs,
      { stateDir, direct: true },
    );

    // Verify comparison session in browser
    await session.goto(opened.url);
    const slice5Witness = process.env.SLICE5_PAGE_WITNESS;
    if (slice5Witness === 'base' || slice5Witness === 'head') {
      type Snapshot = { message: string; panel: string; busy: boolean };
      type Capture = { startingA: Snapshot; duringB: Snapshot; settledB: Snapshot; returnA: Snapshot };
      const receipt = await session.evaluate<{
        apply: Capture; reset: Capture; refusal: Capture; error: Capture;
      }>(`(async () => {
        const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
        const wait = async (ready, label) => {
          for (let i = 0; i < 400; i++) { if (ready()) return; await sleep(25); }
          throw Error('SLICE5_WITNESS_WAIT ' + label);
        };
        await wait(() => window.rigReviewEditor?.stage('a').inspectedHash && window.rigReviewEditor.stage('b').inspectedHash, 'both inspected builds');
        document.querySelector('.mode-switch [data-mode="rig"]').click();
        const editor = window.rigReviewEditor;
        const focusSide = ${focusCompareSide};
        const pick = side => {
          const legacy = document.querySelector('#mode-build-picker [data-build-side="' + side + '"]');
          if (legacy) {
            legacy.click();
            if (editor.pickedSide() !== side) throw Error('SLICE5_WITNESS_EDIT_SIDE ' + side);
          } else focusSide(side);
        };
        const snapshot = () => ({
          message: document.getElementById('message').textContent ?? '',
          panel: document.getElementById('bones-status').textContent ?? '',
          busy: document.getElementById('bones-reset-build').disabled,
        });
        pick('a');
        await wait(() => editor.bones.anchors().length, 'public fixture bone anchors');
        const anchor = editor.bones.anchors()[0];
        editor.bones.set(anchor.path, [anchor.value[0] + 1, anchor.value[1]]);
        const originalFetch = window.fetch;
        const capture = async (run, matches, respond) => {
          let hit = false, release;
          const gate = new Promise(resolve => { release = resolve; });
          window.fetch = async (resource, init) => {
            const pathname = new URL(resource instanceof Request ? resource.url : resource, location.href).pathname;
            if (!hit && matches(pathname, init)) {
              hit = true;
              await gate;
              if (respond) return respond();
            }
            return originalFetch(resource, init);
          };
          try {
            const beforeB = (() => { pick('b'); const view = snapshot(); pick('a'); return view; })();
            const done = run();
            await wait(() => hit, 'held network step');
            const startingA = snapshot();
            pick('b');
            const duringB = snapshot();
            release();
            const result = await done;
            await sleep(30);
            const settledB = snapshot();
            pick('a');
            await sleep(30);
            return { beforeB, startingA, duringB, settledB, returnA: snapshot(), result: result?.status ?? null,
              aApplied: !!editor.stage('a').applied, bApplied: !!editor.stage('b').applied };
          } finally { release(); window.fetch = originalFetch; }
        };
        const isApply = (path, init) => path.endsWith('/api/compare/a/rebuild') && init?.method === 'POST';
        const apply = await capture(() => editor.bones.apply(), isApply);
        if (apply.result !== 'built' || !apply.aApplied || apply.bApplied) throw Error('SLICE5_WITNESS_APPLY ' + JSON.stringify(apply));
        const reset = await capture(() => editor.bones.reset(), path => path.endsWith('/skeleton.model.json') && !path.includes('compare-rebuild'));
        if (reset.aApplied || reset.bApplied) throw Error('SLICE5_WITNESS_RESET ' + JSON.stringify(reset));
        editor.bones.set(anchor.path, [anchor.value[0] + 1, anchor.value[1]]);
        const refusal = await capture(() => editor.bones.apply(), isApply, () => new Response(
          JSON.stringify({ status: 'refused', error: 'REBUILD_CONFIG_STALE', producerLine: null }),
          { headers: { 'Content-Type': 'application/json' } },
        ));
        const error = await capture(() => editor.bones.apply(), isApply, () => { throw Error('SLICE5_WITNESS_NETWORK'); });
        for (const outcome of [refusal, error]) {
          if (outcome.result !== 'refused' || outcome.aApplied || outcome.bApplied) {
            throw Error('SLICE5_WITNESS_FAILED_APPLY ' + JSON.stringify(outcome));
          }
        }
        return { apply, reset, refusal, error };
      })()`);
      console.log('SLICE5_PAGE_WITNESS ' + JSON.stringify({ pin: slice5Witness, ...receipt }));
      if (slice5Witness === 'head') {
        if (receipt.apply.duringB.busy || receipt.reset.duringB.busy ||
            /Build A/.test(receipt.apply.duringB.panel) || /Build A/.test(receipt.reset.duringB.panel) ||
            /Applied|Reset Build A/.test(receipt.apply.settledB.message) || /Reset Build A/.test(receipt.reset.settledB.message) ||
            !receipt.apply.returnA.message.includes('Applied') || !receipt.reset.returnA.message.includes('Reset Build A') ||
            !receipt.reset.returnA.panel.includes('Reset:')) {
          throw new Error('SLICE5_PAGE_OUTPUT_SCOPE');
        }
        const visible = (view: Snapshot) => view.message + '\n' + view.panel;
        for (const [outcome, token] of [[receipt.refusal, 'REBUILD_CONFIG_STALE'], [receipt.error, 'SLICE5_WITNESS_NETWORK']] as const) {
          if (outcome.duringB.busy || visible(outcome.settledB).includes(token) ||
              !outcome.returnA.message.includes(token) || !outcome.returnA.panel.includes(token)) {
            throw new Error('SLICE5_PAGE_FAILURE_SCOPE ' + token);
          }
        }
        if (visible(receipt.error.startingA).includes('REBUILD_CONFIG_STALE')) {
          throw new Error('SLICE5_PAGE_FAILURE_CLEAR');
        }
      }
      return;
    }
    const compareCheck = await session.evaluate<any>(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const focusSide = ${focusCompareSide};
      // The controls and canvases can be ready before the first decoded, synchronized pose.
      const compareReady = () => {
        const screenReady = document.body.dataset.ready === 'true';
        const playBtn = document.getElementById('play');
        const aCanvas = document.querySelector('#a-root canvas, #a-root img');
        const bCanvas = document.querySelector('#b-root canvas, #b-root img');
        const handoff = document.getElementById('handoff-line');
        return screenReady && playBtn && !playBtn.disabled && aCanvas && bCanvas && handoff?.textContent && !handoff.textContent.includes('Reading');
      };
      const readyDeadline = performance.now() + 30000;
      while (!compareReady()) {
        if (performance.now() >= readyDeadline)
          throw new Error('Compare screen did not finish opening: ' + JSON.stringify({
            clock: document.getElementById('clock-source')?.textContent,
            message: document.getElementById('message')?.textContent,
          }));
        await sleep(25);
      }

      window.__compareBootSentinel = 'no-reload-1';

      const modeButtons = [...document.querySelectorAll('.mode-switch button')].map(b => ({
        mode: b.getAttribute('data-mode'),
        text: (b.textContent || '').trim(),
        disabled: b.disabled,
        pressed: b.getAttribute('aria-pressed'),
      }));

      const controls = [...document.querySelectorAll('.zoom-controls :is(#zoom-in,#zoom-out,#fit,#native-one,#view-menu,#zoom-value)')].map(n => n.id);
      const originalSend = document.getElementById('send-comments');
      const originalState = document.querySelector('header.topbar #dirty');
      const syncStatus = document.querySelector('#inspector-compare #sync-status');
      const timingDetails = syncStatus?.closest('details');

      const initialMode = {
        comparePressed: document.querySelector('.mode-switch [data-mode="compare"]')?.getAttribute('aria-pressed'),
        legacyPickerPresent: !!document.getElementById('mode-build-picker'),
        visibleFooters: [...document.querySelectorAll('footer,.pane-foot,.stage-footer')].filter(node => node.getClientRects().length).length,
        compareBlocks: ['provenance-full','trace','strip-panel','feedback-list'].every(id => document.getElementById(id)?.closest('#inspector-compare')),
        exportsBesideSend: ['export-json','export-markdown'].every(id =>
          document.getElementById(id)?.parentElement === originalSend?.parentElement &&
          document.getElementById(id)?.closest('#workspace-act-row')),
        headerState: originalState?.textContent.trim(),
        timingSummaryCollapsed: !!timingDetails && !timingDetails.open &&
          !!timingDetails.querySelector(':scope > summary')?.textContent.trim() &&
          !!syncStatus.textContent.trim() && !syncStatus.checkVisibility() &&
          !!timingDetails.querySelector('#trace'),
        copyInView: !!document.getElementById('copy-view')?.closest('.view-region'),
        sharedCommentCount: document.querySelectorAll('.workspace-main-toolbar #stage-comment').length,
        paneLabels: ['a', 'b'].map(side => document.getElementById(side + '-label').textContent),
        refHidden: document.getElementById('reference-pane')?.hidden,
        aHidden: document.getElementById('a-pane')?.hidden,
        bHidden: document.getElementById('b-pane')?.hidden,
      };

      // Seek to t = 0.25s and select the 'mesh' slot in Parts explorer
      const scrub = document.getElementById('scrub');
      scrub.value = '0.25';
      scrub.dispatchEvent(new Event('input', { bubbles: true }));
      await sleep(120);
      const timeBeforeSwitch = Number(scrub.value);

      focusSide('a');
      const meshPartBtn = document.querySelector('[data-part-list] button[data-side="a"][data-slot="mesh"]');
      if (meshPartBtn) meshPartBtn.click();
      await sleep(80);

      // Switch Setup -> Animate -> Compare -> Setup with no reload, time and selection preserved
      const readScreenState = (m) => {
        const pressedPart = document.querySelector('[data-part-list] button[aria-pressed="true"]');
        return {
          mode: m,
          actualMode: document.querySelector('header .mode-switch [aria-pressed="true"]')?.dataset.mode,
          sendCount: document.querySelectorAll('#send-comments').length,
          retiredSendCount: document.querySelectorAll('[id="submit"]').length,
          sameSend: !!originalSend && originalSend === document.getElementById('send-comments'),
          sendVisibleInActRow: !!originalSend?.closest('#workspace-act-row') && originalSend.checkVisibility(),
          sameHeaderState: !!originalState && originalState === document.querySelector('header.topbar #dirty'),
          headerStateCount: document.querySelectorAll('#dirty').length,
          headerStateVisible: !!originalState?.checkVisibility(),
          retiredStateCount: document.querySelectorAll('[id="save-state"]').length,
          visibleBlockRows: [...document.querySelectorAll('.workspace-bottom-tabs > .block-row')].filter(row => row.checkVisibility()).length,
          playCount:document.querySelectorAll('#play').length,
          playVisible:!document.getElementById('play').hidden&&document.getElementById('play').getBoundingClientRect().width>0,
          playInMainToolbar:!!document.getElementById('play').closest('.workspace-main-toolbar'),
          sentinel: window.__compareBootSentinel,
          time: Number(document.getElementById('scrub').value),
          selectedPart: pressedPart ? pressedPart.getAttribute('data-side') + ':' + pressedPart.getAttribute('data-slot') : null,
          editSide: document.getElementById('stage-layout').dataset.editSide,
          refHidden: document.getElementById('reference-pane').hidden,
          aHidden: document.getElementById('a-pane').hidden,
          bHidden: document.getElementById('b-pane').hidden,
          rigPanelHidden: document.getElementById('inspector-rig').hidden,
          playbackPanelHidden: document.getElementById('inspector-playback').hidden,
          partRows: [...document.querySelectorAll('[data-part-list] button')].map(b => b.getAttribute('data-side') + ':' + b.getAttribute('data-slot')),
          texts: {
            status: document.getElementById('message')?.textContent || '',
            inputs: document.querySelector('#workspace-left .workspace-sources > p.hint, #workspace-left > p.hint')?.textContent || '',
            partDetail: document.getElementById('selected-part')?.textContent || '',
          },
        };
      };

      const clickMode = async (m) => {
        document.querySelector('.mode-switch [data-mode="' + m + '"]').click();
        await sleep(80);
        return readScreenState(m);
      };

      const stepSetup1 = await clickMode('rig');
      const stepAnimate = await clickMode('playback');
      const stepCompare = await clickMode('compare');
      const stepSetup2 = await clickMode('rig');

      // Inspect Setup and Animate modules on Build A, then Build B
      const inspectPickedBuild = async (side) => {
        focusSide(side);
        await sleep(120);
        await clickMode('rig');
        // Ensure 'mesh' slot on the picked side is selected (without toggling it off if already pressed)
        const partBtn = document.querySelector('[data-part-list] button[data-side="' + side + '"][data-slot="mesh"]');
        if (partBtn && partBtn.getAttribute('aria-pressed') !== 'true') {
          partBtn.click();
          await sleep(100);
        }
        const setupScreen = readScreenState('rig');

        const chestCx = document.getElementById('chest-0-cx')?.value;
        const chestEditHidden = document.getElementById('chest-edit')?.hidden;
        const meshEditHidden = document.getElementById('mesh-edit')?.hidden;
        const meshParamCount = document.querySelectorAll('#mesh-params input').length;
        const densityBuildDisabled = document.getElementById('density-strip-build')?.disabled;
        const weightsShowDisabled = document.getElementById('weights-show')?.disabled;
        const bonesOptions = [...document.querySelectorAll('#bones-select option')].map(o => o.value).filter(Boolean);
        const rigFieldsRegionCount = document.querySelectorAll('#rig-fields-region select').length;
        const clothTags = [...document.querySelectorAll('#cloth-tag option')].map(o => o.value).filter(Boolean);
        const cutsPanelPresent = !!document.getElementById('cuts-panel');

        await clickMode('playback');
        const animateScreen = readScreenState('playback');
        // Select Whole rig so bone tracks (rigid, mesh) are shown in timeline and curve views
        const wholeBtn = document.querySelector('[data-part-whole]');
        if (wholeBtn && wholeBtn.getAttribute('aria-pressed') !== 'true') {
          wholeBtn.click();
          await sleep(80);
        }
        // Timeline, Curve view, Bone tree inside #animation-inspection
        document.querySelector('[data-animation-view="timeline"]')?.click();
        await sleep(40);
        const timelineLanes = document.querySelectorAll('#animation-inspection .animation-lane').length;
        const timelineKeys = document.querySelectorAll('#animation-inspection .animation-key').length;
        const editableLanes = document.querySelectorAll('#animation-inspection .animation-lane[data-editable="true"]').length;
        const gateEl = document.querySelector('#animation-inspection [data-animation-gate]');
        const gateCode = gateEl?.getAttribute('data-gate-code') || '';
        const gateEditable = gateEl?.getAttribute('data-editable') || '';
        const gateText = gateEl?.textContent || '';
        const animApplyDisabled = document.querySelector('#animation-inspection [data-animation-apply]')?.disabled ?? false;
        const dockPanelPresent = !!document.getElementById('animation-dock');
        const wholePanelTabs = !document.getElementById('animate-blocks') && !!document.querySelector('${activeBottomTabs} [data-block-target=animation-dock]');

        document.querySelector('[data-animation-view="curve"]')?.click();
        await sleep(40);
        const curvePaths = document.querySelectorAll('#animation-inspection svg[data-curve-plot] path.animation-curve').length;
        const curveReadout = document.querySelector('#animation-inspection [data-curve-readout]')?.textContent || '';

        document.querySelector('[data-animation-view="tree"]')?.click();
        await sleep(40);
        const treeBones = [...document.querySelectorAll('#animation-inspection .animation-tree [data-tree-kind="bone"]')].map(b => b.getAttribute('data-tree-name'));

        // Physics, Idle tracks, Retarget, Readings, Requirements
        const physicsText = document.getElementById('physics-rows')?.textContent || '';
        const idleText = document.getElementById('idle-track-list')?.textContent || '';
        const retargetSequences = [...document.querySelectorAll('#retarget-sequence option')].map(o => o.value).filter(Boolean);
        const readingsPresent = !!document.getElementById('readings');
        const requirementsPresent = !!document.getElementById('requirements');

        return {
          side,
          setupScreen,
          animateScreen,
          setup: {
            chestCx,
            chestEditHidden,
            meshEditHidden,
            meshParamCount,
            densityBuildDisabled,
            weightsShowDisabled,
            bonesOptions,
            rigFieldsRegionCount,
            clothTags,
            cutsPanelPresent,
          },
          animate: {
            timelineLanes,
            timelineKeys,
            editableLanes,
            gateCode,
            gateEditable,
            gateText,
            animApplyDisabled,
            dockPanelPresent,
            wholePanelTabs,
            curvePaths,
            curveReadout,
            treeBones,
            physicsHasStrength: physicsText.includes(side === 'a' ? '100' : '140'),
            idleHasMesh: idleText.includes('mesh'),
            retargetSequences,
            readingsPresent,
            requirementsPresent,
          },
        };
      };

      const buildA = await inspectPickedBuild('a');
      const buildB = await inspectPickedBuild('b');

      // Defect 5 (#235 Slice 4a), as tabs since #308: in a comparison session, switching to Setup or Animate and clicking
      // the block tabs marks aria-selected="true" and shows the chosen block alone in the panel container, with nothing
      // scrolled to reach it. #838 hides the retained Timeline while another tab owns the body.
      await clickMode('rig');
      const rigScrollRoot = document.getElementById('inspector-rig');
      rigScrollRoot.scrollTop = 0;
      await sleep(30);
      const setupBlockTargets = [
        ['Chest', 'chest-regions'],
        ['Mesh', 'mesh-panel'],
        ['Weights', 'weights'],
        ['Bones', 'bones-panel'],
        ['Fields', 'rig-fields'],
        ['Cuts', 'cuts-panel'],
        ['Cloth', 'cloth-panel'],
      ];
      const setupBlockScrolls = [];
      for (const [label, targetId] of setupBlockTargets) {
        const btn = document.querySelector('${activeBottomTabs} button[data-block-target="' + targetId + '"]');
        btn.click();
        await sleep(40);
        const targetEl = document.getElementById(targetId);
        const rootRect = rigScrollRoot.getBoundingClientRect();
        const targetRect = targetEl.getBoundingClientRect();
        setupBlockScrolls.push({
          label,
          targetId,
          ariaSelected: btn.getAttribute('aria-selected'),
          alone: [...document.querySelectorAll('[role=tabpanel][aria-labelledby^="block-tab-"]')].filter((p) => p.getClientRects().length > 0 && rigScrollRoot.contains(p)).map((p) => p.id).join(',') === targetId,
          scrollTop: Math.round(rigScrollRoot.scrollTop),
          inView: targetRect.top < rootRect.bottom && targetRect.bottom > rootRect.top,
        });
      }

      await clickMode('playback');
      const animateScrollRoot = document.getElementById('inspector-playback');
      const dockEl = document.getElementById('animation-dock');
      animateScrollRoot.scrollTop = 0;
      await sleep(30);
      const animateBlockTargets = [
        ['Physics', 'physics-panel'],
        ['Idle tracks', 'idle-tracks'],
        ['Readings', 'readings'],
        ['Requirements', 'requirements'],
        ['Retarget', 'retarget'],
        ['Report', 'report-panel'],
      ];
      const animateBlockScrolls = [];
      for (const [label, targetId] of animateBlockTargets) {
        const btn = document.querySelector('${activeBottomTabs} button[data-block-target="' + targetId + '"]');
        btn.click();
        await sleep(40);
        const targetEl = document.getElementById(targetId);
        const rootRect = animateScrollRoot.getBoundingClientRect();
        const targetRect = targetEl.getBoundingClientRect();
        animateBlockScrolls.push({
          label,
          targetId,
          ariaSelected: btn.getAttribute('aria-selected'),
          alone: [...document.querySelectorAll('[role=tabpanel][aria-labelledby^="block-tab-"]')].filter((p) => p.getClientRects().length > 0 && animateScrollRoot.contains(p)).map((p) => p.id).join(',') === targetId,
          scrollTop: Math.round(animateScrollRoot.scrollTop),
          inView: targetRect.top < rootRect.bottom && targetRect.bottom > rootRect.top,
          dockHidden: dockEl.hidden,
          dockRetained: document.getElementById('animation-dock') === dockEl,
          geometry: {root:[rootRect.top,rootRect.bottom],target:[targetRect.top,targetRect.bottom],parent:targetEl.parentElement.id,hidden:targetEl.hidden,display:getComputedStyle(targetEl).display},
        });
      }
      const blockScrolling = { setup: setupBlockScrolls, animate: animateBlockScrolls };

      const backToCompare = await clickMode('compare');

      // Use the Comments control and pick a pane, then edit only the captured range.
      const inspectionReady = () => {
        const trace = document.getElementById('trace')?.textContent || '';
        return !document.getElementById('reference-video').seeking && trace.startsWith('{') && !!JSON.parse(trace).presentation?.inspection;
      };
      const commentBtn = document.getElementById('stage-comment');
      const pinComment = (side, offset) => {
        const vp = document.getElementById(side + '-viewport');
        const rect = vp.getBoundingClientRect();
        const pt = {
          bubbles: true,
          clientX: rect.left + 40 + offset * 15,
          clientY: rect.top + 40 + offset * 15,
          pointerId: 1,
          button: 0,
          buttons: 1,
          isPrimary: true,
        };
        vp.dispatchEvent(new PointerEvent('pointerdown', pt));
        vp.dispatchEvent(new PointerEvent('pointerup', { ...pt, buttons: 0 }));
        return vp;
      };
      const pickComment = (side, offset) => {
        if (commentBtn.getAttribute('aria-pressed') !== 'true') commentBtn.click();
        return pinComment(side, offset);
      };
      const placeStageComment = async (modeKey, noteText, offset, side, endFrame) => {
        await clickMode(modeKey);
        const target = side ?? (document.getElementById('a-pane').hidden ? 'b' : 'a');
        focusSide(target);
        for (let i = 0; i < 100 && !inspectionReady(); i++) await sleep(25);
        const vp = pickComment(target, offset);
        const composer = () => vp.querySelector('.stage-comment-composer');
        for (let i = 0; i < 60 && !composer(); i++) await sleep(25);
        const form = composer();
        if (!form) throw Error('COMPARE_COMMENT_COMPOSER_MISSING ' + noteText);
        if (form.querySelector('#feedback-target-kind,#feedback-target-name,#feedback-category')) throw Error('COMPARE_COMMENT_TARGET_CONTROLS');
        const noteInput = form.querySelector('input[type="text"]');
        noteInput.value = noteText;
        noteInput.dispatchEvent(new Event('input', { bubbles: true }));
        const save = () => form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        if (endFrame !== undefined) {
          const start = form.querySelector('#feedback-start'), end = form.querySelector('#feedback-end');
          if (!start || !end || start.value !== '1' || end.value !== '1' || start.max !== '1' || end.min !== '1' || end.max !== '2')
            throw Error('COMPARE_COMMENT_CAPTURED_RANGE ' + JSON.stringify({start:start?.value,end:end?.value,last:end?.max}));
          const paneRect = vp.getBoundingClientRect();
          if ([start, end].some(field => field.getBoundingClientRect().right > paneRect.right))
            throw Error('COMPARE_COMMENT_RANGE_CLIPPED');
          start.value = '0';
          end.value = '3'; // Declared sample exists, but is outside B's clip.
          save();
          if (!form.querySelector('[role="alert"]').textContent.includes('beyond clip last frame 2')) throw Error('COMPARE_COMMENT_CLIP_BOUND_NOT_ENFORCED');
          end.value = String(endFrame);
        }
        save();
        for (let i = 0; i < 100 && composer(); i++) await sleep(25);
        if (composer()) throw Error('COMPARE_COMMENT_DRAFT_NOT_SAVED ' + composer().textContent);
      };

      await placeStageComment('rig', 'comment in setup', 0);
      await placeStageComment('playback', 'comment in animate', 1);
      await clickMode('compare');
      scrub.value = '0.5';
      scrub.dispatchEvent(new Event('input', { bubbles: true }));
      for (let i = 0; i < 120 && (!inspectionReady() || Number(scrub.value) !== 0.5); i++) await sleep(25);
      const rangedText = 'comment in compare: named bone mesh is obscured';
      await placeStageComment('compare', rangedText, 2, 'b', 2);
      if (commentBtn.getAttribute('aria-pressed') === 'true') commentBtn.click();

      const sessionUrl = new URL('api/compare/session', location.href);
      if (document.querySelector('#status,label[for="status"],#strip-basis,#frame-start,#frame-end,#add-feedback') ||
          [...document.querySelectorAll('#strip-scope option')].map(o=>o.value).join() !== 'feedback')
        throw Error('COMPARE_RETIRED_CONTROL_PRESENT');
      const historical = await (await fetch(sessionUrl)).json();
      if (historical.status !== 'approved' || historical.feedback.length !== 1) throw Error('COMPARE_HISTORICAL_STATUS_FIXTURE');
      if (!originalState.classList.contains('dirty') || originalState.textContent.trim() !== 'Unsubmitted changes')
        throw Error('COMPARE_HEADER_STATE_NOT_DIRTY');
      const originalFetch = window.fetch;
      let submission, stripRequest, stripResponse;
      window.fetch = function(input, init) {
        const request = originalFetch.call(window, input, init);
        if (init?.method === 'PUT' && String(input).endsWith('/api/compare/session')) submission = JSON.parse(init.body);
        if (init?.method === 'POST' && String(input).endsWith('/api/compare/strip')) {
          stripRequest = JSON.parse(init.body);
          stripResponse = request.then(res => {
            if (!res.ok) throw Error('COMPARE_COMMENT_STRIP_FAILED ' + res.status);
            return res.clone().json();
          });
        }
        return request;
      };
      try {
        document.getElementById('strip-format').value = 'json';
        document.getElementById('strip-export').click();
        const strip = await stripResponse;
        const ranged = stripRequest?.intervals.at(-1);
        const samples = strip?.plan?.groups.at(-1)?.samples.map(sample => sample.requestedFrame);
        if (stripRequest?.intervals.length !== 4 || ranged?.basis !== 'b' || ranged.frameStart !== 0 || ranged.frameEnd !== 2 || samples?.join() !== '0,1,2')
          throw Error('COMPARE_COMMENT_BATCH_STRIP ' + JSON.stringify({ stripRequest, samples }));
        if (JSON.stringify((await (await fetch(sessionUrl)).json()).feedback) !== JSON.stringify(historical.feedback))
          throw Error('COMPARE_COMMENT_STRIP_WROTE_SESSION');
        document.getElementById('send-comments').click();
      } finally { window.fetch = originalFetch; }
      if (submission?.feedback?.length !== 4 || 'status' in submission) throw Error('COMPARE_SUBMITTED_STATUS');
      let submitted;
      for (let i = 0; i < 100; i++) {
        submitted = await (await fetch(sessionUrl)).json();
        if (submitted.feedback.length === 4 && !originalState.classList.contains('dirty') &&
            originalState.textContent.trim() === 'Submitted') break;
        await sleep(50);
      }
      const ranged = submitted?.feedback.find(f => f.summary === rangedText);
      if (originalState.classList.contains('dirty') || originalState.textContent.trim() !== 'Submitted')
        throw Error('COMPARE_HEADER_STATE_NOT_SUBMITTED');
      if (submitted?.status !== historical.status || JSON.stringify(submitted?.feedback[0]) !== JSON.stringify(historical.feedback[0]))
        throw Error('COMPARE_HISTORICAL_FEEDBACK_LOST');
      if (ranged?.side !== 'b' || ranged.context?.comment?.viewport !== 'b' ||
          ranged.context?.comment?.frame?.basis !== 'producer' || ranged.context.comment.frame.index !== 1 ||
          ranged.frameStart !== 0 || ranged.frameEnd !== 2 || ranged.context.interval?.inclusive !== true)
        throw Error('COMPARE_COMMENT_RANGE_NOT_SUBMITTED ' + JSON.stringify(ranged));
      const assertScratchCommentRefused = async (side) => {
        focusSide(side);
        if (commentBtn.getAttribute('aria-pressed') === 'true') commentBtn.click();
        commentBtn.click(); // Open the Comments list through its normal toolbar path.
        pinComment(side, 0);
        await sleep(80);
        const note = document.querySelector('#stage-comment-list .stage-comment-refusal-note');
        const message = document.getElementById('message');
        const refusal = 'COMMENT_APPLIED_BUILD_UNSUPPORTED: return to the inspected source before commenting on this applied scratch build';
        if (!note?.getClientRects().length || note.textContent !== refusal ||
            document.querySelector('.stage-comment-composer') || !message.classList.contains('error') ||
            message.textContent !== refusal)
          throw Error('COMPARE_SCRATCH_COMMENT_NOT_REFUSED ' + JSON.stringify({side, note: note?.textContent, status: message.textContent}));
      };

      // Trigger Apply · Rebuild on Build B in Setup mode
      focusSide('b');
      await sleep(80);
      await clickMode('rig');
      const editor = window.rigReviewEditor;
      const stageSource = side => {
        const {modelHash, inspectedHash, applied} = editor.stage(side);
        return {modelHash, inspectedHash, applied};
      };
      const aBeforeScratch = stageSource('a');
      const bBeforeScratch = stageSource('b');
      const assertAUnchanged = step => {
        const after = stageSource('a');
        if (JSON.stringify(after) !== JSON.stringify(aBeforeScratch)) {
          throw Error('COMPARE_SCRATCH_CHANGED_A ' + JSON.stringify({step, before: aBeforeScratch, after}));
        }
      };
      const cxInput = document.getElementById('chest-0-cx');
      cxInput.value = '16';
      cxInput.dispatchEvent(new Event('input', { bubbles: true }));
      cxInput.dispatchEvent(new Event('change', { bubbles: true }));
      await sleep(60);
      if (editor.pickedSide() !== 'b') throw Error('COMPARE_CHEST_APPLY_EDIT_SIDE');
      document.getElementById('bust-apply').click();

      for (let i = 0; i < 200; i++) {
        const items = document.querySelectorAll('#applied-list li');
        if (items.length > 0 && window.rigReviewEditor.stage('b').applied) break;
        await sleep(40);
      }
      await sleep(80);
      const bAppliedCount = document.querySelectorAll('#applied-list li').length;
      const chestStatusAfterRegionsApply = document.getElementById('chest-editor-status')?.textContent || '';
      const bAfterScratch = stageSource('b');
      const stageBApplied = bAfterScratch.applied;
      if (bBeforeScratch.applied || bAfterScratch.inspectedHash !== bBeforeScratch.inspectedHash ||
          bAfterScratch.modelHash === bBeforeScratch.modelHash || bAfterScratch.modelHash !== stageBApplied?.modelHash ||
          stageBApplied?.check?.pass !== true)
        throw Error('COMPARE_SCRATCH_NOT_APPLIED_TO_B ' + JSON.stringify({before: bBeforeScratch, after: bAfterScratch}));
      assertAUnchanged('chest Apply');

      // Switch back to Build A and verify Build A was NOT modified
      focusSide('a');
      await sleep(100);
      const aAppliedCount = document.querySelectorAll('#applied-list li').length;
      const aChestCxAfterBApply = document.getElementById('chest-0-cx')?.value;

      // Checked and failed-check scratch builds both refuse capture instead of creating a feedback row.
      await assertScratchCommentRefused('a'); // B applied, A inspected: the pair is no longer the inspected source.
      focusSide('b');
      await sleep(80);
      await clickMode('rig');
      editor.mesh.select('mesh');
      editor.mesh.set(['r'], 9);
      if (editor.pickedSide() !== 'b') throw Error('COMPARE_MESH_APPLY_EDIT_SIDE');
      const patch = await editor.mesh.apply();
      await sleep(80);
      const bAfterPatch = stageSource('b');
      const stageBFailedPatch = bAfterPatch.applied;
      if (patch?.status !== 'built' || !patch.build?.modelUrl?.startsWith('/compare-rebuild/b/') ||
          bAfterPatch.inspectedHash !== bBeforeScratch.inspectedHash || bAfterPatch.modelHash === bAfterScratch.modelHash ||
          bAfterPatch.modelHash !== patch.build.modelHash || bAfterPatch.modelHash !== stageBFailedPatch?.modelHash ||
          stageBFailedPatch?.check?.pass !== false || stageBFailedPatch.check.bars?.TEXTURE_STRETCH !== 'FAIL')
        throw Error('COMPARE_FAILED_PATCH_NOT_APPLIED_TO_B ' + JSON.stringify({patch, after: bAfterPatch}));
      assertAUnchanged('mesh patch');
      await assertScratchCommentRefused('b');
      if (JSON.stringify((await (await fetch(sessionUrl)).json()).feedback) !== JSON.stringify(submitted.feedback))
        throw Error('COMPARE_SCRATCH_COMMENT_WROTE_SESSION');

      // Bar 2: With environment applied, playing after Gust and after Jolt moves the picked build's pose
      // away from the same run without them (read as a number), while the unpicked build's pose does not change.
      focusSide('a');
      await sleep(80);
      await clickMode('playback');

      const runEnvPlayback = async (trigger) => {
        document.getElementById('physics-reset').click();
        await sleep(60);
        scrub.value = '0';
        scrub.dispatchEvent(new Event('input', { bubbles: true }));
        for (let i = 0; i < 120; i++) {
          if (inspectionReady() && Number(document.getElementById('scrub').value) < 0.01) break;
          await sleep(25);
        }
        const windBase = document.getElementById('wind-base');
        windBase.value = '0';
        windBase.dispatchEvent(new Event('input', { bubbles: true }));
        const gustPeak = document.getElementById('wind-gust-peak');
        gustPeak.value = '3';
        gustPeak.dispatchEvent(new Event('change', { bubbles: true }));
        const gustDur = document.getElementById('wind-gust-duration');
        gustDur.value = '1.2';
        gustDur.dispatchEvent(new Event('change', { bubbles: true }));
        if (trigger === 'gust') {
          document.getElementById('wind-gust').click();
        } else if (trigger === 'jolt') {
          document.getElementById('jolt').click();
        }
        document.getElementById('play').click();
        for (let i = 0; i < 200; i++) {
          const v = document.getElementById('reference-video');
          const t = Number(document.getElementById('scrub').value);
          const msg = document.getElementById('message')?.textContent || '';
          const settled = v.paused && inspectionReady() && t >= 0.95 && msg.includes('Playback stopped at the last supported decoded reference frame');
          if (settled) break;
          await sleep(25);
        }
        await sleep(40);
        return {
          time: Number(document.getElementById('scrub').value),
          windReadout: document.getElementById('wind-readout')?.textContent || '',
          a: window.rigReviewEditor.bone('mesh', 'a'),
          b: window.rigReviewEditor.bone('mesh', 'b'),
        };
      };

      const envBaseline = await runEnvPlayback('none');
      const envGust = await runEnvPlayback('gust');
      const envJolt = await runEnvPlayback('jolt');

      // #247: Enable environment in Animate, trigger Gust, return to Compare and play:
      // neither build receives the picked environment in Compare, and returning to Animate restores the state left.
      const seekZero = async () => {
        scrub.value = '0';
        scrub.dispatchEvent(new Event('input', { bubbles: true }));
        for (let i = 0; i < 120; i++) {
          if (inspectionReady() && Number(document.getElementById('scrub').value) < 0.01) break;
          await sleep(25);
        }
      };
      const playCurrentModeToEnd = async () => {
        document.getElementById('play').click();
        for (let i = 0; i < 200; i++) {
          const v = document.getElementById('reference-video');
          const t = Number(document.getElementById('scrub').value);
          const msg = document.getElementById('message')?.textContent || '';
          const settled = v.paused && inspectionReady() && t >= 0.95 && msg.includes('Playback stopped at the last supported decoded reference frame');
          if (settled) break;
          await sleep(25);
        }
        await sleep(40);
        return {
          mode: window.rigReviewEditor.mode(),
          time: Number(document.getElementById('scrub').value),
          windReadout: document.getElementById('wind-readout')?.textContent || '',
          a: window.rigReviewEditor.bone('mesh', 'a'),
          b: window.rigReviewEditor.bone('mesh', 'b'),
        };
      };

      document.getElementById('physics-reset').click();
      await sleep(60);
      await clickMode('compare');
      await seekZero();
      const compareBaseline = await playCurrentModeToEnd();

      await seekZero();
      await clickMode('playback');
      document.getElementById('wind-base').value = '0';
      document.getElementById('wind-base').dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('wind-gust-peak').value = '3';
      document.getElementById('wind-gust-peak').dispatchEvent(new Event('change', { bubbles: true }));
      document.getElementById('wind-gust-duration').value = '1.2';
      document.getElementById('wind-gust-duration').dispatchEvent(new Event('change', { bubbles: true }));
      document.getElementById('wind-gust').click();
      await sleep(40);

      await clickMode('compare');
      const compareAfterAnimateGust = await playCurrentModeToEnd();

      await clickMode('playback');
      const animateRestoredControls = {
        applied: document.getElementById('environment-applied')?.checked ?? false,
        gustPressed: document.getElementById('wind-gust')?.getAttribute('aria-pressed') ?? null,
        gustPeak: document.getElementById('wind-gust-peak')?.value ?? '',
        gustDuration: document.getElementById('wind-gust-duration')?.value ?? '',
        windReadoutBeforePlay: document.getElementById('wind-readout')?.textContent || '',
      };
      await seekZero();
      const animateRestoredPlay = await playCurrentModeToEnd();

      await clickMode('compare');
      const comparePausedAfterAnimateGust = {
        a: window.rigReviewEditor.bone('mesh', 'a'),
        b: window.rigReviewEditor.bone('mesh', 'b'),
      };

      document.getElementById('physics-reset').click();
      await sleep(60);

      const poseDelta = (p1, p2) => Math.hypot((p1?.x ?? 0) - (p2?.x ?? 0), (p1?.y ?? 0) - (p2?.y ?? 0), (p1?.rotationX ?? 0) - (p2?.rotationX ?? 0));
      const environmentPlayback = {
        baseline: envBaseline,
        gust: envGust,
        jolt: envJolt,
        gustPickedDelta: poseDelta(envGust.a, envBaseline.a),
        joltPickedDelta: poseDelta(envJolt.a, envBaseline.a),
        gustUnpickedDelta: poseDelta(envGust.b, envBaseline.b),
        joltUnpickedDelta: poseDelta(envJolt.b, envBaseline.b),
        compareBaseline,
        compareAfterAnimateGust: {
          play: compareAfterAnimateGust,
          deltaA: poseDelta(compareAfterAnimateGust.a, compareBaseline.a),
          deltaB: poseDelta(compareAfterAnimateGust.b, compareBaseline.b),
          pausedAfterSwitchDeltaA: poseDelta(comparePausedAfterAnimateGust.a, compareBaseline.a),
          pausedAfterSwitchDeltaB: poseDelta(comparePausedAfterAnimateGust.b, compareBaseline.b),
        },
        animateRestored: {
          controls: animateRestoredControls,
          play: animateRestoredPlay,
          deltaA: poseDelta(animateRestoredPlay.a, compareBaseline.a),
          deltaAFromWindZeroBaseline: poseDelta(animateRestoredPlay.a, envBaseline.a),
          deltaB: poseDelta(animateRestoredPlay.b, compareBaseline.b),
        },
      };

      const [compareRes, sessionRes] = await Promise.all([
        fetch(new URL('api/compare', location.href)),
        fetch(new URL('api/compare/session', location.href)),
      ]);
      const compareData = await compareRes.json();
      const sessionData = await sessionRes.json();
      const commentModes = (sessionData.feedback || []).map(f => f.context?.comment?.mode).filter(Boolean);

      return {
        controls,
        modeButtons,
        initialMode,
        timeBeforeSwitch,
        switches: [stepSetup1, stepAnimate, stepCompare, stepSetup2],
        buildA,
        buildB,
        blockScrolling,
        backToCompare,
        applyIsolation: {
          bAppliedCount,
          aAppliedCount,
          aChestCxAfterBApply,
        },
        appliedFeedbackCheck: {
          chestStatusAfterRegionsApply,
          stageBAppliedCheck: stageBApplied?.check ?? null,
          stageBFailedPatchCheck: stageBFailedPatch?.check ?? null,
        },
        environmentPlayback,
        commentModes,
        binding: {
          sourceHash: compareData.sourceHash,
          aRigSha256: compareData.a.reviewedSource.rig.sha256,
          bRigSha256: compareData.b.reviewedSource.rig.sha256,
          referenceSha256: compareData.reference.sha256,
        },
      };
    })()`);

    // Slice 4c (#235): Per-side keyed animation editing in Compare mode on Side B while Side A stays untouched:
    // - Pick Build B in Animate mode, reset Build B to clean baseline, seek to t = 0.5s.
    // - Edit key time & value on track 0 (rigid.translatex), drag curve handle in Curves view on track 1 (rigid.rotate),
    //   and drag bone 'rigid' on #b-viewport stage in Pose: Rotate mode.
    // - Verify Side A's stage pose, pending ops, and applied record stay untouched across side switches.
    // - Run Apply · Rebuild on Side B (/api/compare/b/rebuild), verify Math.fround parity (maxFroundDiff === 0) and Side A untouched.
    // - Run Undo op on Side B to return to baseline.
    const compareAnimPreDrag = await session.evaluate<{
      aPoseBaseline: any;
      bPoseBaseline: any;
      aModelHashBaseline: string;
      curveHandle1Center: { x: number; y: number };
    }>(`(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const ed = window.rigReviewEditor;
      const focusSide = ${focusCompareSide};
      const control = ${requireAnimationControl};
      control('.mode-switch [data-mode="playback"]').click();
      await sleep(60);
      // #838 retains the last selected block; editing starts on the existing Timeline tab.
      const timeline = control('${activeBottomTabs} button[data-block-target="animation-dock"]');
      timeline.click();
      await sleep(30);
      const dockHidden = control('#animation-dock').hidden;
      const selected = timeline.getAttribute('aria-selected');
      if (dockHidden || selected !== 'true') {
        throw new Error('COMPARE_TIMELINE_TAB_NOT_VISIBLE ' + JSON.stringify({ dockHidden, selected, disabled: timeline.disabled }));
      }
      focusSide('b');
      await sleep(80);
      const wholeBtn = document.querySelector('[data-part-whole]');
      if (wholeBtn && wholeBtn.getAttribute('aria-pressed') !== 'true') {
        wholeBtn.click();
        await sleep(60);
      }
      await ed.reset('b');
      if (ed.pickedSide() !== 'b') throw Error('COMPARE_ANIMATION_RESET_EDIT_SIDE');
      await ed.animation.reset();
      await sleep(60);

      const scrub = control('#scrub');
      scrub.value = '0.5';
      scrub.dispatchEvent(new Event('input', { bubbles: true }));
      await sleep(60);

      const aPoseBaseline = ed.bone('rigid', 'a');
      const bPoseBaseline = ed.bone('rigid', 'b');
      const aModelHashBaseline = ed.stage('a').modelHash;

      // 1. Edit key time & value on track 0 (rigid.translatex key 1: 0.5s -> 0.55s, value 12 -> 24)
      ed.animation.selectKey(0, 1);
      ed.animation.setKeyTime(0, 1, 0.55);
      ed.animation.setKeyValue(0, 1, 0, 24);

      // 2. Switch to Curves view, select track 1 key 0 (rigid.rotate segment 0..0.5s), set cubic mode, and get handle 1 center
      control('#animation-inspection [data-animation-view="curve"]').click();
      await sleep(40);
      ed.animation.selectKey(1, 0);
      const easeSel = control('#animation-inspection [data-curve-ease]');
      easeSel.value = 'cubic';
      easeSel.dispatchEvent(new Event('change'));
      await sleep(30);
      const handle = control('#animation-inspection [data-curve-handle="1"]');
      handle.scrollIntoView({ block: 'center', inline: 'nearest' });
      const h1 = handle.getBoundingClientRect();
      const hit = document.elementFromPoint(h1.left + h1.width / 2, h1.top + h1.height / 2);
      if (!handle.contains(hit)) {
        throw new Error('COMPARE_CURVE_HANDLE_NOT_HITTABLE ' + JSON.stringify({ rect: h1, hit: hit?.outerHTML.slice(0, 120) }));
      }
      return {
        aPoseBaseline,
        bPoseBaseline,
        aModelHashBaseline,
        curveHandle1Center: { x: h1.left + h1.width / 2, y: h1.top + h1.height / 2 },
      };
    })()`);

    // Drag curve handle 1 on Build B
    const chx = compareAnimPreDrag.curveHandle1Center.x;
    const chy = compareAnimPreDrag.curveHandle1Center.y;
    await session.dispatchMouseEvent({ type: 'mousePressed', x: chx, y: chy, button: 'left', buttons: 1 });
    await session.dispatchMouseEvent({ type: 'mouseMoved', x: chx + 18, y: chy - 16, button: 'left', buttons: 1 });
    await session.dispatchMouseEvent({ type: 'mouseReleased', x: chx + 18, y: chy - 16, button: 'left', buttons: 0 });

    const compareAnimStagePre = await session.evaluate<{
      rigidPickCenterB: { x: number; y: number };
    }>(`(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const control = ${requireAnimationControl};
      control('#animation-inspection [data-animation-view="timeline"]').click();
      control('#inspector-playback').scrollTop = 0;
      const layerBones = control('#layer-bones');
      if (!layerBones.checked) layerBones.click();
      control('#animation-inspection [data-stage-pose-mode="rotate"]').click();
      const scrub = control('#scrub');
      scrub.value = '0.5';
      scrub.dispatchEvent(new Event('input', { bubbles: true }));
      await sleep(40);
      const target = control('#b-viewport .animation-bone-pick[data-bone="rigid"]');
      const pick = target.getBoundingClientRect();
      const hit = document.elementFromPoint(pick.left + pick.width / 2, pick.top + pick.height / 2);
      if (!target.contains(hit)) {
        throw new Error('COMPARE_BONE_PICK_NOT_HITTABLE ' + JSON.stringify({ rect: pick, hit: hit?.outerHTML.slice(0, 120) }));
      }
      return {
        rigidPickCenterB: { x: pick.left + pick.width / 2, y: pick.top + pick.height / 2 },
      };
    })()`);

    // 3. Drag bone 'rigid' on #b-viewport stage in Pose: Rotate mode
    const bpx = compareAnimStagePre.rigidPickCenterB.x;
    const bpy = compareAnimStagePre.rigidPickCenterB.y;
    await session.dispatchMouseEvent({ type: 'mousePressed', x: bpx, y: bpy, button: 'left', buttons: 1 });
    await session.dispatchMouseEvent({ type: 'mouseMoved', x: bpx + 24, y: bpy - 18, button: 'left', buttons: 1 });
    await session.dispatchMouseEvent({ type: 'mouseReleased', x: bpx + 24, y: bpy - 18, button: 'left', buttons: 0 });

    const compareAnimationEditCheck = await session.evaluate<{
      bOpsBeforeSwitch: any[];
      bPosePreviewAt05: any;
      aPoseDuringBPreviewAt05: any;
      aOpsWhenSwitchedToA: number;
      aHasPreviewWhenSwitchedToA: boolean;
      bOpsWhenSwitchedBackToB: number;
      bHasPreviewWhenSwitchedBackToB: boolean;
      windowScrollY: number;
      inspectorScrollTop: number;
      toolbarGapPx: number;
      deleteKeyRightClipPx: number;
    }>(`(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const ed = window.rigReviewEditor;
      const focusSide = ${focusCompareSide};
      const control = ${requireAnimationControl};
      const scrub = control('#scrub');
      scrub.value = '0.5';
      scrub.dispatchEvent(new Event('input', { bubbles: true }));
      await sleep(30);

      const bOpsBeforeSwitch = ed.animation.ops();
      const bPosePreviewAt05 = ed.bone('rigid', 'b');
      const aPoseDuringBPreviewAt05 = ed.bone('rigid', 'a');

      // Switch picker to Build A -> verify Build A has 0 pending ops and no preview
      focusSide('a');
      await sleep(60);
      const aOpsWhenSwitchedToA = ed.animation.ops().length;
      const aHasPreviewWhenSwitchedToA = ed.animation.hasPreview();

      // Switch picker back to Build B -> verify Build B retains its pending ops and preview
      focusSide('b');
      await sleep(60);
      const bOpsWhenSwitchedBackToB = ed.animation.ops().length;
      const bHasPreviewWhenSwitchedBackToB = ed.animation.hasPreview();
      ed.animation.selectKey(1, 1);

      const insp = document.getElementById('inspector-playback');
      if (insp) insp.scrollTop = 0;
      const lanes = document.querySelector('#animation-inspection .animation-lanes');
      if (lanes) lanes.scrollTop = 0;
      await sleep(30);

      const moveBtn = control('#animation-inspection [data-stage-pose-mode="translate"]').getBoundingClientRect();
      const undoBtn = control('#animation-inspection [data-animation-undo-op]').getBoundingClientRect();
      const delKeyBtn = control('#animation-inspection [data-delete-key]').getBoundingClientRect();
      const keyInsp = control('#animation-inspection [data-key-inspector]').getBoundingClientRect();
      const toolbarGapPx = Math.round((undoBtn.left - moveBtn.right) * 100) / 100;
      const deleteKeyRightClipPx = Math.max(0, Math.round((delKeyBtn.right - keyInsp.right) * 100) / 100);

      return {
        bOpsBeforeSwitch,
        bPosePreviewAt05,
        aPoseDuringBPreviewAt05,
        aOpsWhenSwitchedToA,
        aHasPreviewWhenSwitchedToA,
        bOpsWhenSwitchedBackToB,
        bHasPreviewWhenSwitchedBackToB,
        windowScrollY: window.scrollY,
        inspectorScrollTop: insp ? insp.scrollTop : -1,
        toolbarGapPx,
        deleteKeyRightClipPx,
      };
    })()`);

    const screenshotDir = process.env.SCREENSHOT_DIR || null;
    if (screenshotDir) {
      await mkdir(screenshotDir, { recursive: true });
      await writeFile(join(screenshotDir, 'slice4c-compare-side-b-1440x900.png'), await session.screenshot());
      const beforeLanguage=await session.evaluate<string>(`JSON.stringify({side:window.rigReviewEditor.pickedSide?.(),a:window.rigReviewEditor.stage('a'),b:window.rigReviewEditor.stage('b'),ops:window.rigReviewEditor.animation.ops(),time:document.getElementById('scrub').value})`);
      await session.evaluate(`(()=>{const s=document.getElementById('settings-language');s.value='ko';s.dispatchEvent(new Event('change'))})()`);
      await writeFile(join(screenshotDir,'compare-stage3-ko.png'),await session.screenshot());
      await session.evaluate(`(()=>{const s=document.getElementById('settings-language');s.value='en';s.dispatchEvent(new Event('change'))})()`);
      const afterLanguage=await session.evaluate<string>(`JSON.stringify({side:window.rigReviewEditor.pickedSide?.(),a:window.rigReviewEditor.stage('a'),b:window.rigReviewEditor.stage('b'),ops:window.rigReviewEditor.animation.ops(),time:document.getElementById('scrub').value})`);
      if(beforeLanguage!==afterLanguage)throw new Error('COMPARE_LANGUAGE_STATE_LOST');

    }

    const compareAnimationApplyAndUndoCheck = await session.evaluate<{
      bAppliedSchema: string;
      bAppliedOpsCount: number;
      aAppliedAfterBApply: any;
      maxFroundDiffOnB: number;
      aPoseDeltaAfterBApply: number;
      bOpsAfterUndoAll: number;
      bHasPreviewAfterUndoAll: boolean;
      bPoseDeltaAfterUndoAllVsBaseline: number;
      aModelHashAfterAll: string;
      bOpsAfterConcurrentAReset: number;
      bHasPreviewAfterConcurrentAReset: boolean;
      aAppliedAfterConcurrentReset: any;
      aOpsAfterConcurrentReset: number;
    }>(`(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const ed = window.rigReviewEditor;
      const scrub = document.getElementById('scrub');
      const focusSide = ${focusCompareSide};
      const seekTo = async (t) => {
        scrub.value = String(t);
        scrub.dispatchEvent(new Event('input', { bubbles: true }));
        await sleep(25);
      };

      const sampleTimes = [0, 0.25, 0.5, 0.55, 0.8];
      const bPreviewPoses = [];
      for (const t of sampleTimes) {
        await seekTo(t);
        const b = ed.bone('rigid', 'b');
        bPreviewPoses.push([Math.fround(b.x), Math.fround(b.y), Math.fround(b.rotationX)]);
      }

      // Click Apply · Rebuild on Build B
      if (ed.pickedSide() !== 'b') throw Error('COMPARE_ANIMATION_APPLY_EDIT_SIDE');
      await ed.animation.apply();
      const bStage = ed.stage('b');
      const aStage = ed.stage('a');

      let maxFroundDiffOnB = 0;
      for (let i = 0; i < sampleTimes.length; i++) {
        await seekTo(sampleTimes[i]);
        const b = ed.bone('rigid', 'b');
        const cur = [Math.fround(b.x), Math.fround(b.y), Math.fround(b.rotationX)];
        for (let k = 0; k < cur.length; k++) {
          const diff = Math.abs(bPreviewPoses[i][k] - cur[k]);
          if (diff > maxFroundDiffOnB) maxFroundDiffOnB = diff;
        }
      }

      await seekTo(0.5);
      const aAfterApply = ed.bone('rigid', 'a');
      const aBase = ${JSON.stringify(compareAnimPreDrag.aPoseBaseline)};
      const bBase = ${JSON.stringify(compareAnimPreDrag.bPoseBaseline)};
      const aPoseDeltaAfterBApply = Math.hypot(
        aAfterApply.x - aBase.x,
        aAfterApply.y - aBase.y,
        aAfterApply.rotationX - aBase.rotationX,
      );

      // Click [data-animation-undo-op] until ops().length === 0
      const undoBtn = document.querySelector('#animation-inspection [data-animation-undo-op]');
      while (ed.animation.ops().length > 0 && undoBtn && !undoBtn.disabled) {
        undoBtn.click();
      }
      await seekTo(0.5);
      const bOpsAfterUndoAll = ed.animation.ops().length;
      const bHasPreviewAfterUndoAll = ed.animation.hasPreview();
      const bAfterUndoAll = ed.bone('rigid', 'b');
      const bPoseDeltaAfterUndoAllVsBaseline = Math.hypot(
        Math.fround(bAfterUndoAll.x) - Math.fround(bBase.x),
        Math.fround(bAfterUndoAll.y) - Math.fround(bBase.y),
        Math.fround(bAfterUndoAll.rotationX) - Math.fround(bBase.rotationX),
      );

      // Reset Build B back to inspected build before testing PR #262 Finding 2 concurrent reset
      if (ed.pickedSide() !== 'b') throw Error('COMPARE_ANIMATION_RESET_EDIT_SIDE');
      await ed.animation.reset();

      // PR #262 Finding 2: Apply on Build A, start reset() on Build A, switch to Build B during the reset await
      // and make a pending edit on Build B -> Build B's pending edit must survive and Build A must end with 0 ops.
      focusSide('a');
      await sleep(30);
      ed.animation.setKeyValue(1, 1, 0, 19);
      await ed.animation.apply();
      if (ed.pickedSide() !== 'a') throw Error('COMPARE_CONCURRENT_RESET_EDIT_SIDE');
      const resetAPromise = ed.animation.reset();
      focusSide('b');
      ed.animation.setKeyValue(1, 1, 0, 27);
      await resetAPromise;
      const bOpsAfterConcurrentAReset = ed.animation.ops().length;
      const bHasPreviewAfterConcurrentAReset = ed.animation.hasPreview();
      const aAppliedAfterConcurrentReset = ed.stage('a').applied;
      focusSide('a');
      await sleep(20);
      const aOpsAfterConcurrentReset = ed.animation.ops().length;
      focusSide('b');
      await ed.animation.reset();

      return {
        bAppliedSchema: bStage.applied?.schema ?? '',
        bAppliedOpsCount: bStage.applied?.ops?.length ?? 0,
        aAppliedAfterBApply: aStage.applied,
        maxFroundDiffOnB,
        aPoseDeltaAfterBApply: Math.round(aPoseDeltaAfterBApply * 1000) / 1000,
        bOpsAfterUndoAll,
        bHasPreviewAfterUndoAll,
        bPoseDeltaAfterUndoAllVsBaseline: Math.round(bPoseDeltaAfterUndoAllVsBaseline * 1000) / 1000,
        aModelHashAfterAll: ed.stage('a').modelHash,
        bOpsAfterConcurrentAReset,
        bHasPreviewAfterConcurrentAReset,
        aAppliedAfterConcurrentReset,
        aOpsAfterConcurrentReset,
      };
    })()`);

    // Both modes keep the two edit targets reachable while Reference owns only the camera.
    const editOwnerChecks: Array<{locale: string; mode: string; side: string; camera: string}> = [];
    for (const [locale, width] of [['en', 1440], ['ko', 780]] as const) {
      const url = new URL(opened.url);
      url.searchParams.set('lang', locale);
      await session.setViewport(width, 900);
      await session.goto(url.href);
      const pageId = await session.evaluate<string>(`(async () => {
        const deadline = performance.now() + 10000;
        do {
          const status = document.getElementById('control-state')?.textContent ?? '';
          const id = status.match(/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}/i)?.[0];
          if (id && document.documentElement.lang === ${JSON.stringify(locale)}) return id;
          await new Promise(resolve => setTimeout(resolve, 50));
        } while (performance.now() < deadline);
        throw new Error('Current Compare page did not register its control receipt');
      })()`);
      const clickViewport = async (target: 'a' | 'b' | 'reference') => {
        const point = await session!.evaluate<{x: number; y: number} | null>(`(() => {
          const viewport = document.getElementById(${JSON.stringify(target + '-viewport')});
          const rect = viewport?.getBoundingClientRect();
          if (!rect?.width || !rect.height) return null;
          const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
          return viewport.contains(document.elementFromPoint(x, y)) ? {x, y} : null;
        })()`);
        if (!point) throw new Error(`${locale} ${target} viewport is not hittable`);
        await session!.dispatchMouseEvent({type: 'mousePressed', ...point});
        await session!.dispatchMouseEvent({type: 'mouseReleased', ...point});
      };
      const waitCamera = async (target: 'a' | 'b' | 'reference') => {
        const deadline = performance.now() + 10_000;
        do {
          const state = await controlReview(compareInputs, {stateDir}) as {pages: Array<{pageId: string; inspection: InspectionBookmark}>};
          if (state.pages.find(page => page.pageId === pageId)?.inspection.view.activeCamera === target) return;
          await Bun.sleep(100);
        } while (performance.now() < deadline);
        throw new Error(`${locale} current Compare route did not report ${target} as its active camera`);
      };
      const readEdit = () => session!.evaluate<{side: string; picked: string; borders: [string, string]; pressed: string}>(`(() => {
        const probe = document.createElement('span');
        probe.style.cssText = 'position:fixed;visibility:hidden;color:var(--rv-pressed-border)';
        document.body.append(probe);
        const pressed = getComputedStyle(probe).color;
        probe.remove();
        return {
          side: document.getElementById('stage-layout').dataset.editSide,
          picked: window.rigReviewEditor.pickedSide(),
          borders: ['a', 'b'].map(side => getComputedStyle(document.getElementById(side + '-pane')).borderTopColor),
          pressed,
        };
      })()`);
      for (const mode of ['rig', 'playback']) {
        await session.evaluate(`document.querySelector('.mode-switch [data-mode=${mode}]').click()`);
        await session.evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
        for (const side of ['a', 'b'] as const) {
          await clickViewport(side);
          await waitCamera(side);
          const beforeReference = await readEdit();
          const selected = side === 'a' ? 0 : 1;
          if (beforeReference.side !== side || beforeReference.picked !== side || beforeReference.borders[selected] !== beforeReference.pressed ||
              beforeReference.borders[1 - selected] === beforeReference.pressed) {
            throw new Error(`${locale} ${mode} did not mark Build ${side.toUpperCase()} as the edit side`);
          }
          await clickViewport('reference');
          await waitCamera('reference');
          const afterReference = await readEdit();
          if (afterReference.side !== side || afterReference.picked !== side || afterReference.borders.some((border, index) => border !== beforeReference.borders[index])) {
            throw new Error(`${locale} ${mode} Reference changed the edit owner or border for Build ${side.toUpperCase()}`);
          }
          editOwnerChecks.push({locale, mode, side, camera: 'reference'});
        }
      }
    }
    await session.setViewport(1440, 900);

    // Also verify an old compare deep link (without selection.mode) opens in Compare mode
    const legacyBookmark: InspectionBookmark = {
      schema: 'rig-review-inspection/1',
      binding: {
        mode: 'compare',
        sourceHash: compareCheck.binding.sourceHash,
        rigs: [compareCheck.binding.aRigSha256, compareCheck.binding.bRigSha256],
      },
      animation: 'inspect',
      time: 0.4,
      theme: 'dark',
      layers: { images: true, meshes: false, bones: false },
      view: {
        schema: 'rig-review-view/1',
        cameraSync: true,
        activeCamera: 'a',
        cameras: {
          rig: null,
          a: { space: 'world', center: { x: 0, y: 0 }, zoom: 1, viewport: { width: 100, height: 100 }, visible: { x: -50, y: -50, width: 100, height: 100 } },
          b: { space: 'world', center: { x: 0, y: 0 }, zoom: 1, viewport: { width: 100, height: 100 }, visible: { x: -50, y: -50, width: 100, height: 100 } },
          reference: { space: 'image', center: { x: 40, y: 32 }, zoom: 1, viewport: { width: 100, height: 100 }, visible: { x: -10, y: -18, width: 100, height: 100 } },
        },
      },
      selection: { reference: compareCheck.binding.referenceSha256, inspector: 'view' },
    };
    const legacyUrl = new URL(opened.url);
    legacyUrl.hash = encodeBookmark(legacyBookmark);
    await session.goto(legacyUrl.toString());
    const legacyDeepLinkCheck = await session.evaluate<{ comparePressed: string | null; time: number }>(`(async () => {
      for (let i = 0; i < 150; i++) {
        const playBtn = document.getElementById('play');
        const scrubVal = Number(document.getElementById('scrub')?.value || 0);
        if (playBtn && !playBtn.disabled && Math.abs(scrubVal - 0.4) < 0.05) break;
        await new Promise(r => setTimeout(r, 25));
      }
      return {
        comparePressed: document.querySelector('.mode-switch [data-mode="compare"]')?.getAttribute('aria-pressed') ?? null,
        time: Number(document.getElementById('scrub').value),
      };
    })()`);

    const afterHashA = await treeHash(join(root, 'a'));
    const afterHashB = await treeHash(join(root, 'b'));
    const diskUnchanged = {
      aUnchanged: beforeHashA === afterHashA,
      bUnchanged: beforeHashB === afterHashB,
    };

    const failures: string[] = [];
    if (singleCheck.modes.map(m => m.text).join(' · ') !== 'Setup · Animate · Compare')
      failures.push(`single mode switch labels mismatch: ${JSON.stringify(singleCheck.modes)}`);
    const singleCompareBtn = singleCheck.modes[2];
    if (!singleCompareBtn?.disabled || singleCompareBtn.title !== 'No second build supplied: reopen with --compare <built> --reference <video>')
      failures.push(`single Compare button state mismatch: ${JSON.stringify(singleCompareBtn)}`);

    if (compareCheck.modeButtons.map((m: any) => m.text).join(' · ') !== 'Setup · Animate · Compare')
      failures.push(`compare mode switch labels mismatch: ${JSON.stringify(compareCheck.modeButtons)}`);
    if (compareCheck.initialMode.comparePressed !== 'true' || compareCheck.initialMode.legacyPickerPresent ||
        compareCheck.initialMode.visibleFooters !== 0 || compareCheck.initialMode.headerState !== 'Submitted')
      failures.push(`compare initial mode state mismatch: ${JSON.stringify(compareCheck.initialMode)}`);
    if (!compareCheck.initialMode.compareBlocks || !compareCheck.initialMode.exportsBesideSend ||
        !compareCheck.initialMode.timingSummaryCollapsed || !compareCheck.initialMode.copyInView || compareCheck.initialMode.sharedCommentCount !== 1)
      failures.push(`shared Compare controls or block placement mismatch: ${JSON.stringify(compareCheck.initialMode)}`);
    if (JSON.stringify(compareCheck.controls) !== JSON.stringify(['zoom-in', 'zoom-out', 'fit', 'native-one', 'view-menu', 'zoom-value']))
      failures.push(`compare zoom controls order mismatch: ${JSON.stringify(compareCheck.controls)}`);

    for (const [index, side] of (['a', 'b'] as const).entries()) {
      const label = compareCheck.initialMode.paneLabels[index];
      const title = preparedCompare.package.p[side].manifest.title;
      if (!label?.startsWith(title + ' · inspect · F') || !/ · F\d+ · \d+\.\d+ s$/.test(label))
        failures.push(`Build ${side.toUpperCase()} pane does not show its title, frame and time: ${JSON.stringify(label)}`);
    }
    for (const step of compareCheck.switches) {
      if (step.actualMode !== step.mode || step.sendCount !== 1 || step.retiredSendCount !== 0 ||
          !step.sameSend || !step.sendVisibleInActRow || !step.sameHeaderState || step.headerStateCount !== 1 ||
          !step.headerStateVisible || step.retiredStateCount !== 0 ||
          (step.mode === 'compare' && step.visibleBlockRows !== 0))
        failures.push(`mode switch ${step.mode} Compare shell mismatch: ${JSON.stringify(step)}`);
      if (step.playCount !== 1 || !step.playInMainToolbar || step.playVisible !== (step.mode === 'playback'))
        failures.push(`mode switch ${step.mode} play control ownership/visibility mismatch: ${JSON.stringify(step)}`);
      if (step.sentinel !== 'no-reload-1')
        failures.push(`mode switch ${step.mode} reloaded page`);
      if (Math.abs(step.time - compareCheck.timeBeforeSwitch) > 0.02)
        failures.push(`mode switch ${step.mode} lost time: expected ${compareCheck.timeBeforeSwitch}, got ${step.time}`);
      if (step.selectedPart !== 'a:mesh')
        failures.push(`mode switch ${step.mode} lost selection: expected a:mesh, got ${step.selectedPart}`);
    }

    if (
      compareCheck.switches[2].aHidden !== false ||
      compareCheck.switches[2].bHidden !== false ||
      compareCheck.switches[2].refHidden !== false ||
      compareCheck.switches[2].partRows.length !== 4
    ) {
      failures.push(`Compare step in round-trip did not restore both panes and all 4 slots: ${JSON.stringify(compareCheck.switches[2])}`);
    }

    for (const b of [compareCheck.buildA, compareCheck.buildB]) {
      const label = `build_${b.side}`;
      for (const [modeName, screen] of [['setup', b.setupScreen], ['animate', b.animateScreen]] as const) {
        if (screen.refHidden !== false || screen.aHidden !== false || screen.bHidden !== false || screen.editSide !== b.side) {
          failures.push(`${label} (${modeName}): expected three visible panes and edit side ${b.side}, got ${JSON.stringify(screen)}`);
        }
        if (screen.partRows.length !== 2 || !screen.partRows.every((r: string) => r.startsWith(`${b.side}:`))) {
          failures.push(`${label} (${modeName}): expected parts explorer scoped to ${b.side} slots only, got ${JSON.stringify(screen.partRows)}`);
        }
        for (const [field, val] of Object.entries(screen.texts) as [string, string][]) {
          if (val.includes('This inspector does not author geometry or motion') || val.includes('This inspection changes no source art, geometry or motion')) {
            failures.push(`${label} (${modeName}) text.${field} still contains stale read-only claim: ${JSON.stringify(val)}`);
          }
        }
      }
      if (b.setup.chestCx !== (b.side === 'a' ? '10' : '14'))
        failures.push(`${label}: expected chestCx ${b.side === 'a' ? '10' : '14'}, got ${b.setup.chestCx}`);
      if (b.setup.chestEditHidden || b.setup.meshEditHidden)
        failures.push(`${label}: chest-edit or mesh-edit hidden on mesh slot`);
      if (b.setup.meshParamCount < 1 || b.setup.densityBuildDisabled || b.setup.weightsShowDisabled)
        failures.push(`${label}: mesh/density/weights tools not active: ${JSON.stringify(b.setup)}`);
      if (!b.setup.bonesOptions.includes('mesh') || b.setup.rigFieldsRegionCount < 1 || !b.setup.clothTags.includes('hem') || !b.setup.cutsPanelPresent)
        failures.push(`${label}: bones/rigFields/cloth/cuts panels not populated: ${JSON.stringify(b.setup)}`);
      if (b.animate.timelineLanes < 1 || b.animate.timelineKeys < 1 || b.animate.curvePaths < 1 || !b.animate.treeBones.includes('mesh'))
        failures.push(`${label}: animation timeline/curve/tree not populated: ${JSON.stringify(b.animate)}`);
      if (
        b.animate.gateCode !== 'OK' ||
        b.animate.gateEditable !== 'true' ||
        b.animate.editableLanes < 2 ||
        !b.animate.animApplyDisabled ||
        !b.animate.dockPanelPresent ||
        !b.animate.wholePanelTabs
      ) {
        failures.push(`${label}: compare timeline editable gate or whole-panel tabs failed: ${JSON.stringify(b.animate)}`);
      }
      if (!b.animate.physicsHasStrength || !b.animate.idleHasMesh || !b.animate.retargetSequences.includes('pose-1'))
        failures.push(`${label}: physics/idle/retarget panels not populated: ${JSON.stringify(b.animate)}`);
    }

    for (const row of compareCheck.blockScrolling?.setup ?? []) {
      if (row.ariaSelected !== 'true' || !row.alone || row.scrollTop !== 0 || !row.inView) {
        failures.push(`Compare Setup block-tab scroll failed for ${row.label} (${row.targetId}): ${JSON.stringify(row)}`);
      }
    }
    for (const row of compareCheck.blockScrolling?.animate ?? []) {
      if (row.ariaSelected !== 'true' || !row.alone || row.scrollTop !== 0 || !row.inView || !row.dockHidden || !row.dockRetained) {
        failures.push(`Compare Animate block-tab scroll failed for ${row.label} (${row.targetId}): ${JSON.stringify(row)}`);
      }
    }

    if (
      compareCheck.backToCompare.refHidden !== false ||
      compareCheck.backToCompare.aHidden !== false ||
      compareCheck.backToCompare.bHidden !== false ||
      compareCheck.backToCompare.partRows.length !== 4 ||
      compareCheck.backToCompare.texts.status !== 'Inspecting both rigs at the actual reference video time.'
    ) {
      failures.push(`Returning to Compare did not restore both panes, all 4 slots, and Compare copy: ${JSON.stringify(compareCheck.backToCompare)}`);
    }

    if (compareCheck.applyIsolation.bAppliedCount !== 1 || compareCheck.applyIsolation.aAppliedCount !== 0 || compareCheck.applyIsolation.aChestCxAfterBApply !== '10')
      failures.push(`Apply isolation failed: ${JSON.stringify(compareCheck.applyIsolation)}`);

    const afc = compareCheck.appliedFeedbackCheck;
    if (afc?.stageBAppliedCheck?.pass !== true || afc?.stageBFailedPatchCheck?.pass !== false)
      failures.push(`Scratch check controls did not reach checked and failed states: ${JSON.stringify(afc)}`);

    const envPlay = compareCheck.environmentPlayback;
    if (
      !envPlay ||
      !(envPlay.gustPickedDelta > 1) ||
      !(envPlay.joltPickedDelta > 0.1) ||
      envPlay.gustUnpickedDelta !== 0 ||
      envPlay.joltUnpickedDelta !== 0 ||
      envPlay.compareAfterAnimateGust?.deltaA !== 0 ||
      envPlay.compareAfterAnimateGust?.deltaB !== 0 ||
      envPlay.compareAfterAnimateGust?.pausedAfterSwitchDeltaA !== 0 ||
      envPlay.compareAfterAnimateGust?.pausedAfterSwitchDeltaB !== 0 ||
      !envPlay.animateRestored?.controls?.applied ||
      envPlay.animateRestored?.controls?.gustPressed !== 'true' ||
      envPlay.animateRestored?.controls?.gustPeak !== '3' ||
      envPlay.animateRestored?.controls?.gustDuration !== '1.2' ||
      !(envPlay.animateRestored?.deltaA > 1) ||
      envPlay.animateRestored?.deltaB !== 0
    ) {
      failures.push(`Environment Gust/Jolt playback mismatch: ${JSON.stringify(envPlay)}`);
    }

    if (
      compareAnimationEditCheck.bOpsBeforeSwitch.length < 4 ||
      compareAnimationEditCheck.aOpsWhenSwitchedToA !== 0 ||
      compareAnimationEditCheck.aHasPreviewWhenSwitchedToA !== false ||
      compareAnimationEditCheck.bOpsWhenSwitchedBackToB !== compareAnimationEditCheck.bOpsBeforeSwitch.length ||
      compareAnimationEditCheck.bHasPreviewWhenSwitchedBackToB !== true ||
      compareAnimationEditCheck.windowScrollY !== 0 ||
      compareAnimationEditCheck.inspectorScrollTop !== 0 ||
      compareAnimationEditCheck.toolbarGapPx < 2 ||
      compareAnimationEditCheck.deleteKeyRightClipPx > 0.5 ||
      Math.hypot(
        compareAnimationEditCheck.aPoseDuringBPreviewAt05.x - compareAnimPreDrag.aPoseBaseline.x,
        compareAnimationEditCheck.aPoseDuringBPreviewAt05.y - compareAnimPreDrag.aPoseBaseline.y,
        compareAnimationEditCheck.aPoseDuringBPreviewAt05.rotationX - compareAnimPreDrag.aPoseBaseline.rotationX,
      ) > 1e-6 ||
      Math.hypot(
        compareAnimationEditCheck.bPosePreviewAt05.x - compareAnimPreDrag.bPoseBaseline.x,
        compareAnimationEditCheck.bPosePreviewAt05.y - compareAnimPreDrag.bPoseBaseline.y,
        compareAnimationEditCheck.bPosePreviewAt05.rotationX - compareAnimPreDrag.bPoseBaseline.rotationX,
      ) < 1 ||
      compareAnimationApplyAndUndoCheck.bAppliedSchema !== 'rig-review-applied/5' ||
      compareAnimationApplyAndUndoCheck.bAppliedOpsCount !== compareAnimationEditCheck.bOpsBeforeSwitch.length ||
      compareAnimationApplyAndUndoCheck.aAppliedAfterBApply !== null ||
      compareAnimationApplyAndUndoCheck.maxFroundDiffOnB !== 0 ||
      compareAnimationApplyAndUndoCheck.aPoseDeltaAfterBApply !== 0 ||
      compareAnimationApplyAndUndoCheck.bOpsAfterUndoAll !== 0 ||
      compareAnimationApplyAndUndoCheck.bHasPreviewAfterUndoAll !== true ||
      compareAnimationApplyAndUndoCheck.bPoseDeltaAfterUndoAllVsBaseline !== 0 ||
      compareAnimationApplyAndUndoCheck.aModelHashAfterAll !== compareAnimPreDrag.aModelHashBaseline ||
      compareAnimationApplyAndUndoCheck.bOpsAfterConcurrentAReset !== 1 ||
      compareAnimationApplyAndUndoCheck.bHasPreviewAfterConcurrentAReset !== true ||
      compareAnimationApplyAndUndoCheck.aAppliedAfterConcurrentReset !== null ||
      compareAnimationApplyAndUndoCheck.aOpsAfterConcurrentReset !== 0
    ) {
      failures.push(
        `Compare per-side animation editing check failed: ${JSON.stringify({
          compareAnimPreDrag,
          compareAnimationEditCheck,
          compareAnimationApplyAndUndoCheck,
        })}`,
      );
    }

    if (!diskUnchanged.aUnchanged || !diskUnchanged.bUnchanged)
      failures.push(`Input package bytes on disk changed after Apply: ${JSON.stringify(diskUnchanged)}`);

    if (JSON.stringify(compareCheck.commentModes) !== JSON.stringify(['setup', 'animate', 'compare']))
      failures.push(`Stage comment modes mismatch: ${JSON.stringify(compareCheck.commentModes)}`);

    if (legacyDeepLinkCheck.comparePressed !== 'true' || Math.abs(legacyDeepLinkCheck.time - 0.4) > 0.02)
      failures.push(`Legacy compare deep link failed: ${JSON.stringify(legacyDeepLinkCheck)}`);

    return {
      singleCheck,
      compareCheck,
      compareAnimationEditCheck,
      compareAnimationApplyAndUndoCheck,
      legacyDeepLinkCheck,
      diskUnchanged,
      editOwnerChecks,
      failures,
    };
  } finally {
    await session?.close();
    await singleServer?.stop(true);
    for (const name of await readdir(join(stateDir, 'open')).catch(() => [])) {
      if (!name.endsWith('.json')) continue;
      try {
        const rec = JSON.parse(await readFile(join(stateDir, 'open', name), 'utf8'));
        if (rec.pid) process.kill(rec.pid, 'SIGTERM');
      } catch {}
    }
    await rm(root, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const result = await runCompareModeBrowserVerification();
  if (!result) process.exit(0);
  console.log(JSON.stringify(result, null, 2));
  if (result.failures.length > 0) {
    console.error(`Compare mode browser checks failed (${result.failures.length}):\n` + result.failures.join('\n'));
    process.exit(1);
  }
  process.exit(0);
}
