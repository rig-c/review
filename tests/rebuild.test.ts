import {expect,test} from 'bun:test';
import {createHash} from 'node:crypto';
import {mkdir,mkdtemp,readdir,readFile,realpath,rm,symlink,writeFile} from 'node:fs/promises';
import {join,relative} from 'node:path';
import {tmpdir} from 'node:os';
import {loadReview} from '../src/manifest.ts';
import {assertReviewUnchanged} from '../src/reference.ts';
import {startServer} from '../src/server.ts';
import {frontRoute} from '../src/front.ts';
import {compileArgs,firstRefusal,MODELING_PRODUCER_NOT_INSTALLED,remeshArgs,resolveProducer,REMESH_SINCE,versionAtLeast} from '../src/producer.ts';
import {boundedStripConcurrency,defaultStripConcurrency,buildPlan,createRebuilds,designationId,producerInputs,rebuildDir,meshEntryText,parseRebuildRequest,RebuildError} from '../src/rebuild.ts';
import {appliedRecord,patchAppliedRecord,type PatchJobView,designatedRegions,outcomeLine,patchOutcomeLine,pickPart,runRebuild,runRebuildApply,runRebuildUndo,runReadingsRequest,seedFields,type AnyJobView,type AppliedHistoryView,type PatchRequestBody,type RebuildJobView,type RebuildRefusal} from '../web/rebuild-client.ts';
import type {ReadingsJobView} from '../web/readings-panel.ts';
import {chestRowId,type ChestFieldValue} from '../web/chest-regions-tool.ts';

const bust={name:'bust',shape:'circle' as const,cx:414,cy:342,r:50,bone:'chest_jiggle',spacing:13,band:30};
const config={key:'k',meshes:{topwear:{contour:{tolerance:2,margin:2,spacing:28,maxEdge:45,stray:300,bridges:true,regions:[bust]},r:15,segments:[['chest',[416,230],[416,600]]]},neck:{grid:10}}};
const REFUSAL='  FAIL  REMESH_TARGET_MESH: refuse — a linked mesh is bound to it (see rig-parts guide REMESH_TARGET_MESH)';

test('#1285 slice 2: Undo polls, streams visible lines and fetches history only after a build',async()=>{
 const path='/api/compare/b/rebuild',from='applied',id='predecessor';
 const history:AppliedHistoryView={schema:'rig-review-applied-history/1',depth:0,records:[]};
 const built:RebuildJobView={
  status:'built',id,lines:['started',' ',' finished '],producerLine:null,reused:false,exitCode:0,
  wallMs:{remesh:10,compile:20},build:{modelUrl:'/m',modelHash:'e'.repeat(64),files:{}},
  request:{part:'topwear',regions:[bust],configHash:'f'.repeat(64),entrySha256:'0'.repeat(64)},
  producer:{package:'@rig-c/parts',version:'1.42.0'},compiler:{package:'rig-c',version:'2.64.1'},
 };
 const failed:RebuildJobView={...built,status:'refused',producerLine:'replay refused',build:null,exitCode:1};
 const events:unknown[]=[];
 let terminal:typeof built|typeof failed=built;
 let polls=0;
 const api=async<T>(url:string,init?:RequestInit):Promise<T>=>{
  events.push(init?[url,init]:url);
  if(init)return {status:'running',undone:from,job:{...built,status:'running',lines:['started'],build:null,exitCode:null}} as T;
  if(url===path+'/history')return history as T;
  return (++polls===1?{...built,status:'running',lines:['started',' '],build:null,exitCode:null}:terminal) as T;
 };
 const options={
  api,path,onLine:(line:string)=>{events.push(line);},showLines:()=>polls>1,
  sleep:async(ms:number)=>{events.push(ms);},
 };
 const post=[path+'/undo',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({from})}];
 const polled=[post,700,path+'/'+id,700,path+'/'+id,'started','…','finished'];
 expect(await runRebuildUndo(from,options)).toEqual({status:'built',undone:from,job:built,history});
 expect(events).toEqual([...polled,path+'/history']);
 events.length=0;polls=0;terminal=failed;
 expect(await runRebuildUndo(from,options)).toEqual({status:'refused',error:'replay refused',producerLine:'replay refused'});
 expect(events).toEqual(polled);
});

test('#1285 slice 2: Readings posts, reports running jobs and unwraps refusals',async()=>{
 const path='/api/readings';
 const body={animation:'idle',readings:[],environment:null};
 const running:ReadingsJobView={
  id:'sample',status:'running',error:null,request:body,runs:[],
  environment:{requested:false,flag:false,passed:false},compiler:{package:'rig-c',version:'2.64.1'},
 };
 const done:ReadingsJobView={...running,status:'done'};
 const events:unknown[]=[];
 let refuse=false,terminal=done;
 const api=async<T>(url:string,init?:RequestInit):Promise<T>=>{
  events.push(init?[url,init]:url);
  if(init&&refuse)throw new Error('422: {"error":"READINGS_REFUSED"}');
  return (init?running:terminal) as T;
 };
 const options={
  api,path,onProgress:(job:ReadingsJobView)=>{events.push(job);},onError:(text:string)=>{events.push(text);},
  sleep:async(ms:number)=>{events.push(ms);},
 };
 const post=[path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}];
 expect(await runReadingsRequest(body,options)).toBe(done);
 expect(events).toEqual([post,running,800,path+'/'+done.id]);
 events.length=0;refuse=true;
 expect(await runReadingsRequest(body,options)).toEqual({status:'refused',error:'READINGS_REFUSED'});
 expect(events).toEqual([post,'READINGS_REFUSED']);
 events.length=0;refuse=false;terminal={...done,status:'failed'};
 expect(await runReadingsRequest(body,options)).toBe(terminal);
 expect(events).toEqual([post,running,800,path+'/'+done.id,'READINGS_FAILED']);
});

test('#1285: rebuild Apply posts, polls and reports regions and patch outcomes',async()=>{
 const configHash='f'.repeat(64),regions={part:'topwear',regions:[bust],configHash};
 const patch:PatchRequestBody={patch:{
  schema:'rig-review-config-patch/1',config_sha256:configHash,ops:[{op:'replace',path:'/meshes/topwear/contour/spacing',value:20}],
  producer:{name:'@rig-c/parts',version:'1.42.0'},op:{cmd:'remesh',args:['--part','topwear']},
 }};
 const built={
  id:'d'.repeat(64),status:'built',reused:false,lines:['started','finished'],producerLine:'wrote',exitCode:0,
  producer:{package:'@rig-c/parts',version:'1.42.0'},compiler:{package:'rig-c',version:'2.64.1'},
  build:{modelUrl:'/m',modelHash:'e'.repeat(64),files:{}},
 } as const;
 const regionsJob:RebuildJobView={...built,lines:[...built.lines],wallMs:{remesh:1000,compile:2000},request:{...regions,entrySha256:'0'.repeat(64)}};
 const patchJob:PatchJobView={
  ...built,lines:[...built.lines],kind:'patch',op:'remesh',wallMs:{op:1000,compile:2000,check:3000},diff:{count:1,paths:[]},
  check:{schema:'rig-review-check-summary/1',pass:false,exitCode:1,line:'check: FAIL',bars:{},gate:false},
  request:{patch:patch.patch,patchSha256:'a'.repeat(64),configHash},
 };
 async function verify<B,J extends AnyJobView>(
  path:string,body:B,job:J,formatOutcome:(result:J|RebuildRefusal)=>{text:string;error:boolean},
  outcome:{text:string;error:boolean},
 ){
  const events:unknown[]=[];
  const refusal:RebuildRefusal={status:'refused',error:'REBUILD_CONFIG_STALE',producerLine:'FAIL: config changed'};
  const running={...job,status:'running',build:null,lines:['started']};
  let first:typeof running|RebuildRefusal=running;
  const api=async<T>(url:string,init?:RequestInit):Promise<T>=>{
   events.push(init?[url,init]:url);
   return (init?first:job) as T;
  };
  const options={
   path,api,formatOutcome,onLine:(line:string,index:number)=>{events.push([line,index]);},
   sleep:async(ms:number)=>{events.push(ms);},
  };
  const post=[path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}];
  const success=await runRebuildApply(body,options);
  expect(success.result).toBe(job);
  expect(success.outcome).toEqual(outcome);
  expect(success.next).toEqual({job,id:job.id,url:built.build.modelUrl,hash:built.build.modelHash});
  expect(events).toEqual([post,['started',0],700,`${path}/${job.id}`,['finished',1]]);

  events.length=0;
  first=refusal;
  const refused=await runRebuildApply(body,options);
  expect(refused.result).toBe(refusal);
  expect(refused.outcome).toEqual({text:'FAIL: config changed',error:true});
  expect(refused.next).toBeNull();
  expect(events).toEqual([post]);
 }
 await verify('/api/rebuild',regions,regionsJob,outcomeLine,{
  text:'Applied topwear with @rig-c/parts 1.42.0 · remesh 1.0 s + compile 2.0 s · Reset returns to the inspected build',error:false,
 });
 await verify('/api/compare/b/rebuild',patch,patchJob,patchOutcomeLine,{
  text:'Applied patch aaaaaaaaaaaa… (1 op(s)) with @rig-c/parts 1.42.0 · remesh 1.0 s + compile 2.0 s + check 3.0 s · check FAIL · rig.json differs at 1 path(s) · Reset returns to the inspected build',error:true,
 });
});

/** A stand-in `rig-parts` (remesh writes a rig spec; a part named "refuse" is refused) and `rigc` (build writes a model and one page). */
const fakeParts=`const fs=require('fs'),path=require('path');const a=process.argv.slice(2);const f=n=>a[a.indexOf(n)+1];
if(a[0]==='--version'){console.log(process.env.FAKE_VERSION||'0');process.exit(0);}
if(process.env.FAKE_LOG)fs.appendFileSync(process.env.FAKE_LOG,a.join(' ')+'\\n');
if(a[0]==='rig'){const out=f('--out'),src=path.join(f('--parts'),'rig');fs.mkdirSync(out,{recursive:true});for(const n of fs.readdirSync(src))fs.copyFileSync(path.join(src,n),path.join(out,n));if(process.env.FAKE_PERTURB)fs.writeFileSync(path.join(out,'rig.json'),'{"perturbed":true}');console.log('rig-parts rig: wrote '+out);process.exit(0);}
console.log('rig-parts remesh: '+f('--part'));console.error('[baseline:rig] stderr line');
if(f('--part')==='refuse'){console.log(${JSON.stringify(REFUSAL)});console.log('refused: 1 problem(s)');process.exit(1);}
const out=f('--out');fs.mkdirSync(out);const mesh=fs.readFileSync(f('--mesh'),'utf8');
fs.writeFileSync(path.join(out,'rig.json'),JSON.stringify({mesh:JSON.parse(mesh)}));fs.writeFileSync(path.join(out,'motion.json'),'{}');
fs.writeFileSync(path.join(out,'remesh.json'),JSON.stringify({spec:'rig-parts-remesh/1',request:{part:f('--part'),page_edges:'free',pack_shape:'polygon'},target:{before:{vertices:178,triangles:296,hull:58},after:{vertices:181,triangles:302,hull:58}}}));
console.log('rig-parts remesh: wrote 3 file(s) under '+out+', the provenance in remesh.json');`;
const fakeRigc=`const fs=require('fs'),path=require('path');const a=process.argv.slice(2);const f=n=>a[a.indexOf(n)+1];
if(process.env.FAKE_LOG)fs.appendFileSync(process.env.FAKE_LOG,'rigc '+a.join(' ')+'\\n');
const out=f('--out');fs.mkdirSync(out,{recursive:true});const rig=JSON.parse(fs.readFileSync(f('--rig'),'utf8'));
fs.writeFileSync(path.join(out,'skeleton.model.json'),JSON.stringify({spec:'rigc-compiled/3',pages:[{name:'skeleton.png'}],regions:rig.mesh.contour.regions}));
fs.writeFileSync(path.join(out,'skeleton.png'),'png');console.log('rigc: wrote '+path.join(out,'skeleton.model.json'));`;

async function install(root:string,version:string){
 await mkdir(join(root,'node_modules/@rig-c/parts/bin'),{recursive:true});await mkdir(join(root,'node_modules/rig-c/bin'),{recursive:true});
 await writeFile(join(root,'node_modules/@rig-c/parts/package.json'),JSON.stringify({name:'@rig-c/parts',version,bin:{'rig-parts':'./bin/rig-parts.cjs'}}));
 await writeFile(join(root,'node_modules/@rig-c/parts/bin/rig-parts.cjs'),fakeParts);
 await writeFile(join(root,'node_modules/rig-c/package.json'),JSON.stringify({name:'rig-c',version:'2.64.1',bin:{rigc:'./bin/rigc.cjs'}}));
 await writeFile(join(root,'node_modules/rig-c/bin/rigc.cjs'),fakeRigc);
}
async function fixture(){
 const root=await mkdtemp(join(tmpdir(),'review-rebuild-')),pkg=join(root,'pkg');
 await mkdir(join(pkg,'rig/out/rig'),{recursive:true});await mkdir(join(pkg,'rig/out/parts'),{recursive:true});
 await writeFile(join(pkg,'rig/config.json'),JSON.stringify(config,null,1));await writeFile(join(pkg,'rig/out/parts.json'),'{}');
 for(const name of ['rig.json','motion.json','mesh_report.json'])await writeFile(join(pkg,'rig/out/rig',name),'{}');
 await writeFile(join(pkg,'motion.json'),'{}');
 return {root,pkg,state:join(root,'state'),log:join(root,'calls.log')};
}
/** Every file's path and bytes under a directory. */
async function treeHash(dir:string):Promise<string>{
 const hash=createHash('md5');const walk=async(d:string)=>{for(const e of (await readdir(d,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))){const full=join(d,e.name);if(e.isDirectory())await walk(full);else{hash.update(relative(dir,full));hash.update(await readFile(full));}}};
 await walk(dir);return hash.digest('hex');
}
const configHash=async(pkg:string)=>createHash('sha256').update(await readFile(join(pkg,'rig/config.json'))).digest('hex');

test('the producer resolves from node_modules beside the package, by version, never from PATH',async()=>{
 const {root,pkg}=await fixture();
 try{
  const none=resolveProducer([pkg]);expect(none).toEqual({ok:false,error:MODELING_PRODUCER_NOT_INSTALLED});
  expect(MODELING_PRODUCER_NOT_INSTALLED).toContain('bun add -d @rig-c/parts');expect(MODELING_PRODUCER_NOT_INSTALLED).toStartWith('MODELING_PRODUCER_NOT_INSTALLED: ');
  await install(root,'1.39.9');
  expect(resolveProducer([pkg])).toEqual({ok:false,error:'MODELING_PRODUCER_TOO_OLD 1.39.9 1.40.0: rig-parts remesh needs @rig-c/parts 1.40.0 or later — bun add -d @rig-c/parts@latest'});
  await install(root,'1.42.0');const found=resolveProducer([pkg]);
  expect(found.ok&&found.producer).toMatchObject({package:'@rig-c/parts',version:'1.42.0',bin:join(root,'node_modules/@rig-c/parts/bin/rig-parts.cjs')});
  expect(found.ok&&found.compiler).toMatchObject({package:'rig-c',version:'2.64.1'});
  await rm(join(root,'node_modules/rig-c'),{recursive:true});expect(resolveProducer([pkg]).ok).toBe(false);expect((resolveProducer([pkg]) as {error:string}).error).toStartWith('MODELING_COMPILER_NOT_INSTALLED');
  expect(REMESH_SINCE).toBe('1.40.0');expect(versionAtLeast('1.40.0','1.40.0')).toBe(true);expect(versionAtLeast('1.39.12','1.40.0')).toBe(false);expect(versionAtLeast('2.0.0','1.40.0')).toBe(true);expect(versionAtLeast('1.41.0-beta','1.40.0')).toBe(false);
 }finally{await rm(root,{recursive:true,force:true});}
});

test('remesh and compile flags are the producer\'s documented ones; the first named refusal is quoted verbatim',()=>{
 expect(remeshArgs({rig:'R',config:'C',parts:'P',part:'topwear',mesh:'mesh.json',out:'revision'})).toEqual(['remesh','--rig','R','--config','C','--parts','P','--part','topwear','--mesh','mesh.json','--out','revision']);
 expect(compileArgs({rig:'revision/rig.json',motion:'revision/motion.json',out:'build',pageEdges:'free',packShape:'polygon'})).toEqual(['build','--rig','revision/rig.json','--motion','revision/motion.json','--out','build','--profile','rig-play','--pack','--page-edges','free','--pack-shape','polygon']);
 expect(firstRefusal(['[baseline:rig] mesh topwear v=178','  FAIL  REMESH_REQUEST_HELD: rig.json bones — the request changes it','  FAIL  OTHER_CODE: x','refused: 2 problem(s)'])).toBe('FAIL  REMESH_REQUEST_HELD: rig.json bones — the request changes it');
 expect(firstRefusal(['x','refused: 1 problem(s)'])).toBe('refused: 1 problem(s)');expect(firstRefusal(['ok'])).toBeNull();
});

test('a request is {part, regions, configHash} only; the entry replaces that part\'s regions and nothing else; the scratch name has no clock',async()=>{
 const hash='a'.repeat(64);
 expect(parseRebuildRequest({part:'topwear',regions:[bust],configHash:hash},['chest_jiggle'])).toEqual({part:'topwear',regions:[bust],configHash:hash});
 for(const extra of [{out:'/tmp/x'},{config:'../x'},{command:'rm'}])expect(()=>parseRebuildRequest({part:'topwear',regions:[bust],configHash:hash,...extra},null)).toThrow('REBUILD_REQUEST_INVALID');
 expect(()=>parseRebuildRequest({part:'../topwear',regions:[bust],configHash:hash},null)).toThrow('REBUILD_REQUEST_INVALID: part');
 expect(()=>parseRebuildRequest({part:'topwear',regions:[{...bust,bone:'nope'}],configHash:hash},['chest_jiggle'])).toThrow('REBUILD_REGION_BONE_UNKNOWN');
 expect(()=>parseRebuildRequest({part:'topwear',regions:[{...bust,cx:414.001}],configHash:hash},null)).toThrow('off the 1/256 px grid');
 expect(()=>parseRebuildRequest({part:'topwear',regions:[],configHash:hash},null)).toThrow('regions must hold');
 const moved={...bust,cx:424},text=JSON.stringify(config,null,1),entry=JSON.parse(meshEntryText(text,'topwear',[moved]));
 expect(entry).toEqual({...config.meshes.topwear,contour:{...config.meshes.topwear.contour,regions:[moved]}});
 expect(()=>meshEntryText(text,'neck',[moved])).toThrow(RebuildError);expect(()=>meshEntryText(text,'neck',[moved])).toThrow('REBUILD_PART_NOT_CONTOUR');
 const id={sourceHash:'s',configHash:'c',part:'topwear',entry:meshEntryText(text,'topwear',[moved]),producer:'@rig-c/parts@1.42.0',compiler:'rig-c@2.64.1'};
 const first=designationId(id);await Bun.sleep(5);expect(designationId(id)).toBe(first);expect(first).toMatch(/^[a-f0-9]{64}$/);
 expect(designationId({...id,entry:meshEntryText(text,'topwear',[bust])})).not.toBe(first);expect(designationId({...id,producer:'@rig-c/parts@1.43.0'})).not.toBe(first);
});

async function settle(base:string,job:{id:string;status:string}):Promise<RebuildJobView>{let current=job as RebuildJobView;for(let i=0;current.status==='running'&&i<200;i++){await Bun.sleep(25);current=await (await fetch(`${base}/api/rebuild/${current.id}`)).json();}return current;}
const post=(base:string,body:unknown,origin=base)=>fetch(base+'/api/rebuild',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)});

test('bar 1: Apply runs remesh then the compile into <state>/rebuild/<package>/<designation>/, serves the build read-only, reuses an identical designation and replaces the previous one',async()=>{
 const {root,pkg,state,log}=await fixture();await install(root,'1.42.0');process.env.FAKE_LOG=log;
 const p=await loadReview(pkg),before=await treeHash(pkg),server=await startServer(p,{port:0,stateDir:state,cwd:root}),base=`http://127.0.0.1:${server.port}`;
 try{
  const status=await (await fetch(base+'/api/rebuild')).json();
  expect(status).toMatchObject({schema:'rig-review-rebuild-status/1',available:true,reason:null,inputs:{config:'rig/config.json',parts:'rig/out',rig:'rig/out/rig',configHash:await configHash(pkg)},handoff:{how:'discovered',via:'discovery',outside:false,config:{path:'rig/config.json',sha256:await configHash(pkg)}},parts:[{name:'topwear',regions:[bust]}],producer:{package:'@rig-c/parts',version:'1.42.0'},compiler:{package:'rig-c',version:'2.64.1'}});
  const moved={...bust,cx:424},request={part:'topwear',regions:[moved],configHash:status.inputs.configHash};
  const started=await post(base,request);expect(started.status).toBe(202);const job=await settle(base,await started.json());
  expect(job).toMatchObject({schema:'rig-review-rebuild/1',status:'built',reused:false,exitCode:0,producerLine:expect.stringContaining('rig-parts remesh: wrote 3 file(s)'),request:{part:'topwear',regions:[moved]},producer:{version:'1.42.0'}});
  expect(job.lines).toContain('[baseline:rig] stderr line');expect(job.wallMs.remesh).toBeNumber();expect(job.wallMs.compile).toBeNumber();
  const dir=join(state,'rebuild',p.sourceHash,job.id);expect(job.build!.modelUrl).toBe(`/rebuild/${job.id}/skeleton.model.json`);
  expect(await readFile(join(dir,'mesh.json'),'utf8')).toBe(meshEntryText(JSON.stringify(config,null,1),'topwear',[moved]));
  const model=await fetch(base+job.build!.modelUrl);expect(model.status).toBe(200);expect(model.headers.get('content-security-policy')).toContain('sandbox');
  const bytes=await model.text();expect(JSON.parse(bytes).regions).toEqual([moved]);expect(createHash('sha256').update(bytes).digest('hex')).toBe(job.build!.modelHash);
  expect((await fetch(`${base}/rebuild/${job.id}/skeleton.png`)).status).toBe(200);
  for(const path of [`/rebuild/${job.id}/remesh.json`,`/rebuild/${job.id}/..%2Fmesh.json`,`/rebuild/${job.id}/%2E%2E/mesh.json`,`/rebuild/${'0'.repeat(64)}/skeleton.model.json`])expect((await fetch(base+path)).status).toBe(404);
  const calls=(await readFile(log,'utf8')).trim().split('\n');expect(calls.filter(l=>l.startsWith('remesh '))).toHaveLength(1);
  expect(calls.find(l=>l.startsWith('remesh '))).toBe(`remesh --rig ${join(p.root,'rig/out/rig')} --config ${join(p.root,'rig/config.json')} --parts ${join(p.root,'rig/out')} --part topwear --mesh mesh.json --out revision`);
  // The same designation again: the same path, nothing run.
  const again=await (await post(base,request)).json();expect(again).toMatchObject({id:job.id,status:'built',reused:true});
  expect((await readFile(log,'utf8')).trim().split('\n').filter(l=>l.startsWith('remesh '))).toHaveLength(1);
  // A new designation replaces the previous scratch build.
  const next=await settle(base,await (await post(base,{...request,regions:[{...bust,cy:350}]})).json());expect(next.status).toBe('built');expect(next.id).not.toBe(job.id);
  expect(await readdir(join(state,'rebuild',p.sourceHash))).toEqual([next.id]);expect((await fetch(base+job.build!.modelUrl)).status).toBe(404);
  expect(await treeHash(pkg)).toBe(before);
 }finally{delete process.env.FAKE_LOG;await server.stop(true);await rm(root,{recursive:true,force:true});}
});

test('bar 3: no producer installed — the named refusal with the install line, nothing run, nothing written, the package unchanged',async()=>{
 const {root,pkg,state}=await fixture();const p=await loadReview(pkg),before=await treeHash(pkg),server=await startServer(p,{port:0,stateDir:state,cwd:root}),base=`http://127.0.0.1:${server.port}`;
 try{
  const status=await (await fetch(base+'/api/rebuild')).json();expect(status).toMatchObject({available:false,reason:MODELING_PRODUCER_NOT_INSTALLED,producer:null});
  const response=await post(base,{part:'topwear',regions:[bust],configHash:await configHash(pkg)});expect(response.status).toBe(200);
  expect(await response.json()).toEqual({status:'refused',error:MODELING_PRODUCER_NOT_INSTALLED,producerLine:MODELING_PRODUCER_NOT_INSTALLED});
  expect(await Bun.file(join(state,'rebuild')).exists()).toBe(false);expect(await readdir(root)).toEqual(['pkg']);expect(await treeHash(pkg)).toBe(before);
  await install(root,'1.39.0');expect((await (await post(base,{part:'topwear',regions:[bust],configHash:await configHash(pkg)})).json()).error).toStartWith('MODELING_PRODUCER_TOO_OLD 1.39.0 1.40.0');
 }finally{await server.stop(true);await rm(root,{recursive:true,force:true});}
});

test('bar 4: a producer refusal comes back as its line verbatim and serves no build; mutations stay same-origin, typed and bounded',async()=>{
 const {root,pkg,state}=await fixture();await install(root,'1.42.0');
 const text=JSON.stringify({...config,meshes:{...config.meshes,refuse:config.meshes.topwear}},null,1);await writeFile(join(pkg,'rig/config.json'),text);
 const p=await loadReview(pkg),before=await treeHash(pkg),server=await startServer(p,{port:0,stateDir:state,cwd:root}),base=`http://127.0.0.1:${server.port}`;
 try{
  const hash=await configHash(pkg),job=await settle(base,await (await post(base,{part:'refuse',regions:[bust],configHash:hash})).json());
  expect(job).toMatchObject({status:'refused',exitCode:1,producerLine:REFUSAL.trim(),build:null});
  expect(outcomeLine(job)).toEqual({text:REFUSAL.trim(),error:true});
  expect((await fetch(`${base}/rebuild/${job.id}/skeleton.model.json`)).status).toBe(404);
  expect(await Bun.file(join(state,'rebuild',p.sourceHash,job.id,'mesh.json')).exists()).toBe(false);
  expect((await post(base,{part:'topwear',regions:[bust],configHash:hash},'http://evil.test')).status).toBe(403);
  expect((await post(base,{part:'topwear',regions:[bust],configHash:hash,out:'/tmp'})).status).toBe(400);
  expect((await post(base,{part:'topwear',regions:[{...bust,name:'x'.repeat(70*1024)}],configHash:hash})).status).toBe(400);
  // A valid request padded past 64 KiB with JSON whitespace: refused by its size alone, nothing run.
  const padded=await fetch(base+'/api/rebuild',{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify({part:'topwear',regions:[bust],configHash:hash})+' '.repeat(65*1024)});
  expect(padded.status).toBe(400);expect(await padded.json()).toEqual({error:'REBUILD_BODY_LIMIT: maximum 64 KiB'});
  expect(await (await post(base,{part:'topwear',regions:[bust],configHash:'b'.repeat(64)})).json()).toMatchObject({status:'refused',error:expect.stringMatching(/^REBUILD_CONFIG_STALE/)});
  expect(await treeHash(pkg)).toBe(before);
 }finally{await server.stop(true);await rm(root,{recursive:true,force:true});}
});

test('the producer beside the package wins over one beside review\'s working directory',async()=>{
 const {root,pkg,state}=await fixture(),elsewhere=join(root,'elsewhere');await install(root,'1.42.0');await install(elsewhere,'1.39.0');
 const p=await loadReview(pkg),server=await startServer(p,{port:0,stateDir:state,cwd:elsewhere}),base=`http://127.0.0.1:${server.port}`;
 try{expect(await (await fetch(base+'/api/rebuild')).json()).toMatchObject({available:true,producer:{version:'1.42.0'}});}
 finally{await server.stop(true);await rm(root,{recursive:true,force:true});}
});

test('the managed front passes the rebuild routes for a single review only',()=>{
 const id='c'.repeat(64);
 expect(frontRoute('single','GET','/api/rebuild')).toMatchObject({mutation:false});expect(frontRoute('single','POST','/api/rebuild')).toMatchObject({mutation:true,limit:65536});
 expect(frontRoute('single','GET',`/api/rebuild/${id}`)).toMatchObject({mutation:false});expect(frontRoute('single','GET',`/rebuild/${id}/skeleton.model.json`)).toMatchObject({mutation:false});
 expect(frontRoute('single','POST',`/api/rebuild/${id}`)).toBeNull();expect(frontRoute('single','GET','/rebuild/x/skeleton.png')).toBeNull();expect(frontRoute('compare','POST','/api/rebuild')).toBeNull();
});

test('the page turns rows into region entries, starts an untouched editor from the config and streams each line once',async()=>{
 const values:Record<string,ChestFieldValue>={};const read=(id:string)=>values[id];
 const seed=seedFields({parts:[{name:'topwear',regions:[bust]}],contour:{topwear:config.meshes.topwear}},read)!;
 expect(seed).toEqual({[chestRowId(0,'name')]:'bust',[chestRowId(0,'bone')]:'chest_jiggle',[chestRowId(0,'cx')]:'414',[chestRowId(0,'cy')]:'342',[chestRowId(0,'ax')]:'50',[chestRowId(0,'ay')]:'50',[chestRowId(0,'spacing')]:'13',[chestRowId(0,'band')]:'30','chest-tolerance':'2','chest-margin':'2','chest-spacing':'28','chest-max-edge':'45','chest-stray':'300','chest-bridges':'true','chest-r':'15','chest-segments':'[["chest",[416,230],[416,600]]]'});
 for(const [id,value] of Object.entries(seed))values[id]={value};
 expect(seedFields({parts:[{name:'topwear',regions:[bust]}],contour:{topwear:config.meshes.topwear}},read)).toBeNull();
 values[chestRowId(0,'cx')]={value:'424'};
 expect(designatedRegions(read)).toEqual({regions:[{...bust,cx:424}]});
 values[chestRowId(0,'ay')]={value:'40'};const polygon=designatedRegions(read) as {regions:{shape:string;points:unknown[]}[]};expect(polygon.regions[0]!.shape).toBe('polygon');expect(polygon.regions[0]!.points).toHaveLength(32);
 values[chestRowId(0,'ay')]={value:'50'};values[chestRowId(0,'name')]={value:''};expect(designatedRegions(read)).toEqual({error:'REBUILD_REGION_INCOMPLETE: row 1 name'});
 expect(pickPart({parts:[{name:'topwear',regions:[bust]},{name:'skirt',regions:[]}]},[bust])).toBe('topwear');expect(pickPart({parts:[{name:'a',regions:[]},{name:'b',regions:[]}]},[bust])).toBeNull();
 const job=(status:RebuildJobView['status'],lines:string[]):RebuildJobView=>({id:'d'.repeat(64),status,reused:false,lines,producerLine:status==='built'?'wrote':null,exitCode:status==='running'?null:0,wallMs:{remesh:79605,compile:1611},build:status==='built'?{modelUrl:'/m',modelHash:'e'.repeat(64),files:{}}:null,request:{part:'topwear',regions:[bust],configHash:'f'.repeat(64),entrySha256:'0'.repeat(64)},producer:{package:'@rig-c/parts',version:'1.42.0'},compiler:{package:'rig-c',version:'2.64.1'}});
 const polls=[job('running',['a','b']),job('built',['a','b','c'])],seen:[string,number][]=[];
 const result=await runRebuild({part:'topwear',regions:[bust],configHash:'f'.repeat(64)},{post:async()=>job('running',['a']),get:async()=>polls.shift()!,onLine:(line,i)=>seen.push([line,i]),sleep:async()=>{}});
 expect(seen).toEqual([['a',0],['b',1],['c',2]]);expect(result.status).toBe('built');
 expect(outcomeLine(result)).toEqual({text:'Applied topwear with @rig-c/parts 1.42.0 · remesh 79.6 s + compile 1.6 s · Reset returns to the inspected build',error:false});
 expect(appliedRecord(result as RebuildJobView)).toEqual({schema:'rig-review-applied/1',buildId:'d'.repeat(64),part:'topwear',regions:[bust],configHash:'f'.repeat(64),entrySha256:'0'.repeat(64),producer:{package:'@rig-c/parts',version:'1.42.0'},compiler:{package:'rig-c',version:'2.64.1'},line:'wrote',modelHash:'e'.repeat(64)});
 const refusal={status:'refused' as const,error:MODELING_PRODUCER_NOT_INSTALLED,producerLine:MODELING_PRODUCER_NOT_INSTALLED};
 expect(await runRebuild({part:'topwear',regions:[bust],configHash:'f'.repeat(64)},{post:async()=>refusal,get:async()=>{throw new Error('no poll');},onLine:()=>{throw new Error('no line');},sleep:async()=>{}})).toEqual(refusal);
});

import {meshPatchOps,setEntryValue,type MeshEntry} from '../src/mesh-entry.ts';
test('#106: the status lists every meshes entry as written; a Mesh panel patch remeshes one part and the job carries remesh.json\'s counts',async()=>{
 const {root,pkg,state,log}=await fixture();await install(root,'1.42.0');process.env.FAKE_LOG=log;
 const p=await loadReview(pkg),before=await treeHash(pkg),server=await startServer(p,{port:0,stateDir:state,cwd:root}),base=`http://127.0.0.1:${server.port}`;
 try{
  const status=await (await fetch(base+'/api/rebuild')).json();
  expect(status.meshes).toEqual(config.meshes);
  const entry=setEntryValue(config.meshes.topwear as unknown as MeshEntry,['contour','spacing'],20);
  const patch={schema:'rig-review-config-patch/1',config_sha256:status.inputs.configHash,ops:meshPatchOps('topwear',entry),producer:{name:'@rig-c/parts',version:'1.42.0'},op:{cmd:'remesh',args:['--part','topwear']}};
  const started=await post(base,{patch});expect(started.status).toBe(202);
  const job=await settle(base,await started.json()) as unknown as {status:string;id:string;remesh:unknown;request:{patch:{ops:unknown[]}};lines:string[]};
  expect(job.status).toBe('built');expect(job.request.patch.ops).toHaveLength(1);
  expect(job.remesh).toEqual({part:'topwear',before:{vertices:178,triangles:296,hull:58},after:{vertices:181,triangles:302,hull:58},modelTriangles:null});
  expect(job.lines).toContain('review: remesh.json topwear: v 178 t 296 → v 181 t 302');
  const remeshCall=(await readFile(log,'utf8')).trim().split('\n').find(l=>l.startsWith('remesh '))!;expect(remeshCall).toContain('--part topwear --mesh mesh.json --out rig');
  expect(await treeHash(pkg)).toBe(before);
 }finally{delete process.env.FAKE_LOG;await server.stop(true);await rm(root,{recursive:true,force:true});}
});

test('#185: a full/head run an alternate names outside the declared runs is hashed into the build inputs',async()=>{
 const root=await realpath(await mkdtemp(join(tmpdir(),'review-named-dir-')));
 try{
  await mkdir(join(root,'runs','full'),{recursive:true});await mkdir(join(root,'alt','full','sub'),{recursive:true});
  await writeFile(join(root,'config.json'),'{}');await writeFile(join(root,'source.png'),'src');await writeFile(join(root,'runs','full','a.png'),'a');
  await writeFile(join(root,'alt','full','arm.png'),'arm-1');await writeFile(join(root,'alt','full','sub','hand.png'),'hand-1');
  const record={schema:'rig-review-handoff/1',how:'declared',via:'open --config',outside:false,config:{path:'config.json',sha256:'c'},parts:null,rig:null,source:{path:'source.png',sha256:'s'},full:'runs/full',head:null,files:[],missing:[]};
  const handoff={record,config:join(root,'config.json'),parts:null,rig:null,root,source:join(root,'source.png'),full:join(root,'runs','full'),head:null} as unknown as Parameters<typeof buildPlan>[0];
  const patched={assemble:{alternates:[{name:'alt',full:'alt/full'}]}};
  const show=(abs:string)=>relative(root,abs);
  const first=await buildPlan(handoff,patched,show);
  expect(first.inputs.named.map(n=>[n.field,n.path])).toEqual([['assemble.alternates[0].full','alt/full']]);
  // Same contents: the same inputs; a changed image (nested too) is a different build.
  expect((await buildPlan(handoff,patched,show)).inputsHash).toBe(first.inputsHash);
  await writeFile(join(root,'alt','full','sub','hand.png'),'hand-2');
  const second=await buildPlan(handoff,patched,show);
  expect(second.inputsHash).not.toBe(first.inputsHash);
  await writeFile(join(root,'alt','full','arm.png'),'arm-2');
  expect((await buildPlan(handoff,patched,show)).inputsHash).not.toBe(second.inputsHash);
  // The directory's digest is recorded in place of null.
  expect(second.inputs.named[0]!.sha256).toMatch(/^[0-9a-f]{64}$/);
 }finally{await rm(root,{recursive:true,force:true});}
});

test('patch producer receives the exact bound scratch requirements and its seal refuses tampering',async()=>{
 const {root,pkg,state}=await fixture();
 const configPath=join(pkg,'rig/config.json'), requirementsPath=join(pkg,'rig','requirements.json');
 const digest=(bytes:string|Uint8Array)=>createHash('sha256').update(bytes).digest('hex');
 const requirementBytes='{"spec":"spine-parts-requirements/1","fps":12,"requirements":[]}\n';
 const authored={...config,requirements:'requirements.json',motion:{animations_from:'clips.json'},generation:{control:{skeleton:'stand_sides'}},constraints:[{name:'base'}]};
 const configBytes=JSON.stringify(authored);
 let server:Awaited<ReturnType<typeof startServer>>|undefined;
 try{
  await install(root,'2.16.0');
  const bin=join(root,'node_modules/@rig-c/parts/bin/rig-parts.cjs');
  await writeFile(bin,fakeParts.replace("if(a[0]==='rig'){",`if(a[0]==='check'){
const failed=fs.existsSync('config.json')&&JSON.parse(fs.readFileSync('config.json','utf8')).constraints[0].name==='check-fails';
const out=f('--out');fs.mkdirSync(out,{recursive:true});
const status=failed?'FAIL':'PASS';
fs.writeFileSync(path.join(out,'check.json'),JSON.stringify({PASS:!failed,gate_spine_html_green:true,
  BREATH_VISIBLE:{status},BLINK_NO_HOLE:{status:'SKIP'},PART_SUPPORT_REPORT:{status:'UNCLASSIFIED'}}));
console.log('check: '+status+' — exact producer summary');
process.exit(failed?1:0);
}
if(a[0]==='rig'&&!path.isAbsolute(f('--config'))){
const configFile=f('--config'),config=JSON.parse(fs.readFileSync(configFile,'utf8'));
const file=path.resolve(path.dirname(configFile),config.requirements);
if(!config.requirements.startsWith('config-inputs/')||fs.readFileSync(file,'utf8')!==${JSON.stringify(requirementBytes)})throw Error('FAKE_REQUIREMENTS_RELOCATION');
if(config.generation.control.skeleton!=='stand_sides'||!path.isAbsolute(config.motion.animations_from))throw Error('FAKE_EXISTING_INPUT_RELOCATION');
}
if(a[0]==='rig'){`));
  await writeFile(join(pkg,'rig/out/rig/rig.json'),JSON.stringify({mesh:{contour:{regions:[]}}}));
  await writeFile(configPath,configBytes);
  await writeFile(requirementsPath,requirementBytes);
  await writeFile(join(pkg,'rig/clips.json'),'{}');
  const p=await loadReview(pkg),before=await treeHash(pkg);
  const inputs=await producerInputs(p.handoff,p.handoffReason);
  expect(inputs.requirements).toEqual({source:await realpath(requirementsPath),sha256:digest(requirementBytes)});
  const unbound={...p.handoff!,record:{...p.handoff!.record,files:p.handoff!.record.files.filter(file=>file.path!=='rig/requirements.json')}};
  await expect(producerInputs(unbound,null)).rejects.toThrow('config.requirements has no bound handoff hash');

  server=await startServer(p,{port:0,stateDir:state,cwd:root});
  const base='http://127.0.0.1:'+server.port;
  const patch={schema:'rig-review-config-patch/1',config_sha256:digest(configBytes),ops:[{op:'replace',path:'/constraints/0/name',value:'changed'}],producer:{name:'@rig-c/parts',version:'2.16.0'},op:{cmd:'rig',args:[]}};
  const response=await post(base,{patch});
  expect(response.status).toBe(202);
  const job=await settle(base,await response.json()) as unknown as PatchJobView;
  expect(job).toMatchObject({status:'built',op:'rig'});
  const directCheck={schema:'rig-review-check-summary/1',source:'check',pass:true,exitCode:0,gate:true,
    line:'check: PASS — exact producer summary',bars:{BREATH_VISIBLE:'PASS',BLINK_NO_HOLE:'SKIP',PART_SUPPORT_REPORT:'UNCLASSIFIED'}} as const;
  expect(job.check).toEqual(directCheck);
  expect(job.stageInputHash).toMatch(/^[a-f0-9]{64}$/);
  const dir=rebuildDir(state,p.sourceHash,job.id);
  const scratchConfig=JSON.parse(await readFile(join(dir,'config.json'),'utf8'));
  const relativeRequirement='config-inputs/requirements-'+digest(requirementBytes)+'.json';
  expect(scratchConfig.requirements).toBe(relativeRequirement);
  const scratchPath=join(dir,relativeRequirement);
  expect(await readFile(scratchPath,'utf8')).toBe(requirementBytes);
  const rebuilds=createRebuilds(p,{stateDir:state,starts:[root],unchanged:()=>assertReviewUnchanged(p),bones:p.feedbackCatalog.bones});
  const record=JSON.parse(JSON.stringify(patchAppliedRecord(job)));
  const seal=JSON.parse(await readFile(join(state,'applied-evidence',p.sourceHash,job.id+'.json'),'utf8'));
  expect(seal.body.record).toEqual(record);
  expect(seal.body.check).toEqual(directCheck);
  expect(seal.body.inputHash).toBe(record.stageInputHash);
  expect((await rebuilds.correctionEvidence(record))?.modelSha256).toBe(record.modelHash);
  await writeFile(scratchPath,requirementBytes+' ');
  await expect(rebuilds.correctionEvidence(record)).rejects.toThrow('CORRECTION_RESULT_STALE');
  await writeFile(scratchPath,requirementBytes);
  expect(digest(await readFile(scratchPath))).toBe(digest(requirementBytes));
  expect((await rebuilds.correctionEvidence(record))?.modelSha256).toBe(record.modelHash);
  const failedPatch={...patch,ops:[{...patch.ops[0]!,value:'check-fails'}]};
  const failedResponse=await post(base,{patch:failedPatch});
  expect(failedResponse.status).toBe(202);
  const failed=await settle(base,await failedResponse.json()) as unknown as PatchJobView;
  const failedCheck={...directCheck,pass:false,exitCode:1,line:'check: FAIL — exact producer summary',
    bars:{...directCheck.bars,BREATH_VISIBLE:'FAIL'}};
  expect(failed.status).toBe('built');
  expect(failed.check).toEqual(failedCheck);
  const failedSeal=JSON.parse(await readFile(join(state,'applied-evidence',p.sourceHash,failed.id+'.json'),'utf8'));
  expect(failedSeal.body.check).toEqual(failedCheck);
  expect(failedSeal.body.record.check).toEqual(failedCheck);
  expect(JSON.parse(await readFile(join(state,'applied-evidence',p.sourceHash,job.id+'.json'),'utf8'))).toEqual(seal);
  expect(await treeHash(pkg)).toBe(before);
  await rm(requirementsPath);
  await expect(producerInputs(p.handoff,p.handoffReason)).rejects.toThrow('REBUILD_REQUIREMENTS_UNAVAILABLE');
  await writeFile(requirementsPath,requirementBytes);
  expect(await treeHash(pkg)).toBe(before);
 }finally{server?.stop(true);await rm(root,{recursive:true,force:true});}
});

test('#562C recorded draft adapter starts zero producer jobs on describe, validates full inventories, runs Stage 1 remesh/delta with check gate, refuses unsupported ops, and preserves source bytes',async()=>{
 const {spyOn}=await import('bun:test');
 const {existsSync}=await import('node:fs');
 const {symlink}=await import('node:fs/promises');
 const {joinedVerdictFixture}=await import('./helpers/joined-verdict-fixture.ts');
 const {stagePartsRoutes}=await import('../src/stage-parts.ts');
 const root=await realpath(await mkdtemp(join(tmpdir(),'review-draft-rebuild-')));
 const projectRoot=join(root,'project');
 const state=join(root,'external-state');
 try{
  const f=await joinedVerdictFixture(projectRoot,'1-parts-verdict');
  await install(root,'1.49.0');
  const bin=join(root,'node_modules/@rig-c/parts/bin/rig-parts.cjs');
  const rigcBin=join(root,'node_modules/rig-c/bin/rigc.cjs');
  const baseRigText=await readFile(f.draft.rig,'utf8');
  const baseReportText=await readFile(f.draft.meshReport,'utf8');
  const baseModelText=await readFile(f.draft.model,'utf8');

  // Stand-in producer that produces valid revision hash rows in remesh.json and matching geometry for stagePartsRoutes.
  await writeFile(bin,`const fs=require('fs'),path=require('path'),crypto=require('crypto');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const a=process.argv.slice(2),f=n=>a[a.indexOf(n)+1];
if(a[0]==='remesh'){
 const out=f('--out'),part=f('--part'),inRig=f('--rig');
 fs.mkdirSync(path.join(out,'images'),{recursive:true});
 const imgBytes=fs.readFileSync(path.join(inRig,'images','torso.png'));
 fs.writeFileSync(path.join(out,'images','torso.png'),imgBytes);
 const rig=JSON.parse(${JSON.stringify(baseRigText)});
 const reports=JSON.parse(${JSON.stringify(baseReportText)});
 const isDelta=a.includes('--delta');
 const cut=isDelta?12:6;
 rig.skins.default.torso.torso.triangles.splice(-cut);
 const triCount=rig.skins.default.torso.torso.triangles.length/3;
 reports[0].triangles=triCount;
 const rigBytes=JSON.stringify(rig),motionBytes='{}',reportBytes=JSON.stringify(reports);
 fs.writeFileSync(path.join(out,'rig.json'),rigBytes);
 fs.writeFileSync(path.join(out,'motion.json'),motionBytes);
 fs.writeFileSync(path.join(out,'mesh_report.json'),reportBytes);
 const failCheck=process.env.FAKE_CHECK_FAIL==='1';
 const remeshDoc={
  spec:'rig-parts-remesh/1',
  request:{part,page_edges:'free',pack_shape:'polygon'},
  target:{before:{vertices:30,triangles:40,hull:16},after:{vertices:30,triangles:triCount,hull:16}},
  ...(failCheck?{}:{
   check:{
    revision:{
     pass:true,
     line:'check: PASS — 2 bar(s) met',
     status:{gate:'PASS',BREATH_VISIBLE:'PASS',PART_SUPPORT_REPORT:'PASS'},
    },
   },
   revision:[
    {path:'images/torso.png',bytes:imgBytes.length,sha256:sha(imgBytes)},
    {path:'rig.json',bytes:Buffer.byteLength(rigBytes),sha256:sha(rigBytes)},
    {path:'motion.json',bytes:Buffer.byteLength(motionBytes),sha256:sha(motionBytes)},
    {path:'mesh_report.json',bytes:Buffer.byteLength(reportBytes),sha256:sha(reportBytes)},
   ],
  }),
 };
 fs.writeFileSync(path.join(out,'remesh.json'),JSON.stringify(remeshDoc));
 console.log('rig-parts remesh: wrote 3 file(s) under '+out);
 process.exit(0);
}
if(a[0]==='check'){
 const out=f('--out');fs.mkdirSync(out,{recursive:true});
 fs.writeFileSync(path.join(out,'check.json'),JSON.stringify({PASS:false,gate_spine_html_green:false,BREATH_VISIBLE:{status:'FAIL'}}));
 console.log('check: FAIL — 1 bar(s) not met');
 process.exit(1);
}
process.exit(1);
`);
  await writeFile(rigcBin,`const fs=require('fs'),path=require('path');
const a=process.argv.slice(2),f=n=>a[a.indexOf(n)+1];
const out=f('--out'),rig=JSON.parse(fs.readFileSync(f('--rig'),'utf8'));
fs.mkdirSync(out,{recursive:true});
const model=JSON.parse(${JSON.stringify(baseModelText)});
model.skins[0].attachments.torso.torso.triangles=rig.skins.default.torso.torso.triangles;
model.pages=[{name:'skeleton.png'}];
fs.writeFileSync(path.join(out,'skeleton.model.json'),JSON.stringify(model));
fs.writeFileSync(path.join(out,'skeleton.png'),'png');
console.log('rigc: wrote '+path.join(out,'skeleton.model.json'));
`);

  const {draftRebuildOption,draftProducerInputs}=await import('../src/rebuild.ts');
  const draftOpt=draftRebuildOption(f.joined)!;
  const parsedDraftInputs=await draftProducerInputs(draftOpt);
  expect(parsedDraftInputs.handoff).toBeNull();
  let stageDraftUnchangedCount=0;
  let onSecondStageDraftUnchanged:(()=>Promise<void>)|null=null;
  const rebuilds=createRebuilds(f.p,{
   stateDir:state,
   starts:[root],
   unchanged:async()=>{
    await assertReviewUnchanged(f.p);
    if(onSecondStageDraftUnchanged){
     stageDraftUnchangedCount++;
     if(stageDraftUnchangedCount===2){
      const hook=onSecondStageDraftUnchanged;
      onSecondStageDraftUnchanged=null;
      await hook();
     }
    }
   },
   bones:null,
   draft:draftOpt,
  });

  // 1. Metadata open (`describe()`) starts zero producer jobs / subprocesses and exposes separate input/out layout.
  const spawnSpy=spyOn(Bun,'spawn');
  const spawnSyncSpy=spyOn(Bun,'spawnSync');
  let status:any;
  try{
   status=await rebuilds.describe();
   expect(spawnSpy).not.toHaveBeenCalled();
   expect(spawnSyncSpy).not.toHaveBeenCalled();
  }finally{
   spawnSpy.mockRestore();
   spawnSyncSpy.mockRestore();
  }
  expect(status.available).toBe(false);
  expect(status.reason).toBe('REBUILD_INPUTS_UNAVAILABLE: the config states no contour mesh');
  expect(status.handoff).toBeNull();
  expect(status.baseline).toBeNull();
  expect(status.inspectedCheck).toBeNull();
  expect(status.meshes?.torso).toBeDefined();
  expect(status.draft).toMatchObject({
   id:'chain',
   kind:'draft-rig',
   editable:true,
   producer:f.draft.record.producer,
   config:f.draft.record.config,
  });
  expect(status.inputs).toEqual({
   config:'derived/drafts/chain/config.json',
   parts:'derived/drafts/chain/input',
   rig:'derived/drafts/chain/out',
   configHash:f.draft.record.config.sha256,
  });
  expect(status.producer).toEqual({package:'@rig-c/parts',version:'1.49.0'});
  expect(status.compiler).toEqual({package:'rig-c',version:'2.64.1'});

  const waitJob=async(mgr:typeof rebuilds,id:string)=>{
   let job=mgr.read(id) as any;
   for(let i=0;job.status==='running'&&i<200;i++){
    await Bun.sleep(20);
    job=mgr.read(id);
   }
   return job;
  };

  // 2. Unsupported operations on a Stage 1 draft refuse by name (`STAGE_DRAFT_OPERATION`) before running anything.
  const basePatch={
   schema:'rig-review-config-patch/1',
   config_sha256:status.inputs.configHash,
   ops:[{op:'add',path:'/meshes/torso/density',value:16}],
   producer:{name:'@rig-c/parts',version:'1.49.0'},
   op:{cmd:'rig',args:[]},
  };
  await expect(rebuilds.start({patch:basePatch})).rejects.toThrow('STAGE_DRAFT_OPERATION');
  await expect(rebuilds.start({animation:{
   configHash:status.inputs.configHash,
   animationsFromHash:'a'.repeat(64),
   ops:[{op:'set',animation:'idle',track:'bones',target:'root',channel:'rotate',time:0,value:0}],
  }})).rejects.toThrow('STAGE_DRAFT_OPERATION');
  await expect(rebuilds.start({retarget:{}})).rejects.toThrow('STAGE_DRAFT_OPERATION');

  // 3. Remesh `ConfigPatch` Apply (`op.cmd === 'remesh'`) and Edit Mesh `DeltaRequest` (`remesh --delta`) on non-contour draft.
  const remeshPatch={...basePatch,op:{cmd:'remesh',args:['--part','torso']}};
  const startedPatch=await rebuilds.start({patch:remeshPatch});
  expect(startedPatch.status).toBe(202);
  const patchJob=await waitJob(rebuilds,(startedPatch.body as {id:string}).id);
  expect(patchJob.status).toBe('built');
  expect(patchJob.check?.pass).toBe(true);
  expect((await rebuilds.stageDraft(patchJob.id)).id).toBe(patchJob.id);

  // Connect to stagePartsRoutes and verify end-to-end Stage 1 scratch display + Reset.
  const stageRoute=stagePartsRoutes({single:f.p},undefined,id=>rebuilds.stageDraft(id),{
   joined:f.joined,
   viewOnly:false,
  });
  const stageScratch=await (await stageRoute(new Request('http://127.0.0.1/api/stage-parts',{headers:{'X-Review-Stage-Build':patchJob.id}})))!.json();
  expect(stageScratch.draft.buildId).toBe(patchJob.id);
  expect(stageScratch.draft.mappings[0].triangles).toBe(38);
  expect(stageScratch.items.find((i:any)=>i.name==='torso').mesh.triangles.length/3).toBe(38);

  const deltaReq={
   part:'torso',
   configHash:status.inputs.configHash,
   delta:{
    schema:'rig-review-mesh-edit/1',
    slot:'torso',
    skin:'default',
    attachment:'torso',
    source:{vertexCount:30,triangleCount:40,hullLength:16,hash:'f'.repeat(64)},
    units:'setup',
    basis:'setup',
    preview:'preview',
    ops:[{op:'move',v:0,from:[10,10],to:[12,12]}],
   },
  };
  const startedDelta=await rebuilds.start(deltaReq);
  expect(startedDelta.status).toBe(202);
  const deltaJob=await waitJob(rebuilds,(startedDelta.body as {id:string}).id);
  expect(deltaJob.status).toBe('built');
  await expect(rebuilds.stageDraft(patchJob.id)).rejects.toThrow('STAGE_DRAFT_STALE');
  const stageDelta=await (await stageRoute(new Request('http://127.0.0.1/api/stage-parts',{headers:{'X-Review-Stage-Build':deltaJob.id}})))!.json();
  expect(stageDelta.draft.buildId).toBe(deltaJob.id);
  expect(stageDelta.draft.mappings[0].triangles).toBe(36);

  // 4. Undo restores the kept predecessor (`patchJob`), and mid-read new-Apply/busy or Reset/Undo during `stageDraft` refuses with `STAGE_DRAFT_STALE`.
  const undone1=await rebuilds.undo({from:deltaJob.id});
  expect((undone1.body as {status:string}).status).toBe('built');
  expect((await rebuilds.stageDraft(patchJob.id)).id).toBe(patchJob.id);
  await expect(rebuilds.stageDraft(deltaJob.id)).rejects.toThrow('STAGE_DRAFT_STALE');

  let busyStarted:{status:number;body:unknown}|null=null;
  stageDraftUnchangedCount=0;
  onSecondStageDraftUnchanged=async()=>{
   busyStarted=await rebuilds.start(deltaReq);
   expect(busyStarted.status).toBe(202);
   expect((busyStarted.body as {status:string}).status).toBe('running');
   expect(rebuilds.busy()).toBe(true);
   expect(rebuilds.running()).toBe(deltaJob.id);
   expect(rebuilds.latest()?.id).toBe(patchJob.id);
  };
  try{
   await expect(rebuilds.stageDraft(patchJob.id)).rejects.toThrow('STAGE_DRAFT_STALE');
  }finally{
   onSecondStageDraftUnchanged=null;
   const started=busyStarted as {status:number;body:{id:string}}|null;
   if(started){
    const rebuiltDelta=await waitJob(rebuilds,started.body.id);
    expect(rebuiltDelta.status).toBe('built');
   }
  }
  await rebuilds.undo({from:deltaJob.id});
  expect((await rebuilds.stageDraft(patchJob.id)).id).toBe(patchJob.id);

  let undone2:{status:number;body:unknown}|null=null;
  stageDraftUnchangedCount=0;
  onSecondStageDraftUnchanged=async()=>{
   undone2=await rebuilds.undo({from:patchJob.id});
   expect((undone2.body as {status:string}).status).toBe('inspected');
   expect(rebuilds.latest()).toBeNull();
   expect(rebuilds.busy()).toBe(false);
  };
  try{
   await expect(rebuilds.stageDraft(patchJob.id)).rejects.toThrow('STAGE_DRAFT_STALE');
  }finally{
   onSecondStageDraftUnchanged=null;
  }
  const undoneResult=undone2 as {status:number;body:{status:string}}|null;
  expect(undoneResult?.body.status).toBe('inspected');
  await expect(rebuilds.stageDraft(patchJob.id)).rejects.toThrow('STAGE_DRAFT_STALE');

  // 5. Scratch check gate: a build with a failing check (`pass: false`) is refused by `stageDraft` with `STAGE_DRAFT_UNCHECKED`.
  process.env.FAKE_CHECK_FAIL='1';
  try{
   const uncheckedPatch={...remeshPatch,ops:[{op:'add',path:'/meshes/torso/density',value:20}]};
   const uncheckedStart=await rebuilds.start({patch:uncheckedPatch});
   const uncheckedJob=await waitJob(rebuilds,(uncheckedStart.body as {id:string}).id);
   expect(uncheckedJob.status).toBe('built');
   expect(uncheckedJob.check?.pass).toBe(false);
   await expect(rebuilds.stageDraft(uncheckedJob.id)).rejects.toThrow('STAGE_DRAFT_UNCHECKED');
   await rebuilds.undo({from:uncheckedJob.id});
  }finally{
   delete process.env.FAKE_CHECK_FAIL;
  }

  // 6. Source & dependency tampering before launch refuses with `REBUILD_INPUTS_CHANGED` or `REBUILD_REQUIREMENTS_UNAVAILABLE`.
  for(const rel of [
   'project.json',
   'derived/drafts/chain/config.json',
   'derived/drafts/chain/interview-requirements.json',
   'derived/drafts/chain/input/parts/torso.png',
   'derived/drafts/chain/out/rig.json',
  ]){
   const target=join(projectRoot,rel),beforeBytes=await readFile(target);
   try{
    await writeFile(target,Buffer.concat([beforeBytes,Buffer.from(' ')]));
    await expect(rebuilds.start({patch:remeshPatch})).rejects.toThrow('REBUILD_INPUTS_CHANGED');
   }finally{await writeFile(target,beforeBytes);}
  }
  const reqFile=join(projectRoot,'derived/drafts/chain/interview-requirements.json'),reqBytes=await readFile(reqFile);
  try{
   await rm(reqFile);
   await expect(rebuilds.start({patch:remeshPatch})).rejects.toThrow('REBUILD_REQUIREMENTS_UNAVAILABLE');
  }finally{await writeFile(reqFile,reqBytes);}

  // 7. Locked / inspection-only draft (`editable: false`) reports `PARTS_VERDICT_READ_ONLY` and refuses Apply.
  const lockedRebuilds=createRebuilds(f.p,{
   stateDir:state,
   starts:[root],
   unchanged:()=>assertReviewUnchanged(f.p),
   bones:null,
   draft:{...draftOpt,source:{...f.draft,editable:false}},
  });
  const lockedStatus=await lockedRebuilds.describe();
  expect(lockedStatus.available).toBe(false);
  expect(lockedStatus.reason).toStartWith('PARTS_VERDICT_READ_ONLY');
  await expect(lockedRebuilds.start({patch:remeshPatch})).rejects.toThrow('PARTS_VERDICT_READ_ONLY');

  // 7b. State directory inside designated Create project (outside selected draft folder), via symlink alias, or inside package/build root refuses with `REBUILD_STATE_INSIDE_PACKAGE` before state creation or producer launch.
  const insideProjectState=join(projectRoot,'review-state');
  const aliasToProject=join(root,'project-alias');
  await symlink(projectRoot,aliasToProject);
  const aliasProjectState=join(aliasToProject,'review-state-via-alias');
  const insideBuildRootState=join(projectRoot,'derived/drafts/chain/out/in-build-state');
  for(const badStateDir of [insideProjectState,aliasProjectState,insideBuildRootState]){
   const badRebuilds=createRebuilds(f.p,{
    stateDir:badStateDir,
    starts:[root],
    unchanged:()=>assertReviewUnchanged(f.p),
    bones:null,
    draft:draftOpt,
   });
   const badSpawnSpy=spyOn(Bun,'spawn');
   const badSpawnSyncSpy=spyOn(Bun,'spawnSync');
   try{
    await expect(badRebuilds.start({patch:remeshPatch})).rejects.toThrow('REBUILD_STATE_INSIDE_PACKAGE');
    await expect(badRebuilds.start(deltaReq)).rejects.toThrow('REBUILD_STATE_INSIDE_PACKAGE');
    expect(badSpawnSpy).not.toHaveBeenCalled();
    expect(badSpawnSyncSpy).not.toHaveBeenCalled();
   }finally{
    badSpawnSpy.mockRestore();
    badSpawnSyncSpy.mockRestore();
   }
  }
  expect(existsSync(insideProjectState)).toBe(false);
  expect(existsSync(join(projectRoot,'review-state-via-alias'))).toBe(false);
  expect(existsSync(insideBuildRootState)).toBe(false);

  await f.assertFixture();

  // 8. Contour-enabled Stage 1 sub-fixture: `describe().available === true`, Chest regions (`start(regionReq)`), and evicted predecessor undo (`UNDO_PREDECESSOR_CHANGED`).
  const contourRoot=join(root,'contour-project');
  await joinedVerdictFixture(contourRoot,'1-parts-verdict');
  const contourCfgPath=join(contourRoot,'derived/drafts/chain/config.json');
  const contourCfgDoc=JSON.parse(await readFile(contourCfgPath,'utf8'));
  contourCfgDoc.meshes.torso.contour={spacing:16,simplify:1.5,margin:4};
  const contourCfgBytes=Buffer.from(JSON.stringify(contourCfgDoc,null,2)+'\n');
  await writeFile(contourCfgPath,contourCfgBytes);
  const contourCfgSha=createHash('sha256').update(contourCfgBytes).digest('hex');
  const contourProjPath=join(contourRoot,'project.json');
  const contourProjDoc=JSON.parse(await readFile(contourProjPath,'utf8'));
  contourProjDoc.drafts[0].config.sha256=contourCfgSha;
  await writeFile(contourProjPath,JSON.stringify(contourProjDoc,null,2)+'\n');

  const {loadOpenPackage}=await import('../src/open.ts');
  const contourLoaded=await loadOpenPackage({
   input:join(contourRoot,'derived/drafts/chain/out/check'),
   project:{root:contourRoot,draftId:'chain',partsVerdictDir:'reviewer-verdicts'},
  });
  if(contourLoaded.mode!=='single')throw new Error('Expected single contour package');
  const contourJoined=contourLoaded.joined!;
  const contourDraftOpt=draftRebuildOption(contourJoined)!;
  const contourState=join(root,'contour-state');
  const contourRebuilds=createRebuilds(contourLoaded.p,{
   stateDir:contourState,
   starts:[root],
   unchanged:()=>assertReviewUnchanged(contourLoaded.p),
   bones:null,
   draft:contourDraftOpt,
  });
  const contourStatus=await contourRebuilds.describe() as any;
  expect(contourStatus.available).toBe(true);
  expect(contourStatus.reason).toBeNull();
  expect(contourStatus.parts.map((p:any)=>p.name)).toEqual(['torso']);

  const regionJobs:any[]=[];
  for(const cx of [110,120]){
   const started=await contourRebuilds.start({
    part:'torso',
    regions:[{name:'chest',shape:'circle',cx,cy:120,r:24,bone:'torso',spacing:10,band:12}],
    configHash:contourCfgSha,
   });
   expect(started.status).toBe(202);
   const job=await waitJob(contourRebuilds,(started.body as {id:string}).id);
   expect(job.status).toBe('built');
   expect(job.check?.pass).toBe(true);
   expect((await contourRebuilds.stageDraft(job.id)).id).toBe(job.id);
   regionJobs.push(job);
  }
  // Evict job 0's kept build directory, tamper config, and verify undo refuses with `UNDO_PREDECESSOR_CHANGED`.
  await rm(join(contourState,'rebuild-kept',contourLoaded.p.sourceHash,regionJobs[0].id),{recursive:true,force:true});
  await writeFile(contourCfgPath,Buffer.concat([contourCfgBytes,Buffer.from(' ')]));
  try{
   await expect(contourRebuilds.undo({from:regionJobs[1].id})).rejects.toThrow('UNDO_PREDECESSOR_CHANGED');
  }finally{
   await writeFile(contourCfgPath,contourCfgBytes);
  }
 }finally{
  await rm(root,{recursive:true,force:true});
 }
},20_000);

test('#1436 strip worker bounds',()=>{
 expect([NaN,Infinity,-5,99].map(n=>boundedStripConcurrency(n))).toEqual([defaultStripConcurrency(),defaultStripConcurrency(),1,4]);
});

for(const probe of ['stale config','redirected rebuild root','missing page','partial JSON','producer','compiler'] as const){
 test('#1436 '+probe,async()=>{
  const {root,state,pkg}=await fixture();
  try{
   await install(root,'1.42.0');
   const p=await loadReview(pkg);
   const runner=createRebuilds(p,{stateDir:state,starts:[root],unchanged:()=>assertReviewUnchanged(p),bones:p.feedbackCatalog.bones});
   const request={part:'topwear',regions:[bust],configHash:await configHash(pkg)};
   const apply=async()=>{
    const result=await runner.start(request);
    const {id}=result.body as {id:string};
    for(let i=0;runner.busy()&&i<300;i++)await Bun.sleep(20);
    expect(runner.busy()).toBe(false);
    return runner.read(id);
   };
   if(probe==='stale config'){
    await expect(runner.start({...request,configHash:'0'.repeat(64)})).rejects.toThrow('REBUILD_CONFIG_STALE');
    expect(runner.latest()).toBeNull();
    return;
   }
   if(probe==='redirected rebuild root'){
    const outside=join(root,'outside');
    await mkdir(outside);
    await mkdir(state);
    await symlink(outside,join(state,'rebuild'));
    await expect(apply()).rejects.toThrow('REBUILD_STATE_REDIRECTED');
    expect(await readdir(outside)).toEqual([]);
    return;
   }
   const first=await apply();
   expect(first).toMatchObject({status:'built',reused:false});
   const dir=rebuildDir(state,p.sourceHash,first.id),result=join(dir,'result.json');
   if(probe==='producer'||probe==='compiler'){
    const saved=JSON.parse(await readFile(result,'utf8'));
    saved[probe].version='0.0.0';
    await writeFile(result,JSON.stringify(saved));
    await expect(apply()).rejects.toThrow('REBUILD_TOOL_MISMATCH');
    expect((await runner.history()).depth).toBe(1);
    return;
   }
   if(probe==='missing page')await rm(join(dir,'build/skeleton.png'));
   else await writeFile(result,'{"schema":');
   const repaired=await apply();
   expect(repaired).toMatchObject({id:first.id,status:'built',reused:false,build:first.build});
   expect(await readFile(join(dir,'build/skeleton.png'),'utf8')).toBe('png');
   expect((await apply()).reused).toBe(true);
  }finally{await rm(root,{recursive:true,force:true});}
 },15000);
}
