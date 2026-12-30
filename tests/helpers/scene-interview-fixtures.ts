/** #551 phase1 TEST-FIRST. Product is unchanged.
 * Authority: frozen PROJECT f1868ee closed option gate (rule 4 only replaces
 * 9678 rule 4), original rules 1–3/5–6, INTERVIEW answer/decision own-at.
 * Writer archives are synthetic example projects produced by real Create writers.
 * Every project/scene mutation below is an explicitly SYNTHETIC UNIT CONTROL,
 * never producer provenance. No Create implementation is imported by this test.
 */
import {afterAll, afterEach, expect} from 'bun:test';
import {mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {mkdtemp, realpath, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {digest, readProject} from '../../src/interview-project.ts';

const fixtureDir=join(import.meta.dir,'../fixtures/scene-interview-551');

export async function sceneFixtures() {
  const runtime=await realpath(await mkdtemp(join(tmpdir(),'review-551-phase1-')));
  const NOW=Date.parse('2026-11-08T12:00:10Z'), DRAFT=Date.parse('2026-11-08T12:00:01Z');
  const SINCE=Date.parse('2026-11-08T00:00:00Z');
  const roots:string[]=[];
  const iso=(t:number)=>new Date(t).toISOString();
  const json=(root:string,path:string)=>JSON.parse(readFileSync(join(root,path),'utf8'));
  const save=(root:string,path:string,value:unknown)=>writeFileSync(join(root,path),JSON.stringify(value,null,2)+'\n');
  afterEach(()=>{for(const root of roots.splice(0))rmSync(root,{recursive:true,force:true});});
  afterAll(async()=>{await rm(runtime,{recursive:true,force:true});});
  function fixture(name='writer-current') {
   mkdirSync(runtime,{recursive:true});const root=mkdtempSync(join(runtime,'case-'));roots.push(root);
   const archive=join(fixtureDir,name+'.tar.gz');
   const provenance=json(fixtureDir,'provenance.json');
   expect(digest(readFileSync(archive))).toBe(provenance.archives[name+'.tar.gz']);
   const extracted=spawnSync('tar',['-xzf',archive,'-C',root],{encoding:'utf8'});
   if(extracted.status!==0)throw new Error('Fixture extraction failed: '+extracted.stderr);
   return root;
  }
  const item=(p:any)=>p.interview.post.items.find((i:any)=>i.id==='post_composition');
  function active(root:string) {const p=json(root,'project.json'),i=item(p);return {p,i,ref:i.pending_options,set:json(root,i.pending_options.path)};}
  /** SYNTHETIC EXTRACTION for the two isolated currentness controls.
   * Keep the scene pending set and project evidence, and remove every unrelated
   * question and answer/history record from this disposable example copy.
   */
  function sceneCurrentnessFixture() {
   const root = fixture();
   const {p: project, i: selected, ref, set} = active(root);
   expect(set.context.kind).toBe('scene');
   delete selected.guide;
   delete selected.history;
   project.interview.framing = [];
   project.interview.waypoints = [];
   project.interview.post.items = [selected];
   save(root, 'project.json', project);
   expect(selected.pending_options).toEqual(ref);
   expect(digest(readFileSync(join(root, ref.path)))).toBe(ref.sha256);
   return root;
  }
  function rewriteSet(root:string,p:any,set:any,path:string) {
   save(root,path,set);const ref={path,sha256:digest(readFileSync(join(root,path)))};item(p).pending_options=ref;save(root,'project.json',p);return ref;
  }
  function sceneMutation(root:string,mutate:(s:any)=>void) {
   const {p,set,ref}=active(root);const entry=p.scenes[0],s=json(root,entry.path);mutate(s);
   save(root,entry.path,s);entry.sha256=digest(readFileSync(join(root,entry.path)));set.context.scene.sha256=entry.sha256;
   rewriteSet(root,p,set,ref.path);
  }
  function opened(root:string,now=NOW) {return readProject(root,now);}
  function question(root:string,now=NOW) {return opened(root,now).questions.find(q=>q.set.id==='review551-scene-current')!;}
  function stale(root:string,now=NOW) {expect(()=>opened(root,now)).toThrow('INTERVIEW_OPTIONS_STALE');}
  // SYNTHETIC UNIT CONTROL: dated record mutations are not human signatures or writer evidence.
  function alterProject(root:string,mutate:(p:any)=>void) {const p=json(root,'project.json');mutate(p);save(root,'project.json',p);}
  function addScene(p:any,root:string,at= DRAFT+1000) {
   const s=json(root,p.scenes[0].path);s.n=2;const path='evidence/scene/s2.json';save(root,path,s);
   p.scenes.push({n:2,path,sha256:digest(readFileSync(join(root,path))),at:iso(at),by:'synthetic-control'});
  }
  function rig3(p:any,at=DRAFT+1000) {
   const v=structuredClone(p.versions[0]);v.n=3;v.at=iso(at);
   v.verdicts=[{review:'rig-review',by:'synthetic-control',at:iso(at+1),verdict:'accepted'}];p.versions.push(v);
   const sign=structuredClone(p.signoffs.find((s:any)=>s.stage==='rig-review'));sign.at=iso(at+2);
   sign.target={...sign.target,version:3,verdict:`versions[${p.versions.length-1}].verdicts[0]`,review_package:{...sign.target.review_package,path:`versions[${p.versions.length-1}].review_package`}};
   p.signoffs.push(sign);
  }
  function legacy(root:string,offset=-1) {
   const {p,set,ref}=active(root);
   // Move only the recipe reopen before the synthetic draft, not across an answer.
   p.reopens[0].at=iso(SINCE-10000);rig3(p,SINCE-5000);
   set.drafted_at=iso(SINCE+offset);rewriteSet(root,p,set,ref.path);
  }
  function sealTree(root:string):Record<string,string> {
   const result:Record<string,string>={};
   function visit(dir:string,prefix='') {for(const e of readdirSync(dir,{withFileTypes:true})) {
    const path=prefix+e.name;if(e.isDirectory())visit(join(dir,e.name),path+'/');else if(e.isFile())result[path]=digest(readFileSync(join(dir,e.name)));
   }}visit(root);return result;
  }
  const diagnostics=(v:unknown)=>JSON.stringify(v);
  // SYNTHETIC history controls retain distinct records of the same exact set.
  function historicalOnly(root:string) {
   const p=json(root,'project.json'),i=item(p);delete i.pending_options;
   i.history=i.history.filter((a:any)=>a.choice?.set?.path==='evidence/interview/review551-scene-current.json');
   i.guide={by:'synthetic-control',at:iso(NOW),verbatim:'Original replacement text\n한글'};
   save(root,'project.json',p);return i.history[0];
  }
  return {fixture, NOW, DRAFT, SINCE, iso, json, item, active, sceneCurrentnessFixture, rewriteSet, sceneMutation,
    opened, question, stale, alterProject, addScene, rig3, legacy, sealTree, diagnostics, historicalOnly,
    runtime, roots};
}
