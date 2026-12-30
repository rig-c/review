import {expect, test} from 'bun:test';
import {cpSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {sceneFixtures} from './helpers/scene-interview-fixtures.ts';

const {fixture, NOW, DRAFT, SINCE, iso, json, item, active, sceneCurrentnessFixture, rewriteSet, sceneMutation,
  opened, question, stale, alterProject, addScene, rig3, legacy, sealTree, diagnostics} = await sceneFixtures();

test('bar1 writer-built current scene opens editable through actual readProject; source bytes stay frozen',()=>{
 const root=fixture(),before=sealTree(root),ref=active(root).ref;
 const q=question(root);expect(q.ref).toEqual(ref);expect(q.editable).toBe(true);
 expect(q.set.question).toBe('post_composition');expect(sealTree(root)).toEqual(before);
});
test('bar2 writer-built later scene refuses the earlier set by stale name',()=>stale(fixture('writer-later-scene')));
test('bar3 SYNTHETIC changed scene bytes refuse rather than fall back',()=>{
 const root=fixture();writeFileSync(join(root,'evidence/scene/s1.json'),'{}\n');stale(root);
});
test('bar4 SYNTHETIC later accepted rig makes old scene stale',()=>{
 const root=fixture();alterProject(root,p=>rig3(p));stale(root);
});
test('bar5 SYNTHETIC covering rig-review reopen removes a live accepted rig',()=>{
 const root=fixture();alterProject(root,p=>p.reopens.push({stage:'rig-review',at:iso(DRAFT+1),by:'synthetic-control'}));stale(root);
});
test('bar6/bar9 shipped writer chain rig-kind sets read unchanged when scenes are ignored',()=>{
 const root=fixture('writer-chain');const before=opened(root).questions.map(q=>({ref:q.ref,editable:q.editable,answer:q.answer,images:q.images}));
 alterProject(root,p=>delete p.scenes);
 expect(opened(root).questions.map(q=>({ref:q.ref,editable:q.editable,answer:q.answer,images:q.images}))).toEqual(before);
 expect(before.length).toBeGreaterThan(0);
});
test('bar7 writer-built scene answer in history remains readable with its original text and set',()=>{
 const root=fixture('writer-history'),p=json(root,'project.json');
 const historical=item(p).history.find((a:any)=>a.choice?.set?.path==='evidence/interview/review551-scene-current.json');
 expect(historical).toBeDefined();
 const q=opened(root).questions.find(q=>q.ref.path===historical.choice.set.path)!;
 expect(q.editable).toBe(false);expect(q.answer).toEqual(historical);
});
test('bar8 SYNTHETIC pre-SINCE currentness-only failure warns nonfatally on normal readProject',()=>{
 const root=fixture();legacy(root);const result=opened(root);
 expect(result.questions.find(q=>q.set.id==='review551-scene-current')?.editable).toBe(true);
 expect(diagnostics(result)).toContain('INTERVIEW_OPTIONS_SCENE_LEGACY');
});

// Closed structure controls follow the documented option gate, not the full scene check.
const closedPaths=[[],['rig'],['rig','animation'],['rig','animation','frames'],['rig','model'],
 ['rig','acceptance'],['rig','acceptance','signoff'],['rig','acceptance','review_package'],
 ['frame'],['frame','stage'],['plates',0],['plates',0,'rect'],['plates',0,'registered'],['plates',0,'citation']];
for(const path of closedPaths)test(`codec SYNTHETIC closed key refusal at ${path.join('.')||'document'}`,()=>{
 const root=fixture();sceneMutation(root,s=>{
  s.rig.animation.frames={path:'inputs/background.png',sha256:s.plates[0].sha256};
  let target=s;for(const key of path)target=target[key];target.unlisted='must refuse';
 });stale(root);
});
const malformed:[string,(s:any)=>void][]=[
 ['schema',s=>s.schema='rig-create/scene@2'],['missing key',s=>delete s.frame],['entry n mismatch',s=>s.n=2],
 ['unsafe count',s=>s.rig.version=Number.MAX_SAFE_INTEGER+1],['zero count',s=>s.plates[0].width=0],
 ['upper hash',s=>s.rig.model.sha256='A'.repeat(64)],['binding missing hash',s=>delete s.rig.model.sha256],
 ['absolute path',s=>s.rig.model.path='/tmp/model'],['dot segment',s=>s.plates[0].path='a/../b'],
 ['backslash',s=>s.rig.model.path='a\\b'],['drive prefix',s=>s.rig.model.path='C:/b'],['empty segment',s=>s.rig.model.path='a//b'],
 ['blank animation',s=>s.rig.animation.name=' '],['signoff checkpoint',s=>s.rig.acceptance.signoff.checkpoint='rig'],
 ['unreadable acceptance date',s=>s.rig.acceptance.signoff.at='bad'],['verdict locator',s=>s.rig.acceptance.verdict='file.json'],
 ['frame space',s=>s.frame.space='pixels'],['box string',s=>s.frame.stage.width='128'],['plates object',s=>s.plates={}],
 ['role enum',s=>s.plates[0].role='rig'],['registered kind',s=>s.plates[0].registered.kind='source'],
 ['blank registered ref',s=>s.plates[0].registered.ref=' '],['citation asks',s=>s.plates[0].citation.asks=[1]],
 ['citation delegated',s=>s.plates[0].citation.delegated='yes'],['layers strings',s=>s.layers=[1]],
];
for(const [name,mutate]of malformed)test('codec SYNTHETIC '+name,()=>{const root=fixture();sceneMutation(root,mutate);stale(root);});
test('codec SYNTHETIC optional citation and frames may be absent; no foreground is encoded by absence',()=>{
 const root=fixture();sceneMutation(root,s=>delete s.plates[0].citation);expect(question(root).editable).toBe(true);
});
test('codec SYNTHETIC full writer checks are outside the option gate',()=>{
 const root=fixture();sceneMutation(root,s=>{
  s.plates[0].width=7;s.plates[0].rect.width=123;s.plates[0].registered.ref='derived[999]';
  s.plates[0].citation={quote:'synthetic wording not in human record'};s.layers=['synthetic-layer'];
 });expect(question(root).editable).toBe(true);
});
for(const [name,mutate]of [
 ['extra entry key',(e:any)=>e.extra=true],['agent by',(e:any)=>e.by='AGENT'],['count order',(e:any)=>e.n=3],
 ['noncanonical path',(e:any)=>e.path='evidence/scene/other.json'],['non-Z time',(e:any)=>e.at='2026-11-06T01:00:57+00:00'],
] as const)test('entry SYNTHETIC '+name,()=>{const root=fixture();alterProject(root,p=>mutate(p.scenes[0]));stale(root);});
for(const [name,mutate]of [
 ['scene file missing',(root:string)=>rmSync(join(root,'evidence/scene/s1.json'))],
 ['scene file symlink',(root:string)=>{cpSync(join(root,'evidence/scene/s1.json'),join(root,'scene-copy.json'));rmSync(join(root,'evidence/scene/s1.json'));symlinkSync(join(root,'scene-copy.json'),join(root,'evidence/scene/s1.json'));}],
] as const)test('path SYNTHETIC '+name,()=>{const root=fixture();mutate(root);stale(root);});
test('SYNTHETIC malformed newest candidate never falls back to an earlier valid scene',()=>{
 const root=fixture();alterProject(root,p=>addScene(p,root));writeFileSync(join(root,'evidence/scene/s2.json'),'{}');stale(root);
});
for(const at of [DRAFT-1,DRAFT,DRAFT+1,NOW,NOW+1])test(`time SYNTHETIC candidate <= evaluation at ${at}`,()=>{
 const root=fixture();alterProject(root,p=>addScene(p,root,at));
 if(at<=NOW)stale(root);else expect(question(root).editable).toBe(true);
});
for(const field of ['reopens','amendments'])for(const at of [DRAFT-1,DRAFT,DRAFT+1,NOW,NOW+1])test(`freshness SYNTHETIC ${field} strict-after draft inclusive-through now ${at}`,()=>{
 const root=fixture();alterProject(root,p=>{
  p[field]??=[];p[field].push(field==='reopens'?{stage:'post-interview',at:iso(at),by:'synthetic-control'}:{target:{stage:'post-interview'},at:iso(at),by:'synthetic-control'});
 });if(at>DRAFT&&at<=NOW)stale(root);else expect(question(root).editable).toBe(true);
});
test('freshness SYNTHETIC later stage amendment is irrelevant',()=>{
 const root=fixture();alterProject(root,p=>p.amendments=[{target:{stage:'post'},at:iso(DRAFT+1)}]);expect(question(root).editable).toBe(true);
});
for(const [name,mutate]of [
 ['wrong signoff target',(p:any)=>p.signoffs.find((s:any)=>s.stage==='rig-review').target.version=99],
 ['missing checkpoint',(p:any)=>delete p.signoffs.find((s:any)=>s.stage==='rig-review').checkpoint],
 ['human bounce',(p:any)=>p.versions[0].verdicts.push({by:'synthetic-control',review:'rig-review',verdict:'rejected',at:iso(DRAFT+1)})],
 ['higher live unaccepted rig',(p:any)=>p.versions.push({...structuredClone(p.versions[0]),n:3,at:iso(DRAFT+1),verdicts:[]})],
] as const)test('currentness SYNTHETIC '+name,()=>{const root=fixture();alterProject(root,mutate);stale(root);});
test('currentness SYNTHETIC extraction non-null checkpoint', () => {
 const root = sceneCurrentnessFixture();
 alterProject(root, project => {
  project.signoffs.find((signoff: any) => signoff.stage === 'rig-review').checkpoint = 'rig';
 });
 stale(root);
});
test('currentness SYNTHETIC extraction undated and future events are excluded',()=>{
 const root=sceneCurrentnessFixture();alterProject(root,p=>{
  const undatedVersion = {...structuredClone(p.versions[0]), n: 3};
  delete undatedVersion.at;
  expect(Object.hasOwn(undatedVersion, 'at')).toBe(false);
  p.versions.push(undatedVersion);
  const futureVersion = {...structuredClone(p.versions[0]), n: 4, at: iso(NOW + 1)};
  expect(Date.parse(futureVersion.at)).toBe(NOW + 1);
  expect(Date.parse(futureVersion.at)).toBeGreaterThan(NOW);
  p.versions.push(futureVersion);
  p.signoffs.push({stage:'rig-review',by:'synthetic-control',checkpoint:null,target:{version:99}});
  p.reopens.push({stage:'rig-review'});p.amendments=[{target:{stage:'rig-review'}}];
 });expect(question(root).editable).toBe(true);
});
for(const offset of [0,1])test('legacy SYNTHETIC cutoff is strict at SINCE offset '+offset,()=>{const root=fixture();legacy(root,offset);stale(root);});
for(const fault of ['bytes','new-scene','reopen','amendment'])test('legacy SYNTHETIC warning cannot hide '+fault,()=>{
 const root=fixture();legacy(root);
 if(fault==='bytes')writeFileSync(join(root,'evidence/scene/s1.json'),'{}');
 else alterProject(root,p=>{
  if(fault==='new-scene')addScene(p,root,SINCE+1000);
  else if(fault==='reopen')p.reopens.push({stage:'post-interview',at:iso(SINCE+1)});
  else p.amendments=[{target:{stage:'post-interview'},at:iso(SINCE+1)}];
 });stale(root);
});
test('bar4 SYNTHETIC a new rig-kind draft uses the later rig when previous scene currentness fails',()=>{
 const root=fixture();const {p,set,ref}=active(root);rig3(p);
 const original=json(root,'evidence/interview/post_composition.json');
 set.context={...original.context,rig_version:3,signoff_at:p.signoffs.at(-1).at,config:p.versions.at(-1).provenance.config};
 set.drafted_at=iso(DRAFT+2000);rewriteSet(root,p,set,ref.path);
 expect(question(root).editable).toBe(true);
});
test('currentness SYNTHETIC no live post is needed for the scene option context',()=>{
 const root=fixture();alterProject(root,p=>{p.versions=p.versions.filter((v:any)=>v.kind!=='post');p.signoffs=p.signoffs.filter((s:any)=>s.stage!=='direction-review');});
 expect(question(root).editable).toBe(true);
});
test('time SYNTHETIC scene context must also equal the context at draft time',()=>{
 const root=fixture();const {p,set,ref}=active(root);set.drafted_at='2026-11-06T01:00:56Z';
 p.reopens=[];p.signoffs=p.signoffs.filter((s:any)=>s.stage!=='post-interview');rewriteSet(root,p,set,ref.path);stale(root);
});
test('codec SYNTHETIC context reference itself is closed',()=>{
 const root=fixture(),{p,set,ref}=active(root);set.context.scene.extra='not allowed';rewriteSet(root,p,set,ref.path);stale(root);
});
for(const [path,keys]of [
 [[],['schema','n','rig','frame','plates','layers']],
 [['rig'],['version','acceptance','model','animation']],
 [['rig','animation'],['name']],
 [['rig','animation','frames'],['path','sha256']],
 [['rig','model'],['path','sha256']],
 [['rig','acceptance'],['signoff','verdict','review_package']],
 [['rig','acceptance','signoff'],['stage','checkpoint','at']],
 [['rig','acceptance','review_package'],['path','sha256']],
 [['frame'],['space','stage']],
 [['frame','stage'],['x','y','width','height']],
 [['plates',0],['role','path','sha256','width','height','rect','registered']],
 [['plates',0,'rect'],['x','y','width','height']],
 [['plates',0,'registered'],['kind','ref']],
] as [Array<string|number>,string[]][])for(const key of keys)test(`codec SYNTHETIC required ${path.join('.')||'document'}.${key}`,()=>{
 const root=fixture();sceneMutation(root,s=>{
  s.rig.animation.frames={path:'inputs/background.png',sha256:s.plates[0].sha256};
  let target=s;for(const part of path)target=target[part];delete target[key];
 });stale(root);
});
