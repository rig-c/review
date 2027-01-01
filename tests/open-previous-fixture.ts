import {expect} from 'bun:test';
import {cp, lstat, mkdir, mkdtemp, readFile, readdir, readlink, realpath, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {jobHash} from '../src/job-api.ts';
import type {JobPreviousBuild} from '../src/job-contract.ts';

const demo = join(import.meta.dir, '../examples/demo');
const stateDirs: string[] = [];
const roots: string[] = [];
const modelPath = 'skeleton.model.json';
const atlasPath = 'lantern.atlas';
const cli = join(import.meta.dir, '../src/entry.ts');

async function json(path: string) {
  return JSON.parse(await readFile(path, 'utf8'));
}

async function entries(path: string) {
  return readdir(path, {withFileTypes: true}).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
}

async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'review-previous-cli-')));
  roots.push(root);
  const current = join(root, 'current build'), previous = join(root, 'previous build'), state = join(root, 'state');
  stateDirs.push(state);
  await cp(demo, current, {recursive: true});
  await cp(demo, previous, {recursive: true});
  await rm(join(current, 'review.json'));
  // Use the public compiled lantern with additional clip names and a local atlas.
  const atlas = 'lantern.png\nsize: 20,20\nformat: RGBA8888\nfilter: Linear,Linear\nrepeat: none\nlantern\n  rotate: false\n  xy: 0,0\n  size: 20,20\n  orig: 20,20\n  offset: 0,0\n  index: -1\n';
  for (const [dir, names] of [[current, ['walk', 'unmapped']], [previous, ['old-walk', 'old-idle']]] as const) {
    await writeFile(join(dir, atlasPath), atlas);
    const model = await json(join(dir, modelPath));
    for (const name of names) {
      model.animations.push({...model.animations[0], name});
      model.editorOrder.animations.push(name);
    }
    await writeFile(join(dir, modelPath), JSON.stringify(model));
  }
  return {root, current, previous, state};
}

type Fixture = Awaited<ReturnType<typeof fixture>>;
async function runCli(state: string, args: string[], managedPort?: number, cwd?: string) {
  if (!stateDirs.includes(state)) stateDirs.push(state);
  const child = Bun.spawn([process.execPath, cli, ...args], {
    cwd, stdout: 'pipe', stderr: 'pipe', env: {...process.env, RIG_REVIEW_STATE_DIR: state,
      ...(managedPort === undefined ? {} : {RIG_REVIEW_FRONT_PORT: String(managedPort)})},
  });
  const [stdout, stderr, exit] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  return {stdout, stderr, exit};
}

function launch(f: Fixture, flags: string[] = [], options: {
  managedPort?: number; viewOnly?: boolean; state?: string; current?: string; previous?: string;
} = {}) {
  return runCli(options.state ?? f.state, [
    'open', options.current ?? f.current, '--previous', options.previous ?? f.previous,
    ...(options.viewOnly === false ? [] : ['--view-only']), '--animation', 'idle',
    ...(options.managedPort === undefined ? ['--direct'] : []), ...flags,
  ], options.managedPort);
}

async function opened(result: Awaited<ReturnType<typeof launch>>, managed = false) {
  expect(result).toEqual({exit: 0, stderr: expect.any(String), stdout: expect.stringMatching(/^http:\/\/127\.0\.0\.1:\d+\/[^\n]*\n$/)});
  const state = result.stderr.match(/^Previous pair state: (.+)$/m)?.[1];
  const manifest = result.stderr.match(/^Previous pair manifest: (.+)$/m)?.[1];
  expect(state).toBeDefined();
  expect(manifest?.startsWith(state + '/')).toBe(true);
  const url = new URL(result.stdout.trim());
  const page = await fetch(url);
  expect(page.status).toBe(200);
  await page.body?.cancel();
  let api = url.origin + '/api/review';
  if (managed) {
    const response = await fetch(url.origin + '/workspace/api/targets', {headers: {'X-Review-Capability': url.hash.slice(5)}});
    expect(response.ok).toBe(true);
    const {targets} = await response.json();
    expect(targets).toHaveLength(1);
    const entry = new URL(targets[0].entry, url.origin);
    const frame = await fetch(entry);
    expect(frame.status).toBe(200);
    await frame.body?.cancel();
    api = new URL('api/review', entry).href;
  }
  const response = await fetch(api);
  expect(response.status).toBe(200);
  const metadata = await response.json();
  expect(metadata.manifest.previousBuild.schema).toBe('rig-review-previous-build/1');
  return {url, state: state!, manifest: manifest!, metadata, build: metadata.manifest.previousBuild as JobPreviousBuild, api};
}

async function tree(root: string) {
  const files: Record<string, {ino: number; mtimeMs: number; ctimeMs: number; contents: string}> = {};
  async function visit(dir: string, prefix = '') {
    const {ino, mtimeMs, ctimeMs} = await lstat(dir);
    files[prefix] = {ino, mtimeMs, ctimeMs, contents: 'directory'};
    for (const entry of await entries(dir)) {
      const path = join(dir, entry.name);
      const name = prefix + entry.name;
      if (entry.isDirectory()) await visit(path, name + '/');
      else {
        const {ino, mtimeMs, ctimeMs} = await lstat(path);
        const contents = entry.isSymbolicLink() ? 'link ' + await readlink(path) : jobHash(await readFile(path));
        files[name] = {ino, mtimeMs, ctimeMs, contents};
      }
    }
  }
  await visit(root);
  return files;
}

async function refused(f: Fixture, code: string, detail?: string, flags?: string[], options?: Parameters<typeof launch>[2]) {
  const result = await launch(f, flags, options);
  expect(result.exit).toBe(1);
  expect(result.stdout).toBe('');
  expect(result.stderr).toMatch(new RegExp('^' + code + '[:\\s]'));
  if (detail !== undefined) expect(result.stderr).toContain(detail);
  expect(result.stderr).not.toContain('Previous pair state:');
  return result.stderr;
}

async function bareProducer(f: Fixture) {
  const producer = join(f.root, 'producer');
  const current = join(producer, 'out');
  await mkdir(join(current, 'rig'), {recursive: true});
  await cp(join(import.meta.dir, 'fixtures/strip-probe/build'), join(current, 'build'), {recursive: true});
  await writeFile(join(producer, 'config.json'), JSON.stringify({
    key: 'synthetic',
    meshes: {topwear: {
      contour: {tolerance: 2, margin: 2, spacing: 28, maxEdge: 45, stray: 300, bridges: true, regions: []},
      r: 15, segments: [['rigid', [416, 230], [416, 600]]],
    }},
  }));
  await writeFile(join(current, 'parts.json'), '{}');
  for (const file of ['rig.json', 'motion.json', 'mesh_report.json']) await writeFile(join(current, 'rig', file), '{}');
  return {producer, current};
}

export {
  atlasPath, bareProducer, demo, entries, fixture, json, launch, modelPath, opened, refused, roots, runCli, stateDirs, tree,
};
