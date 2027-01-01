import { controllerSource } from './helpers/rig-controller-source.ts';
import { createViewportController, createViewportState } from '../web/viewport-controller.ts';
import { createRigViewportProvider, type RigViewportHost } from '../web/rig-viewport-provider.ts';
import type { ModelAssets, PoseBounds, PosedFrame, RigPlayer, SlotFilter } from '@rig-c/play';
import { cameraFrame } from '../web/camera-view.ts';
import { test, expect } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { numericCamera, restoredZoom } from '../web/inspection-persistence.ts';

function rigFramingHarness(stage:PoseBounds|null,initialBounds:PoseBounds|null,factory= createRigViewportProvider) {
 const nodes=new Map<string,{clientWidth:number;clientHeight:number;hidden:boolean;checked:boolean;textContent:string;style:Record<string,string>}>();
 const node=(id:string)=>{if(!nodes.has(id))nodes.set(id,{clientWidth:575,clientHeight:436,hidden:false,checked:false,textContent:'',style:{}});return nodes.get(id)!;};
 let drawn=initialBounds,filtered=initialBounds,boundsReads=0,generation=0,selection:PoseBounds|null=null;
 let drawnFrame:PosedFrame|undefined={generation,order:[]};
 const newPlayer=()=>({slots:null as SlotFilter|null,get generation(){return generation;},
  bounds(this:{slots:SlotFilter|null}){boundsReads++;return this.slots===null?drawn:filtered;},renderer:{syncPixelRatio(){}}}) as unknown as RigPlayer;
 let player:RigPlayer|null=newPlayer(),assets={stage} as ModelAssets;
 const state=createViewportState();
 const host:RigViewportHost={
  el:<T extends HTMLElement=HTMLElement>(id:string)=>node(id) as unknown as T,
  player:()=>player,assets:()=>assets,referenceSize:()=>null,view:()=> 'rig',referenceGeneration:()=>1,
  parts:()=>({value:()=>selection?{slot:'lantern'}:null,bounds:()=>selection,frame:()=>drawnFrame}),
  text:(id,value)=>{node(id).textContent=value;},message:()=>{},redrawOverlay:()=>{},
 };
 const provider=factory(host,state),render=provider.render;
 // Replace only numeric DOM output. Camera math and physical root writes remain real.
 provider.render=controller=>render({...controller,renderNumericView:()=>{},renderCameraControls:()=>{}});
 const controller=createViewportController(provider,state);
 return {provider,controller,state,node,newPlayer,boundsReads:()=>boundsReads,
  source:()=>({player,assets}),use:(source:{player:RigPlayer|null;assets:ModelAssets})=>{player=source.player;assets=source.assets;drawnFrame={generation,order:[]};},
  pose:(value:PoseBounds|null)=>{drawn=value;generation++;},select:(value:PoseBounds|null)=>{selection=value;},
  render:(ready=true)=>{drawnFrame=ready?{generation,order:[]}:undefined;},
  filter:(value:PoseBounds|null)=>{filtered=value;player!.slots=['lantern'];generation++;},
  whole:()=>{player!.slots=null;generation++;},
 };
}

test('#496 one framing box encloses declared stage and initial drawn bounds in render, geometry and layout key',()=>{
 const h=rigFramingHarness({x:0,y:0,width:80,height:80},{x:-11,y:-11,width:22,height:22});
 const box={x:-11,y:-11,width:91,height:91};
 expect(h.provider.geometry('rig')?.box).toEqual(box);
 expect(h.provider.layoutKey()).toContain(JSON.stringify(box));
 h.controller.fitCamera();
 expect(h.state.displayedCenter).toEqual({x:34.5,y:34.5});
 const scale=Math.min((575-28)/91,(436-58)/91);
 expect(h.state.rigScale).toBe(scale);
 const top=parseFloat(h.node('rig-root').style.top!);
 expect(top-11*scale).toBeGreaterThanOrEqual(29);
 expect(top+11*scale).toBeLessThanOrEqual(436-29);
 expect(h.boundsReads()).toBe(1);
});

async function singleControlReadbackHarness(h:ReturnType<typeof rigFramingHarness>) {
 const source=await readFile(new URL('../web/main.ts',import.meta.url),'utf8')+controllerSource('inspection-screen');
 const start=source.indexOf('function controlState()'),end=source.indexOf('async function inspectControlTime(',start);
 const sharedStart=source.indexOf('function applyControlLayers('),sharedEnd=source.indexOf('const pairScreen=bindPairScreen(',sharedStart);
 expect(start).toBeGreaterThan(0);expect(end).toBeGreaterThan(start);
 expect(sharedStart).toBeGreaterThan(0);expect(sharedEnd).toBeGreaterThan(sharedStart);
 const script=`function open(viewport,source){
  const {player,assets}=source,{paneFrame,updateCamera,fitActiveCamera,fitCamera,setCameraSync,numericView}=viewport;
  const managed=false,suspended=false;
  const parts=null,appearance=null,referenceSize=null,animation='idle',time=.25,duration=1,playing=false,video=null,persistence=null;
  const layers={images:true,mesh:false,bones:false},data={},saving=false,stripBusy=false;
  let seekingControl=false;
  const el=()=>({dataset:{orientation:'horizontal'}}),canRepeatIdle=()=>false,localDraft=()=>false;
  const layoutEligibility=()=>null,controlComparison=()=>({});
  ${source.slice(sharedStart,sharedEnd)}
  ${source.slice(start,end)}
  return {observe:controlState,apply:command=>applyControl(command,new AbortController().signal)};
 }`;
 const code=new Bun.Transpiler({loader:'ts',target:'bun'}).transformSync(script);
 return new Function('viewport','source',code+';return open(viewport,source);')(h.controller,h.source()) as {
  observe():import('../src/control.ts').ControlInspection;
  apply(command:import('../src/control.ts').ControlCommand):Promise<void>;
 };
}

test('#496 actual single control readback reports zero fitted pan and replays expanded-frame cameras without drift',async()=>{
 const h=rigFramingHarness({x:0,y:0,width:80,height:80},{x:-11,y:-11,width:22,height:22});
 const app=await singleControlReadbackHarness(h);
 h.controller.fitActiveCamera('rig');
 expect(h.state.cameraCenter).toEqual({x:34.5,y:34.5});
 expect(app.observe().cameras.rig!.pan).toEqual({x:0,y:0});
 for(const camera of [{zoom:1,pan:{x:0,y:0}},{zoom:1.75,pan:{x:47,y:-23}},{zoom:.8,pan:{x:-35,y:14}}]){
  await app.apply({type:'camera',target:'rig',...camera});
  const expected=h.controller.numericView().cameras.rig!;
  for(let replay=0;replay<3;replay++){
   const readback=app.observe();
   expect(readback.cameras.rig!.zoom).toBe(camera.zoom);
   expect(readback.cameras.rig!.pan.x).toBeCloseTo(camera.pan.x,10);
   expect(readback.cameras.rig!.pan.y).toBeCloseTo(camera.pan.y,10);
   expect(readback.animation).toBe('idle');expect(readback.time).toBe(.25);
   await app.apply({type:'camera',target:'rig',...readback.cameras.rig!});
   const actual=h.controller.numericView().cameras.rig!;
   expect(actual.center.x).toBeCloseTo(expected.center.x,10);
   expect(actual.center.y).toBeCloseTo(expected.center.y,10);
   expect(actual.zoom).toBe(expected.zoom);
   expect(actual.visible.width).toBeCloseTo(expected.visible.width,10);
   expect(actual.visible.height).toBeCloseTo(expected.visible.height,10);
  }
 }
});

test('#496 actual single control readback keeps no-stage live pose/filter and missing-player fallbacks',async()=>{
 const h=rigFramingHarness(null,{x:-20,y:-12,width:28,height:30}),app=await singleControlReadbackHarness(h);
 for(const bounds of [{x:-20,y:-12,width:28,height:30},{x:12,y:-40,width:40,height:60}]){
  h.pose(bounds);h.controller.fitActiveCamera('rig');
  expect(app.observe().cameras.rig!.pan).toEqual({x:0,y:0});
  h.filter({x:bounds.x+1,y:bounds.y+2,width:10,height:12});
  h.controller.fitCamera();
  const center={x:bounds.x+6,y:bounds.y+8},before=h.controller.numericView().cameras.rig!;
  const readback=app.observe().cameras.rig!;
  expect(readback.pan.x).toBeCloseTo((center.x-h.state.cameraCenter!.x)*h.state.rigScale,10);
  expect(readback.pan.y).toBeCloseTo((h.state.cameraCenter!.y-center.y)*h.state.rigScale,10);
  await app.apply({type:'camera',target:'rig',...readback});
  const after=h.controller.numericView().cameras.rig!;
  expect(after.center.x).toBeCloseTo(before.center.x,10);
  expect(after.center.y).toBeCloseTo(before.center.y,10);
  expect(after.visible.width).toBeCloseTo(before.visible.width,10);
  expect(after.visible.height).toBeCloseTo(before.visible.height,10);
  h.whole();
 }
 for(const stage of [null,{x:0,y:0,width:80,height:80}]){
  const absent=rigFramingHarness(stage,null);
  absent.use({...absent.source(),player:null});
  absent.state.cameraCenter={x:31,y:29};absent.state.zoom=2;absent.state.rigScale=2;
  const missing=await singleControlReadbackHarness(absent),observed=missing.observe();
  expect(observed.cameras.rig).toEqual({zoom:1,pan:stage?{x:18,y:-22}:{x:0,y:0}});
  expect(observed.view!.cameras.rig).toBeNull();expect(observed.capabilities.camera).toBe(false);
  await expect(missing.apply({type:'camera',target:'rig',zoom:1,pan:{x:0,y:0}})).rejects.toThrow('CONTROL_CAMERA_UNAVAILABLE');
 }
});

test('#496 absent stage preserves live pose/filter bounds, layout and camera fallback',()=>{
 const actual={x:-12,y:-15,width:24,height:30},h=rigFramingHarness(null,actual);
 expect(h.provider.geometry('rig')?.box).toBe(actual);
 h.controller.fitCamera();
 const key=h.provider.layoutKey(),scale=h.state.rigScale;
 const moved={x:-30,y:-40,width:60,height:80};h.pose(moved);
 expect(h.provider.geometry('rig')?.box).toBe(moved);
 expect(h.provider.layoutKey()).not.toBe(key);
 h.controller.fitCamera();expect(h.state.rigScale).not.toBe(scale);
 const filtered={x:-4,y:-5,width:8,height:10};h.filter(filtered);
 expect(h.provider.geometry('rig')?.box).toBe(filtered);
 h.controller.fitCamera();expect(h.state.displayedCenter).toEqual({x:0,y:0});
 h.whole();expect(h.provider.geometry('rig')?.box).toBe(moved);
 h.pose(null);expect(h.provider.geometry('rig')).toBeNull();
});

test('#496 degenerate stage/drawn bounds never seal an empty frame',()=>{
 for(const invalid of [null,{x:0,y:0,width:0,height:20},{x:0,y:0,width:20,height:0},{x:NaN,y:0,width:20,height:20},{x:0,y:0,width:Infinity,height:20}]){
  const pending=rigFramingHarness({x:0,y:0,width:80,height:80},invalid);
  expect(pending.provider.geometry('rig')?.box).toEqual({x:0,y:0,width:80,height:80});
  pending.pose({x:-10,y:-10,width:20,height:20});
  pending.render();
  expect(pending.provider.geometry('rig')?.box).toEqual({x:-10,y:-10,width:90,height:90});
  const absent=rigFramingHarness(invalid,null);
  expect(absent.provider.geometry('rig')).toBeNull();
  absent.pose({x:-10,y:-10,width:20,height:20});
  expect(absent.provider.geometry('rig')?.box).toEqual({x:-10,y:-10,width:20,height:20});
 }
});

test('#496 stage basis waits for a successful coherent unfiltered draw, then ignores later selection and animation',()=>{
 const stage={x:0,y:0,width:80,height:80},h=rigFramingHarness(stage,{x:-11,y:-11,width:22,height:22});
 h.render(false);
 expect(h.provider.geometry('rig')?.box).toEqual(stage);
 expect(h.boundsReads()).toBe(0);
 h.render();h.pose({x:-12,y:-12,width:24,height:24});
 expect(h.provider.geometry('rig')?.box).toEqual(stage);
 h.filter({x:-2,y:-2,width:4,height:4});h.render();
 expect(h.provider.geometry('rig')?.box).toEqual(stage);
 expect(h.boundsReads()).toBe(0);
 h.whole();h.render();
 expect(h.provider.geometry('rig')?.box).toEqual({x:-12,y:-12,width:92,height:92});
 h.filter({x:1,y:1,width:1,height:1});h.select({x:1,y:1,width:1,height:1});h.render();
 expect(h.provider.geometry('rig')?.box).toEqual({x:-12,y:-12,width:92,height:92});
 expect(h.boundsReads()).toBe(1);
});

test('#496 changing animation bounds keeps camera/layout/root stable; new players/assets invalidate the frame',()=>{
 const h=rigFramingHarness({x:0,y:0,width:80,height:80},{x:-11,y:-11,width:22,height:22});
 h.controller.fitCamera();
 const original=h.source(),box=h.provider.geometry('rig')!.box,key=h.provider.layoutKey();
 const view=h.controller.numericView(),root={...h.node('rig-root').style};
 for(const pose of [{x:-200,y:-300,width:400,height:600},{x:10,y:20,width:1,height:1},null]){
  h.pose(pose);h.controller.fitCamera();
  expect(h.provider.geometry('rig')?.box).toEqual(box);
  expect(h.provider.layoutKey()).toBe(key);
  expect(h.controller.numericView()).toEqual(view);
  expect(h.node('rig-root').style).toEqual(root);
 }
 expect(h.boundsReads()).toBe(1);
 h.pose({x:-30,y:-20,width:60,height:40});
 h.use({player:h.newPlayer(),assets:original.assets});
 expect(h.provider.geometry('rig')?.box).toEqual({x:-30,y:-20,width:110,height:100});
 h.use(original);
 expect(h.provider.geometry('rig')?.box).toEqual(box);
 h.use({player:original.player,assets:{stage:{x:0,y:0,width:100,height:100}} as ModelAssets});
 expect(h.provider.geometry('rig')?.box).toEqual({x:-30,y:-20,width:130,height:120});
});

test('#496 explicit camera and saved numeric coverage survive the expanded basis; selection Fit retains live part bounds',()=>{
 const stage={x:0,y:0,width:80,height:80},h=rigFramingHarness(stage,{x:-11,y:-11,width:22,height:22});
 const oldFrame=cameraFrame('world',stage,575,436,28,58)!;
 const saved=numericCamera('world',{x:17,y:23},2,oldFrame.baseScale*2,575,436)!;
 h.state.cameraRestoring=true;
 h.state.cameraCenter={...saved.center};
 const frame=h.controller.paneFrame('rig')!;
 h.state.zoom=restoredZoom(saved,frame.baseScale,575,436);
 h.controller.fitCamera();
 const restored=h.controller.numericView().cameras.rig!;
 expect(restored.center).toEqual(saved.center);
 expect(restored.visible.width).toBeCloseTo(saved.visible.width,10);
 expect(restored.visible.height).toBeCloseTo(saved.visible.height,10);
 const explicit={center:{...h.state.cameraCenter},zoom:h.state.zoom};
 h.pose({x:-200,y:-300,width:400,height:600});h.controller.fitCamera();
 expect({center:h.state.cameraCenter,zoom:h.state.zoom}).toEqual(explicit);
 h.state.cameraRestoring=false;
 h.select({x:-10,y:-10,width:30,height:40});h.controller.fitActiveCamera('rig');
 expect(h.state.cameraCenter!.x).toBeCloseTo(5,10);
 expect(h.state.cameraCenter!.y).toBeCloseTo(10,10);
 expect(h.state.rigScale).toBeCloseTo(Math.min((575-28)/30,(436-58)/40),10);
 h.select(null);h.controller.fitActiveCamera('rig');
 expect(h.state.zoom).toBe(1);
 expect(h.state.cameraCenter).toEqual({x:34.5,y:34.5});
});

test('#496 shared viewport keeps stable frames through pose changes and publication rollback',async()=>{
 const h=rigFramingHarness({x:0,y:0,width:80,height:80},{x:-11,y:-11,width:22,height:22});
 h.controller.fitCamera();
 const original=h.source(),box=h.provider.geometry('rig')!.box,key=h.provider.layoutKey(),view=h.controller.numericView();
 h.pose({x:-300,y:-400,width:600,height:800});h.controller.fitCamera();
 expect(h.provider.layoutKey()).toBe(key);
 expect(h.controller.numericView()).toEqual(view);
 h.use({player:h.newPlayer(),assets:{stage:{x:0,y:0,width:40,height:40}} as ModelAssets});
 expect(h.provider.geometry('rig')?.box).toEqual({x:-300,y:-400,width:600,height:800});
 h.use(original);h.controller.fitCamera();
 expect(h.provider.geometry('rig')?.box).toEqual(box);
 expect(h.controller.numericView()).toEqual(view);
});
