import {expect, test} from 'bun:test';
import {mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {digest} from '../src/interview-project.ts';
import {captureJobRoot, prepareJobSource} from '../src/job-source.ts';
import {parseJobInterviewDiagnostics} from '../src/job-api.ts';
import {type JobPublishRequest} from '../src/job-contract.ts';
import {sceneFixtures} from './helpers/scene-interview-fixtures.ts';

const {runtime, roots, fixture, NOW, DRAFT, iso, json, item, alterProject, addScene,
  historicalOnly} = await sceneFixtures();

test('standing SYNTHETIC completed agent_decision, covers-only decision, broken historical set observedSet, and parseJobInterviewDiagnostics validation (#555)', async () => {
 const {setSystemTime} = await import('bun:test');
 const root = fixture('writer-history');
 const answer = historicalOnly(root);
 alterProject(root, p => {
  addScene(p, root, DRAFT + 2500);
  const a0 = item(p).history[0];
  a0.delegated = true;
  a0.verbatim = 'auto delegated';
  const set = json(root, a0.choice.set.path), ask = set.asks[0];
  a0.choice.picks = [{ask: ask.id, option_id: 'auto', shown: {label: 'Auto', effect: 'Delegate'}}];
  a0.agent_decision = {
   by: 'agent',
   at: iso(DRAFT + 3000),
   reasoning: 'Completed decision after later scene',
   covers: ask.id,
   fragments: [{ask: ask.id, fragment: {framing: 'whole synthetic plate'}}],
   value: {framing: 'whole synthetic plate'},
  };
  const a1 = structuredClone(a0);
  a1.at = iso(DRAFT + 3100);
  a1.verbatim = 'second stale answer sharing set with covers-only delegation';
  a1.agent_decision = {covers: ask.id};
  item(p).history.push(a1);
 });
 const state = join(runtime, 'standing-decision-matrix');
 mkdirSync(state, {recursive: true}); roots.push(state);
 try {
  setSystemTime(new Date(NOW));
  const projectSha = digest(readFileSync(join(root, 'project.json')));
  const prepared = await prepareJobSource({
   root: captureJobRoot(root),
   stateRoot: state,
   fingerprint: 'f'.repeat(64),
   request: {result: {path: 'derived/review/v1/out', selector: null}, freeze: {kind: 'producer-held', holdId: 'held', record: {path: 'project.json', sha256: projectSha}}} as JobPublishRequest,
   readPublished: async () => ({selector: null, plan: null, parts: null, subjects: [], partIds: [], files: []}),
  });
  const interview = parseJobInterviewDiagnostics(prepared.interview)!;
  const completedRow = interview.records.find(r => r.record === 'interview.post.items[2].history[0].agent_decision');
  expect(completedRow).toEqual({
   record: 'interview.post.items[2].history[0].agent_decision',
   questionId: 'post_composition',
   timeKind: 'decision',
   at: iso(DRAFT + 3000),
   setId: 'review551-scene-current',
   ref: answer.choice.set,
   observedSet: answer.choice.set,
   original: {
    by: 'agent',
    at: iso(DRAFT + 3000),
    reasoning: 'Completed decision after later scene',
    covers: 'post_composition',
    fragments: [{ask: 'post_composition', fragment: {framing: 'whole synthetic plate'}}],
    value: {framing: 'whole synthetic plate'},
   },
  });
  expect(interview.diagnostics).toContainEqual({
   code: 'INTERVIEW_OPTIONS_STALE',
   severity: 'error',
   record: 'interview.post.items[2].history[0].agent_decision',
   at: iso(DRAFT + 3000),
  });
  // Multiple distinct records sharing the same option set each retain their own valid diagnostic:
  expect(interview.diagnostics).toContainEqual({
   code: 'INTERVIEW_OPTIONS_STALE',
   severity: 'error',
   record: 'interview.post.items[2].history[1]',
   at: iso(DRAFT + 3100),
  });
  const coversOnlyRow = interview.records.find(r => r.record === 'interview.post.items[2].history[1].agent_decision');
  expect(coversOnlyRow).toEqual({
   record: 'interview.post.items[2].history[1].agent_decision',
   questionId: 'post_composition',
   timeKind: 'decision',
   at: null,
   setId: 'review551-scene-current',
   ref: answer.choice.set,
   observedSet: answer.choice.set,
   original: {covers: 'post_composition'},
  });
  expect(interview.diagnostics.some(d => d.record === 'interview.post.items[2].history[1].agent_decision')).toBe(false);
  // Broken historical option set JSON with matching hash retains observedSet in seals; missing file produces observedSet: null:
  writeFileSync(join(root, answer.choice.set.path), '{broken json');
  const brokenHash = digest(readFileSync(join(root, answer.choice.set.path)));
  alterProject(root, p => {
   item(p).history = [{...answer, choice: {...answer.choice, set: {path: answer.choice.set.path, sha256: brokenHash}}}];
  });
  const brokenPrepared = await prepareJobSource({
   root: captureJobRoot(root),
   stateRoot: state,
   fingerprint: 'f'.repeat(64),
   request: {result: {path: 'derived/review/v1/out', selector: null}, freeze: {kind: 'producer-held', holdId: 'held',
    record: {path: 'project.json', sha256: digest(readFileSync(join(root, 'project.json')))}}} as JobPublishRequest,
   readPublished: async () => ({selector: null, plan: null, parts: null, subjects: [], partIds: [], files: []}),
  });
  const brokenRow = brokenPrepared.interview?.records.find(r => r.record === 'interview.post.items[2].history[0]');
  expect(brokenRow?.setId).toBeNull();
  expect(brokenRow?.observedSet).toEqual({path: answer.choice.set.path, sha256: brokenHash});
  expect(brokenPrepared.seals.some(s => s.path === answer.choice.set.path && s.sha256 === brokenHash)).toBe(true);
  rmSync(join(root, answer.choice.set.path));
  const missingPrepared = await prepareJobSource({
   root: captureJobRoot(root),
   stateRoot: state,
   fingerprint: 'f'.repeat(64),
   request: {result: {path: 'derived/review/v1/out', selector: null}, freeze: {kind: 'producer-held', holdId: 'held',
    record: {path: 'project.json', sha256: digest(readFileSync(join(root, 'project.json')))}}} as JobPublishRequest,
   readPublished: async () => ({selector: null, plan: null, parts: null, subjects: [], partIds: [], files: []}),
  });
  const missingRow = missingPrepared.interview?.records.find(r => r.record === 'interview.post.items[2].history[0]');
  expect(missingRow?.observedSet).toBeNull();
  // Validator negative controls (1:1 (record, at) join, duplicate record/diagnostic refusal, covers-only refusal):
  expect(() => parseJobInterviewDiagnostics({...interview, diagnostics: [{...interview.diagnostics[0]!, record: 'interview.post.items[99].history[0]'}]})).toThrow('JOB_REQUEST_INVALID');
  expect(() => parseJobInterviewDiagnostics({...interview, diagnostics: [{...interview.diagnostics[0]!, at: iso(DRAFT + 9999)}]})).toThrow('JOB_REQUEST_INVALID');
  expect(() => parseJobInterviewDiagnostics({...interview, records: [...interview.records, interview.records[0]!]})).toThrow('JOB_REQUEST_INVALID');
  expect(() => parseJobInterviewDiagnostics({...interview, records: [...interview.records, {...interview.records[0]!, at: iso(DRAFT + 9999)}]})).toThrow('JOB_REQUEST_INVALID');
  expect(() => parseJobInterviewDiagnostics({...interview, diagnostics: [...interview.diagnostics, interview.diagnostics[0]!]})).toThrow('JOB_REQUEST_INVALID');
  expect(() => parseJobInterviewDiagnostics({...interview, diagnostics: [...interview.diagnostics, {...interview.diagnostics[0]!, code: 'INTERVIEW_OPTIONS_SCENE_LEGACY', severity: 'warning'}]})).toThrow('JOB_REQUEST_INVALID');
  expect(() => parseJobInterviewDiagnostics({...interview, records: interview.records.map(r => r.record === coversOnlyRow!.record ? {...r, at: iso(DRAFT + 3000)} : r)})).toThrow('JOB_REQUEST_INVALID');
  expect(() => parseJobInterviewDiagnostics({...interview, diagnostics: [...interview.diagnostics, {record: coversOnlyRow!.record, at: null, code: 'INTERVIEW_OPTIONS_STALE', severity: 'error'}]})).toThrow('JOB_REQUEST_INVALID');
  expect(() => parseJobInterviewDiagnostics({...interview, records: [{...coversOnlyRow!, timeKind: 'inspection', at: iso(NOW)}]})).toThrow('JOB_REQUEST_INVALID');
 } finally {
  setSystemTime();
 }
});
