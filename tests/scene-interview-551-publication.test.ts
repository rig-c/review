import {expect, test} from 'bun:test';
import {mkdirSync, readFileSync, readdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {digest, readProject} from '../src/interview-project.ts';
import {captureJobRoot, prepareJobSource} from '../src/job-source.ts';
import {JobSession} from '../src/job-session.ts';
import {createJobHostPorts, parseJobInterviewDiagnostics} from '../src/job-api.ts';
import {createJobFront, retainedPublicationRoutes} from '../src/job-front.ts';
import {JOB_API_SCHEMA, type JobPublishRequest} from '../src/job-contract.ts';
import {verifyInterviewDiagnosticsFixtureDryRun} from './helpers/job-interview-browser.ts';
import {sceneFixtures} from './helpers/scene-interview-fixtures.ts';

const {runtime, roots, fixture, NOW, iso, active, sceneCurrentnessFixture, stale, alterProject, legacy,
  sealTree, historicalOnly} = await sceneFixtures();

// Standing packages retain scene history and its diagnostics. Pending context is evaluated by the standalone reader.
for (const kind of ['historical', 'legacy', 'diagnostics'] as const) test(`standing ${kind} actual prepareJobSource and JobSession carry interview diagnostics and retained sets (#555)`, async () => {
 const {setSystemTime} = await import('bun:test');
 const root = fixture(kind === 'historical' ? 'writer-history' : kind === 'diagnostics' ? 'writer-chain' : 'writer-current');
 if (kind === 'historical') historicalOnly(root);
 if (kind === 'legacy') legacy(root);
 if (kind === 'diagnostics') alterProject(root, project => {
  project.amendments = [{target: {stage: 'post-interview'}, at: '2026-11-06T01:00:45Z'}];
 });
 const before = sealTree(root);
 const projectSha = digest(readFileSync(join(root, 'project.json')));
 const request = {result: {path: 'derived/review/v1/out', selector: null}, freeze: {kind: 'producer-held', holdId: 'synthetic-test-held',
  record: {path: 'project.json', sha256: projectSha}}} as JobPublishRequest;
 const state = join(runtime, 'standing-' + kind);
 mkdirSync(state, {recursive: true}); roots.push(state);
 let publicationReads = 0, snapshots = 0;
 try {
  setSystemTime(new Date(NOW));
  const inspected = readProject(root);
  expect(Object.keys(inspected)).toContain('interview');
  expect(Object.getOwnPropertyDescriptor(inspected, 'interview')?.enumerable).toBe(true);
  if (kind === 'historical') expect(inspected.sceneAnswers).toBe(1);
  else {
   expect(inspected.sceneAnswers).toBe(0);
   expect(inspected.diagnostics.some(d => d.code === (kind === 'legacy' ? 'INTERVIEW_OPTIONS_SCENE_LEGACY' : 'INTERVIEW_OPTIONS_STALE'))).toBe(true);
  }
  const prepared = await prepareJobSource({
   root: captureJobRoot(root),
   stateRoot: state,
   fingerprint: 'f'.repeat(64),
   request,
   readPublished: async () => {
    publicationReads++;
    return {selector: null, plan: null, parts: null, subjects: [], partIds: [], files: []};
   },
   afterSnapshot: () => {snapshots++;},
  });
  expect(publicationReads).toBe(1);
  expect(snapshots).toBe(1);
  expect(sealTree(root)).toEqual(before);
  const interview = parseJobInterviewDiagnostics(prepared.interview);
  expect(interview).not.toBeNull();
  expect(interview?.schema).toBe('rig-review/job-interview@1');
  expect(interview?.project).toEqual({path: 'project.json', sha256: projectSha});
  expect(interview?.evaluatedAt).toBe(iso(NOW));
  for (const record of interview!.records) {
   if (record.observedSet) {
    expect(prepared.seals.some(seal => seal.path === record.observedSet!.path && seal.sha256 === record.observedSet!.sha256)).toBe(true);
   }
  }
  if (kind === 'historical') {
   const histRow = interview!.records.find(r => r.record === 'interview.post.items[2].history[0]');
   expect(histRow).toBeDefined();
   expect(histRow?.questionId).toBe('post_composition');
   expect(histRow?.timeKind).toBe('answer');
   expect(histRow?.observedSet?.path).toBe('evidence/interview/review551-scene-current.json');
   expect(interview!.diagnostics).toEqual([]);
  } else if (kind === 'legacy') {
   const pendingRow = interview!.records.find(r => r.record === 'interview.post.items[2].pending_options');
   expect(pendingRow).toEqual({
    questionId: 'post_composition',
    record: 'interview.post.items[2].pending_options',
    setId: 'review551-scene-current',
    ref: inspected.questions.find(q => q.set.id === 'review551-scene-current')!.ref,
    observedSet: inspected.questions.find(q => q.set.id === 'review551-scene-current')!.ref,
    timeKind: 'inspection',
    at: iso(NOW),
    original: null,
   });
   expect(inspected.interview.diagnostics).toEqual([{
    code: 'INTERVIEW_OPTIONS_SCENE_LEGACY',
    severity: 'warning',
    record: 'interview.post.items[2].pending_options',
    at: iso(NOW),
   }]);
   expect(interview!.diagnostics).toEqual([]);
   const pendingScenePath = active(root).set.context.scene.path;
   expect(prepared.seals.some(seal => seal.path === pendingScenePath)).toBe(false);
  } else {
   expect(interview!.diagnostics.length).toBeGreaterThan(0);
   expect(interview!.diagnostics.every(d => d.code === 'INTERVIEW_OPTIONS_STALE' && d.severity === 'error')).toBe(true);
  }
  // Verify full JobSession publish -> next -> readPublication -> /api/interview carriage:
  const sessionState = join(runtime, 'standing-session-' + kind + '-' + Date.now());
  roots.push(sessionState);
  const session = new JobSession({
   root,
   stateDir: sessionState,
   fingerprint: 'f'.repeat(64),
   reviewer: {id: 'owner', role: 'owner'},
   readPublished: async () => ({selector: null, plan: null, parts: null, subjects: [], partIds: [], files: []}),
  });
  try {
   const origin = 'http://127.0.0.1:19485';
   const ports = createJobHostPorts(session, origin);
   const pubRes = await ports.handleJobApi(new Request(origin + `/jobs/${session.jobId}/api`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + session.hostCredentials().agent},
    body: JSON.stringify({schema: JOB_API_SCHEMA, jobId: session.jobId, verb: 'publish', requestId: 'pub-' + kind,
     expectedGeneration: 0, idempotencyKey: 'pub-' + kind, result: request.result, freeze: request.freeze}),
   }));
   const published = await pubRes.json();
   expect(published.ok).toBe(true);
   expect(published.value.interview).toEqual(interview);
   const nextRes = await ports.handleJobApi(new Request(origin + `/jobs/${session.jobId}/api`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + session.hostCredentials().agent},
    body: JSON.stringify({schema: JOB_API_SCHEMA, jobId: session.jobId, verb: 'next', requestId: 'next-' + kind, after: null, waitMs: 0}),
   }));
   const nextVal = await nextRes.json();
   expect(nextVal.ok).toBe(true);
   expect(nextVal.value.events[0].publication.interview).toEqual(interview);
   const display = await ports.readPublication(session.jobId, published.value.publicationId);
   expect(display.ok).toBe(true);
   if (display.ok) {
    expect(display.value.publication.interview).toEqual(interview);
    const front = createJobFront({origin, ports, resource: async name => name, publication: retainedPublicationRoutes(session)});
    const revRes = await front.fetch(new Request(origin + display.value.routes.apiBase + 'review'));
    const revBody = await revRes!.json();
    expect(revBody.capabilities.interview).toBe(true);
    const intRes = await front.fetch(new Request(origin + display.value.routes.apiBase + 'interview'));
    expect(intRes?.status).toBe(200);
    const intBody = await intRes!.json();
    expect(intBody.interview).toEqual(interview);
    expect(intBody.questions.map(({set}: {set: unknown}) => set)).toEqual(
     inspected.questions.map(({set}) => Object.fromEntries(Object.entries(set).filter(([key]) => key !== 'context'))),
    );
   }
  } finally {
   session.dispose();
  }
 } finally {
  setSystemTime();
 }
});

test('standing package with stale pending scene context reaches the publication reader', async () => {
 const root = fixture('writer-later-scene');
 const before = sealTree(root);
 stale(root);
 const request = {result: {path: 'derived/review/v1/out', selector: null}, freeze: {kind: 'producer-held', holdId: 'synthetic-test-held',
  record: {path: 'project.json', sha256: digest(readFileSync(join(root, 'project.json')))}}} as JobPublishRequest;
 const state = join(runtime, 'standing-active-stale');
 mkdirSync(state, {recursive: true}); roots.push(state);
 writeFileSync(join(state, 'existing-state.txt'), 'retained state');
 const stateBefore = sealTree(state);
 const sentinel = new Error('Synthetic publication reader reached for stale pending scene');
 let publicationReads = 0, snapshots = 0;
 await expect(prepareJobSource({root: captureJobRoot(root), stateRoot: state, fingerprint: 'f'.repeat(64), request,
  readPublished: async () => {publicationReads++; throw sentinel;},
  afterSnapshot: () => {snapshots++;},
 })).rejects.toBe(sentinel);
 expect(publicationReads).toBe(1); expect(snapshots).toBe(0);
 expect(sealTree(root)).toEqual(before); expect(sealTree(state)).toEqual(stateBefore);
 expect(readdirSync(state)).toEqual(['existing-state.txt']);
});

test('standing SYNTHETIC current editable scene reaches publication lookup without diagnostic metadata on questions', async () => {
 const root = sceneCurrentnessFixture();
 // Explicit test clock for the normal job-source read, whose default is Date.now.
 const {setSystemTime} = await import('bun:test');
 const state = join(runtime, 'standing-current'); mkdirSync(state); roots.push(state);
 const before = sealTree(state);
 const request = {result: {path: 'derived/review/v1/out', selector: null}, freeze: {kind: 'producer-held', holdId: 'synthetic-test-held',
  record: {path: 'project.json', sha256: digest(readFileSync(join(root, 'project.json')))}}} as JobPublishRequest;
 const sentinel = new Error('Synthetic publication lookup reached');
 let reads = 0, caught: unknown;
 try {
  setSystemTime(new Date(NOW));
  const result = readProject(root);
  expect(result.diagnostics).toEqual([]); expect(result.sceneAnswers).toBe(0);
  expect(Object.keys(result.questions[0]!).sort()).toEqual(['answer', 'editable', 'hasParts', 'images', 'ref', 'set']);
  await prepareJobSource({root: captureJobRoot(root), stateRoot: state, fingerprint: 'f'.repeat(64), request,
   readPublished: async () => {reads++; throw sentinel;},
  });
 } catch (error) {caught = error;} finally {setSystemTime();}
 expect(caught).toBe(sentinel); expect(reads).toBe(1); expect(sealTree(state)).toEqual(before);
});
test('standing SYNTHETIC browser probe fixture dry check uses current post_composition reader subjects through publish, refused picks ask and UI act, and close (#555, #1230)', async () => {
 await verifyInterviewDiagnosticsFixtureDryRun();
});
