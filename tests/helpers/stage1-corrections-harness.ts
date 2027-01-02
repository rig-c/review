import {previewDom} from './stage1-corrections-dom.ts';
import {previewModels} from './stage1-corrections-models.ts';
import {createRigViewControls} from './rig-view-controls.ts';
import {rigStagePorts} from './4b-source-probe.ts';
import {createManagedControlBinder} from '../../web/main-dom-lifecycle.ts';
import {expect} from 'bun:test';
import {readFile} from 'node:fs/promises';
import {chestPartFields,seedFields,seedLandmarks} from '../../web/rebuild-client.ts';

export type Stage1ControllerSource = typeof import('./rig-controller-source.ts').controllerSource;

export function createStage1DraftStatus(){
 return {
  available:true,
  handoff:null,
  baseline:null,
  draft:{
   id:'chain',
   kind:'draft-rig' as const,
   at:'2026-04-01T00:00:00.000Z',
   producer:{name:'@rig-c/parts',version:'1.48.0'},
   editable:true,
   config:{path:'derived/drafts/chain/config.json',sha256:'1234567890abcdef'.repeat(4)},
   parts:{path:'derived/drafts/chain/input',files:[]},
   files:[],
  },
  producer:{package:'@rig-c/parts',version:'1.49.0'},
  compiler:{package:'rig-c',version:'2.64.1'},
  reason:null,
 };
}

export async function createStage1PreviewHarness(
 controllerSource:Stage1ControllerSource,
 draftStatus:ReturnType<typeof createStage1DraftStatus>,
){
 const {Image}=await import('@napi-rs/canvas');
 const {RigPlayer,loadModel}=await import('@rig-c/play');
 const {loadModelDocument}=await import('../../src/environment.ts');
 const {PartExplorer,partCatalog,partBounds}=await import('../../web/part-selection.ts');
 const {PartThumbnails,pageRegionTable}=await import('../../web/part-thumbnails.ts');
 const {mountRigStagePanes,bindRigStageViewport,setView:presentSetView,layoutEligibility:presentLayoutEligibility,
  renderLayout:presentRenderLayout,chooseInspectionView:presentChooseInspectionView}=await import('../../web/viewport-pair.ts');
 const {paintAuthoredRig,drawPlayer:presentDrawPlayer}=await import('../../web/scene-plates.ts');
 const {leaveRigDifference:presentLeaveRigDifference}=await import('../../web/parts-viewport-provider.ts');
 const {leavePreviousBuild:presentLeavePreviousBuild}=await import('../../web/previous-build-view.ts');
 const {rendererStatus}=await import('../../web/renderer-status.ts');
 const {selectedInspector}=await import('../../web/workspace-ui.ts');
 const {bindInspectorTabs}=await import('../../web/view-controls.ts');
 const {modelBoneNames,readSetupPose}=await import('../../web/setup-pose.ts');
 const {chestInputIds,chestRegionRows,chestRowId,evaluateChestForm}=await import('../../web/chest-regions-tool.ts');
 const {LANDMARKS,chestField,populateChestBones:fillChestBones,renderChestForm,chestMarkers:readChestMarkers,chestCircles:readChestCircles,exportChest:exportChestFiles}=await import('../../web/chest-editor.ts');
 const {cropWorldMapping}=await import('../../src/chest-regions.ts');
 const {meshEditSource}=await import('../../web/mesh-editor.ts');
 const {
  appliedRecord,
  patchAppliedRecord,
  deltaAppliedRecord,
  recordFor,
  outcomeLine,
  patchOutcomeLine,
  deltaOutcomeLine,
  MESH_DELTA_APPLIED_SOURCE,
  runRebuildApply,
  runRebuildUndo,
  stageApplyMeshDelta,stageApplyPatch,stageApplyRebuild,stageApplyRetarget,stageResetRebuild,stageUndoApply,writeRebuildDraft,
  chestStatusForPart,
  designatedRegions,
  chestSeed,
  noContourReason,
  pickPart,
 }=await import('../../web/rebuild-client.ts');

 const models=await previewModels();
 const {
  pageBytes,inspectedBytes,inspectedHash,
  scratchId,scratchBytes,scratchHash,
  unclippedScratchId,unclippedScratchBytes,unclippedScratchHash,
 }=models;

 const globals=globalThis as unknown as Record<string,unknown>;
 const savedGlobals=new Map(['document','Image','fetch','HTMLElement','HTMLInputElement','HTMLImageElement'].map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]));
 const srcDesc=Object.getOwnPropertyDescriptor(Image.prototype,'src')!;
 class LocalImage extends Image {}
 Object.defineProperty(LocalImage.prototype,'src',{
  get(){return srcDesc.get!.call(this);},
  set(value:unknown){
   const u=typeof value==='string'?new URL(value):null;
   const file=u?u.pathname.split('/').pop()??'':'';
   const img=pageBytes.get(file);
   if(!img)throw new Error(`Undeclared fixture image: ${String(value)}`);
   srcDesc.set!.call(this,img);
  },
 });

 const dom=previewDom();
 const {
  FakeHTMLElement,FakeHTMLInputElement,makeNode,ensureEl,
  inspectorTabs,fakeDocument,
 }=dom;

 const modelResponses=new Map<string,{bytes:Uint8Array;hook?:()=>Promise<void>}>([
  ['http://127.0.0.1:4173/assets/build/skeleton.model.json',{bytes:inspectedBytes}],
  [`http://127.0.0.1:4173/rebuild/${scratchId}/skeleton.model.json`,{bytes:scratchBytes}],
  [`http://127.0.0.1:4173/rebuild/${unclippedScratchId}/skeleton.model.json`,{bytes:unclippedScratchBytes}],
 ]);

 let inspectorBinding:ReturnType<typeof bindInspectorTabs>|null=null;
 let disposeActive:(()=>void)|null=null;
 const restoreGlobals=()=>{
  for(const [key,descriptor] of savedGlobals){
   if(descriptor)Object.defineProperty(globalThis,key,descriptor);
   else delete globals[key];
  }
 };
 const dispose=()=>{
  try{
   disposeActive?.();
   disposeActive=null;
  }finally{
   inspectorBinding?.dispose();
   inspectorBinding=null;
   restoreGlobals();
  }
 };

 try{
  globals.Image=LocalImage;
  globals.HTMLImageElement=LocalImage;
  globals.document=fakeDocument;
  globals.HTMLElement=FakeHTMLElement;
  globals.HTMLInputElement=FakeHTMLInputElement;
  globals.fetch=new Proxy(fetch,{
   apply:async(_t,_s,args:Parameters<typeof fetch>)=>{
    const url=String(args[0]);
    const entry=modelResponses.get(url);
    if(!entry)return new Response('not found',{status:404});
    if(entry.hook)await entry.hook();
    return new Response(new Uint8Array(entry.bytes),{status:200,headers:{'Content-Type':'application/json'}});
   },
  });

  const mainSource=await readFile('web/main.ts','utf8')+controllerSource('player-screen','playback-screen','stage-jobs-screen','stage-draft');
  const sliceBetween=(start:string,end:string,includeEnd=false)=>{
   const a=mainSource.indexOf(start),b=mainSource.indexOf(end,a);
   if(a<0||b<a)throw new Error(`Missing slice ${start} .. ${end}`);
   return mainSource.slice(a,includeEnd?b+end.length:b);
  };
  const mainSlice=[
   sliceBetween('const {editPane,editViewport,editCanvas,viewportState,','// Presenters read the mounted screen'),
   rigStagePorts(mainSource,[
    'el','message','paired','partsCanvas','partsOnly','player','assets','referenceSize','view','referenceGeneration',
    'parts','partsSubject','text','redrawOverlay','previousBuildView','checkpointPair','activeInterviewImage',
    'activeInterviewImages','rigDifference','rigDifferenceFailure','selectedSceneCamera','heldSceneCamera',
    'leavePreviousBuild','leaveRigDifference','previousBuildSelection','previousBuildCamera','screenDom',
    'rigInput','referenceInput','effectiveView','viewport','fitCamera','controls','renderLayout',
   ]),
   sliceBetween('const {viewport,installPartsProvider,rigFramingBox}=','const disconnectLive=').replace('const {fitCamera,','const {')+'\nconst fitCamera=()=>{viewport.fitCamera();onFitCamera?.();};',
   // Stage 1 uses the disposer list and layer state on either side of the act setup.
   sliceBetween('let partModel:unknown=null;','const viewDisposers:(()=>void)[]=[];',true).replace('let inspectorTabs:ReturnType<typeof bindInspectorTabs>|null=null;','let inspectorTabs=stageInspectorTabs;'),
   sliceBetween('\nconst layers=','let referenceSize:'),
   sliceBetween('function setView(','function setReferenceInput('),
   sliceBetween('function drawRig(','function configureTurnPad('),
   sliceBetween('function candidateTake(','function chooseAnimation('),
   sliceBetween('function stageLoadInputs(','async function initPlayer('),
   sliceBetween('function showInspector(','function bindInspector('),
   sliceBetween('function chestEvaluation(','const environmentInputs='),
   sliceBetween('function boneSetup(','async function exportMesh('),
   sliceBetween('async function undoApply(','publicEditor=createStagePublicEditor('),
   sliceBetween('const rigStageJobState=','function renderAppliedBlocks('),
   sliceBetween('async function applyRetarget(','/** The handoff line (#101):'),
   sliceBetween('async function resetRebuild(','async function swapRig('),
   sliceBetween('let chestFormPart:', 'let appliedHistory:'),
   sliceBetween('let stageSource:', 'let stripView:'),
   sliceBetween('let stageCorrectionPart:', 'const ports:RigScreenPorts='),
   controllerSource('stage-draft'),
   sliceBetween('parts=new PartExplorer(',' bindAnimationInspection(); updateStripControls();'),
  ].join('\n');
  const transpiler=new Bun.Transpiler({loader:'ts',target:'bun'});
  const editorSource=await readFile('web/chest-editor.ts','utf8');
  const chestBindingStart=editorSource.indexOf('export function createChestPartBinding('),chestBindingEnd=editorSource.indexOf('export function bindChestForm(',chestBindingStart);
  expect(chestBindingStart).toBeGreaterThanOrEqual(0);expect(chestBindingEnd).toBeGreaterThan(chestBindingStart);
  const chestBinding=editorSource.slice(chestBindingStart,chestBindingEnd).replace('export function','function');
  const mainCode=transpiler.transformSync(chestBinding+mainSlice);

  const disposedAssets:unknown[]=[];
  const disposedPlayers:unknown[]=[];
  const wrappedLoadModel=async(opts:Parameters<typeof loadModel>[0])=>{
   const a=await loadModel(opts);
   const origDispose=a.dispose.bind(a);
   a.dispose=()=>{disposedAssets.push(a);origDispose();};
   return a;
  };
  class TrackedRigPlayer extends RigPlayer {
   override dispose(){
    disposedPlayers.push(this);
    super.dispose();
   }
  }

  const stagePayloads:Record<string,any>={
   inspected:{
    sourceHash:'hash-inspected',
    inspectionSourceHash:'insp-source-1',
    draft:{buildId:'inspected',mappings:[{part:'torso',slot:'torso',skin:'default',attachment:'torso',vertices:5,triangles:4}]},
   },
   [scratchId]:{
    sourceHash:'hash-scratch',
    inspectionSourceHash:'insp-source-1',
    draft:{buildId:scratchId,mappings:[{part:'torso',slot:'torso',skin:'default',attachment:'torso',vertices:5,triangles:3}]},
   },
   [unclippedScratchId]:{
    sourceHash:'hash-unclipped',
    inspectionSourceHash:'insp-source-1',
    draft:{buildId:unclippedScratchId,mappings:[{part:'torso',slot:'torso',skin:'default',attachment:'torso',vertices:5,triangles:3}]},
   },
  };
  const state={
   failStageBuild:null as string|null,
   stagePartsCallCount:0,
   onStagePartsCall:null as ((call:number,buildId:string)=>Promise<void>|void)|null,
   failSelectAfterSelectOnce:false,
   clearPreviewCalls:0,
   playPreviewCalls:0,
   fitCameraHook:null as (()=>void)|null,
   idleModelHook:null as (()=>void)|null,
  };
  const refreshedBuilds:string[]=[];
  const messages:{text:string;error:boolean}[]=[];
  const chestNotices:{text:string|null;error:boolean}[]=[];

  const makeBuiltJob=(id:string,hash:string)=>({
   id,
   kind:'patch' as const,
   op:'remesh' as const,
   status:'built' as const,
   reused:false,
   lines:['remesh ok','check: PASS'],
   producerLine:'remesh ok',
   exitCode:0,
   wallMs:{op:10,compile:10,check:5},
   check:{pass:true,exitCode:0,line:'check: PASS',source:'remesh'},
   diff:{count:1,paths:['/meshes/torso/density']},
   build:{modelUrl:`/rebuild/${id}/skeleton.model.json`,modelHash:hash,files:{}},
   request:{patch:{schema:'rig-review-config-patch/1',config_sha256:draftStatus.draft.config.sha256,ops:[{op:'add',path:'/meshes/torso/density',value:16}],producer:{name:'@rig-c/parts',version:'1.49.0'},op:{cmd:'remesh',args:['--part','torso']}},patchSha256:'patch-sha-123456',configHash:draftStatus.draft.config.sha256},
   producer:{package:'@rig-c/parts',version:'1.49.0'},
   compiler:{package:'rig-c',version:'2.64.1'},
  });
  let activeRebuildJob=makeBuiltJob(scratchId,scratchHash);

  const rebuildStatusPayload={
   available:true,
   draft:draftStatus.draft,
   inputs:{config:'derived/drafts/chain/config.json',parts:'derived/drafts/chain/input',rig:'derived/drafts/chain/out',configHash:draftStatus.draft.config.sha256},
   parts:[{name:'torso',regions:[{name:'bust_r',shape:'circle',cx:20,cy:20,r:6,bone:'torso_bone',spacing:4,band:10}]}],
   contour:{torso:{contour:{regions:[{name:'bust_r',shape:'circle',cx:20,cy:20,r:6,bone:'torso_bone',spacing:4,band:10}]}}},
   producer:draftStatus.producer,
   compiler:draftStatus.compiler,
   reason:null,
  };

  inspectorBinding=bindInspectorTabs(()=>{},()=>{}, {tabs:inspectorTabs.map(button=>({id:button.dataset.inspector!,button:button as unknown as HTMLButtonElement,panels:[],attribute:'aria-selected' as const})),panels:[],initialize:true,reveal:()=>mainScope.workspace.revealInspector()});
  const mainScope:any={
   createManagedControlBinder,
   screenRoot:{inert:false},
   isActive:()=>true,
   paired:false,editSide:'a',pairTransport:null,toolSide:()=> 'single',
   host:null,
   managed:false,
   screenDom:fakeDocument,
   inputRoot:fakeDocument,
   screenUrl:new URL('http://127.0.0.1:4173/'),
   waitForActive:async()=>{},
   activeInterviewImages:null,
   activeInterviewImage:null,
   partsOnly:false,
   controls:createRigViewControls(),
   refreshedBuilds,
   HTMLInputElement:FakeHTMLInputElement,
   HTMLSelectElement:FakeHTMLElement,
   HTMLTextAreaElement:FakeHTMLElement,
   HTMLElement:FakeHTMLElement,
   RigPlayer:TrackedRigPlayer,
   ...await import('../../web/stage-draft-binding.ts'),
   ...await import('../../web/stage-draft-controls.ts'),
   loadModel:wrappedLoadModel,
   loadModelDocument,
   PartExplorer,
   partCatalog,
   partBounds,
   PartThumbnails,
   pageRegionTable,
   mountRigStagePanes,
   bindRigStageViewport,
   presentSetView,
   presentLayoutEligibility,
   presentRenderLayout,
   presentChooseInspectionView,
   presentLeaveRigDifference,
   presentLeavePreviousBuild,
   paintAuthoredRig,
   presentDrawPlayer,
   rendererStatus,
   selectedInspector,
   stageInspectorTabs:inspectorBinding,
   modelBoneNames,
   readSetupPose,
   cropWorldMapping,
   evaluateChestForm,
   chestInputIds,
   chestField,fillChestBones,renderChestForm,
   readChestMarkers,
   readChestCircles,
   exportChestFiles,
   chestRegionRows,
   chestRowId,
   LANDMARKS,
   meshEditSource,
   appliedRecord,
   patchAppliedRecord,
   deltaAppliedRecord,
   recordFor,
   outcomeLine,
   patchOutcomeLine,
   deltaOutcomeLine,
   MESH_DELTA_APPLIED_SOURCE,
   runRebuildApply,
   runRebuildUndo,
   stageApplyMeshDelta,stageApplyPatch,stageApplyRebuild,stageApplyRetarget,stageResetRebuild,stageUndoApply,writeRebuildDraft,
   chestPartFields,
   chestStatusForPart,
   designatedRegions,
   chestSeed,
   seedFields,
   seedLandmarks,
   noContourReason,
   pickPart,
   posedChestMapping:(m:any)=>m,
   chestPoseOffset:()=>({x:0,y:0}),
   onFitCamera:()=>state.fitCameraHook?.(),
   readOnly:null,
   assets:null,
   player:null,
   animation:'',
   time:0,
   duration:0,
   playing:false,
   stageClock:null,
   view:'reference',
   rigInput:{state:'absent'},
   referenceInput:{state:'loaded'},
   effectiveView:'reference',
   referenceSize:{width:64,height:64},
   referenceGeneration:1,
   inDrawRig:false,
   inspectionSourceState:'ready',
   layers:{images:true,mesh:false,bones:false,meshOpacity:0.65},
   data:{
    manifest:{id:'chain',title:'Chain',revision:'1',animations:[],axes:[],references:[],checkpoints:[]},
    capabilities:{preRig:true,playback:false,modeling:false,motion:false,feedback:true,audio:false},
    reviewedSource:{rig:{path:'build/skeleton.model.json',sha256:inspectedHash}},
    feedbackCatalog:{bones:null,slots:null,animations:[]},
    sourceHash:'hash-inspected',
   },
   rebuildStatus:null,
   stageCheck:null,
   stripPending:null,
   appliedHistory:{depth:0,records:[]},
   parts:null,
   overlays:{clear:()=>{}},
   workspace:{revealInspector:()=>{}},
   persistence:{save:()=>{}},
   requirementsPanel:{selectionChanged:()=>{}},
   renderFeedbackTargets:()=>{},
   openReview:()=>{},
   retargetPanel:{load:()=>{}},
   rigFieldsPanel:{load:()=>{}},
   meshPanel:{load:()=>{},select:()=>{},part:()=>'torso',status:()=>{},counts:()=>{},readout:()=>{}},
   meshEditor:{selectionChanged:()=>{},sync:()=>{},setStatusNote:()=>{},statusNote:()=>''},
   chestEditor:{notify:(text:string|null,error=false)=>{chestNotices.push({text,error});},rebind:()=>{},unavailable:()=>{},rebuildState:()=>{},sync:()=>{},syncJobTarget:()=>{},active:()=>false,mode:()=>'circles',flashing:()=>false},
   weightsView:{refresh:()=>{},sync:()=>{}},
   bonesPanel:{load:()=>{},sync:()=>{}},
   cutsPanel:{load:()=>{},shown:()=>{},sync:()=>{}},
   clothPanel:{load:()=>{},shown:()=>{},sync:()=>{}},
   physicsPanel:{clearPreview:()=>{state.clearPreviewCalls++;}},
   idlePanel:{model:()=>state.idleModelHook?.()},
   animationPanel:{loadSource:()=>{},capture:()=>{},fromParts:()=>{},reconcileStageApplied:()=>{}},
   directionPanel:{refresh:()=>{}},
   inspectorBlocks:{select:()=>{}},
   access:{route:(p:string)=>p},
   location:{href:'http://127.0.0.1:4173/',origin:'http://127.0.0.1:4173'},
   document:fakeDocument,
   el:(id:string)=>ensureEl(id),
   input:(id:string)=>ensureEl(id,'input'),
   select:(id:string)=>ensureEl(id,'select'),
   button:(id:string)=>ensureEl(id,'button'),
   option:(value:string,label:string)=>{const o=makeNode('option');o.value=value;o.textContent=label;return o;},
   text:(id:string,val:string)=>{ensureEl(id).textContent=val;},
   tr:(s:string)=>s,
   errorText:(e:unknown)=>e instanceof Error?e.message:String(e),
   assetUrl:(p:string)=>'/assets/'+p.replace(/^\/+/,''),
   pause:()=>{mainScope.playing=false;},
   seek:()=>{},
   playPreview:async()=>{state.playPreviewCalls++;mainScope.playing=true;},
   renderTransport:()=>{},
   renderCues:()=>{},
   renderIdle:()=>{},
   renderDropNotices:()=>{},
   renderHandoff:()=>{},
   refreshPhysics:()=>{},
   refreshApplied:async()=>{},
   canManageApplied:()=>true,
   configureTurnPad:()=>{},
   refreshAnimationInspection:()=>{},
   useWorld:()=>false,
   checkAnimation:()=>'idle',
   worldFor:()=>null,
   stageWorld:()=>null,
   swapRig:async()=>{throw new Error('SWAP_RIG_CALLED_IN_PRE_RIG');},
   retargetStage:()=>null,
   chooseAnimation:()=>{},
   stageChanged:()=>{},
   renderAppliedBlocks:()=>{},
   recordBlock:()=>'mesh',
   rebuildState:()=>{},
   appliedStatus:(t:string)=>{ensureEl('applied-status').textContent=t;},
   redrawOverlay:()=>{},
   message:(text:string,error=false)=>{messages.push({text,error});},
   api:async(path:string,init?:any)=>{
    if(path==='/api/rebuild'){
     if(init?.method!=='POST')return structuredClone(rebuildStatusPayload);
     const body=JSON.parse(init.body);
     return {
      ...activeRebuildJob,
      request:{
       ...activeRebuildJob.request,
       part:body.part??'torso',
       regions:body.regions??[],
       entrySha256:'entry-sha-123456',
       delta:body.delta??{ops:[]},
       deltaSha256:'delta-sha-123456',
      },
     };
    }
    if(path==='/api/stage-parts'){
     const b=init?.headers?.['X-Review-Stage-Build']??'inspected';
     state.stagePartsCallCount++;
     if(state.onStagePartsCall)await state.onStagePartsCall(state.stagePartsCallCount,b);
     if(state.failStageBuild===b)throw new Error('409: {"error":"STAGE_DRAFT_MISMATCH"}');
     return structuredClone(stagePayloads[b]);
    }
    if(path===`/api/rebuild/${scratchId}`)return structuredClone(makeBuiltJob(scratchId,scratchHash));
    if(path===`/api/rebuild/${unclippedScratchId}`)return structuredClone(makeBuiltJob(unclippedScratchId,unclippedScratchHash));
    if(path==='/api/rebuild/undo'){
     return {status:'inspected',undone:scratchId,history:{depth:0,records:[]}};
    }
    throw new Error(`unexpected api ${path}`);
   },
  };

  const fns=new Function(
   'scope',
   `with(scope){${mainCode};refreshStageParts=()=>{refreshedBuilds.push(appliedOnStage?.buildId??'inspected');};return {openStageCorrection,prepareStageDraftBuild,draftInspectedTarget,draftScratchTarget,resolveStageDraftTarget,populateChestBones,loadRebuildStatus,rebindChestPart,applyPatch,applyMeshDelta,applyRebuild,undoApply,resetRebuild,meshSource,activeSetupBones,hasStageModel,setView,renderLayout,fitCamera,getParts:()=>parts,setPlaying:(v)=>{playing=v;},setRebuildBusy:(v)=>{rebuildBusy=v;},setStageModelBones:(v)=>{stageModelBones=v;},setStageDraftTarget:(v)=>{if(typeof stageDraftTarget!=='undefined')stageDraftTarget=v;},getState:()=>({player,assets,partModel,stageModelBones,inspectedModel,appliedOnStage,stageModelHash,stageCorrectionPart,stageDraftSelection,chestFormPart,chestMapping,rebuildBusy,view,effectiveView,rigInput,viewportState:viewport.state,feedbackCatalog:data.feedbackCatalog,stageDraftTarget:typeof stageDraftTarget!=='undefined'?stageDraftTarget:undefined,stageDraftTargets:typeof stageDraftTargets!=='undefined'?stageDraftTargets:undefined})};}`,
  )(mainScope);
  disposeActive=()=>{
   fns.getState().player?.dispose();
   fns.getState().assets?.dispose();
  };

  const partsExplorer=fns.getParts() as InstanceType<typeof PartExplorer>;
  const origSelect=partsExplorer.select.bind(partsExplorer);
  partsExplorer.select=(val)=>{
   origSelect(val);
   if(state.failSelectAfterSelectOnce){
    state.failSelectAfterSelectOnce=false;
    throw new Error('SELECT_POST_MUTATION_FAILURE');
   }
  };
  fns.getState().viewportState.activeCamera='reference';
  fns.renderLayout();
  fns.populateChestBones();
  await fns.loadRebuildStatus();

  return {
   models,
   dom,
   modelResponses,
   fns,
   partsExplorer,
   stagePayloads,
   state,
   disposedAssets,
   disposedPlayers,
   refreshedBuilds,
   chestNotices,
   MESH_DELTA_APPLIED_SOURCE,
   selectedInspector,
   setActiveRebuildJob:(id:string,hash:string)=>{
    activeRebuildJob=makeBuiltJob(id,hash);
   },
   dispose,
  };
 }catch(error){
  dispose();
  throw error;
 }
}
