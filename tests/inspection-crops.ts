import {test,expect} from 'bun:test';
import {InspectionDraftStore,sessionFingerprint,recoverSession,type LocalInspectionDraft} from '../web/inspection-persistence.ts';
import {PNG} from 'pngjs';
import {createHash} from 'node:crypto';
import {parsePartsIssue} from '../src/parts-comment.ts';
import {controllerSource,draft,binding,camera,bookmark,baseline,MemoryStorage,feedbackItem,openFormCoordinator,openDraftReopenScenario,singleSession} from './inspection-draft-fixture.ts';

// A bounded IDB test double: staged writes, request-success-before-commit, abort rollback and cursor deletion.
// It deliberately does not claim native-browser admission/eviction or IndexedDB conformance coverage.
class DraftIDB {
 values=new Map<string,{key:IDBValidKey;value:Blob}>();
 failWrite=false;
 failRead=false;
 failOpen=false;
 events:string[]=[];
 private created=false;
 private gate:{started:()=>void;promise:Promise<void>}|null=null;
 holdWrite():{started:Promise<void>;release:()=>void} {
  let started!:()=>void,release!:()=>void;
  const begin=new Promise<void>(resolve=>started=resolve),promise=new Promise<void>(resolve=>release=resolve);
  this.gate={started,promise};return {started:begin,release};
 }
 readonly factory={open:(name:string,version:number)=>{
  expect([name,version]).toEqual(['rig-review-inspection-drafts',1]);
  const request:any={};
  setTimeout(()=>{
   if(this.failOpen){request.error=new Error('denied');request.onerror?.();return;}
   request.result={createObjectStore:(store:string)=>{expect(store).toBe('crops');},close:()=>{},transaction:(store:string,mode:IDBTransactionMode)=>{
    expect(store).toBe('crops');return this.transaction(mode);
   }};
   if(!this.created){this.created=true;request.onupgradeneeded?.();}
   request.onsuccess?.();
  },0);
  return request;
 }} as unknown as IDBFactory;
 private transaction(mode:IDBTransactionMode):IDBTransaction {
  const staged=new Map(this.values),operations:(()=>void)[]=[],tx:any={};
  let aborted=false;
  const request=(operation:()=>unknown)=>{
   const value:any={};operations.push(()=>{value.result=operation();value.onsuccess?.();});return value;
  };
  const store={
   put:(value:Blob,key:IDBValidKey)=>request(()=>{staged.set(JSON.stringify(key),{key:structuredClone(key),value:structuredClone(value)});return key;}),
   get:(key:IDBValidKey)=>request(()=>structuredClone(staged.get(JSON.stringify(key))?.value)),
   openCursor:()=>{
    const value:any={},entries=[...staged.entries()];let index=0;
    const next=()=>{const entry=entries[index++];value.result=entry?{key:entry[1].key,delete:()=>request(()=>staged.delete(entry[0])),continue:()=>operations.push(next)}:null;value.onsuccess?.();};
    operations.push(next);return value;
   },
  };
  tx.objectStore=()=>store;
  tx.abort=()=>{aborted=true;tx.error=new Error('aborted');};
  setTimeout(async()=>{
   if(!aborted)for(let i=0;i<operations.length;i++)operations[i]!();
   if(mode==='readwrite'&&this.gate){const gate=this.gate;this.gate=null;gate.started();await gate.promise;}
   if(aborted||mode==='readwrite'&&this.failWrite||mode==='readonly'&&this.failRead){tx.error=new Error('aborted');this.events.push('abort');tx.onabort?.();return;}
   if(mode==='readwrite')this.values=staged;
   this.events.push(mode==='readwrite'?'commit':'read');tx.oncomplete?.();
  },0);
  return tx;
 }
}

// Encode each incompressible PNG once per size and seed. Share strings only, never a mutable crop.
const encodedCrops=new Map<string,{readonly png:string;readonly sha256:string}>();
function encodedCrop(size:number,index:number){
 const key=size+':'+index;
 const cached=encodedCrops.get(key);
 if(cached)return cached;
 const image=new PNG({width:size,height:size});let seed=index+1;
 for(let i=0;i<image.data.length;i++){seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;image.data[i]=seed&255;}
 const bytes=PNG.sync.write(image),sha256=createHash('sha256').update(bytes).digest('hex');
 const encoded={sha256,png:'data:image/png;base64,'+bytes.toString('base64')};
 encodedCrops.set(key,encoded);
 return encoded;
}

function cropDraft(count=1,size=160):LocalInspectionDraft {
 const value=draft();
 const feedback=Array.from({length:count},(_,index)=>{
  const {sha256,png}=encodedCrop(size,index);
  const comment={schema:'rig-review-comment/1',mode:'setup',viewport:'rig',frame:{index:0,basis:'producer'},time:0,animation:'idle',sourceHash:binding.sourceHash,modelHash:binding.rigs[0],referenceHash:null,referenceId:null,camera,screen:{x:0,y:0,width:10,height:10},world:{x:0,y:0,width:10,height:10},slots:[],crop:{path:`comment-crops/${sha256}.png`,sha256,png,width:size,height:size},bookmark:bookmark()};
  return {id:'crop-'+index,frameStart:0,frameEnd:0,target:{kind:'rig',name:'rig'},category:'quality',summary:'Original crop '+index,context:{animation:'idle',time:0,frame:0,comment}};
 });
 value.session={...baseline,status:'changes-requested',feedback};return value;
}
function commentCrops(value:LocalInspectionDraft):{png:string;sha256:string;width:number;height:number}[] {
 return (value.session as {feedback:any[]}).feedback.map(item=>item.context.comment.crop);
}
function idbStore(storage:MemoryStorage,idb:DraftIDB|null,scope='single:rig',warnings:string[]=[]){
 return new InspectionDraftStore(scope,binding,message=>warnings.push(message),storage,Date.now,idb?.factory??null);
}

export function registerCropStorage(){
 test('#816 multi-crop drafts above 512 KiB keep exact PNGs and hydrate before canonical recovery, with no private keys in source data',async()=>{
  const storage=new MemoryStorage(),idb=new DraftIDB(),store=idbStore(storage,idb),value=cropDraft(8),original=structuredClone(value);
  expect(new TextEncoder().encode(JSON.stringify(value)).length).toBeGreaterThan(512*1024);
  expect(await store.write(value)).toBe(true);
  const raw=storage.getItem(store.key)!;
  expect(new TextEncoder().encode(raw).length).toBeLessThanOrEqual(512*1024);
  expect(JSON.parse(raw).schema).toBe('rig-review-local-draft/2');expect(raw).not.toContain('data:image/png');
  expect(idb.values.size).toBe(8);
  const loaded=(await store.read())!;
  expect(loaded).toEqual(original);expect(value).toEqual(original);
  expect(recoverSession(loaded.session,baseline)?.feedback).toEqual((original.session as any).feedback);
  expect(JSON.stringify(loaded)).not.toContain('draft-crop:');expect(JSON.stringify(value)).not.toContain('draft-crop:');
  loaded.inputs['feedback-summary']!.value='mutated after restore';expect((await store.read())?.inputs).toEqual(original.inputs);
 });

 test('#816 legacy inline /1 reads unchanged without IDB and only the next save uses private /2',async()=>{
  const storage=new MemoryStorage(),idb=new DraftIDB(),store=idbStore(storage,idb),value=cropDraft(),raw=JSON.stringify(value);
  storage.setItem(store.key,raw);idb.failOpen=true;
  expect(await store.read()).toEqual(value);expect(storage.getItem(store.key)).toBe(raw);expect(idb.events).toEqual([]);
  idb.failOpen=false;expect(await store.write(value)).toBe(true);
  expect(JSON.parse(storage.getItem(store.key)!).schema).toBe('rig-review-local-draft/2');expect(await store.read()).toEqual(value);
 });

 test('#816 request success is insufficient: crop transaction commits before metadata, and queued clear cannot resurrect a save',async()=>{
  const storage=new MemoryStorage(),idb=new DraftIDB(),store=idbStore(storage,idb),value=cropDraft(),expected=structuredClone(value),gate=idb.holdWrite();
  const saved=store.write(value);commentCrops(value)[0]!.png='changed during await';value.inputs['feedback-summary']!.value='later';
  await gate.started;expect(storage.getItem(store.key)).toBeNull();expect(idb.values.size).toBe(0);
  const read=store.read(),cleared=store.clear();gate.release();
  expect(await saved).toBe(true);expect(await read).toEqual(expected);await cleared;
  expect(storage.getItem(store.key)).toBeNull();expect(idb.values.size).toBe(0);
  expect(await store.write(expected)).toBe(true);expect(await store.read()).toEqual(expected);
 });

 test('#816 clear deletes only this draft scope and revision even when comments share digests',async()=>{
  const storage=new MemoryStorage(),idb=new DraftIDB(),a=idbStore(storage,idb),b=idbStore(storage,idb,'single:other'),value=cropDraft();
  const revisedBinding={...binding,sourceHash:'f'.repeat(64)},revisedValue={...cropDraft(),sourceHash:revisedBinding.sourceHash,bookmark:{...bookmark(),binding:revisedBinding}};
  const c=new InspectionDraftStore('single:rig',revisedBinding,()=>{},storage,Date.now,idb.factory);
  await a.write(value);await b.write(value);await c.write(revisedValue);storage.setItem('unrelated','keep');
  await a.clear();expect(idb.values.size).toBe(2);expect(await b.read()).toEqual(value);expect(await c.read()).toEqual(revisedValue);expect(storage.getItem('unrelated')).toBe('keep');
 });

 for(const failure of ['absent','denied','abort'] as const)test(`#816 IDB ${failure} keeps under-cap inline fallback and retains older draft on oversized failure`,async()=>{
  const storage=new MemoryStorage(),idb=failure==='absent'?null:new DraftIDB(),warnings:string[]=[],store=idbStore(storage,idb,'single:rig',warnings);
  if(idb){idb.failOpen=failure==='denied';idb.failWrite=failure==='abort';}
  const value=cropDraft();expect(await store.write(value)).toBe(true);
  const raw=storage.getItem(store.key)!;expect(JSON.parse(raw).schema).toBe('rig-review-local-draft/1');expect(await store.read()).toEqual(value);
  expect(await store.write(cropDraft(8))).toBe(false);expect(storage.getItem(store.key)).toBe(raw);expect(warnings.at(-1)).toContain('512 KiB');
  if(idb)expect(idb.values.size).toBe(0);
 });

 test('#816 localStorage failure after IDB commit retains the previous recoverable snapshot',async()=>{
  const storage=new MemoryStorage(),idb=new DraftIDB(),store=idbStore(storage,idb),first=cropDraft();
  await store.write(first);const original=storage.getItem(store.key),set=storage.setItem;
  storage.setItem=()=>{throw new Error('quota');};
  expect(await store.write(cropDraft(2))).toBe(false);expect(storage.getItem(store.key)).toBe(original);
  storage.setItem=set;expect(await store.read()).toEqual(first);
 });

 for(const corruption of ['missing','digest','dimensions','signature','scope'] as const)test(`#816 ${corruption} drops only one image comment, preserving N-1 crops, general comments and order`,async()=>{
  const storage=new MemoryStorage(),idb=new DraftIDB(),store=idbStore(storage,idb),value=cropDraft(3),warnings:string[]=[];
  const session=value.session as {feedback:any[]},pointed=session.feedback;
  session.feedback=[{...feedbackItem('General before'),id:'general-before'},pointed[0],pointed[1],{...feedbackItem('General between'),id:'general-between'},pointed[2]];
  const expected={...structuredClone(value),session:{...structuredClone(session),feedback:structuredClone(session.feedback.filter(row=>row.id!=='crop-1'))}};
  await store.write(value);const sha=pointed[1].context.comment.crop.sha256,key=JSON.stringify([store.key,'crop-1',sha]),entry=idb.values.get(key)!;
  if(corruption==='missing')idb.values.delete(key);
  if(corruption==='scope'){idb.values.delete(key);idb.values.set(JSON.stringify(['other-scope','crop-1',sha]),entry);}
  if(corruption==='digest')idb.values.set(key,{...entry,value:new Blob([await idb.values.get(JSON.stringify([store.key,'crop-0',pointed[0].context.comment.crop.sha256]))!.value.arrayBuffer()])});
  if(corruption==='dimensions'){const packed=JSON.parse(storage.getItem(store.key)!);packed.session.feedback[2].context.comment.crop.width++;storage.setItem(store.key,JSON.stringify(packed));}
  if(corruption==='signature'){
   const bytes=new Uint8Array(await entry.value.arrayBuffer());bytes[0]=0;
   const digest=createHash('sha256').update(bytes).digest('hex'),packed=JSON.parse(storage.getItem(store.key)!),crop=packed.session.feedback[2].context.comment.crop;
   crop.sha256=digest;crop.path=`comment-crops/${digest}.png`;crop.png='draft-crop:'+digest;
   const replacement=[store.key,'crop-1',digest];idb.values.set(JSON.stringify(replacement),{key:replacement,value:new Blob([bytes])});storage.setItem(store.key,JSON.stringify(packed));
  }
  const raw=storage.getItem(store.key),blobsBefore=idb.values.size,reopen=idbStore(storage,idb,'single:rig',warnings),loaded=(await reopen.read())!;
  expect(loaded).toEqual(expected);expect((loaded.session as {feedback:unknown[]}).feedback).toHaveLength(4);
  expect(recoverSession<Omit<typeof baseline,'feedback'>&{feedback:unknown[]}>(loaded.session,baseline)?.feedback).toEqual(expected.session.feedback);
  expect(JSON.stringify(loaded)).not.toContain('draft-crop:');expect(storage.getItem(store.key)).toBe(raw);expect(idb.values.size).toBe(blobsBefore);expect(warnings).toEqual([]);
  expect(await reopen.write(loaded)).toBe(true);
 });

 for(const corruption of ['missing','digest'] as const)test(`#816 identical PNGs with distinct comment IDs remain isolated after one ${corruption} entry`,async()=>{
  const storage=new MemoryStorage(),idb=new DraftIDB(),store=idbStore(storage,idb),value=cropDraft(),session=value.session as {feedback:any[]};
  const original=session.feedback[0],sibling={...structuredClone(original),id:'same-png-other-comment',summary:'Different comment, identical pixels'};
  session.feedback=[original,feedbackItem('General survives'),sibling];
  await store.write(value);const sha=original.context.comment.crop.sha256,key=JSON.stringify([store.key,original.id,sha]),otherKey=JSON.stringify([store.key,sibling.id,sha]);
  expect(idb.values.size).toBe(2);expect(idb.values.has(key)).toBe(true);expect(idb.values.has(otherKey)).toBe(true);
  if(corruption==='missing')idb.values.delete(key);else {const bytes=new Uint8Array(await idb.values.get(key)!.value.arrayBuffer());bytes[bytes.length-1]=bytes[bytes.length-1]!^1;idb.values.set(key,{key:[store.key,original.id,sha],value:new Blob([bytes])});}
  const loaded=(await store.read())!,expected=[session.feedback[1],sibling];
  expect((loaded.session as {feedback:unknown[]}).feedback).toEqual(expected);expect(recoverSession<Omit<typeof baseline,'feedback'>&{feedback:unknown[]}>(loaded.session,baseline)?.feedback).toEqual(expected);
  expect(JSON.stringify(loaded)).not.toContain('draft-crop:');expect(await idb.values.get(otherKey)!.value.arrayBuffer()).toEqual(await new Blob([Buffer.from(sibling.context.comment.crop.png.slice(22),'base64')]).arrayBuffer());
 });

 for(const invalid of ['binding','version','marker','owner','limit'] as const)test(`#816 invalid ${invalid} remains a whole-draft failure rather than partial recovery`,async()=>{
  const storage=new MemoryStorage(),idb=new DraftIDB(),store=idbStore(storage,idb),value=cropDraft(2),warnings:string[]=[];
  await store.write(value);const packed=JSON.parse(storage.getItem(store.key)!);
  if(invalid==='binding')packed.sourceHash='f'.repeat(64);
  if(invalid==='version')packed.schema='unsupported';
  if(invalid==='marker')packed.session.feedback[1].context.comment.crop.png='wrong-marker';
  if(invalid==='owner')delete packed.session.feedback[1].id;
  if(invalid==='limit')packed.ui.large='x'.repeat(512*1024);
  const raw=JSON.stringify(packed);storage.setItem(store.key,raw);
  const reopen=idbStore(storage,idb,'single:rig',warnings);expect(await reopen.read()).toBeNull();expect(reopen.recovery()).toBe(raw);
  expect(warnings.at(-1)).toContain('remains in storage');expect(await reopen.write(value)).toBe(false);expect(storage.getItem(store.key)).toBe(raw);
 });

 test('#816 metadata remains capped at 512 KiB and write snapshots source bindings before asynchronous work',async()=>{
  const storage=new MemoryStorage(),idb=new DraftIDB(),value=cropDraft(),original=structuredClone(value),mutable=structuredClone(binding);
  const store=new InspectionDraftStore('single:rig',mutable,()=>{},storage,Date.now,idb.factory);
  mutable.sourceHash='f'.repeat(64);expect(await store.write(value)).toBe(true);expect(await store.read()).toEqual(original);
  const raw=storage.getItem(store.key),large=cropDraft();large.ui={large:'x'.repeat(512*1024)};
  expect(await store.write(large)).toBe(false);expect(storage.getItem(store.key)).toBe(raw);
 });

 test('#816 queued save cannot resurrect submitted dirty state; clean view/input state remains and only its blobs are reclaimed',async()=>{
  const storage=new MemoryStorage(),idb=new DraftIDB(),saved=cropDraft();saved.baseline=await sessionFingerprint(baseline);
  const app=await openFormCoordinator(saved,null,{storage,factory:idb.factory}),other=idbStore(storage,idb,'single:other');
  try{
   await other.write(cropDraft());const gate=idb.holdWrite();app.connection.save();await gate.started;
   const submitted=structuredClone(app.state().current);app.edit(submitted,false);
   const done=app.connection.submitted(submitted);gate.release();await done;
   const read=await idbStore(storage,idb).read();expect(read?.reviewDirty).toBe(false);expect(read?.baseline).toBe(await sessionFingerprint(submitted));
   expect(read?.inputs['target-name']?.value).toBe('server target');expect(read?.bookmark).toMatchObject({binding});
   expect(idb.values.size).toBe(1);expect(await other.read()).not.toBeNull();expect(app.state().current).toEqual(submitted);
  }finally{app.connection.dispose();}
 });

 for(const timing of ['before','after'] as const)test(`#816 edits ${timing} the submit callback survive pending-save cleanup with the new baseline`,async()=>{
  const storage=new MemoryStorage(),idb=new DraftIDB(),saved=cropDraft();saved.baseline=await sessionFingerprint(baseline);
  const app=await openFormCoordinator(saved,null,{storage,factory:idb.factory});
  try{
   const gate=idb.holdWrite();app.connection.save();await gate.started;
   const submitted=structuredClone(app.state().current),ongoing=(cropDraft(2).session as typeof baseline);
   app.edit(timing==='before'?ongoing:submitted,timing==='before');
   const done=app.connection.submitted(submitted);
   if(timing==='after')app.edit(ongoing,true);
   app.connection.save();gate.release();await done;
   // Wait for the later autosave's metadata, without another submit that could hide lost edits.
   const key=idbStore(storage,idb).key;
   for(let attempt=0;attempt<100;attempt++){
    if(JSON.parse(storage.getItem(key)??'null')?.session?.feedback?.length===2)break;
    await new Promise(resolve=>setTimeout(resolve,5));
   }
   const read=(await idbStore(storage,idb).read())!;expect(read.reviewDirty).toBe(true);expect(read.baseline).toBe(await sessionFingerprint(submitted));expect(read.session).toEqual(ongoing);
   expect(idb.values.size).toBe(2);expect(JSON.stringify(ongoing)).not.toContain('draft-crop:');
  }finally{app.connection.dispose();}
 });


 for(const failure of ['open','read-abort'] as const)test(`#816 IDB ${failure} retains whole-draft recovery rather than dropping comments`,async()=>{
  const storage=new MemoryStorage(),idb=new DraftIDB(),store=idbStore(storage,idb),value=cropDraft(),warnings:string[]=[];
  await store.write(value);const raw=storage.getItem(store.key);idb.failOpen=failure==='open';idb.failRead=failure==='read-abort';
  const reopen=idbStore(storage,idb,'single:rig',warnings);
  expect(await reopen.read()).toBeNull();expect(reopen.recovery()).toBe(raw);expect(warnings.at(-1)).toContain('remains in storage');
  expect(await reopen.write(draft())).toBe(false);expect(storage.getItem(store.key)).toBe(raw);
 });

 for(const action of ['Download saved local draft','Discard unusable local draft'])test('#825 failed restoration preserves recovery bytes and blocks submit until '+action,async()=>{
  const app=await openDraftReopenScenario({mode:'single',saved:draft(),currentBaseline:singleSession(),currentBinding:binding,corruptStored:true});
  try{
   expect(app.state().conflict).toBe(true);
   expect(app.state().statusText).toBe('Saved draft could not be restored. Your draft has not been deleted. Download or discard it before submitting.');
   expect(app.dialogButtons()).toEqual(['Download saved local draft','Discard unusable local draft']);
   await expect(app.submit()).rejects.toThrow('Resolve the saved local draft conflict');
   expect([...app.storage.values.values()]).toContain('{corrupt saved draft');
   await app.clickInDialog(action);expect(app.state().conflict).toBe(false);
   if(action.startsWith('Download')){expect(await app.downloads()).toEqual([{download:'review-local-draft.json',text:'{corrupt saved draft'}]);expect([...app.storage.values.values()]).toContain('{corrupt saved draft');}
   else expect([...app.storage.values.values()]).not.toContain('{corrupt saved draft');
  }finally{app.connection.dispose();}
 });

  test('#821 parts draft membership is isolated by instance, route, and source without changing finalized rows',async()=>{
  const storage=new MemoryStorage(),scope='parts:instance-a:/parts/a:'+binding.sourceHash,store=new InspectionDraftStore(scope,binding,()=>{},storage);
  const value=draft();value.session={subject:'parts',issues:[{id:'draft-region',summary:'Keep this drawn comment'}]};
  await store.write(value);
  expect((await store.read())?.session).toEqual(value.session);
  for(const otherScope of ['parts:instance-b:/parts/a:'+binding.sourceHash,'parts:instance-a:/parts/b:'+binding.sourceHash])expect(await new InspectionDraftStore(otherScope,binding,()=>{},storage).read()).toBeNull();
  expect(await new InspectionDraftStore(scope,{...binding,sourceHash:'e'.repeat(64)},()=>{},storage).read()).toBeNull();
  expect((await store.read())?.session).toEqual(value.session);
  });

 function partsCropDraft(count=3):LocalInspectionDraft {
  const value=cropDraft(count,190),rows=(value.session as {feedback:any[]}).feedback;
  value.session={subject:'parts',issues:rows.map(row=>({schema:'rig-review-parts-comment/2',id:row.id,summary:row.summary,sourceHash:binding.sourceHash,parts:[{name:'shirt',imageHash:'d'.repeat(64)}],rigRegion:{x:0,y:0,width:10,height:10},imageRegion:null,view:{mode:'assembled',camera:{zoom:1,center:{x:5,y:5},viewport:{width:10,height:10}},cameraSync:false,referenceCamera:null,background:'checker',alpha:false,footprints:false,mesh:false},crop:row.context.comment.crop,nativeCrop:null}))};
  return value;
 }
 test('#821 review crop transport: three near-limit parts crops survive store reload above the inline cap',async()=>{
  const storage=new MemoryStorage(),idb=new DraftIDB(),store=idbStore(storage,idb,'parts:one'),value=partsCropDraft(),original=structuredClone(value);
  expect(new TextEncoder().encode(JSON.stringify(value)).length).toBeGreaterThan(512*1024);
  for(const row of (value.session as any).issues){expect(parsePartsIssue(row,false,true)).toEqual(row);expect(row.crop.png.length).toBeGreaterThan(190000);expect(row.crop.png.length).toBeLessThanOrEqual(200000);}
  expect(await store.write(value)).toBe(true);
  expect(idb.values.size).toBe(3);expect(storage.getItem(store.key)).not.toContain('data:image/png');
  expect(await idbStore(storage,idb,'parts:one').read()).toEqual(original);expect(value).toEqual(original);
 });

 test('#821 parts crop hydration drops only a missing issue and never invents feedback fields',async()=>{
  const storage=new MemoryStorage(),idb=new DraftIDB(),store=idbStore(storage,idb,'parts:one'),value=partsCropDraft(),session=value.session as {subject:string;issues:any[]};
  expect(await store.write(value)).toBe(true);
  const missing=session.issues[1];idb.values.delete(JSON.stringify([store.key,missing.id,missing.crop.sha256]));
  const loaded=await idbStore(storage,idb,'parts:one').read();
  expect(loaded?.session).toEqual({...session,issues:session.issues.filter(row=>row.id!==missing.id)});
  expect(Object.keys(loaded!.session as object)).toEqual(['subject','issues']);
 });
 for(const version of ['1','2'])test(`#821 existing inline parts /${version} draft remains readable before migration`,async()=>{
  const storage=new MemoryStorage(),idb=new DraftIDB(),store=idbStore(storage,idb,'parts:legacy'),value=partsCropDraft(1);
  storage.setItem(store.key,JSON.stringify({...value,schema:'rig-review-local-draft/'+version}));
  expect(await store.read()).toEqual(value);
  expect(await store.write(value)).toBe(true);expect(idb.values.size).toBe(1);expect(await store.read()).toEqual(value);
 });

 test('#821 parts afterInputs restores pending comparison without changing the opening view; clean starts replay nothing',async()=>{
  const source=controllerSource('record-screen'),start=source.indexOf('setupPartsPersistence=async()=>'),begin=source.indexOf('afterInputs:',start),end=source.indexOf(',onConflict:',begin);
  const callback=source.slice(begin+'afterInputs:'.length,end),code=new Bun.Transpiler({loader:'ts'}).transformSync(`const applyInputs=${callback};applyInputs();`);
  const state={mode:'part',opacity:.5},scope={dirty:true,issues:[{}],overlay:{checked:true},opacity:{value:'0.31'},view:'compare',paints:0,partsSubject:{comparison:()=>({...state}),setComparison:(mode:string)=>{state.mode=mode;scope.paints++;},opacity:(value:number)=>{state.opacity=value;scope.paints++;}}};
  const apply=new Function('scope',`with(scope){${code}}`);
  apply(scope);expect(state).toEqual({mode:'overlay',opacity:.31});expect(scope.view).toBe('compare');expect(scope.paints).toBe(2);
  for(const condition of ['clean','no-comments']){
   scope.dirty=condition!=='clean';scope.issues=condition==='no-comments'?[]:[{}];scope.overlay.checked=false;scope.opacity.value='0.12';
   const before={...state},paints=scope.paints;apply(scope);
   expect(state).toEqual(before);expect(scope.paints).toBe(paints);expect(scope.view).toBe('compare');expect(scope.overlay.checked).toBe(true);expect(scope.opacity.value).toBe('0.31');
  }
 });
 test('#821 parts opening ignores historical part and solo UI even on a pending draft',async()=>{
  const source=controllerSource('record-screen'),start=source.indexOf('setupPartsPersistence=async()=>'),begin=source.indexOf('   ui:',start),end=source.indexOf(',afterInputs:',begin);
  const code=new Bun.Transpiler({loader:'ts'}).transformSync(`const adapter={${source.slice(begin,end)}};adapter.restoreUI(saved);return adapter.ui();`);
  const read=new Function('saved',code);
  expect(read({part:'gap',solo:1})).toEqual({});expect(read({part:'front',solo:1})).toEqual({});
 });

 test('#992 pinned parts drafts stored under the legacy instance/route scope restore with crop references, retire the legacy key, and stay deleted after reload',async()=>{
  const storage=new MemoryStorage(),idb=new DraftIDB();
  const legacyScope=`parts:instance-key-1:/jobs/job-1/publications/pub-1/instances/instance-key-1/:${binding.sourceHash}`;
  const newScope=`parts:job-1:draft-1:${binding.sourceHash}`;
  const legacyStore=new InspectionDraftStore(legacyScope,binding,()=>{},storage,Date.now,idb.factory);
  const value=partsCropDraft(2),original=structuredClone(value);
  expect(await legacyStore.write(value)).toBe(true);
  expect(storage.getItem(legacyStore.key)).not.toContain('data:image/png');
  expect(idb.values.size).toBe(2);

  // Control (c9e6a46): opening the new job/draft scope without legacyScopes returns null and loses the unsent pinned parts draft
  const withoutFallback=new InspectionDraftStore(newScope,binding,()=>{},storage,Date.now,idb.factory);
  expect(await withoutFallback.read()).toBeNull();

  // Fixed: one-time legacy read restores the pinned parts rows and their stored IDB crop references, then retires the legacy key on write
  const migratedStore=new InspectionDraftStore(newScope,binding,()=>{},storage,Date.now,idb.factory,[legacyScope]);
  const restored=await migratedStore.read();
  expect(restored).toEqual(original);
  expect(migratedStore.migrated()).toBe(true);
  expect(await migratedStore.write(restored!)).toBe(true);
  expect(storage.getItem(legacyStore.key)).toBeNull();
  expect(storage.getItem(migratedStore.key)).not.toBeNull();

  // Deleting all restored pinned parts comments and reloading keeps 0 rows without resurrecting from the legacy key
  const cleared:LocalInspectionDraft={...restored!,reviewDirty:false,session:{subject:'parts',issues:[]}};
  expect(await migratedStore.write(cleared)).toBe(true);
  const reloadedStore=new InspectionDraftStore(newScope,binding,()=>{},storage,Date.now,idb.factory,[legacyScope]);
  const reloaded=await reloadedStore.read();
  expect((reloaded?.session as {issues:unknown[]})?.issues).toEqual([]);
 });
}
