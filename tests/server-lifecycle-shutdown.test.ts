import { expect, test } from 'bun:test';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { LIVE_PATH } from '../src/live-lifecycle.ts';
import { loadReview } from '../src/manifest.ts';
import { rebuildDir } from '../src/rebuild.ts';
import { startServer } from '../src/server.ts';
import { lifecycleFixture, sha256 } from './helpers/server-lifecycle.ts';

const { subprocs, activeServers, makeTempRoot, openLiveSocket } = lifecycleFixture();

test('a SIGKILLed client process is detected via socket teardown without pagehide or sendBeacon, exiting 0 and freeing the port', async () => {
  const root = await makeTempRoot();
  const pkg = join(root, 'pkg');
  await cp(join(import.meta.dir, 'fixtures/strip-probe'), pkg, { recursive: true });

  // Spawn real foreground CLI server
  const srvProc = Bun.spawn([process.execPath, 'src/cli.ts', pkg, '--port', '0'], {
    cwd: join(import.meta.dir, '..'),
    env: { ...process.env, RIG_REVIEW_STATE_DIR: join(root, 'state') },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  subprocs.push(srvProc);

  const reader = srvProc.stdout.getReader();
  const decoder = new TextDecoder();
  let stdout = '';
  while (!/Review ready: (\S+)/.test(stdout)) {
    const step = await reader.read();
    if (step.done) throw new Error('CLI server exited before ready');
    stdout += decoder.decode(step.value);
  }
  const url = new URL(/Review ready: (\S+)/.exec(stdout)![1]!);
  const origin = url.origin;
  const wsUrl = origin.replace(/^http/i, 'ws') + LIVE_PATH;

  // Spawn a separate process that holds /api/live WebSocket open and never sends pagehide/sendBeacon
  const clientProc = Bun.spawn([
    process.execPath,
    '-e',
    `const ws = new WebSocket(${JSON.stringify(wsUrl)}, { headers: { Origin: ${JSON.stringify(origin)} } }); ws.onmessage = () => console.log('CONNECTED'); await new Promise(() => {});`,
  ], { stdout: 'pipe', stderr: 'pipe' });
  subprocs.push(clientProc);

  const cReader = clientProc.stdout.getReader();
  let cOut = '';
  while (!cOut.includes('CONNECTED')) {
    const step = await cReader.read();
    if (step.done) throw new Error('Client exited before connecting');
    cOut += decoder.decode(step.value);
  }
  cReader.releaseLock();

  // Real CLI integration: no pagehide or sendBeacon. The injected-clock tests above
  // prove grace from teardown; caller scheduling and wall-clock jumps are not that clock.
  process.kill(clientProc.pid, 'SIGKILL');
  await clientProc.exited;

  // Read remaining stdout and wait for CLI server to exit 0
  while (true) {
    const step = await reader.read();
    if (step.done) break;
    stdout += decoder.decode(step.value);
  }
  const exitCode = await srvProc.exited;

  expect(exitCode).toBe(0);
  expect(stdout).toContain('review: exiting — last review window closed (0 live connections for 3000ms).');

  // Verify the port is free
  await expect(fetch(origin + '/api/review', { signal: AbortSignal.timeout(300) })).rejects.toThrow();
}, 15_000);

test('in-flight Apply finishes before exit when the last tab closes, and re-checks the connection count after finishing', async () => {
  const root = await makeTempRoot();
  const pkg = join(root, 'pkg');
  const bust = { name: 'bust', shape: 'circle' as const, cx: 414, cy: 342, r: 50, bone: 'chest_jiggle', spacing: 13, band: 30 };
  const config = { key: 'k', meshes: { topwear: { contour: { tolerance: 2, margin: 2, spacing: 28, maxEdge: 45, stray: 300, bridges: true, regions: [bust] }, r: 15, segments: [['chest', [416, 230], [416, 600]]] } } };

  await mkdir(join(pkg, 'rig/out/rig'), { recursive: true });
  await mkdir(join(pkg, 'rig/out/parts'), { recursive: true });
  await writeFile(join(pkg, 'rig/config.json'), JSON.stringify(config, null, 1));
  await writeFile(join(pkg, 'rig/out/parts.json'), '{}');
  for (const name of ['rig.json', 'motion.json', 'mesh_report.json']) {
    await writeFile(join(pkg, 'rig/out/rig', name), '{}');
  }
  await writeFile(join(pkg, 'motion.json'), '{}');

  // Stand-in producer that takes ~350ms to remesh so the last tab closes while Apply is mid-flight
  const fakeParts = `const fs=require('fs'),path=require('path');const a=process.argv.slice(2);const f=n=>a[a.indexOf(n)+1];
if(a[0]==='--version'){console.log('1.42.0');process.exit(0);}
if(a[0]==='rig'){const out=f('--out'),src=path.join(f('--parts'),'rig');fs.mkdirSync(out,{recursive:true});for(const n of fs.readdirSync(src))fs.copyFileSync(path.join(src,n),path.join(out,n));console.log('rig-parts rig: wrote '+out);process.exit(0);}
setTimeout(()=>{
  const out=f('--out');fs.mkdirSync(out,{recursive:true});const mesh=fs.readFileSync(f('--mesh'),'utf8');
  fs.writeFileSync(path.join(out,'rig.json'),JSON.stringify({mesh:JSON.parse(mesh)}));fs.writeFileSync(path.join(out,'motion.json'),'{}');
  fs.writeFileSync(path.join(out,'remesh.json'),JSON.stringify({spec:'rig-parts-remesh/1',request:{part:f('--part'),page_edges:'free',pack_shape:'polygon'},target:{before:{vertices:178,triangles:296,hull:58},after:{vertices:181,triangles:302,hull:58}}}));
  console.log('rig-parts remesh: wrote 3 file(s) under '+out+', the provenance in remesh.json');
}, 350);`;
  const fakeRigc = `const fs=require('fs'),path=require('path');const a=process.argv.slice(2);const f=n=>a[a.indexOf(n)+1];
const out=f('--out');fs.mkdirSync(out,{recursive:true});const rig=JSON.parse(fs.readFileSync(f('--rig'),'utf8'));
fs.writeFileSync(path.join(out,'skeleton.model.json'),JSON.stringify({spec:'rigc-compiled/3',pages:[{name:'skeleton.png'}],regions:rig.mesh.contour.regions}));
fs.writeFileSync(path.join(out,'skeleton.png'),'png');console.log('rigc: wrote '+path.join(out,'skeleton.model.json'));`;

  await mkdir(join(root, 'node_modules/@rig-c/parts/bin'), { recursive: true });
  await mkdir(join(root, 'node_modules/rig-c/bin'), { recursive: true });
  await writeFile(join(root, 'node_modules/@rig-c/parts/package.json'), JSON.stringify({ name: '@rig-c/parts', version: '1.42.0', bin: { 'rig-parts': './bin/rig-parts.cjs' } }));
  await writeFile(join(root, 'node_modules/@rig-c/parts/bin/rig-parts.cjs'), fakeParts);
  await writeFile(join(root, 'node_modules/rig-c/package.json'), JSON.stringify({ name: 'rig-c', version: '2.64.1', bin: { rigc: './bin/rigc.cjs' } }));
  await writeFile(join(root, 'node_modules/rig-c/bin/rigc.cjs'), fakeRigc);

  const stateDir = join(root, 'state');
  const lines: string[] = [];
  const server = await startServer(await loadReview(pkg), {
    port: 0,
    stateDir,
    graceMs: 100,
    unopenedTimeoutMs: 5_000,
    log: line => lines.push(line),
  });
  activeServers.push(server);
  const origin = `http://127.0.0.1:${server.port}`;

  const tab = await openLiveSocket(origin + LIVE_PATH);
  const cfgHash = sha256(await readFile(join(pkg, 'rig/config.json')));

  // Start an Apply (returns 202 running while fakeParts takes 350ms)
  const startRes = await fetch(origin + '/api/rebuild', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ part: 'topwear', regions: [{ ...bust, r: 54 }], configHash: cfgHash }),
  });
  expect(startRes.status).toBe(202);
  const startedJob = await startRes.json() as { id: string; status: string };
  expect(startedJob.status).toBe('running');

  // Close the last tab immediately while Apply is still running
  tab.abort();
  await Bun.sleep(160);
  // Grace period (100ms) has elapsed, but Apply is still running -> server must NOT have exited yet
  expect(lines).toEqual([]);

  // Wait for server to finish the in-flight Apply and exit
  const exitInfo = await server.live.exited;
  expect(exitInfo?.reason).toBe('last-window-closed');
  expect(lines).toEqual(['review: exiting — last review window closed (0 live connections for 100ms).']);

  // Verify the in-flight Apply completed fully on disk (`result.json` status === 'built' and compiled model written)
  const reviewPkg = await loadReview(pkg);
  const builtDir = rebuildDir(stateDir, reviewPkg.sourceHash, startedJob.id);
  const resultJson = JSON.parse(await readFile(join(builtDir, 'result.json'), 'utf8'));
  expect(resultJson.status).toBe('built');
  expect(resultJson.producerLine).toContain('rig-parts remesh: wrote 3 file(s)');
  const builtModel = JSON.parse(await readFile(join(builtDir, 'build/skeleton.model.json'), 'utf8'));
  expect(builtModel.spec).toBe('rigc-compiled/3');

  // Also verify: if a window reconnects while Apply is in flight, the re-check sees connections > 0 and does NOT exit
  const linesReconnected: string[] = [];
  const server2 = await startServer(await loadReview(pkg), {
    port: 0,
    stateDir: join(root, 'state-2'),
    graceMs: 80,
    unopenedTimeoutMs: 5_000,
    log: line => linesReconnected.push(line),
  });
  activeServers.push(server2);
  const origin2 = `http://127.0.0.1:${server2.port}`;
  const tabA = await openLiveSocket(origin2 + LIVE_PATH);
  const startRes2 = await fetch(origin2 + '/api/rebuild', {
    method: 'POST',
    headers: { Origin: origin2, 'Content-Type': 'application/json' },
    body: JSON.stringify({ part: 'topwear', regions: [{ ...bust, r: 58 }], configHash: cfgHash }),
  });
  expect(startRes2.status).toBe(202);
  // Close tabA while Apply is running, wait past graceMs, then open tabB before Apply finishes
  tabA.abort();
  await Bun.sleep(120);
  const tabB = await openLiveSocket(origin2 + LIVE_PATH);
  await Bun.sleep(350);
  expect(linesReconnected).toEqual([]);
  expect((await fetch(origin2 + '/api/review')).status).toBe(200);
  tabB.abort();
  expect((await server2.live.exited)?.reason).toBe('last-window-closed');
});
