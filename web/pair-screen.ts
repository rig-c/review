import {cameraSignature} from './camera-view.ts';
import type {CompareResponse,CompareSide} from '../src/compare.ts';
import type {CompareSession} from '../src/compare-session.ts';
import {bindPairTransport,type PairSide} from './pair-transport.ts';
import {bindPairReview} from './pair-review.ts';
import {compareSeekStep,type CompareTrace} from '../src/compare-playhead.ts';
import {bindStageComments,pairCommentRows,stageCommentElements} from './stage-comments.ts';
import {sharedTurnDials} from '../src/turn-pad.ts';
import {bindTurnPad,type TurnPad} from './turn-pad.ts';
import {PartExplorer,loadPartModel} from './part-selection.ts';
import {AnimationInspectionPanel} from './animation-inspection.ts';
import {PartThumbnails,pageRegionTable} from './part-thumbnails.ts';
import {CanvasRenderer,loadModel,RigPlayer,type BoneAdjust,type ModelAssets} from '@rig-c/play';
import {movePairHandles as presentMovePairHandles,bindPairFocus as presentBindPairFocus,renderOrderedLayout as presentRenderOrderedLayout,pairPaneLabels as presentPairPaneLabels} from './viewport-pair.ts';
import {rendererStatus} from './renderer-status.ts';
import {panelMake,bindAppearance} from './view-controls.ts';
import {RigOverlays} from './rig-overlays.ts';
import {type MeshPanel} from './mesh-panel.ts';
import {type ChestEditor} from './chest-editor.ts';
import {type MeshEditor} from './mesh-editor.ts';
import {type WeightsView} from './weights-view.ts';
import {type BonesPanel} from './bones-panel.ts';
import {type CutsPanel} from './cuts-panel.ts';
import {type ClothPanel} from './cloth-panel.ts';
import {stageChanged as updateDensityPending,writeRebuildDraft,stageResetRebuild,type StageJobScreen,createHandoffRefresh,createJobUiState,bindRequirementsCatalog,bindMeshFolds,type AppliedHistoryView,type AnyJobView,type RebuildStatusView} from './rebuild-client.ts';
import {type RetargetPanel} from './retarget-panel.ts';
import {selectedInspector,type WorkspaceUI} from './workspace-ui.ts';
import {sourceTextContent,t} from './i18n.ts';
import {activeBlocksUI,restoreActiveBlocksUI,type InspectorBlocks} from './inspector-blocks.ts';
import {connectControl} from './control.ts';
import {readOnlyReason,type InstanceAccess} from './instance-access.ts';
import {controlComparison,type ControlCommand,type ControlInspection} from '../src/control.ts';
import {parseBookmark,connectInspectionPersistence,restoredZoom,restoreTransaction,captureInputs,restoreInputs,type InspectionBookmark,type InspectionBinding,type PersistenceConnection} from './inspection-persistence.ts';
import {type StageClock} from '../src/frame-clock.ts';
import {feedbackLastFrame} from '../src/feedback-validation.ts';
import {createWindModel,environmentFor,loadModelDocument} from '../src/environment.ts';
import {type ReadingsJobView,type ReadingsPanel} from './readings-panel.ts';
import {type ClipMove,type StageWorld,type WorldExport} from './environment-world.ts';
import {type RequirementsPanel} from './requirements-panel.ts';
import {type PhysicsPanel} from './physics-panel.ts';
import {type BoneSetup,type IdlePanel} from './idle-panel.ts';
import {composeStageAdjust} from './preview.ts';
import {type RigFieldsPanel} from './rig-fields-panel.ts';
import {type RigStageContext} from './rig-stage-context.ts';

function pairSideData(side:CompareSide) {
 return {...side,capabilities:{playback:true,modeling:false,motion:false,feedback:true,audio:false} as const};
}

type PairContext=StageJobScreen['state'] & {
 readoutStage:StageJobScreen['state']['appliedOnStage'];
 partModel:unknown;
 inspectionSourceState:"ready" | "pending" | "failed";
 setupChestWorld:{ x: number; y: number; } | null;
 inspectedDocument:unknown;
 inspectedDocumentReason:string | null;
 stageDocumentSet:boolean;
 chestFormPart:string | null;
 readingsJob:ReadingsJobView | null;
 stageClock:StageClock | null;
 pairSinks:Record<PairSide,ReturnType<PairContext['pairJobsUI']['sink']>>;
 pairData:CompareResponse | null;
 runReadings:Parameters<typeof bindMeshFolds>[2];
 readonly meshPanel:MeshPanel | null;
 api:<T>(path: string, init?: RequestInit) => Promise<T>;
 pairSidePrefix:(side: PairSide) => string;
 readonly requirementsPanel:RequirementsPanel | null;
 handoffRefresh:ReturnType<typeof createHandoffRefresh>;
 editSide:PairSide;
 rigStageJobState:StageJobScreen['state'];
 showRebuildStatus:(rebuildStatus: RebuildStatusView) => void;
 readonly chestEditor:ChestEditor | null;
 readonly animationPanel:AnimationInspectionPanel | null;
 rebuildBusy:boolean;
 pairRebuildOwner:PairSide | null;
 renderApplied:() => void;
 comments:ReturnType<typeof bindStageComments>|null;
 rigStageJobs:StageJobScreen;
 stageWorld:() => StageWorld;
 useWorld:() => boolean;
 worldFor:(name: string) => WorldExport | { error: string; };
 checkAnimation:() => string;
 readonly access:InstanceAccess;
 screenUrl:URL;
 refreshDensityStrip:(side?: PairSide) => Promise<void>;
 readonly retargetPanel:RetargetPanel | null;
 appliedStatus:(text: string, error?: boolean) => void;
 renderAppliedBlocks:(restoredJob?: AnyJobView | null) => void;
 readonly cutsPanel:CutsPanel | null;
 readonly clothPanel:ClothPanel | null;
 stage:RigStageContext;
 parts:PartExplorer | null;
 readOnly:string | null;
 switchingSide:boolean;
 pairJobsUI:ReturnType<typeof createJobUiState>;
 player:RigPlayer | null;
 readonly physicsPanel:PhysicsPanel | null;
 editRevision:number;
 setData:(value:ReturnType<typeof pairSideData>)=>void;
 assets:ModelAssets | null;
 overlays:RigOverlays | null;
 viewport:RigStageContext['viewport'];
 idleAdjust:BoneAdjust | null;
 dialAdjust:BoneAdjust | null;
 animAdjust:BoneAdjust | null;
 turnAdjust:BoneAdjust | null;
 inputRoot:Document|HTMLElement;
 populateChestBones:() => void;
 refreshPhysics:() => void;
 refreshAnimationInspection:() => void;
 readonly meshEditor:MeshEditor | null;
 readonly weightsView:WeightsView | null;
 updateChestMapping:() => void;
 readonly bonesPanel:BonesPanel | null;
 readonly idlePanel:IdlePanel | null;
 readonly rigFieldsPanel:RigFieldsPanel | null;
 readonly readingsPanel:ReadingsPanel | null;
 renderReadingTicks:(force?: boolean) => void;
 loadRequirements:() => Promise<void>;
 renderStrip:() => void | undefined;
 pairTransport:ReturnType<typeof bindPairTransport>|null;
 time:number;
 applyEnvironment:() => void;
 setAdjust:(reposeHeld?: boolean) => void;
 environmentApplied:() => boolean;
 persistence:PersistenceConnection | null;
 renderEnvironment:() => void;
 pairThumbnails:Partial<Record<PairSide, PartThumbnails>>;
 assetUrl:(path: string, base?: string) => string;
 readSetupChest:(p: RigPlayer | null) => { x: number; y: number; } | null;
 readonly disposed:boolean;
 stageLoadInputs:(url:string,hash:string,signal:AbortSignal)=>{fetch:typeof fetch;setsUrl:string|null};
 createInspectionPlayer:(root:HTMLElement,loaded:ModelAssets)=>RigPlayer;
 readonly activation:number;
 boneSetup:(document: unknown) => BoneSetup;
 duration:number;
 readonly joltQueue:readonly unknown[];
 stepEnvironment:(dt: number) => void;
 turnPad:TurnPad | null;
 readonly appearance:ReturnType<typeof bindAppearance>|null;
 paneFrame:PairContext['viewport']['paneFrame'];
 applyControlLayers:(value: { images: boolean; meshes: boolean; bones: boolean; }) => void;
 pairReview:ReturnType<typeof bindPairReview>|null;
 canRepeatIdle:() => boolean;
 readonly stripBusy:boolean;
 pairToolBusy:() => boolean;
 readonly video:HTMLVideoElement|null;
 dispatchSharedControl:(command: ControlCommand, signal: AbortSignal, draftBusy: () => boolean, layersAvailable: boolean) => boolean;
 updateCamera:PairContext['viewport']['updateCamera'];
 hiddenControlPlayback:boolean;
 commentPreviewRefusal:(preview: string) => string;
 commentCaptureRefusal:() => string | null;
 openReview:() => void;
 persistenceOptions:{signal:AbortSignal;root?:HTMLElement;url?:URL;active?:()=>boolean;whenActive?:()=>Promise<void>};
 readonly workspace:WorkspaceUI | null;
 readonly inspectorBlocks:InspectorBlocks | null;
 renderChest:() => void;
 restoreEnvironment:() => void;
 draftConflict:boolean;
 animation:string;
 actReadOnly:string | null;
 setScreenTitle:(title: string) => void;
 referenceSize:{ width: number; height: number; } | null;
 bind:() => void;
 bindAnimationInspection:() => void;
 renderDropNotices:() => void;
 cameraAction:PairContext['viewport']['cameraAction'];
 fitActiveCamera:PairContext['viewport']['fitActiveCamera'];
 mayRender:() => boolean;
 clipMoved:(move: ClipMove) => void;
 sendComments:HTMLButtonElement;
 download:(name: string, content: string, mime: string) => void;
 updateStripControls:() => void;
 environmentInputs:string[];
 syncEnvironmentInputs:() => void;
 refreshApplied:() => Promise<void>;
 renderIdle:() => void;
 playPreview:() => Promise<void>;
 markScreenReady:() => void;
 bindScreenControl:(adapter:Parameters<typeof connectControl>[0])=>void;
};

/** One ordered comparison per mounted workspace. Mutable editor state follows focus. */
export function bindPairScreen(live:PairContext){
 const {stage,screenUrl,inputRoot,viewport,paneFrame,updateCamera,cameraAction,fitActiveCamera}=live;
 const {api,pairSidePrefix,pairSinks,pairJobsUI,handoffRefresh,rigStageJobState,rigStageJobs,
  showRebuildStatus,renderApplied,renderAppliedBlocks,appliedStatus,refreshApplied,refreshDensityStrip,
  runReadings,renderReadingTicks,loadRequirements,renderStrip,renderDropNotices}=live;
 const {assetUrl,stageLoadInputs,createInspectionPlayer,pairThumbnails,readSetupChest,boneSetup,
  populateChestBones,updateChestMapping,renderChest,refreshPhysics,refreshAnimationInspection}=live;
 const {stageWorld,useWorld,worldFor,checkAnimation,applyEnvironment,setAdjust,environmentApplied,
  renderEnvironment,stepEnvironment,restoreEnvironment,environmentInputs,syncEnvironmentInputs,
  canRepeatIdle,renderIdle,playPreview,clipMoved,mayRender}=live;
 const {applyControlLayers,dispatchSharedControl,bindScreenControl,pairToolBusy,commentPreviewRefusal,
  commentCaptureRefusal,openReview,persistenceOptions,sendComments,download,updateStripControls,
  setScreenTitle,bind,bindAnimationInspection,markScreenReady}=live;
 const {screenDom,errorText,message,el,redrawOverlay,pairPlayers,pairAssets,pairOverlays,pairScales,
  button,lifecycle,waitForActive,fitCamera,isActive,toolSide,layers,showInspector,managed,
  select,text,input,viewDisposers,onScreenLanguage}=stage;

/** The pair keeps the source and the rebuild record of each pane when tools follow focus. */
function captureSideBuild(){
 return {inspectedModel:live.inspectedModel,stageSource:live.stageSource,stageModelHash:live.stageModelHash,rebuildStatus:live.rebuildStatus,appliedOnStage:live.appliedOnStage,stageCheck:live.stageCheck,appliedHistory:live.appliedHistory,stripPending:live.stripPending,stripView:live.stripView,
  readoutStage:live.readoutStage,partModel:live.partModel,inspectionSourceState:live.inspectionSourceState,setupChestWorld:live.setupChestWorld,inspectedDocument:live.inspectedDocument,inspectedDocumentReason:live.inspectedDocumentReason,stageDocumentSet:live.stageDocumentSet,
  chestFormPart:live.chestFormPart,readingsJob:live.readingsJob,stageClock:live.stageClock};
}
type SideBuild=ReturnType<typeof captureSideBuild>;
const sideBuilds:Partial<Record<PairSide,SideBuild>>={};
const sideInputs:Partial<Record<PairSide,ReturnType<typeof captureInputs>>>={};
let defaultSideInputs:ReturnType<typeof captureInputs>={};
const sideAnimation:Partial<Record<PairSide,ReturnType<AnimationInspectionPanel['exportSideState']>>>={};
const pairTurnAdjust:Partial<Record<PairSide,BoneAdjust|null>>={};
const bindPairFolds=(side:PairSide)=>bindMeshFolds(pairSinks[side],()=>live.pairData!.animation,runReadings,()=>live.meshPanel);
const pairFolds={a:bindPairFolds('a'),b:bindPairFolds('b')};

const pairRequirementsCatalog:Partial<Record<PairSide,Parameters<RequirementsPanel['load']>[0]>>={};
const pairRequirements=Object.fromEntries((['a','b'] as const).map(side=>[side,
 bindRequirementsCatalog({root:screenDom,api,path:pairSidePrefix(side)+'/requirements',ui:pairSinks[side],panel:()=>live.requirementsPanel,
  save:catalog=>{pairRequirementsCatalog[side]=catalog;}})
])) as Record<PairSide,ReturnType<typeof bindRequirementsCatalog>>;
const pairHandoffs=Object.fromEntries((['a','b'] as const).map(side=>[side,handoffRefresh.bind({
 api,path:pairSidePrefix(side)+'/rebuild',ui:pairSinks[side],
 read:()=>readSideJobState(side).rebuildStatus,save:next=>{if(side===live.editSide)live.rebuildStatus=next;else if(sideBuilds[side])sideBuilds[side]!.rebuildStatus=next;},
})])) as Record<PairSide,ReturnType<typeof handoffRefresh.bind>>;
const pairMode=()=>selectedInspector(screenDom)==='rig'?'setup' as const:selectedInspector(screenDom)==='playback'?'animate' as const:'compare' as const;
const pairBinding=():InspectionBinding=>({mode:'compare',sourceHash:live.pairData!.sourceHash,
 rigs:[live.pairData!.a.reviewedSource.rig?.sha256??null,live.pairData!.b.reviewedSource.rig?.sha256??null]});

function restoreSideBuild(state:SideBuild):void {
 ({inspectedModel:live.inspectedModel,stageSource:live.stageSource,stageModelHash:live.stageModelHash,rebuildStatus:live.rebuildStatus,appliedOnStage:live.appliedOnStage,stageCheck:live.stageCheck,appliedHistory:live.appliedHistory,stripPending:live.stripPending,stripView:live.stripView,
  readoutStage:live.readoutStage,partModel:live.partModel,inspectionSourceState:live.inspectionSourceState,setupChestWorld:live.setupChestWorld,inspectedDocument:live.inspectedDocument,inspectedDocumentReason:live.inspectedDocumentReason,stageDocumentSet:live.stageDocumentSet,
  chestFormPart:live.chestFormPart,readingsJob:live.readingsJob,stageClock:live.stageClock}=state);
}
function readSideJobState(side:PairSide):StageJobScreen['state'] {
 return side===live.editSide?rigStageJobState:sideBuilds[side]!;
}
async function loadPairRebuildStatus(side:PairSide):Promise<RebuildStatusView|null> {
 try {
  const status=await api<RebuildStatusView>(pairSidePrefix(side)+'/rebuild');
  if(side===live.editSide){live.rebuildStatus=status;showRebuildStatus(status);}
  else if(sideBuilds[side])sideBuilds[side]!.rebuildStatus=status;
  return status;
 }catch(error){
  if(side===live.editSide){
   live.rebuildStatus=null;
   const reason=`REBUILD_STATUS_UNAVAILABLE: ${errorText(error)}`;live.chestEditor?.notify(reason,true);live.animationPanel?.loadSource(null,reason);
  }else if(sideBuilds[side])sideBuilds[side]!.rebuildStatus=null;
  return null;
 }
}
const pairStageJobs=Object.fromEntries((['a','b'] as const).map(side=>{
 const ui=pairSinks[side];
 const selected=()=>live.editSide===side;
 const state=new Proxy({} as StageJobScreen['state'],{
  get:(_state,key)=>Reflect.get(readSideJobState(side),key),
  set:(_state,key,value)=>Reflect.set(readSideJobState(side),key,value),
 });
 const setBusy=(value:boolean)=>{
  live.rebuildBusy=value;live.pairRebuildOwner=value?side:null;
  ui.projectBusy('rebuild',value,busy=>live.chestEditor?.rebuildState({busy,applied:!!live.appliedOnStage}));
  ui.render(renderApplied);live.comments?.refresh();
  if(!value)void refreshPairApplied(side);
 };
 const screen:StageJobScreen={
  ...rigStageJobs,state,path:pairSidePrefix(side)+'/rebuild',draft:undefined,selected,buildLetter:side==='a'?'A':'B',
  loadStatus:()=>loadPairRebuildStatus(side),setBusy,setScopedBusy:setBusy,
  world:()=>selected()?stageWorld():null,schedule:()=>selected()&&useWorld()?worldFor(checkAnimation()):null,
  swap:({url,prefix,hash},world,clip)=>swapOrderedRig(side,url,prefix,hash,world,clip),
  target:(next,stripId)=>({url:new URL(live.access.route(next.url),screenUrl.href).href,
   prefix:live.access.route(stripId?`/compare-density-strip/${side}/${stripId}/${next.id}/`:`/compare-rebuild/${side}/${next.id}/`),hash:next.hash}),
  changed:change=>updateDensityPending(state,change,()=>refreshDensityStrip(side)),
  message:(value,error)=>ui.outcome('message',()=>message(value,error),()=>message('Inspecting both rigs at the actual reference video time.')),
  chest:()=>selected()?live.chestEditor:null,mesh:()=>selected()?live.meshPanel:null,retarget:()=>selected()?live.retargetPanel:null,
  animation:()=>selected()?live.animationPanel:null,
  inactive:(ops,status,clearSelection)=>{
   const cached=sideAnimation[side];if(!cached)return;
   if(ops)cached.appliedOps=ops.map(op=>structuredClone(op));
   if(status)cached.editorStatus=status;
   if(clearSelection){cached.selectedKey=null;cached.selectedKeys=[];}
  },
  rememberAnimation:()=>{if(selected()&&live.animationPanel)sideAnimation[side]=live.animationPanel.exportSideState();},
  chestOutput:()=>({
   progress:write=>ui.transient('chest',write,()=>live.chestEditor?.notify('',false)),
   notice:(value,error,lines)=>ui.outcome('chest',()=>live.chestEditor?.notify(value,error,lines),()=>live.chestEditor?.notify('',false)),
   message:(value,error)=>ui.outcome('message',()=>message(value,error),()=>message('Inspecting both rigs at the actual reference video time.')),
  }),
  writeDraft:()=>{if(selected())writeRebuildDraft(el('rebuild-applied'),state.appliedOnStage);},
  undoStatus:(value,error)=>ui.outcome('undo',()=>appliedStatus(value,error),()=>appliedStatus('')),
  finishUndo:job=>ui.render(()=>renderAppliedBlocks(job)),
  undoReadouts:(cuts,cloth)=>ui.render(()=>{live.cutsPanel?.shown(cuts);live.clothPanel?.shown(cloth);}),
  redrawUndo:()=>ui.render(()=>redrawOverlay(true)),
  restoreUndoRetarget:undefined,setRetargetClock:undefined,selectRetargetPlayback:undefined,
  finishReset:()=>{if(selected())writeRebuildDraft(el('rebuild-applied'),null);},
  resetForAnimation:()=>stageResetRebuild(screen,screen.world(),ui),
 };
 return [side,screen];
})) as Record<PairSide,StageJobScreen>;
async function refreshPairApplied(side:PairSide):Promise<void> {
 try{
  const history=await api<AppliedHistoryView>(pairSidePrefix(side)+'/rebuild/history');
  const state=readSideJobState(side);if(!state)return;
  state.appliedHistory=history;if(side===live.editSide)renderApplied();
 }catch{return;}
}
function movePairHandles():void {return presentMovePairHandles(stage);}
function captureEditorInputs():ReturnType<typeof captureInputs>{
 const fields={...captureInputs(el('inspector-rig')),...captureInputs(el('inspector-playback'))};
 for(const id of ['scrub','time-input','frame-basis','frame-input','reference-audio','animation-select','rebuild-applied',
  'environment-applied','environment-use','wind-base','wind-breeze','wind-repeat','wind-gust-peak','wind-gust-duration','gravity'])delete fields[id];
 return fields;
}
function projectPairParts():void {
 const mode=pairMode(),side=live.editSide,label=side.toUpperCase();
 live.parts?.setVisibleSide(mode==='compare'?null:side);
 live.parts?.setStatusHint(mode==='compare'||live.readOnly?null:t('Setup and Animate tools target Build {0} ({1}): Apply rebuilds only Build {2} in scratch; supplied source art and compiled packages on disk are never modified.',
  [label,live.pairData![side].manifest.title,label],'en'));
}
function setEditSide(next:PairSide):void {
 if(next===live.editSide||live.switchingSide||!sideBuilds[next]||pairGesture!==null)return;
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
 const mode=pairMode(),transport=live.pairTransport;
 button('play').hidden=mode!=='animate';
 const worldActive=mode!=='compare',boundaryChanged=pairWorldActive!==worldActive;
 pairWorldActive=worldActive;
 if(boundaryChanged){
  pairStepped=false;
  if(live.player){
   live.player.environment(null);
   live.player.adjust=worldActive?composeStageAdjust(live.idleAdjust,live.dialAdjust,live.turnAdjust,live.animAdjust):live.turnAdjust;
   if(worldActive)applyEnvironment();else renderEnvironment();
   const held=transport?.time;
   if(live.player.current&&!transport?.playing&&held!=null){
    live.player.seek(held);live.player.draw();live.parts?.present(live.editSide);
   }
  }
 }
 projectPairParts();refreshAnimationInspection();
 if(boundaryChanged){presentOrderedPose();redrawOverlay(true);}
 if(boundaryChanged&&mode==='compare'&&transport?.trace&&!el('message').classList.contains('error')){
  message('Inspecting both rigs at the actual reference video time.');
 }
 live.persistence?.save();
}
function pairPaneLabels(trace:CompareTrace|null):void {return presentPairPaneLabels(stage, trace);}
function releasePairThumbnails(side:PairSide):void {
 pairThumbnails[side]?.dispose();
 delete pairThumbnails[side];
}
function setPairPartCatalog(side:PairSide,rig:RigPlayer,loaded:ModelAssets,catalog:Awaited<ReturnType<typeof loadPartModel>>|{error:unknown}):void {
 releasePairThumbnails(side);
 if(!live.parts)return;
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
 if(live.disposed){loaded.dispose();throw new DOMException('Reference seek aborted','AbortError');}
 const clip=loaded.animations.find(item=>item.name===animation)??(scratch?loaded.animations.find(item=>item.name===live.pairData!.animation)??loaded.animations[0]:undefined);
 if(!clip&&!scratch){loaded.dispose();throw new Error(`${side.toUpperCase()}: animation "${animation}" Not supplied`);}
 const staging=panelMake('div');
 const rig=createInspectionPlayer(staging,loaded);
 try{rig.environment(null);if(clip){rig.play(clip.name,{loop:false});rig.pause();if(at>0)rig.seek(Math.min(at,clip.duration));}else rig.clear();rig.draw();}
 catch(error){rig.dispose();loaded.dispose();throw error;}
 return {rig,loaded,inputs,staging,duration:clip?.duration??0};
}
async function swapOrderedRig(side:PairSide,url:string,prefix:string,hash:string,world?:StageWorld|null,clip?:string):Promise<void> {
 const transport=live.pairTransport!,resume=transport.playing,at=transport.time??0,resumeGeneration=live.activation;
 await transport.pause(true);
 const prepared=await prepareOrderedRig(side,url,prefix,hash,clip??live.pairData!.animation,at,true);
 const {rig,loaded,inputs,staging}=prepared;
 const slots=live.pairData![side].feedbackCatalog.slots??[];
 const catalog=await loadPartModel(url,hash,slots,inputs.fetch).catch((error:unknown)=>({error}));
 try{await waitForActive();}catch(error){rig.dispose();loaded.dispose();throw error;}
 if(transport.playing)await transport.pause(true);
 const finalTime=transport.time??at;
 const selected=live.editSide===side;
 if(selected){
  live.physicsPanel?.clearPreview();
  rig.adjust=composeStageAdjust(live.idleAdjust,live.dialAdjust,live.turnAdjust,live.animAdjust);
  if(world&&world.applied){const snapshot=createWindModel();snapshot.resume(world.wind);rig.environment(environmentFor(snapshot.read(),world.gravity));}
 }else rig.adjust=pairTurnAdjust[side]??null;
 try{if(rig.current)rig.seek(Math.min(finalTime,prepared.duration));rig.draw();}catch(error){rig.dispose();loaded.dispose();throw error;}
 const root=el(side+'-root');
 pairPlayers[side]?.dispose();pairAssets[side]?.dispose();root.replaceChildren(staging);
 pairPlayers[side]=rig;pairAssets[side]=loaded;
 const state=selected?captureSideBuild():sideBuilds[side]!;
 state.stageSource={url,prefix,hash};state.stageModelHash=hash;
 state.setupChestWorld=readSetupChest(rig);state.partModel='error' in catalog?null:catalog.model;
 state.inspectionSourceState='error' in catalog?'failed':'ready';state.stageDocumentSet=!!state.partModel;
 if(selected){restoreSideBuild(state);live.player=rig;live.assets=loaded;}
 else sideBuilds[side]=state;
 setPairPartCatalog(side,rig,loaded,catalog);
 live.parts?.present(side);
 if(selected){
  refreshAnimationInspection();live.weightsView?.refresh();live.meshEditor?.selectionChanged();updateChestMapping();
  if(state.partModel)live.idlePanel?.model(boneSetup(state.partModel));
 }
 fitCamera();redrawOverlay(true);
 if(resume&&isActive()&&resumeGeneration===live.activation)void transport.play().catch(error=>message(errorText(error),true));
}
function presentOrderedPose():void {
 live.time=live.pairTransport?.time??0;
 live.animationPanel?.update(live.time,live.duration);
 live.animationPanel?.capture(live.player??null,live.parts?.frame(toolSide()));
}
let pairStepped=false;
function stepOrderedRig(side:PairSide,rig:RigPlayer,mode:'present'|'settle'|'seek',to:number):void {
 const active=pairMode()!=='compare'&&side===live.editSide;
 if(!active){rig.adjust=pairTurnAdjust[side]??null;rig.environment(null);rig.seek(to);return;}
 const steps=Math.floor(to/compareSeekStep);
 let end=0;
 for(let i=0;i<steps;i++)end+=compareSeekStep;
 const remainder=to-end;
 if(remainder>0)end+=remainder;
 if((mode==='settle'||mode==='present'&&(environmentApplied()||live.joltQueue.length>0||pairStepped))&&end>=rig.time-1e-9){
  if(mode==='present')pairStepped=true;
  rig.resume();
  const advance=(step:number)=>{stepEnvironment(step);rig.advance(step);};
  try{
   for(let i=0;i<=steps&&rig.time+compareSeekStep<end;i++)advance(compareSeekStep);
   for(let i=0;i<=steps&&rig.time>0&&rig.time<end/2;i++)advance(Math.min(compareSeekStep,end/2));
   if(end>rig.time)advance(end-rig.time);
  }finally{rig.pause();}
 }else{pairStepped=false;applyEnvironment();rig.seek(to);}
}
function configurePairTurn():void {
 const a=live.pairData!.a.feedbackCatalog.turnDials??[],b=live.pairData!.b.feedbackCatalog.turnDials??[],dials=sharedTurnDials(a,b);
 if(!dials.length)return;
 const host=panelMake('div',{id:'turn-pad-host'});el('stage-layout').before(host);
 live.turnPad=bindTurnPad({active:isActive,host,stages:[el('a-viewport'),el('b-viewport')],dials,blocked:()=>!live.pairTransport?.ready||live.pairTransport.seeking||!!live.persistence?.restoring(),
  draw:state=>{
   try{for(const [side,source] of [['a',a],['b',b]] as const){
    const rig=pairPlayers[side];if(!rig)continue;
    pairTurnAdjust[side]=state.adjust(source.filter(dial=>dials.some(shared=>shared.axis===dial.axis)));
    rig.adjust=side===live.editSide?composeStageAdjust(live.idleAdjust,live.dialAdjust,pairTurnAdjust[side]??null,live.animAdjust):pairTurnAdjust[side]??null;
    if(side===live.editSide)live.turnAdjust=pairTurnAdjust[side]??null;
    rig.draw();live.parts?.present(side);
   }redrawOverlay(true);}catch(error){live.pairTransport?.fail(error);throw error;}
  },save:()=>live.persistence?.save(),error:value=>message(value,true)});
 host.append(panelMake('p',{className:'hint'},'Both panes share the same values over the intersection of their declared ranges. Axes absent on either side are not offered.'));
}
function pairBookmark():InspectionBookmark {
 const source=live.pairData!,turn=live.turnPad?.snapshot();
 return {schema:'rig-review-inspection/1',binding:pairBinding(),animation:source.animation,time:live.pairTransport?.time??null,
  theme:live.appearance?.get()??'system',layers:{images:layers.images,meshes:layers.mesh,bones:layers.bones},view:viewport.numericView(),
  selection:{...(turn?{turn}:{}),part:live.parts?.value()??null,reference:source.reference.sha256,
   inspector:pairMode()==='compare'?'view':selectedInspector(screenDom),mode:pairMode(),side:live.editSide}};
}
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
function pairControlState():ControlInspection {
 const transport=live.pairTransport!,review=live.pairReview!,both=!!pairPlayers.a&&!!pairPlayers.b;
 const css=(target:'a'|'b'|'reference')=>{
  const frame=paneFrame(target,true);if(!frame)return {zoom:1,pan:{x:0,y:0}};
  const view=cameraSignature(viewport.paneCamera(target),frame);
  return {zoom:view.zoom,pan:{x:view.pan.x*frame.width,y:view.pan.y*frame.height}};
 };
 return {part:live.parts?.value()??null,partGeneration:live.parts?.observation()?.generation??null,view:viewport.numericView(),
  theme:live.appearance?.get()??'system',layout:'auto',effectiveLayout:el('stage-layout').dataset.orientation==='vertical'?'column':'row',
  cameras:{rig:css('a'),a:css('a'),b:css('b'),reference:css('reference')},animation:live.pairData!.animation,
  time:transport.trace?.reference??null,playing:transport.playing,loop:canRepeatIdle()?'idle':'off',
  layers:{images:!!pairPlayers.a&&layers.images,meshes:!!pairPlayers.a&&layers.mesh,bones:!!pairPlayers.a&&layers.bones},
  ready:transport.ready,seeking:transport.seeking||!!live.persistence?.restoring(),dirty:!!live.comments?.draft()||review.dirty,
  busy:review.saving||live.stripBusy||pairToolBusy()||!!live.persistence?.restoring(),
  feedbackEligible:!live.persistence?.restoring()&&transport.eligibility.feedback&&!!transport.feedbackTrace&&!pairCommentRefusal(),
  comparison:controlComparison(transport.eligibility),
  capabilities:{camera:both,referenceCamera:!!live.video&&live.video.readyState>=1,animation:false,time:transport.ready,
   playback:transport.ready&&transport.eligibility.playback,layers:{images:both,meshes:both,bones:both}}};
}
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
const PAIR_APPLIED_COMMENT_REFUSAL='COMMENT_APPLIED_BUILD_UNSUPPORTED: return to the inspected source before commenting on this applied scratch build';
let pairAppliedCommentRefusalRevision=0;
function pairCommentRefusal():string|null {
 const other=sideBuilds[live.editSide==='a'?'b':'a'];
 if(live.appliedOnStage||other?.appliedOnStage)return PAIR_APPLIED_COMMENT_REFUSAL;
 if(other?.stripPending)return commentPreviewRefusal('Density strip candidate');
 return commentCaptureRefusal();
}
function beginPairInspectionStatus():(value:string)=>void {
 const refusalRevision=pairAppliedCommentRefusalRevision;
 return value=>{
  if(refusalRevision!==pairAppliedCommentRefusalRevision&&sourceTextContent(el('message'))===PAIR_APPLIED_COMMENT_REFUSAL&&pairCommentRefusal()===PAIR_APPLIED_COMMENT_REFUSAL)return;
  message(value);
 };
}
function bindPairComments():void {
 const source=live.pairData!,transport=live.pairTransport!,review=live.pairReview!;
 live.comments=bindStageComments({...stageCommentElements(inputRoot,el,button('stage-comment'),isActive,openReview),
  viewports:{a:el('a-viewport'),b:el('b-viewport'),reference:el('reference-viewport')},
  pose:view=>{
   const trace=transport.feedbackTrace;if(view==='rig'||!trace)return null;
   const side=view==='b'?'b':'a',camera=viewport.numericView().cameras[view],pane=el(view+'-viewport');
   if(!camera||pane.clientWidth<=0||pane.clientHeight<=0)return null;
   const frame=view==='reference'?null:transport.frame(side),index=frame??transport.decodedFrame(),renderer=pairPlayers[side]?.renderer;
   return {mode:pairMode(),capture:{pane,root:view==='reference'?undefined:el(side+'-root'),images:view==='reference'||layers.images,
    canvas:view!=='reference'&&renderer instanceof CanvasRenderer?renderer.canvas:undefined,
    backend:renderer instanceof CanvasRenderer?renderer.backendActive:renderer?.meshBackendActive??'canvas2d'},
    camera,frame:index===null?null:{index,basis:frame===null?'reference':'producer'},time:trace.reference,animation:source.animation,
    turn:live.turnPad?.snapshot()??null,sourceHash:source[side].sourceHash,
    modelHash:view==='reference'?null:source[side].reviewedSource.rig?.sha256??null,
    referenceHash:source.reference.sha256,referenceId:source.reference.sha256,rig:source[side].manifest.id,side,
    ...(view==='reference'?{media:live.video??undefined}:{posed:live.parts?.frame(side),assets:pairAssets[side]})};
  },
  compareRangeLastFrame:(side,animation)=>feedbackLastFrame(source[side].feedbackCatalog,animation),
  pause:async()=>{await transport.pause(true);const turn=live.turnPad?.snapshot();if(turn)live.turnPad?.restore({...turn,held:true},false);else if(live.turnPad?.state?.releasing)live.turnPad.restore(undefined);},
  bookmark:pairBookmark,restore:value=>restorePairBookmark(parseBookmark(value,pairBinding()),new AbortController().signal),
  ...pairCommentRows(review),
  error:value=>{
   if(value.startsWith('COMMENT_APPLIED_BUILD_UNSUPPORTED:'))pairAppliedCommentRefusalRevision++;
   message(value,true);
  },refusal:pairCommentRefusal,
  shortcutBlocked:()=>!!live.meshEditor?.active(),blocked:()=>review.saving||transport.seeking||!!live.persistence?.restoring()||!transport.ready||pairToolBusy(),
 });
}
async function connectPairPersistence():Promise<boolean> {
 const source=live.pairData!,review=live.pairReview!,transport=live.pairTransport!;
 live.persistence=await connectInspectionPersistence({...persistenceOptions,scope:'compare:'+source.a.manifest.id+':'+source.a.sourceHash+':'+source.b.manifest.id+':'+source.b.sourceHash,
  binding:pairBinding(),baseline:review.baseline,session:()=>review.session,reviewDirty:()=>review.dirty,restoreSession:review.restore,
  bookmark:pairBookmark,restoreBookmark:restorePairBookmark,
  ui:()=>({inspectorScroll:live.workspace?.scroll()??'{}',frameBasis:select('frame-basis').value,pickedSide:live.editSide,workspaceMode:pairMode(),...activeBlocksUI(live.inspectorBlocks?.state()??{})}),
  restoreUI:ui=>{
   if(ui.pickedSide==='a'||ui.pickedSide==='b')setEditSide(ui.pickedSide);
   if(ui.workspaceMode)showInspector(ui.workspaceMode==='setup'?'rig':ui.workspaceMode==='animate'?'playback':'compare',false);
   if(ui.frameBasis==='a'||ui.frameBasis==='b')select('frame-basis').value=ui.frameBasis;
   transport.frameControls();live.inspectorBlocks?.restore(restoreActiveBlocksUI(ui));live.workspace?.restoreScroll(ui.inspectorScroll);
  },afterInputs:()=>{transport.restoreAudio();renderChest();restoreEnvironment();},
  onConflict:value=>{live.draftConflict=value;review.renderPairSubmissionState();},onStatus:value=>text('review-draft-state',value),
 });
 return live.persistence.restored;
}
async function startOrderedPair():Promise<void> {
 const [source,initial,writes]=await Promise.all([api<CompareResponse>('/api/compare'),api<CompareSession>('/api/compare/session'),api<{capabilityRequired:boolean;control?:boolean}>('/api/access')]);
 await waitForActive();
 if(source.id!==initial.id||source.sourceHash!==initial.sourceHash||JSON.stringify(source.binding)!==JSON.stringify(initial.binding))
  throw new Error('Comparison and submission session refer to different source identities. Reopen the review.');
 live.pairData=source;live.setData(pairSideData(source.a));live.animation=source.animation;
 live.readOnly=readOnlyReason(live.access,writes.capabilityRequired);live.actReadOnly=live.readOnly;
 text('package-title',source.title);text('revision',`${source.animation} · A/B order and reference video hash are fixed`);
 setScreenTitle(source.title+' · rig review compare');
 el('player-state').hidden=true;el('renderer-state').hidden=true;el('layout-state').hidden=true;
 const reference=live.video!;
 reference.tabIndex=0;
 el('reference-content').before(reference);
 reference.addEventListener('loadedmetadata',()=>{
  live.referenceSize={width:reference.videoWidth,height:reference.videoHeight};
  fitCamera();
 },{signal:lifecycle.signal});
 bind();bindAnimationInspection();defaultSideInputs=captureEditorInputs();bindPairFocus();showInspector('compare',false);
 live.parts=new PartExplorer(el('workspace-left'),el('selected-part'),previous=>{
  if(live.switchingSide)return;
  const part=live.parts?.value(),side=part?.side;
  if(!viewport.state.cameraRestoring&&(side==='a'||side==='b')){
   setEditSide(side);viewport.activateCamera(side);
   if(selectedInspector(screenDom)!=='playback')showInspector('rig');
  }
  presentOrderedPose();live.animationPanel?.fromParts(part?.slot??null);live.meshPanel?.select(part?.slot??null);
  live.meshEditor?.selectionChanged();live.weightsView?.refresh();live.requirementsPanel?.selectionChanged();renderDropNotices();
  if(!viewport.state.cameraRestoring&&(previous?.side!==side||previous?.slot!==part?.slot))cameraAction(()=>fitActiveCamera());
  redrawOverlay(true);live.persistence?.save();
 });
 live.pairTransport=bindPairTransport({data:source,access:live.access,video:reference,signal:lifecycle.signal,...(managed?{active:mayRender,visible:isActive,url:screenUrl}:{}),el,input,select,button,api,text,message,players:pairPlayers,
  beginInspectionStatus:beginPairInspectionStatus,
  player:(side,mode)=>{
   const rig=pairPlayers[side]!;
   return {get time(){return rig.time;},pause:()=>rig.pause(),seek:to=>stepOrderedRig(side,rig,mode,to),
    draw:()=>{rig.draw();live.parts?.present(side);}};
  },
  seekMode:(to,continuing)=>{
   if(pairMode()==='compare'){pairStepped=false;return 'seek';}
   if(!continuing&&pairStepped&&live.player&&to>=live.player.time-1e-9&&to-live.player.time<=.25){pairStepped=false;return 'settle';}
   pairStepped=false;clipMoved(continuing?{kind:'replay'}:{kind:'seek',to});return 'seek';
  },
  repeat:canRepeatIdle,presented:presentOrderedPose,redraw:redrawOverlay,labels:pairPaneLabels,
  clear:()=>{for(const overlay of Object.values(pairOverlays))overlay.clear();},
 });
 live.pairReview=bindPairReview({data:source,initial,el,button,sendComments,api,text,message,download,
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
  input('idle-repeat').onchange=()=>{renderIdle();if(canRepeatIdle())void playPreview();};
  if(!restored&&canRepeatIdle())void playPreview();
 }else {
  const state=live.pairTransport.eligibility;
  for(const [index,target] of ['reference','a','b'].entries()){
   const load=result[index];if(load?.status==='rejected')text(target+'-empty',errorText(load.reason));
  }
  if(live.player)text(initialSide+'-renderer',rendererStatus(live.player.renderer,'succeeded').label);
  const unavailable=t('Comparison unavailable · {0}{1}',[state.reasons.compare??'',''],'en');
  text('domain',unavailable);
  message(unavailable,true);
 }
 if(live.pairTransport.ready)markScreenReady();
 if(live.readOnly)message(live.readOnly,true);
 if(!live.readOnly&&writes.control!==false){
  bindScreenControl({sourceHash:source.sourceHash,mode:'compare',route:live.access.route,headers:()=>live.access.headers(),
   observe:pairControlState,apply:applyPairControl,onStatus:value=>text('control-state',value)});
 }
}

 return {setEditSide,pairMode,startOrderedPair,releasePairThumbnails,refreshPairMode,readSideJobState,
  loadPairRebuildStatus,pairHandoffs,refreshPairApplied,pairStageJobs,sideBuilds,pairRequirements,
  pairFolds,
  get pairGesture(){return pairGesture;},set pairGesture(value){pairGesture=value;}};
}
