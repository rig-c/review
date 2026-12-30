import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export const PROBE_MP4_BASE64 =
  'AAAAHGZ0eXBpc29tAAACAGlzb21pc28ybXA0MQAAA3Jtb292AAAAbG12aGQAAAAAAAAAAAAAAAAAAAPoAAAD6AABAAABAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAAACnXRyYWsAAABcdGtoZAAAAAMAAAAAAAAAAAAAAAEAAAAAAAAD6AAAAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAEAAAAAAIAAAACAAAAAAACRlZHRzAAAAHGVsc3QAAAAAAAAAAQAAA+gAAAAAAAEAAAAAAhVtZGlhAAAAIG1kaGQAAAAAAAAAAAAAAAAAADAAAAAwAFXEAAAAAAAtaGRscgAAAAAAAAAAdmlkZQAAAAAAAAAAAAAAAFZpZGVvSGFuZGxlcgAAAAHAbWluZgAAABR2bWhkAAAAAQAAAAAAAAAAAAAAJGRpbmYAAAAcZHJlZgAAAAAAAAABAAAADHVybCAAAAABAAABgHN0YmwAAACoc3RzZAAAAAAAAAABAAAAmHZwMDkAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAIAAgAEgAAABIAAAAAAAAAAEXTGF2YzYzLjEuMTAyIGxpYnZweC12cDkAAAAAAAAAAAAY//8AAAAUdnBjQwEAAAAACoICAgIAAAAAAApmaWVsAQAAAAAQcGFzcAAAAAEAAAABAAAAFGJ0cnQAAAAAAAB9AAAAAAAAAAAYc3R0cwAAAAAAAAABAAAAGAAAAgAAAAAUc3RzcwAAAAAAAAABAAAAAQAAABxzdHNjAAAAAAAAAAEAAAABAAAAGAAAAAEAAAB0c3RzegAAAAAAAAAAAAAAGAAAACgAAAAPAAAADwAAAA8AAAAPAAAADwAAAA8AAAAPAAAADwAAAA8AAAAPAAAADwAAAA8AAAAPAAAADwAAAA8AAAAPAAAADwAAAA8AAAAPAAAADgAAAA8AAAAPAAAADwAAABRzdGNvAAAAAAAAAAEAAAOeAAAAYXVkdGEAAABZbWV0YQAAAAAAAAAhaGRscgAAAAAAAAAAbWRpcmFwcGwAAAAAAAAAAAAAAAAsaWxzdAAAACSpdG9vAAAAHGRhdGEAAAABAAAAAExhdmY2My4xLjEwMgAAAAhmcmVlAAABiG1kYXSCSYNCAAHwAfYAOCQcGEIAADBgAAAQ3//81M3/////sUwf////joAAhgBAkpwASUAAAyAAAENAhgBAkpwASsAAAyAAAENAhgBAkpwAScAAAyAAAENAhgBAkpwASKAAAyAAAENAhgBAkpwAR4AAAyAAAENAhgBAkpwARuAAAyAAAENAhgBAkpwARkAAAyAAAENAhgBAkpwARcAAAyAAAENAhgBAkpwARUAAAyAAAENAhgDAkpwAQQAAAyAAAENAhgBAkpwAROAAAyAAAENAhgBAkpwARGAAAyAAAENAhgBAkpwARAAAAyAAAENAhgBAkpwAQ6AAAyAAAENAhgBAkpwAQ0AAAyAAAENAhgBAkpwAQwAAAyAAAENAhgBAkpwAQsAAAyAAAENAhgBAkpwAQoAAAyAAAENAhgBAkpwAQkAAAyAAAENAhgDAkpwAQAAAAgAAQ0CGAECSnABCAAADIAAAQ0CGAECSnABB4AADIAAAQ0CGAECSnABBwAADIAAAQ0A=';

export async function treeHash(dir: string): Promise<string> {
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

export async function prepareCompareInputs(root:string) {
    const stripProbeDir = new URL('../fixtures/strip-probe/build/', import.meta.url);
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

    return refPath;
}
