import {expect,test} from 'bun:test';
import {bindStageComments} from '../web/stage-comments.ts';
import {commentUI,mark,registerCommentCleanup} from './helpers/stage-comment-fixture.ts';

registerCommentCleanup();

test('new general composer is not blocked by an earlier pending save and late settle cannot unlock duplicate submit',async()=>{
 const rows:{id:string;summary:string}[]=[];
 const resolvers:Array<()=>void>=[];
 const ui=commentUI(rows,{
  inline:true,
  general:true,
  generalRows:rows,
  changedImpl:()=>new Promise<void>(resolve=>{resolvers.push(resolve);}),
 });
 try{
  const openGeneral=()=>{
   ui.list().children.find(n=>n.dataset.commentGeneral==='')!.onclick!();
   return ui.list().children.find(n=>n.className.includes('stage-comment-composer'))!;
  };
  const formA=openGeneral();
  formA.children[0]!.value='Alpha';
  const saveA=ui.tool.commitDraft();
  expect(resolvers).toHaveLength(1);

  const formB=openGeneral();
  formB.children[0]!.value='Beta';
  const saveB=ui.tool.commitDraft();
  expect(resolvers).toHaveLength(2);

  // Settling A while B is still saving must not clear B's submit lock.
  resolvers[0]!();
  expect(await saveA).toBe(false);
  expect(await ui.tool.commitDraft()).toBe(false);
  expect(resolvers).toHaveLength(2);
  expect(rows.map(r=>r.summary)).toEqual(['Alpha','Beta']);

  resolvers[1]!();
  expect(await saveB).toBe(true);
  expect(rows.map(r=>r.summary)).toEqual(['Alpha','Beta']);
  expect(ui.changes()).toBe(2);
 }finally{
  for(const done of resolvers)done();
  ui.cleanup();
 }
});

test('inherited keys never leak function strings into rig category labels',()=>{
 const validMark={...mark({sourceHash:'a'.repeat(64)}),animation:'idle'};
 const savedGlobals=new Map<string,PropertyDescriptor|undefined>();
 for(const k of ['document','window','requestAnimationFrame','cancelAnimationFrame']){
  savedGlobals.set(k,Object.getOwnPropertyDescriptor(globalThis,k));
 }
 const doc=makeMockNode(),win=makeMockNode(),toggle=makeMockNode(),toolbar=makeMockNode(),pane=makeMockNode(),side=makeMockNode();
 const docObj=Object.assign(doc,{createElement:()=>makeMockNode(),getElementById:(id:string)=>id==='stage-comment'?toggle:null});
 Object.assign(globalThis,{document:docObj,window:win,requestAnimationFrame:()=>1,cancelAnimationFrame:()=>{}});
 const row={
  id:'odd-row',
  frameStart:0,
  frameEnd:0,
  target:{kind:'rig',name:'hero'},
  category:'valueOf' as unknown as import('../src/session.ts').Feedback['category'],
  summary:'Check seam',
  context:{comment:validMark},
 } as import('../src/session.ts').Feedback;
 const tool=bindStageComments({
  toolbar:toolbar as unknown as HTMLElement,
  listHost:side as unknown as HTMLElement,
  viewports:{rig:pane as unknown as HTMLElement},
  pose:()=>({mode:'animate',camera:validMark.camera,frame:{index:0,basis:'producer'},time:0,animation:'idle',turn:null,sourceHash:'a'.repeat(64),modelHash:null,referenceHash:null,referenceId:null,rig:'hero'}),
  pause:async()=>{},
  bookmark:()=>validMark.bookmark,
  restore:async()=>{},
  feedback:()=>[row],
  locked:()=>false,
  add:()=>{},
  changed:()=>{},
  error:()=>{},
  blocked:()=>false,
  rigAnchor:{lastFrame:()=>10,targetNames:()=>[],selectedTarget:()=>null},
 });
 try{
  const list=side.children.find(n=>n.id==='stage-comment-list')!;
  const btnText=list.children.find(n=>n.dataset.commentId==='odd-row')!.children[0]!.textContent??'';
  expect(btnText).toContain('valueOf');
  expect(btnText).not.toContain('function ');
  expect(btnText).not.toContain('native code');
 }finally{
  tool.dispose();
  for(const [k,desc] of savedGlobals){
   if(desc)Object.defineProperty(globalThis,k,desc);
   else Reflect.deleteProperty(globalThis,k);
  }
 }
});

test('inherited target on row is not treated as a feedback object in rig label rendering',()=>{
 const validMark={...mark({sourceHash:'a'.repeat(64)}),animation:'idle'};
 const protoRow=Object.assign(Object.create({target:{kind:'rig',name:'spoofed'}}),{
  id:'proto-target',
  summary:'Note',
  context:{comment:validMark},
 });
 const ui=commentUI([protoRow],{inline:true});
 try{
  const btnText=ui.list().children.find(n=>n.dataset.commentId==='proto-target')!.children[0]!.textContent??'';
  expect(btnText).toContain('Note');
  expect(btnText).not.toContain('spoofed');
 }finally{
  ui.cleanup();
 }
});

test('inherited turn on context cannot falsely match a posed pin',()=>{
 const poseTurn={yaw:45};
 const savedMark={...mark({sourceHash:'a'.repeat(64)}),animation:'idle'};
 const inheritedContext=Object.create({turn:poseTurn});
 inheritedContext.comment=savedMark;
 const ui=commentUI([
  {id:'own-turn',summary:'Own',context:{comment:savedMark,turn:poseTurn}},
  {id:'proto-turn',summary:'Inherited',context:inheritedContext},
 ]);
 try{
  ui.pose.turn=poseTurn;
  ui.tick();
  const layer=ui.pane.children.find(n=>n.className==='stage-comment-layer')!;
  const pins=layer.children.filter(n=>n.className.includes('stage-comment-pin'));
  expect(pins).toHaveLength(1);
  expect(pins[0]!.title).toBe('Own');
 }finally{
  ui.cleanup();
 }
});

test('pending openComment does not mount a composer if the list was hidden before restore settled',async()=>{
 let finishRestore=()=>{};
 const row={id:'r1',summary:'Saved',context:{comment:mark({sourceHash:'a'.repeat(64)})}};
 const ui=commentUI([row],{
  restoreImpl:()=>new Promise<void>(resolve=>{finishRestore=resolve;}),
 });
 try{
  ui.toggle.onclick!();
  const trigger=ui.list().children.find(n=>n.dataset.commentId==='r1')!.children[0]!;
  const pending=trigger.onclick!();
  ui.list().hidden=true;
  finishRestore();
  await pending;
  expect(ui.pane.children.some(n=>n.className.includes('stage-comment-composer'))).toBe(false);
 }finally{
  finishRestore();
  ui.cleanup();
 }
});

interface MockNode {
 children:MockNode[];
 parent:MockNode|null;
 style:Record<string,string>;
 dataset:Record<string,string>;
 attributes:Map<string,string>;
 className:string;
 id:string;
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
 onclick:Function|null;
 onsubmit:Function|null;
 onkeydown:Function|null;
 classList:{toggle():void};
 append(...items:MockNode[]):void;
 after(...items:MockNode[]):void;
 replaceChildren(...items:MockNode[]):void;
 remove():void;
 setAttribute(k:string,v:string):void;
 getAttribute(k:string):string|null;
 closest():null;
 focus():void;
 getBoundingClientRect():{left:number;top:number};
 addEventListener(k:string,fn:Function):void;
 removeEventListener(k:string,fn:Function):void;
 emit(k:string,e:unknown):Promise<void>;
 setPointerCapture(id:number):void;
 hasPointerCapture(id:number):boolean;
 releasePointerCapture(id:number):void;
}

function makeMockNode():MockNode {
 const listeners=new Map<string,Function[]>();
 const captured=new Set<number>();
 const node:MockNode={
  children:[],
  parent:null,
  style:{},
  dataset:{},
  attributes:new Map<string,string>(),
  className:'',
  id:'',
  textContent:'',
  title:'',
  hidden:false,
  disabled:false,
  readOnly:false,
  value:'',
  clientWidth:100,
  clientHeight:100,
  clientLeft:0,
  clientTop:0,
  onclick:null,
  onsubmit:null,
  onkeydown:null,
  classList:{toggle(){}},
  append(...items:MockNode[]){for(const item of items){item.parent=this;this.children.push(item);}},
  after(...items:MockNode[]){this.append(...items);},
  replaceChildren(...items:MockNode[]){this.children=[];this.append(...items);},
  remove(){if(this.parent)this.parent.children=this.parent.children.filter(c=>c!==this);},
  setAttribute(k:string,v:string){this.attributes.set(k,v);},
  getAttribute(k:string){return this.attributes.get(k)??null;},
  closest(){return null;},
  focus(){},
  getBoundingClientRect(){return {left:0,top:0};},
  addEventListener(k:string,fn:Function){listeners.set(k,[...(listeners.get(k)??[]),fn]);},
  removeEventListener(k:string,fn:Function){listeners.set(k,(listeners.get(k)??[]).filter(f=>f!==fn));},
  async emit(k:string,e:unknown){for(const fn of listeners.get(k)??[])await fn(e);},
  setPointerCapture(id:number){captured.add(id);},
  hasPointerCapture(id:number){return captured.has(id);},
  releasePointerCapture(id:number){captured.delete(id);},
 };
 return node;
}

test('pointer events on another viewport with the same pointerId cannot mutate or cancel the active drag',async()=>{
 const savedGlobals=new Map<string,PropertyDescriptor|undefined>();
 for(const k of ['document','window','requestAnimationFrame','cancelAnimationFrame']){
  savedGlobals.set(k,Object.getOwnPropertyDescriptor(globalThis,k));
 }
 const doc=makeMockNode(),win=makeMockNode(),toggle=makeMockNode(),toolbar=makeMockNode(),paneA=makeMockNode(),paneB=makeMockNode();
 const docObj=Object.assign(doc,{createElement:()=>makeMockNode(),getElementById:(id:string)=>id==='stage-comment'?toggle:null});
 Object.assign(globalThis,{document:docObj,window:win,requestAnimationFrame:()=>1,cancelAnimationFrame:()=>{}});
 const pose={mode:'compare' as const,camera:mark({sourceHash:'a'.repeat(64)}).camera,frame:{index:0,basis:'producer' as const},time:0,animation:'idle',turn:null,sourceHash:'a'.repeat(64),modelHash:null,referenceHash:null,referenceId:null,rig:'probe'};
 const tool=bindStageComments({
  toolbar:toolbar as unknown as HTMLElement,
  viewports:{a:paneA as unknown as HTMLElement,b:paneB as unknown as HTMLElement},
  pose:()=>pose,
  pause:async()=>{},
  bookmark:()=>mark({sourceHash:'a'.repeat(64)}).bookmark,
  restore:async()=>{},
  feedback:()=>[],
  locked:()=>false,
  add:()=>{},
  changed:()=>{},
  error:()=>{},
  blocked:()=>false,
 });
 try{
  toggle.onclick!();
  const ev=(x:number,y:number)=>({button:0,isPrimary:true,pointerId:7,clientX:x,clientY:y,target:makeMockNode(),preventDefault(){},stopImmediatePropagation(){}});
  await paneA.emit('pointerdown',ev(10,10));
  await paneB.emit('pointermove',ev(90,90));
  await paneB.emit('pointercancel',ev(90,90));
  await paneB.emit('pointerup',ev(90,90));
  expect(tool.draft()).toBe(true);
  expect(paneB.children.some(n=>n.className.includes('stage-comment-composer'))).toBe(false);
  expect(paneA.hasPointerCapture(7)).toBe(true);
 }finally{
  tool.dispose();
  for(const [k,desc] of savedGlobals){
   if(desc)Object.defineProperty(globalThis,k,desc);
   else Reflect.deleteProperty(globalThis,k);
  }
 }
});

test('delete button captured before dispose is inert after dispose',async()=>{
 const rows=[{id:'d1',summary:'Temp'}];
 const ui=commentUI([],{inline:true,general:true,generalRows:rows});
 try{
  await ui.list().children.find(n=>n.dataset.commentId==='d1')!.children[0]!.onclick!();
  const form=ui.list().children.find(n=>n.className.includes('stage-comment-composer'))!;
  const del=form.children.find(n=>n.className==='stage-comment-delete')!;
  ui.tool.dispose();
  del.onclick!();
  expect(rows).toHaveLength(1);
  expect(ui.changes()).toBe(0);
 }finally{
  ui.cleanup();
 }
});

test('codec.update is skipped when the edited row is locked or replaced during pending geometry crop',async()=>{
 const original={id:'g1',summary:'Original',context:{comment:mark({sourceHash:'a'.repeat(64)})}};
 const rows=[original];
 let locked=false;
 let updateCalls=0;
 let resolveCrop:(value:null)=>void=()=>{};
 const ui=commentUI(rows,{
  inline:true,
  locked:id=>locked&&id==='g1',
  canvasFactory:()=>({
   width:100,height:100,
   getContext:()=>({scale(){},translate(){},drawImage(){},strokeRect(){},fillRect(){}}),
   toDataURL:()=>'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAABHNCSVQICAgIfAhkiAAAAAFzUkdCAK7OHOkAAAALSURBVAiZY2AAAgAABQABYlUyiAAAAABJRU5ErkJggg==',
  }),
  codec:{
   geometry:true,
   read:row=>(row as typeof original).context.comment,
   signature:pose=>pose.camera,
   matches:()=>true,
   label:row=>row.summary,
   create:async()=>{throw new Error('unexpected create');},
   update:async row=>{updateCalls++;return row;},
  },
 });
 try{
  await ui.list().children.find(n=>n.dataset.commentId==='g1')!.children[0]!.onclick!();
  const form=ui.pane.children.find(n=>n.className.includes('stage-comment-composer'))!;
  // Ensure the direct helper guard holds even when a crop promise resolves late.
  const {updateCodecComment}=await import('../web/stage-comments-composer-ui.ts');
  const cropPromise=new Promise<null>(resolve=>{resolveCrop=resolve;});
  const fakeHost={
   feedback:()=>rows,
   locked:(id:string)=>locked&&id==='g1',
   codec:{update:async(row:typeof original)=>{updateCalls++;return row;}},
  } as unknown as import('../web/stage-comments-model.ts').Host<typeof original,import('../web/stage-comments-model.ts').CommentUiPose>;
  const pending=updateCodecComment({
   host:fakeHost,
   existing:original,
   summary:'Updated',
   geometry:{pose:{mode:'animate',camera:mark({sourceHash:'a'.repeat(64)}).camera},screen:{x:1,y:1,width:10,height:10},crop:cropPromise},
   isActive:()=>true,
   assertEdit:()=>{},
  });
  locked=true;
  resolveCrop(null);
  await expect(pending).rejects.toThrow('COMMENT_SUBMITTED');
  expect(updateCalls).toBe(0);
  expect(form).toBeTruthy();
 }finally{
  resolveCrop(null);
  ui.cleanup();
 }
});

