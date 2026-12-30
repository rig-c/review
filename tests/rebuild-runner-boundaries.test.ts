import { expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CONFIG_PATCH_SCHEMA, patchSha256, type ConfigPatch } from '../src/config-patch.ts';
import { loadReview } from '../src/manifest.ts';
import { assertReviewUnchanged } from '../src/reference.ts';
import { createRebuilds, rebuildDir, type PatchJob } from '../src/rebuild.ts';
import * as runnerModule from '../src/rebuild-runner.ts';

const producer = { name: '@rig-c/parts', version: '1.48.0' };
const entry = (grid: number) => ({ grid, segments: ['root'], r: 4 });
const config = JSON.stringify({ key: 'sample', meshes: { panel: entry(8) } });

// Both tools run through the ordinary installed-bin resolver. The grid selects
// where the stand-in stops, so parallel fixtures need no process-wide switches.
const executable = `
const {mkdirSync, readFileSync, writeFileSync} = require('node:fs');
const args = process.argv.slice(2);
const out = args[args.indexOf('--out') + 1];
mkdirSync(out, {recursive:true});
const write = (file, text) => writeFileSync(out + '/' + file, text);
if (args[0] === 'remesh') {
  const mesh = readFileSync('mesh.json','utf8');
  write('rig.json',mesh);
  const {grid} = JSON.parse(mesh);
  if (grid === 15) {
    write('motion.json','{');
    process.kill(process.pid, 'SIGTERM');
  }
  if (grid === 11) {
    write('remesh.json','{');
    console.error('FAIL  REMESH_CHECK_HELD: stopped after partial revision');
    process.exit(17);
  }
  write('remesh.json','{"request":{"part":"panel"}}');
  write('motion.json','{}');
} else if (args[0] === 'build') {
  const {grid} = JSON.parse(readFileSync('mesh.json','utf8'));
  const model = {spec:'rigc-compiled/3',pages:[{name:'sheet.png'}],grid};
  write('skeleton.model.json',grid === 12 ? '{' : JSON.stringify(model));
  if (grid !== 13) write('sheet.png','pixels');
  if (grid === 14) mkdirSync('result.json');
} else if (args[0] === 'check') {
  write('check.json','{"PASS":true}');
  console.log('check: PASS');
} else process.exit(9);
`;

async function fixture(root: string) {
  const pkg = join(root, 'sample'), stateDir = join(root, 'state');
  for (const subdir of ['out/rig', 'out/parts']) await mkdir(join(pkg, subdir), { recursive: true });
  for (const doc of ['motion', 'out/parts', 'out/rig/rig', 'out/rig/motion', 'out/rig/mesh_report']) {
    await writeFile(join(pkg, doc + '.json'), '{}');
  }
  const configPath = join(pkg, 'config.json');
  await writeFile(configPath, config);
  for (const [name, bin, version] of [[producer.name, 'rig-parts', producer.version], ['@rig-c/core', 'rigc', '2.64.1']] as const) {
    const dir = join(root, 'node_modules', name);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'package.json'), JSON.stringify({ name, version, bin: { [bin]: './tool.cjs' } }));
    await writeFile(join(dir, 'tool.cjs'), executable);
  }
  const p = await loadReview(pkg);
  const configHash = p.handoff!.record.config.sha256;
  const patch = (grid: number): ConfigPatch => ({
    schema: CONFIG_PATCH_SCHEMA, config_sha256: configHash, producer: { ...producer },
    ops: [{ op: 'replace', path: '/meshes/panel', value: entry(grid) }],
    op: { cmd: 'remesh', args: ['--part', 'panel'] },
  });
  let onCheck: (() => Promise<void>) | undefined;
  const runner = createRebuilds(p, {
    stateDir, starts: [root], bones: null,
    async unchanged() {
      await onCheck?.();
      await assertReviewUnchanged(p);
    },
  });
  const duringCheck = (hook: () => Promise<void>) => { onCheck = hook; };
  const dir = (id: string) => rebuildDir(stateDir, p.sourceHash, id);
  async function idle() {
    const deadline = Date.now() + 15_000;
    while (runner.busy() && Date.now() < deadline) await Bun.sleep(10);
    expect(runner.busy()).toBe(false);
  }
  async function settle(grid: number) {
    const reply = await runner.start({ patch: patch(grid) });
    await idle();
    return runner.read((reply.body as PatchJob).id) as PatchJob;
  }
  return { runner, configHash, configPath, patch, dir, idle, settle, duringCheck };
}

function boundary(name: string, body: (f: Awaited<ReturnType<typeof fixture>>) => Promise<void>) {
  test('#1454 ' + name, async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'rebuild-runner-')));
    try { await body(await fixture(root)); }
    finally { await rm(root, { recursive: true, force: true }); }
  }, 30_000);
}

boundary('only createRebuilds is public and malformed data never reaches a tool', async ({ runner, patch, configHash }) => {
  expect(Object.keys(runnerModule)).toEqual(['createRebuilds']);
  const inherited = Object.setPrototypeOf({ patch: patch(9) }, { environment: {} });
  let accessed = false;
  const accessor = { get patch() { accessed = true; return patch(9); } };
  const cyclic: Record<string, unknown> = {};
  cyclic.delta = cyclic;
  for (const body of [null, [], inherited, accessor, cyclic, { animation: null },
    { patch: patch(9), ['__proto__']: {} }, { patch: patch(9), constructor: 'extra' },
    { part: 'panel', configHash, regions: Array(1) }, { part: 'panel', configHash, regions: [null] },
    { part: 'panel', configHash, delta: Object.create({ ops: [] }) }]) {
    await expect(runner.start(body)).rejects.toThrow('REBUILD_REQUEST_INVALID');
  }
  expect(accessed).toBe(false);
  await expect(runner.undo(null)).rejects.toThrow('REBUILD_REQUEST_INVALID');
  await expect(runner.closeStrip([])).rejects.toThrow('REBUILD_REQUEST_INVALID');
  const unsafe = patch(9);
  unsafe.ops = [{ op: 'add', path: '/meshes/panel/__proto__', value: { grid: 99 } }];
  await expect(runner.start({ patch: unsafe })).rejects.toThrow('EDIT_PATCH_POINTER_INVALID');
  for (const flag of ['constructor', '__proto__', 'toString']) {
    const planted = patch(9);
    planted.op.args.push(flag, 'x');
    await expect(runner.start({ patch: planted })).rejects.toThrow('EDIT_PATCH_ARG_UNKNOWN');
    await expect(runner.startStrip({ patches: [patch(8), planted] })).rejects.toThrow('EDIT_PATCH_ARG_UNKNOWN');
    const animation = { configHash, animationsFromHash: configHash, args: [flag, 'x'], ops: [] };
    await expect(runner.start({ animation })).rejects.toThrow('REBUILD_REQUEST_INVALID: args: ' + flag);
  }
  expect(runner.busy()).toBe(false);
  expect((await runner.history()).depth).toBe(0);
});

boundary('request, live response, settled job and history do not share mutable evidence', async ({ runner, patch, dir, idle, settle }) => {
  const submitted = patch(9);
  const started = runner.start({ patch: submitted });
  submitted.ops[0]!.value = entry(11);
  const reply = (await started).body as PatchJob;
  reply.request.patch.ops[0]!.value = entry(12);
  reply.producer.version = '0.0.0';
  await idle();
  const job = runner.read(reply.id) as PatchJob;
  expect(job.status).toBe('built');
  expect(job.request.patch).toEqual(patch(9));
  expect(job.request.patchSha256).toBe(patchSha256(patch(9)));
  expect(job.producer).toEqual({ package: producer.name, version: producer.version });
  expect(JSON.parse(await readFile(join(dir(job.id), 'mesh.json'), 'utf8'))).toEqual(entry(9));
  job.build!.files['mesh.json'] = 'forged';
  await expect(runner.file(job.id, 'mesh.json')).rejects.toThrow('REBUILD_NOT_FOUND');
  (await runner.history()).records[0]!.check!.pass = false;
  expect((await runner.history()).records[0]!.check!.pass).toBe(true);
  expect((await settle(9)).reused).toBe(true);
});

boundary('identical Apply joins a live job while a different Apply is refused', async ({ runner, patch, idle, duringCheck }) => {
  let unblock!: () => void;
  const gate = new Promise<void>(resolve => { unblock = resolve; });
  let signal!: () => void;
  const atSettlement = new Promise<void>(resolve => { signal = resolve; });
  let checks = 0;
  duringCheck(async () => {
    if (++checks === 2) {
      signal();
      await gate;
    }
  });
  const pending = (await runner.start({ patch: patch(9) })).body as PatchJob;
  try {
    await atSettlement;
    expect(runner.running()).toBe(pending.id);
    const same = await runner.start({ patch: patch(9) });
    expect(same).toMatchObject({ status: 202, body: { status: 'running', id: pending.id } });
    const other = await runner.start({ patch: patch(10) });
    expect(other.body).toMatchObject({ status: 'refused', error: expect.stringMatching(/^REBUILD_BUSY:/) });
  } finally {
    unblock();
    await idle();
  }
  expect(runner.read(pending.id).status).toBe('built');
  expect((await runner.history()).depth).toBe(1);
});

boundary('two simultaneous undo requests can only pop one record', async ({ runner, settle }) => {
  const first = await settle(9), second = await settle(10);
  expect(second.status).toBe('built');
  const [a, b] = await Promise.all([runner.undo({ from: second.id }), runner.undo({ from: second.id })]);
  expect(a.body).toMatchObject({ status: 'built', job: { id: first.id } });
  expect(b.body).toMatchObject({ status: 'refused', error: expect.stringMatching(/^REBUILD_BUSY:/) });
  expect(runner.latest()?.id).toBe(first.id);
  expect((await runner.history()).depth).toBe(1);
});

boundary('a strip owns its entries and close holds the reservation until removal', async ({ runner, patch, idle }) => {
  const patches = [patch(9), patch(10)];
  const started = runner.startStrip({ patches });
  patches[0]!.ops[0]!.value = entry(11);
  expect((await started).status).toBe(202);
  await idle();
  const strip = runner.readStrip()!;
  expect(strip.rows.map(row => row.status)).toEqual(['built', 'built']);
  const row = strip.rows[0]!;
  (row.entry as { grid: number }).grid = 99;
  runner.stripJob(strip.id, row.id).request.patch.ops.length = 0;
  expect(runner.readStrip()!.rows[0]!.entry).toEqual(entry(9));
  expect(runner.stripJob(strip.id, row.id).request.patch).toEqual(patch(9));
  const closing = runner.closeStrip({ id: strip.id });
  expect(runner.busy()).toBe(true);
  expect((await closing).body).toMatchObject({ status: 'closed' });
  expect(runner.busy()).toBe(false);
  expect(runner.readStrip()).toBeNull();
});

boundary('changed input during Apply leaves the previous build selected', async ({ runner, configPath, settle, dir, duringCheck }) => {
  const previous = await settle(9);
  let checks = 0;
  duringCheck(async () => {
    if (++checks === 2) await writeFile(configPath, config + '\n');
  });
  const pending = await settle(10);
  expect(runner.read(pending.id)).toMatchObject({
    status: 'failed', producerLine: expect.stringMatching(/^REBUILD_INPUTS_CHANGED:/), build: null,
  });
  expect(existsSync(dir(pending.id))).toBe(false);
  expect(runner.latest()?.id).toBe(previous.id);
  expect((await runner.history()).depth).toBe(1);
});

boundary('staging rechecks scratch bytes after the last source await', async ({ runner, settle, dir, duringCheck }) => {
  const job = await settle(9);
  expect(job.status).toBe('built');
  let checks = 0;
  duringCheck(async () => {
    if (++checks === 2) await writeFile(join(dir(job.id), 'rig', 'motion.json'), '{"changed":true}');
  });
  await expect(runner.stageDraft(job.id)).rejects.toThrow('STAGE_DRAFT_CHANGED');
  expect(checks).toBe(2);
});

boundary('interrupted remesh, truncated model, missing page and blocked result publication leave no scratch', async ({ runner, settle, dir }) => {
  for (const grid of [11, 12, 13, 14, 15]) {
    const job = await settle(grid);
    expect(job.status).toBe(grid === 11 || grid === 15 ? 'refused' : 'failed');
    if (grid === 11) expect(job.producerLine).toBe('FAIL  REMESH_CHECK_HELD: stopped after partial revision');
    else if (grid === 15) expect(job.exitCode).not.toBe(0);
    else expect(job.producerLine ?? '').toStartWith('REBUILD_BUILD_INVALID:');
    expect(job.build).toBeNull();
    expect(job.stageInputHash).toBeUndefined();
    expect(existsSync(dir(job.id))).toBe(false);
    expect(runner.latest()).toBeNull();
    expect((await runner.history()).depth).toBe(0);
  }
  expect((await settle(9)).status).toBe('built');
});
