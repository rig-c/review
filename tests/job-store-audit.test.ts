import {Database} from 'bun:sqlite';
import {expect, test} from 'bun:test';
import {createHash} from 'node:crypto';
import {mkdtempSync, renameSync, rmSync, symlinkSync, unlinkSync} from 'node:fs';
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

test('a refused first write keeps read-only adoption retryable',()=>withStore((store,id)=>{
 const reader=new JobStore<Record<string,unknown>>(store.root,{readonly:true});
 let checks=0;
 try {
  reader.allowExistingWrites(()=>{
   expect(reader.get(id)).toEqual(store.get(id));
   if (++checks===1) throw new JobError('JOB_STORAGE_FAILED');
  });
  const write=()=>reader.update(id,0,()=>({data:{step:1}}));
  expect(errorCode(write)).toBe('JOB_STORAGE_FAILED');
  expect(reader.isReadonly).toBe(true);
  expect(reader.get(id)).toEqual(store.get(id));
  expect(()=>reader.update(id,0,()=>{throw new Error('cancel first mutation');})).toThrow('cancel first mutation');
  expect(reader.isReadonly).toBe(true);
  expect(reader.get(id).revision).toBe(0);
  expect(write()).toEqual(store.get(id));
  expect(reader.isReadonly).toBe(false);
  expect(checks).toBe(3);
 } finally {reader.close();}
}));

test('missing and aliased database paths refuse before a write callback',()=>withStore((store,id)=>{
 const path=join(store.root,'jobs.sqlite'), parked=path+'.parked';
 const probe=()=>store.update(id,0,()=>{throw new Error('operation executed on displaced storage');});
 renameSync(path,parked);
 try {
  expect(errorCode(()=>store.assertStorage())).toBe('JOB_STORAGE_FAILED');
  expect(errorCode(probe)).toBe('JOB_STORAGE_FAILED');
  symlinkSync(parked,path);
  try {
   expect(errorCode(()=>store.assertStorage())).toBe('JOB_STORAGE_FAILED');
   expect(errorCode(probe)).toBe('JOB_STORAGE_FAILED');
  } finally {unlinkSync(path);}
 } finally {renameSync(parked,path);}
 store.assertStorage();
 // SQLite can refuse further writes on a connection that saw its file move.
 const reopened=new JobStore<Record<string,unknown>>(store.root);
 try {expect(reopened.update(id,0,()=>({data:{step:1}})).revision).toBe(1);}
 finally {reopened.close();}
}));

test('an ignored insert refuses as storage failure and permits a fresh open',()=>withStore(store=>{
 const db=new Database(join(store.root,'jobs.sqlite'));
 try {
  const open=()=>store.open('other',()=>({step:0}));
  db.exec('CREATE TRIGGER skip_open BEFORE INSERT ON jobs BEGIN SELECT RAISE(IGNORE); END');
  expect(errorCode(open)).toBe('JOB_STORAGE_FAILED');
  expect(store.activeByRootKey('other')).toBeNull();
  db.exec('DROP TRIGGER skip_open');
  expect(open().active).toBe(true);
 } finally {db.close();}
}));

test('inherited update fields cannot close, pin, or supply job data',()=>withStore((store,id)=>{
 const initial=store.get(id);
 const snapshot={publicationId:'p',snapshotHash:'hash',snapshotRoot:'root',dev:1,ino:2};
 const next={data:{step:1}};
 Object.setPrototypeOf(next,{active:false,snapshot});
 const updated=store.update(id,0,()=>next);
 expect(updated).toEqual({...initial,revision:1,data:{step:1}});
 expect(store.snapshotOwner(id,'p')).toBeNull();
 const ownsData={data:{step:2}};
 const inherited=Object.create(ownsData) as typeof ownsData;
 expect(errorCode(()=>store.update(id,1,()=>inherited))).toBe('JOB_STORAGE_FAILED');
 expect(store.get(id)).toEqual(updated);
}));

test('reclamation requires a tombstone that survived the transaction writes',()=>withStore((store,id)=>{
 const snapshot={publicationId:'p',snapshotHash:'hash',snapshotRoot:'root',dev:1,ino:2};
 store.update(id,0,({data})=>({data,active:false,snapshot}));
 const db=new Database(join(store.root,'jobs.sqlite'));
 try {
  const reclaim=()=>store.markSnapshotReclaimed(id,'p',snapshot.snapshotHash,()=>false);
  db.exec(`CREATE TRIGGER remove_mark AFTER INSERT ON job_snapshot_tombstones
    BEGIN DELETE FROM job_snapshot_tombstones WHERE job_id=NEW.job_id AND publication_id=NEW.publication_id; END`);
  expect(errorCode(reclaim)).toBe('JOB_STORAGE_FAILED');
  expect(store.snapshotTombstone(id,'p')).toBeNull();
  db.exec('DROP TRIGGER remove_mark');
  expect(reclaim()).toEqual(snapshot);
  expect(store.snapshotTombstone(id,'p')?.snapshotHash).toBe(snapshot.snapshotHash);
 } finally {db.close();}
}));

test('non-BLOB crop storage refuses with the named storage error',()=>withStore(store=>{
 const db=new Database(join(store.root,'jobs.sqlite'));
 try {
  const body='text stored in a BLOB column';
  const sha256=createHash('sha256').update(body).digest('hex');
  db.query('INSERT INTO job_comment_crops(sha256,png) VALUES(?,?)').run(sha256,body);
  expect(errorCode(()=>store.readCrop(sha256))).toBe('JOB_STORAGE_FAILED');
  db.query('UPDATE job_comment_crops SET png=42 WHERE sha256=?').run(sha256);
  expect(errorCode(()=>store.readCrop(sha256))).toBe('JOB_STORAGE_FAILED');
 } finally {db.close();}
}));

test('the stored closure obeys the same byte bound as new closures',()=>withStore((store,id)=>{
 const db=new Database(join(store.root,'jobs.sqlite'));
 try {
  const closed=store.sealClose(id,0,()=>null,()=>({
   generation:1,event:{type:'closed',jobId:id,generation:1,cursor:'end',reason:'done'},
   replayKey:'close',replay:{digest:'digest',value:{status:'closed',cursor:'end'}},
  }));
  expect(store.get(id).closure?.replay).toEqual(closed.replay);
  db.query("UPDATE job_closures SET document=json_set(document,'$.replay.value.padding',?) WHERE job_id=?")
   .run('a'.repeat(16*1024*1024),id);
  expect(errorCode(()=>store.get(id))).toBe('JOB_STORAGE_FAILED');
 } finally {db.close();}
}));
