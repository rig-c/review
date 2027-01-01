import {Database} from 'bun:sqlite';
import {expect, test} from 'bun:test';
import {createHash} from 'node:crypto';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {PNG} from 'pngjs';
import {JobError, JobStore} from '../src/job-store.ts';

function withStore(run:(store:JobStore<Record<string,unknown>>,id:string)=>void):void {
 const directory=mkdtempSync(join(tmpdir(),'review-store-audit-'));
 const store=new JobStore<Record<string,unknown>>(directory);
 try {run(store,store.open('root',()=>({step:0})).jobId);}
 finally {store.close();rmSync(directory,{recursive:true,force:true});}
}

function errorCode(run:()=>unknown): string | undefined {
 try {run();}
 catch(error) {if(error instanceof JobError)return error.code;throw error;}
 return undefined;
}

function pngCrop() {
 const bytes=PNG.sync.write(new PNG({width:1,height:1}));
 const sha256=createHash('sha256').update(bytes).digest('hex');
 return {bytes,crop:{sha256,width:1,height:1,path:`comment-crops/${sha256}.png`,png:'data:image/png;base64,'+bytes.toString('base64')}};
}

test('reserved crop metadata cannot overwrite a field during an update',()=>withStore((store,id)=>{
 const initial=store.get(id);
 const {crop}=pngCrop();
 const write=()=>store.update(id,0,()=>({data:{crop,_jobCommentCrops:[]}}));
 expect(errorCode(write)).toBe('JOB_STORAGE_FAILED');
 expect(store.get(id)).toEqual(initial);
 expect(errorCode(()=>store.readCrop(crop.sha256))).toBe('JOB_STORAGE_FAILED');
}));

test('reserved crop metadata cannot silently disappear on open',()=>withStore(store=>{
 expect(errorCode(()=>store.open('other',()=>({_jobCommentCrops:[]})))).toBe('JOB_STORAGE_FAILED');
 expect(store.activeByRootKey('other')).toBeNull();
}));

test('nested user crop fields and own prototype-like paths round trip',()=>withStore((store,id)=>{
 const {bytes,crop}=pngCrop();
 const nested={_jobCommentCrops:[['user-owned']],['__proto__']:{constructor:crop},'':{crop}};
 expect(store.open('nested',()=>({nested})).data).toEqual({nested});
 expect(store.update(id,0,()=>({data:{nested}})).data).toEqual({nested});
 expect(store.readCrop(crop.sha256)).toEqual(bytes);
}));

test('a JSON array hole cannot borrow its value from a prototype',()=>withStore((store,id)=>{
 const initial=store.get(id);
 const samples=new Array<number>(1);
 Object.setPrototypeOf(samples,Object.assign(Object.create(Array.prototype),{0:3}));
 expect(errorCode(()=>store.update(id,0,()=>({data:{samples}})))).toBe('JOB_STORAGE_FAILED');
 expect(errorCode(()=>store.open('inherited',()=>({samples})))).toBe('JOB_STORAGE_FAILED');
 for(const invalid of [new Array(1),[NaN],[Infinity],[1e308*2]]) {
  expect(errorCode(()=>store.update(id,0,()=>({data:{samples:invalid}})))).toBe('JOB_STORAGE_FAILED');
 }
 expect(store.get(id)).toEqual(initial);
 expect(store.update(id,0,()=>({data:{samples:[Number.MAX_VALUE]}})).data.samples).toEqual([Number.MAX_VALUE]);
}));

test.each(['null tuple','inherited path','overlong tuple'] as const)('a still with %s fails with a named refusal',kind=>withStore((store,id)=>{
 const {bytes,crop}=pngCrop();
 store.update(id,0,({data})=>({data,still:{
  actId:'act',pageId:'page',submissionId:'submission',sha256:crop.sha256,binding:'binding',
  png:bytes,actBytes:Buffer.from(JSON.stringify({crop})),
 }}));
 const db=new Database(join(store.root,'jobs.sqlite'));
 try {
  const malformed={
   'null tuple':[null],
   'inherited path':[[['__proto__','png'],crop.sha256]],
   'overlong tuple':[[['crop','png'],crop.sha256,'extra']],
  }[kind];
  db.query('UPDATE job_act_stills SET act_bytes=? WHERE job_id=? AND act_id=?')
   .run(Buffer.from(JSON.stringify({crop:{...crop,png:'job-crop:'+crop.sha256},_jobCommentCrops:malformed})),id,'act');
  expect(errorCode(()=>store.readStill(id,'act'))).toBe('JOB_STORAGE_FAILED');
 } finally {db.close();}
}));

test('a second connection rejects stale writes and returns a durable replay without a write',()=>withStore((store,id)=>{
 const peer=new JobStore<Record<string,unknown>>(store.root);
 try {
  const revision=peer.revision(id);
  const committed=store.update(id,revision,()=>({data:{step:1}}));
  const unexpected=()=>{throw new Error('stale or replayed operation executed');};
  expect(errorCode(()=>peer.update(id,revision,unexpected))).toBe('JOB_GENERATION_STALE');
  expect(peer.update(id,revision,unexpected,current=>current.data.step===1)).toEqual(committed);
  expect(store.get(id)).toEqual(committed);
 } finally {peer.close();}
}));
