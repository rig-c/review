import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

function buildMotionAnimations(
  motionDoc: {
    easings?: Record<string, readonly [number, number, number, number]>;
    animations: Record<
      string,
      {
        duration?: number;
        tracks?: Array<{
          bone?: string;
          slot?: string;
          property: string;
          lag?: number;
          keys: Array<{
            t: number;
            v?: unknown;
            derive?: unknown;
            curve?: number[] | 'stepped';
            ease?: string;
          }>;
        }>;
      }
    >;
  },
) {
  const f32 = (n: number) => Math.fround(Number(n));
  const keyTime = (n: number) => f32(Math.round(Number(n) * 360000) / 360000);
  const animations = [];
  for (const [name, anim] of Object.entries(motionDoc.animations || {})) {
    const bonesMap: Record<string, Array<{ name: string; keys: unknown[] }>> = {};
    for (const track of anim.tracks || []) {
      if (!track.bone || track.property === 'inherit') continue;
      if (track.keys.some((k) => k && typeof k === 'object' && 'derive' in k)) continue;
      const keys = track.keys.map((k, idx) => {
        const vArr = Array.isArray(k.v) ? (k.v as number[]) : [0];
        const entry: Record<string, unknown> = { time: keyTime(k.t) };
        if (track.property === 'translate' || track.property === 'scale' || track.property === 'shear') {
          entry.x = f32(vArr[0]!);
          entry.y = f32(vArr[1]!);
        } else {
          entry.value = f32(vArr[0]!);
        }
        const next = track.keys[idx + 1];
        if (next && Array.isArray(next.v)) {
          const nextV = next.v as number[];
          if (k.curve === 'stepped') {
            entry.curve = 'stepped';
          } else if (Array.isArray(k.curve)) {
            entry.curve = k.curve.map(f32);
          } else if (typeof k.ease === 'string' && motionDoc.easings?.[k.ease]) {
            const [hx1, hy1, hx2, hy2] = motionDoc.easings[k.ease]!;
            const dt = next.t - k.t;
            const cArr: number[] = [];
            for (let c = 0; c < vArr.length; c++) {
              const v1 = vArr[c]!,
                dv = nextV[c]! - v1;
              cArr.push(f32(k.t + dt * hx1), f32(v1 + dv * hy1), f32(k.t + dt * hx2), f32(v1 + dv * hy2));
            }
            entry.curve = cArr;
          }
        }
        return entry;
      });
      (bonesMap[track.bone] ??= []).push({ name: track.property, keys });
    }
    const animBones = Object.entries(bonesMap).map(([bName, timelines]) => ({ name: bName, timelines }));
    animations.push({
      name,
      duration: f32(anim.duration || 0),
      bones: animBones,
      slots: [],
      constraints: { ik: [], transform: [], path: [], physics: [], slider: [] },
      attachments: [],
      drawOrder: [],
      events: [],
    });
  }
  return animations;
}

export async function setupBrowserFixture(root: string) {
  const pkgDir = join(root, 'pkg');
  mkdirSync(join(pkgDir, 'out', 'rig'), { recursive: true });
  mkdirSync(join(pkgDir, 'out', 'parts'), { recursive: true });
  mkdirSync(join(pkgDir, 'images'), { recursive: true });

  const baseProbeModel = JSON.parse(
    readFileSync(new URL('../fixtures/strip-probe/build/skeleton.model.json', import.meta.url), 'utf8'),
  );
  const rigidPng = readFileSync(new URL('../fixtures/strip-probe/build/rigid.png', import.meta.url));
  const meshPng = readFileSync(new URL('../fixtures/strip-probe/build/mesh.png', import.meta.url));
  writeFileSync(join(pkgDir, 'rigid.png'), rigidPng);
  writeFileSync(join(pkgDir, 'mesh.png'), meshPng);
  writeFileSync(join(pkgDir, 'images', 'rigid.png'), rigidPng);
  writeFileSync(join(pkgDir, 'images', 'mesh.png'), meshPng);

  const demoAnimObj = JSON.parse(readFileSync(new URL('../fixtures/motion/demo.json', import.meta.url), 'utf8'));
  demoAnimObj.easings = { ...(demoAnimObj.easings || {}), easeOutQuad: [0.25, 0.46, 0.45, 0.94] };
  // Add read-only tracks to 'tilt' for Bar 5 verification, plus 'idle' and the 16-track × 115-key (1,840-key) 'hello' clip for Bar 7
  demoAnimObj.animations.tilt.tracks.push(
    {
      bone: 'head',
      property: 'translate',
      keys: [
        { t: 0, v: [0, 0] },
        { t: 0.8, v: [4, -2] },
        { t: 1.6, v: [0, 0] },
      ],
    },
    {
      bone: 'chest',
      property: 'rotate',
      keys: [
        { t: 0, v: [0] },
        { t: 0.5, v: [3] },
        { t: 1.1, v: [-2] },
        { t: 1.6, v: [0] },
      ],
    },
    { bone: 'head', property: 'inherit', keys: [{ t: 0, v: 'noScale' }] },
    {
      bone: 'brow_r',
      property: 'translatex',
      keys: [
        { t: 0, derive: { kind: 'turn', degrees: -10, depth: 3 } },
        { t: 1.6, derive: { kind: 'turn', degrees: 10, depth: 3 } },
      ],
    },
    {
      bone: 'sleeve_l0',
      property: 'rotate',
      lag: 0.05,
      keys: [
        { t: 0, v: [0] },
        { t: 1.6, v: [8] },
      ],
    },
    {
      slot: 'rigid',
      property: 'attachment',
      keys: [
        { t: 0, v: 'rigid' },
        { t: 0.8, v: 'rigid' },
      ],
    },
    {
      group: 'brows',
      property: 'translatey',
      keys: [
        { t: 0, v: [0] },
        { t: 1.6, v: [2] },
      ],
    },
  );
  demoAnimObj.animations.idle = {
    duration: 2.0,
    loop: true,
    tracks: [
      {
        bone: 'chest',
        property: 'translatey',
        keys: [
          { t: 0, v: [0] },
          { t: 1.0, v: [2] },
          { t: 2.0, v: [0] },
        ],
      },
    ],
  };

  const makeHelloKeys = (dim: 1 | 2) =>
    Array.from({ length: 115 }, (_, k) => ({
      t: Number((k / 24).toFixed(4)),
      v: dim === 1 ? [Number((Math.sin(k * 0.2) * 5).toFixed(4))] : [Number((k * 0.1).toFixed(4)), 0],
    }));
  demoAnimObj.animations.hello = {
    duration: 4.75,
    loop: false,
    tracks: [
      { bone: 'hip', property: 'translate', keys: makeHelloKeys(2) },
      { bone: 'chest', property: 'rotate', keys: makeHelloKeys(1) },
      { bone: 'head', property: 'rotate', keys: makeHelloKeys(1) },
      { group: 'brows', property: 'translatey', keys: makeHelloKeys(1) },
      { group: 'eyes', property: 'scaley', keys: makeHelloKeys(1) },
      { bone: 'brow_r', property: 'rotate', keys: makeHelloKeys(1) },
      { bone: 'brow_l', property: 'rotate', keys: makeHelloKeys(1) },
      { bone: 'mouth', property: 'translatey', keys: makeHelloKeys(1) },
      { bone: 'sleeve_l0', property: 'rotate', keys: makeHelloKeys(1) },
      { bone: 'sleeve_l1', property: 'rotate', keys: makeHelloKeys(1) },
      { bone: 'sleeve_l2', property: 'rotate', keys: makeHelloKeys(1) },
      { bone: 'chest', property: 'translatex', keys: makeHelloKeys(1) },
      { bone: 'chest', property: 'translatey', keys: makeHelloKeys(1) },
      { bone: 'head', property: 'translatex', keys: makeHelloKeys(1) },
      { bone: 'head', property: 'translatey', keys: makeHelloKeys(1) },
      { bone: 'hip', property: 'rotate', keys: makeHelloKeys(1) },
    ],
  };

  demoAnimObj.animations.smile.tracks.push({
    bone: 'head_ctl',
    property: 'rotate',
    keys: [
      { t: 0, v: [0] },
      { t: 1.4, v: [0] },
    ],
  });

  // jscpd:ignore-start -- standalone browser fixture writes synthetic demo config/skeleton matching animation-apply.test.ts unit fixture
  const demoAnimText = JSON.stringify(demoAnimObj, null, 2) + '\n';
  writeFileSync(join(pkgDir, 'animations.json'), demoAnimText);

  const config = {
    key: 'demo',
    motion: { animations_from: 'animations.json' },
    meshes: {},
  };
  const configText = JSON.stringify(config, null, 2) + '\n';
  writeFileSync(join(pkgDir, 'config.json'), configText);
  writeFileSync(join(pkgDir, 'out', 'parts.json'), '{}\n');

  const bones = [
    { name: 'root', x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
    { name: 'hip', parent: 'root', x: 0, y: 5, rotation: 0, scaleX: 1, scaleY: 1 },
    // jscpd:ignore-end
    { name: 'chest', parent: 'hip', x: 0, y: 10, rotation: 0, scaleX: 1, scaleY: 1 },
    { name: 'head', parent: 'chest', x: 0, y: 15, rotation: 0, scaleX: 1, scaleY: 1 },
    { name: 'head_ctl', parent: 'chest', x: 0, y: 15, rotation: 0, scaleX: 1, scaleY: 1 },
    { name: 'head_up', parent: 'head', x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
    { name: 'rigid', parent: 'head', x: -18, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
    { name: 'mesh', parent: 'chest', x: 18, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
    { name: 'brow_r', parent: 'head', x: -5, y: 5, rotation: 0, scaleX: 1, scaleY: 1 },
    { name: 'brow_l', parent: 'head', x: 5, y: 5, rotation: 0, scaleX: 1, scaleY: 1 },
    { name: 'eye_r', parent: 'head', x: -4, y: 2, rotation: 0, scaleX: 1, scaleY: 1 },
    { name: 'eye_l', parent: 'head', x: 4, y: 2, rotation: 0, scaleX: 1, scaleY: 1 },
    { name: 'mouth', parent: 'head', x: 0, y: -5, rotation: 0, scaleX: 1, scaleY: 1 },
    { name: 'sleeve_l0', parent: 'chest', x: -10, y: 10, rotation: 0, scaleX: 1, scaleY: 1 },
    { name: 'sleeve_l1', parent: 'sleeve_l0', x: -10, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
    { name: 'sleeve_l2', parent: 'sleeve_l1', x: -10, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
    { name: 'sleeve_r0', parent: 'chest', x: 10, y: 10, rotation: 0, scaleX: 1, scaleY: 1 },
    { name: 'sleeve_r1', parent: 'sleeve_r0', x: 10, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
    { name: 'leg_r0', parent: 'hip', x: 6, y: -10, rotation: 0, scaleX: 1, scaleY: 1 },
    { name: 'leg_r1', parent: 'leg_r0', x: 0, y: -12, rotation: 0, scaleX: 1, scaleY: 1 },
    { name: 'leg_l0', parent: 'hip', x: -6, y: -10, rotation: 0, scaleX: 1, scaleY: 1 },
    { name: 'leg_l1', parent: 'leg_l0', x: 0, y: -12, rotation: 0, scaleX: 1, scaleY: 1 },
    { name: 'skirt_r0', parent: 'hip', x: 8, y: -4, rotation: 0, scaleX: 1, scaleY: 1 },
    { name: 'skirt_c0', parent: 'hip', x: 0, y: -4, rotation: 0, scaleX: 1, scaleY: 1 },
    { name: 'skirt_l0', parent: 'hip', x: -8, y: -4, rotation: 0, scaleX: 1, scaleY: 1 },
  ];

  const baseModelTemplate = {
    ...baseProbeModel,
    bones,
    constraints: [
      {
        kind: 'physics',
        name: 'skirt_phys',
        declaredIn: 'rig',
        bone: 'skirt_c0',
        rotate: 1,
        strength: 100,
        damping: 0.85,
        inertia: 0.5,
        mass: 1,
        wind: 0,
        gravity: 0,
        mix: 1,
      },
    ],
    animations: buildMotionAnimations(demoAnimObj),
    editorOrder: {
      ...baseProbeModel.editorOrder,
      animations: Object.keys(demoAnimObj.animations),
    },
  };

  writeFileSync(
    join(pkgDir, 'out', 'rig', 'rig.json'),
    JSON.stringify({ spec: 'rigc-rig/1', bones, slots: baseProbeModel.slots, skins: { default: {} } }, null, 1) + '\n',
  );
  writeFileSync(join(pkgDir, 'out', 'rig', 'motion.json'), JSON.stringify(demoAnimObj, null, 1) + '\n');
  writeFileSync(
    join(pkgDir, 'out', 'rig', 'mesh_report.json'),
    JSON.stringify({ spec: 'rig-parts-mesh-report/1', parts: {} }, null, 1) + '\n',
  );
  writeFileSync(join(pkgDir, 'skeleton.model.json'), JSON.stringify(baseModelTemplate));
  writeFileSync(join(root, 'template.model.json'), JSON.stringify(baseModelTemplate));

  // Stand-in producer (@rig-c/parts@2.0.0 + rig-c@3.0.0) that compiles motion.json into skeleton.model.json + rigid.png + mesh.png
  mkdirSync(join(root, 'node_modules', '@rig-c', 'parts', 'bin'), { recursive: true });
  mkdirSync(join(root, 'node_modules', 'rig-c', 'bin'), { recursive: true });
  writeFileSync(
    join(root, 'node_modules', '@rig-c', 'parts', 'package.json'),
    JSON.stringify({ name: '@rig-c/parts', version: '2.0.0', bin: { 'rig-parts': './bin/rig-parts.cjs' } }),
  );
  writeFileSync(
    join(root, 'node_modules', 'rig-c', 'package.json'),
    JSON.stringify({ name: 'rig-c', version: '3.0.0', bin: { rigc: './bin/rigc.cjs' } }),
  );

  const standinPartsCjs = `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
const cmd = args[0];
const arg = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : null; };

if (cmd === '--version') {
  console.log('2.0.0');
  process.exit(0);
}
if (cmd === 'rig') {
  const cfgPath = arg('--config');
  const outDir = arg('--out');
  const cfgDir = path.dirname(path.resolve(cfgPath));
  const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  const animFromRel = cfg.motion && cfg.motion.animations_from;
  const animFromPath = path.resolve(cfgDir, animFromRel);
  const animDoc = JSON.parse(fs.readFileSync(animFromPath, 'utf8'));
  for (const [animName, anim] of Object.entries(animDoc.animations || {})) {
    const dur = Number(anim.duration || 0);
    for (const track of (anim.tracks || [])) {
      if (!track.bone) continue;
      for (const k of (track.keys || [])) {
        if (typeof k.t === 'number' && k.t > dur + 1e-9) {
          console.log('  FAIL  RIG_RIGC_GREEN: rigc compile error: motion.json: animation "' + animName + '" bone "' + track.bone + '" ' + track.property + ': key at ' + k.t + 's is past the declared duration ' + dur + 's (see rigc guide CE_COMPILE_KEY_AFTER_DURATION)');
          console.log('refused: 1 problem(s)');
          process.exit(1);
        }
      }
    }
  }
  fs.mkdirSync(outDir, { recursive: true });
  const srcRigDir = ${JSON.stringify(join(pkgDir, 'out', 'rig'))};
  fs.copyFileSync(path.join(srcRigDir, 'rig.json'), path.join(outDir, 'rig.json'));
  fs.copyFileSync(path.join(srcRigDir, 'mesh_report.json'), path.join(outDir, 'mesh_report.json'));
  fs.writeFileSync(path.join(outDir, 'motion.json'), JSON.stringify(animDoc, null, 1) + '\\n');
  console.log('rig-parts rig: wrote ' + outDir);
  process.exit(0);
}
if (cmd === 'check') {
  const outDir = arg('--out');
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'check.json'), JSON.stringify({
    PASS: true,
    gate_spine_html_green: true,
    MESH_CLEAN: { status: 'PASS' }
  }));
  console.log('check: PASS (1 of 1 bar(s) met)');
  process.exit(0);
}
process.exit(1);
`;

  const standinRigcCjs = `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
const cmd = args[0];
const arg = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : null; };
const f32 = (n) => Math.fround(Number(n));
const keyTime = (n) => f32(Math.round(Number(n) * 360000) / 360000);

if (cmd === '--version') {
  console.log('3.0.0');
  process.exit(0);
}
if (cmd === 'build') {
  const motionPath = arg('--motion');
  const out = arg('--out');
  const motion = JSON.parse(fs.readFileSync(motionPath, 'utf8'));
  const easings = motion.easings || {};
  const animations = [];
  for (const [name, anim] of Object.entries(motion.animations || {})) {
    const dur = Number(anim.duration || 0);
    const bonesMap = {};
    for (const track of (anim.tracks || [])) {
      for (const k of (track.keys || [])) {
        if (k.t > dur + 1e-9) {
          console.error('CE_COMPILE_KEY_AFTER_DURATION: animation "' + name + '" key at t=' + k.t + 's exceeds duration ' + dur + 's');
          process.exit(1);
        }
      }
      if (!track.bone || track.property === 'inherit') continue;
      if ((track.keys || []).some((k) => k && typeof k === 'object' && 'derive' in k)) continue;
      const keys = track.keys.map((k, idx) => {
        const entry = { time: keyTime(k.t) };
        if (track.property === 'translate' || track.property === 'scale' || track.property === 'shear') {
          entry.x = f32(k.v[0]);
          entry.y = f32(k.v[1]);
        } else {
          entry.value = f32(k.v[0]);
        }
        const next = track.keys[idx + 1];
        if (next && Array.isArray(next.v)) {
          if (k.curve === 'stepped') {
            entry.curve = 'stepped';
          } else if (Array.isArray(k.curve)) {
            entry.curve = k.curve.map(f32);
          } else if (typeof k.ease === 'string' && Array.isArray(easings[k.ease])) {
            const [hx1, hy1, hx2, hy2] = easings[k.ease];
            const dt = next.t - k.t;
            const cArr = [];
            for (let c = 0; c < k.v.length; c++) {
              const v1 = k.v[c], dv = next.v[c] - v1;
              cArr.push(f32(k.t + dt * hx1), f32(v1 + dv * hy1), f32(k.t + dt * hx2), f32(v1 + dv * hy2));
            }
            entry.curve = cArr;
          }
        }
        return entry;
      });
      if (!bonesMap[track.bone]) bonesMap[track.bone] = [];
      bonesMap[track.bone].push({ name: track.property, keys });
    }
    const animBones = Object.entries(bonesMap).map(([bName, timelines]) => ({ name: bName, timelines }));
    animations.push({
      name,
      duration: f32(dur),
      bones: animBones,
      slots: [],
      constraints: { ik: [], transform: [], path: [], physics: [], slider: [] },
      attachments: [],
      drawOrder: [],
      events: [],
    });
  }
  const pkgRoot = ${JSON.stringify(pkgDir)};
  const tpl = JSON.parse(fs.readFileSync(${JSON.stringify(join(root, 'template.model.json'))}, 'utf8'));
  tpl.animations = animations;
  tpl.editorOrder.animations = animations.map((a) => a.name);
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'skeleton.model.json'), JSON.stringify(tpl));
  fs.copyFileSync(path.join(pkgRoot, 'rigid.png'), path.join(out, 'rigid.png'));
  fs.copyFileSync(path.join(pkgRoot, 'mesh.png'), path.join(out, 'mesh.png'));
  console.log('rigc: wrote ' + path.join(out, 'skeleton.model.json'));
  process.exit(0);
}
process.exit(1);
`;

  writeFileSync(join(root, 'node_modules', '@rig-c', 'parts', 'bin', 'rig-parts.cjs'), standinPartsCjs, {
    mode: 0o755,
  });
  writeFileSync(join(root, 'node_modules', 'rig-c', 'bin', 'rigc.cjs'), standinRigcCjs, { mode: 0o755 });

  return { pkgDir, demoAnimText };
}
