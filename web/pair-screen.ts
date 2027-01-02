import type {CompareResponse,CompareSide} from '../src/compare.ts';
import type {CompareSession} from '../src/compare-session.ts';
import {bindPairTransport,type PairSide} from './pair-transport.ts';
import {bindPairReview} from './pair-review.ts';
import type {CompareTrace} from '../src/compare-playhead.ts';
import {bindStageComments,pairCommentRows,stageCommentElements} from './stage-comments.ts';
import {bindPairScreenPlayback} from './pair-screen-playback.ts';
import {loadPartModel} from './part-selection.ts';
import {PartThumbnails,pageRegionTable} from './part-thumbnails.ts';
import {bindPairScreenJobs} from './pair-screen-jobs.ts';
import {loadModel,type BoneAdjust,type ModelAssets,type RigPlayer} from '@rig-c/play';
import {movePairHandles as presentMovePairHandles,bindPairFocus as presentBindPairFocus,renderOrderedLayout as presentRenderOrderedLayout,pairPaneLabels as presentPairPaneLabels} from './viewport-pair.ts';
import {panelMake} from './view-controls.ts';
import {writeRebuildDraft,type RebuildStatusView} from './rebuild-client.ts';
import {selectedInspector} from './workspace-ui.ts';
import {sourceTextContent} from './i18n.ts';
import {readOnlyReason} from './instance-access.ts';
import type {ControlCommand,ControlInspection} from '../src/control.ts';
import {parseBookmark,connectInspectionPersistence,restoredZoom,restoreTransaction,captureInputs,restoreInputs,type InspectionBookmark,type InspectionBinding} from './inspection-persistence.ts';
import {feedbackLastFrame} from '../src/feedback-validation.ts';
import {loadModelDocument} from '../src/environment.ts';
import type {StageWorld} from './environment-world.ts';
import {pairSideData,type PairContext} from './pair-side-builds.ts';
import {
 PAIR_APPLIED_COMMENT_REFUSAL,applyPairModeTransition,buildPairBookmark,
 buildPairCommentPose,buildPairControlState,capturePairEditorInputs,projectPairPartsState,
 resolvePairCommentRefusal,
} from './pair-screen-state.ts';
import {
 attachPairReference,bindPairControlChannel,bindPairPartExplorer,buildPairPersistenceUi,
 createOrderedRigSwapper,renderPairUnavailable,validatePairSession,
} from './pair-screen-lifecycle.ts';

/** One ordered comparison per mounted workspace. Mutable editor state follows focus. */
export function bindPairScreen(live:PairContext){
 const {stage,screenUrl,inputRoot,viewport,paneFrame,updateCamera,api,pairSidePrefix,pairJobsUI,
  showRebuildStatus,renderApplied,refreshApplied,refreshDensityStrip,renderReadingTicks,loadRequirements,renderStrip,
  assetUrl,stageLoadInputs,createInspectionPlayer,pairThumbnails,readSetupChest,populateChestBones,
  updateChestMapping,renderChest,refreshPhysics,refreshAnimationInspection,applyEnvironment,setAdjust,
  environmentApplied,restoreEnvironment,environmentInputs,syncEnvironmentInputs,canRepeatIdle,
  renderIdle,playPreview,mayRender,applyControlLayers,dispatchSharedControl,openReview,
  persistenceOptions,sendComments,download,updateStripControls,setScreenTitle,bind,
  bindAnimationInspection,markScreenReady}=live;
 const {screenDom,message,el,redrawOverlay,pairPlayers,pairAssets,pairOverlays,pairScales,
  lifecycle,waitForActive,fitCamera,isActive,toolSide,showInspector,managed,
  text,input,viewDisposers,onScreenLanguage}=stage;

const {captureSideBuild,restoreSideBuild,sideBuilds,sideAnimation,pairRequirementsCatalog,
 readSideJobState,loadPairRebuildStatus,pairHandoffs,refreshPairApplied,pairStageJobs,
 pairRequirements,pairFolds}=bindPairScreenJobs(live,swapOrderedRig);
const sideInputs:Partial<Record<PairSide,ReturnType<typeof captureInputs>>>={};
let defaultSideInputs:ReturnType<typeof captureInputs>={};
const pairTurnAdjust:Partial<Record<PairSide,BoneAdjust|null>>={};
const pairMode=()=>{
 const inspector=selectedInspector(screenDom);
 return inspector==='rig'?'setup' as const:inspector==='playback'?'animate' as const:'compare' as const;
};
const pairBinding=():InspectionBinding=>({mode:'compare',sourceHash:live.pairData!.sourceHash,
 rigs:[live.pairData!.a.reviewedSource.rig?.sha256??null,live.pairData!.b.reviewedSource.rig?.sha256??null]});

function movePairHandles():void {return presentMovePairHandles(stage);}
function captureEditorInputs():ReturnType<typeof captureInputs>{return capturePairEditorInputs(el);}
function projectPairParts():void {projectPairPartsState(live,pairMode());}
function setEditSide(next:PairSide):void {
 if((next!=='a'&&next!=='b')||next===live.editSide||live.switchingSide||!sideBuilds[next]||pairGesture!==null)return;
 const previous=live.editSide,definition=live.pairData![next];
 pairJobsUI.leave(previous);
 const oldPlayer=live.player;
 sideBuilds[previous]=captureSideBuild();
 sideInputs[previous]=captureEditorInputs();
 if(live.animationPanel)sideAnimation[previous]=live.animationPanel.exportSideState();
 live.switchingSide=true;
 try {
  live.physicsPanel?.clearPreview();
  if(oldPlayer){oldPlayer.adjust=pairTurnAdjust[previous]??null;oldPlayer.environment(null);}
  live.editSide=next;live.editRevision++;el('stage-layout').dataset.editSide=next;el('stage-layout').dataset.pickedSide=next;
  live.setData(pairSideData(definition));restoreSideBuild(sideBuilds[next]!);
  live.player=pairPlayers[next]??null;live.assets=pairAssets[next]??null;live.overlays=pairOverlays[next]??null;
  viewport.state.rigScale=pairScales[next];movePairHandles();pairStepped=false;
  live.idleAdjust=live.dialAdjust=live.animAdjust=null;live.turnAdjust=pairTurnAdjust[next]??null;
  const part=live.parts?.value();
  if(part&&part.side!==next)live.parts?.select(definition.feedbackCatalog.slots?.includes(part.slot)?{side:next,slot:part.slot,mode:part.mode}:null);
  restoreInputs(defaultSideInputs,undefined,inputRoot);populateChestBones();
  const cached=sideAnimation[next]??null;
  if(cached&&live.partModel&&cached.document!==live.partModel){cached.document=null;cached.baseInspection=null;}
  live.animationPanel?.importSideState(cached);
  if(live.rebuildStatus)showRebuildStatus(live.rebuildStatus);
  else if(!cached)live.animationPanel?.setSourceLoading();
  const inputs=sideInputs[next];if(inputs)restoreInputs(inputs,undefined,inputRoot);
  refreshPhysics();refreshAnimationInspection();live.meshEditor?.selectionChanged();live.weightsView?.refresh();updateChestMapping();
  live.physicsPanel?.restore();live.bonesPanel?.restore();live.cutsPanel?.restore();live.clothPanel?.restore();live.idlePanel?.restore();live.rigFieldsPanel?.restore();live.meshPanel?.restore();
  live.readingsPanel?.catalog(definition.feedbackCatalog.slots??[],definition.feedbackCatalog.bones??[]);
  if(live.readingsJob)live.readingsPanel?.lines(live.readingsJob);renderReadingTicks(true);
  const requirements=pairRequirementsCatalog[next];if(requirements)live.requirementsPanel?.load(requirements,requirements.reason);
  else void loadRequirements();
  writeRebuildDraft(el('rebuild-applied'),live.appliedOnStage);renderApplied();renderStrip();void refreshDensityStrip(next);
 }finally{live.switchingSide=false;}
 projectPairParts();
 if(oldPlayer?.current&&!live.pairTransport?.playing){oldPlayer.seek(live.pairTransport?.time??live.time);oldPlayer.draw();live.parts?.present(previous);}
 applyEnvironment();
 setAdjust(pairMode()!=='compare'&&environmentApplied());redrawOverlay(true);pairJobsUI.enter(next);live.persistence?.save();
}
let pairGesture:number|null=null;
function bindPairFocus():void {return presentBindPairFocus(stage);}
function renderOrderedLayout():void {return presentRenderOrderedLayout(stage);}
let pairWorldActive=false;
function refreshPairMode():void {
 const mode=pairMode(),worldActive=mode!=='compare',boundaryChanged=pairWorldActive!==worldActive;
 pairWorldActive=worldActive;
 applyPairModeTransition(live,mode,boundaryChanged,presentOrderedPose,()=>{pairStepped=false;});
}
function pairPaneLabels(trace:CompareTrace|null):void {return presentPairPaneLabels(stage,trace);}
function releasePairThumbnails(side:PairSide):void {
 if((side!=='a'&&side!=='b')||!Object.hasOwn(pairThumbnails,side))return;
 pairThumbnails[side]?.dispose();
 delete pairThumbnails[side];
}
function setPairPartCatalog(side:PairSide,rig:RigPlayer,loaded:ModelAssets,catalog:Awaited<ReturnType<typeof loadPartModel>>|{error:unknown}):void {
 if(side!=='a'&&side!=='b')return;
 releasePairThumbnails(side);
 if(live.disposed||!live.parts)return;
 if('error' in catalog){live.parts.refuseCatalog(side,catalog.error);return;}
 const thumbnails=new PartThumbnails(pageRegionTable(catalog.model),loaded.pageImages);
 pairThumbnails[side]=thumbnails;
 live.parts.register(side,catalog.entries,rig,thumbnails);
}
async function loadOrderedRig(side:PairSide,value:CompareSide):Promise<number> {
 const prefix=live.access.route(value.assetsBase),hash=value.reviewedSource.rig?.sha256,model=value.manifest.model;
 if(!model||!hash)throw new Error(`${side.toUpperCase()}: compiled model Not supplied`);
 if(value.assetsBase!==`/compare-assets/${side}/`)throw new Error(`Unexpected ${side} assets base`);
 const url=new URL(assetUrl(model,prefix),screenUrl.href).href;
 const {rig,loaded,inputs,staging,duration}=await prepareOrderedRig(side,url,prefix,hash,live.pairData!.animation);
 el(side+'-root').append(staging);
 pairPlayers[side]=rig;pairAssets[side]=loaded;
 const state=sideBuilds[side]={...captureSideBuild(),inspectedModel:{url,prefix,sha256:hash},stageModelHash:hash,setupChestWorld:readSetupChest(rig)};
 const [catalog,document,rebuild]=await Promise.allSettled([
  loadPartModel(url,hash,value.feedbackCatalog.slots??[],inputs.fetch),loadModelDocument(url,hash,inputs.fetch),
  api<RebuildStatusView>(pairSidePrefix(side)+'/rebuild'),
 ]);
 if(live.disposed)throw new DOMException('Reference seek aborted','AbortError');
 if(catalog.status==='fulfilled'){
  state.partModel=catalog.value.model;state.inspectionSourceState='ready';
 }else state.inspectionSourceState='failed';
 setPairPartCatalog(side,rig,loaded,catalog.status==='fulfilled'?catalog.value:{error:catalog.reason});
 if(document.status==='fulfilled'&&document.value.ok)state.inspectedDocument=document.value.document;
 if(rebuild.status==='fulfilled')state.rebuildStatus=rebuild.value;
 el(side+'-empty').hidden=true;return duration;
}
async function prepareOrderedRig(side:PairSide,url:string,prefix:string,hash:string,animation:string,at=0,scratch=false){
 const inputs=stageLoadInputs(url,hash,lifecycle.signal);
 const loaded=await loadModel({modelUrl:url,...inputs,resolvePage:(name,base)=>{
  const page=new URL(name,base);if(page.origin!==screenUrl.origin||!page.pathname.startsWith(prefix))throw new Error(`${side}: model page escapes its package`);
  return page.href;
 }});
 let rig:RigPlayer|undefined;
 try{
  if(live.disposed)throw new DOMException('Reference seek aborted','AbortError');
  const clip=loaded.animations.find(item=>item?.name===animation)??(scratch?
   loaded.animations.find(item=>item?.name===live.pairData!.animation)??loaded.animations.find(Boolean):undefined);
  if(!clip&&!scratch)throw new Error(`${side.toUpperCase()}: animation "${animation}" Not supplied`);
  const staging=panelMake('div');
  rig=createInspectionPlayer(staging,loaded);
  rig.environment(null);
  if(clip){rig.play(clip.name,{loop:false});rig.pause();if(at>0)rig.seek(Math.min(at,clip.duration));}
  else rig.clear();
  rig.draw();
  return {rig,loaded,inputs,staging,duration:clip?.duration??0};
 }catch(error){rig?.dispose();loaded.dispose();throw error;}
}
async function swapOrderedRig(side:PairSide,url:string,prefix:string,hash:string,world?:StageWorld|null,clip?:string):Promise<void> {
 return swapOrderedRigImpl(side,url,prefix,hash,world,clip,(rig,loaded,catalog)=>setPairPartCatalog(side,rig,loaded,catalog));
}
const swapOrderedRigImpl=createOrderedRigSwapper({live,sideBuilds,pairTurnAdjust,captureSideBuild,restoreSideBuild,prepare:prepareOrderedRig});
function presentOrderedPose():void {
 live.time=live.pairTransport?.time??0;
 live.animationPanel?.update(live.time,live.duration);
 live.animationPanel?.capture(live.player??null,live.parts?.frame(toolSide()));
}
let pairStepped=false;
const {stepOrderedRig,seekMode:orderedSeekMode,configurePairTurn}=bindPairScreenPlayback(live,pairMode,pairTurnAdjust,{
 get:()=>pairStepped,set:value=>{pairStepped=value;},
});
function pairBookmark():InspectionBookmark {return buildPairBookmark(live,pairMode(),pairBinding());}
async function restorePairBookmark(bookmark:InspectionBookmark,signal:AbortSignal):Promise<void> {
 const source=live.pairData!,transport=live.pairTransport!;
 const apply=async(value:InspectionBookmark,signal:AbortSignal)=>{
  viewport.state.cameraRestoring=true;
  try {
   const {selection}=value;
   if(selection.side==='a'||selection.side==='b')setEditSide(selection.side);
   const mode=selection.mode??(selection.inspector==='rig'?'setup':selection.inspector==='playback'?'animate':'compare');
   showInspector(mode==='setup'?'rig':mode==='animate'?'playback':'compare',false);
   live.turnPad?.restore(selection.turn);live.parts?.select(selection.part??null);
   if(value.time!==null){
    await transport.seekTo(value.time,null,null,false,selection.mode===undefined?signal:undefined);
    if(signal.aborted||!transport.trace)throw new Error('Saved reference inspection could not settle');
   }
   live.appearance?.set(value.theme);applyPairLayers(value.layers);
   for(const target of ['a','b','reference'] as const){
    const camera=value.view.cameras[target],frame=paneFrame(target,true);
    if(camera&&frame)viewport.writeCamera(target,{zoom:restoredZoom(camera,frame.baseScale,frame.width,frame.height),center:{...camera.center}});
   }
   viewport.state.cameraSync=value.view.cameraSync??false;
   viewport.state.activeCamera=value.view.activeCamera==='b'||value.view.activeCamera==='reference'?value.view.activeCamera:'a';
   if(selection.part)live.parts?.assertIdentity(selection.part);
   fitCamera();redrawOverlay(false);await transport.pause();
  }finally{viewport.state.cameraRestoring=false;}
 };
 await restoreTransaction(async()=>{
  if(bookmark.selection.turn){if(!live.turnPad)throw new Error('TURN_UNAVAILABLE');live.turnPad.state.validate(bookmark.selection.turn);}
  live.parts?.validate(bookmark.selection.part);
  if(bookmark.animation!==source.animation||bookmark.selection.reference!==source.reference.sha256)throw new Error('Saved comparison animation/reference requires a different source binding');
  if(bookmark.time!==null)transport.requireTime(bookmark.time);
  for(const target of ['a','b','reference'] as const)if(bookmark.view.cameras[target]&&!paneFrame(target,true))throw new Error('Saved '+target+' camera is unavailable');
  if(bookmark.view.cameras.rig)throw new Error('Saved single-rig camera is unavailable in comparison');
  if(signal.aborted)throw new Error('Inspection restore superseded');
 },()=>({bookmark:pairBookmark(),inputs:captureInputs(inputRoot)}),()=>apply(bookmark,signal),async previous=>{
  await apply(previous.bookmark,new AbortController().signal);restoreInputs(previous.inputs,undefined,inputRoot);transport.restoreAudio();
 });
}
function applyPairLayers(value:{images:boolean;meshes:boolean;bones:boolean}):void {
 applyControlLayers(value);
}
function pairControlState():ControlInspection {return buildPairControlState(live,pairCommentRefusal);}
async function applyPairControl(command:ControlCommand,signal:AbortSignal):Promise<void> {
 const transport=live.pairTransport!,review=live.pairReview!;
 if(dispatchSharedControl(command,signal,()=>!!live.comments?.draft()||review.dirty||review.saving||live.stripBusy,!!pairPlayers.a&&!!pairPlayers.b))return;
 switch(command.type){
  case 'animation':if(command.name!==live.pairData!.animation)throw new Error('CONTROL_REBIND_REQUIRED');return;
  case 'camera':
  case 'fit':{
   const target=command.target==='rig'?'a':command.target,frame=paneFrame(target);
   if(!frame)throw new Error('CONTROL_CAMERA_UNAVAILABLE');
   const view=command.type==='fit'?{zoom:1,pan:{x:0,y:0}}:{zoom:command.zoom,pan:{x:command.pan.x/frame.width,y:command.pan.y/frame.height}};
   updateCamera(target,view,command.target==='rig'?['a','b']:undefined);return;
  }
  case 'playback':
   if(command.value==='play'){await transport.play(signal);if(managed&&!isActive())live.hiddenControlPlayback=transport.playing;}
   else{live.hiddenControlPlayback=false;await transport.pause(true);}
   return;
  case 'time':
   live.hiddenControlPlayback=false;transport.requireTime(command.seconds);await transport.seekTo(command.seconds);
   if(signal.aborted||!transport.trace)throw new Error('CONTROL_REFERENCE_UNAVAILABLE');
 }
}
let pairAppliedCommentRefusalRevision=0;
function pairCommentRefusal():string|null {return resolvePairCommentRefusal(live,sideBuilds);}
function beginPairInspectionStatus():(value:string)=>void {
 const refusalRevision=pairAppliedCommentRefusalRevision;
 return value=>{
  if(refusalRevision!==pairAppliedCommentRefusalRevision&&sourceTextContent(el('message'))===PAIR_APPLIED_COMMENT_REFUSAL&&pairCommentRefusal()===PAIR_APPLIED_COMMENT_REFUSAL)return;
  message(value);
 };
}
function bindPairComments():void {
 const source=live.pairData!,transport=live.pairTransport!,review=live.pairReview!;
 live.comments=bindStageComments({...stageCommentElements(inputRoot,el,stage.button('stage-comment'),isActive,openReview),
  viewports:{a:el('a-viewport'),b:el('b-viewport'),reference:el('reference-viewport')},
  pose:view=>buildPairCommentPose(live,pairMode(),view),
  compareRangeLastFrame:(side,animation)=>feedbackLastFrame(source[side].feedbackCatalog,animation),
  pause:async()=>{await transport.pause(true);const turn=live.turnPad?.snapshot();if(turn)live.turnPad?.restore({...turn,held:true},false);else if(live.turnPad?.state?.releasing)live.turnPad.restore(undefined);},
  bookmark:pairBookmark,restore:value=>restorePairBookmark(parseBookmark(value,pairBinding()),new AbortController().signal),
  ...pairCommentRows(review),
  error:value=>{
   if(value.startsWith('COMMENT_APPLIED_BUILD_UNSUPPORTED:'))pairAppliedCommentRefusalRevision++;
   message(value,true);
  },refusal:pairCommentRefusal,
  shortcutBlocked:()=>!!live.meshEditor?.active(),blocked:()=>review.saving||transport.seeking||!!live.persistence?.restoring()||!transport.ready||live.pairToolBusy(),
 });
}
async function connectPairPersistence():Promise<boolean> {
 const source=live.pairData!,review=live.pairReview!,transport=live.pairTransport!;
 const {ui,restoreUI}=buildPairPersistenceUi(live,setEditSide,pairMode);
 live.persistence=await connectInspectionPersistence({...persistenceOptions,scope:'compare:'+source.a.manifest.id+':'+source.a.sourceHash+':'+source.b.manifest.id+':'+source.b.sourceHash,
  binding:pairBinding(),baseline:review.baseline,session:()=>review.session,reviewDirty:()=>review.dirty,restoreSession:review.restore,
  bookmark:pairBookmark,restoreBookmark:restorePairBookmark,ui,restoreUI,
  afterInputs:()=>{transport.restoreAudio();renderChest();restoreEnvironment();},
  onConflict:value=>{live.draftConflict=value;review.renderPairSubmissionState();},onStatus:value=>text('review-draft-state',value),
 });
 return live.persistence.restored;
}
async function startOrderedPair():Promise<void> {
 const [source,initial,writes]=await Promise.all([api<CompareResponse>('/api/compare'),api<CompareSession>('/api/compare/session'),api<{capabilityRequired:boolean;control?:boolean}>('/api/access')]);
 await waitForActive();
 validatePairSession(source,initial);
 live.pairData=source;live.setData(pairSideData(source.a));live.animation=source.animation;
 live.readOnly=readOnlyReason(live.access,writes.capabilityRequired);live.actReadOnly=live.readOnly;
 text('package-title',source.title);text('revision',`${source.animation} · A/B order and reference video hash are fixed`);
 setScreenTitle(source.title+' · rig review compare');
 el('player-state').hidden=true;el('renderer-state').hidden=true;el('layout-state').hidden=true;
 const reference=live.video!;attachPairReference(live,reference);
 bind();bindAnimationInspection();defaultSideInputs=captureEditorInputs();bindPairFocus();showInspector('compare',false);
 live.parts=bindPairPartExplorer(live,setEditSide,presentOrderedPose);
 live.pairTransport=bindPairTransport({data:source,access:live.access,video:reference,signal:lifecycle.signal,...(managed?{active:mayRender,visible:isActive,url:screenUrl}:{}),el,input,select:stage.select,button:stage.button,api,text,message,players:pairPlayers,
  beginInspectionStatus:beginPairInspectionStatus,
  player:(side,mode)=>{
   const rig=pairPlayers[side]!;
   return {get time(){return rig.time;},pause:()=>rig.pause(),seek:to=>stepOrderedRig(side,rig,mode,to),
    draw:()=>{rig.draw();live.parts?.present(side);}};
  },
  seekMode:orderedSeekMode,
  repeat:canRepeatIdle,presented:presentOrderedPose,redraw:redrawOverlay,labels:pairPaneLabels,
  clear:()=>{for(const overlay of Object.values(pairOverlays))overlay.clear();},
 });
 live.pairReview=bindPairReview({data:source,initial,el,button:stage.button,sendComments,api,text,message,download,
  readOnly:()=>live.readOnly,conflicting:()=>live.draftConflict,refreshComments:()=>live.comments?.refresh(),saveDraft:()=>live.persistence?.save(),
  submitted:value=>live.persistence?.submitted(value),
 });
 updateStripControls();
 const result=await Promise.allSettled([live.pairTransport.loadReference(),loadOrderedRig('a',source.a),loadOrderedRig('b',source.b)] as const);
 await waitForActive();
 await live.pairTransport.resume();
 live.pairTransport.initialize(result);live.duration=live.pairTransport.end??0;
 const endTime=live.duration.toFixed(4);
 // Reserve the longest tabular time readout even when a seek briefly clears it.
 el('time').style.inlineSize=`${2*endTime.length+5}ch`;
 const initialSide=pairPlayers.a?'a':pairPlayers.b?'b':'a';
 live.editSide=initialSide;live.player=pairPlayers[initialSide]??null;live.assets=pairAssets[initialSide]??null;live.setData(pairSideData(source[initialSide]));
 live.overlays=pairOverlays[initialSide]??null;
 if(sideBuilds[initialSide])restoreSideBuild(sideBuilds[initialSide]!);
 el('stage-layout').dataset.editSide=initialSide;el('stage-layout').dataset.pickedSide=initialSide;
 viewport.state.activeCamera=live.player?initialSide:'reference';
 pairPaneLabels(null);viewDisposers.push(onScreenLanguage(()=>pairPaneLabels(live.pairTransport?.trace??null)));renderOrderedLayout();movePairHandles();
 if(live.pairTransport.ready){
  configurePairTurn();
  for(const id of ['layer-images','layer-mesh','layer-bones',...environmentInputs])el<HTMLInputElement>(id).disabled=false;
  populateChestBones();updateChestMapping();if(live.rebuildStatus)showRebuildStatus(live.rebuildStatus);
  live.readingsPanel?.catalog(source[initialSide].feedbackCatalog.slots??[],source[initialSide].feedbackCatalog.bones??[]);
  syncEnvironmentInputs();refreshPhysics();refreshAnimationInspection();refreshPairMode();void loadRequirements();void refreshDensityStrip();void refreshApplied();
  await live.pairTransport.seekTo(0);
  await waitForActive();
  const restored=await connectPairPersistence();
  await waitForActive();
  bindPairComments();
  renderIdle();
  const repeat=input('idle-repeat'),onRepeat=()=>{renderIdle();if(canRepeatIdle())void playPreview();};
  repeat.onchange=onRepeat;
  viewDisposers.push(()=>{if(repeat.onchange===onRepeat)repeat.onchange=null;});
  if(!restored&&canRepeatIdle())void playPreview();
 }else renderPairUnavailable(live,result,initialSide);
 if(live.pairTransport.ready)markScreenReady();
 if(live.readOnly)message(live.readOnly,true);
 bindPairControlChannel(live,source,writes,pairControlState,applyPairControl);
}

 return {setEditSide,pairMode,startOrderedPair,releasePairThumbnails,refreshPairMode,readSideJobState,
  loadPairRebuildStatus,pairHandoffs,refreshPairApplied,pairStageJobs,sideBuilds,pairRequirements,
  pairFolds,
  get pairGesture(){return pairGesture;},set pairGesture(value){pairGesture=value;}};
}
