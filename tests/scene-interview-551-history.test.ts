import {expect, test} from 'bun:test';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {interviewRoutes} from '../src/interview-routes.ts';
import {sceneFixtures} from './helpers/scene-interview-fixtures.ts';

const {fixture, DRAFT, iso, json, item, opened, alterProject, addScene, legacy, diagnostics,
  historicalOnly} = await sceneFixtures();

test('history SYNTHETIC later scene does not rewrite valid answer-time currentness',()=>{
 const root=fixture('writer-history'),answer=historicalOnly(root);alterProject(root,p=>addScene(p,root,DRAFT+2500));
 expect(opened(root).questions.find(q=>q.ref.path===answer.choice.set.path)?.answer).toEqual(answer);
});
test('history SYNTHETIC stale answer reports record name without unreadable-project throw',()=>{
 const root=fixture('writer-history');historicalOnly(root);alterProject(root,p=>{addScene(p,root,DRAFT+2500);item(p).history[0].at=iso(DRAFT+3000);});
 const r=opened(root);expect(diagnostics(r)).toContain('INTERVIEW_OPTIONS_STALE');expect(diagnostics(r)).toContain('post_composition');
 expect(diagnostics(r)).toContain('Use the synthetic post_composition');
});
test('history SYNTHETIC completed delegated decision uses its own at independently from answer at',()=>{
 const root=fixture('writer-history');historicalOnly(root);alterProject(root,p=>{
  addScene(p,root,DRAFT+2500);const a=item(p).history[0];a.delegated=true;a.verbatim='auto';
  const set=json(root,a.choice.set.path),ask=set.asks[0];a.choice.picks=[{ask:ask.id,option_id:'auto',shown:{label:'Auto',effect:'Delegate'}}];
  a.agent_decision={by:'agent',at:iso(DRAFT+3000),reasoning:'Synthetic negative control',covers:ask.id,fragments:[{ask:ask.id,fragment:{framing:'whole synthetic plate'}}],value:{framing:'whole synthetic plate'}};
 });const r=opened(root);expect(diagnostics(r)).toContain('INTERVIEW_OPTIONS_STALE');expect(diagnostics(r)).toContain('agent_decision');expect(diagnostics(r)).toContain('auto');
});
test('history SYNTHETIC pending covers-only delegation invents no decision instant',()=>{
 const root=fixture('writer-history');historicalOnly(root);alterProject(root,p=>{const a=item(p).history[0];a.delegated=true;a.agent_decision={covers:'post_composition'};addScene(p,root,DRAFT+2500);});
 const r=opened(root);expect(diagnostics(r)).not.toContain('INTERVIEW_OPTIONS_STALE');expect(diagnostics(r)).toContain('covers');
});
test('history SYNTHETIC shared set does not deduplicate away a later stale record',()=>{
 const root=fixture('writer-history');historicalOnly(root);alterProject(root,p=>{
  addScene(p,root,DRAFT+2500);const later=structuredClone(item(p).history[0]);later.at=iso(DRAFT+3000);later.verbatim='second historical answer';item(p).history.push(later);
 });const r=opened(root);expect(diagnostics(r)).toContain('INTERVIEW_OPTIONS_STALE');expect(diagnostics(r)).toContain('second historical answer');
});

test('legacy transport SYNTHETIC nonfatal warning survives actual GET /api/interview',async()=>{
 const root=fixture();legacy(root);
 const routes=interviewRoutes(root,'test-capability');
 const response=await routes(new Request('http://127.0.0.1:19484/api/interview',{headers:{'X-Review-Capability':'test-capability'}}),'http://127.0.0.1:19484');
 expect(response?.status).toBe(200);expect(diagnostics(await response!.json())).toContain('INTERVIEW_OPTIONS_SCENE_LEGACY');
});

test('history SYNTHETIC malformed historical scene is a named per-record issue, not unreadable project',()=>{
 const root=fixture('writer-history');historicalOnly(root);writeFileSync(join(root,'evidence/scene/s1.json'),'{}');
 const r=opened(root);expect(diagnostics(r)).toContain('INTERVIEW_OPTIONS_STALE');expect(diagnostics(r)).toContain('post_composition');
});
test('history SYNTHETIC valid completed decision retains its own instant and original human text',()=>{
 const root=fixture('writer-history');historicalOnly(root);alterProject(root,p=>{
  const a=item(p).history[0];a.delegated=true;a.verbatim='auto original human text';
  a.agent_decision={by:'agent',at:iso(DRAFT+1200),reasoning:'Synthetic decision-time control',covers:'post_composition',fragments:[{ask:'post_composition',fragment:{framing:'whole synthetic plate'}}],value:{framing:'whole synthetic plate'}};
  addScene(p,root,DRAFT+2500);
 });const r=opened(root);expect(diagnostics(r)).not.toContain('INTERVIEW_OPTIONS_STALE');expect(diagnostics(r)).toContain('auto original human text');expect(diagnostics(r)).toContain(iso(DRAFT+1200));
});

test('history SYNTHETIC unavailable retained set preserves its original answer source, time and set binding', () => {
 const root = fixture('writer-history'), answer = historicalOnly(root);
 writeFileSync(join(root, answer.choice.set.path), '{}');
 const result = opened(root);
 expect(result.diagnostics.some(d => d.code === 'INTERVIEW_OPTIONS_STALE' && d.ref.path === answer.choice.set.path)).toBe(true);
 expect(result.historical.find(record => record.ref?.path === answer.choice.set.path)?.answer).toEqual(answer);
});
test('legacy transport SYNTHETIC historical issues keep full original records through actual GET', async () => {
 const root = fixture('writer-history'), answer = historicalOnly(root);
 alterProject(root, project => {addScene(project, root, DRAFT + 2500); item(project).history[0].at = iso(DRAFT + 3000);});
 const route = interviewRoutes(root, 'test-capability');
 const response = await route(new Request('http://127.0.0.1:19484/api/interview'), 'http://127.0.0.1:19484');
 expect(response?.status).toBe(200);
 const body = await response!.json();
 expect(body.diagnostics.some((d: any) => d.code === 'INTERVIEW_OPTIONS_STALE' && d.record.includes('history'))).toBe(true);
 const retained = body.questions.find((q: any) => q.ref.path === answer.choice.set.path);
 expect(retained.answer.verbatim).toBe(answer.verbatim); expect(retained.answer.source).toBe(answer.source);
 expect(retained.answer.at).toBe(iso(DRAFT + 3000)); expect(retained.ref).toEqual(answer.choice.set);
});
