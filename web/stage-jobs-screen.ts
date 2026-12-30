import {type PairSide} from './pair-transport.ts';
import {loadPartModel} from './part-selection.ts';
import {AnimationInspectionPanel} from './animation-inspection.ts';
import {PartThumbnails,pageRegionTable} from './part-thumbnails.ts';
import {loadModel,type BoneAdjust} from '@rig-c/play';
import {type OverlayCircle,type OverlayRegion} from './rig-overlays.ts';
import {bindDensityStripJobs} from './density-strip-panel.ts';
import {assertMeshPatch,countsText,meshApplyOutcome,meshPatchOps,triangleAgreement,type MeshEntry} from '../src/mesh-entry.ts';
import {chestOverlayPolygons,evaluateChestForm} from './chest-regions-tool.ts';
import {createChestPartBinding,populateChestBones as fillChestBones,renderChestForm,chestPartForNotice,chestCircles as readChestCircles,exportChest as exportChestFiles,chestMarkers as readChestMarkers} from './chest-editor.ts';
import {exportMesh as exportMeshFiles,meshEditSource} from './mesh-editor.ts';
import {readSetupPose} from './setup-pose.ts';
import {requestBonesCheck,type BonesCheckView} from './bones-panel.ts';
import {stageChanged as updateDensityPending,type StageChange,type RetargetJobView,writeRebuildDraft,stageApplyMeshDelta,stageApplyPatch,stageResetRebuild,stageUndoApply,stageApplyAnimation,stageLoadStripRow,stageResetAnimation,stageApplyRebuild,stageApplyRetarget,stageStripBack,type StageJobScreen,createHandoffRefresh,directJobUiSink,bindRequirementsCatalog,bindMeshFolds,bindPanelRebuilds,preparePanelPatch,appliedStatus as setAppliedStatus,inspectedCheckView as readInspectedCheck,renderApplied as renderAppliedPanel,renderAppliedBlocks as reconcileAppliedBlocks,retargetStage,type AppliedHistoryView,type UndoView,type AnyJobView,MESH_DELTA_APPLIED_SOURCE,chestStatusForPart,chestSeed,noContourReason,seedLandmarks,makePatch,runReadingsRequest,seedFields,type ConfigPatch,type PatchJobView,type RebuildRefusal,type RebuildStatusView} from './rebuild-client.ts';
import {type PoseMap} from './retarget-panel.ts';
import type {RetargetFlags} from '../src/retarget.ts';
import type {MeshEditDocument} from '../src/mesh-edit.ts';
import {cropWorldMapping} from '../src/chest-regions.ts';
import {renderInspectorDropNotices} from './inspector-blocks.ts';
import {keptAnimation} from '../src/animation-selection.ts';
import {environmentFor,loadModelDocument,environmentContext,environmentJson,type WindSnapshot} from '../src/environment.ts';
import {readoutRows,type InspectedCheckView} from '../src/physics-tuning.ts';
import {readingsContext as buildReadingsContext,type ReadingsJobView,type ReadingsRefusal} from './readings-panel.ts';
import {type ReadingsContext} from '../src/readings.ts';
import {createEnvironmentPanel,checkAnimation as selectCheckAnimation,windClockOnMove,resetWindClock,type ClipMove,bindEnvironmentCheck,scheduleContext,worldExport,type StageWorld,type WorldExport} from './environment-world.ts';
import {runRequirementsRequest,type RequirementsJobView,type RequirementsRefusal} from './requirements-panel.ts';
import type {RequirementsRequest} from '../src/requirements.ts';
import {patchRoute} from '../src/retune-route.ts';
import {refreshPhysicsRows,type PhysicsPanel} from './physics-panel.ts';
import {refreshIdleRows,type BoneSetup,type IdlePanel} from './idle-panel.ts';
import {type LocalChannel} from '../src/idle-tracks.ts';
import type {PatchOp} from '../src/config-patch.ts';
import type {RigScreenPorts} from './rig-screen-ports.ts';

type Ports=Pick<RigScreenPorts,
 'screenUrl'|'paired'|'editSide'|'pairPlayers'|'pairTransport'|'pairSidePrefix'|'toolSide'|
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
 stepWorldEnvironment,physicsPreview,message,api,showReference,renderTransport,renderReadingTicks,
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
function clipDuration(name:string):number{return live.assets?.animations.find(item=>item.name===name)?.duration??live.data.manifest.animations.find(item=>item.id===name)?.duration??0;}
function checkAnimation():string{return selectCheckAnimation(live.assets?.animations,()=>live.animation);}
let worldCache:{key:string;value:WorldExport|{error:string}}|null=null;
function worldFor(name:string):WorldExport|{error:string} {
 const key=JSON.stringify([wind.snapshot(),gravityValue(),environmentApplied(),name,clipDuration(name)]);
 if(worldCache?.key!==key)worldCache={key,value:worldExport(wind.snapshot(),gravityValue(),environmentApplied(),name,clipDuration(name))};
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
 if(!live.canManageApplied())return;
 try{live.appliedHistory=await api<AppliedHistoryView>('/api/rebuild/history');}catch{return;}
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
  triangles:part=>live.lastOverlay?.meshTriangles[part]??null,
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
 posed:(slot:string)=>{const frame=heldSceneCamera()?.pose??live.player?.posedFrame();const found=frame?.order.find(item=>item.slot===slot);return found?JSON.parse(JSON.stringify(found,(key,value)=>key==='bitmap'||key==='image'||key==='page'?undefined:value)):null;},
 ...(paired?{pickedSide:()=>live.editSide,pickSide:(side:PairSide)=>live.setEditSide(side),mode:pairModeForEditor}:{}),
 bone:(name:string,side?:PairSide)=>{const current=side&&paired?pairPlayers[side]:live.player;return current?JSON.parse(JSON.stringify(current.bone(name))):null;},
 /** Inspection only (#100): Edit Mesh's setup-space source (crop px per vertex, unrounded) and its drawn vertices as page client pixels. */
 meshEdit:()=>{
  const session=live.meshEditor?.session(),overlay=live.meshEditor?.overlay();if(!session||!overlay)return null;
  const s=session.source,project=rigProject(),view=el('rig-root').parentElement!.getBoundingClientRect();
  return {slot:s.slot,skin:s.skin,attachment:s.attachment,hash:s.hash,hull:s.hull,triangles:s.triangles.length/3,vertices:s.vertices,ops:session.ops(),
   drawn:overlay.vertices.map(v=>{const p=project(v.at.x,v.at.y);return {x:p.x+view.left,y:p.y+view.top,state:v.state};})};
 },
 /** Inspection only: a world point (y up) as page client pixels on the rig pane, the projection the overlays draw with. */
 screen:(x:number,y:number)=>{const p=rigProject()(x,y),pane=el('rig-root').parentElement!,view=pane.getBoundingClientRect(),authored=!!heldSceneCamera();return {x:p.x+view.left+(authored?pane.clientLeft:0),y:p.y+view.top+(authored?pane.clientTop:0)};},
 /**
  * Inspection only, a fixed schedule: pause, reopen the track at 0 and step it `round(t/dt)` times by `dt`. With `steps`
  * (`rigc-environment/1` steps: x right, y down) each step is set before the step that poses the first frame at or after
  * its `t`, the way `rigc render --environment` steps a build; without, the environment as it stands. The page's own
  * environment is put back afterwards; no jolt is replayed and the wind clock is untouched.
  */
 replay:(t:number,dt:number,steps:readonly {t:number;wind?:[number,number];gravity?:[number,number]}[]=[])=>{
  if(!live.player?.current||!(dt>0)||!(t>=0))return null;
  const at=(k:number)=>{for(const step of steps)if(Math.max(0,Math.ceil(step.t/dt-1e-9))===k)live.player!.environment({...(step.wind?{wind:step.wind}:{}),...(step.gravity?{gravity:step.gravity}:{})});};
  pause();if(steps.length)live.player.environment(null);at(0);live.player.seek(0);live.player.hold(false);live.player.resume();
  try{for(let k=1,n=Math.round(t/dt);k<=n;k++){at(k);live.player.frame(dt);}}finally{live.player.hold(true);live.player.pause();}
  drawRig(()=>drawPlayer(live.player!));live.time=live.player.time;renderTransport();
  const posedTime=live.player.time;if(steps.length){if(environmentApplied())live.player.environment(environmentFor(wind.read(),gravityValue()));else live.player.environment(null);}
  return posedTime;},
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
 mesh:{part:()=>live.meshPanel?.part()??null,select:(part:string)=>{live.meshPanel?.select(part);renderDropNotices();},entry:()=>live.meshPanel?.entry()??null,configEntry:()=>live.meshPanel?.configEntry()??null,set:(path:string[],value:import('../src/config-patch.ts').JsonValue|undefined)=>live.meshPanel?.set(path,value),setEntry:(entry:MeshEntry)=>live.meshPanel?.setEntry(entry),
  regions:()=>live.meshPanel?.regions.list()??[],addRegion:(region:import('../src/mesh-entry.ts').MeshRegion)=>live.meshPanel?.regions.add(region),moveRegion:(region:number,vertex:number,to:[number,number])=>live.meshPanel?.regions.move(region,vertex,to),drawRegions:(on:boolean)=>live.meshPanel?.regions.draw(on),placing:()=>live.meshPanel?.regions.placing()??null,
  precheck:()=>live.meshPanel?.precheck()??[],apply:()=>{const part=live.meshPanel?.part(),entry=live.meshPanel?.entry();return part&&entry?applyMesh(part,entry):Promise.resolve(null);},reset:()=>resetMeshBuild(),folds:()=>meshFolds(),
  overlayTriangles:(slot:string)=>live.lastOverlay?.meshTriangles[slot]??null,status:()=>el('mesh-status').textContent,counts:()=>[...screenDom.querySelectorAll('#mesh-counts code')].map(c=>c.textContent),readout:()=>[...screenDom.querySelectorAll('#mesh-readout code')].map(c=>c.textContent),pending:()=>input('mesh-pending').value,lastPatch:()=>lastMeshPatch?JSON.parse(JSON.stringify(lastMeshPatch)):null,
  /** #173: the density strip — build N values, the view, load a row as pending, back, close. */
  strip:{build:(values:number[])=>buildDensityStrip(values),view:()=>live.stripView?JSON.parse(JSON.stringify(live.stripView)):null,load:(i:number)=>stageLoadStripRow(stageJobs(), i),back:()=>stageStripBack(stageJobs()),close:()=>closeDensityStrip(),pending:()=>live.stripPending?{index:live.stripPending.index,candidate:live.stripPending.candidate}:null,
   applied:()=>live.appliedOnStage?JSON.parse(JSON.stringify(live.appliedOnStage)):null,stageHash:()=>live.stageModelHash}},
 /** #115: the Cuts block — its handles as client pixels (for a real-pointer drag), its ops, Apply and Reset. */
 cuts:{source:()=>live.cutsPanel?.source()??null,ops:()=>live.cutsPanel?.ops()??[],handles:()=>live.cutsPanel?.handles()??[],active:()=>live.cutsPanel?.active()??false,setActive:(on:boolean)=>live.cutsPanel?.setActive(on),
  setVertex:(cut:number,k:number,value:[number,number])=>live.cutsPanel?.setVertex(cut,k,value),setBox:(i:number,value:[number,number,number,number])=>live.cutsPanel?.setBox(i,value),setRange:(limb:string,k:number,value:[number,number]|null)=>live.cutsPanel?.setRange(limb,k,value),
  apply:()=>live.cutsPanel?.apply()??Promise.resolve(null),reset:()=>resetCutsBuild(),applied:()=>live.cutsPanel?.appliedItems()??[]},
 /** #111: the Cloth block — the selected tag, its form values, the pending ops, the link preview, Apply and Reset. */
 cloth:{tag:()=>live.clothPanel?.tag()??'',select:(tag:string)=>live.clothPanel?.select(tag),values:(tag?:string)=>live.clothPanel?.values(tag)??{},set:(key:string,text:string,tag?:string)=>live.clothPanel?.set(key,text,tag),declare:(on:boolean,tag?:string)=>live.clothPanel?.declare(on,tag),
  ops:()=>live.clothPanel?.ops()??[],links:()=>live.clothPanel?.links()??null,active:()=>live.clothPanel?.active()??false,setActive:(on:boolean)=>live.clothPanel?.setActive(on),apply:()=>live.clothPanel?.apply()??Promise.resolve(null),reset:()=>resetClothBuild(),applied:()=>live.clothPanel?.appliedItems()??[],status:()=>el('cloth-status').textContent,readout:()=>[...screenDom.querySelectorAll('#cloth-readout code')].map(c=>c.textContent)},
 bones:{anchors:()=>live.bonesPanel?.anchors()??[],edits:()=>live.bonesPanel?.edits()??[],set:(path:string,value:[number,number])=>live.bonesPanel?.set(path,value),select:(name:string|null)=>live.bonesPanel?.select(name),
  active:()=>live.bonesPanel?.active()??false,setActive:(on:boolean)=>live.bonesPanel?.setActive(on),handles:()=>live.bonesPanel?.handles()??[],check:()=>live.bonesPanel?.check()??Promise.resolve(null),
  apply:()=>applyBones((live.bonesPanel?.edits()??[]).map(e=>({op:'replace' as const,path:e.path,value:[...e.value],name:e.name}))),reset:()=>resetBonesBuild(),
  status:()=>el('bones-status').textContent,lines:()=>[...screenDom.querySelectorAll('#bones-lint code, #bones-lint summary')].map(c=>c.textContent),compare:()=>[...screenDom.querySelectorAll('#bones-compare code')].map(c=>c.textContent),pending:()=>input('bones-pending').value},
 /** Rig fields (#110): the block's source, edits and ops, each field's setter, the dial, the stage handles, Apply and Reset. */
 fields:{source:()=>live.rigFieldsPanel?.source()??null,edits:()=>live.rigFieldsPanel?.edits()??[],ops:()=>live.rigFieldsPanel?.ops()??[],
  region:(part:string,bone:string)=>live.rigFieldsPanel?.region(part,bone),still:(part:string,entry:{row:number;bone:string}|null)=>live.rigFieldsPanel?.still(part,entry),stop:(index:number,bounds:{inward?:number;outward?:number})=>live.rigFieldsPanel?.stop(index,bounds),
  inherit:(index:number,mode:string|null,link?:string)=>live.rigFieldsPanel?.inherit(index,mode,link),turn:(target:{pivot:number}|{part:string;depth:number})=>live.rigFieldsPanel?.turn(target),
  select:(kind:'part'|'still'|'stop'|'bone',value:string|number|null)=>live.rigFieldsPanel?.select(kind,value),setDial:(x:number)=>live.rigFieldsPanel?.setDial(x),dial:()=>live.rigFieldsPanel?.dialState()??null,handles:()=>live.rigFieldsPanel?.handles()??[],
  apply:()=>applyRigFields(live.rigFieldsPanel?.ops()??[]),reset:()=>resetRigFieldsBuild(),status:()=>el('rig-fields-status').textContent,readout:()=>[...screenDom.querySelectorAll('#rig-fields-readout code')].map(c=>c.textContent),pending:()=>input('rig-fields-pending').value},
 /** Retarget (#114): the editor's map and flags, Apply (through the panel's own pre-check) and the listed lines shown. */
 retarget:{map:()=>live.retargetPanel?.map()??null,setMap:(map:PoseMap)=>live.retargetPanel?.setMap(map),include:(chain:string,on:boolean)=>live.retargetPanel?.include(chain,on),pick:(chain:string,index:number,bone:string)=>live.retargetPanel?.pick(chain,index,bone),flags:()=>live.retargetPanel?.flags()??null,setFlags:(flags:Partial<RetargetFlags>)=>live.retargetPanel?.setFlags(flags),apply:()=>{const button=screenDom.getElementById('retarget-apply') as HTMLButtonElement|null;button?.click();},status:()=>el('retarget-status').textContent,lines:()=>live.retargetPanel?.shownLines()??[],refusals:()=>[...screenDom.querySelectorAll('#retarget-refusals code')].map(c=>c.textContent)},
 /** Keyed animation editor (#235): the single pending op list, dopesheet/inspector actions, preview state, Apply and Reset. */
 animation:{
  ops:()=>live.animationPanel?.ops()??[],
  unappliedOps:()=>live.animationPanel?.unappliedOps()??[],
  hasPreview:()=>live.animationPanel?.hasUnappliedPreview()??false,
  source:()=>live.animationPanel?.sourceInfo()??null,
  setSourceLoading:()=>live.animationPanel?.setSourceLoading(),
  setSource:(source:Parameters<AnimationInspectionPanel['loadSource']>[0],fallbackReason?:string|null)=>live.animationPanel?.loadSource(source,fallbackReason),
  gate:()=>live.animationPanel?.gateInfo()??null,
  tracks:()=>live.animationPanel?.tracksInfo()??[],
  selectedKey:()=>live.animationPanel?.selectedKeyInfo()??null,
  selectedKeys:()=>live.animationPanel?.selectedKeysInfo()??[],
  selectKey:(track:number,key:number)=>live.animationPanel?.selectKey(track,key)??false,
  selectKeys:(selections:ReadonlyArray<{track:number;key:number}>)=>live.animationPanel?.selectKeys(selections)??false,
  toggleKeySelection:(track:number,key:number)=>live.animationPanel?.toggleKeySelection(track,key)??false,
  deleteSelection:()=>live.animationPanel?.deleteSelection()??{ok:false,error:'ANIMATION_PANEL_UNAVAILABLE'},
  stagePoseMode:()=>live.animationPanel?.stagePoseMode()??'rotate',
  setStagePoseMode:(mode:'rotate'|'translate')=>live.animationPanel?.setStagePoseMode(mode),
  poseBone:(boneName:string,arg2:'rotate'|'translate'|number,arg3:number,arg4:number|'rotate'|'translate')=>{const mode=typeof arg2==='string'?arg2:(arg4 as 'rotate'|'translate');const clientX=typeof arg2==='number'?arg2:arg3;const clientY=typeof arg2==='number'?arg3:(arg4 as number);return live.animationPanel?.poseBoneOnStage(boneName,mode,clientX,clientY)??{ok:false,error:'ANIMATION_PANEL_UNAVAILABLE'};},
  overlaid:()=>live.animationPanel?.overlaidInspection()??null,
  boneWorld:(boneName:string)=>live.animationPanel?.boneWorldMatrix(boneName)??null,
  setKeyTime:(track:number,key:number,t:number)=>live.animationPanel?.setKeyTime(track,key,t)??{ok:false,error:'ANIMATION_PANEL_UNAVAILABLE'},
  setKeyValue:(track:number,key:number,channel:number|undefined,value:number|readonly number[])=>live.animationPanel?.setKeyValue(track,key,channel,value)??{ok:false,error:'ANIMATION_PANEL_UNAVAILABLE'},
  setKeyCurve:(track:number,key:number,curve:readonly number[]|'stepped'|null)=>live.animationPanel?.setKeyCurve(track,key,curve)??{ok:false,error:'ANIMATION_PANEL_UNAVAILABLE'},
  setKeyEase:(track:number,key:number,ease:string|null)=>live.animationPanel?.setKeyEase(track,key,ease)??{ok:false,error:'ANIMATION_PANEL_UNAVAILABLE'},
  insertKey:(track:number,t:number,value?:readonly number[])=>live.animationPanel?.insertKey(track,t,value)??{ok:false,error:'ANIMATION_PANEL_UNAVAILABLE'},
  deleteKey:(track:number,key:number)=>live.animationPanel?.deleteKey(track,key)??{ok:false,error:'ANIMATION_PANEL_UNAVAILABLE'},
  moveSelection:(selections:ReadonlyArray<{track:number;key:number}>,deltaTime:number)=>live.animationPanel?.moveSelection(selections,deltaTime)??{ok:false,error:'ANIMATION_PANEL_UNAVAILABLE'},
  undoOp:()=>live.animationPanel?.undoOp()??false,
  clearPending:()=>live.animationPanel?.clearPending(),
  zoom:()=>live.animationPanel?.zoomLevel()??1,
  setZoom:(z:number)=>live.animationPanel?.setZoom(z),
  apply:()=>stageApplyAnimation(stageJobs(),live.animationPanel?.ops()??[]),
  reset:()=>stageResetAnimation(stageJobs()),
  status:()=>screenDom.querySelector('[data-animation-editor-status]')?.textContent??'',
 },
 stage:(side?:PairSide)=>{
  const bound=side&&paired?live.readSideJobState(side):rigStageJobState,rig=side&&paired?pairPlayers[side]:live.player;
  return {modelHash:bound.stageModelHash,inspectedHash:bound.inspectedModel?.sha256??null,
   applied:bound.appliedOnStage?structuredClone(bound.appliedOnStage):null,animation:rig?.current??live.animation,
   time:rig?.time??live.time,playing:live.pairTransport?.playing??live.playing,busy:live.rebuildBusy};
 },
};
const panelRebuilds=bindPanelRebuilds({
 bones:()=>live.bonesPanel,cloth:()=>live.clothPanel,cuts:()=>live.cutsPanel,idle:()=>live.idlePanel,
 mesh:()=>live.meshPanel,physics:()=>live.physicsPanel,'rig-fields':()=>live.rigFieldsPanel,
},{
 origin:()=>paired?live.editSide:undefined,sink:origin=>origin?pairSinks[origin]:directJobUiSink,
 status:origin=>origin?live.readSideJobState(origin).rebuildStatus:live.rebuildStatus,
 loadStatus:origin=>origin?live.loadPairRebuildStatus(origin):loadRebuildStatus(),
 stageWorld,canReset:(origin,key)=>{const side=origin?live.readSideJobState(origin):rigStageJobState;return !!side.appliedOnStage||(key==='mesh'&&!!side.stripPending);},
 apply:(origin,patch,world)=>stageApplyPatch(stageJobs(origin),patch,world,origin?pairSinks[origin]:undefined),
 reset:(origin,world)=>stageResetRebuild(stageJobs(origin),world,origin?pairSinks[origin]:undefined),
 before:origin=>origin?live.readSideJobState(origin).stageCheck:live.stageCheck,
 inspected:origin=>origin?readInspectedCheck(live.readSideJobState(origin).rebuildStatus):inspectedCheckView(),follow:(origin,show)=>followInspectedCheck(show,origin),
 redraw:()=>redrawOverlay(true),
 progress:(_origin,key,patch,status,keys)=>{
  const {ops,producer}=patch;
  if(key==='cuts')return `Applying ${ops.length} op(s) with ${producer.name} ${producer.version}: build (assemble → rig → check), compile… (a full build takes minutes)`;
  if(key==='cloth'){
   const route=status?.cloth?.route==='build'?'build (assemble → rig → check)':'rig --config, check';
   return `Applying ${ops.length} op(s) with ${producer.name} ${producer.version}: propose --cloth --write-config, then ${route}, compile…`;
  }
  if(key==='idle')return `Applying ${ops.length} op(s) with ${producer.name} ${producer.version}: ${patchRoute(ops,producer.version)} --config${keys?` --idle-keys ${keys}`:''}, compile, check…`;
  return `Applying ${ops.length} op(s) with ${producer.name} ${producer.version}: ${patchRoute(ops,producer.version)} --config, compile, check…`;
 },
});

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
/**
 * Readings (#108): the pickers' readings of the drawn animation go to `POST /api/readings`, which runs `rigc render`
 * once per reading on the inspected build and on the latest scratch build; the finished job's frames become ticks and
 * its worst frames lines. The Environment block's wind and gravity go along only while its controls are applied.
 */
async function runReadings(override?:{readings:import('../src/readings.ts').ReadingRequest[]}):Promise<ReadingsJobView|ReadingsRefusal|null> {
 if(!live.readingsPanel||live.readingsBusy)return null;
 const origin=paired?live.editSide:null,ui=origin?pairSinks[origin]:directJobUiSink;
 const status=(text:string,error:boolean)=>ui.outcome('readings',()=>live.readingsPanel?.status(text,error),()=>live.readingsPanel?.status('',false));
 const progress=(text:string)=>ui.transient('readings',()=>live.readingsPanel?.status(text,false),()=>live.readingsPanel?.status('',false));
 const busy=(value:boolean)=>ui.projectBusy('readings',value,next=>live.readingsPanel?.busy(next));
 const chosen=override??live.readingsPanel.requests();
 if('error' in chosen){live.readingsPanel.status(chosen.error,true);return {status:'refused',error:chosen.error};}
 if(!live.animation){live.readingsPanel.status('READINGS_NO_ANIMATION: no animation is drawn',true);return null;}
 // #112: with "Use for readings" on, the exported schedule of the drawn clip goes in place of the standing world.
 let environment:ReturnType<typeof environmentFor>|WorldExport['schedule']|null=live.player&&environmentApplied()?environmentFor(wind.read(),gravityValue()):null;
 if(environment&&useWorld()){const world=worldFor(live.animation);if('error' in world){live.readingsPanel.status(world.error,true);return {status:'refused',error:world.error};}environment=world.schedule;}
 const body={animation:live.animation,readings:chosen.readings,environment};
 live.readingsBusy=true;busy(true);progress(`Running ${chosen.readings.length} reading(s) of ${live.animation} with rigc render…`);
 const started=performance.now();
 try{
  const job=await runReadingsRequest(body,{api,path:origin?pairSidePrefix(origin)+'/readings':'/api/readings',onError:text=>status(text,true),onProgress:job=>{
   const done=job.runs.reduce((n,r)=>n+r.results.length,0),total=job.runs.length*job.request.readings.length;
   progress(`Running readings of ${live.animation}: ${done} of ${total} done…`);
  }});
  if(job.status!=='done')return job;
  if(origin&&live.editSide!==origin)live.sideBuilds[origin]!.readingsJob=job;
  else {live.readingsJob=job;live.readingsPanel.lines(job);renderReadingTicks(true);}
  const ticks=job.runs.map(r=>`${r.build} ${r.results.reduce((n,x)=>n+x.frames.length,0)} tick(s)`).join(' · ');
  const refused=job.runs.flatMap(r=>r.results).find(r=>r.status!=='read');
  const scheduled=job.request.environment&&'spec' in job.request.environment?job.request.environment:null;
  const env=job.environment.requested?(job.environment.passed?(scheduled?` · the exported schedule (${scheduled.steps.length} step(s)) passed as --environment`:' · wind and gravity passed as --environment'):' · this rigc has no --environment; the environment was not passed'):'';
  status(`${refused?`${refused.refusal} · `:''}Readings of ${job.request.animation}: ${ticks}${job.runs.length<2?' · no scratch build yet (Apply builds one)':''}${env} · ${((performance.now()-started)/1000).toFixed(1)} s`,!!refused);
  return job;
 }catch(error){status(`READINGS_FAILED: ${errorText(error)}`,true);return null;}
 finally{live.readingsBusy=false;busy(false);}
}
function readingsContext():ReadingsContext|null {return buildReadingsContext(live.readingsJob);}
/** Requirements (#113): what the handoff's rig spec offers the panel, or why nothing does. */
const loadRigRequirements=bindRequirementsCatalog({root:screenDom,api,path:'/api/requirements',ui:directJobUiSink,panel:()=>live.requirementsPanel});
function loadRequirements(){return paired?live.pairRequirements[live.editSide]():loadRigRequirements();}
function runRequirements(body:RequirementsRequest):Promise<RequirementsJobView|RequirementsRefusal|null> {
 const side=paired?live.editSide:null;
 return runRequirementsRequest(body,{api,path:side?pairSidePrefix(side)+'/requirements':'/api/requirements',
  refresh:side?live.pairRequirements[side]:loadRigRequirements});

}
async function checkBones(ops:PatchOp[]):Promise<BonesCheckView> {
 const side=paired?live.editSide:null;
 const status=live.rebuildStatus??await loadRebuildStatus();
 if(side&&live.editSide!==side)throw new Error('CONTROL_SUPERSEDED');
 return requestBonesCheck(ops,status,{api,path:side?pairSidePrefix(side)+'/bones-check':'/api/bones-check'});
}
/**
 * Bones Apply (#109): the pending ops become one config patch (`rig`, then check) against the handoff config — a
 * whole-rig op, so the server refuses it (`EDIT_BASELINE_MISMATCH`) unless the baseline reproduced the inspected rig.
 * On a build the re-weighted rig reloads in place (the Weights view reads the revision); a refusal is shown verbatim.
 */
const applyBones=panelRebuilds.apply.bind(null,'bones');
/**
 * Cuts Apply (#115): the pending cut / patch / range / joint ops become one `rig` patch, which the server runs as
 * `rig-parts build` (assemble → rig → check) from the handoff's painting and runs; the scratch build reloads in place
 * and the panel shows the refusals, the recomposite, the seam pairs and the build's wall clock.
 */
const applyCuts=panelRebuilds.apply.bind(null,'cuts');
/**
 * Cloth Apply (#111): the pending recipe ops become one `rig` patch, which the server runs as `rig-parts propose --cloth
 * --write-config` and then builds the written config; the scratch build reloads in place under the stage's world.
 */
const applyCloth=panelRebuilds.apply.bind(null,'cloth');
/** Cloth Reset: the inspected build back on the stage (same world), and no pending op. */
const resetClothBuild=panelRebuilds.reset.bind(null,'cloth');
/** Cuts Reset: the inspected build back on the stage (same world), and no pending op. */
const resetCutsBuild=panelRebuilds.reset.bind(null,'cuts');
/** Bones Reset: the inspected build back on the stage (same world), and no pending op. */
const resetBonesBuild=panelRebuilds.reset.bind(null,'bones');
/**
 * Rig fields Apply (#110): the pending ops (in the block's scope, `RIG_FIELDS_OP_OUT_OF_SCOPE` otherwise) become one
 * config patch (`rig`, then check) against the handoff config — a whole-rig op behind the baseline guard (`/stops`,
 * `/bones`, `/regions`, `/turn` and the blink still are outside retune's scope, #136). On a build the revision reloads in place and the readout shows BLINK_NO_HOLE and FEET_STAY_LEVEL
 * before and after; a refusal shows the producer's line verbatim and leaves the stage as it was.
 */
const applyRigFields=panelRebuilds.apply.bind(null,'rig-fields');
/** Rig fields Reset: the dial off, no pending op, and the inspected build back under the same world. */
const resetRigFieldsBuild=panelRebuilds.reset.bind(null,'rig-fields');
/** Physics Reset: the inspected build back under the same world, and no pending op. */
const resetPhysicsBuild=panelRebuilds.reset.bind(null,'physics');
/**
 * Idle tracks Apply (#104): the pending ops become one config patch (`rig --idle-keys <the inspected rig's keys>`, no
 * flag when they could not be read, then check) against the handoff config. The preview was cleared when Apply was pressed; on a built job the scratch build
 * reloads under the same world and its built idle plays, and the readout shows CHAIN_LAG, TIP_OVER_ROOT, BREATH_VISIBLE
 * and the loop line before and after. A refusal shows the producer's line verbatim and leaves the stage as it was.
 */
const applyIdle=panelRebuilds.apply.bind(null,'idle');
/** Idle Reset: the preview cleared, no pending op, and the inspected build back under the same world. */
const resetIdleBuild=panelRebuilds.reset.bind(null,'idle');
/**
 * Inspection only (#104 bar 1): pause, reopen the track at 0 and step it `n` times by `dt`, reading `bone`'s locals on
 * every pose after the timelines and the preview's adjust (when one is set) — what the pose holds before constraints.
 */
function sampleLocals(bone:string,dt:number,n:number):{t:number;rotation:number;x:number;y:number;scaleX:number;scaleY:number;shearX:number;shearY:number}[]|null {
 if(!live.player?.current||!(dt>0)||!Number.isInteger(n)||n<0)return null;
 const p=live.player,inner=p.adjust,rows=new Map<number,{t:number;rotation:number;x:number;y:number;scaleX:number;scaleY:number;shearX:number;shearY:number}>();
 let recording=false;
 const read:BoneAdjust=(bones,ctx)=>{inner?.(bones,ctx);if(!recording)return;const l=bones.bone(bone);rows.set(ctx.trackTime??0,{t:ctx.trackTime??0,rotation:l.rotation,x:l.x,y:l.y,scaleX:l.scaleX,scaleY:l.scaleY,shearX:l.shearX,shearY:l.shearY});};
 pause();p.adjust=read;
 try{p.seek(0);recording=true;p.repose();p.hold(false);p.resume();for(let k=1;k<=n;k++)p.frame(dt);}
 finally{recording=false;p.hold(true);p.pause();p.adjust=inner;drawRig(()=>drawPlayer(p));live.time=p.time;renderTransport();}
 return [...rows.values()].sort((a,b)=>a.t-b.t);
}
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
 * Mesh Apply (#106): the pending `meshes.<part>` entry becomes one config patch — `replace /meshes/<part>` and nothing
 * else (bar 3) — run by `remesh --part <part>` through the patch runner (compile, check). On a build the revision
 * reloads with the mesh edges on, and the panel shows remesh.json's counts, the revision model's and the overlay's
 * triangle counts (bar 1) and TEXTURE_STRETCH before and after. A refusal leaves the stage and the pending entry as
 * they were and shows the producer's line verbatim (bar 2).
 */
let lastMeshPatch:ConfigPatch|null=null;
async function applyMesh(part:string,entry:MeshEntry):Promise<PatchJobView|RebuildRefusal|null> {
 const origin=paired?live.editSide:null,ui=origin?pairSinks[origin]:directJobUiSink;
 const projectBusy=(value:boolean)=>ui.projectBusy('mesh',value,next=>live.meshPanel?.busy(next));
 const status=live.rebuildStatus??await loadRebuildStatus();
 if(origin&&live.editSide!==origin)return null;
 const problems=live.meshPanel?.precheck()??[];
 if(problems.length){live.meshPanel?.status(`${problems[0]} (review pre-check; nothing sent)`,true);return null;}
 const patch=status?makePatch(status,meshPatchOps(part,entry),{cmd:'remesh',args:['--part',part]}):null;
 if(!patch){live.meshPanel?.status(status?.reason??'REBUILD_STATUS_UNAVAILABLE',true);return null;}
 try{assertMeshPatch(patch,part);}catch(error){live.meshPanel?.status(errorText(error),true);return null;}
 lastMeshPatch=patch;
 const world=stageWorld(),before=live.stageCheck;
 projectBusy(true);live.meshPanel?.status(`Applying meshes.${part} with ${patch.producer.name} ${patch.producer.version}: remesh --mesh, compile, check…`,false);
 try{
  const result=await applyPatch(patch,world);
  const outcome=meshApplyOutcome(result as Parameters<typeof meshApplyOutcome>[0]);
  ui.outcome('mesh',()=>live.meshPanel?.status(outcome.text,outcome.error),()=>live.meshPanel?.status('',false));
  if(origin&&live.editSide!==origin)return result;
  if('id' in result&&result.status==='built'){
   // #173 / #183: the pending strip row (if any) was cleared by applyPatch's landing, as after every Apply.
   // The new triangulation is drawn: the mesh edges go on and the overlay captures the reloaded pose.
   if(!layers.mesh){layers.mesh=true;input('layer-mesh').checked=true;}
   if(live.player)drawRig(()=>drawPlayer(live.player!));redrawOverlay(true);
   const counts=result.remesh??null,overlay=live.lastOverlay?.meshTriangles[part]??null,agree=triangleAgreement(counts,counts?.modelTriangles??null,overlay);
   live.meshPanel?.counts([
    ...(counts?[{label:'BEFORE',text:`${counts.part} ${countsText(counts.before)} (remesh.json)`},{label:'AFTER',text:`${counts.part} ${countsText(counts.after)} (remesh.json)`}]:[]),
    {label:agree.ok?'AGREE':'DIFFER',text:agree.line,error:!agree.ok},
   ]);
   const after={lines:[...result.lines],check:result.check};
   const show=()=>live.meshPanel?.readout(readoutRows(before,before?null:inspectedCheckView(),after,['TEXTURE_STRETCH']));
   show();if(!before)void followInspectedCheck(show);
  }
  return result;
 }finally{projectBusy(false);}
}
/** Mesh Reset: the inspected build back on the stage (same world); the panel already holds the config's entry again. */
const resetMeshBuild=panelRebuilds.reset.bind(null,'mesh');
/**
 * #173 · Density strip. Build: one Mesh-panel patch per value (the pending entry with its density field at that value),
 * sent together to `POST /api/density-strip` and polled until every candidate settles. Load: a built row's revision on
 * the stage as pending — the applied record, the undo stack and the feedback context's applied state are left alone
 * (the context reads null while a pending row is on the stage: nothing applied is on it), and Undo is unavailable until
 * Back returns the stage to what it showed or an Apply lands (the Mesh panel's reuses the row's build; any Apply, Reset or Undo clears the pending row, #183). Close removes
 * the strip's scratch.
 */
function stageChanged(change:StageChange<NonNullable<typeof live.stripPending>>):void {updateDensityPending(readAppliedStage(),change,refreshDensityStrip);}
const densityLine=(text:string,error=false)=>{live.densityStrip?.status(text,error);if(error)message(text,true);};
const renderStrip=()=>live.densityStrip?.show(live.stripView,live.stripPending&&live.stripView?.id===live.stripPending.id?live.stripPending.index:null,live.densityBusy||live.rebuildBusy||!!live.readOnly);
function bindStageDensityStrip(side?:PairSide){
 const state=()=>side?live.readSideJobState(side):rigStageJobState;
 const ui=side?pairSinks[side]:directJobUiSink;
 return bindDensityStripJobs({
 api,path:side?pairSidePrefix(side)+'/density-strip':'/api/density-strip',ui,view:()=>state().stripView,
 save:next=>{if(!side||side===live.editSide)live.stripView=next;else if(live.sideBuilds[side])live.sideBuilds[side]!.stripView=next;},
 render:renderStrip,busy:()=>live.densityBusy,setBusy:value=>{live.densityBusy=value;},pendingId:()=>state().stripPending?.id,
 back:()=>stageStripBack(stageJobs(side),ui),panel:()=>live.densityStrip,
 footer:text=>message(text,true),clearFooter:side?()=>message('Inspecting both rigs at the actual reference video time.'):undefined,readOnly:()=>live.readOnly,
 status:()=>state().rebuildStatus,loadStatus:()=>side?live.loadPairRebuildStatus(side):loadRebuildStatus(),mesh:()=>live.meshPanel,
 selected:side?()=>live.editSide===side:undefined,
 initial:(part,values)=>`Building a strip of ${values.length} on ${part}: ${values.join(', ')} — remesh, compile and remesh's own check per value…`,
 summary:(view,passing)=>`Strip of ${view.rows.length} on ${view.part} settled in ${((view.wallMs??0)/1000).toFixed(1)} s (at most ${view.concurrency} at once): ${passing} passing, ${view.rows.length-passing} refused or failing. Labels only — nothing is applied; Load puts a row on the stage as pending.`,
 });
}
function refreshDensityStrip(side?:PairSide){return (paired?pairDensityStrips[side??live.editSide]:rigDensityStrip).refresh();}
function buildDensityStrip(values:number[]){return (paired?pairDensityStrips[live.editSide]:rigDensityStrip).build(values);}
function closeDensityStrip(){return (paired?pairDensityStrips[live.editSide]:rigDensityStrip).close();}
const rigMeshFolds=bindMeshFolds(directJobUiSink,()=>live.animation||'(no animation)',runReadings,()=>live.meshPanel);
function meshFolds(){return (paired?live.pairFolds[live.editSide]:rigMeshFolds)();}

const rigEnvironmentCheck=bindStageEnvironmentCheck(),rigDensityStrip=bindStageDensityStrip();
const pairEnvironmentChecks={a:bindStageEnvironmentCheck('a'),b:bindStageEnvironmentCheck('b')};
const pairDensityStrips={a:bindStageDensityStrip('a'),b:bindStageDensityStrip('b')};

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
