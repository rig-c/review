import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import type { RebuildStatusView } from '../../web/rebuild-client.ts';

function treeSha256(dir: string): string {
  const hash = createHash('sha256');
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const full = join(d, e.name);
      if (e.isDirectory()) walk(full);
      else {
        hash.update(relative(dir, full).replace(/\\/g, '/'));
        hash.update(readFileSync(full));
      }
    }
  };
  walk(dir);
  return hash.digest('hex');
}


/**
 * Stand-in `@rig-c/parts@2.0.0` + `@rig-c/core@3.0.0` that faithfully implements:
 * - `rig --config <cfg>`: reads `cfg.bones`, `cfg.constraints` and `cfg.motion.animations_from` from the config and
 *   writes `out/rig.json` and `out/motion.json`.
 * - `retune --rig <handoff-rig> --config <cfg>`: copies `<handoff-rig>` (`bones` and `motion.json` from the handoff)
 *   and updates only `constraints` in `out/rig.json` from `<cfg>`, matching `@rig-c/parts@2.0.0`.
 * - `check --rig <rig> --out <out>`: writes passing `check.json`.
 */
const STANDIN_PARTS = `const fs = require('fs'), path = require('path');
const a = process.argv.slice(2);
const f = n => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : null; };
if (a[0] === '--version') { console.log('2.0.0'); process.exit(0); }
const copyDir = (src, dst) => {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    if (e.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
};
if (a[0] === 'check') {
  const out = f('--out');
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'check.json'), JSON.stringify({
    PASS: true,
    gate_spine_html_green: true,
    ANIMATIONS_DO_NOT_FOLD: { status: 'PASS', worst: 0 },
    TEXTURE_STRETCH: { status: 'PASS', worst: 1.01 }
  }));
  console.log('check: PASS (2 of 2 bar(s) met)');
  process.exit(0);
}
if (a[0] === 'retune') {
  const rigIn = f('--rig'), cfgPath = f('--config'), out = f('--out');
  const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  copyDir(rigIn, out);
  const rigDoc = JSON.parse(fs.readFileSync(path.join(out, 'rig.json'), 'utf8'));
  rigDoc.constraints = cfg.constraints;
  fs.writeFileSync(path.join(out, 'rig.json'), JSON.stringify(rigDoc, null, 1) + '\\n');
  console.log('rig-parts retune: wrote ' + out);
  process.exit(0);
}
if (a[0] === 'rig') {
  const cfgPath = f('--config'), partsDir = f('--parts'), out = f('--out');
  const cfgDir = path.dirname(path.resolve(cfgPath));
  const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  if (partsDir && fs.existsSync(path.join(partsDir, 'rig'))) copyDir(path.join(partsDir, 'rig'), out);
  else fs.mkdirSync(out, { recursive: true });
  const bones = (cfg.bones || []).map(b => ({
    name: b.name,
    ...(b.parent ? { parent: b.parent } : {}),
    x: Array.isArray(b.at) ? b.at[0] - 400 : 0,
    y: Array.isArray(b.at) ? 750 - b.at[1] : 0,
    at: b.at,
    rotation: 0,
    scaleX: 1,
    scaleY: 1
  }));
  const rigDoc = {
    spec: 'rigc-rig/1',
    bones: [{ name: 'root', x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 }, ...bones],
    constraints: cfg.constraints || [],
    slots: [],
    skins: { default: {} }
  };
  fs.writeFileSync(path.join(out, 'rig.json'), JSON.stringify(rigDoc, null, 1) + '\\n');
  if (cfg.motion && cfg.motion.animations_from) {
    const animPath = path.resolve(cfgDir, cfg.motion.animations_from);
    const animDoc = JSON.parse(fs.readFileSync(animPath, 'utf8'));
    fs.writeFileSync(path.join(out, 'motion.json'), JSON.stringify(animDoc, null, 1) + '\\n');
  }
  fs.writeFileSync(path.join(out, 'mesh_report.json'), JSON.stringify({ spec: 'rig-parts-mesh-report/1', parts: {} }, null, 1) + '\\n');
  fs.writeFileSync(path.join(out, 'sets.json'), JSON.stringify({ sets: [{ name: 'base' }] }, null, 1) + '\\n');
  fs.mkdirSync(path.join(out, 'images'), { recursive: true });
  fs.writeFileSync(path.join(out, 'images', 'chest.png'), 'png-chest');
  console.log('rig-parts rig: wrote ' + out);
  process.exit(0);
}
process.exit(2);
`;

const STANDIN_RIGC = `const fs = require('fs'), path = require('path'), crypto = require('crypto');
const a = process.argv.slice(2);
const f = n => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : null; };
if (a[0] === '--version') { console.log('3.0.0'); process.exit(0); }
const out = f('--out'), rigPath = f('--rig');
const rigDir = path.dirname(path.resolve(rigPath));
const rigBytes = fs.readFileSync(rigPath);
const motionPath = path.join(rigDir, 'motion.json');
const motionBytes = fs.existsSync(motionPath) ? fs.readFileSync(motionPath) : Buffer.from('{}');
const digest = crypto.createHash('sha256').update(rigBytes).update(motionBytes).digest('hex');
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'skeleton.model.json'), JSON.stringify({
  spec: 'rigc-compiled/3',
  stage: { x: -400, y: 0, width: 800, height: 750 },
  bones: [{ name: 'root', x: 0, y: 0 }, { name: 'hip', parent: 'root', x: 0, y: 330 }, { name: 'chest', parent: 'hip', x: 0, y: 20 }],
  slots: [],
  skins: [{ name: 'default', attachments: {} }],
  animations: [{ name: 'idle', duration: 2, bones: [], slots: [] }, { name: 'breath', duration: 2, bones: [], slots: [] }],
  pages: [{ name: 'skeleton.png' }],
  rigSha256: digest
}));
fs.writeFileSync(path.join(out, 'skeleton.png'), 'png-' + digest.slice(0, 16));
console.log('rigc build: wrote ' + out);
process.exit(0);
`;

function createHermeticWorkspace() {
  const root = mkdtempSync(join(tmpdir(), 'review-250-'));
  mkdirSync(join(root, 'node_modules/@rig-c/parts/bin'), { recursive: true });
  mkdirSync(join(root, 'node_modules/@rig-c/core/bin'), { recursive: true });
  writeFileSync(
    join(root, 'node_modules/@rig-c/parts/package.json'),
    JSON.stringify({ name: '@rig-c/parts', version: '2.0.0', bin: { 'rig-parts': './bin/rig-parts.cjs' } }),
  );
  writeFileSync(join(root, 'node_modules/@rig-c/parts/bin/rig-parts.cjs'), STANDIN_PARTS);
  writeFileSync(
    join(root, 'node_modules/@rig-c/core/package.json'),
    JSON.stringify({ name: '@rig-c/core', version: '3.0.0', bin: { rigc: './bin/rigc.cjs' } }),
  );
  writeFileSync(join(root, 'node_modules/@rig-c/core/bin/rigc.cjs'), STANDIN_RIGC);

  const makePackage = (name: string) => {
    const pkg = join(root, name);
    const rigDir = join(pkg, 'rig/out/rig');
    mkdirSync(join(rigDir, 'images'), { recursive: true });
    mkdirSync(join(pkg, 'rig/out/parts'), { recursive: true });
    const animationsDoc = {
      spec: 'rigc-motion/1',
      animations: {
        idle: {
          duration: 2,
          loop: true,
          tracks: [
            {
              bone: 'chest',
              property: 'rotate',
              keys: [
                { t: 0, v: [0] },
                { t: 1, v: [2] },
                { t: 2, v: [0] },
              ],
            },
          ],
        },
        breath: {
          duration: 2,
          loop: true,
          tracks: [
            {
              bone: 'chest',
              property: 'rotate',
              keys: [
                { t: 0, v: [0] },
                { t: 1, v: [-1.8] },
                { t: 2, v: [0] },
              ],
            },
          ],
        },
      },
    };
    const cfg = {
      bones: [
        { name: 'hip', parent: 'root', at: [400, 420] },
        { name: 'chest', parent: 'hip', at: [400, 340] },
      ],
      constraints: [
        { type: 'physics', name: 'hairback_r0_phys', bone: 'chest', rotate: 1, strength: 100, damping: 0.85 },
      ],
      motion: {
        duration: 2,
        animations_from: 'animations.json',
        tracks: [{ bone: 'chest', prop: 'rotate', amp: 2, period: 2, phase: 0 }],
      },
    };
    writeFileSync(join(pkg, 'rig/animations.json'), JSON.stringify(animationsDoc, null, 1) + '\n');
    writeFileSync(join(pkg, 'rig/config.json'), JSON.stringify(cfg, null, 1) + '\n');
    writeFileSync(join(pkg, 'rig/out/parts.json'), '{}\n');

    // Run stand-in `rig` and `rigc` once to populate the inspected build identically to the baseline.
    const proc1 = Bun.spawnSync([
      process.execPath,
      join(root, 'node_modules/@rig-c/parts/bin/rig-parts.cjs'),
      'rig',
      '--config',
      join(pkg, 'rig/config.json'),
      '--parts',
      join(pkg, 'rig/out'),
      '--out',
      rigDir,
    ]);
    if (proc1.exitCode !== 0) throw new Error(proc1.stderr.toString() || proc1.stdout.toString());
    const proc2 = Bun.spawnSync([
      process.execPath,
      join(root, 'node_modules/@rig-c/core/bin/rigc.cjs'),
      'build',
      '--rig',
      join(rigDir, 'rig.json'),
      '--out',
      pkg,
    ]);
    if (proc2.exitCode !== 0) throw new Error(proc2.stderr.toString() || proc2.stdout.toString());
    writeFileSync(join(pkg, 'motion.json'), readFileSync(join(rigDir, 'motion.json')));
    return pkg;
  };

  return { root, state: join(root, 'state'), makePackage };
}

async function waitBaseline(base: string, prefix = '/api/rebuild'): Promise<RebuildStatusView> {
  for (let i = 0; i < 200; i++) {
    const status = (await (await fetch(base + prefix)).json()) as RebuildStatusView;
    if (status.baseline && status.baseline.status !== 'running') return status;
    await Bun.sleep(25);
  }
  throw new Error('baseline did not settle');
}

async function settleJob<T extends { id: string; status: string }>(
  base: string,
  job: T,
  prefix = '/api/rebuild',
): Promise<T> {
  let current = job;
  for (let i = 0; current.status === 'running' && i < 200; i++) {
    await Bun.sleep(25);
    current = (await (await fetch(`${base}${prefix}/${current.id}`)).json()) as T;
  }
  return current;
}

export { createHermeticWorkspace, settleJob, treeSha256, waitBaseline };
