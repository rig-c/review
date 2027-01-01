import { controllerSource } from './helpers/rig-controller-source.ts';
import { CameraNode, openCompareCamera } from './helpers/compare-camera-687.ts';
import { createRigViewControls } from './helpers/rig-view-controls.ts';
import { sourceFunction } from './helpers/4b-source-probe.ts';
import { createViewControls, labelledControl, actionButton, idlePreviewOnOpen, bookmarkCameraKept } from '../web/view-controls.ts';
import { test, expect } from 'bun:test';
import { readFile } from 'node:fs/promises';
import './view-controls-startup.ts';
import './view-controls-video.ts';
import './view-controls-adapters.ts';
import './view-controls-inspector.ts';
import './view-controls-layers.ts';
import './view-controls-framing.ts';

test('#658 literal actions preserve properties, handler identity, native Event/this and optional disabled setter order',()=>{
 const descriptor=Object.getOwnPropertyDescriptor(globalThis,'document');
 class Action extends EventTarget {
  writes:string[]=[];values:Record<string,unknown>={disabled:false};
  private handler:((this:EventTarget,event?:Event)=>void)|null=null;
  get type(){return this.values.type;}set type(value){this.writes.push('type');this.values.type=value;}
  get textContent(){return this.values.textContent;}set textContent(value){this.writes.push('textContent');this.values.textContent=value;}
  get disabled(){return this.values.disabled;}set disabled(value){this.writes.push('disabled');this.values.disabled=value;}
  get onclick(){return this.handler;}set onclick(value:((this:EventTarget,event?:Event)=>void)|null){this.writes.push('onclick');this.values.onclick=value;this.handler=value;if(value)this.addEventListener('click',value);}
  append(..._children:unknown[]){}
 }
 const created:Action[]=[];
 Object.defineProperty(globalThis,'document',{configurable:true,value:{createElement(tag:string){expect(tag).toBe('button');const value=new Action();created.push(value);return value;}}});
 try{
  const seen:{receiver:unknown;event:unknown}[]=[];
  function click(this:EventTarget,event?:Event){seen.push({receiver:this,event});event?.preventDefault();}
  const actions=[actionButton('<literal> & action',click),actionButton('undefined',click,undefined),actionButton('enabled',click,false),actionButton('disabled',click,true)];
  expect(actions).toHaveLength(created.length);
  for(const [index,value] of actions.entries())expect(Object.is(value,created[index])).toBe(true);
  expect(actions.map(value=>value.type)).toEqual(['button','button','button','button']);
  expect(actions.map(value=>value.textContent)).toEqual(['<literal> & action','undefined','enabled','disabled']);
  expect(actions.map(value=>value.disabled)).toEqual([false,false,false,true]);
  expect(created.map(value=>value.writes)).toEqual([
   ['type','textContent','onclick'],['type','textContent','onclick'],
   ['type','textContent','disabled','onclick'],['type','textContent','disabled','onclick'],
  ]);
  for(const value of created)expect(value.onclick).toBe(click);
  const event=new Event('click',{cancelable:true});
  expect(actions[0]!.dispatchEvent(event)).toBe(false);
  expect(seen).toEqual([{receiver:actions[0],event}]);
  expect(event.defaultPrevented).toBe(true);
  created[1]!.onclick!.call(created[1]!);
  expect(seen[1]).toEqual({receiver:actions[1],event:undefined});
 }finally{if(descriptor)Object.defineProperty(globalThis,'document',descriptor);else Reflect.deleteProperty(globalThis,'document');}
});


test('#659 labelledControl preserves literal trailing space and supplied Node identity in both orders',()=>{
 const descriptor=Object.getOwnPropertyDescriptor(globalThis,'document');
 const created:{tag:string;children:unknown[]}[]=[];
 Object.defineProperty(globalThis,'document',{configurable:true,value:{createElement(tag:string){
  const element={tag,children:[] as unknown[],append(...children:unknown[]){this.children.push(...children);}};
  created.push(element);return element;
 }}});
 try{
  const control={} as HTMLElement,label={} as Node;
  const literal=labelledControl('Kind ',control);
  const nodeFirst=labelledControl(label,control);
  const controlFirst=labelledControl(label,control,true);
  expect(Object.is(literal,created[0])).toBe(true);
  expect(Object.is(nodeFirst,created[1])).toBe(true);
  expect(Object.is(controlFirst,created[2])).toBe(true);
  expect(created.map(item=>item.tag)).toEqual(['label','label','label']);
  expect(created[0]!.children).toEqual(['Kind ',control]);
  expect(created[0]!.children[1]).toBe(control);
  expect(created[1]!.children[0]).toBe(label);expect(created[1]!.children[1]).toBe(control);
  expect(created[2]!.children[0]).toBe(control);expect(created[2]!.children[1]).toBe(label);
 }finally{if(descriptor)Object.defineProperty(globalThis,'document',descriptor);else Reflect.deleteProperty(globalThis,'document');}
});


test('#666 outer select, restore and disposal keep callback timing and current handler ownership',async()=>{
 const source=await readFile(new URL('../web/view-controls.ts',import.meta.url),'utf8'),tabsSource=sourceFunction(source,'bindInspectorTabs');
 const node=(id:string)=>{const attrs=new Map([['aria-selected',String(id==='rig')]]);return {dataset:{inspector:id},tabIndex:0,onclick:null as unknown,onkeydown:null as unknown,setAttribute(k:string,v:string){attrs.set(k,v);},getAttribute(k:string){return attrs.get(k)??null;},focus(){}};};
 const tabs=['rig','playback','feedback'].map(node),panels=tabs.map(t=>({dataset:{inspectorPanel:t.dataset.inspector},hidden:t.dataset.inspector!=='rig'}));
 const mode={dataset:{mode:'playback'},onclick:null as unknown,pressed:'',setAttribute(_k:string,v:string){this.pressed=v;}};
 const document={querySelectorAll:(selector:string)=>selector==='[data-inspector]'?tabs:selector==='[data-mode]'?[mode]:panels};
 const bind=new Function('document',new Bun.Transpiler({loader:'ts'}).transformSync(tabsSource.replace('export function','function'))+';return bindInspectorTabs;')(document);
 const trace:string[]=[],binding=bind(()=>trace.push('after:'+panels.map(p=>p.hidden)),()=>trace.push('before:'+panels.map(p=>p.hidden)));
 binding.select('playback');expect(trace).toEqual(['before:false,true,true','after:true,false,true']);expect(binding.state()).toBe('playback');
 binding.select('playback');expect(trace.length).toBe(4); // Outer same-tab clicks still notify.
 binding.restore('feedback');expect(trace.length).toBe(4);expect(binding.state()).toBe('feedback');expect(mode.pressed).toBe('false');expect(panels.map(p=>p.hidden)).toEqual([true,true,false]);
 binding.restore('missing');expect(binding.state()).toBe('feedback');
 const next=bind(()=>trace.push('next'));binding.dispose();(tabs[0]!.onclick as ()=>void)();expect(trace.at(-1)).toBe('next');
 next.dispose();expect(tabs.every(t=>t.onclick===null&&t.onkeydown===null)).toBe(true);expect(mode.onclick).toBeNull();
 next.select('playback');expect(panels.map(p=>p.hidden)).toEqual([false,true,true]);
});


test('#671 scoped activation reveals already-selected tabs and keyboard destinations after focus, while restore and disposal never reveal',async()=>{
 const source=await readFile(new URL('../web/view-controls.ts',import.meta.url),'utf8'),tabsSource=sourceFunction(source,'bindInspectorTabs'),trace:string[]=[];
 const make=(id:string)=>{const attrs=new Map([['aria-selected',String(id==='rig')]]);return {id,onclick:null as unknown,onkeydown:null as unknown,tabIndex:0,setAttribute(k:string,v:string){attrs.set(k,v);},getAttribute(k:string){return attrs.get(k)??null;},focus(){trace.push('focus:'+id);}};};
 const buttons=['rig','playback'].map(make),panels=buttons.map(button=>({hidden:button.id!=='rig'}));
 const bind=new Function(new Bun.Transpiler({loader:'ts'}).transformSync(tabsSource.replace('export function','function'))+';return bindInspectorTabs;')();
 const binding=bind(()=>trace.push('changed'),()=>trace.push('before'),{tabs:buttons.map((button,index)=>({id:button.id,button,panels:[panels[index]],attribute:'aria-selected'})),panels,initialize:true,reveal:(id:string)=>trace.push('reveal:'+id)});
 binding.restore('playback');expect(trace).toEqual(['changed']);trace.length=0;
 (buttons[1]!.onclick as ()=>void)();expect(trace).toEqual(['reveal:playback']);
 trace.length=0;const key=Object.assign(new Event('keydown',{cancelable:true}),{key:'ArrowLeft'});(buttons[1]!.onkeydown as (event:Event)=>void)(key);
 expect(key.defaultPrevented).toBe(true);expect(trace).toEqual(['focus:rig','before','changed','reveal:rig']);expect(panels.map(panel=>panel.hidden)).toEqual([false,true]);
 trace.length=0;binding.restore('rig');expect(trace).toEqual([]);binding.dispose();binding.select('rig');expect(trace).toEqual([]);
});


test('#671 shared group composition and #1282 Compare 1:1 match Rig controls and camera sync',async()=>{
 const app=await openCompareCamera();
 const previous=Object.getOwnPropertyDescriptor(globalThis,'document');
 class Element extends CameraNode {
  id='';className='';textContent='';dataset:Record<string,string>={};children:any[]=[];attrs=new Map<string,string>();
  constructor(readonly tagName:string){super();}
  append(...nodes:any[]){this.children.push(...nodes);}
  setAttribute(key:string,value:string){this.attrs.set(key,value);}removeAttribute(key:string){this.attrs.delete(key);}
  click(){this.onclick?.();}
 }
 Object.defineProperty(globalThis,'document',{configurable:true,value:{createElement:(tag:string)=>new Element(tag)}});
 try{
  const controls=createRigViewControls(undefined,false,true),group=controls.zoomGroup as unknown as Element;
  const rigControls=createRigViewControls();
  expect(group.tagName).toBe('div');expect(group.className).toBe('zoom-controls');
  expect(group.children.map(node=>node.id)).toEqual(['zoom-in','zoom-out','fit','native-one','view-menu','zoom-value']);
  expect(group.children.map(node=>node.id)).toEqual((rigControls.zoomGroup as unknown as Element).children.map(node=>node.id));
  expect(controls.zoomButtons.map(button=>button.textContent)).toEqual(['Zoom in','Zoom out','Fit']);
  expect(group.children).toContain(controls.value);
  for(const button of controls.zoomButtons)expect(group.children).toContain(button);
  expect(controls.nativeOne.textContent).toBe('1:1');
  expect(group.children).toContain(controls.nativeOne);
  app.nodes.set('native-one',controls.nativeOne as unknown as Element);
  const dispose=app.viewport.bindControls();
  try{
   app.pan('b',30,20);
   controls.nativeOne.click();
   expect(app.state().scales.b).toBeCloseTo(1,12);
   for(const target of ['a','reference'])expect(app.signature(target)).toEqual(app.signature('b'));

   app.sync(false);
   app.pan('a',20,30);app.zoom(1.25,'reference');
   app.activate('b');app.zoom(1.25);
   const a=app.signature('a'),reference=app.signature('reference');
   controls.nativeOne.click();
   expect(app.state().scales.b).toBeCloseTo(1,12);
   expect(app.signature('a')).toEqual(a);
   expect(app.signature('reference')).toEqual(reference);
  }finally{dispose();}
 }finally{if(previous)Object.defineProperty(globalThis,'document',previous);else Reflect.deleteProperty(globalThis,'document');}
});

test('#709 a job rig subject keeps idle looping after a restored inspection; the standalone review keeps the restored frame paused', async () => {
  expect(idlePreviewOnOpen(false, false)).toBe(true);
  expect(idlePreviewOnOpen(true, false)).toBe(false);
  expect(idlePreviewOnOpen(false, true)).toBe(true);
  expect(idlePreviewOnOpen(true, true)).toBe(true);
  // The open path in main.ts gates the automatic idle preview on this decision, with the job host as `hosted`.
  const main = await Bun.file(new URL('../web/main.ts', import.meta.url)).text();
  expect(main.match(/if\(idlePreviewOnOpen\(restored,!!host\)&&canRepeatIdle\(\)&&automaticIdlePreview\(/g)?.length).toBe(1);
  const standalone=main;
  expect(standalone.includes('if(!restored&&canRepeatIdle()')).toBe(false);
});

test('#709 a job rig subject opens at Fit over a restored bookmark camera; the standalone review and later view links keep it', async () => {
  expect(bookmarkCameraKept(true, false)).toBe(true);
  expect(bookmarkCameraKept(false, false)).toBe(true);
  expect(bookmarkCameraKept(false, true)).toBe(true);
  expect(bookmarkCameraKept(true, true)).toBe(false);
  const main = controllerSource('inspection-screen');
  // The open-time restore passes the decision, the camera writes sit behind it, and a dropped camera requests the Fit after restoring.
  expect(main.match(/bookmarkCameraKept\(inspectionOpening,!!host\)/g)?.length).toBe(1);
  expect(main).toContain('if(keepCamera){viewport.cancelFit();');
  expect(main).toContain('}finally{viewport.state.cameraRestoring=false;}\n if(!keepCamera){viewport.requestFit();fitCamera();}');
  expect(main).toContain('inspectionOpening=true;try{');
});

test('#830 question A → B → close restores the original shared switch and retires old handlers',async()=>{
 const {recordScreenDom}=await import('./helpers/job-record-screen-fixture.ts');
 const dom=await recordScreenDom();
 try{
  const selected:string[]=[];
  const controls=createViewControls({layout:'rigStep1',viewSwitch:{currentMode:'rig',groups:[{modes:[{id:'rig',labelKey:'Rig',pressed:true},{id:'reference',labelKey:'Reference',pressed:false}]}],onChange:id=>selected.push(id)}});
  const group=controls.zoomGroup!,zoom=[...controls.zoomButtons,controls.nativeOne!];
  const config=(id:string)=>({currentMode:id,groups:[{modes:[{id,labelKey:id,pressed:true}]}],onChange:()=>selected.push(id)});
  const closeA=controls.replaceViewSwitch(config('question-A'));
  expect(controls.viewModeIds).toEqual(['question-A']);
  const retired=controls.viewSwitch!.querySelector('button')!;retired.click();
  closeA();const closeB=controls.replaceViewSwitch(config('question-B'));
  expect(controls.viewModeIds).toEqual(['question-B']);
  expect(retired.onclick).toBeNull();
  controls.viewSwitch!.querySelector('button')!.click();closeB();closeB();
  expect(controls.viewModeIds).toEqual(['rig','reference']);
  expect([...group.children].filter(node=>zoom.includes(node as HTMLButtonElement))).toEqual(zoom);
  expect(selected).toEqual(['question-A','question-B']);
  controls.viewSwitch!.querySelector('button')!.click();expect(selected.at(-1)).toBe('rig');
 }finally{dom.restore();}
});
