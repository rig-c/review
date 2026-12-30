import {expect,test} from 'bun:test';
import {readFileSync} from 'node:fs';
import {AnimationInspectionPanel} from '../web/animation-inspection.ts';
import {sha256,StubElement} from './helpers/animation-ops-fixture.ts';

const text=readFileSync(new URL('./fixtures/motion/demo.json',import.meta.url),'utf8');
const keys=[{time:0,value:0,curve:[.0875,0,.2625,10]},{time:.35,value:10}];
const target={name:'head',timelines:[{name:'rotate',keys}]};
function model(bone:unknown=target){
 return {spec:'rigc-compiled/3',bones:[{name:'head'}],slots:[],animations:[
  {name:'tilt',duration:1.6,bones:[bone],slots:[]},
  {name:'look_l',duration:1.8,bones:[],slots:[]},
 ]};
}

function fixture(){
 const host=new StubElement('section'),seeks:number[]=[];
 const createElement=(tag:string)=>new StubElement(tag);
 const previous=Object.getOwnPropertyDescriptors(globalThis);
 Object.defineProperties(globalThis,{
  window:{configurable:true,value:new EventTarget()},
  document:{configurable:true,value:{activeElement:null,createElement,createElementNS:(_:string,tag:string)=>createElement(tag)}},
 });
 const panel=new AnimationInspectionPanel({
  host:host as unknown as HTMLElement,stage:createElement('div') as unknown as HTMLElement,
  seek:t=>seeks.push(t),select:()=>{},project:(x,y)=>({x,y}),enabled:()=>true,
  apply:async()=>{},preview:()=>{},
 });
 panel.loadSource({available:true,path:'animations.json',reason:null,sha256:sha256(text),text,easings:{}});
 panel.model(model(),'tilt');
 panel.update(.2,1.6);
 return {host,panel,seeks,[Symbol.dispose](){
  panel.dispose();
  for(const key of ['window','document'] as const){
   const descriptor=previous[key];
   if(descriptor)Object.defineProperty(globalThis,key,descriptor);
   else Reflect.deleteProperty(globalThis,key);
  }
 }};
}

function pointer(node:StubElement,type:string,clientX:number){
 const event=new Event(type,{cancelable:true});
 Object.assign(event,{isPrimary:true,button:0,pointerId:7,clientX,clientY:90});
 node.dispatchEvent(event);
}

test('empty timelines clear prior keys and curve samples',()=>{
 using f=fixture();
 expect(f.host.querySelectorAll('.animation-key')).toHaveLength(2);
 f.panel.model(model({name:'head',timelines:[]}),'tilt');
 expect(f.panel.overlaidInspection()?.tracks).toEqual([]);
 expect(f.host.querySelectorAll('.animation-key')).toHaveLength(0);
 expect(f.host.querySelector('[data-curve-channel]')?.disabled).toBe(true);
 expect(f.host.querySelector('[data-curve-readout]')?.dataset.channelValue).toBeUndefined();
});

test('missing timelines refuse the new model and discard the old plot',()=>{
 using f=fixture();
 f.panel.model(model({name:'head'}),'tilt');
 expect(f.panel.overlaidInspection()).toBeNull();
 expect(f.host.querySelector('[data-inspection-status]')?.textContent).toBe('ANIMATION_INSPECTION_UNAVAILABLE: invalid bones target');
 expect(f.host.querySelector('[data-curve-plot]')?.children).toHaveLength(0);
});

test('non-finite stored samples are refused by name',()=>{
 using f=fixture();
 for(const value of [NaN,Infinity,-Infinity]){
  f.panel.model(model({name:'head',timelines:[{name:'rotate',keys:[{time:0,value}]}]}),'tilt');
  expect(f.panel.overlaidInspection()).toBeNull();
  expect(f.host.querySelector('[data-inspection-status]')?.textContent).toBe('ANIMATION_INSPECTION_UNAVAILABLE: invalid channel value');
 }
});

test('non-finite clock samples leave the last valid playhead intact',()=>{
 using f=fixture();
 for(const [time,duration] of [[NaN,1.6],[.5,Infinity]] as const){
  expect(()=>f.panel.update(time,duration)).toThrow('ANIMATION_NUMBER_NONFINITE');
  expect(f.host.querySelector('[data-curve-time]')?.value).toBe('0.2');
  expect(f.host.querySelector('[data-curve-time]')?.max).toBe('1.6');
  f.panel.setZoom(2);
  expect(f.host.querySelector('[data-insert-time]')?.value).toBe('0.2');
 }
});

test('late curve moves cannot edit a reselected clip after rapid swaps',()=>{
 using f=fixture();
 const doc=model(),plot=f.host.querySelector('[data-curve-plot]')!;
 Object.assign(plot,{getScreenCTM:()=>({inverse:()=>({a:1,b:0,c:0,d:1,e:0,f:0})})});
 pointer(plot.querySelector('[data-curve-handle]')!,'pointerdown',80);
 expect(f.panel.selectedKeyInfo()?.animation).toBe('tilt');
 f.panel.model(doc,'look_l');
 f.panel.model(doc,'tilt');
 pointer(plot,'pointermove',130);
 pointer(plot,'pointerup',130);
 expect(f.panel.selectedKeysInfo()).toEqual([]);
 expect(f.panel.ops()).toEqual([]);
 pointer(plot.querySelector('[data-curve-handle]')!,'pointerdown',80);
 pointer(plot,'pointermove',130);
 pointer(plot,'pointerup',130);
 expect(f.panel.ops()[0]?.op).toBe('set_key_curve');
});

test('ruler clamps both extremes to playback and ignores moves after cancel',()=>{
 using f=fixture();
 const ruler=f.host.querySelector('[data-animation-ruler-track]')!;
 pointer(ruler,'pointerdown',-100);
 pointer(ruler,'pointermove',ruler.clientWidth*2);
 pointer(ruler,'pointercancel',10);
 pointer(ruler,'pointermove',20);
 expect(f.seeks).toEqual([0,1.6]);
});

test('stage poses at the origin are inert and missing bones cannot change the draft',()=>{
 using f=fixture();
 const before=f.panel.ops().slice();
 const origin=f.panel.boneWorldMatrix('head');
 expect(f.panel.poseBoneOnStage('missing','rotate',1,1)).toMatchObject({ok:false,error:expect.stringContaining('ANIMATION_BONE_NO_TRACK')});
 expect(f.panel.ops()).toEqual(before);
 expect(f.panel.poseBoneOnStage('head','rotate',origin.x,origin.y)).toMatchObject({ok:true});
 expect(f.panel.ops()).toEqual(before);
 expect(f.panel.poseBoneOnStage('head','rotate',origin.x,origin.y+10)).toMatchObject({ok:true});
 expect(f.panel.ops().length).toBeGreaterThan(before.length);
});
