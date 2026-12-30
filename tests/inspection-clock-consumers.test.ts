import {controllerSource} from './helpers/rig-controller-source.ts';
import {expect,test} from 'bun:test';
import {readFile} from 'node:fs/promises';
import {parseAnimationSourceOp} from '../src/animation-ops.ts';
import {applyAnimationOps} from './helpers/animation-inspection.ts';
import {createViewportController,createViewportState} from '../web/viewport-controller.ts';
import {bindRigStageViewport} from '../web/viewport-pair.ts';
import {PartInspection,partCatalog} from '../web/part-selection.ts';
import {formatSeconds} from '../web/animation-inspection.ts';
import {sourceFunction} from './helpers/4b-source-probe.ts';
const main=await readFile(new URL('../web/main.ts',import.meta.url),'utf8')+controllerSource('playback-screen','stage-jobs-screen');
// Execute the actual consumer body with distinct clocks, without importing the page's startup side effects.
const refresh=main.slice(main.indexOf('function refreshAnimationInspection()'),main.indexOf('\nlet overlays:'));
test('#1200 formats both rejected seek readouts while keeping the exact seek bounds', () => {
 const start = main.indexOf('function seekMarker(');
 const end = main.indexOf('const seekReading=createReadingSeek(', start);
 expect(start).toBeGreaterThanOrEqual(0);
 expect(end).toBeGreaterThan(start);
 const seekMarker = new Function('scope', 'with (scope) { ' +
  new Bun.Transpiler({loader: 'ts'}).transformSync(main.slice(start, end)) + ' return seekMarker; }');
 const messages: string[] = [];
 const duration = 10 / 3;
 const sought: number[] = [];
 const seek = seekMarker({
  duration, formatSeconds, pause: () => {},
  message: (value: string) => messages.push(value),
  seek: (value: number) => sought.push(value),
 });
 expect(seek(undefined, 11 / 3, 'Report')).toBe(false);
 expect(seek(undefined, duration + 0.000001, 'Report')).toBe(false);
 expect(seek(undefined, duration - 0.000001, 'Report')).toBe(true);
 expect(sought).toEqual([duration - 0.000001]);
 expect(messages).toEqual([
  'Explicit time 3.6667 s is outside the current range of 3.3333 s. No substitute time was used.',
  'Explicit time 3.3333 s is outside the current range of 3.3333 s. No substitute time was used.',
 ]);
});

test('inspection panel consumes shown time while the accumulated runtime remains untouched',()=>{
 for(const shown of [0,.375,1]){
  const updates:number[]=[],player={time:4.375,current:'pulse'};
  const panel={update:(t:number)=>updates.push(t),model:()=>{},unavailable:()=>{}};
  new Function('animationPanel','player','time','duration','partModel','inspectionSourceState',refresh+';refreshAnimationInspection();')(panel,player,shown,1,{},'ready');
  expect(updates).toEqual([shown,shown]);expect(player.time).toBe(4.375);
 }
});
test('scratch replacement snapshots inspected time before pause/load and retains bounded seek semantics',()=>{
 const swap=main.slice(main.indexOf('async function swapRig('),main.indexOf('\n/**\n * Mesh Apply'));
 const expression=swap.match(/keepTime=([^,]+),wasPlaying/)![1]!;
 const player={time:4.375};expect(new Function('player','time','return '+expression)(player,.375)).toBe(.375);
 expect(player.time).toBe(4.375);expect(swap).toContain("seek(keepTime,{kind:'reload'})");
});

test('actual in-place swap keeps matching-canvas zoom/pan, skips Difference framing, refits a changed canvas and silently clears a removed part',async()=>{
 const swap=main.slice(main.indexOf('async function swapRig('),main.indexOf('\n/**\n * Mesh Apply'));
 const viewportSource=await readFile(new URL('../web/viewport-pair.ts',import.meta.url),'utf8');
 const assembly=new Bun.Transpiler({loader:'ts'}).transformSync(sourceFunction(viewportSource,'bindRigStageViewport').replace('export function','function'));
 const bindProbeViewport=new Function('createViewportController','createRigViewportProvider',assembly+'\nreturn bindRigStageViewport;');
 const stage={x:-10,y:20,width:100,height:200};
 const entries=partCatalog({slots:[{name:'torso',bone:'root',setup:'body'}],skins:[{name:'default',attachments:{torso:{body:{kind:'region',path:'body'}}}}]},['torso']);
 for(const difference of [false,true])for(const removed of [false,true])for(const resized of [false,true]){
  const parts=new PartInspection();parts.register('single',entries,{} as any);parts.select({side:'single',slot:'torso',mode:'solo'});
  const cameras={rig:{zoom:1.46,center:{x:17,y:-23}},reference:{zoom:2,center:{x:31,y:45}}},before=structuredClone(cameras),messages:unknown[]=[];
  let fits=0;const state={cameraRestoring:false};
  const viewport={state,cancelFit(){},paneCamera:(target:keyof typeof cameras)=>cameras[target],writeCamera:(target:keyof typeof cameras,value:any)=>{cameras[target]=value;},requestFit(){fits++;cameras.rig={zoom:1,center:{x:40,y:120}};}};
  const next={stage:{...stage,width:resized?101:100},animations:[],dispose(){}};
  const deps={parts,viewport,next,messages,entries:removed?[]:entries,stage,difference,bindProbeViewport,createViewportState,createViewportController};
  const body=`return (async()=>{
   const {parts,viewport,next,messages,entries,stage,difference,bindProbeViewport,createViewportState,createViewportController}=deps,waitForActive=async()=>{};
   let geometryReads=0;
   const bind=bindProbeViewport(createViewportController,()=>({geometry:()=>{geometryReads++;return {box:difference?{x:0,y:0,width:512,height:512}:stage};}}));
   const {rigFramingBox}=bind({paired:false,partsOnly:false,partsCanvas:{},rigDifference:difference},createViewportState(),{},()=>null);
   const rebuildFramingBoxes=new WeakMap();
   let stageCorrectionRebinding=0,inspectionSourceState='ready',partModel=null,setupChestWorld=null,stageModelHash=null,stageSource=null,stageDocumentSet=false;
   let player={dispose(){},draw(){}},assets={stage,dispose(){}},animation='',time=.375,playing=false,duration=1;
   const physicsPanel=null,weightsView=null,meshEditor=null,directionPanel=null,idlePanel=null;
   const data={feedbackCatalog:{slots:[]},manifest:{animations:[]}},screenUrl={origin:'http://local'};
   const select=()=>({disabled:true,value:'',replaceChildren(){}}),el=()=>({});
   const stageLoadInputs=()=>({}),loadModel=async()=>next,createInspectionPlayer=()=>({dispose(){},draw(){}}),readSetupChest=()=>null;
   const refreshAnimationInspection=()=>{},pause=()=>{},configureTurnPad=()=>{},pageRegionTable=()=>({}),PartThumbnails=class{},toolSide=()=>'single';
   const loadPartModel=async()=>({model:{},entries}),configurePartSets=()=>{},environmentApplied=()=>false;
   const keptAnimation=()=>false,drawRig=(fn)=>fn(),renderTransport=()=>{},renderCues=()=>{},renderIdle=()=>{};
   const updateChestMapping=()=>{},fitCamera=()=>{},loadModelDocument=async()=>({ok:false}),playPreview=()=>{},message=(...args)=>messages.push(args);
   ${swap}
   await swapRig('http://local/model','/', 'hash');return {selection:parts.value(),restoring:viewport.state.cameraRestoring,cachedFraming:rebuildFramingBoxes.get(next),geometryReads};
  })();`;
  const result=await new Function('deps',new Bun.Transpiler({loader:'ts'}).transformSync(body))(deps);
  expect(result.selection).toEqual(removed?null:{side:'single',slot:'torso',mode:'solo'});
  expect(messages).toEqual([]);expect(result.restoring).toBe(false);expect(fits).toBe(resized?1:0);
  expect(cameras).toEqual(resized?{...before,rig:{zoom:1,center:{x:40,y:120}}}:before);
  expect(result.cachedFraming).toEqual(difference||resized?undefined:stage);
  expect(result.geometryReads).toBe(difference?0:1);
 }
});

// Supplied operations are a separate boundary: neither reader may normalize invalid input.
test('invalid supplied operation and serialized operation record keep their time refusals',()=>{
 const source=JSON.stringify({spec:'rigc-motion/1',animations:{pulse:{duration:1,tracks:[{bone:'chest',property:'rotate',keys:[{t:0,v:[0]},{t:1,v:[15]}]}]}}});
 const op={op:'insert_key' as const,animation:'pulse',track:0,time:-1,value:[2]};
 expect(()=>applyAnimationOps(source,[op])).toThrow('ANIMATION_KEY_TIME_INVALID');
 expect(()=>parseAnimationSourceOp(JSON.parse(JSON.stringify(op)),'draft.ops[0]')).toThrow('draft.ops[0].time: expected finite number >= 0');
});


test('#858 actual swap preserves the entire numeric camera when equal-stage builds have different first drawn bounds',async()=>{
 const swap=main.slice(main.indexOf('async function swapRig('),main.indexOf('\n/**\n * Mesh Apply'));
 // Keep the screen's actual call to the shared assembly and its framing callback.
 const wiringStart=main.indexOf('const {viewport,installPartsProvider,rigFramingBox}=bindRigStageViewport('),wiringEnd=main.indexOf('function preparePartsProvider()',wiringStart);
 const framingDeclaration=main.match(/const rebuildFramingBoxes=[^;]+;/)?.[0];
 if(wiringStart<0||wiringEnd<=wiringStart||!framingDeclaration)throw new Error('Rig viewport framing source boundary missing');
 const wiring=main.slice(wiringStart,wiringEnd);
 const run=async(resized:boolean,removed:boolean)=>{
  const body=`return (async()=>{
   const {bindRigStageViewport,createViewportState,resized,removed}=deps;
   const nodes=new Map();const el=id=>{if(!nodes.has(id))nodes.set(id,{clientWidth:1158,clientHeight:471,hidden:false,style:{}});return nodes.get(id);};
   const stageBox={x:0,y:0,width:80,height:80};let bounds={x:-11,y:-11,width:22,height:22};
   const newPlayer=()=>({dispose(){},draw(){},slots:null,generation:0,bounds:()=>bounds,renderer:{syncPixelRatio(){}}});
   let player=newPlayer(),assets={stage:stageBox,animations:[],dispose(){}},animation='',time=.375,playing=false,duration=1;
   let selected={side:'single',slot:'torso',mode:'solo'};
   const parts={value:()=>selected,frame:()=>({generation:0,order:[]}),bounds:()=>null,register(){},restoreSelection(value){selected=removed?null:value;}};
   let partsOnly=false;
   const paired=false,managed=false,waitForActive=async()=>{},toolSide=()=>'single',sceneBox=()=>null,referenceSize=null,referenceGeneration=0,view='rig';
   const text=()=>{},message=()=>{},redrawOverlay=()=>{},viewportState=createViewportState();
   const partsReference={width:0,height:0},stage={el,text,message,redrawOverlay,paired,partsOnly,parts,referenceSize,referenceGeneration,view,partsCanvas:{width:0,height:0},
    get player(){return player;},get assets(){return assets;},selectedSceneCamera:()=>null,heldSceneCamera:()=>null};
   ${framingDeclaration}
   ${wiring}
   const {fitCamera}=viewport;viewport.renderNumericView=()=>{};
   viewport.state.cameraSync=false;viewport.writeCamera('rig',{zoom:1.8292681684438339,center:{x:17,y:23}});fitCamera();
   const before=structuredClone(viewport.numericView().cameras.rig),beforeFrame={...viewport.paneFrame('rig')};
   let stageCorrectionRebinding=0,inspectionSourceState='ready',partModel=null,setupChestWorld=null,stageModelHash=null,stageSource=null,stageDocumentSet=false;
   const physicsPanel=null,weightsView=null,meshEditor=null,directionPanel=null,idlePanel=null;
   const data={feedbackCatalog:{slots:[]},manifest:{animations:[]}},screenUrl={origin:'http://local'};
   const select=()=>({disabled:true,value:'',replaceChildren(){}});
   const next={stage:{...stageBox,width:resized?81:80},animations:[],dispose(){}};
   const stageLoadInputs=()=>({}),loadModel=async()=>next,createInspectionPlayer=()=>{bounds={x:-30,y:-20,width:60,height:40};return newPlayer();},readSetupChest=()=>null;
   const refreshAnimationInspection=()=>{},pause=()=>{},configureTurnPad=()=>{},pageRegionTable=()=>({}),PartThumbnails=class{};
   const loadPartModel=async()=>({model:{},entries:[]}),configurePartSets=()=>{},environmentApplied=()=>false;
   const keptAnimation=()=>false,drawRig=fn=>fn(),renderTransport=()=>{},renderCues=()=>{},renderIdle=()=>{};
   const updateChestMapping=()=>{},loadModelDocument=async()=>({ok:false}),playPreview=()=>{};
   ${swap}
   await swapRig('http://local/model','/', 'hash');
   const after=viewport.numericView().cameras.rig;
   // Simulate a later observer render and an even larger animated pose: neither may change retained framing.
   bounds={x:-300,y:-200,width:600,height:400};fitCamera();
   return {before,after,later:viewport.numericView().cameras.rig,beforeFrame,afterFrame:viewport.paneFrame('rig'),selected,restoring:viewport.state.cameraRestoring};
  })();`;
  return new Function('deps',new Bun.Transpiler({loader:'ts'}).transformSync(body))({bindRigStageViewport,createViewportState,resized,removed});
 };
 for(const removed of [false,true]){
  const result=await run(false,removed);console.log('CAMERA_SWAP_EQUAL_STAGE '+JSON.stringify(result));
  expect(result.after).toEqual(result.before);expect(result.later).toEqual(result.before);
  expect(result.afterFrame.baseScale).toBe(result.beforeFrame.baseScale);
  expect(result.selected).toEqual(removed?null:{side:'single',slot:'torso',mode:'solo'});expect(result.restoring).toBe(false);
 }
 const changed=await run(true,false);
 expect(changed.after.zoom).toBe(1);expect(changed.after).not.toEqual(changed.before);
});
