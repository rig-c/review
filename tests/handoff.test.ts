import {expect, test} from 'bun:test';
import {mkdir, readFile, rm, symlink, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {loadReview} from '../src/manifest.ts';
import {assertReviewUnchanged} from '../src/reference.ts';
import {DISCOVERY_PLACES, MODELING_INPUT_UNAVAILABLE, resolveHandoff, HandoffError} from '../src/handoff.ts';
import {handoffText} from '../web/rebuild-client.ts';
import {config, sha, buildOutput, scratch, pkg, treeMd5} from './helpers/handoff-fixture.ts';

test('discovery order: config.json, then rig/config.json inside the folder; the record hashes the config, what it names, parts.json, parts and the rig',async()=>{
 const s=await scratch();
 try{
  const dir=await pkg(s.root,'rig/config.json');let p=await loadReview(dir);
  expect(p.reviewedSource.handoff).toEqual({schema:'rig-review-handoff/1',how:'discovered',via:'discovery',outside:false,config:{path:'rig/config.json',sha256:sha(await readFile(join(dir,'rig/config.json')))},parts:'rig/out',rig:'rig/out/rig',source:null,full:null,head:null,
   files:['rig/clips.json','rig/config.json','rig/out/parts.json','rig/out/parts/a.png','rig/out/rig/mesh_report.json','rig/out/rig/motion.json','rig/out/rig/rig.json'].map(path=>({path,sha256:expect.stringMatching(/^[a-f0-9]{64}$/)})),missing:[]});
  // config.json comes first when both exist.
  await writeFile(join(dir,'config.json'),JSON.stringify({key:'root'}));p=await loadReview(dir);
  expect(p.reviewedSource.handoff?.config.path).toBe('config.json');expect(p.reviewedSource.handoff?.missing).toEqual(['parts out']);
 }finally{await s.done();}
});

test('discovery\'s last step: ../config.json beside an opened out/ is named discovered and outside, with its path and hash; never beside any other folder',async()=>{
 const s=await scratch();
 try{
  const base=join(s.root,'proj');await mkdir(base);await writeFile(join(base,'config.json'),JSON.stringify(config));await writeFile(join(base,'clips.json'),'{}');await buildOutput(join(base,'out'));await writeFile(join(base,'out/motion.json'),'{}');
  const p=await loadReview(join(base,'out'));
  expect(p.reviewedSource.handoff).toMatchObject({how:'discovered',outside:true,config:{path:'../config.json',sha256:sha(await readFile(join(base,'config.json')))},parts:'.',rig:'rig',missing:[]});
  expect(p.reviewedSource.handoff!.files.map(f=>f.path)).toEqual(['../clips.json','../config.json','parts.json','parts/a.png','rig/mesh_report.json','rig/motion.json','rig/rig.json']);
  expect(handoffText({handoff:p.reviewedSource.handoff!,baseline:null,reason:null}).text).toStartWith('Handoff discovered outside the opened folder: ../config.json sha256 ');
  // The same layout opened under another name is not an out/: nothing outside the folder is looked at.
  const other=join(s.root,'proj2');await mkdir(other);await writeFile(join(other,'config.json'),'{}');await mkdir(join(other,'build'));await writeFile(join(other,'build/motion.json'),'{}');
  const none=await loadReview(join(other,'build'));expect(none.reviewedSource.handoff).toBeUndefined();expect(none.handoffReason).toBe(MODELING_INPUT_UNAVAILABLE);
 }finally{await s.done();}
});

test('nothing found: MODELING_INPUT_UNAVAILABLE names the three places and the declaration; the identity stays the pre-handoff one',async()=>{
 const s=await scratch();
 try{
  const dir=join(s.root,'bare');await mkdir(dir);await writeFile(join(dir,'motion.json'),'{}');const p=await loadReview(dir);
  expect(p.handoff).toBeNull();expect('handoff' in p.reviewedSource).toBe(false);
  expect(p.handoffReason).toBe('MODELING_INPUT_UNAVAILABLE: config.json — looked at config.json, rig/config.json, ../config.json (beside an opened out/); declare it with rig-review open <dir> --config <path> [--parts <dir>] or the review.json "producer" block');
  for(const place of DISCOVERY_PLACES)expect(p.handoffReason).toContain(place);
 }finally{await s.done();}
});

test('declared wins over discovery: --config beats the review.json producer block, which beats config.json',async()=>{
 const s=await scratch();
 try{
  const dir=await pkg(s.root,'config.json');await mkdir(join(dir,'alt'));await writeFile(join(dir,'alt/config.json'),JSON.stringify({key:'alt'}));await writeFile(join(dir,'alt/cli.json'),JSON.stringify({key:'cli'}));
  await writeFile(join(dir,'review.json'),JSON.stringify({schema:'rig-review/1',id:'p',title:'P',revision:'1',motion:'motion.json',producer:{config:'alt/config.json',parts:'out'}}));
  const block=await loadReview(dir);expect(block.reviewedSource.handoff).toMatchObject({how:'declared',via:'review.json producer',config:{path:'alt/config.json'},parts:'out',rig:'out/rig'});
  const flag=await loadReview(dir,{handoff:{config:join(dir,'alt/cli.json'),parts:join(dir,'out')}});expect(flag.reviewedSource.handoff).toMatchObject({how:'declared',via:'open --config',config:{path:'alt/cli.json'}});
  expect(flag.handoffInputs).toEqual({config:join(dir,'alt/cli.json'),parts:join(dir,'out')});
  await expect(loadReview(dir,{handoff:{config:join(dir,'alt/cli.json'),source:join(dir,'motion.json')}})).rejects.toThrow('HANDOFF_FLAGS_INVALID --source');
 }finally{await s.done();}
});

test('bar 2: a handoff path outside its root, or a symlink that leaves it, is refused by name',async()=>{
 const s=await scratch();
 try{
  const dir=await pkg(s.root,'config.json'),outside=join(s.root,'outside.json');await writeFile(outside,'{}');
  const refused=async(run:()=>Promise<unknown>,code:string,field:string)=>{const error=await run().then(()=>null,e=>e);expect(error).toBeInstanceOf(HandoffError);expect({code:(error as HandoffError).code,field:(error as HandoffError).field}).toEqual({code,field});};
  await refused(()=>loadReview(dir,{handoff:{config:outside}}),'HANDOFF_PATH_OUTSIDE_ROOT','--config');
  await symlink(outside,join(dir,'escape.json'));
  await refused(()=>loadReview(dir,{handoff:{config:join(dir,'escape.json')}}),'HANDOFF_SYMLINK_ESCAPE','--config');
  await refused(()=>loadReview(dir,{handoff:{config:join(dir,'config.json'),parts:s.root}}),'HANDOFF_PATH_OUTSIDE_ROOT','--parts');
  const manifest=(producer:unknown)=>writeFile(join(dir,'review.json'),JSON.stringify({schema:'rig-review/1',id:'p',title:'P',revision:'1',motion:'motion.json',producer}));
  await manifest({config:'../outside.json'});await refused(()=>loadReview(dir),'HANDOFF_PATH_OUTSIDE_ROOT','producer.config');
  await manifest({config:'escape.json'});await refused(()=>loadReview(dir),'HANDOFF_SYMLINK_ESCAPE','producer.config');
  await rm(join(dir,'review.json'));
  // Discovered: a config.json that is a symlink out of the folder is refused, never followed or skipped.
  await rm(join(dir,'config.json'));await symlink(outside,join(dir,'config.json'));await refused(()=>loadReview(dir),'HANDOFF_SYMLINK_ESCAPE','config.json');
  // A file the config names must stay inside the root too.
  await rm(join(dir,'config.json'));await writeFile(join(dir,'config.json'),JSON.stringify({motion:{animations_from:'../outside.json'}}));await refused(()=>loadReview(dir),'HANDOFF_PATH_OUTSIDE_ROOT','config motion.animations_from');
  // The ../config.json step accepts only the regular file beside out/, not a symlink there.
  const base=join(s.root,'proj');await mkdir(join(base,'out'),{recursive:true});await writeFile(join(base,'out/motion.json'),'{}');await symlink(outside,join(base,'config.json'));
  await refused(()=>loadReview(join(base,'out')),'HANDOFF_SYMLINK_ESCAPE','../config.json');
 }finally{await s.done();}
});

test('resolveHandoff is the one lookup: the same root and inputs give the same record',async()=>{
 const s=await scratch();
 try{const dir=await pkg(s.root,'rig/config.json');const a=await resolveHandoff(dir,undefined,undefined),b=await resolveHandoff(dir,undefined,undefined);expect(a.handoff!.record).toEqual(b.handoff!.record);}
 finally{await s.done();}
});

test('#623: review.json producer accepts source alone as a hashed painting file, while refusing source+head without full or full without source',async()=>{
 const s=await scratch();
 try{
  const dir=await pkg(s.root,'rig/config.json'),paintingPath=join(dir,'painting.png'),paintingBytes='source-only-painting-bytes';
  await writeFile(paintingPath,paintingBytes);
  await mkdir(join(dir,'head'),{recursive:true});await writeFile(join(dir,'head/h.png'),'head-bytes');
  await mkdir(join(dir,'full'),{recursive:true});await writeFile(join(dir,'full/f.png'),'full-bytes');
  const writeManifest=(producer:Record<string,unknown>)=>writeFile(join(dir,'review.json'),JSON.stringify({schema:'rig-review/1',id:'p',title:'P',revision:'1',motion:'motion.json',producer}));
  await writeManifest({config:'rig/config.json',parts:'rig/out',source:'painting.png'});
  const beforeTree=await treeMd5(dir);
  const opened=await loadReview(dir);
  expect(opened.handoff).toMatchObject({config:join(dir,'rig/config.json'),parts:join(dir,'rig/out'),rig:join(dir,'rig/out/rig'),source:paintingPath,full:null,head:null});
  expect(opened.reviewedSource.handoff).toMatchObject({how:'declared',via:'review.json producer',source:{path:'painting.png',sha256:sha(paintingBytes)},full:null,head:null});
  expect(opened.reviewedSource.handoff!.files).toContainEqual({path:'painting.png',sha256:sha(paintingBytes)});
  expect(opened.sourcePainting).toEqual({id:'source-painting',path:'painting.png',sha256:sha(paintingBytes)});
  await assertReviewUnchanged(opened);
  await writeFile(paintingPath,paintingBytes+'-changed');
  await expect(assertReviewUnchanged(opened)).rejects.toThrow('Package inputs changed');
  await writeFile(paintingPath,paintingBytes);
  await assertReviewUnchanged(opened);
  expect(await treeMd5(dir)).toBe(beforeTree);

  // source-only plus head (without full) is refused by name.
  await writeManifest({config:'rig/config.json',parts:'rig/out',source:'painting.png',head:'head'});
  await expect(loadReview(dir)).rejects.toMatchObject({code:'HANDOFF_FLAGS_INVALID',field:'producer'});

  // full without source is refused by name.
  await writeManifest({config:'rig/config.json',parts:'rig/out',full:'full'});
  await expect(loadReview(dir)).rejects.toMatchObject({code:'HANDOFF_FLAGS_INVALID',field:'producer'});

  // source must remain a regular file inside root.
  await writeManifest({config:'rig/config.json',parts:'rig/out',source:'head'});
  await expect(loadReview(dir)).rejects.toMatchObject({code:'HANDOFF_INPUT_INVALID',field:'producer.source'});
 }finally{await s.done();}
});
