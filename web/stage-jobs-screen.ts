import {type PairSide} from './pair-transport.ts';
import {loadPartModel} from './part-selection.ts';
import {bindStageJobsMesh} from './stage-jobs-mesh.ts';
import {bindStageJobsPanels} from './stage-jobs-panels.ts';
import {PartThumbnails,pageRegionTable} from './part-thumbnails.ts';
import {bindStageInspection,overlayTriangles} from './stage-inspection.ts';
import {loadModel} from '@rig-c/play';
import {type OverlayCircle,type OverlayRegion} from './rig-overlays.ts';
import {chestOverlayPolygons,evaluateChestForm} from './chest-regions-tool.ts';
import {createChestPartBinding,populateChestBones as fillChestBones,renderChestForm,chestPartForNotice,chestCircles as readChestCircles,exportChest as exportChestFiles,chestMarkers as readChestMarkers} from './chest-editor.ts';
import {exportMesh as exportMeshFiles,meshEditSource} from './mesh-editor.ts';
import {readSetupPose} from './setup-pose.ts';
import {stageChanged as updateDensityPending,type StageChange,type RetargetJobView,writeRebuildDraft,stageApplyMeshDelta,stageApplyPatch,stageResetRebuild,stageUndoApply,stageApplyRebuild,stageApplyRetarget,type StageJobScreen,createHandoffRefresh,directJobUiSink,preparePanelPatch,appliedStatus as setAppliedStatus,inspectedCheckView as readInspectedCheck,renderApplied as renderAppliedPanel,renderAppliedBlocks as reconcileAppliedBlocks,retargetStage,type AppliedHistoryView,type UndoView,type AnyJobView,MESH_DELTA_APPLIED_SOURCE,chestStatusForPart,chestSeed,noContourReason,seedLandmarks,seedFields,type ConfigPatch,type PatchJobView,type RebuildRefusal,type RebuildStatusView} from './rebuild-client.ts';
import {type PoseMap} from './retarget-panel.ts';
import type {RetargetFlags} from '../src/retarget.ts';
import type {MeshEditDocument} from '../src/mesh-edit.ts';
import {cropWorldMapping} from '../src/chest-regions.ts';
import {renderInspectorDropNotices} from './inspector-blocks.ts';
import {keptAnimation} from '../src/animation-selection.ts';
import {environmentFor,loadModelDocument,environmentContext,environmentJson,type WindSnapshot} from '../src/environment.ts';
import type {InspectedCheckView} from '../src/physics-tuning.ts';
import {createEnvironmentPanel,checkAnimation as selectCheckAnimation,windClockOnMove,resetWindClock,type ClipMove,bindEnvironmentCheck,scheduleContext,worldExport,type StageWorld,type WorldExport} from './environment-world.ts';
import {refreshPhysicsRows,type PhysicsPanel} from './physics-panel.ts';
import {refreshIdleRows,type BoneSetup,type IdlePanel} from './idle-panel.ts';
import {type LocalChannel} from '../src/idle-tracks.ts';
import type {PatchOp} from '../src/config-patch.ts';
import type {RigScreenPorts} from './rig-screen-ports.ts';

type Ports=Pick<RigScreenPorts,
 'screenUrl'|'disposed'|'paired'|'editSide'|'pairPlayers'|'pairTransport'|'pairSidePrefix'|'toolSide'|
 'waitForActive'|'publicEditor'|'screenDom'|'chestField'|'el'|'input'|'select'|'button'|'text'|'option'|
 'errorText'|'host'|'access'|'sceneCameraBinding'|'sceneCameraTrack'|'selectedSceneCamera'|
 'heldSceneCamera'|'rebuildFramingBoxes'|'viewport'|'rigFramingBox'|'fitCamera'|'readOnly'|'data'|
 'directionPanel'|'persistence'|'assets'|'player'|'animation'|'playing'|'time'|'stageClock'|'duration'|
 'comments'|'parts'|'animationPanel'|'inspectionSourceState'|'refreshAnimationInspection'|'chestEditor'|
 'meshEditor'|'weightsView'|'bonesPanel'|'cutsPanel'|'clothPanel'|'partModel'|'activeSetupBones'|
 'hasStageModel'|'inspectedModel'|'rebuildStatus'|'appliedOnStage'|'rebuildBusy'|'stageModelHash'|
 'layers'|'chestMapping'|'setupChestWorld'|'readSetupChest'|'activeChestMapping'|'wind'|'joltQueue'|
 'environmentNote'|'environmentApplied'|'gravityValue'|'useWorld'|'stageWorld'|'syncEnvironmentInputs'|
 'stepWorldEnvironment'|'idlePanel'|'rigFieldsPanel'|'meshPanel'|'lastOverlay'|'densityStrip'|
 'physicsPreview'|'physicsPanel'|'inspectedDocument'|'inspectedDocumentReason'|'stageCheck'|
 'requirementsPanel'|'retargetPanel'|'readingsPanel'|'readingsJob'|'readingsBusy'|'message'|'api'|
 'showReference'|'renderTransport'|'renderReadingTicks'|'drawRig'|'drawPlayer'|'seekSceneCameraPose'|
 'chooseAnimation'|'seek'|'pause'|'renderCues'|'configureTurnPad'|'stageLoadInputs'|'sceneCameraError'|
 'loadSceneCamera'|'configurePartSets'|'createInspectionPlayer'|'download'|'rigProject'|'redrawOverlay'|
 'renderIdle'|'playPreview'|'environmentCheckBusy'|'stageDocumentSet'|'chestFormPart'|'appliedHistory'|
 'readoutStage'|'stageSource'|'stripView'|'densityBusy'|'stripPending'|'stageCorrectionPart'|
 'stageCorrectionRebinding'|'stageDraftRequestToken'|'stageDraftSelection'|'refreshStageParts'|
 'canManageApplied'|'draftInspectedTarget'|'draftScratchTarget'|'prepareStageDraftBuild'|
 'openStageCorrection'|'pairSinks'|'pairRebuildOwner'|'setEditSide'|'pairMode'|'readSideJobState'|
 'loadPairRebuildStatus'|'pairHandoffs'|'refreshPairApplied'|'pairStageJobs'|'sideBuilds'|
 'pairRequirements'|'pairFolds'>;

/** Connect stage tools, applied builds and the editor to the existing single and paired job adapters. */
export function bindStageJobsScreen(live:Ports){
 const {
 screenUrl,paired,pairPlayers,pairSidePrefix,toolSide,waitForActive,screenDom,chestField,el,input,select,
 button,text,option,errorText,selectedSceneCamera,heldSceneCamera,rebuildFramingBoxes,viewport,
 rigFramingBox,fitCamera,refreshAnimationInspection,activeSetupBones,hasStageModel,layers,readSetupChest,
 activeChestMapping,wind,environmentApplied,gravityValue,useWorld,stageWorld,syncEnvironmentInputs,
 stepWorldEnvironment,physicsPreview,message,api,showReference,renderTransport,
 drawRig,drawPlayer,seekSceneCameraPose,chooseAnimation,seek,pause,renderCues,configureTurnPad,
 stageLoadInputs,sceneCameraError,loadSceneCamera,configurePartSets,createInspectionPlayer,download,
 rigProject,redrawOverlay,renderIdle,playPreview,pairSinks
 }=live;

/** Setup's Chest regions tool: designation values, an overlay and a two-file client download. Nothing reaches the session's feedback or the package. */
function chestEvaluation(){return evaluateChestForm(chestField,live.chestMapping,activeSetupBones());}
function chestRegions():OverlayRegion[]{
 // #345: the chest overlay is drawn only while the Chest regions toggle is on.
 // Jobs draw the landmark derivation through chestCircles, separately from manual region rows.
 if(live.host||!live.chestEditor?.active())return [];
 const style=getComputedStyle(document.documentElement),token=(name:string)=>style.getPropertyValue(name).trim();
 return chestOverlayPolygons(chestEvaluation(),activeChestMapping()).map((region,i)=>({...region,stroke:token(i?'--rv-region-b':'--rv-region-a'),fill:token(i?'--rv-region-b-fill':'--rv-region-a-fill')}));
}
function chestCircles():OverlayCircle[]{return readChestCircles(activeChestMapping(),live.chestEditor,chestField);}
function chestMarkers(){return readChestMarkers(activeChestMapping(),live.chestEditor,input);}
function populateChestBones():void {
 fillChestBones({root:screenDom,select,input,option,bones:activeSetupBones(),status:live.rebuildStatus,part:live.stageCorrectionPart??live.chestFormPart});
}
function updateChestMapping():void {
 const root=activeSetupBones()?.[0];let at:{x:number;y:number}|null=null;
 if(live.player&&root){try{const bone=live.player.bone(root);at={x:bone.x,y:bone.y};}catch{at=null;}}
 live.chestMapping=live.player?cropWorldMapping(live.assets?.stage,at):{available:false,reason:'CHEST_REGION_MAPPING_UNAVAILABLE: no compiled model drawn'};
 renderChest();
}
function renderChest():void {
 renderChestForm({input,el,text,chestMapping:live.chestMapping,evaluate:chestEvaluation});
 live.chestEditor?.sync();live.meshEditor?.sync();live.weightsView?.sync();live.bonesPanel?.sync();live.cutsPanel?.sync();live.clothPanel?.sync();renderDropNotices();redrawOverlay(false);
}
function editExportSource(){return {sourceHash:live.data.sourceHash,reviewedSource:live.data.reviewedSource,mapping:live.chestMapping};}
async function exportChest():Promise<void>{
 const source=editExportSource();
 return exportChestFiles(chestEvaluation(),{
  source:()=>source,download,
  refused:error=>message(`Chest regions not exported: ${error}`,true),
  complete:()=>message('Downloaded chest-regions.json and chest-regions.binding.json. The regions are review evidence, not an approval; the package is unchanged.'),
 });
}
/** Animate · Environment. Inspection only: the player is the solver, nothing is written to the model or motion. */
const environmentInputs=['wind-base','wind-breeze','wind-gust','wind-repeat','wind-gust-peak','wind-gust-duration','gravity','jolt','physics-reset','environment-use','environment-export','environment-check'];
function stepEnvironment(dt:number):void {
 stepWorldEnvironment(dt,()=>live.player,pending=>{live.joltQueue=pending;});
}
/** A standing world already in force is not set again: `environment` clears the player's seek replay cache (#935: a paused seek applies it). */
function applyEnvironment():void {if(paired&&live.pairMode()==='compare')return;if(live.player&&environmentApplied()){const next=environmentFor(wind.read(),gravityValue()),now=live.player.environment();if(String(next.wind)!==String(now.wind)||String(next.gravity)!==String(now.gravity))live.player.environment(next);}renderEnvironment();}
const environmentPanel=createEnvironmentPanel({input,button,text,wind,hasPlayer:()=>!!live.player,playing:()=>live.playing,note:()=>live.environmentNote,
 environmentApplied,gravityValue,useWorld,animation:()=>live.animation,checkAnimation,worldFor,clearNote:()=>{live.environmentNote='';},save:()=>live.persistence?.save(),syncEnvironmentInputs,errorText,queueJolts:steps=>live.joltQueue.push(...steps),
 resetPhysics,undoApply,restartWindClock,seek,applyEnvironment,download,runEnvironmentCheck,message});
function renderEnvironment():void {environmentPanel.render();}
function clipDuration(name:string):number{return live.assets?.animations.find(item=>item?.name===name)?.duration??live.data.manifest.animations.find(item=>item?.id===name)?.duration??0;}
function checkAnimation():string{return selectCheckAnimation(live.assets?.animations,()=>live.animation);}
let worldCache:{key:string;value:WorldExport|{error:string}}|null=null;
function worldFor(name:string):WorldExport|{error:string} {
 const inputs=[wind.snapshot(),gravityValue(),environmentApplied(),name,clipDuration(name)] as const;
 const key=JSON.stringify(inputs);
 if(worldCache?.key!==key)worldCache={key,value:worldExport(...inputs)};
 return worldCache.value;
}
/** A fresh wind clock at the same settings (a repeating gust restarts at 0), advanced to `at`; pending jolts keep their distance in time. */
function restartWindClock(at=0):void {live.joltQueue=resetWindClock(wind,live.joltQueue,at);}
/** #183: every clip restart restarts the wind clock while the schedule is watched. #935: a paused seek sets it to the seek's time. */
function clipMoved(move:ClipMove):void {const at=live.player?windClockOnMove(move,useWorld(),live.playing):null;if(at!==null){restartWindClock(at);applyEnvironment();}}
function feedbackSchedule(){if(!live.player||!environmentApplied())return null;const world=worldFor(live.animation);return 'error' in world?null:scheduleContext(world,useWorld());}
/** Check under this world: `rig-parts check --environment` on the build on the stage, beside that build's default-world check. */
function bindStageEnvironmentCheck(side?:PairSide){
 const state=()=>side?live.readSideJobState(side):rigStageJobState;
 return bindEnvironmentCheck({
 api,path:side?pairSidePrefix(side)+'/environment-check':'/api/environment-check',ui:side?pairSinks[side]:directJobUiSink,out:()=>el('environment-check-lines'),
 busy:()=>live.environmentCheckBusy,setBusy:value=>{live.environmentCheckBusy=value;},
 paintBusy:value=>{button('environment-check').disabled=value||!live.player;},
 animation:checkAnimation,worldFor,applied:()=>!!state().appliedOnStage,before:()=>state().stageCheck,
 baseline:()=>state().rebuildStatus?.baseline,inspected:()=>readInspectedCheck(state().rebuildStatus),follow:show=>followInspectedCheck(show,side),
 scratchLabel:()=>{
  const applied=state().appliedOnStage,environment=applied&&'environment'in applied?applied.environment:null;
  return `the scratch build's Apply check${environment?` (under schedule sha256 ${environment.sha256.slice(0,16)})`:' (default world)'}`;
 },
 missingDefault:(name,line)=>`${name}: no default-world check — ${line} (check a schedule of wind 1, gravity 1 for the runtime's world)`,
 initial:(name,build,scheduled)=>`Checking the ${build} build under ${name}'s schedule (${scheduled.schedule.steps.length} step(s), sha256 ${scheduled.sha256.slice(0,16)}) with rig-parts check --environment…`,
 progress:(build,job,started)=>`check --environment running on the ${build} build · ${((performance.now()-started)/1000).toFixed(0)} s · ${job.lines.at(-1)?.trim()??''}`,
 });
}
function runEnvironmentCheck(){return (paired?pairEnvironmentChecks[live.editSide]:rigEnvironmentCheck)();}
/** Reset: the runtime's start values, then the player's reopen-then-step to the current time, so the physics history is cleared. */
function resetPhysics():void {
 if(!live.player)return;
 live.joltQueue=[];wind.restore(null);input('environment-applied').checked=false;input('gravity').value='1';syncEnvironmentInputs();
 try{live.player.environment(null);if(live.player.current){seekSceneCameraPose(live.player,live.time);drawRig(()=>drawPlayer(live.player!));}live.environmentNote=` · physics history cleared; re-posed from ${live.time.toFixed(3)} s`;}
 catch(error){live.environmentNote='';message(`Physics reset refused: ${errorText(error)}`,true);}
 renderEnvironment();live.persistence?.save();
}
/** Draft restore: the inputs are already back; rebuild the wind model from them (a fresh gust clock). */
function restoreEnvironment():void {
 const snapshot:WindSnapshot={version:1,base:Number(input('wind-base').value),breeze:input('wind-breeze').checked,repeat:input('wind-repeat').checked,gustPeak:Number(input('wind-gust-peak').value),gustDuration:Number(input('wind-gust-duration').value)};
 try{wind.restore(snapshot);environmentFor(wind.read(),gravityValue());}
 catch(error){wind.restore(null);input('environment-applied').checked=false;input('gravity').value='1';message(`Saved environment not restored: ${errorText(error)}`,true);}
 syncEnvironmentInputs();
 if(live.player){if(environmentApplied())applyEnvironment();else live.player.environment(null);}
}
function feedbackEnvironment(){return live.player?environmentJson(environmentContext(wind.read(),gravityValue(),environmentApplied(),live.player.environment())):null;}
function enableEnvironment(modelUrl:string,fetcher:typeof fetch):void {
 for(const id of environmentInputs)el<HTMLInputElement|HTMLButtonElement>(id).disabled=false;
 syncEnvironmentInputs();text('physics-panel-state','Reading the compiled model…');text('idle-tracks-state','Reading the compiled model…');
 live.readingsPanel?.catalog(live.data.feedbackCatalog.slots??[],live.data.feedbackCatalog.bones??[]);live.readingsPanel?.status('Pick readings, then Run: each runs on the inspected build and on the latest scratch build.',false);
 const rig=live.data.reviewedSource.rig;
 if(!rig){live.inspectedDocumentReason='PHYSICS_TUNING_UNAVAILABLE: no reviewed rig identity';refreshPhysics();return;}
 void loadModelDocument(modelUrl,rig.sha256,fetcher).then(loaded=>{if(loaded.ok)live.inspectedDocument=loaded.document;else live.inspectedDocumentReason=`PHYSICS_TUNING_UNAVAILABLE: ${loaded.reason}`;refreshPhysics();},error=>{live.inspectedDocumentReason=`PHYSICS_TUNING_UNAVAILABLE: ${errorText(error)}`;refreshPhysics();});
}
function refreshPhysics():void {
 refreshPhysicsRows({physicsPanel:live.physicsPanel,inspectedDocumentReason:live.inspectedDocumentReason,inspectedDocument:live.inspectedDocument,rebuildStatus:live.rebuildStatus,text,
  refreshIdle:()=>refreshIdleRows(live.idlePanel,live.rebuildStatus,()=>!live.stageDocumentSet&&live.inspectedDocument?boneSetup(live.inspectedDocument):null)});
}
/** A model document's bone setups as play poses them before the timelines (absent channels are play's defaults). */
function boneSetup(document:unknown):BoneSetup {
 const list=(document as {bones?:unknown}).bones,map=new Map<string,Partial<Record<LocalChannel,number>>>();
 for(const b of Array.isArray(list)?list:[]){if(!b||typeof (b as {name?:unknown}).name!=='string')continue;const o=b as Record<string,unknown>,v:Partial<Record<LocalChannel,number>>={};for(const c of ['rotation','x','y','scaleX','scaleY','shearX','shearY'] as const)if(typeof o[c]==='number')v[c]=o[c] as number;map.set(o.name as string,v);}
 return {names:[...map.keys()],get:bone=>map.get(bone)};
}
/** Edit Mesh's source (#100): the selected slot's mesh in the model document at the setup pose (a never-played player's bones). */
function meshSource(slot=live.parts?.value()?.slot??live.stageDraftSelection?.slot??null){
 if(hasStageModel()&&!live.partModel)return {ok:false as const,code:'MESH_EDIT_RIG_UNAVAILABLE: the compiled model document is still loading'};
 return meshEditSource({slot,model:hasStageModel()?live.partModel:null,pose:slot=>live.assets?readSetupPose(live.assets,slot,document.createElement('div')):null,mapping:live.chestMapping});
}
async function exportMesh(doc:MeshEditDocument):Promise<void>{
 const source=editExportSource();
 return exportMeshFiles(doc,{
  source:()=>source,download,
  complete:count=>message(`Downloaded mesh-edit.json (${count} ops) and mesh-edit.binding.json. The delta is review evidence, not an approval; the package is unchanged and the producer retriangulates.`),
 });
}
async function applyRetarget(body:{sequence:string;map:PoseMap;flags:RetargetFlags}):Promise<RetargetJobView|RebuildRefusal|null> {
 return stageApplyRetarget(stageJobs(),body);
}
async function applyMeshDelta(doc:MeshEditDocument,line:(text:string)=>void):Promise<{built:boolean;text:string;error:boolean}> {
 return stageApplyMeshDelta(stageJobs(),doc,line);
}
const rebindChestPart=createChestPartBinding({root:screenDom,input,el,currentPart:()=>live.chestFormPart,
 setPart:part=>{live.chestFormPart=part;},editor:()=>live.chestEditor});
/** `GET /api/rebuild`: whether Apply can run, and the producer config's regions to start an untouched editor from. */
async function loadRebuildStatus():Promise<RebuildStatusView|null> {
 if(paired)return live.loadPairRebuildStatus(live.editSide);
 try{live.rebuildStatus=await api<RebuildStatusView>('/api/rebuild');}catch(error){live.rebuildStatus=null;const reason=`REBUILD_STATUS_UNAVAILABLE: ${errorText(error)}`;if(!live.host)live.chestEditor?.notify(reason,true);live.animationPanel?.loadSource(null,reason);return null;}
 if(live.rebuildStatus)showRebuildStatus(live.rebuildStatus);
 return live.rebuildStatus;
}
function showRebuildStatus(rebuildStatus:RebuildStatusView):void {
 // Restore the form owner before seeding either mode or caching a selection switch.
 live.chestFormPart??=chestSeed(rebuildStatus).part;
 const scoped=chestStatusForPart(rebuildStatus,live.chestFormPart);
 const seed={...(seedFields(scoped,chestField)??{}),...(seedLandmarks(scoped,chestField)??{})};
 if(Object.keys(seed).length){for(const [id,value] of Object.entries(seed)){const node=screenDom.getElementById(id) as HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement|null;if(!node)continue;if(node instanceof HTMLInputElement&&node.type==='checkbox')node.checked=value==='true';else node.value=value;}el('chest-regions').dispatchEvent(new Event('input',{bubbles:true}));}
 // #315: a config polygon the editor cannot read as an ellipse is named, never shown as an empty row.
 const refused=chestSeed(chestStatusForPart(rebuildStatus,live.chestFormPart)).refusals;if(refused.length)live.chestEditor?.notify(refused.join(' · '),true,refused);
 // #342: a rig with no contour mesh disables the chest tools before use and says why in words about the rig.
 const noContour=noContourReason(rebuildStatus);live.chestEditor?.unavailable(noContour?.text??null);
 if(noContour)live.chestEditor?.notify(noContour.text,false,noContour.lines);else if(!rebuildStatus.available)live.chestEditor?.notify(rebuildStatus.reason,!rebuildStatus.viewOnly);
 renderHandoff(rebuildStatus);refreshPhysics();
 live.retargetPanel?.load(rebuildStatus.retarget??null,rebuildStatus.reason);
 live.bonesPanel?.load(rebuildStatus.inputs?rebuildStatus.bones??[]:null,rebuildStatus.inputs?null:rebuildStatus.reason??'BONES_UNAVAILABLE: no producer handoff');
 live.rigFieldsPanel?.load(rebuildStatus.inputs?rebuildStatus.fields??{}:null,rebuildStatus.inputs?null:rebuildStatus.reason??'RIG_FIELDS_UNAVAILABLE: no producer handoff');
 live.clothPanel?.load(rebuildStatus.inputs?rebuildStatus.cloth??null:null,rebuildStatus.inputs?null:rebuildStatus.reason??'CLOTH_UNAVAILABLE: no producer handoff');
 live.cutsPanel?.load(rebuildStatus.inputs&&rebuildStatus.cuts?rebuildStatus.cuts.config:null,rebuildStatus.bones??[],rebuildStatus.inputs?null:rebuildStatus.reason??'CUTS_UNAVAILABLE: no producer handoff',rebuildStatus.cuts?.build??null);
 live.meshPanel?.load(rebuildStatus.inputs?rebuildStatus.meshes??{}:null,rebuildStatus.inputs?null:rebuildStatus.reason??'MESH_PANEL_UNAVAILABLE: no producer handoff');live.meshPanel?.select(live.parts?.value()?.slot??live.stageDraftSelection?.slot??null);
 live.animationPanel?.loadSource(rebuildStatus.animations??null,rebuildStatus.reason);
 if(!live.inspectedModel&&live.canManageApplied())void refreshApplied();
 renderDropNotices();
 const selected=live.parts?.value()?.slot;if(selected&&!paired)void live.openStageCorrection({part:selected,instrument:'selection'});
}
/** The handoff line (#101): path, hash and how it was found, then the baseline; re-read while the baseline runs. */
const handoffRefresh=createHandoffRefresh(()=>el('handoff-line'));
const singleHandoff=handoffRefresh.bind({
 api,path:'/api/rebuild',ui:directJobUiSink,read:()=>live.rebuildStatus,save:next=>{live.rebuildStatus=next;},
});
function renderHandoff(status:RebuildStatusView):void { (paired?live.pairHandoffs[live.editSide]:singleHandoff).renderHandoff(status); }
function followInspectedCheck(show:()=>void,side?:PairSide){return (side?live.pairHandoffs[side]:paired?live.pairHandoffs[live.editSide]:singleHandoff).followInspectedCheck(show);}
function rebuildState():void {live.chestEditor?.rebuildState({busy:live.rebuildBusy,applied:!!live.appliedOnStage});renderApplied();live.comments?.refresh();if(!live.rebuildBusy)void refreshApplied();}
/** #166: the session's applied records (the server's stack), the last one on the stage when the stage shows it. */
async function refreshApplied():Promise<void> {
 if(paired){await live.refreshPairApplied(live.editSide);return;}
 if(live.disposed||!live.canManageApplied())return;
 try{
  const history=await api<AppliedHistoryView>('/api/rebuild/history');
  if(live.disposed)return;
  live.appliedHistory=history;
 }catch{return;}
 renderApplied();
}
function renderDropNotices():void {
 const slot=live.parts?.value()?.slot??live.stageDraftSelection?.slot??null;
 renderInspectorDropNotices({root:screenDom,slot,meshPart:live.meshPanel?.part()??slot,
  chestPart:chestPartForNotice(live.rebuildStatus,live.chestEditor,chestField,live.chestFormPart),appliedOnStage:live.appliedOnStage,rebuildStatus:live.rebuildStatus,errorText});
}
const rigStageJobState={
  get inspectedModel(){return live.inspectedModel;},
  get stageSource(){return live.stageSource;},
  get stageModelHash(){return live.stageModelHash;},
  get rebuildStatus(){return live.rebuildStatus;},
  get appliedOnStage(){return live.appliedOnStage;},
  set appliedOnStage(next){live.appliedOnStage=next;},
  get stageCheck(){return live.stageCheck;},
  set stageCheck(next){live.stageCheck=next;},
  get appliedHistory(){return live.appliedHistory;},
  set appliedHistory(next){live.appliedHistory=next;},
  get readoutStage(){return live.readoutStage;},
  set readoutStage(next){live.readoutStage=next;},
  get stripPending(){return live.stripPending;},
  set stripPending(next){live.stripPending=next;},
  get stripView(){return live.stripView;},
};
const rigStageDraft:NonNullable<StageJobScreen['draft']>={
 canManage:live.canManageApplied,
 deltaRefusal:()=>!live.inspectedModel&&live.appliedOnStage?MESH_DELTA_APPLIED_SOURCE:null,
 begin(kind){
  const transition={kind,priorBuildId:live.appliedOnStage?.buildId??'inspected',
   priorPart:live.stageCorrectionPart??live.stageDraftSelection?.part??null,token:++live.stageDraftRequestToken};
  return async(next,world)=>{
   const target=next?live.draftScratchTarget(next.id,next.url,next.hash):live.draftInspectedTarget();
   await live.prepareStageDraftBuild(target.buildId,target.sha256,{target,transition,world});
  };
 },
 refresh:refreshRigDraft,
 regionStatus:loaded=>loaded?chestStatusForPart(loaded,live.stageCorrectionPart??live.chestFormPart):loaded,
 regionRefusal:()=>live.stageCorrectionPart&&(live.parts?.value()?.slot??live.stageDraftSelection?.slot??null)!==live.stageCorrectionPart?'STAGE_DRAFT_MISMATCH':null,
};
function refreshRigDraft():void {if(!live.inspectedModel)live.refreshStageParts?.();}
const rigChestOutput={
 progress:(write:()=>void)=>write(),
 notice:(text:string,error:boolean,lines?:readonly string[])=>live.chestEditor?.notify(text,error,lines),
 message:(text:string,error?:boolean)=>message(text,error),
};
const rigStageJobs:StageJobScreen={
 state:rigStageJobState,api:(path,init)=>api(path,init),path:'/api/rebuild',
 draft:rigStageDraft,readOnly:()=>live.readOnly,loadStatus:loadRebuildStatus,selected:()=>true,
 busy:()=>live.rebuildBusy,setBusy:setRigRebuildBusy,setScopedBusy:setRigRebuildBusy,
 world:()=>stageWorld(),swap:({url,prefix,hash},world)=>swapRig(url,prefix,hash,world),
 target:(next,stripId)=>({url:new URL(live.access.route(next.url),screenUrl.href).href,
  prefix:live.access.route(stripId?`/density-strip/${stripId}/${next.id}/`:`/rebuild/${next.id}/`),hash:next.hash}),
 changed:stageChanged,message:(text,error)=>message(text,error),
 writeDraft:()=>writeRebuildDraft(el<HTMLTextAreaElement>('rebuild-applied'),live.appliedOnStage),
 chest:()=>live.chestEditor,chestField:(name)=>chestField(name),mesh:()=>live.meshPanel,
 meshNote:text=>live.meshEditor?.setStatusNote(text,false),animation:()=>live.animationPanel,retarget:()=>live.retargetPanel,
 schedule:()=>useWorld()?worldFor(checkAnimation()):null,
 chestOutput:()=>rigChestOutput,
 patchStart:patch=>`Applying patch (${patch.op.cmd}, ${patch.ops.length} op(s))…`,
 resetNote:'Reset: the inspected build is on the stage. The draft keeps the last applied state.',
 resetMessage:'Reset to the inspected build.',
 undoStatus:(text,error)=>appliedStatus(text,error),
 undoText:result=>{
  const inspectedHash=live.inspectedModel?.sha256??live.data.reviewedSource.rig?.sha256??live.data.sourceHash;
  return `Undid ${result.undone.slice(0,12)}… · the stage is ${result.status==='inspected'?`the inspected build (model ${inspectedHash.slice(0,12)}…)`:`record ${result.history.depth} (model ${live.stageModelHash?.slice(0,12)}…)`} · ${result.history.depth} applied record(s) left`;
 },
 restoreUndoRetarget:retarget=>{
  live.stageClock=retarget?.clock??null;
  if(retarget&&live.assets?.animations.some(clip=>clip.name===retarget.animation))chooseAnimation(retarget.animation);
 },
 finishUndo:job=>renderAppliedBlocks(job),
 undoReadouts:(cuts,cloth)=>{live.cutsPanel?.shown(cuts);live.clothPanel?.shown(cloth);},
 redrawUndo:()=>redrawOverlay(true),
 setRetargetClock:(job,hash)=>{live.stageClock=retargetStage(job,hash)?.clock??null;},
 selectRetargetPlayback:job=>{
  const name=job.request.record.flags.animation;
  if(live.assets?.animations.some(clip=>clip.name===name))chooseAnimation(name);
  const ref=job.request.record.sequence.reference;
  if(live.data.manifest.references.some(r=>r.id===ref)&&select('reference-select').value!==ref){
   select('reference-select').value=ref;return showReference(ref);
  }
 },
 redrawStripBack:()=>redrawOverlay(true),renderStrip:()=>renderStrip(),reportStrip:(text,error)=>densityLine(text,error),
 animationApplyText:(path,count)=>`Applying ${count} animation op(s) on ${path} (rig-parts rig → rigc build → rig-parts check)…`,
 animationResetText:'Reset: the inspected build is on the stage; no pending animation ops.',
 resetForAnimation:()=>resetRebuild(stageWorld()),
 stripLoad:{
  densityBusy:()=>live.densityBusy,
  draw:()=>{
   if(!layers.mesh){layers.mesh=true;input('layer-mesh').checked=true;}
   if(live.player)drawRig(()=>drawPlayer(live.player!));redrawOverlay(true);
  },
  triangles:part=>overlayTriangles(live.lastOverlay?.meshTriangles,part),
  pendingCount:(view,row)=>`${view.field} ${row.value} · ${row.counts?`v ${row.counts.vertices} · t ${row.counts.triangles}`:'no counts'} (remesh.json) — not applied`,
  pendingStatus:(view,row,index,agreement)=>`Pending on the stage: ${view.part} ${view.field} ${row.value} (strip row ${index+1}) — not applied. The Mesh panel's Apply applies it; Back returns the stage. ${agreement}`,
 },
};
function setRigRebuildBusy(value:boolean):void {live.rebuildBusy=value;rebuildState();}
function pairModeForEditor(){return live.pairMode();}
function stageJobs(side=live.editSide):StageJobScreen {return paired?live.pairStageJobs[side]:rigStageJobs;}
function readAppliedStage(){return rigStageJobState;}
function renderAppliedBlocks(restoredJob:AnyJobView|null=null):void {
 reconcileAppliedBlocks(readAppliedStage(),{
  chestEditor:live.chestEditor,meshEditor:live.meshEditor,meshPanel:live.meshPanel,bonesPanel:live.bonesPanel,rigFieldsPanel:live.rigFieldsPanel,cutsPanel:live.cutsPanel,clothPanel:live.clothPanel,physicsPanel:live.physicsPanel,idlePanel:live.idlePanel,retargetPanel:live.retargetPanel,animationPanel:live.animationPanel,
 },renderDropNotices,restoredJob,screenDom);
}
function renderApplied():void {
 renderAppliedPanel(renderAppliedBlocks,readAppliedStage,()=>live.rebuildBusy&&(!paired||live.pairRebuildOwner===live.editSide)||!!live.readOnly,el,screenDom);
}
function appliedStatus(text:string,error=false):void {setAppliedStatus(el('applied-status'),text,error);}
const {replay,sampleLocals}=bindStageInspection(live,pause,p=>drawRig(()=>drawPlayer(p)),renderTransport,
 ()=>environmentApplied()?environmentFor(wind.read(),gravityValue()):null);
const {panelRebuilds,editor:panelEditor,runReadings,readingsContext,loadRequirements,runRequirements,checkBones,
 applyBones,applyCuts,applyCloth,resetClothBuild,resetCutsBuild,resetBonesBuild,applyRigFields,
 resetRigFieldsBuild,resetPhysicsBuild,applyIdle,resetIdleBuild}=bindStageJobsPanels(live,{
 rigStageJobs,stageJobs,inspectedCheckView,followInspectedCheck,worldFor,
});
/** Mesh Reset: the inspected build back on the stage (same world); the panel already holds the config's entry again. */
const resetMeshBuild=panelRebuilds.reset.bind(null,'mesh');
const {editor:mesh,applyMesh,densityLine,renderStrip,refreshDensityStrip,buildDensityStrip,closeDensityStrip,meshFolds}=bindStageJobsMesh(live,{
 rigStageJobs,stageJobs,applyPatch,inspectedCheckView,followInspectedCheck,runReadings,resetMeshBuild,renderDropNotices,
});
async function undoApply():Promise<UndoView|null> {
 return stageUndoApply(stageJobs());
}
async function applyRebuild():Promise<void> {
 return stageApplyRebuild(stageJobs());
}
async function applyPatch(patch:ConfigPatch,world:StageWorld|null=null):Promise<PatchJobView|RebuildRefusal> {
 return stageApplyPatch(stageJobs(),patch,world,paired?pairSinks[live.editSide]:undefined);
}
/** The client's edit entry point for automation and the edit cards to come: apply a patch, return to the inspected build, read the stage. */
live.publicEditor={
 applyPatch,reset:()=>resetRebuild(),
 /** #166: undo the last Apply, and the applied records as the server holds them. */
 undo:()=>undoApply(),history:()=>live.appliedHistory?JSON.parse(JSON.stringify(live.appliedHistory)):null,
 status:async()=>live.rebuildStatus??await loadRebuildStatus(),
 /** #345: what the stage draws for the chest tools right now (zero of each while the toggle is off). */
 chest:{drawn:()=>({circles:chestCircles().length,regions:chestRegions().length,markers:chestMarkers().length})},
 physics:{rows:()=>live.physicsPanel?.rows()??[],chains:()=>live.physicsPanel?.chains()??[],edits:()=>live.physicsPanel?.edits()??[],preview:()=>physicsPreview.read(),clearPreview:()=>live.physicsPanel?.clearPreview(),set:(name:string,field:Parameters<PhysicsPanel['set']>[1],value:number)=>live.physicsPanel?.set(name,field,value),ramp:(id:string,field:Parameters<PhysicsPanel['set']>[1],root:number,tip:number)=>live.physicsPanel?.ramp(id,field,root,tip),select:(name:string)=>live.physicsPanel?.select(name),apply:()=>applyPhysics(live.physicsPanel?.edits().map(e=>({op:e.op,path:e.path,value:e.value,name:e.name}))??[]),reset:()=>resetPhysicsBuild()},
 /** Inspection only: one slot's posed world geometry on the drawn frame (what the stage drew), for comparing against `rigc render --geometry`. */
 posed:(slot:string)=>{const frame=heldSceneCamera()?.pose??live.player?.posedFrame();const found=frame?.order.find(item=>item?.slot===slot);return found?JSON.parse(JSON.stringify(found,(key,value)=>key==='bitmap'||key==='image'||key==='page'?undefined:value)):null;},
 ...(paired?{pickedSide:()=>live.editSide,pickSide:(side:PairSide)=>live.setEditSide(side),mode:pairModeForEditor}:{}),
 bone:(name:string,side?:PairSide)=>{const current=side!==undefined&&paired?(side==='a'||side==='b'?pairPlayers[side]:null):live.player;return current?JSON.parse(JSON.stringify(current.bone(name))):null;},
 /** Inspection only (#100): Edit Mesh's setup-space source (crop px per vertex, unrounded) and its drawn vertices as page client pixels. */
 meshEdit:()=>{
  const session=live.meshEditor?.session(),overlay=live.meshEditor?.overlay();if(!session||!overlay)return null;
  const s=session.source,project=rigProject(),view=el('rig-root').parentElement!.getBoundingClientRect();
  return {slot:s.slot,skin:s.skin,attachment:s.attachment,hash:s.hash,hull:s.hull,triangles:s.triangles.length/3,vertices:s.vertices,ops:session.ops(),
   drawn:overlay.vertices.map(v=>{const p=project(v.at.x,v.at.y);return {x:p.x+view.left,y:p.y+view.top,state:v.state};})};
 },
 /** Inspection only: a world point (y up) as page client pixels on the rig pane, the projection the overlays draw with. */
 screen:(x:number,y:number)=>{
  if(!Number.isFinite(x)||!Number.isFinite(y))return null;
  const p=rigProject()(x,y),pane=el('rig-root').parentElement!,view=pane.getBoundingClientRect(),authored=!!heldSceneCamera();
  const point={x:p.x+view.left+(authored?pane.clientLeft:0),y:p.y+view.top+(authored?pane.clientTop:0)};
  return Number.isFinite(point.x)&&Number.isFinite(point.y)?point:null;
 },
 replay,
 /** Readings (#108): run (the pickers' choice, or the given readings), the last job, the ticks drawn and the worst lines shown. */
 /** #112: the exported schedule of a clip (the drawn one by default), Use for readings, and Check under this world. */
 world:{schedule:(name?:string)=>{const w=worldFor(name??live.animation);return 'error' in w?w:{text:w.text,sha256:w.sha256,summary:w.summary,form:w.export.form,tolerance:w.export.tolerance};},use:(on:boolean)=>{input('environment-use').checked=on;input('environment-use').dispatchEvent(new Event('change'));return useWorld();},check:()=>runEnvironmentCheck(),lines:()=>[...el('environment-check-lines').children].map(c=>c.textContent??'')},
 readings:{run:(readings?:import('../src/readings.ts').ReadingRequest[])=>runReadings(readings?{readings}:undefined),job:()=>live.readingsJob?JSON.parse(JSON.stringify(live.readingsJob)):null,ticks:()=>[...screenDom.querySelectorAll<HTMLButtonElement>('#reading-ticks .reading-tick')].map(t=>({build:t.dataset.build,frame:Number(t.dataset.frame),left:t.style.left})),lines:()=>live.readingsPanel?.shownLines()??[],context:()=>readingsContext()},
 /** Idle tracks (#104): the panel's state and ops, its edits, Apply and Reset, the preview, and the inspection-only `sample`. */
 idle:{state:()=>live.idlePanel?.state()??null,ops:()=>live.idlePanel?.ops()??[],source:()=>live.idlePanel?.source()??null,keying:()=>live.idlePanel?.keying()??null,refusals:()=>live.idlePanel?.refusals()??[],
  select:(key:string)=>live.idlePanel?.select(key),field:(key:string,field:Parameters<IdlePanel['field']>[1],value:number|null)=>live.idlePanel?.field(key,field,value),linkAmp:(key:string,link:number,value:number)=>live.idlePanel?.linkAmp(key,link,value),
  add:(spec:Parameters<IdlePanel['add']>[0])=>live.idlePanel?.add(spec),remove:(key:string)=>live.idlePanel?.remove(key),blink:(field:Parameters<IdlePanel['blink']>[0],value:number)=>live.idlePanel?.blink(field,value),
  preview:()=>live.idlePanel?.previewing()??null,setPreview:(on:boolean)=>live.idlePanel?.setPreview(on),
  apply:()=>applyIdle(live.idlePanel?.ops()??[],live.idlePanel?.keying()?.keys??null),reset:()=>resetIdleBuild(),
  sample:(bone:string,dt:number,n:number)=>sampleLocals(bone,dt,n),adjustSet:()=>!!live.player?.adjust},
 /** Mesh panel (#106): the selected part's pending entry, its edits, Apply, Reset, the folds reading and the overlay's triangle count per slot. */
 mesh,
 ...panelEditor,
 stage:(side?:PairSide)=>{
  if(paired&&side!==undefined&&side!=='a'&&side!=='b')return null;
  const bound=side&&paired?live.readSideJobState(side):rigStageJobState,rig=side&&paired?pairPlayers[side]:live.player;
  if(!bound)return null;
  return {modelHash:bound.stageModelHash,inspectedHash:bound.inspectedModel?.sha256??null,
   applied:bound.appliedOnStage?structuredClone(bound.appliedOnStage):null,animation:rig?.current??live.animation,
   time:rig?.time??live.time,playing:live.pairTransport?.playing??live.playing,busy:live.rebuildBusy};
 },
};

/**
 * Physics Apply (#103): the pending ops become one config patch (`rig`, then check) against the handoff config; the
 * scratch build reloads under the world Apply was pressed in, and the readout shows the two check lines before (the
 * build that was on the stage) and after. A refusal shows the producer's line verbatim and leaves the stage as it was.
 */
async function applyPhysics(ops:PatchOp[]):Promise<PatchJobView|RebuildRefusal|null> {
 const job=panelRebuilds.beginPanelRebuild('physics');
 const status=live.rebuildStatus??await loadRebuildStatus();
 if(job.origin&&job.origin!==live.editSide)return null;
 const patch = preparePanelPatch(status, ops, 'PHYSICS_NOTHING_PENDING: no pending ops', job);
 if(!patch)return null;
 live.physicsPanel?.clearPreview();
 const world=stageWorld();
 return panelRebuilds.applyPanelPatch(job,patch,status,null,()=>applyPatch(patch,world));
}
function inspectedCheckView():InspectedCheckView|null {return readInspectedCheck(live.rebuildStatus);}
async function resetRebuild(world:StageWorld|null=null):Promise<void> {
 return stageResetRebuild(stageJobs(),world,paired?pairSinks[live.editSide]:undefined);
}
/**
 * Replace the drawn rig in place: the new model loads first (a failure leaves the stage as it was), then the player is
 * swapped and the same animation, time, set, camera and environment are restored; playback resumes when it was running.
 */
async function swapRig(modelUrl:string,prefix:string,sha256:string,world:StageWorld|null=null):Promise<void> {
 const cameraRestoring=viewport.state.cameraRestoring;
 live.stageCorrectionRebinding++;try{
 const keepPart=live.parts?.value()??null,keepStage=live.assets?.stage;
 const declaresCamera=!!live.data.manifest.sceneReport;
 const wasAuthored=declaresCamera&&!!selectedSceneCamera();
 const keepFramingBox=wasAuthored?undefined:rigFramingBox();
 const keepRigCamera=structuredClone(viewport.paneCamera('rig')),keepReferenceCamera=structuredClone(viewport.paneCamera('reference'));
 const keepAnimation=live.animation,keepTime=live.time,wasPlaying=live.playing,keepSet=select('part-set').disabled?'':select('part-set').value;
 live.inspectionSourceState='pending';live.partModel=null;pause();refreshAnimationInspection();
 const inputs=stageLoadInputs(modelUrl,sha256);
 const next=await loadModel({modelUrl,...inputs,resolvePage:(name,url)=>{const target=new URL(name,url);if(target.origin!==screenUrl.origin||!target.pathname.startsWith(prefix))throw new Error(`Model page escapes its build: ${name}`);return target.href;}}).catch(error=>{live.inspectionSourceState='failed';refreshAnimationInspection();throw error;});
 try{await waitForActive();}catch(error){next.dispose();throw error;}
 let nextCamera:typeof live.sceneCameraBinding=null;
 if(live.data.manifest.sceneReport&&modelUrl===live.inspectedModel?.url){
  try{nextCamera=await loadSceneCamera(next,await inputs.modelDigest());}
  catch(error){next.dispose();live.inspectionSourceState='failed';refreshAnimationInspection();throw new Error(sceneCameraError(error),{cause:error});}
 }
 const keepFraming=!!keepStage&&!!next.stage&&!wasAuthored&&!nextCamera&&(['x','y','width','height'] as const).every(key=>keepStage[key]===next.stage![key]);
 viewport.state.cameraRestoring=true;viewport.cancelFit();
 // The fit-relative zoom also depends on the first-draw framing basis, not just the declared stage.
 if(keepFraming&&keepFramingBox)rebuildFramingBoxes.set(next,{...keepFramingBox});
 live.physicsPanel?.clearPreview();
 pause();live.player?.dispose();live.assets?.dispose();live.assets=next;
 if(declaresCamera){live.sceneCameraBinding=nextCamera;live.sceneCameraTrack=null;}
 live.player=createInspectionPlayer(el('rig-root'),live.assets,undefined,{url:modelUrl,sha256});live.setupChestWorld=readSetupChest(live.player);live.stageModelHash=sha256;live.stageSource={url:modelUrl,prefix,hash:sha256};
 // A scratch build may hold another set of animations (a retarget adds one, #114): the picker lists what this build has.
 {const animations=select('animation-select');animations.replaceChildren(...live.assets.animations.map(item=>option(item.name,live.data.manifest.animations.find(a=>a.id===item.name)?.label??item.name)));animations.disabled=live.assets.animations.length===0;}
 try{const catalog=await loadPartModel(modelUrl,sha256,live.data.feedbackCatalog.slots??[],inputs.fetch);live.inspectionSourceState='ready';live.partModel=catalog.model;configureTurnPad(catalog.model);refreshAnimationInspection();live.weightsView?.refresh();live.meshEditor?.selectionChanged();live.parts?.register(toolSide(),catalog.entries,live.player,new PartThumbnails(pageRegionTable(catalog.model),live.assets.pageImages));}catch(error){live.inspectionSourceState='failed';live.partModel=null;refreshAnimationInspection();live.parts?.refuseCatalog(toolSide(),error);}
 configurePartSets(keepSet);
 // The same world before the first pose: a physics Apply resumes the wind (clock and pulse), the pending jolts, gravity and
 // whether the controls are engaged as they stood when Apply was pressed; then the seek re-poses under that world.
 if(world){wind.resume(world.wind);live.joltQueue=world.jolts.map(step=>({...step}));input('environment-applied').checked=world.applied;input('gravity').value=String(world.gravity);syncEnvironmentInputs();}
 if(environmentApplied())live.player.environment(environmentFor(wind.read(),gravityValue()));
 // #186: a model without the staged animation (Reset after a retarget, a rebuild without that clip) clears it, so the
 // rig pane and the transport name the setup pose drawn, not the removed clip.
 if(keptAnimation(keepAnimation,live.assets.animations.map(clip=>clip.name))){chooseAnimation(keepAnimation,{kind:'reload'});seek(keepTime,{kind:'reload'});}
 // #197: the picker was just refilled (which selects its first option), so it is cleared whenever no clip is kept — even
 // when none was staged — and nothing claims a clip the stage is not drawing.
 else{drawRig(()=>live.player!.draw());live.animation='';live.duration=0;live.time=0;select('animation-select').value='';renderTransport();renderCues();renderIdle();}
 if(environmentApplied())applyEnvironment();
 if(live.parts&&live.inspectionSourceState==='ready')live.parts.restoreSelection(keepPart);
 updateChestMapping();
 if(keepFraming){viewport.writeCamera('rig',keepRigCamera);viewport.writeCamera('reference',keepReferenceCamera);fitCamera();}
 else{viewport.state.cameraRestoring=cameraRestoring;viewport.requestFit();fitCamera();}
 // The preview (#104) drives the new player once its bone setups are read (an idle Apply cleared it first).
 live.stageDocumentSet=true;void loadModelDocument(modelUrl,sha256,inputs.fetch).then(loaded=>{if(loaded.ok&&live.stageModelHash===sha256)live.idlePanel?.model(boneSetup(loaded.document));});
 if(wasPlaying)void playPreview();
 }finally{viewport.state.cameraRestoring=cameraRestoring;live.stageCorrectionRebinding--;live.directionPanel?.refresh();}
}
/**
 * Mesh Apply and other landed stage changes clear a pending strip row through the shared rebuild client.
 */
function stageChanged(change:StageChange<NonNullable<typeof live.stripPending>>):void {updateDensityPending(readAppliedStage(),change,refreshDensityStrip);}

const rigEnvironmentCheck=bindStageEnvironmentCheck();
const pairEnvironmentChecks={a:bindStageEnvironmentCheck('a'),b:bindStageEnvironmentCheck('b')};

 return {
  chest:{chestRegions,chestCircles,chestMarkers,populateChestBones,updateChestMapping,renderChest,
   exportChest,rebindChestPart},
  environment:{environmentInputs,stepEnvironment,applyEnvironment,environmentPanel,renderEnvironment,
   clipDuration,checkAnimation,worldFor,clipMoved,feedbackSchedule,restoreEnvironment,feedbackEnvironment,
   enableEnvironment,refreshPhysics},
  builds:{loadRebuildStatus,showRebuildStatus,handoffRefresh,refreshApplied,renderDropNotices,
   rigStageJobState,rigStageJobs,stageJobs,renderAppliedBlocks,renderApplied,appliedStatus,applyRebuild,
   resetRebuild,applyRetarget},
  panels:{boneSetup,applyPhysics,runReadings,readingsContext,loadRequirements,runRequirements,checkBones,
   applyBones,applyCuts,applyCloth,resetClothBuild,resetCutsBuild,resetBonesBuild,applyRigFields,
   resetRigFieldsBuild,resetPhysicsBuild,applyIdle,resetIdleBuild},
  mesh:{meshSource,exportMesh,applyMeshDelta,applyMesh,resetMeshBuild,renderStrip,refreshDensityStrip,
   buildDensityStrip,closeDensityStrip,meshFolds},
 };
}
