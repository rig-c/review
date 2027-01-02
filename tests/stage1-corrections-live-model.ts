import {previewDom} from './helpers/stage1-corrections-dom.ts';
import {previewModels} from './helpers/stage1-corrections-models.ts';
import {createRigViewControls} from './helpers/rig-view-controls.ts';
import {rigStagePorts} from './helpers/4b-source-probe.ts';
import {test,expect} from 'bun:test';
import {readFile} from 'node:fs/promises';
import {chestPartFields,seedFields,seedLandmarks} from '../web/rebuild-client.ts';

// All phases share one player lifetime and one global restoration boundary.
export function registerStage1Preview(controllerSource:typeof import('./helpers/rig-controller-source.ts').controllerSource){
test('#562(ii) handoffText renders joined draft provenance vs installed tools without synthetic handoff, and Stage 1 pre-rig setup instruments load, transact, apply, undo, and reset a verified live preview model while preserving preceding state on race or failure',async()=>{
 const {Image}=await import('@napi-rs/canvas');
 const {RigPlayer,loadModel}=await import('@rig-c/play');
 const {loadModelDocument}=await import('../src/environment.ts');
 const {PartExplorer,partCatalog,partBounds}=await import('../web/part-selection.ts');
 const {PartThumbnails,pageRegionTable}=await import('../web/part-thumbnails.ts');
 const {mountRigStagePanes,bindRigStageViewport,setView:presentSetView,layoutEligibility:presentLayoutEligibility,
  renderLayout:presentRenderLayout,chooseInspectionView:presentChooseInspectionView}=await import('../web/viewport-pair.ts');
 const {paintAuthoredRig,drawPlayer:presentDrawPlayer}=await import('../web/scene-plates.ts');
 const {leaveRigDifference:presentLeaveRigDifference}=await import('../web/parts-viewport-provider.ts');
 const {leavePreviousBuild:presentLeavePreviousBuild}=await import('../web/previous-build-view.ts');
 const {rendererStatus}=await import('../web/renderer-status.ts');
 const {selectedInspector}=await import('../web/workspace-ui.ts');
 const {bindInspectorTabs}=await import('../web/view-controls.ts');
 const {modelBoneNames,readSetupPose}=await import('../web/setup-pose.ts');
 const {chestInputIds,chestRegionRows,chestRowId,evaluateChestForm}=await import('../web/chest-regions-tool.ts');
 const {LANDMARKS,chestField,populateChestBones:fillChestBones,renderChestForm,chestMarkers:readChestMarkers,chestCircles:readChestCircles,exportChest:exportChestFiles}=await import('../web/chest-editor.ts');
 const {cropWorldMapping}=await import('../src/chest-regions.ts');
 const {meshEditSource}=await import('../web/mesh-editor.ts');
 const {
  handoffText,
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
 }=await import('../web/rebuild-client.ts');

 const draftStatus={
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
 const shown=handoffText(draftStatus as any);
 expect(shown.error).toBe(false);
 expect(shown.text).toBe('Draft chain (@rig-c/parts 1.48.0): derived/drafts/chain/config.json sha256 1234567890ab… · parts derived/drafts/chain/input · installed @rig-c/parts 1.49.0 · rig-c 2.64.1');
 expect(shown.text).not.toContain('Handoff ');

 const lockedShown=handoffText({
  ...draftStatus,
  available:false,
  draft:{...draftStatus.draft,editable:false},
  reason:'PARTS_VERDICT_READ_ONLY: Stage 1 sign-off is already recorded',
 } as any);
 expect(lockedShown.error).toBe(true);
 expect(lockedShown.text).toContain('PARTS_VERDICT_READ_ONLY: Stage 1 sign-off is already recorded');

 const {
  pageBytes,inspectedClipPolygon,inspectedClipCss,inspectedDoc,inspectedBytes,
  inspectedHash,scratchId,scratchClipPolygon,scratchClipCss,scratchDoc,
  scratchBytes,scratchHash,unclippedScratchId,unclippedScratchBytes,
  unclippedScratchHash,
 }=await previewModels();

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

 const {
  FakeHTMLElement,FakeHTMLInputElement,makeNode,ensureEl,rigRoot,
  rigEmpty,animSelectEl,inspectorTabs,workspaceLeft,fakeDocument,
 }=previewDom();

 const modelResponses=new Map<string,{bytes:Uint8Array;hook?:()=>Promise<void>}>([
  ['http://127.0.0.1:4173/assets/build/skeleton.model.json',{bytes:inspectedBytes}],
  [`http://127.0.0.1:4173/rebuild/${scratchId}/skeleton.model.json`,{bytes:scratchBytes}],
  [`http://127.0.0.1:4173/rebuild/${unclippedScratchId}/skeleton.model.json`,{bytes:unclippedScratchBytes}],
 ]);

 let inspectorBinding:ReturnType<typeof bindInspectorTabs>|null=null;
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
  let fitCameraHook:(()=>void)|null=null;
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
  let failStageBuild:string|null=null;
  let stagePartsCallCount=0;
  let onStagePartsCall:((call:number,buildId:string)=>Promise<void>|void)|null=null;
  let failSelectAfterSelectOnce=false;
  let clearPreviewCalls=0;
  let playPreviewCalls=0;
  let idleModelHook:(()=>void)|null=null;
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
   ...await import('../web/stage-draft-binding.ts'),
   ...await import('../web/stage-draft-controls.ts'),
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
   onFitCamera:()=>fitCameraHook?.(),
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
   physicsPanel:{clearPreview:()=>{clearPreviewCalls++;}},
   idlePanel:{model:()=>idleModelHook?.()},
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
   playPreview:async()=>{playPreviewCalls++;mainScope.playing=true;},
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
     stagePartsCallCount++;
     if(onStagePartsCall)await onStagePartsCall(stagePartsCallCount,b);
     if(failStageBuild===b)throw new Error('409: {"error":"STAGE_DRAFT_MISMATCH"}');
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
  )(mainScope) as any;

  const partsExplorer=fns.getParts() as InstanceType<typeof PartExplorer>;
  const origSelect=partsExplorer.select.bind(partsExplorer);
  partsExplorer.select=(val)=>{
   origSelect(val);
   if(failSelectAfterSelectOnce){
    failSelectAfterSelectOnce=false;
    throw new Error('SELECT_POST_MUTATION_FAILURE');
   }
  };
  fns.getState().viewportState.activeCamera='reference';
  fns.renderLayout();
  fns.populateChestBones();
  await fns.loadRebuildStatus();

  // 0. Normal Pre-Rig entry before opening correction: no compiled model drawn yet, feedbackCatalog.bones/slots stay null, view is reference, clipPath is baseline 'inset(2px)'.
  expect(fns.getState().player).toBeNull();
  expect(fns.getState().partModel).toBeNull();
  expect(fns.getState().stageModelBones).toBeNull();
  expect(fns.hasStageModel()).toBe(false);
  expect(ensureEl(chestRowId(0,'bone'),'select').disabled).toBe(true);
  expect(ensureEl(chestRowId(0,'bone'),'select').options.map((o:any)=>o.value)).toEqual(['']);
  expect(ensureEl(chestRowId(0,'bone'),'select').value).toBe('');
  expect(ensureEl(chestRowId(0,'name'),'input').value).toBe('bust_r');
  expect(ensureEl(chestRowId(0,'cx'),'input').value).toBe('20');
  expect(fns.getState().chestFormPart).toBe('torso');
  expect(fns.getState().view).toBe('reference');
  expect(fns.getState().effectiveView).toBe('reference');
  expect(fns.getState().viewportState.activeCamera).toBe('reference');
  expect(selectedInspector(fakeDocument)).toBe('view');
  expect(rigRoot.style.clipPath).toBe('inset(2px)');
  expect(partsExplorer.value()).toBeNull();
  expect(partsExplorer.refusal('single')).toBeNull();
  expect(workspaceLeft.querySelector('[data-part-status]')!.textContent).toBe('No compiled rig catalog available');
  expect(fns.meshSource()).toMatchObject({ok:false,code:expect.stringMatching(/^MESH_EDIT_MODEL_UNAVAILABLE:/)});

  // 1. Locked (`inspectionOnly: true`) and unmapped parts refuse in openStageCorrection before loading any model or touching selection.
  stagePayloads.inspected.draft.inspectionOnly=true;
  await expect(fns.openStageCorrection({part:'torso',sourceHash:'hash-inspected',buildId:'inspected',instrument:'mesh'})).rejects.toThrow('PARTS_VERDICT_READ_ONLY');
  delete stagePayloads.inspected.draft.inspectionOnly;
  await expect(fns.openStageCorrection({part:'unknown',sourceHash:'hash-inspected',buildId:'inspected',instrument:'mesh'})).rejects.toThrow('STAGE_DRAFT_MISMATCH');
  expect(fns.getState().player).toBeNull();
  expect(disposedAssets).toHaveLength(0);

  // 2. Exact `(buildId, url, modelHash)` tuple enforcement: refuses missing/invalid fields without falling back to stageModelHash, and uses a single bounded stageDraftTarget instead of an unbounded Map.
  expect(fns.getState().stageDraftTargets).toBeUndefined();
  expect(fns.getState().stageDraftTarget).toBeNull();
  expect(()=>fns.draftScratchTarget('','/rebuild/a/skeleton.model.json',scratchHash)).toThrow('STAGE_DRAFT_MISMATCH');
  expect(()=>fns.draftScratchTarget('inspected','/rebuild/a/skeleton.model.json',scratchHash)).toThrow('STAGE_DRAFT_MISMATCH');
  expect(()=>fns.draftScratchTarget(scratchId,'',scratchHash)).toThrow('STAGE_DRAFT_MISMATCH');
  expect(()=>fns.draftScratchTarget(scratchId,`/rebuild/${scratchId}/skeleton.model.json`,'')).toThrow('STAGE_DRAFT_MISMATCH');
  await expect(fns.resolveStageDraftTarget(scratchId)).rejects.toThrow('STAGE_DRAFT_STALE');

  // 2b. First-open commit rollback after parts.select mutates explorer/view/camera/inspector and nextPlayer writes root clip:
  // everything rolls back cleanly to the initial pre-open state (parts.clear('single'), no catalog refusal, view='reference', activeCamera='reference', inspector='view', clipPath='inset(2px)', buttons/selects disabled, clearPreview not called).
  failSelectAfterSelectOnce=true;
  await expect(fns.openStageCorrection({part:'torso',sourceHash:'hash-inspected',buildId:'inspected',instrument:'delta'})).rejects.toThrow('SELECT_POST_MUTATION_FAILURE');
  expect(disposedPlayers).toHaveLength(1);
  expect(disposedAssets).toHaveLength(1);
  expect(fns.getState().player).toBeNull();
  expect(fns.getState().assets).toBeNull();
  expect(fns.getState().partModel).toBeNull();
  expect(fns.getState().stageModelBones).toBeNull();
  expect(fns.getState().stageDraftSelection).toBeNull();
  expect(fns.getState().stageDraftTarget).toBeNull();
  expect(partsExplorer.value()).toBeNull();
  expect(partsExplorer.refusal('single')).toBeNull();
  expect(workspaceLeft.dataset.parts).toBeUndefined();
  expect(workspaceLeft.querySelector('[data-part-list]')!.querySelectorAll('button')).toHaveLength(0);
  expect(workspaceLeft.querySelector('[data-part-status]')!.textContent).toBe('No compiled rig catalog available');
  expect(fns.getState().view).toBe('reference');
  expect(fns.getState().effectiveView).toBe('reference');
  expect(fns.getState().viewportState.activeCamera).toBe('reference');
  expect(selectedInspector(fakeDocument)).toBe('view');
  expect(rigRoot.style.clipPath).toBe('inset(2px)');
  expect(rigEmpty.hidden).toBe(false);
  expect(animSelectEl.disabled).toBe(true);
  expect(animSelectEl.options).toHaveLength(0);
  expect(ensureEl('layer-mesh','input').disabled).toBe(true);
  expect(clearPreviewCalls).toBe(0);

  // 3. Eligible Stage 1 draft opens correction by loading the hash-verified draft model into a real RigPlayer + setup mesh + root clip polygon A.
  await fns.openStageCorrection({part:'torso',sourceHash:'hash-inspected',buildId:'inspected',instrument:'delta'});
  const afterOpen=fns.getState();
  expect(afterOpen.player).not.toBeNull();
  expect(afterOpen.assets).not.toBeNull();
  expect(afterOpen.partModel).toEqual(inspectedDoc);
  expect(afterOpen.stageModelBones).toEqual(['root','torso_bone']);
  expect(fns.activeSetupBones()).toEqual(['root','torso_bone']);
  expect(afterOpen.feedbackCatalog).toEqual({bones:null,slots:null,animations:[]});
  expect(afterOpen.chestMapping.available).toBe(true);
  expect(afterOpen.stageCorrectionPart).toBe('torso');
  expect(afterOpen.stageDraftSelection).toEqual({
   part:'torso',
   slot:'torso',
   skin:'default',
   attachment:'torso',
   sourceHash:'hash-inspected',
   buildId:'inspected',
  });
  expect(partsExplorer.value()?.identity).toMatchObject({skin:'default',attachment:'torso'});
  expect(workspaceLeft.querySelector('[data-part-list]')!.querySelectorAll('button').map(b=>b.dataset.slot)).toEqual(['clip_mask','torso']);
  const openedClip=afterOpen.player.posedFrame().order.find((row:any)=>row.slot==='torso')?.clip?.polygon;
  expect(openedClip).toHaveLength(inspectedClipPolygon.length);
  inspectedClipPolygon.forEach((coordinate,index)=>expect(openedClip[index]).toBeCloseTo(coordinate,5));
  const openedCanvas=rigRoot.children.find(node=>node.tagName==='CANVAS') as any;
  expect(openedCanvas).toBeDefined();
  const openedPixels=openedCanvas.getContext('2d').getImageData(0,0,openedCanvas.width,openedCanvas.height).data as Uint8ClampedArray;
  expect(openedPixels.some((value,index)=>index%4===3&&value>0)).toBe(true);
  expect(rigRoot.style.clipPath).toBe(inspectedClipCss);
  expect(animSelectEl.disabled).toBe(false);
  expect(animSelectEl.options.map(o=>o.value)).toEqual(['idle_inspected']);
  expect(afterOpen.view).toBe('rig');
  expect(selectedInspector(fakeDocument)).toBe('rig');
  expect(ensureEl('mesh-edit','button').getAttribute('aria-pressed')).toBe('true');
  expect(ensureEl(chestRowId(0,'bone'),'select').disabled).toBe(false);
  expect(ensureEl(chestRowId(0,'bone'),'select').options.map((o:any)=>o.value)).toEqual(['','root','torso_bone']);
  expect(ensureEl(chestRowId(0,'bone'),'select').value).toBe('torso_bone');
  expect(ensureEl(chestRowId(1,'bone'),'select').value).toBe('');
  const openMesh=fns.meshSource();
  expect(openMesh.ok).toBe(true);
  expect(openMesh.source.vertices).toHaveLength(5);
  expect(openMesh.source.triangles.length/3).toBe(4);

  const livePlayer1=afterOpen.player;
  const liveAssets1=afterOpen.assets;

  // 4a. Phase A failure (hash mismatch on scratch model fetch) disposes staged nextAssets and keeps livePlayer1 + inspected model intact.
  const wrongBytes=new TextEncoder().encode(JSON.stringify({...scratchDoc,tampered:true}));
  modelResponses.set(`http://127.0.0.1:4173/rebuild/${scratchId}/skeleton.model.json`,{bytes:wrongBytes});
  const patch={schema:'rig-review-config-patch/1',config_sha256:draftStatus.draft.config.sha256,ops:[{op:'add',path:'/meshes/torso/density',value:16}],producer:{name:'@rig-c/parts',version:'1.49.0'},op:{cmd:'remesh',args:['--part','torso']}};
  const playersDisposedBefore4a=disposedPlayers.length;
  const badHashApply=await fns.applyPatch(patch);
  expect(badHashApply.status).toBe('refused');
  expect(badHashApply.error).toContain('DIRECTION_SOURCE_CHANGED');
  expect(fns.getState().player).toBe(livePlayer1);
  expect(fns.getState().assets).toBe(liveAssets1);
  expect(fns.getState().appliedOnStage).toBeNull();
  expect(fns.getState().stageModelHash).toBe(inspectedHash);
  expect(fns.getState().stageModelBones).toEqual(['root','torso_bone']);
  expect(disposedPlayers).toHaveLength(playersDisposedBefore4a);
  modelResponses.set(`http://127.0.0.1:4173/rebuild/${scratchId}/skeleton.model.json`,{bytes:scratchBytes});

  // 4b. Phase A final re-read failure (server selection/source changes while model is loading) disposes nextAssets and keeps livePlayer1 intact.
  const assetsDisposedBefore=disposedAssets.length;
  onStagePartsCall=(call,b)=>{
   if(b===scratchId&&call>=2)stagePayloads[scratchId].sourceHash='mutated-mid-flight';
  };
  stagePartsCallCount=0;
  const midFlightFailedApply=await fns.applyPatch(patch);
  onStagePartsCall=null;
  stagePayloads[scratchId].sourceHash='hash-scratch';
  expect(midFlightFailedApply.status).toBe('refused');
  expect(midFlightFailedApply.error).toContain('STAGE_DRAFT_STALE');
  expect(disposedAssets.length).toBe(assetsDisposedBefore+1);
  expect(disposedPlayers).toHaveLength(playersDisposedBefore4a);
  expect(fns.getState().player).toBe(livePlayer1);
  expect(fns.getState().assets).toBe(liveAssets1);
  expect(fns.getState().stageModelBones).toEqual(['root','torso_bone']);
  expect(fns.meshSource().source.triangles.length/3).toBe(4);

  // 4c. Actual two overlapping openStageCorrection calls with controlled async fetch barriers:
  // first open waits at model fetch barrier while second open runs and commits livePlayer2; releasing first open throws STAGE_DRAFT_STALE, disposes only its own nextAssets, and preserves livePlayer2.
  let notifyFirstFetch!:()=>void;
  const firstFetchReached=new Promise<void>(r=>{notifyFirstFetch=r;});
  let releaseFirstFetch!:()=>void;
  const firstFetchBarrier=new Promise<void>(r=>{releaseFirstFetch=r;});
  let interceptFirstFetch=true;
  modelResponses.set('http://127.0.0.1:4173/assets/build/skeleton.model.json',{
   bytes:inspectedBytes,
   hook:async()=>{
    if(interceptFirstFetch){
     interceptFirstFetch=false;
     notifyFirstFetch();
     await firstFetchBarrier;
    }
   },
  });
  const firstOpenPromise=fns.openStageCorrection({part:'torso',sourceHash:'hash-inspected',buildId:'inspected',instrument:'chest'});
  await firstFetchReached;
  const secondOpenPromise=fns.openStageCorrection({part:'torso',sourceHash:'hash-inspected',buildId:'inspected',instrument:'delta'});
  await secondOpenPromise;
  const livePlayer2=fns.getState().player;
  const liveAssets2=fns.getState().assets;
  expect(livePlayer2).not.toBeNull();
  expect(livePlayer2).not.toBe(livePlayer1);
  expect(disposedPlayers).toContain(livePlayer1);
  expect(disposedAssets).toContain(liveAssets1);
  const assetsDisposedBeforeFirstRelease=disposedAssets.length;
  releaseFirstFetch();
  await expect(firstOpenPromise).rejects.toThrow('STAGE_DRAFT_STALE');
  modelResponses.set('http://127.0.0.1:4173/assets/build/skeleton.model.json',{bytes:inspectedBytes});
  expect(disposedAssets.length).toBe(assetsDisposedBeforeFirstRelease+1);
  expect(disposedPlayers).not.toContain(livePlayer2);
  expect(disposedAssets).not.toContain(liveAssets2);
  expect(fns.getState().player).toBe(livePlayer2);
  expect(fns.getState().assets).toBe(liveAssets2);
  expect(rigRoot.style.clipPath).toBe(inspectedClipCss);

  // Changes during the final awaited re-read must be checked before live mutation.
  const beforeStaleAssets=disposedAssets.length;
  stagePartsCallCount=0;
  onStagePartsCall=call=>{if(call===2)fns.setRebuildBusy(true);};
  try{
   await expect(fns.openStageCorrection({part:'torso',sourceHash:'hash-inspected',buildId:'inspected',instrument:'delta'})).rejects.toThrow('STAGE_DRAFT_STALE');
  }finally{onStagePartsCall=null;fns.setRebuildBusy(false);}
  expect(disposedAssets.length).toBe(beforeStaleAssets+1);
  expect(fns.getState().player).toBe(livePlayer2);
  expect(disposedPlayers).not.toContain(livePlayer2);
  expect(rigRoot.style.clipPath).toBe(inspectedClipCss);

  // Actual explorer callbacks invalidate an in-flight open even when the user
  // returns to the original mode before the await finishes.
  stagePartsCallCount=0;
  onStagePartsCall=call=>{
   if(call!==2)return;
   partsExplorer.select({side:'single',slot:'torso',mode:'solo'});
   partsExplorer.select({side:'single',slot:'torso',mode:'context'});
  };
  try{
   await expect(fns.openStageCorrection({part:'torso',sourceHash:'hash-inspected',buildId:'inspected',instrument:'delta'})).rejects.toThrow('STAGE_DRAFT_STALE');
  }finally{onStagePartsCall=null;}
  expect(disposedAssets.length).toBe(beforeStaleAssets+2);
  expect(fns.getState().player).toBe(livePlayer2);
  expect(partsExplorer.value()).toMatchObject({slot:'torso',mode:'context'});
  expect(rigRoot.style.clipPath).toBe(inspectedClipCss);

  // 4d. Late Phase B commit rollback inside final fitCamera() after drawRig + parts.select + renderLayout + updateChestMapping:
  // custom camera zoom/center, rigRoot transform/clipPath (polygon A), #animation-select options, physicsPreview, and playback intent are all preserved/restored!
  fns.getState().viewportState.zoom=2.5;
  fns.getState().viewportState.cameraCenter={x:7,y:11};
  fns.fitCamera();
  const customLeft=rigRoot.style.left,customTop=rigRoot.style.top,customTransform=rigRoot.style.transform;
  fns.setPlaying(true);
  clearPreviewCalls=0;
  playPreviewCalls=0;
  let fitCallsInCommit=0;
  fitCameraHook=()=>{
   fitCallsInCommit++;
   // The same slot remains selected. renderLayout fits once, then the
   // explicit final fit runs after selection, layout and mapping are committed.
   if(fitCallsInCommit===2){
    fitCameraHook=null;
    throw new Error('FIT_CAMERA_LATE_FAILURE');
   }
  };
  const failedLateApply=await fns.applyPatch(patch);
  fitCameraHook=null;
  expect(failedLateApply.status).toBe('refused');
  expect(failedLateApply.error).toContain('FIT_CAMERA_LATE_FAILURE');
  expect(disposedPlayers).not.toContain(livePlayer2);
  expect(disposedAssets).not.toContain(liveAssets2);
  expect(fns.getState().player).toBe(livePlayer2);
  expect(fns.getState().assets).toBe(liveAssets2);
  expect(fns.getState().partModel).toEqual(inspectedDoc);
  expect(fns.getState().stageModelBones).toEqual(['root','torso_bone']);
  expect(partsExplorer.value()?.identity).toMatchObject({skin:'default',attachment:'torso'});
  expect(rigRoot.style.clipPath).toBe(inspectedClipCss);
  expect(fns.getState().viewportState.zoom).toBe(2.5);
  expect(fns.getState().viewportState.cameraCenter).toEqual({x:7,y:11});
  expect(rigRoot.style.left).toBe(customLeft);
  expect(rigRoot.style.top).toBe(customTop);
  expect(rigRoot.style.transform).toBe(customTransform);
  expect(animSelectEl.options.map(o=>o.value)).toEqual(['idle_inspected']);
  expect(clearPreviewCalls).toBe(0);
  expect(playPreviewCalls).toBe(1);
  fns.setPlaying(false);

  // A later UI failure after animation/layer controls changed restores those
  // controls and the caller's camera, leaving the previous physics preview intact.
  clearPreviewCalls=0;
  const beforeUiFailureNodes=[...rigRoot.children];
  idleModelHook=()=>{throw new Error('IDLE_MODEL_UI_FAILURE');};
  const failedUiApply=await fns.applyPatch(patch);
  idleModelHook=null;
  expect(failedUiApply.status).toBe('refused');
  expect(failedUiApply.error).toContain('IDLE_MODEL_UI_FAILURE');
  expect(fns.getState().player).toBe(livePlayer2);
  expect(fns.getState().assets).toBe(liveAssets2);
  expect(fns.getState().appliedOnStage).toBeNull();
  expect(rigRoot.children).toEqual(beforeUiFailureNodes);
  expect(rigRoot.style.clipPath).toBe(inspectedClipCss);
  expect(fns.getState().viewportState.zoom).toBe(2.5);
  expect(fns.getState().viewportState.cameraCenter).toEqual({x:7,y:11});
  expect(rigRoot.style.transform).toBe(customTransform);
  expect(animSelectEl.options.map(o=>o.value)).toEqual(['idle_inspected']);
  expect(animSelectEl.disabled).toBe(false);
  expect(rigEmpty.hidden).toBe(true);
  expect(clearPreviewCalls).toBe(0);
  expect(disposedPlayers).not.toContain(livePlayer2);

  // 5. Successful Apply (`applyPatch`) across two consecutive clipped models (`inspectedDoc` polygon A -> `scratchDoc` polygon B):
  // `prevPlayer.renderer.render({ order: [] })` releases root clip before `nextPlayer.draw()` so `prevPlayer.dispose()` does NOT clobber `scratchClipCss`!
  const builtApply=await fns.applyPatch(patch);
  expect(builtApply).toMatchObject({status:'built'});
  expect(disposedPlayers).toContain(livePlayer2);
  expect(disposedAssets).toContain(liveAssets2);
  const afterScratch=fns.getState();
  expect(afterScratch.player).not.toBe(livePlayer2);
  expect(afterScratch.appliedOnStage?.buildId).toBe(scratchId);
  expect(afterScratch.stageModelHash).toBe(scratchHash);
  expect(afterScratch.partModel).toEqual(scratchDoc);
  expect(afterScratch.stageModelBones).toEqual(['root','torso_bone','scratch_rib']);
  expect(afterScratch.feedbackCatalog).toEqual({bones:null,slots:null,animations:[]});
  const scratchClip=afterScratch.player.posedFrame().order.find((row:any)=>row.slot==='torso')?.clip?.polygon;
  expect(scratchClip).toHaveLength(scratchClipPolygon.length);
  scratchClipPolygon.forEach((coordinate,index)=>expect(scratchClip[index]).toBeCloseTo(coordinate,5));
  expect(rigRoot.style.clipPath).toBe(scratchClipCss);
  expect(animSelectEl.options.map(o=>o.value)).toEqual(['idle_scratch']);
  expect(fns.meshSource().source.triangles.length/3).toBe(3);
  expect(refreshedBuilds).toEqual([scratchId]);

  // Verify resolveStageDraftTarget recovers the exact tuple from `/api/rebuild/${scratchId}` when single cached stageDraftTarget is cleared.
  expect(afterScratch.stageDraftTarget).toEqual({
   buildId:scratchId,
   url:`http://127.0.0.1:4173/rebuild/${scratchId}/skeleton.model.json`,
   prefix:`/rebuild/${scratchId}/`,
   sha256:scratchHash,
  });
  fns.setStageDraftTarget(null);
  const resolvedScratch=await fns.resolveStageDraftTarget(scratchId);
  expect(resolvedScratch).toEqual({
   buildId:scratchId,
   url:`http://127.0.0.1:4173/rebuild/${scratchId}/skeleton.model.json`,
   prefix:`/rebuild/${scratchId}/`,
   sha256:scratchHash,
  });

  // 5b. Transition from clipped model (`scratchDoc`) to unclipped model (`unclippedScratchDoc`) restores original pre-existing baseline `rigRoot.style.clipPath` ('inset(2px)'), never hardcoding "".
  activeRebuildJob=makeBuiltJob(unclippedScratchId,unclippedScratchHash);
  const unclippedApply=await fns.applyPatch(patch);
  expect(unclippedApply).toMatchObject({status:'built'});
  expect(fns.getState().appliedOnStage?.buildId).toBe(unclippedScratchId);
  const unclippedFrame=fns.getState().player.posedFrame();
  expect(unclippedFrame.order).toHaveLength(1);
  expect(unclippedFrame.order[0].clip).toBeUndefined();
  expect(rigRoot.style.clipPath).toBe('inset(2px)');
  expect(animSelectEl.disabled).toBe(true);
  expect(animSelectEl.options).toHaveLength(0);
  activeRebuildJob=makeBuiltJob(scratchId,scratchHash);
  await fns.applyPatch(patch);
  expect(fns.getState().appliedOnStage?.buildId).toBe(scratchId);
  expect(rigRoot.style.clipPath).toBe(scratchClipCss);

  // 6. Failed Undo preparation keeps scratch build live on stage (including scratchClipCss); successful Undo restores `inspected` model, bones, 4-triangle setup mesh, and inspectedClipCss.
  const liveScratchPlayer=fns.getState().player;
  const liveScratchAssets=fns.getState().assets;
  failStageBuild='inspected';
  const failedUndo=await fns.undoApply();
  expect(failedUndo.status).toBe('refused');
  expect(fns.getState().player).toBe(liveScratchPlayer);
  expect(fns.getState().assets).toBe(liveScratchAssets);
  expect(fns.getState().appliedOnStage?.buildId).toBe(scratchId);
  expect(fns.getState().stageModelBones).toEqual(['root','torso_bone','scratch_rib']);
  expect(rigRoot.style.clipPath).toBe(scratchClipCss);

  failStageBuild=null;
  const okUndo=await fns.undoApply();
  expect(okUndo.status).toBe('inspected');
  expect(disposedPlayers).toContain(liveScratchPlayer);
  expect(disposedAssets).toContain(liveScratchAssets);
  expect(fns.getState().appliedOnStage).toBeNull();
  expect(fns.getState().stageModelHash).toBe(inspectedHash);
  expect(fns.getState().stageModelBones).toEqual(['root','torso_bone']);
  expect(rigRoot.style.clipPath).toBe(inspectedClipCss);
  expect(fns.meshSource().source.triangles.length/3).toBe(4);
  expect(refreshedBuilds.at(-1)).toBe('inspected');

  // 7. Re-apply via `applyMeshDelta` and `applyRebuild`, then verify failed Reset preserves scratch and successful Reset restores `inspected`.
  const deltaDoc={slot:'torso',skin:'default',attachment:'torso',basis:'setup',preview:'p',source:{hash:inspectedHash,vertices:[[0,0]],triangles:[0,0,0],hull:1},ops:[]};
  const deltaRes=await fns.applyMeshDelta(deltaDoc,()=>{});
  expect(deltaRes.built).toBe(true);
  expect(fns.getState().appliedOnStage?.buildId).toBe(scratchId);
  expect(fns.getState().stageModelBones).toEqual(['root','torso_bone','scratch_rib']);
  expect(rigRoot.style.clipPath).toBe(scratchClipCss);
  expect(fns.meshSource().source.triangles.length/3).toBe(3);

  expect(await fns.applyMeshDelta(deltaDoc,()=>{})).toEqual({built:false,error:true,text:MESH_DELTA_APPLIED_SOURCE});
  expect(fns.getState().appliedOnStage?.buildId).toBe(scratchId);
  failStageBuild='inspected';
  await fns.resetRebuild();
  expect(fns.getState().appliedOnStage?.buildId).toBe(scratchId);
  expect(fns.getState().stageModelBones).toEqual(['root','torso_bone','scratch_rib']);
  expect(rigRoot.style.clipPath).toBe(scratchClipCss);

  failStageBuild=null;
  await fns.resetRebuild();
  expect(fns.getState().appliedOnStage).toBeNull();
  expect(fns.getState().stageModelHash).toBe(inspectedHash);
  expect(fns.getState().stageModelBones).toEqual(['root','torso_bone']);
  expect(rigRoot.style.clipPath).toBe(inspectedClipCss);
  expect(fns.meshSource().source.triangles.length/3).toBe(4);
  expect(refreshedBuilds.at(-1)).toBe('inspected');

  // Verify `applyRebuild` (Chest regions Apply · Rebuild) transitions cleanly without manual bone injection and preserves valid choices across Apply / Undo / Reset.
  expect(ensureEl(chestRowId(0,'bone'),'select').value).toBe('torso_bone');
  ensureEl(chestRowId(0,'cx'),'input').value='22';
  await fns.applyRebuild();
  expect(fns.getState().appliedOnStage?.buildId).toBe(scratchId);
  expect(fns.getState().stageModelBones).toEqual(['root','torso_bone','scratch_rib']);
  expect(ensureEl(chestRowId(0,'bone'),'select').value).toBe('torso_bone');
  expect(rigRoot.style.clipPath).toBe(scratchClipCss);
  await fns.undoApply();
  expect(fns.getState().appliedOnStage).toBeNull();
  expect(ensureEl(chestRowId(0,'bone'),'select').value).toBe('torso_bone');
  await fns.applyRebuild();
  expect(fns.getState().appliedOnStage?.buildId).toBe(scratchId);
  expect(ensureEl(chestRowId(0,'bone'),'select').value).toBe('torso_bone');
  await fns.resetRebuild();
  expect(fns.getState().appliedOnStage).toBeNull();
  expect(fns.getState().stageModelBones).toEqual(['root','torso_bone']);
  expect(ensureEl(chestRowId(0,'bone'),'select').value).toBe('torso_bone');
  expect(rigRoot.style.clipPath).toBe(inspectedClipCss);

  // Preserve an explicit non-default valid bone on rebuild, then clear to blank with named refusal when that bone vanishes on Reset.
  await fns.applyRebuild();
  ensureEl(chestRowId(0,'bone'),'select').value='scratch_rib';
  await fns.applyRebuild();
  expect(ensureEl(chestRowId(0,'bone'),'select').value).toBe('scratch_rib');
  await fns.resetRebuild();
  expect(fns.getState().stageModelBones).toEqual(['root','torso_bone']);
  expect(ensureEl(chestRowId(0,'bone'),'select').value).toBe('');
  chestNotices.length=0;
  await fns.applyRebuild();
  expect(fns.getState().appliedOnStage).toBeNull();
  expect(chestNotices.at(-1)).toEqual({text:'REBUILD_REGION_INCOMPLETE: bust_r bone',error:true});

  // Do not overwrite a deliberate empty choice once the catalog is usable.
  ensureEl(chestRowId(0,'bone'),'select').value='torso_bone';
  await fns.applyRebuild();
  expect(ensureEl(chestRowId(0,'bone'),'select').value).toBe('torso_bone');
  ensureEl(chestRowId(0,'bone'),'select').value='';
  await fns.resetRebuild();
  expect(ensureEl(chestRowId(0,'bone'),'select').value).toBe('');
  chestNotices.length=0;
  await fns.applyRebuild();
  expect(fns.getState().appliedOnStage).toBeNull();
  expect(chestNotices.at(-1)).toEqual({text:'REBUILD_REGION_INCOMPLETE: bust_r bone',error:true});

  // When transitioning from a disabled pre-rig catalog, honor row-name mismatch and missing source-row with blank named refusals.
  fns.setStageModelBones(null);
  fns.populateChestBones();
  expect(ensureEl(chestRowId(0,'bone'),'select').disabled).toBe(true);
  ensureEl(chestRowId(0,'name'),'input').value='renamed_r';
  ensureEl(chestRowId(1,'name'),'input').value='bust_l';
  for(const [f,v] of [['cx','40'],['cy','20'],['ax','6'],['ay','6'],['band','10'],['spacing','4']] as const){
   ensureEl(chestRowId(1,f),'input').value=v;
  }
  await fns.openStageCorrection({part:'torso',sourceHash:'hash-inspected',buildId:'inspected',instrument:'chest'});
  expect(ensureEl(chestRowId(0,'bone'),'select').disabled).toBe(false);
  expect(ensureEl(chestRowId(0,'bone'),'select').value).toBe('');
  expect(ensureEl(chestRowId(1,'bone'),'select').value).toBe('');
  chestNotices.length=0;
  await fns.applyRebuild();
  expect(fns.getState().appliedOnStage).toBeNull();
  expect(chestNotices.at(-1)).toEqual({text:'REBUILD_REGION_INCOMPLETE: renamed_r bone',error:true});
  ensureEl(chestRowId(0,'bone'),'select').value='torso_bone';
  chestNotices.length=0;
  await fns.applyRebuild();
  expect(fns.getState().appliedOnStage).toBeNull();
  expect(chestNotices.at(-1)).toEqual({text:'REBUILD_REGION_INCOMPLETE: bust_l bone',error:true});

  fns.getState().player?.dispose();
  fns.getState().assets?.dispose();
 }finally{
  inspectorBinding?.dispose();
  for(const [key,descriptor] of savedGlobals){
   if(descriptor)Object.defineProperty(globalThis,key,descriptor);
   else delete globals[key];
  }
 }
});
}
