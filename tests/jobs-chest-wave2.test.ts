import {expect,test} from 'bun:test';
import {readFile} from 'node:fs/promises';
import * as chestEditorModule from '../web/chest-editor.ts';
import {bindChestEditor,chestCircles} from '../web/chest-editor.ts';
import {bindStageJobsScreen} from '../web/stage-jobs-screen.ts';
import {createWindModel} from '../src/environment.ts';

class Wave2Node extends EventTarget {
 value='';
 defaultValue='';
 textContent='';
 title='';
 hidden=false;
 disabled=false;
 dataset:Record<string,string>={};
 parentElement:Wave2Node|null=null;
 clientLeft=0;
 clientTop=0;
 private attrs=new Map<string,string>();
 classList={toggle(){},remove(){}};
 setAttribute(name:string,value:string){this.attrs.set(name,value);}
 getAttribute(name:string){return this.attrs.get(name)??null;}
 removeAttribute(name:string){this.attrs.delete(name);}
 prepend(){}
 closest(){return null;}
 querySelectorAll(){return [];}
 getBoundingClientRect(){return {left:0,top:0};}
 setPointerCapture(_id:number){throw new Error('synthetic capture refused');}
 hasPointerCapture(_id:number){return false;}
 releasePointerCapture(_id:number){}
}

function withFakeBrowser<T>(run:(nodes:(id:string)=>Wave2Node,tracked:{
 docAdd:string[];docRemove:string[];winAdd:string[];winRemove:string[];
})=>T):T {
 const table=new Map<string,Wave2Node>();
 const node=(id:string)=>{
  let found=table.get(id);
  if(!found){found=new Wave2Node();table.set(id,found);}
  return found;
 };
 const docAdd:string[]=[],docRemove:string[]=[],winAdd:string[]=[],winRemove:string[]=[];
 const docBase=new EventTarget();
 const fakeDoc=Object.assign(docBase,{
  documentElement:{},
  activeElement:null,
  getElementById:node,
  querySelectorAll:()=>[],
  addEventListener(type:string,fn:EventListenerOrEventListenerObject,opts?:boolean|AddEventListenerOptions){
   docAdd.push(type);EventTarget.prototype.addEventListener.call(docBase,type,fn,opts);
  },
  removeEventListener(type:string,fn:EventListenerOrEventListenerObject,opts?:boolean|EventListenerOptions){
   docRemove.push(type);EventTarget.prototype.removeEventListener.call(docBase,type,fn,opts);
  },
 });
 const winBase=new EventTarget();
 const fakeWin=Object.assign(winBase,{
  addEventListener(type:string,fn:EventListenerOrEventListenerObject,opts?:boolean|AddEventListenerOptions){
   winAdd.push(type);EventTarget.prototype.addEventListener.call(winBase,type,fn,opts);
  },
  removeEventListener(type:string,fn:EventListenerOrEventListenerObject,opts?:boolean|EventListenerOptions){
   winRemove.push(type);EventTarget.prototype.removeEventListener.call(winBase,type,fn,opts);
  },
 });
 const overrides:Record<string,unknown>={
  document:fakeDoc,
  window:fakeWin,
  Element:Wave2Node,
  MutationObserver:class{observe(){}disconnect(){}},
  getComputedStyle:()=>({getPropertyValue:()=>''}),
 };
 const saved=Object.keys(overrides).map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)] as const);
 try{
  for(const [key,value] of Object.entries(overrides))Object.defineProperty(globalThis,key,{value,configurable:true});
  return run(node,{docAdd,docRemove,winAdd,winRemove});
 }finally{
  for(const [key,desc] of saved){
   if(desc)Object.defineProperty(globalThis,key,desc);
   else Reflect.deleteProperty(globalThis,key);
  }
 }
}

function makeStageMock(extra:Record<string,unknown>={}){
 const wind=createWindModel();
 const live={
  publicEditor:undefined as unknown,
  screenDom:{getElementById:()=>null,querySelector:()=>null,querySelectorAll:()=>[]},
  pairSidePrefix:()=>'',pairSinks:{a:{},b:{}},pairHandoffs:{},
  paired:false,editSide:'a' as const,disposed:false,host:null,
  assets:{animations:[]},data:{manifest:{animations:[]},sourceHash:'0'.repeat(64),reviewedSource:{}},
  wind,gravityValue:()=>1,environmentApplied:()=>false,useWorld:()=>false,
  appliedHistory:null,rebuildStatus:null,canManageApplied:()=>true,
  el:()=>({parentElement:null}),
  input:()=>({value:'',checked:false}),
  text:()=>{},button:()=>({disabled:false,getAttribute:()=>null,setAttribute:()=>{}}),
  message:()=>{},errorText:(err:unknown)=>err instanceof Error?err.message:String(err),
  api:async()=>({depth:0,records:[]}),
  stripView:{rows:[]},densityStrip:{status:()=>{}},
  chestEditor:null,animationPanel:null,parts:null,stageDraftSelection:null,
  ...extra,
 };
 const bound=bindStageJobsScreen(live as unknown as Parameters<typeof bindStageJobsScreen>[0]);
 return {live,bound,editor:live.publicEditor as {
  meshEdit:()=>unknown;
  screen:(x:number,y:number)=>unknown;
 }};
}

test('chest-editor and stage-jobs-screen preserve exported symbols without parent back-imports',async()=>{
 const names=[
  'LANDMARK_SLIDERS','landmarkReadout','nextLandmark','readLandmarks',
  'LANDMARKS','landmarkInputId','bustLandmarkFields',
  'chestPoseOffset','posedChestMapping','rowCircle','rowShape','resizeBust','circleFields',
  'bustLabel','hitBustHandle','dragBust','mirrorBust','canvasToCrop','hitLandmark',
  'bustSides','bustFields','bustInputId','chestField','chestEditVisible','editorStatus',
  'chestCircles','chestMarkers','exportChest','bindChestEditor','populateChestBones',
  'renderChestForm','createChestPartBinding','bindChestForm','chestPartForNotice',
 ];
 for(const name of names){
  expect(name in chestEditorModule).toBe(true);
 }
 expect(typeof bindStageJobsScreen).toBe('function');
 for(const file of ['web/chest-editor-pointer.ts','web/chest-editor-bar.ts']){
  const text=await readFile(new URL(`../${file}`,import.meta.url),'utf8');
  expect(text).not.toMatch(/from\s+['"]\.\/chest-editor\.ts['"]/);
  for(const forbidden of ['fetch(','child_process','Bun.spawn','XMLHttpRequest','/api/']){
   expect(text).not.toContain(forbidden);
  }
 }
 for(const file of ['web/stage-jobs-screen-public.ts','web/stage-jobs-screen-builds.ts']){
  const text=await readFile(new URL(`../${file}`,import.meta.url),'utf8');
  expect(text).not.toMatch(/from\s+['"]\.\/stage-jobs-screen\.ts['"]/);
 }
});

test('chest editor survives throwing setPointerCapture, ignores malformed input targets and unregisters global listeners',()=>withFakeBrowser((node,tracked)=>{
 const pane=node('pane'),bar=node('chest-editor-bar');
 node('bust-mode').value='landmarks';
 let changes=0;
 const mapping={available:true as const,basis:'test',crop:{w:100,h:100},toWorld:(x:number,y:number)=>({x,y})};
 const editor=bindChestEditor({
  pane:pane as unknown as HTMLElement,
  canvas:pane as unknown as HTMLElement,
  project:()=>(x,y)=>({x,y}),
  mapping:()=>mapping,
  changed:()=>{changes++;},download(){},apply(){},reset(){},message(){},inspector:()=>'rig',
 });
 node('chest-edit').dispatchEvent(new Event('click'));
 changes=0;
 pane.dispatchEvent(Object.assign(new Event('pointerdown'),{isPrimary:true,button:0,pointerId:7,clientX:24,clientY:36}));
 expect(node('lm-apex_r-x').value).toBe('24');
 expect(node('lm-apex_r-y').value).toBe('36');
 expect(pane.dataset.chestHover).toBe('move');
 expect(changes).toBeGreaterThan(0);

 // Non-finite move coordinates cannot corrupt landmark coordinates.
 pane.dispatchEvent(Object.assign(new Event('pointermove'),{pointerId:7,clientX:Number.NaN,clientY:12}));
 expect(node('lm-apex_r-x').value).toBe('24');
 pane.dispatchEvent(Object.assign(new Event('pointerup'),{pointerId:7}));
 expect(pane.dataset.chestHover).toBeUndefined();

 // Malformed input/change event targets are ignored cleanly.
 const nullTarget=new Event('input');
 Object.defineProperty(nullTarget,'target',{value:null});
 const numTarget=new Event('input');
 Object.defineProperty(numTarget,'target',{value:{id:42,value:'10'}});
 expect(()=>bar.dispatchEvent(nullTarget)).not.toThrow();
 expect(()=>bar.dispatchEvent(numTarget)).not.toThrow();

 editor.dispose();
 expect(tracked.docRemove).toEqual(tracked.docAdd);
 expect(tracked.winRemove).toEqual(tracked.winAdd);
}));

test('chestCircles omits derived landmark regions with non-finite coordinates or radii',()=>withFakeBrowser(()=>{
 const mapping={available:true as const,basis:'test',crop:{w:100,h:100},toWorld:(x:number,y:number)=>({x,y})};
 const out=chestCircles(mapping,{
  active:()=>true,
  mode:()=>'landmarks',
  flashing:()=>false,
  landmarks:()=>({
   spec:{apex_r:[10,20],apex_l:[90,20],cleavage:[50,30],alpha:0.2,clearance:2},
   derived:{
    D:10,
    dR:10,dL:10,RR:15,RL:18,
    refusal:null,
    regions:[
     {name:'bust_r',shape:'circle',cx:Number.NaN,cy:20,r:10,bone:'boob_r',spacing:14,band:5},
     {name:'bust_l',shape:'circle',cx:90,cy:20,r:12,bone:'boob_l',spacing:14,band:6},
    ],
   },
  }),
 },()=>undefined);
 expect(out.map(row=>row.label)).toEqual(['bust_l r:12 b:6']);
}));

test('boneSetup handles non-object documents, inherited properties and non-finite channels',()=>{
 const {bound}=makeStageMock();
 const {boneSetup}=bound.panels;
 expect(boneSetup(null).names).toEqual([]);
 expect(boneSetup(undefined).names).toEqual([]);
 expect(boneSetup('invalid').names).toEqual([]);
 const proto={rotation:99};
 const bone=Object.assign(Object.create(proto) as Record<string,unknown>,{name:'neck',x:12,y:Number.NaN,scaleX:Number.POSITIVE_INFINITY});
 const parsed=boneSetup({bones:[null,{name:123},bone]});
 expect(parsed.names).toEqual(['neck']);
 expect(parsed.get('neck')).toEqual({x:12});
});

test('refreshApplied drops out-of-order stale history responses and ignores responses after disposal',async()=>{
 const resolvers:((value:{depth:number;records:unknown[]})=>void)[]=[];
 const {live,bound}=makeStageMock({
  api:()=>new Promise(resolve=>{resolvers.push(resolve);}),
 });
 const first=bound.builds.refreshApplied();
 const second=bound.builds.refreshApplied();
 resolvers[1]!({depth:2,records:[{id:'new'}]});
 await second;
 expect((live.appliedHistory as {depth:number}|null)?.depth).toBe(2);
 resolvers[0]!({depth:1,records:[{id:'old'}]});
 await first;
 expect((live.appliedHistory as {depth:number}|null)?.depth).toBe(2);
 const late=bound.builds.refreshApplied();
 live.disposed=true;
 resolvers[2]!({depth:3,records:[{id:'late'}]});
 await late;
 expect((live.appliedHistory as {depth:number}|null)?.depth).toBe(2);
});

test('publicEditor.meshEdit and screen return null instead of throwing when rig-root has no parent',()=>{
 const {editor}=makeStageMock({
  meshEditor:{session:()=>({source:{},ops:()=>[]}),overlay:()=>({vertices:[]})},
  rigProject:()=>((x:number,y:number)=>({x,y})),
  heldSceneCamera:()=>null,
 });
 expect(editor.meshEdit()).toBeNull();
 expect(editor.screen(1,2)).toBeNull();
});
