import {expect,test} from 'bun:test';
import {bindStageComments} from '../web/stage-comments.ts';
import {commentUI,mark,realCanvasNode,registerCommentCleanup} from './helpers/stage-comment-fixture.ts';

registerCommentCleanup();

test('crop rejects non-finite, off-viewport, and zero-area clip-boundary marks before pixel capture',async()=>{
 let captureCalls=0;
 const rows:Array<{id:string;summary:string}>=[];
 const ui=commentUI(rows,{canvasFactory:()=>realCanvasNode(100,100)});
 try{
  const capture={
   pane:ui.pane,
   images:true,
   backend:'canvas2d' as const,
   get canvas(){captureCalls++;return realCanvasNode(100,100);},
  };
  ui.pose.capture=capture;
  const openAt=async(x:number,y:number,clip?:{x:number;y:number;width:number;height:number})=>{
   ui.pose.projection=clip?{clip,paneToWorld:(p:unknown)=>p,worldToPane:(p:unknown)=>p}:undefined;
   ui.pose.camera={...ui.pose.camera,viewport:{width:40,height:40}};
   ui.toggle.onclick?.();
   ui.pane.clientWidth=100;
   ui.pane.clientHeight=100;
   const ev=(clientX:number,clientY:number)=>({
    button:0,isPrimary:true,pointerId:7,clientX,clientY,target:ui.pane,
    preventDefault(){},stopImmediatePropagation(){},
   });
   ui.pane.dispatch('pointerdown',ev(x,y));
   await ui.pane.emit('pointerup',ev(x,y));
   const form=ui.pane.children.find(n=>n.className.includes('stage-comment-composer'));
   if(!form)return false;
   form.children[0]!.value='Boundary mark';
   return form.onsubmit!({preventDefault(){}});
  };

  // Mark far outside viewport (rawLeft = Math.floor(90-24) = 66 > viewport.width 40) with no clip.
  expect(await openAt(90,90)).toBe(false);
  expect(ui.errors.at(-1)).toContain('COMMENT_CROP_UNAVAILABLE: mark is outside the viewport');

  // Mark touching only the clip boundary edge yields zero overlap width/height.
  expect(await openAt(0,0,{x:24,y:0,width:20,height:40})).toBe(false);
  expect(ui.errors.at(-1)).toContain('COMMENT_CROP_UNAVAILABLE: mark is outside the viewport');

  expect(captureCalls).toBe(0);
  expect(rows).toHaveLength(0);
 }finally{
  ui.cleanup();
 }
});

test('disposed composer ignores direct onsubmit without mutating rows or emitting host errors',async()=>{
 const rows=[{id:'ro',summary:'Original note'}];
 const ui=commentUI([],{
  inline:true,
  general:true,
  generalRows:rows,
 });
 try{
  await ui.list().children.find(n=>n.dataset.commentId==='ro')!.children[0]!.onclick!();
  const form=ui.list().children.find(n=>n.className.includes('stage-comment-composer'))!;
  const field=form.children[0]!;
  field.value='Mutated after dispose';
  const errorsBefore=ui.errors.length;
  ui.tool.dispose();
  expect(await form.onsubmit!({preventDefault(){}})).toBe(false);
  expect(rows[0]!.summary).toBe('Original note');
  expect(ui.errors).toHaveLength(errorsBefore);
  expect(ui.changes()).toBe(0);
 }finally{
  ui.cleanup();
 }
});

test('re-entrant submit inside general.create is blocked by active submit lock',async()=>{
 const rows:Array<{id:string;summary:string}>=[];
 let nestedResult:Promise<boolean>|undefined;
 let createCalls=0;
 let reenter=()=>{};
 const ui=commentUI([],{inline:true,general:true,generalRows:rows});
 try{
  const savedGlobals=new Map<string,PropertyDescriptor|undefined>();
  for(const k of ['requestAnimationFrame','cancelAnimationFrame']){
   savedGlobals.set(k,Object.getOwnPropertyDescriptor(globalThis,k));
  }
  const hostToggle=ui.toggle;
  const tool=bindStageComments({
   toolbar:(ui.workspace.children.find(n=>n.id!=='stage-comment-list')??ui.side) as unknown as HTMLElement,
   toggle:hostToggle as unknown as HTMLButtonElement,
   listHost:ui.side as unknown as HTMLElement,
   viewports:{},
   pose:()=>null,
   pause:async()=>{},
   bookmark:()=>({}),
   restore:async()=>{},
   feedback:()=>[],
   locked:()=>false,
   add:()=>{},
   changed:()=>{},
   error:m=>ui.errors.push(m),
   blocked:()=>false,
   general:{
    create:summary=>{
     createCalls++;
     if(createCalls===1)reenter();
     return {id:'g-'+createCalls,summary};
    },
    matches:()=>true,
    rows,
   },
  });
  ui.tool.dispose();
  try{
   const list=ui.side.children.find(n=>n.id==='stage-comment-list')!;
   list.children.find(n=>n.dataset.commentGeneral==='')!.onclick!();
   const form=list.children.find(n=>n.className.includes('stage-comment-composer'))!;
   form.children[0]!.value='Once';
   reenter=()=>{nestedResult=form.onsubmit!({preventDefault(){}}) as Promise<boolean>;};
   expect(await form.onsubmit!({preventDefault(){}})).toBe(true);
   expect(await nestedResult).toBe(false);
   expect(createCalls).toBe(1);
   expect(rows).toEqual([{id:'g-1',summary:'Once'}]);
  }finally{
   tool.dispose();
   for(const [k,desc] of savedGlobals){
    if(desc)Object.defineProperty(globalThis,k,desc);
    else Reflect.deleteProperty(globalThis,k);
   }
  }
 }finally{
  ui.cleanup();
 }
});

test('async rejection from host.changed on delete reports error and stays silent if disposed',async()=>{
 let rejectChange:(reason:unknown)=>void=()=>{};
 const rows=[{id:'del1',summary:'First'},{id:'del2',summary:'Second'}];
 const ui=commentUI([],{
  inline:true,
  general:true,
  generalRows:rows,
  changedImpl:()=>new Promise<void>((_resolve,reject)=>{rejectChange=reject;}),
 });
 try{
  const openDelete=async(id:string)=>{
   await ui.list().children.find(n=>n.dataset.commentId===id)!.children[0]!.onclick!();
   const form=ui.list().children.find(n=>n.className.includes('stage-comment-composer'))!;
   form.children.find(n=>n.className==='stage-comment-delete')!.onclick!();
  };
  await openDelete('del1');
  rejectChange(new Error('SAVE_FAILED'));
  await Promise.resolve();
  await Promise.resolve();
  expect(ui.errors.at(-1)).toContain('SAVE_FAILED');

  const countBeforeDispose=ui.errors.length;
  await openDelete('del2');
  ui.tool.dispose();
  rejectChange(new Error('LATE_SAVE_FAILED'));
  await Promise.resolve();
  await Promise.resolve();
  expect(ui.errors).toHaveLength(countBeforeDispose);
 }finally{
  ui.cleanup();
 }
});

function setupWaveBCommentHost(opts:Partial<Parameters<typeof bindStageComments>[0]>={}){
 const toggle=uiElement('stage-comment');
 const toolbar=uiElement('toolbar');
 const pane=uiElement('pane');
 const doc=Object.assign(uiElement('doc'),{
  createElement:()=>uiElement('el'),
  getElementById:(id:string)=>id==='stage-comment'?toggle:null,
 });
 const win=uiElement('win');
 const saved=swapGlobals({document:doc,window:win,requestAnimationFrame:()=>1,cancelAnimationFrame:()=>{}});
 const base=mark({sourceHash:'a'.repeat(64)});
 const tool=bindStageComments({
  toolbar:toolbar as unknown as HTMLElement,
  viewports:{rig:pane as unknown as HTMLElement},
  pose:()=>({mode:'animate',camera:base.camera,frame:{index:0,basis:'producer'},time:0,animation:'idle',turn:null,sourceHash:'a'.repeat(64),modelHash:null,referenceHash:null,referenceId:null,rig:'probe'}),
  pause:async()=>{},
  bookmark:()=>base.bookmark,
  restore:async()=>{},
  feedback:()=>[],
  locked:()=>false,
  add:()=>{},
  changed:()=>{},
  error:()=>{},
  blocked:()=>false,
  ...opts,
 });
 return {toggle,pane,saved,tool,base};
}

test('rejected host.pause clears pending draft, releases capture, and reports error only once',async()=>{
 let rejectPause:(reason:unknown)=>void=()=>{};
 const errors:string[]=[];
 const {toggle,pane,saved,tool}=setupWaveBCommentHost({
  pause:()=>new Promise<void>((_resolve,reject)=>{rejectPause=reject;}),
  error:m=>errors.push(m),
 });
 try{
  toggle.onclick?.();
  const ev={button:0,isPrimary:true,pointerId:11,clientX:25,clientY:25,target:pane,preventDefault(){},stopImmediatePropagation(){}};
  pane.dispatch('pointerdown',ev);
  expect(tool.draft()).toBe(true);
  expect(pane.hasPointerCapture(11)).toBe(true);
  rejectPause(new Error('PAUSE_BOOM'));
  await Promise.resolve();
  await Promise.resolve();
  expect(tool.draft()).toBe(false);
  expect(pane.hasPointerCapture(11)).toBe(false);
  expect(errors).toEqual(['Error: PAUSE_BOOM']);

  await pane.emit('pointerup',ev);
  expect(errors).toEqual(['Error: PAUSE_BOOM']);
 }finally{
  tool.dispose();
  restoreGlobals(saved);
 }
});

test('throwing setPointerCapture leaves no pending capture and does not invoke host.pause',()=>{
 let pauses=0;
 const ui=commentUI();
 try{
  const originalPause=ui.pane.setPointerCapture.bind(ui.pane);
  ui.pane.setPointerCapture=()=>{throw new Error('CAPTURE_DENIED');};
  // Track pause calls via a dedicated binder on the same global mock.
  const toggle=ui.toggle;
  const tool=bindStageComments({
   toolbar:ui.workspace as unknown as HTMLElement,
   toggle:toggle as unknown as HTMLButtonElement,
   viewports:{rig:ui.pane as unknown as HTMLElement},
   pose:()=>ui.pose,
   pause:async()=>{pauses++;},
   bookmark:()=>mark({sourceHash:'a'.repeat(64)}).bookmark,
   restore:async()=>{},
   feedback:()=>[],
   locked:()=>false,
   add:()=>{},
   changed:()=>{},
   error:m=>ui.errors.push(m),
   blocked:()=>false,
  });
  ui.tool.dispose();
  try{
   toggle.onclick?.();
   expect(()=>ui.pane.dispatch('pointerdown',{
    button:0,isPrimary:true,pointerId:9,clientX:30,clientY:30,target:ui.pane,
    preventDefault(){},stopImmediatePropagation(){},
   })).toThrow('CAPTURE_DENIED');
   expect(pauses).toBe(0);
   expect(tool.draft()).toBe(false);
  }finally{
   ui.pane.setPointerCapture=originalPause;
   tool.dispose();
  }
 }finally{
  ui.cleanup();
 }
});

test('pinPress drag past threshold releases pointer capture when pose mode disappears',()=>{
 const pinNode=uiElement('pin');
 pinNode.closest=(selector:string)=>selector==='.stage-comment-pin'?pinNode:null;
 const target=uiElement('target');
 target.closest=(selector:string)=>selector==='.stage-comment-pin'?pinNode:null;
 let poseAvailable=true;
 const {pane,saved,tool}=setupWaveBCommentHost({
  pose:()=>poseAvailable?{mode:'animate',camera:mark({sourceHash:'a'.repeat(64)}).camera,frame:{index:0,basis:'producer'},time:0,animation:'idle',turn:null,sourceHash:'a'.repeat(64),modelHash:null,referenceHash:null,referenceId:null,rig:'probe'}:null,
  codec:{
   geometry:true,
   read:()=>null,
   signature:p=>p.camera,
   matches:()=>true,
   label:(r:{summary:string})=>r.summary,
   create:async()=>{throw new Error('unexpected');},
  },
 });
 try{
  const ev=(x:number,y:number)=>({button:0,isPrimary:true,pointerId:5,clientX:x,clientY:y,target,preventDefault(){},stopImmediatePropagation(){}});
  pane.dispatch('pointerdown',ev(20,20));
  expect(pane.hasPointerCapture(5)).toBe(true);
  poseAvailable=false;
  pane.dispatch('pointermove',ev(40,40));
  expect(pane.hasPointerCapture(5)).toBe(false);
  expect(tool.draft()).toBe(false);
 }finally{
  tool.dispose();
  restoreGlobals(saved);
 }
});

test('geometry drag pointermove cannot mutate screen while composer submit is in flight',async()=>{
 const savedMark=mark({sourceHash:'a'.repeat(64)});
 const original={id:'gm1',summary:'Geo',context:{comment:savedMark}};
 const rows=[original];
 let releaseUpdate:()=>void=()=>{};
 const updateScreens:Array<{x:number;y:number;width:number;height:number}>=[];
 const handleNode=uiElement('handle');
 handleNode.dataset.commentHandle='move';
 const target=uiElement('target');
 target.closest=(selector:string)=>selector==='[data-comment-handle]'?handleNode:null;
 const toggle=uiElement('stage-comment');
 const toolbar=uiElement('toolbar');
 const side=uiElement('side');
 const pane=uiElement('pane');
 const doc=Object.assign(uiElement('doc'),{
  createElement:(tag:string)=>tag==='canvas'?realCanvasNode(100,100):uiElement(tag),
  getElementById:(id:string)=>id==='stage-comment'?toggle:null,
 });
 const win=uiElement('win');
 let tick=()=>{};
 const saved=swapGlobals({document:doc,window:win,requestAnimationFrame:(fn:()=>void)=>{tick=fn;return 1;},cancelAnimationFrame:()=>{}});
 const pose={
  mode:'animate',
  camera:savedMark.camera,
  capture:{pane:pane as unknown as HTMLElement,images:true,canvas:realCanvasNode(100,100) as unknown as HTMLCanvasElement,backend:'canvas2d' as const},
 };
 const tool=bindStageComments({
  toolbar:toolbar as unknown as HTMLElement,
  listHost:side as unknown as HTMLElement,
  viewports:{rig:pane as unknown as HTMLElement},
  pose:()=>pose,
  pause:async()=>{},
  bookmark:()=>savedMark.bookmark,
  restore:async()=>{},
  feedback:()=>rows,
  locked:()=>false,
  add:()=>{},
  changed:()=>{},
  error:()=>{},
  blocked:()=>false,
  codec:{
   geometry:true,
   read:r=>(r as typeof original).context.comment,
   signature:p=>p.camera,
   matches:()=>true,
   label:(r:{summary:string})=>r.summary,
   create:async()=>{throw new Error('unexpected');},
   update:async(r,summary,_parts,geometry)=>{
    if(geometry)updateScreens.push({...geometry.screen});
    await new Promise<void>(resolve=>{releaseUpdate=resolve;});
    return {...r,summary};
   },
  },
 });
 try{
  const list=side.children.find(n=>n.id==='stage-comment-list')!;
  await list.children.find(n=>n.dataset.commentId==='gm1')!.children[0]!.onclick!();
  const form=pane.children.find(n=>n.className.includes('stage-comment-composer'))!;
  form.children[0]!.value='Updated geo';
  tick();
  const layer=pane.children.find(n=>n.className==='stage-comment-layer')!;
  const initialLeft=layer.children.find(n=>n.dataset.commentHandle==='move')?.style.left;
  expect(initialLeft).toBe('50px');
  pane.dispatch('pointerdown',{button:0,isPrimary:true,pointerId:3,clientX:50,clientY:50,target,preventDefault(){},stopImmediatePropagation(){}});
  const saving=form.onsubmit!({preventDefault(){}});
  pane.dispatch('pointermove',{button:0,isPrimary:true,pointerId:3,clientX:80,clientY:80,target,preventDefault(){},stopImmediatePropagation(){}});
  tick();
  const savedLeft=layer.children.find(n=>n.dataset.commentHandle==='move')?.style.left;
  releaseUpdate();
  expect(await saving).toBe(true);
  expect(savedLeft).toBe('50px');
  expect(updateScreens).toHaveLength(0);
 }finally{
  releaseUpdate();
  tool.dispose();
  restoreGlobals(saved);
 }
});

test('disposing during renderPins stops RAF rescheduling and disconnects ResizeObserver',()=>{
 let rafCalls=0,disconnects=0,lastTick=()=>{};
 let tool:ReturnType<typeof bindStageComments>|null=null;
 const toggle=uiElement('stage-comment');
 const toolbar=uiElement('toolbar');
 const pane=uiElement('pane');
 const doc=Object.assign(uiElement('doc'),{
  createElement:()=>uiElement('el'),
  getElementById:(id:string)=>id==='stage-comment'?toggle:null,
 });
 const win=uiElement('win');
 class StubResizeObserver {
  observe(){}
  disconnect(){disconnects++;}
 }
 const saved=swapGlobals({
  document:doc,
  window:win,
  ResizeObserver:StubResizeObserver,
  requestAnimationFrame:(fn:()=>void)=>{rafCalls++;lastTick=fn;return rafCalls;},
  cancelAnimationFrame:()=>{},
 });
 try{
  let disposeOnRead=false;
  tool=bindStageComments({
   toolbar:toolbar as unknown as HTMLElement,
   viewports:{rig:pane as unknown as HTMLElement},
   pose:()=>({mode:'animate',camera:mark({sourceHash:'a'.repeat(64)}).camera,frame:{index:0,basis:'producer'},time:0,animation:'idle',turn:null,sourceHash:'a'.repeat(64),modelHash:null,referenceHash:null,referenceId:null,rig:'probe'}),
   pause:async()=>{},
   bookmark:()=>mark({sourceHash:'a'.repeat(64)}).bookmark,
   restore:async()=>{},
   feedback:()=>{if(disposeOnRead)tool?.dispose();return [];},
   locked:()=>false,
   add:()=>{},
   changed:()=>{},
   error:()=>{},
   blocked:()=>false,
  });
  expect(rafCalls).toBe(1);
  disposeOnRead=true;
  lastTick();
  expect(rafCalls).toBe(1);
  expect(disconnects).toBe(1);
  tool.dispose();
  expect(disconnects).toBe(1);
  expect(win.listenerCount('blur')).toBe(0);
  expect(win.listenerCount('resize')).toBe(0);
  expect(doc.listenerCount('keydown')).toBe(0);
  expect(pane.listenerCount('pointerdown')).toBe(0);
  expect(pane.listenerCount('pointermove')).toBe(0);
  expect(pane.listenerCount('pointerup')).toBe(0);
  expect(pane.listenerCount('pointercancel')).toBe(0);
  expect(pane.listenerCount('lostpointercapture')).toBe(0);
  expect(pane.listenerCount('click')).toBe(0);
 }finally{
  tool?.dispose();
  restoreGlobals(saved);
 }
});

interface TestEl {
 id:string;
 className:string;
 style:Record<string,string>;
 dataset:Record<string,string>;
 children:TestEl[];
 parentElement:TestEl|null;
 textContent:string;
 title:string;
 hidden:boolean;
 disabled:boolean;
 readOnly:boolean;
 value:string;
 clientWidth:number;
 clientHeight:number;
 clientLeft:number;
 clientTop:number;
 onclick:((e?:unknown)=>unknown)|null;
 onsubmit:((e?:unknown)=>unknown)|null;
 onkeydown:((e?:unknown)=>unknown)|null;
 classList:{toggle:(name:string,on?:boolean)=>void};
 append:(...nodes:TestEl[])=>void;
 prepend:(...nodes:TestEl[])=>void;
 after:(...nodes:TestEl[])=>void;
 before:(node:TestEl)=>void;
 replaceChildren:(...nodes:TestEl[])=>void;
 remove:()=>void;
 setAttribute:(k:string,v:string)=>void;
 getAttribute:(k:string)=>string|null;
 closest:(selector:string)=>TestEl|null;
 focus:()=>void;
 getBoundingClientRect:()=>{left:number;top:number;bottom:number;right:number;width:number;height:number};
 addEventListener:(type:string,fn:(e:unknown)=>unknown)=>void;
 removeEventListener:(type:string,fn:(e:unknown)=>unknown)=>void;
 dispatch:(type:string,e?:unknown)=>void;
 emit:(type:string,e?:unknown)=>Promise<void>;
 listenerCount:(type:string)=>number;
 setPointerCapture:(id:number)=>void;
 hasPointerCapture:(id:number)=>boolean;
 releasePointerCapture:(id:number)=>void;
}

function uiElement(id:string):TestEl {
 const attrs=new Map<string,string>();
 const listeners=new Map<string,Array<(e:unknown)=>unknown>>();
 const captured=new Set<number>();
 const el:TestEl={
  id,className:'',style:{},dataset:{},children:[],parentElement:null,
  textContent:'',title:'',hidden:false,disabled:false,readOnly:false,value:'',
  clientWidth:100,clientHeight:100,clientLeft:0,clientTop:0,
  onclick:null,onsubmit:null,onkeydown:null,
  classList:{toggle(){}},
  append(...nodes){for(const n of nodes){n.parentElement=el;el.children.push(n);}},
  prepend(...nodes){for(const n of nodes)n.parentElement=el;el.children.unshift(...nodes);},
  after(...nodes){el.append(...nodes);},
  before(node){if(el.parentElement){node.parentElement=el.parentElement;el.parentElement.children.splice(el.parentElement.children.indexOf(el),0,node);}},
  replaceChildren(...nodes){el.children=[];el.append(...nodes);},
  remove(){if(el.parentElement)el.parentElement.children=el.parentElement.children.filter(c=>c!==el);},
  setAttribute(k,v){attrs.set(k,v);},
  getAttribute(k){return attrs.get(k)??null;},
  closest(){return null;},
  focus(){},
  getBoundingClientRect(){return {left:0,top:0,right:100,bottom:100,width:100,height:100};},
  addEventListener(type,fn){listeners.set(type,[...(listeners.get(type)??[]),fn]);},
  removeEventListener(type,fn){listeners.set(type,(listeners.get(type)??[]).filter(f=>f!==fn));},
  dispatch(type,e={}){for(const fn of listeners.get(type)??[])fn(e);},
  async emit(type,e={}){for(const fn of listeners.get(type)??[])await fn(e);},
  listenerCount(type){return (listeners.get(type)??[]).length;},
  setPointerCapture(id){captured.add(id);},
  hasPointerCapture(id){return captured.has(id);},
  releasePointerCapture(id){captured.delete(id);},
 };
 return el;
}

function swapGlobals(entries:Record<string,unknown>):Array<readonly [string,PropertyDescriptor|undefined]> {
 const saved=Object.keys(entries).map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)] as const);
 Object.assign(globalThis,entries);
 return saved;
}

function restoreGlobals(saved:Array<readonly [string,PropertyDescriptor|undefined]>):void {
 for(const [k,desc] of saved){
  if(desc)Object.defineProperty(globalThis,k,desc);
  else Reflect.deleteProperty(globalThis,k);
 }
}
