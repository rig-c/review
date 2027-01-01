import {expect,test} from 'bun:test';
import {bindStageJobsScreen} from '../web/stage-jobs-screen.ts';
import {createWindModel} from '../src/environment.ts';

function stage(ports:object={}){
 const wind=createWindModel();
 let snapshots=0;
 const meshTriangles:Record<string,number>={};
 const animations:{name:string;duration:number}[]=[];
 const live={
  publicEditor:undefined as unknown,screenDom:{getElementById:()=>null,querySelector:()=>null,querySelectorAll:()=>[]},pairSidePrefix:()=>'',pairSinks:{a:{},b:{}},
  lastOverlay:{meshTriangles},assets:{animations},data:{manifest:{animations:[{id:'idle',duration:1}]}},
  wind:{snapshot:()=>{snapshots++;return wind.snapshot();}},gravityValue:()=>1,environmentApplied:()=>true,
  disposed:false,appliedHistory:null,canManageApplied:()=>true,api:async()=>({depth:0,records:[]}),
  stripView:{rows:new Array<{value:number;verdict:string}>(2)},densityStrip:{status:()=>{}},message:()=>{},...ports,
 };
 const jobs=bindStageJobsScreen(live as unknown as Parameters<typeof bindStageJobsScreen>[0]);
 const editor=live.publicEditor as {
  mesh:{strip:{load:(index:number)=>Promise<{error:string}>}};
  stage:(side:string)=>unknown;
  posed:(slot:string)=>unknown;
  screen:(x:number,y:number)=>{x:number;y:number}|null;
 };
 return {live,jobs,editor,snapshots:()=>snapshots,meshTriangles,animations};
}

test('strip triangle agreement ignores inherited slots and preserves own zero counts',()=>{
 const {jobs,meshTriangles}=stage();
 const {triangles}=jobs.builds.rigStageJobs.stripLoad;
 for(const key of ['constructor','__proto__','toString']){
  expect(triangles(key)).toBeNull();
  Object.defineProperty(meshTriangles,key,{value:0});
  expect(triangles(key)).toBe(0);
 }
});

test('strip automation ignores non-indices, sparse holes and inherited rows',async()=>{
 const {editor,live}=stage(),{load}=editor.mesh.strip;
 const row={value:2,verdict:'failed'};
 const rows=live.stripView.rows;
 rows[0]=row;
 Object.setPrototypeOf(rows,{1:row,'-1':row,'0.5':row});
 expect((await load(0)).error).toContain('DENSITY_STRIP_ROW_NOT_LOADABLE');
 for(const index of [NaN,Infinity,-Infinity,2,1,-1,.5,'constructor','__proto__']){
  expect(await Reflect.apply(load,null,[index])).toEqual({error:'DENSITY_STRIP_NOT_FOUND'});
 }
 rows.length=0;
 expect(await load(0)).toEqual({error:'DENSITY_STRIP_NOT_FOUND'});
});

test('empty and sparse clip lists preserve manifest fallback and explicit zero duration',()=>{
 const {jobs,animations}=stage(),{clipDuration}=jobs.environment;
 expect(clipDuration('unknown')).toBe(0);
 expect(clipDuration('idle')).toBe(1);
 animations[2]={name:'idle',duration:0};
 expect(clipDuration('idle')).toBe(0);
 expect(clipDuration('unknown')).toBe(0);
});

test('schedule export and cache key use one snapshot per read',()=>{
 const {jobs,snapshots,animations}=stage(),{worldFor}=jobs.environment;
 const first=worldFor('idle');
 expect('schedule' in first).toBe(true);
 expect(snapshots()).toBe(1);
 expect(worldFor('idle')).toBe(first);
 animations.push({name:'idle',duration:2});
 expect(worldFor('idle')).not.toBe(first);
 expect(snapshots()).toBe(3);
});

test('an applied history response cannot mutate the stage after unmount',async()=>{
 const {jobs,live}=stage();
 const pending=jobs.builds.refreshApplied();
 live.disposed=true;
 await pending;
 expect(live.appliedHistory).toBeNull();
});

test('mesh Apply reports missing overlay data instead of an inherited count',async()=>{
 const part='constructor',count={vertices:3,triangles:1,hull:3};
 const lines:string[]=[];
 const producer={package:'producer',version:'1'};
 const {jobs,meshTriangles}=stage({
  rebuildStatus:{inputs:{configHash:'original'},producer},stageCheck:{lines:[],check:null},
  layers:{mesh:true},stageWorld:()=>null,redrawOverlay:()=>{},
  meshPanel:{precheck:()=>[],busy:()=>{},status:()=>{},readout:()=>{},
   counts:(rows:{text:string}[])=>lines.push(rows.at(-1)!.text)},
 });
 const screen=jobs.builds.rigStageJobs;
 Object.assign(screen,{
  draft:undefined,schedule:()=>null,setScopedBusy:()=>{},writeDraft:()=>{},changed:()=>{},
  target:()=>({}),swap:async()=>{},api:async()=>({
   status:'built',id:'mesh',lines:[],op:'remesh',producer,reused:true,check:null,
   build:{modelHash:'revision',modelUrl:'model'},request:{patchSha256:'patch',patch:{ops:[]}},
   remesh:{part,before:count,after:count,modelTriangles:1},
  }),
 });
 await jobs.mesh.applyMesh(part,{});
 expect(lines[0]).toContain('overlay draws not read triangle(s)');
 Object.defineProperty(meshTriangles,part,{value:1});
 await jobs.mesh.applyMesh(part,{});
 expect(lines[1]).toContain('MESH_COUNTS_AGREE');
});

test('an unavailable comparison side has no inspectable stage',()=>{
 const {editor}=stage({paired:true,pairPlayers:{},readSideJobState:()=>undefined});
 expect(editor.stage('constructor')).toBeNull();
 expect(editor.stage('b')).toBeNull();
});

test('inspection skips sparse poses and strips image data from the matching slot',()=>{
 const order:{slot:string;image:string}[]=[];
 const {editor}=stage({heldSceneCamera:()=>null,player:{posedFrame:()=>({order})}});
 expect(editor.posed('layer')).toBeNull();
 order[1]={slot:'layer',image:'excluded'};
 expect(editor.posed('layer')).toEqual({slot:'layer'});
 expect(editor.posed('other')).toBeNull();
});

test('world projection preserves negative and off-pane positions and refuses nonfinite pixels',()=>{
 const pane={getBoundingClientRect:()=>({left:10,top:5}),clientLeft:1,clientTop:2};
 const {editor}=stage({heldSceneCamera:()=>({}),el:()=>({parentElement:pane}),
  rigProject:()=>((x:number,y:number)=>({x:x*2,y:-y*2}))});
 expect(editor.screen(-20,100)).toEqual({x:-29,y:-193});
 for(const n of [NaN,Infinity,-Infinity,Number.MAX_VALUE]){
  expect(editor.screen(n,0)).toBeNull();
  expect(editor.screen(0,n)).toBeNull();
 }
});
