import {expect,test} from 'bun:test';
import type {JobPublishedChestLandmark} from '../src/job-contract.ts';
import {bindChestEditor,bustInputId,bustLandmarkFields} from '../web/chest-editor.ts';
import {bindJobChestDraft} from '../web/chest-editor-job-draft.ts';
import {chestRowId} from '../web/chest-regions-tool.ts';

class Control extends EventTarget {
 value='';
 dataset:Record<string,string>={};
 classList={toggle(){}};
 querySelectorAll(){return [];}
 setAttribute(){}
 removeAttribute(){}
}

function withCircleEditor(run:(input:(value:string)=>void,ellipse:()=>string[],refusals:string[],changes:()=>number)=>void){
 const controls=new Map<string,Control>();
 const control=(id:string)=>{
  let node=controls.get(id);
  if(!node){node=new Control();controls.set(id,node);}
  return node;
 };
 const row=(field:Parameters<typeof chestRowId>[1])=>control(chestRowId(0,field));
 row('cx').value='50';row('cy').value='30';row('ax').value='10';row('ay').value='20';
 row('clip').value='55';row('band').value='4';
 const getElementById=(id:string)=>control(id) as unknown as HTMLElement;
 const root={getElementById,querySelectorAll:<E extends Element>()=>[] as unknown as NodeListOf<E>};
 const pane=getElementById('pane'),refusals:string[]=[];
 let changes=0;
 const globals={document:new EventTarget(),window:new EventTarget(),MutationObserver:class{observe(){}disconnect(){}}};
 const saved=Object.keys(globals).map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)] as const);
 try{
  for(const [key,value] of Object.entries(globals))Object.defineProperty(globalThis,key,{value,configurable:true});
  const editor=bindChestEditor({
   root,pane,canvas:pane,inspector:()=>'rig',project:()=>null,
   mapping:()=>({available:true,basis:'test',crop:{w:100,h:100},toWorld:(x,y)=>({x,y})}),
   changed(){changes++;},message(text,error){if(error)refusals.push(text);},download(){},apply(){},reset(){},
  });
  try{
   const input=(value:string)=>{
    const id=bustInputId('r','r');
    const event=new Event('input');
    Object.defineProperty(event,'target',{value:{id,value}});
    control('chest-editor-bar').dispatchEvent(event);
   };
   const ellipse=()=>[row('ax').value,row('ay').value,row('clip').value];
   run(input,ellipse,refusals,()=>changes);
  }finally{editor.dispose();}
 }finally{
  for(const [key,descriptor] of saved){
   if(descriptor)Object.defineProperty(globalThis,key,descriptor);
   else Reflect.deleteProperty(globalThis,key);
  }
 }
}

test('a finite radius that overflows the scaled ellipse refuses the whole write',()=>withCircleEditor((input,ellipse,refusals,changes)=>{
 input(String(Number.MAX_VALUE));
 expect(ellipse()).toEqual(['10','20','55']);
 expect(changes()).toBe(0);
 expect(refusals).toEqual(['CHEST_REGION_VALUE_INVALID non-finite number']);

 input('12');
 expect(ellipse()).toEqual(['12','24','56']);
 expect(changes()).toBe(1);
}));

test('an empty or nonfinite radius leaves the ellipse fields alone',()=>withCircleEditor((input,ellipse,refusals,changes)=>{
 for(const value of ['','NaN','Infinity','-Infinity'])input(value);
 expect(ellipse()).toEqual(['10','20','55']);
 expect(changes()).toBe(0);
 expect(refusals).toEqual([]);
}));

test('restored landmark drafts keep literal target names and ignore malformed rows and other source revisions',()=>{
 let seed:JobPublishedChestLandmark={
  skin:'constructor',slot:'__proto__',attachment:'toString',basis:'setup',
  source:{hash:'a'.repeat(64),configHash:'b'.repeat(64),frame:{width:100,height:100}},
  bust:{apex_r:[10,20],apex_l:[90,20],alpha:0.22,clearance:3.8},
 };
 const keyFor=(edit:JobPublishedChestLandmark)=>JSON.stringify([edit.skin,edit.slot,edit.attachment,edit.source.hash]);
 const nodes=new Map<string,{value:string;defaultValue:string;min:string;max:string;step:string}>();
 const field=(id:string)=>{
  if(!nodes.has(id))nodes.set(id,{value:'',defaultValue:'',min:'',max:'',step:''});
  return nodes.get(id)! as unknown as HTMLInputElement;
 };
 const draft=bindJobChestDraft(field,{
  seeds:()=>[seed],selected:()=>seed,keyFor,createEdit:(target,bust)=>({...target,bust}),
 });
 const values={...bustLandmarkFields(seed.bust),'lm-bone_r':'','lm-bone_l':'','lm-cleavage-x':'','lm-cleavage-y':'','lm-apex_r-x':'11'};
 const stored=(entry:unknown)=>JSON.stringify([[keyFor(seed),entry]]);
 for(const malformed of [null,[],{...values,'lm-apex_r-x':11},Object.fromEntries(Object.entries(values).filter(([id])=>id!=='lm-bone_l'))]){
  draft.restoreDraft(stored(malformed));
  expect(draft.edits().edits).toEqual([]);
  expect(draft.text()).toBeNull();
 }

 const good=stored(values);
 draft.restoreDraft(good);
 expect(draft.edits().edits[0]?.bust.apex_r).toEqual([11,20]);
 seed={...seed,source:{...seed.source,hash:'c'.repeat(64)}};
 draft.restoreDraft(good);
 expect(draft.edits().edits).toEqual([]);
 expect(field('lm-apex_r-x').value).toBe('10');
});
