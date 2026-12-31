import {expect, test} from 'bun:test';
import {mkdir, readdir, readFile, rm, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {loadReview} from '../src/manifest.ts';
import {assertReviewUnchanged} from '../src/reference.ts';
import {readSession, saveSession, sessionFile, freshSession} from '../src/session.ts';
import {startServer} from '../src/server.ts';
import {MODELING_INPUT_UNAVAILABLE} from '../src/handoff.ts';
import {assertWholeRigBaseline, BaselineError, compareBaseline, firstDifference, rigTree, type BaselineResult} from '../src/baseline.ts';
import {loadOpenPackage, openKey, openFingerprint} from '../src/open.ts';
import {handoffText} from '../web/rebuild-client.ts';
import {config, sha, install, scratch, pkg, treeMd5} from './helpers/handoff-fixture.ts';

test('bar 3: changing the config bytes starts a new pending session; the old binding refuses as changed',async()=>{
 const s=await scratch();
 try{
  const dir=await pkg(s.root,'rig/config.json'),before=await loadReview(dir);
  await saveSession(before,{...freshSession(before),status:'approved'},s.state);expect((await readSession(before,s.state)).status).toBe('approved');
  await writeFile(join(dir,'rig/config.json'),JSON.stringify({...config,key:'changed'},null,1));
  const after=await loadReview(dir);
  expect(after.sourceHash).toBe(before.sourceHash);// the package bytes are the same; only the handoff changed
  expect(sessionFile(after,s.state)).not.toBe(sessionFile(before,s.state));
  expect((await readSession(after,s.state)).status).toBe('pending');
  await expect(assertReviewUnchanged(before)).rejects.toThrow('Package inputs changed');
  // A parts file counts the same way.
  const again=await loadReview(dir);await writeFile(join(dir,'rig/out/parts/a.png'),'png-a2');expect(sessionFile(await loadReview(dir),s.state)).not.toBe(sessionFile(again,s.state));
 }finally{await s.done();}
});

test('open identity: the same handoff gives the same key; a changed config gives another; flags are canonical',async()=>{
 const s=await scratch();
 try{
  const dir=await pkg(s.root,'config.json'),fp=await openFingerprint();
  const one=await loadOpenPackage({input:dir,config:join(dir,'config.json')}),two=await loadOpenPackage({input:dir,config:join(dir,'config.json')});
  expect(openKey(one,fp)).toBe(openKey(two,fp));expect(one.inputs.config).toBe(join(dir,'config.json'));
  expect(openKey(await loadOpenPackage({input:dir}),fp)).not.toBe(openKey(one,fp));// discovered vs declared are different identities
  await writeFile(join(dir,'config.json'),JSON.stringify({key:'x'}));expect(openKey(await loadOpenPackage({input:dir,config:join(dir,'config.json')}),fp)).not.toBe(openKey(one,fp));
 }finally{await s.done();}
});

test('baseline comparison: the first differing path in sorted order; reproduced only when every rig output matches',()=>{
 const a={'rig.json':'1','motion.json':'2','images/a.png':'3'};
 expect(firstDifference(a,{...a})).toBeNull();
 expect(firstDifference({...a,'rig.json':'x'},a)).toBe('rig.json');
 expect(firstDifference(a,{...a,'images/b.png':'4'})).toBe('images/b.png');
 expect(firstDifference(a,{...a,'notes.txt':'5'})).toBeNull();expect(firstDifference({...a,'sets.json':'6'},a)).toBe('sets.json');
 expect(firstDifference({},{})).toBe('rig.json');
 const result=(status:BaselineResult['status'],first:string|null):BaselineResult=>({schema:'rig-review-baseline/1',key:'k',status,producer:{package:'@rig-c/parts',version:'1.42.0'},firstDifference:first,hashes:null,line:'',exitCode:0,wallMs:1});
 expect(()=>assertWholeRigBaseline(result('reproduced',null))).not.toThrow();
 expect(()=>assertWholeRigBaseline(result('not-reproduced','rig/out/rig/rig.json'))).toThrow('EDIT_BASELINE_MISMATCH: rig/out/rig/rig.json');
 expect(()=>assertWholeRigBaseline(null)).toThrow(BaselineError);
});

test('bar 1 + bar 4: the baseline reproduces the inspected rig with both hashes; a perturbed rig.json is EDIT_BASELINE_MISMATCH naming it; the package is unchanged',async()=>{
 const s=await scratch();
 try{
  const dir=await pkg(s.root,'rig/config.json');await install(s.root);const before=await treeMd5(dir);
  const p=await loadReview(dir),server=await startServer(p,{port:0,stateDir:s.state,cwd:s.root}),base=`http://127.0.0.1:${server.port}`;
  try{
   const status=await (await fetch(base+'/api/rebuild')).json();expect(status.baseline.status).toBe('running');expect(status.handoff.config.path).toBe('rig/config.json');
   const review=await (await fetch(base+'/api/review')).json();expect(review.reviewedSource.handoff).toEqual(p.reviewedSource.handoff);expect(JSON.stringify(review)).not.toContain(s.root);
   let settled=status.baseline;for(let i=0;settled.status==='running'&&i<200;i++){await Bun.sleep(25);settled=(await (await fetch(base+'/api/rebuild')).json()).baseline;}
   const inspected=sha(await readFile(join(dir,'rig/out/rig/rig.json')));
   expect(settled).toMatchObject({status:'reproduced',firstDifference:null,hashes:{baseline:{rigJson:inspected},inspected:{rigJson:inspected}}});
   expect(settled.hashes.baseline.tree).toBe(settled.hashes.inspected.tree);expect(settled.line).toStartWith('baseline: reproduced — rig.json ');
   expect(await readdir(join(s.state,'baseline'))).toEqual([settled.key]);
   // Perturbed: the producer's rig.json differs from the inspected one.
   const out=join(s.state,'baseline',settled.key,'baseline');await writeFile(join(out,'rig.json'),'{"perturbed":true}');
   const compared=await compareBaseline(out,join(dir,'rig/out/rig'),rel=>`rig/out/rig/${rel}`);
   expect(compared).toMatchObject({status:'not-reproduced',firstDifference:'rig/out/rig/rig.json'});
   expect(()=>assertWholeRigBaseline({...settled,...compared})).toThrow('EDIT_BASELINE_MISMATCH: rig/out/rig/rig.json');
  }finally{await server.stop(true);}
  // A fresh session whose producer writes a different rig.json: not reproduced, by name.
  await rm(join(s.state,'baseline'),{recursive:true});process.env.FAKE_PERTURB='1';
  const again=await startServer(await loadReview(dir),{port:0,stateDir:s.state,cwd:s.root});
  try{
   await fetch(`http://127.0.0.1:${again.port}/api/rebuild`);let b=(await (await fetch(`http://127.0.0.1:${again.port}/api/rebuild`)).json()).baseline;
   for(let i=0;b.status==='running'&&i<200;i++){await Bun.sleep(25);b=(await (await fetch(`http://127.0.0.1:${again.port}/api/rebuild`)).json()).baseline;}
   expect(b).toMatchObject({status:'not-reproduced',firstDifference:'rig/out/rig/rig.json',line:expect.stringMatching(/^baseline: not reproduced — rig\/out\/rig\/rig\.json · /)});
  }finally{delete process.env.FAKE_PERTURB;await again.stop(true);}
  expect(await treeMd5(dir)).toBe(before);
  expect(await rigTree(join(dir,'rig/out/rig'))).toEqual({'rig.json':expect.any(String),'motion.json':expect.any(String),'mesh_report.json':expect.any(String)});
 }finally{await s.done();}
},20000);

test('without any handoff, Apply refuses MODELING_HANDOFF_MISSING naming --config; the bar shows MODELING_INPUT_UNAVAILABLE',async()=>{
 const s=await scratch();
 try{
  const dir=join(s.root,'bare');await mkdir(dir);await writeFile(join(dir,'motion.json'),'{}');await install(s.root);
  const server=await startServer(await loadReview(dir),{port:0,stateDir:s.state,cwd:s.root}),base=`http://127.0.0.1:${server.port}`;
  try{
   const status=await (await fetch(base+'/api/rebuild')).json();expect(status).toMatchObject({available:false,handoff:null,baseline:null,reason:MODELING_INPUT_UNAVAILABLE});
   expect(handoffText(status)).toEqual({text:MODELING_INPUT_UNAVAILABLE,error:true});
   const refused=await (await fetch(base+'/api/rebuild',{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify({part:'topwear',regions:[config.meshes.topwear.contour.regions[0]],configHash:'a'.repeat(64)})})).json();
   expect(refused.status).toBe('refused');expect(refused.error).toStartWith('MODELING_HANDOFF_MISSING: no producer handoff — declare it with rig-review open <dir> --config <path>');
   expect(await Bun.file(join(s.state,'baseline')).exists()).toBe(false);
  }finally{await server.stop(true);}
 }finally{await s.done();}
});
