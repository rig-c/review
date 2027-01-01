import {expect,test} from 'bun:test';
import type {JobPublishedChestLandmark} from '../src/job-contract.ts';
import {bindChestEditor,bindChestForm,chestMarkers,landmarkInputId} from '../web/chest-editor.ts';

test('form abort removes both render listeners, keeping only the current export handler',()=>{
 const form=new EventTarget(),button={onclick:null as (()=>void)|null};
 const renders:string[]=[],exports:string[]=[];
 const mount=(name:string,signal:AbortSignal)=>bindChestForm({
  el:<T extends HTMLElement>()=>form as T,button:()=>button as unknown as HTMLButtonElement,
  render:()=>{renders.push(name);},exportChest:async()=>{exports.push(name);},signal,
 });
 const fire=()=>{form.dispatchEvent(new Event('input'));form.dispatchEvent(new Event('change'));button.onclick?.();};
 const first=new AbortController(),second=new AbortController();
 mount('first',first.signal);fire();
 mount('second',second.signal);first.abort();fire();
 mount('aborted',first.signal);fire();
 second.abort();fire();
 expect(renders).toEqual(['first','first','second','second','second','second']);
 expect(exports).toEqual(['first','second','second']);
 expect(button.onclick).toBeNull();
});

class Control extends EventTarget {
 value='';
 dataset:Record<string,string>={};
 classList={toggle(){},remove(){}};
 parentElement={prepend(){}};
 getAttribute(){return null;}
 defaultValue='';
 captured=new Set<number>();
 setPointerCapture(id:number){this.captured.add(id);}
 hasPointerCapture(id:number){return this.captured.has(id);}
 releasePointerCapture(id:number){this.captured.delete(id);}
 setAttribute(){}
 removeAttribute(){}
 closest(){return null;}
 querySelectorAll(){return [];}
 getBoundingClientRect(){return {left:0,top:0};}
}

const mapping={available:true as const,basis:'test',crop:{w:100,h:100},toWorld:(x:number,y:number)=>({x,y})};

function withControls(run:(get:(id:string)=>Control)=>void){
 const controls=new Map<string,Control>();
 const get=(id:string)=>{
  if(!controls.has(id))controls.set(id,new Control());
  return controls.get(id)!;
 };
 const globals={
  window:new EventTarget(),document:Object.assign(new EventTarget(),{getElementById:get,querySelectorAll:()=>[]}),
  Element:Control,MutationObserver:class{observe(){}disconnect(){}},
  getComputedStyle:()=>({getPropertyValue:()=>''}),
 };
 const saved=Object.keys(globals).map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)] as const);
 try{
  for(const [key,value] of Object.entries(globals))Object.defineProperty(globalThis,key,{value,configurable:true});
  run(get);
 }finally{
  for(const [key,descriptor] of saved){
   if(descriptor)Object.defineProperty(globalThis,key,descriptor);
   else Reflect.deleteProperty(globalThis,key);
  }
 }
}

test('editor disposal releases its landmark drag and old control listeners before remount',()=>withControls(get=>{
 const pane=get('pane');
 get('bust-mode').value='landmarks';
 const events:string[]=[];
 const mount=(name:string)=>bindChestEditor({
  pane:pane as unknown as HTMLElement,canvas:pane as unknown as HTMLElement,project:()=>(x,y)=>({x,y}),mapping:()=>mapping,
  changed:()=>events.push(name),download:()=>events.push(name),apply:()=>events.push(name),
  reset:()=>events.push(name),message(){},inspector:()=>'rig',
 });
 const click=(id:string)=>get(id).dispatchEvent(new Event('click'));
 const old=mount('old');
 click('chest-edit');
 pane.setPointerCapture(99);
 pane.dispatchEvent(Object.assign(new Event('pointerdown'),{isPrimary:true,button:0,pointerId:1,clientX:10,clientY:25}));
 expect(pane.hasPointerCapture(1)).toBe(true);
 old.dispose();
 events.length=0;
 const current=mount('new');
 try{
  for(const id of ['chest-edit','bust-download','bust-apply','bust-reset'])click(id);
  expect(events).toEqual(['new','new','new','new']);
  expect([...pane.captured]).toEqual([99]);
  expect(pane.dataset.chestHover).toBeUndefined();
 }finally{current.dispose();}
}));

test('markers and cleavage guides share one field snapshot and omit incomplete or nonfinite points',()=>withControls(get=>{
 const calls:string[]=[];
 get(landmarkInputId('apex_r','x')).value='-2';
 get(landmarkInputId('apex_r','y')).value='7';
 get(landmarkInputId('apex_l','x')).value='Infinity';
 get(landmarkInputId('apex_l','y')).value='10';
 get(landmarkInputId('cleavage','x')).value='30';
 get(landmarkInputId('cleavage','y')).value='20';
 const read=()=>chestMarkers(mapping,{active:()=>true,mode:()=>'landmarks',armed:()=>null},id=>{calls.push(id);return get(id);});
 const markers=read();
 expect(markers.map(marker=>marker.at)).toEqual([{x:-2,y:7},{x:30,y:20}]);
 expect(markers[1]!.guideTo).toEqual([markers[0]!.at]);
 expect(calls).toHaveLength(6);
 get(landmarkInputId('apex_r','x')).value='';
 expect(read()[0]!.guideTo).toEqual([]);
}));

test('sparse published targets restore only matching draft coordinates and retain newer pending edits',()=>withControls(get=>{
 const seed:JobPublishedChestLandmark={
  skin:'constructor',slot:'__proto__',attachment:'toString',basis:'setup',
  source:{hash:'a'.repeat(64),configHash:'b'.repeat(64),frame:{width:100,height:100}},
  bust:{apex_r:[10,20],apex_l:[90,20]},
 };
 const seeds:JobPublishedChestLandmark[]=[];
 const pane=get('pane') as unknown as HTMLElement;
 const bar=get('chest-editor-bar');
 get('lm-alpha').defaultValue='0.22';
 get('lm-clearance').defaultValue='3.8';
 const editor=bindChestEditor({
  pane,canvas:pane,project:()=>null,mapping:()=>mapping,inspector:()=>'rig',
  job:{hasPublishedSpec:()=>true,seeds:()=>seeds,selection:()=>seed,download(){}},
  changed(){},download(){},apply(){},reset(){},message(){},
 });
 try{
  expect(editor.jobEdits()!.edits).toEqual([]);
  seeds[1]=seed;
  editor.syncJobTarget();
  const x=get('lm-apex_r-x');
  const edit=(value:string)=>{
   x.value=value;
   const event=new Event('input');
   Object.defineProperty(event,'target',{value:{id:'lm-apex_r-x'}});
   bar.dispatchEvent(event);
  };
  for(const value of ['-1','100.00390625','NaN','Infinity','1.001','']){
   edit(value);
   expect(editor.jobEdits()!.edits).toEqual([]);
  }
  edit('0');
  const saved=editor.jobDraftText();
  get('bust-reset').dispatchEvent(new Event('click'));
  expect(x.value).toBe('10');
  editor.restoreJobDraft(saved);
  expect(x.value).toBe('0');
  const pending=editor.jobEdits()!;
  expect(pending.edits[0]?.bust.apex_r).toEqual([0,20]);
  edit('100');
  pending.clear(pending.edits);
  expect(editor.jobEdits()!.edits[0]?.bust.apex_r).toEqual([100,20]);
  seeds[1]={...seed,source:{...seed.source,hash:'c'.repeat(64)}};
  editor.restoreJobDraft(saved);
  expect(editor.jobDraftText()).toBeNull();
  expect(x.value).toBe('10');
 }finally{editor.dispose();}
}));
