import { expect } from 'bun:test';
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { readAnimationInspection } from '../../src/animation-inspection.ts';
import { draftTrackToInspectionTrack } from '../../src/animation-ops.ts';
import { sha256 } from './animation-ops-fixture.ts';

/**
 * Stand-in producer (`@rig-c/parts@2.0.0` + `rig-c@3.0.0`) for hermetic CI tests.
 *
 * What this stand-in proves:
 * - Review's server contract (`POST /api/rebuild` and `/api/compare/:side/rebuild` with `{animation}`),
 *   required `animationsFromHash` verification against the handoff file, cumulative `ops` splicing onto
 *   the handoff `animations_from` text, `ANIMATION_OPS_EMPTY` / `ANIMATION_OPS_NOOP` pre-flight refusals,
 *   deterministic `animationId`, pack-flag forwarding (`--idle-keys`, `--page-edges`, `--pack-shape`),
 *   producer refusal propagation (`CE_COMPILE_KEY_AFTER_DURATION`), H5 channel/handle projection,
 *   and session Undo (both kept-build restore and evicted-build re-execution).
 *
 * What this stand-in cannot prove:
 * - Real `rig-parts rig` merging `config.motion.animations_from` with config-generated idle/physics tracks,
 *   real `rigc build` atlas packing and binary/JSON model compilation, and real `rig-parts check` gates.
 * - Live end-to-end proof against the installed `@rig-c/parts` and `rig-c` binaries on the public
 *   `examples/demo` package is run via `$TMPDIR/run-live-slice2.ts` and `$TMPDIR/run-live-compare.ts`
 *   and recorded in the issue's `slice2-receipt.json`.
 */
const STANDIN_RIG_PARTS = `const fs = require('fs'), path = require('path');
const a = process.argv.slice(2);
const f = n => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : null; };
if (a[0] === '--version') { console.log('2.0.0'); process.exit(0); }
if (a[0] === 'check') {
  const out = f('--out');
  const envPath = f('--environment');
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'check.json'), JSON.stringify({
    PASS: true,
    gate_spine_html_green: true,
    MESH_CLEAN: { status: 'PASS' }
  }));
  console.log('check: PASS (1 of 1 bar(s) met)' + (envPath ? ' [env=' + path.basename(envPath) + ']' : ''));
  process.exit(0);
}
if (a[0] === 'rig') {
  const cfgPath = f('--config');
  const out = f('--out');
  const pageEdges = f('--page-edges') || 'free';
  const packShape = f('--pack-shape') || 'polygon';
  const cfgDir = path.dirname(path.resolve(cfgPath));
  const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  const animRel = cfg.motion && cfg.motion.animations_from;
  if (!animRel) {
    console.log('  FAIL  ANIMATION_SOURCE_MISSING: config.motion.animations_from missing');
    console.log('refused: 1 problem(s)');
    process.exit(1);
  }
  const animPath = path.resolve(cfgDir, animRel);
  const animDoc = JSON.parse(fs.readFileSync(animPath, 'utf8'));
  for (const [animName, anim] of Object.entries(animDoc.animations || {})) {
    const dur = anim.duration;
    for (const track of anim.tracks || []) {
      if (!track.bone) continue;
      for (const k of track.keys || []) {
        if (typeof k.t === 'number' && k.t > dur) {
          console.log('  FAIL  RIG_RIGC_GREEN: rigc build --profile rig-play --pack --page-edges ' + pageEdges + ' --pack-shape ' + packShape + ' — exited 1: rigc compile error: motion.json: animation "' + animName + '" bone "' + track.bone + '" ' + track.property + ': key at ' + k.t + 's is past the declared duration ' + dur + 's (see rigc guide CE_COMPILE_KEY_AFTER_DURATION)');
          console.log('refused: 1 problem(s)');
          process.exit(1);
        }
      }
    }
  }
  fs.mkdirSync(out, { recursive: true });
  const bones = [
    { name: 'root', x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
    { name: 'hip', parent: 'root', x: 0, y: 10, rotation: 0, scaleX: 1, scaleY: 1 },
    { name: 'chest', parent: 'hip', x: 0, y: 20, rotation: 0, scaleX: 1, scaleY: 1 },
    { name: 'head', parent: 'chest', x: 0, y: 30, rotation: 0, scaleX: 1, scaleY: 1 },
    { name: 'brow_r', parent: 'head', x: -5, y: 5, rotation: 0, scaleX: 1, scaleY: 1 },
    { name: 'brow_l', parent: 'head', x: 5, y: 5, rotation: 0, scaleX: 1, scaleY: 1 },
    { name: 'mouth', parent: 'head', x: 0, y: -5, rotation: 0, scaleX: 1, scaleY: 1 },
    { name: 'sleeve_l0', parent: 'chest', x: -10, y: 20, rotation: 0, scaleX: 1, scaleY: 1 },
    { name: 'sleeve_l1', parent: 'sleeve_l0', x: -10, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
    { name: 'sleeve_l2', parent: 'sleeve_l1', x: -10, y: 0, rotation: 0, scaleX: 1, scaleY: 1 }
  ];
  fs.writeFileSync(path.join(out, 'rig.json'), JSON.stringify({ spec: 'rigc-rig/1', bones, slots: [], skins: { default: {} } }, null, 2));
  fs.writeFileSync(path.join(out, 'motion.json'), JSON.stringify(animDoc, null, 2));
  fs.writeFileSync(path.join(out, 'mesh_report.json'), JSON.stringify({ spec: 'rig-parts-mesh-report/1', parts: {} }, null, 2));
  console.log('rig-parts rig: wrote ' + out + ' (page-edges=' + pageEdges + ', pack-shape=' + packShape + ')');
  process.exit(0);
}
process.exit(1);
`;

const STANDIN_RIGC = `const fs = require('fs'), path = require('path');
const a = process.argv.slice(2);
const f = n => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : null; };
const f32 = n => Math.fround(n);
const CHANNELS = {
  rotate: ['value'],
  translate: ['x', 'y'],
  translatex: ['value'],
  translatey: ['value'],
  scale: ['x', 'y'],
  scalex: ['value'],
  scaley: ['value'],
  shear: ['x', 'y'],
  shearx: ['value'],
  sheary: ['value']
};
if (a[0] === 'build') {
  const rig = JSON.parse(fs.readFileSync(f('--rig'), 'utf8'));
  const motion = JSON.parse(fs.readFileSync(f('--motion'), 'utf8'));
  const out = f('--out');
  const pageEdges = f('--page-edges') || 'free';
  const packShape = f('--pack-shape') || 'polygon';
  fs.mkdirSync(out, { recursive: true });
  const easings = motion.easings || {};
  const animations = [];
  for (const [name, anim] of Object.entries(motion.animations || {})) {
    const bonesMap = {};
    for (const track of anim.tracks || []) {
      if (!track.bone || !CHANNELS[track.property] || track.lag !== undefined) continue;
      if ((track.keys || []).some(k => k.derive !== undefined)) continue;
      const fields = CHANNELS[track.property];
      const keys = (track.keys || []).map((k, idx, arr) => {
        const next = arr[idx + 1];
        const entry = { time: f32(k.t) };
        fields.forEach((field, c) => { entry[field] = f32(k.v[c]); });
        if (next) {
          if (k.curve === 'stepped' || k.ease === 'stepped') {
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
    animations.push({ name, duration: f32(anim.duration || 0), bones: animBones, slots: [] });
  }
  const model = {
    spec: 'rigc-compiled/3',
    skeleton: { width: 100, height: 100 },
    pages: [{ name: 'skeleton.png', size: [64, 64] }],
    bones: rig.bones || [],
    slots: [],
    skins: [{ name: 'default', attachments: {} }],
    animations
  };
  fs.writeFileSync(path.join(out, 'skeleton.model.json'), JSON.stringify(model));
  fs.writeFileSync(path.join(out, 'skeleton.png'), 'png');
  console.log('rigc: wrote ' + path.join(out, 'skeleton.model.json') + ' (page-edges=' + pageEdges + ', pack-shape=' + packShape + ')');
  process.exit(0);
}
process.exit(1);
`;

export function treeSha256(dir: string): string {
  const h = createHash('sha256');
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = join(d, e.name);
      if (e.isDirectory()) walk(full);
      else {
        h.update(relative(dir, full));
        h.update(readFileSync(full));
      }
    }
  };
  walk(dir);
  return h.digest('hex');
}

export function assertCompiledMatchesDraftUnderH5(
  compiledModel: unknown,
  editedAnimText: string,
  animName: string,
  trackIndex: number,
): void {
  const doc = JSON.parse(editedAnimText) as {
    easings?: Record<string, readonly [number, number, number, number]>;
    animations: Record<
      string,
      {
        tracks: Array<{
          bone: string;
          property: string;
          keys: Array<{ t: number; v: number[]; ease?: string; curve?: number[] | 'stepped' }>;
        }>;
      }
    >;
  };
  const rawTrack = doc.animations[animName]!.tracks[trackIndex]!;
  const expected = draftTrackToInspectionTrack(rawTrack, '/expected', doc.easings);
  const inspection = readAnimationInspection(compiledModel, animName);
  expect(inspection).not.toBeNull();
  const actual = inspection!.tracks.find(
    (t) => t.kind === 'bone' && t.target === rawTrack.bone && t.name === rawTrack.property,
  );
  expect(actual).toBeDefined();
  expect(actual!.keys).toHaveLength(expected.keys.length);
  for (let i = 0; i < expected.keys.length; i++) {
    const ak = actual!.keys[i]!;
    const ek = expected.keys[i]!;
    expect(Math.fround(ak.time)).toBe(Math.fround(ek.time));
    for (const field of ['value', 'x', 'y'] as const) {
      if (ek[field] !== undefined || ak[field] !== undefined) {
        expect(Math.fround(Number(ak[field] ?? 0))).toBe(Math.fround(Number(ek[field] ?? 0)));
      }
    }
    if (ek.curve === 'stepped' || ak.curve === 'stepped') {
      expect(ak.curve).toBe(ek.curve);
    } else if (Array.isArray(ek.curve) || Array.isArray(ak.curve)) {
      expect(Array.isArray(ak.curve)).toBe(true);
      expect((ak.curve as number[]).map((n) => Math.fround(n))).toEqual(
        (ek.curve as number[]).map((n) => Math.fround(n)),
      );
    } else {
      expect(ak.curve).toBeUndefined();
    }
  }
}

export function createAnimationApplyFixture(root: string, pkgName = 'pkg'): {
  pkgDir: string;
  configHash: string;
  animationsFromHash: string;
  demoAnimText: string;
} {
  const pkgDir = join(root, pkgName);
  mkdirSync(join(pkgDir, 'out', 'rig'), { recursive: true });
  mkdirSync(join(pkgDir, 'out', 'parts'), { recursive: true });
  const demoAnimText = readFileSync(new URL('../fixtures/motion/demo.json', import.meta.url), 'utf8');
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
    { name: 'hip', parent: 'root', x: 0, y: 10, rotation: 0, scaleX: 1, scaleY: 1 },
    { name: 'chest', parent: 'hip', x: 0, y: 20, rotation: 0, scaleX: 1, scaleY: 1 },
    { name: 'head', parent: 'chest', x: 0, y: 30, rotation: 0, scaleX: 1, scaleY: 1 },
    { name: 'brow_r', parent: 'head', x: -5, y: 5, rotation: 0, scaleX: 1, scaleY: 1 },
    { name: 'brow_l', parent: 'head', x: 5, y: 5, rotation: 0, scaleX: 1, scaleY: 1 },
    { name: 'mouth', parent: 'head', x: 0, y: -5, rotation: 0, scaleX: 1, scaleY: 1 },
    { name: 'sleeve_l0', parent: 'chest', x: -10, y: 20, rotation: 0, scaleX: 1, scaleY: 1 },
    { name: 'sleeve_l1', parent: 'sleeve_l0', x: -10, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
    { name: 'sleeve_l2', parent: 'sleeve_l1', x: -10, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
  ];
  writeFileSync(
    join(pkgDir, 'out', 'rig', 'rig.json'),
    JSON.stringify({ spec: 'rigc-rig/1', bones, slots: [], skins: { default: {} } }, null, 2),
  );
  writeFileSync(join(pkgDir, 'out', 'rig', 'motion.json'), JSON.stringify(JSON.parse(demoAnimText), null, 2));
  writeFileSync(
    join(pkgDir, 'out', 'rig', 'mesh_report.json'),
    JSON.stringify({ spec: 'rig-parts-mesh-report/1', parts: {} }, null, 2),
  );
  const motionDoc = JSON.parse(demoAnimText) as {
    easings?: Record<string, readonly [number, number, number, number]>;
    animations: Record<string, { duration?: number; tracks?: Array<{ bone?: string; property: string; keys: Array<{ t: number; v: number[]; curve?: number[] | 'stepped'; ease?: string }> }> }>;
  };
  const f32 = (n: number) => Math.fround(Number(n));
  const keyTime = (n: number) => f32(Math.round(Number(n) * 360000) / 360000);
  const initialAnimations = Object.entries(motionDoc.animations).map(([name, anim]) => {
    const bonesMap: Record<string, Array<{ name: string; keys: unknown[] }>> = {};
    for (const track of anim.tracks ?? []) {
      if (!track.bone) continue;
      const keys = track.keys.map((k, idx) => {
        const entry: Record<string, unknown> = { time: keyTime(k.t) };
        if (track.property === 'translate' || track.property === 'scale' || track.property === 'shear') {
          entry.x = f32(k.v[0]!);
          entry.y = f32(k.v[1]!);
        } else {
          entry.value = f32(k.v[0]!);
        }
        const next = track.keys[idx + 1];
        if (next) {
          if (k.curve === 'stepped') entry.curve = 'stepped';
          else if (Array.isArray(k.curve)) entry.curve = k.curve.map(f32);
          else if (typeof k.ease === 'string' && motionDoc.easings?.[k.ease]) {
            const [hx1, hy1, hx2, hy2] = motionDoc.easings[k.ease]!;
            const dt = next.t - k.t;
            const cArr: number[] = [];
            for (let c = 0; c < k.v.length; c++) {
              const v1 = k.v[c]!, dv = next.v[c]! - v1;
              cArr.push(f32(k.t + dt * hx1), f32(v1 + dv * hy1), f32(k.t + dt * hx2), f32(v1 + dv * hy2));
            }
            entry.curve = cArr;
          }
        }
        return entry;
      });
      (bonesMap[track.bone] ??= []).push({ name: track.property, keys });
    }
    return {
      name,
      duration: f32(anim.duration ?? 0),
      bones: Object.entries(bonesMap).map(([bName, timelines]) => ({ name: bName, timelines })),
      slots: [],
    };
  });
  const initialModel = {
    spec: 'rigc-compiled/3',
    skeleton: { width: 100, height: 100 },
    pages: [{ name: 'skeleton.png', size: [64, 64] }],
    bones,
    slots: [],
    skins: [{ name: 'default', attachments: {} }],
    animations: initialAnimations,
  };
  writeFileSync(join(pkgDir, 'skeleton.model.json'), JSON.stringify(initialModel));
  writeFileSync(join(pkgDir, 'skeleton.png'), 'png');

  return {
    pkgDir,
    configHash: sha256(configText),
    animationsFromHash: sha256(demoAnimText),
    demoAnimText,
  };
}

export function installStandinProducer(root: string): void {
  mkdirSync(join(root, 'node_modules', '@rig-c', 'parts', 'bin'), { recursive: true });
  mkdirSync(join(root, 'node_modules', 'rig-c', 'bin'), { recursive: true });
  writeFileSync(
    join(root, 'node_modules', '@rig-c', 'parts', 'package.json'),
    JSON.stringify({ name: '@rig-c/parts', version: '2.0.0', bin: { 'rig-parts': './bin/rig-parts.cjs' } }),
  );
  writeFileSync(join(root, 'node_modules', '@rig-c', 'parts', 'bin', 'rig-parts.cjs'), STANDIN_RIG_PARTS);
  writeFileSync(
    join(root, 'node_modules', 'rig-c', 'package.json'),
    JSON.stringify({ name: 'rig-c', version: '3.0.0', bin: { rigc: './bin/rigc.cjs' } }),
  );
  writeFileSync(join(root, 'node_modules', 'rig-c', 'bin', 'rigc.cjs'), STANDIN_RIGC);
}
