import {expect,test} from 'bun:test';
import {stageDraftBinding} from '../web/stage-draft-binding.ts';
import {captureDraftControls} from '../web/stage-draft-controls.ts';
import {bindStageDraft} from '../web/stage-draft.ts';

const buildId='inspected',sourceHash='stage-source';
const row=(part='torso')=>({part,slot:part,skin:'default',attachment:part,vertices:4,triangles:2});
const payload=(mappings:unknown=[row()])=>({sourceHash,draft:{buildId,mappings}});

function screen(response:unknown,part='torso'){
 const changes:string[]=[];
 const label={textContent:''};
 const ports={
  screenUrl:new URL('https://review.invalid/'),access:{route:(path:string)=>path},
  stageLoadInputs:()=>{throw Error('unexpected load');},stageDraftRequestToken:0,inspectedModel:{},rebuildStatus:{parts:[{name:part}]},layers:{mesh:true},
  api:async()=>response,pause:()=>changes.push('pause'),seek:()=>{},showInspector:()=>{},
  parts:{select:()=>changes.push('select'),value:()=>({identity:{skin:'default',attachment:part}})},
  screenDom:{getElementById:()=>label},rebindChestPart:()=>{},message:()=>{},redrawOverlay:()=>{},
  readOnly:null as string|null,stageDraftSelection:null as Parameters<typeof bindStageDraft>[0]['stageDraftSelection'],
 };
 const stage=bindStageDraft(ports as unknown as Parameters<typeof bindStageDraft>[0]);
 return {ports,changes,stage,open:()=>stage.openStageCorrection({part,sourceHash,buildId,instrument:'mesh'})};
}

const missing=[row()];
missing.length=2;
for(const [name,value] of Object.entries({
 null:null, absent:{sourceHash,draft:{buildId}}, sparse:payload(missing),
 inherited:Object.create(payload()), inheritedRow:payload([Object.create(row())]),
 duplicate:payload([row(),{...row(),skin:'other'}]),
 wrongFlag:{sourceHash,draft:{buildId,mappings:[row()],inspectionOnly:0}},
 negative:payload([{...row(),vertices:-1}]), nonfinite:payload([{...row(),triangles:NaN}]),
 overflow:payload([{...row(),vertices:Number.MAX_SAFE_INTEGER+1}]),
})){
 test('draft refuses '+name+' before changing the inspected stage',async()=>{
  const {open,changes}=screen(value);
  await expect(open()).rejects.toThrow('STAGE_DRAFT_MISMATCH');
  expect(changes).toEqual([]);
 });
}

test('an inspected draft rechecks write access after awaiting its source',async()=>{
 const {open,ports,changes}=screen(payload());
 const pending=open();
 ports.readOnly='locked';
 await expect(pending).rejects.toThrow('locked');
 expect(changes).toEqual([]);
});

test('only an own stage hash can authorize preparation even without a requested hash',async()=>{
 const {stage}=screen({draft:payload().draft});
 await expect(stage.prepareStageDraftBuild(buildId,'model-hash',{
  target:{buildId,sha256:'model-hash',url:'https://review.invalid/assets/model',prefix:'/assets/'},
 })).rejects.toThrow('STAGE_DRAFT_MISMATCH');
});

test('literal prototype names select their own matching row, and stale opens never pause',async()=>{
 for(const part of ['constructor','__proto__']){
  const {ports,open,changes}=screen(payload([row(),row(part)]),part);
  const pending=open();
  ports.stageDraftRequestToken++;
  await expect(pending).rejects.toThrow('STAGE_DRAFT_STALE');
  expect(changes).toEqual([]);
  await open();
  expect(ports.stageDraftSelection).toEqual({part,slot:part,skin:'default',attachment:part,sourceHash,buildId});
 }
});

test('scratch model URLs cannot name a different build or leave the instance',()=>{
 const {stage}=screen(null),id='a'.repeat(64),hash='b'.repeat(64);
 const model='/rebuild/'+id+'/skeleton.model.json';
 expect(stage.draftScratchTarget(id,model,hash).url).toBe('https://review.invalid'+model);
 for(const url of [model.replace(id,hash),'/rebuild/'+id+'/../other/model','/assets/skeleton.model.json']){
  expect(()=>stage.draftScratchTarget(id,url,hash)).toThrow('STAGE_DRAFT_MISMATCH');
 }
});

test('a superseded scratch lookup cannot resume preparation after the applied stage disappears',async()=>{
 const id='a'.repeat(64),modelHash='b'.repeat(64);
 const ports={
  api:async(path:string)=>{
   if(path==='/api/stage-parts')return {sourceHash,draft:{buildId:id,mappings:[row()]}};
   ports.appliedOnStage=null;
   return {id,status:'built',build:{modelHash,modelUrl:'/rebuild/'+id+'/skeleton.model.json'}};
  },
  appliedOnStage:{buildId:id,modelHash} as {buildId:string;modelHash:string}|null,
 };
 const stage=bindStageDraft(ports as unknown as Parameters<typeof bindStageDraft>[0]);
 await expect(stage.prepareStageDraftBuild(id,modelHash)).rejects.toThrow('STAGE_DRAFT_STALE');
});

test('a scratch job must own its built identity and model URL',async()=>{
 const id='a'.repeat(64),modelHash='b'.repeat(64);
 const build={modelHash,modelUrl:'/rebuild/'+id+'/skeleton.model.json'};
 const job={id,status:'built',build};
 for(const response of [Object.create(job),{...job,build:Object.create(build)}]){
  const ports={
   appliedOnStage:{buildId:id,modelHash},screenUrl:new URL('https://review.invalid/'),access:{route:(path:string)=>path},
   api:async(path:string)=>path==='/api/stage-parts'?{sourceHash,draft:{buildId:id,mappings:[row()]}}:response,
   stageLoadInputs:()=>{throw Error('unexpected load');},
  };
  const stage=bindStageDraft(ports as unknown as Parameters<typeof bindStageDraft>[0]);
  await expect(stage.prepareStageDraftBuild(id,modelHash)).rejects.toThrow('STAGE_DRAFT_MISMATCH');
 }
});

test('opening an unchanged draft twice does not replace its label text node',async()=>{
 const {ports,open}=screen(payload());
 let writes=0,value='';
 ports.screenDom.getElementById=()=>({get textContent(){return value;},set textContent(text:string){writes++;value=text;}});
 await open();
 await open();
 expect(value.length).toBeGreaterThan(0);
 expect(writes).toBe(1);
});

test('re-reading a binding distinguishes stale source, mismatched mesh and inspection-only refusal',()=>{
 const first=stageDraftBinding(payload(),buildId,null);
 const read=(response:unknown)=>stageDraftBinding(response,buildId,first.mapping.part,first.sourceHash,first.mapping);
 expect(()=>read({...payload(),sourceHash:'other'})).toThrow('STAGE_DRAFT_STALE');
 expect(()=>read(payload([{...row(),skin:'other'}]))).toThrow('STAGE_DRAFT_MISMATCH');
 expect(()=>read({...payload(),draft:{...payload().draft,inspectionOnly:true}})).toThrow('PARTS_VERDICT_READ_ONLY');
 expect(()=>read({draftUnavailable:'STAGE_DRAFT_NO_MESH'})).toThrow('STAGE_DRAFT_NO_MESH');
});

test('rollback restores the same option nodes, selection and status',()=>{
 const original={value:'idle'};
 const select={value:'idle',childNodes:[original],disabled:false,
  replaceChildren(...options:{value:string}[]){this.childNodes=options;this.value='';}};
 const state={id:'player-state',hidden:false,disabled:false,textContent:'ready'};
 const controls=captureDraftControls({
  querySelectorAll:()=>[],
  getElementById:(id:string)=>id==='animation-select'?select:id==='player-state'?state:null,
 } as unknown as Parameters<typeof captureDraftControls>[0]);
 controls.updateAnimations([]);
 expect(select.disabled).toBe(true);
 state.textContent='changed';
 controls.restore();
 expect(select.childNodes[0]).toBe(original);
 expect([select.value,select.disabled,state.textContent]).toEqual(['idle',false,'ready']);
});
