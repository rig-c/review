import {afterEach, expect, test} from 'bun:test';
import {mkdir, readFile, rename, rm, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {JobStore} from '../src/job-store.ts';
import {jobSnapshotHash} from '../src/job-source.ts';
import {closeRequest, createLifecycleFixtures} from './helpers/job-snapshot-lifecycle.ts';

const {fixture, cleanup} = createLifecycleFixtures();
afterEach(cleanup);

test('stage2 P2 replay close keeps the store alive through two removals while disposed', async () => {
  const f = await fixture(), first = await f.publish(), second = await f.publish();
  const publications = [first, second].map(publication => ({publication,
    retained: f.session.retainedSource(publication.publicationId)}));
  const store = new JobStore(f.state);
  const reads = publications.map(({publication, retained}) => store.beginSnapshotRead(f.session.jobId,
    publication.publicationId, jobSnapshotHash(retained.seals), retained.snapshotRoot));
  const request = closeRequest(f);
  try {
    expect((await (await f.call(request)).json()).ok).toBe(true);
    for (const read of reads) store.endSnapshotRead(read);
    const replay = f.session.execute(request, new AbortController().signal).then(
      value => ({value, error: null}), error => ({value: null, error: String(error)}));
    f.session.dispose();
    const result = await replay;
    console.log(JSON.stringify({control: 'STAGE2_REPLAY_DISPOSE', result}));
    expect(result.error).toBeNull();
    for (const {retained} of publications) {
      await expect(readFile(retained.manifestPath)).rejects.toMatchObject({code: 'ENOENT'});
    }
  } finally { store.close(); }
});

for (const replacement of ['missing', 'symlink', 'dangling']) {
test(`stage2 P2 duplicate removal checks ${replacement} between lstat and realpath`, async () => {
  const f = await fixture(), publication = await f.publish();
  const retained = f.session.retainedSource(publication.publicationId);
  const target = join(f.scratch, 'unowned-target');
  if (replacement === 'symlink') {
    await mkdir(target);
    await writeFile(join(target, 'preserve'), 'unowned bytes');
  }
  const script = `
    import {mock} from 'bun:test';
    import * as fs from 'node:fs';
    const original = {...fs};
    const input = JSON.parse(await Bun.stdin.text());
    let removed = false;
    mock.module('node:fs', () => ({...original, realpathSync(path, ...args) {
      if (path === input.snapshot.snapshotRoot && !removed) {
        const child = Bun.spawnSync([process.execPath, '-e',
          'import {rmSync} from "node:fs"; rmSync(Bun.argv[Bun.argv.length-1], {recursive:true});', path]);
        if (child.exitCode !== 0) throw new Error('CONTROL_REMOVER_FAILED');
        if (input.replacement) original.symlinkSync(input.replacement, path);
        removed = true;
      }
      return original.realpathSync(path, ...args);
    }}));
    const {removeOwnedJobSnapshot} = await import(input.module);
    const result = await removeOwnedJobSnapshot(input.state, input.snapshot).then(
      () => ({error:null}), error => ({error:String(error), code:error.code}));
    console.log(JSON.stringify({control:'STAGE2_DUPLICATE_REMOVE', removed, result}));
  `;
  const child = Bun.spawn([process.execPath, '-e', script], {stdin: 'pipe', stdout: 'pipe', stderr: 'pipe'});
  child.stdin.write(JSON.stringify({state: f.state, replacement: replacement === 'missing' ? null : target,
    snapshot: {snapshotRoot: retained.snapshotRoot,
    ...retained.snapshotIdentity!}, module: new URL('../src/job-source.ts', import.meta.url).href}));
  child.stdin.end();
  const [exit, stdout, stderr] = await Promise.all([child.exited,
    new Response(child.stdout).text(), new Response(child.stderr).text()]);
  expect(exit).toBe(0);
  expect(stderr).toBe('');
  const result = JSON.parse(stdout);
  console.log(JSON.stringify(result));
  expect(result.removed).toBe(true);
  if (replacement === 'missing') expect(result.result.error).toBeNull();
  else expect(result.result.code).toBe('JOB_SOURCE_UNRETAINABLE');
  if (replacement === 'symlink') expect(await readFile(join(target, 'preserve'), 'utf8')).toBe('unowned bytes');
});
}

test('a replaced scratch directory refuses removal after durable close and a restored-owner retry keeps its tombstone immutable', async () => {
  const f = await fixture(), publication = await f.publish();
  const retained = f.session.retainedSource(publication.publicationId), parked = retained.snapshotRoot + '-parked';
  const request = closeRequest(f), grant = f.session.writerGrant();
  await rename(retained.snapshotRoot, parked);
  await mkdir(retained.snapshotRoot, {mode: 0o700});
  try {
    const refused = await (await f.call(request)).json();
    expect(refused.error.code).toBe('JOB_SOURCE_UNRETAINABLE');
    expect(f.session.status().status).toBe('closed');
    const revoked = await (await f.call({...f.base(), verb: 'fetch-act', actId: 'any'}, grant.fetchCapability)).json();
    expect(revoked.error.code).toBe('JOB_CLOSED');
    const store = new JobStore(f.state);
    try {
      const tombstone = store.snapshotTombstone(f.session.jobId, publication.publicationId);
      await rm(retained.snapshotRoot, {recursive: true});
      await rename(parked, retained.snapshotRoot);
      expect((await (await f.call(request)).json()).ok).toBe(true);
      expect(store.snapshotTombstone(f.session.jobId, publication.publicationId)).toEqual(tombstone);
      await expect(readFile(retained.manifestPath)).rejects.toMatchObject({code: 'ENOENT'});
    } finally { store.close(); }
  } finally {
    // Restore the planted ownership replacement before fixture disposal if an assertion fails.
    try {
      await readFile(join(parked, 'out/review.json'));
      await rm(retained.snapshotRoot, {recursive: true, force: true});
      await rename(parked, retained.snapshotRoot);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
});
