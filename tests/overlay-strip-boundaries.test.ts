import {expect,test} from 'bun:test';
import type {PosedMesh} from '@rig-c/play';
import {candidateRow} from '../src/density-strip.ts';
import {stageLoadStripRow} from '../web/rebuild-client-stage-strip.ts';
import type {StageJobScreen} from '../web/rebuild-client-stage.ts';
import {captureRigGeometry,RigOverlays,type OverlayPlayer} from '../web/rig-overlays.ts';

const slots=['__proto__','constructor','toString','cloth'];
const player:OverlayPlayer={
 posedFrame:()=>({order:slots.map<PosedMesh>((slot,z)=>({
  slot,z,kind:'mesh',page:'mesh',sequence:0,pma:false,blend:'Normal',tint:[1,1,1,1],
  vertices:[0,0,1,0,0,1,1,1],uvs:[0,0,1,0,0,1,1,1],triangles:[0,1,2,1,3,2],
 }))}),
 bone(){throw new Error('Unexpected bone read');},
};
const settings={mesh:true,bones:false,images:true,meshOpacity:1};

test('overlay counts keep prototype names as independent own slots in geometry and snapshots',()=>{
 const geometry=captureRigGeometry(player,[],settings);
 expect(geometry.warnings).toEqual([]);
 const overlay=new RigOverlays({
  canvas:{style:{pointerEvents:''},getContext:()=>null} as unknown as HTMLCanvasElement,
  rigRoot:{style:{visibility:''}} as HTMLElement,
 });
 const view={settings,project:(x:number,y:number)=>({x,y})};
 const empty=overlay.redraw(view);
 const snapshot=overlay.refresh({...view,player,bones:[]});
 for(const counts of [geometry.meshTriangles,snapshot.meshTriangles]){
  expect(Object.getPrototypeOf(counts)).toBeNull();
  expect(Object.keys(counts)).toEqual(slots);
  for(const slot of slots)expect(counts[slot]).toBe(2);
 }
 snapshot.meshTriangles['__proto__']=17;
 expect(overlay.redraw(view).meshTriangles['__proto__']).toBe(2);
 overlay.dispose();
 for(const counts of [empty.meshTriangles,overlay.redraw(view).meshTriangles]){
  expect(Object.getPrototypeOf(counts)).toBeNull();
  for(const slot of slots)expect(counts[slot]).toBeUndefined();
 }
});

test('strip loads only own in-bounds numeric integer rows, including parts named like prototype keys',async()=>{
 const counts=captureRigGeometry(player,[],settings).meshTriangles;
 const mesh={vertices:4,triangles:2,hull:4};
 for(const part of slots){
  const row=candidateRow({part,value:4,id:'candidate',entry:{grid:4},modelUrl:'model',applied:false,
   job:{status:'built',producerLine:null,lines:[],check:{pass:true,line:null},build:{modelHash:'built'},
    remesh:{part,before:mesh,after:mesh,modelTriangles:2}}});
  const rows=[row];
  // Index 1 is an in-bounds hole with a loadable inherited row. The other numeric keys are own but invalid.
  rows.length=2;
  Object.setPrototypeOf(rows,{1:row,[part]:row});
  for(const key of [-1,0.5,NaN,Infinity,2**32-1])Object.defineProperty(rows,key,{value:row});
  const loaded:string[]=[];
  const screen={
   state:{stripView:{id:'strip',part,rows},stageSource:{url:'base',prefix:'',hash:'base'},stripPending:null},
   stripLoad:{densityBusy:()=>false,draw(){},triangles:(name:string)=>counts[name]??null,pendingStatus:()=>''},
   busy:()=>false,setBusy(){},selected:()=>false,world:()=>null,
   target:({id}: {id:string})=>({url:id,prefix:'',hash:'built'}),
   swap:async({url}:{url:string})=>{loaded.push(url);},reportStrip(){},renderStrip(){},
  } as unknown as StageJobScreen;
  for(const index of [part,'0',1,2,-1,0.5,NaN,Infinity,2**32-1]){
   expect(await stageLoadStripRow(screen,index as number)).toEqual({error:'DENSITY_STRIP_NOT_FOUND'});
  }
  expect(loaded).toEqual([]);
  expect(screen.state.stripPending).toBeNull();
  expect(await stageLoadStripRow(screen,0)).toMatchObject({ok:true});
  expect(loaded).toEqual([row.id]);
  expect(screen.state.stripPending).toMatchObject({index:0,candidate:row.id});
 }
});
