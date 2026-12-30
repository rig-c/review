import {rigHost,type CheckpointPairView,type RigHost} from './rig-host.ts';
import {takeSample} from './scene-plates.ts';
import type {InterviewSubjectEntry} from '../src/joined-project.ts';
import {mountOwnerWorkspace} from './owner-workspace.ts';
import {mountJobScreen,mediaReady} from './job-session.ts';
import type {PairSide} from './pair-transport.ts';
import {mountPairReview} from './pair-review.ts';
import type {JobRigMeshHost,JobRigMeshScreen} from './job-rig-screen.ts';
import {type PartsSubjectEntry,type PartsSubjectSession,leaveRigDifference as presentLeaveRigDifference} from './parts-viewport-provider.ts';
import {rigWorkspaceMarkup,rigReviewDialogMarkup as rigFeedbackMarkup} from '../src/rig-workspace-markup.ts';
import {bindDirectionPanel} from './direction-panel.ts';
import {attachStageCommentList,bindCommentDetailFocus,clearPairCommentDetails,type CommentRow} from './stage-comments.ts';
import {PartExplorer,partBounds} from './part-selection.ts';
import {AnimationInspectionPanel} from './animation-inspection.ts';
import {PartThumbnails} from './part-thumbnails.ts';
import {RigPlayer,type BoneAdjust,type ModelAssets,type PoseBounds} from '@rig-c/play';
import {type CameraTarget} from './viewport-controller.ts';
import {pairedViewportId,setView as presentSetView,chooseInspectionView as presentChooseInspectionView,layoutEligibility as presentLayoutEligibility,renderLayout as presentRenderLayout,bindRigNavigation,mountRigStagePanes,bindRigStageViewport} from './viewport-pair.ts';
import {createPreviousBuildView,leavePreviousBuild as presentLeavePreviousBuild} from './previous-build-view.ts';
import {rendererStatus} from './renderer-status.ts';
import {panelMake,inspectionViewSwitch,bindAppearance,bindInspectorTabs,automaticIdlePreview,idlePreviewOnOpen,unitScaleMessage as presentUnitScaleMessage,bindRigReferenceControls,bindRigSubjectControls,mountRigViewControls,describeNativeScale} from './view-controls.ts';
import {RigOverlays,redrawOverlay as presentRedrawOverlay} from './rig-overlays.ts';
import {bindChestForm,canvasToCrop,chestField as readChestField,chestPoseOffset,posedChestMapping} from './chest-editor.ts';
import {sha256Hex} from './mesh-editor.ts';
import {setupPoseMesh} from './weights-view.ts';
import {stageApplyAnimation,stageLoadStripRow,stageResetAnimation,stageStripBack,createJobUiState} from './rebuild-client.ts';
import {type CropWorldMapping} from '../src/chest-regions.ts';
import {mountWorkspaceShell,mountStatusBar,bindWorkspaceUI,bindHeaderModeAvailability,mountCommunicationDock,selectedInspector,type WorkspaceUI} from './workspace-ui.ts';
import {applyDomI18n,setSourceAttribute,setSourceText,sourceTextContent,onLanguageChange,t,tr} from './i18n.ts';
import {holdScrubBox,releaseScrubBox} from './scrub-box.ts';
import {mountRigInspector,mountRigActControls,mountCompareInspector,bindRigInspectorBlocks,bindRigInspectorTools,rigTransportControls,type RigActState} from './inspector-blocks.ts';
import {connectControl} from './control.ts';
import {connectLiveWindow} from './live-connection.ts';
import {pageInstanceAccess,readOnlyReason,type InstanceAccess} from './instance-access.ts';
import {type ControlCommand} from '../src/control.ts';
import {type InputState} from '../src/comparison-eligibility.ts';
import {initialReviewSelection} from '../src/open-selection.ts';
import type {Reference} from '../src/manifest.ts';
import type {ReviewSession} from '../src/session.ts';
import {createReportView} from './report-view.ts';
import {bindStripExport} from './strip-export-controls.ts';
import {createWindModel} from '../src/environment.ts';
import {bindEnvironmentInputs} from './environment-world.ts';
import {composeStageAdjust,PhysicsPreview} from './preview.ts';
import {TURN_BONE} from '../src/rig-fields.ts';
import {setReferenceInput as presentSetReferenceInput,holdVideoReference as presentHoldVideoReference,renderSequenceFrame as presentRenderSequenceFrame,showReference as presentShowReference,showCheckpointPair as presentShowCheckpointPair,syncCheckpointPair as presentSyncCheckpointPair,mountCheckpointPair as presentMountCheckpointPair,syncQuestionImage as presentSyncQuestionImage,type CheckpointPairMode,type RecordPicture} from './reference-pane.ts';
import {currentAuthoredProjection as presentCurrentAuthoredProjection,rigProject as presentRigProject} from './rig-viewport-provider.ts';
import type {RigStageContext} from './rig-stage-context.ts';
import {bindPairScreen} from './pair-screen.ts';
import type {RigScreenPorts,ReviewResponse} from './rig-screen-ports.ts';
import {bindStageDraft} from './stage-draft.ts';
import {bindStageJobsScreen} from './stage-jobs-screen.ts';
import {bindInspectionScreen} from './inspection-screen.ts';
import {bindRecordScreen} from './record-screen.ts';
import {bindFeedbackScreen} from './feedback-screen.ts';
import {bindPlayerScreen} from './player-screen.ts';
import {bindPlaybackScreen} from './playback-screen.ts';

/** Mount the existing composition again for a live publication; each instance owns its source-bound state. */
export function mountRigScreen(options?:{root:HTMLElement;url:URL;access:InstanceAccess}):{dispose():void;suspend():void;resume():Promise<void>;ready:Promise<void>} {
const screenRoot=options?.root??document.getElementById('app')!;
const screenUrl=new URL(options?.url??location.href);
if(options&&screenUrl.hash.startsWith('#cap='))screenUrl.hash='';
const managed=options!==undefined;
const inputRoot=managed?screenRoot:document;
const paired=screenRoot.dataset.reviewScreen==='compare';
let editSide:PairSide='a',editRevision=0;
const editContext=paired?()=>editRevision:undefined;
const pairPlayers:Partial<Record<PairSide,RigPlayer>>={},pairAssets:Partial<Record<PairSide,ModelAssets>>={};
const pairThumbnails:Partial<Record<PairSide,PartThumbnails>>={};
const pairScales:Record<PairSide,number>={a:1,b:1};
const pairOverlays:Partial<Record<PairSide,RigOverlays>>={};
let pairData:RigScreenPorts['pairData']=null,pairTransport:RigScreenPorts['pairTransport']=null,pairReview:RigScreenPorts['pairReview']=null;
let switchingSide=false;
const pairSidePrefix=(side:PairSide)=>'/api/compare/'+side;
const toolSide=()=>paired?editSide:'single';
const pairToolBusy=()=>rebuildBusy||densityBusy||readingsBusy||environmentCheckBusy||stageCorrectionRebinding>0;
const lifecycle=new AbortController();
let suspended=false,disposed=false,frameHandle=0,navigationMissing=false;
let activation=0,screenStarted=false;
const isActive=()=>!disposed&&!suspended&&screenRoot.isConnected;
let resumeGate:Promise<void>|undefined,releaseResume:(()=>void)|undefined;
async function waitForActive():Promise<void> {
 if(managed)while(suspended&&!disposed)await resumeGate;
 lifecycle.signal.throwIfAborted();
}
const markScreenReady=()=>{if(managed)screenRoot.dataset.ready='true';else document.body.dataset.ready='true';};
const setScreenTitle=(title:string)=>{if(!managed)document.title=title;};
const persistenceOptions={...(managed?{root:screenRoot,url:screenUrl,active:isActive,whenActive:waitForActive}:{}),signal:lifecycle.signal};
const editorWindow=window as unknown as {rigReviewEditor?:unknown};
const languageRefreshers=new Set<()=>void>();
const onScreenLanguage=(refresh:()=>void)=>{
 languageRefreshers.add(refresh);
 const unbind=onLanguageChange(()=>{if(isActive())refresh();});
 return ()=>{languageRefreshers.delete(refresh);unbind();};
};
const setLanguageOnScreen=()=>{applyDomI18n(screenRoot);for(const refresh of languageRefreshers)refresh();};
let publicEditor:unknown;
let workspace:WorkspaceUI|null=null;
const lookup=(id:string)=>id==='app'?screenRoot:screenRoot.querySelector<HTMLElement>('#'+CSS.escape(id))??workspace?.element(id)??null;
const screenDom={
 getElementById:managed?lookup:document.getElementById.bind(document),
 querySelector:inputRoot.querySelector.bind(inputRoot) as Document['querySelector'],
 querySelectorAll:inputRoot.querySelectorAll.bind(inputRoot) as Document['querySelectorAll'],
};
const chestField=(id:string)=>readChestField(id,screenDom);
const shortcutDom={
 getElementById:(id:string)=>isActive()?screenDom.getElementById(id):null,
 addEventListener:document.addEventListener.bind(document),removeEventListener:document.removeEventListener.bind(document),
};
const el = <T extends HTMLElement = HTMLElement>(id: string): T => {
  if(paired)id=pairedViewportId(id,editSide);
  const node=lookup(id);
  if (!node) throw new Error(`Missing UI element: ${id}`);
  return node as T;
};
const input = (id: string) => el<HTMLInputElement>(id);
const select = (id: string) => el<HTMLSelectElement>(id);
const button = (id: string) => el<HTMLButtonElement>(id);
const titledIds = new Set(['message', 'review-message', 'player-state', 'layout-state', 'renderer-state', 'layer-state', 'idle-state', 'control-state', 'draft-state', 'rig-label', 'reference-label', 'coordinates']);
// #347: write only a changed source, so a played frame does not rewrite (and re-translate) unchanged text.
const text = (id: string, value: string) => { const node = el(id); setSourceText(node, value); if (titledIds.has(id)) setSourceAttribute(node, 'title', value); };
const option = (value: string, label: string) => { const item = document.createElement('option'); item.value = value; item.textContent = label; return item; };
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);
// Capability is consumed before shell composition or any URL-dependent binding.
// A live job (#709) hosts this screen for a rig subject: its routes, its session and its submit.
let host:JobRigMeshHost|null=managed?null:rigHost(),access=options?.access??host?.access??pageInstanceAccess();
const entryParams=screenUrl.searchParams;
let partsOnly=host?.subject==='parts'||screenRoot.dataset.reviewScreen==='parts';
const firstPublicationPrompt=!!host?.waiting;
const app=el('app');app.innerHTML=rigWorkspaceMarkup+rigFeedbackMarkup;
if(paired)mountCompareInspector(app);
const communicationDock=mountCommunicationDock(()=>!!host?.record,()=>screenDom.getElementById('stage-comment'));
const rigStatusBar=mountStatusBar({
 ...(paired?{container:'div' as const}:{}),
 message:'Loading local review package…',
 readouts:[
  panelMake('span',{id:'player-state',className:'subtle',textContent:'No rig supplied'}),
  panelMake('span',{id:'layout-state',className:'subtle',textContent:'Loading inputs…'}),
  panelMake('span',{id:'renderer-state',className:'subtle',title:'DOM images for rigid parts; WebGL meshes when available, Canvas2D fallback.',textContent:'Not rendered'}),
  panelMake('span',{id:'layer-state',className:'hint',textContent:'No rig supplied'}),
  panelMake('span',{id:'idle-state',className:'hint',textContent:'Idle preview unavailable'}),
  panelMake('span',{id:'control-state',className:'hint'}),
  panelMake('div',{className:'draft-notice'},panelMake('span',{id:'draft-state'}),panelMake('div',{id:'draft-recovery'})),
 ],
 source:panelMake('div',{className:'status-source'},
  panelMake('details',{className:'view-region'},panelMake('summary',{},'View region'),
   panelMake('div',{className:'view-region-body'},
    panelMake('span',{className:'hint',textContent:'Numeric source region · opening this link restores a paused inspection'}),
    panelMake('pre',{id:'view-coordinates',className:'numeric-view'}),
    panelMake('p',{className:'hint',textContent:'Sync cameras links fit-relative zoom and viewport-relative pan across visible panes. Turn it off to inspect each pane independently. Toolbar zoom and Fit use the last active pane. Hold Space while dragging a video to pan without taking over its native controls.'}))),
  panelMake('span',{id:'source-hash',className:'subtle'})),
});
app.querySelector<HTMLElement>('[data-workspace-status]')!.replaceWith(rigStatusBar.footer);
for(const id of ['layout-state','idle-state','control-state','draft-state'])el(id).setAttribute('role','status');
el('layout-state').setAttribute('aria-label','Effective layout');el('renderer-state').setAttribute('aria-label','Last draw backend');el('draft-state').setAttribute('aria-live','polite');el('view-coordinates').setAttribute('aria-label','Current numeric inspection region');
const shell=mountWorkspaceShell({compatibility:'rigStep1',paired,embedded:entryParams.has('stageEmbed'),home:app});
const {controls,primaryToolbar,secondaryToolbar}=mountRigViewControls(app,paired,button,chooseInspectionView,()=>{
 if(rigDifference){leaveRigDifference();renderLayout();}
});
const rigInspector=mountRigInspector(screenDom,shell.actRow??undefined,paired);
if(paired){
 clearPairCommentDetails(screenDom);
 app.querySelector('.stage-footer')?.remove();
 for(const selector of ['.review-summary','#checkpoint-detail','#correction-controls','#proposal-boundary','#frame-controls']){
  app.querySelector<HTMLElement>(selector)?.setAttribute('hidden','');
 }
 el('time-label').id='time';el('scrub').setAttribute('aria-label','Shared comparison time');
 for(const id of ['animation-select','frame-label','frame-number','frame-jump','frame-scrub','package-context','block-tab-report-panel']){
  app.querySelector<HTMLElement>('#'+id)?.setAttribute('hidden','');
 }
}
const rigActControls=mountRigActControls(rigInspector.act,el('review-draft-recovery'));
const {rigAsk,sendComments}=rigActControls;
if(paired)mountPairReview(el('inspector-compare'),sendComments,app.querySelector('.view-region-body')!,el('transport'),app.querySelector('.status-readouts')!,el('strip-panel'));
const rigActState:RigActState={pendingAnswers:[],firstPublicationPrompt,recordSaveStateShown:false,jobProgress:null,askSentence:''};
const {editPane,editViewport,editCanvas,viewportState,video:initialVideo,partsCanvas,partsReference}=
 mountRigStagePanes(el,paired,()=>editSide);
let video:HTMLVideoElement|null=initialVideo;
let previousBuildView:ReturnType<typeof createPreviousBuildView>|null=null;
let partsSubject:RigScreenPorts['partsSubject']=null;
let setupPartsPersistence:(()=>Promise<void>)|null=null;
let rigDifference:RigScreenPorts['rigDifference']=null;
let checkpointPair:RigScreenPorts['checkpointPair']=null;
let sceneComposite:RigScreenPorts['sceneComposite'];
let sceneCameraBinding:RigScreenPorts['sceneCameraBinding']=null;
let sceneCameraTrack:RigScreenPorts['sceneCameraTrack']=null;
let drawnSceneCamera:RigScreenPorts['drawnSceneCamera']=null;
let sceneCameraRefusal:string|null=null;
const boundSceneCamera=()=>sceneCameraBinding?.assets===assets?sceneCameraBinding?.bound:null;
const selectedSceneCamera=()=>boundSceneCamera()&&sceneCameraTrack?.animation===animation?sceneCameraTrack:null;
const heldSceneCamera=()=>drawnSceneCamera?.player===player?drawnSceneCamera:null;
const activeScene=()=>!selectedSceneCamera()&&sceneComposite&&data.direction&&(!stageSource||stageSource.url===inspectedModel?.url)?data.direction:undefined;
const sceneBox=()=>{const direction=activeScene();return direction?takeSample(direction,time).box:null;};
const rebuildFramingBoxes=new WeakMap<ModelAssets,PoseBounds>();
// Presenters read the mounted screen's live state. The coordinator still owns transactions and lifetime.
const stage:RigStageContext={
 el,input,select,button,text,message,errorText,option,
 screenDom,screenRoot,shortcutDom,lifecycle,managed,paired,isActive,waitForActive,onScreenLanguage,
 get applyAxis(){return applyAxis;},get chooseAxis(){return chooseAxis;},showInspector,
 get drawPlayer(){return drawPlayer;},get drawRig(){return drawRig;},heldSceneCamera,selectedSceneCamera,currentAuthoredProjection,rigProject,redrawOverlay,
 chestCircles:()=>chestCircles(),chestMarkers:()=>chestMarkers(),chestRegions:()=>chestRegions(),activeSetupBones,
 chooseInspectionView,setView,renderLayout,layoutEligibility,unitScaleMessage,
 showReference,referenceUrl,holdVideoReference,renderSequenceFrame,
 showCheckpointPair,syncCheckpointPair,inspectionBookmark:()=>inspectionBookmark(),
 leavePreviousBuild,leaveRigDifference,get pause(){return pause;},get renderTransport(){return renderTransport;},
 pairAssets,pairOverlays,pairPlayers,pairScales,setEditSide:side=>setEditSide(side),toolSide,
 controls,partsCanvas,
 get viewDisposers(){return viewDisposers;},
 get viewport(){return viewport;},
 get fitCamera(){return fitCamera;},
 get layers(){return layers;},
 get activeInterviewImage(){return activeInterviewImage;},
 set activeInterviewImage(value){activeInterviewImage=value;},
 get activeInterviewImages(){return activeInterviewImages;},
 set activeInterviewImages(value){activeInterviewImages=value;},
 get animationPanel(){return animationPanel;},
 get assets(){return assets;},
 get bonesPanel(){return bonesPanel;},
 get checkpointPair(){return checkpointPair;},
 set checkpointPair(value){checkpointPair=value;},
 get clothPanel(){return clothPanel;},
 get comments(){return comments;},
 get controlledVideoSample(){return controlledVideoSample;},
 set controlledVideoSample(value){controlledVideoSample=value;},
 get cutsPanel(){return cutsPanel;},
 get data(){return data;},
 get disposed(){return disposed;},
 get drawnSceneCamera(){return drawnSceneCamera;},
 get duration(){return duration;},
 set duration(value){duration=value;},
 get editSide(){return editSide;},
 get effectiveView(){return effectiveView;},
 set effectiveView(value){effectiveView=value;},
 get host(){return host;},
 get hostAttached(){return hostAttached;},
 get idlePanel(){return idlePanel;},
 get inDrawRig(){return inDrawRig;},
 get lastOverlay(){return lastOverlay;},
 set lastOverlay(value){lastOverlay=value;},
 get lastPoseFrame(){return lastPoseFrame;},
 set lastPoseFrame(value){lastPoseFrame=value;},
 get mayRender(){return mayRender;},
 get meshEditor(){return meshEditor;},
 get meshPanel(){return meshPanel;},
 get overlays(){return overlays;},
 get pairData(){return pairData;},
 get pairGesture(){return pairScreen.pairGesture;},
 set pairGesture(value){pairScreen.pairGesture=value;},
 get pairMode(){return pairMode;},
 get pairTransport(){return pairTransport;},
 get parts(){return parts;},
 get partsOnly(){return partsOnly;},
 get partsSubject(){return partsSubject;},
 get player(){return player;},
 get playing(){return playing;},
 previousBuildCamera:null,
 previousBuildEnteredFromDifference:false,
 previousBuildSelection:0,
 get previousBuildView(){return previousBuildView;},
 get referenceGeneration(){return referenceGeneration;},
 set referenceGeneration(value){referenceGeneration=value;},
 get referenceInput(){return referenceInput;},
 set referenceInput(value){referenceInput=value;},
 get referenceSize(){return referenceSize;},
 set referenceSize(value){referenceSize=value;},
 get releaseInterview(){return releaseInterview;},
 set releaseInterview(value){releaseInterview=value;},
 get rigDifference(){return rigDifference;},
 set rigDifference(value){rigDifference=value;},
 rigDifferenceFailure:null,
 get rigFieldsPanel(){return rigFieldsPanel;},
 get rigInput(){return rigInput;},
 get seekingControl(){return seekingControl;},
 get selectedPerson(){return selectedPerson;},
 set selectedPerson(value){selectedPerson=value;},
 get sequence(){return sequence;},
 set sequence(value){sequence=value;},
 sequenceSvg:null,
 get switchingSide(){return switchingSide;},
 get time(){return time;},
 get video(){return video;},
 set video(value){video=value;},
 get view(){return view;},
 set view(value){view=value;},
 get weightsView(){return weightsView;},
 get workspace(){return workspace;},
};
const {viewport,installPartsProvider,rigFramingBox}=bindRigStageViewport(stage,viewportState,partsReference,
 ()=>sceneBox()??(assets?rebuildFramingBoxes.get(assets)??null:null),
 managed?{detached:()=>!isActive(),coordinates:()=>lookup('view-coordinates')}:undefined);
function preparePartsProvider():void {partsOnly=true;installPartsProvider();}
const {fitCamera,paneFrame,availableCamera,alignCameras,renderCameraControls,setCameraSync,cameraAction,updateCamera,fitActiveCamera}=viewport;
// First, before any URL use: take the `#cap=` handoff into memory/session storage and strip it.
const disconnectLive=!managed&&!host?connectLiveWindow(access):undefined;
let readOnly: string | null = null;
let actReadOnly: string | null = null;
let data: ReviewResponse;
let directionPanel:ReturnType<typeof bindDirectionPanel>|undefined;
let session: ReviewSession;
let dirty = false;
let saving = false;
let stripBusy = false;
let persistence:RigScreenPorts['persistence']=null,submittedBaseline:ReviewSession|null=null,draftConflict=false,draftStatus:string|null=null;
let checkpoint:RigScreenPorts['checkpoint'];
let assets: ModelAssets | null = null;
let player: RigPlayer | null = null;
let animation = '';
let playing = false;
let time = 0;
/** The clock a scratch build on the stage states for its own animation (a retarget's report frameTimes, #164). */
let stageClock:RigScreenPorts['stageClock']=null;
let duration = 0;
let lastFrame = 0;
/** #346: wall-clock seconds accumulated toward the next fixed playback step. */
let playbackCarry = 0;
let comments:RigScreenPorts['comments']=null;
const recordComments:CommentRow[]=[];
let recordCommentKey='';
/** #1242: pinned parts issues an answered parts verdict carried (startParts owns the set). */
let partsSubmittedIssues:ReadonlySet<string>=new Set();
let localCommentSource:RigScreenPorts['localCommentSource']=null;
const localCommentNotes={rows:[] as {id:string;summary:string}[]};
let view: 'compare' | 'reference' | 'rig' = 'compare';
// Requested layout persists in the source-bound draft; the effective one follows actual load events only.
let rigInput:InputState={state:'pending'},referenceInput:InputState={state:'absent'},effectiveView:RigScreenPorts['effectiveView']=null;
let seekingControl=false;
let parts:PartExplorer|null=null;
let animationPanel:AnimationInspectionPanel|null=null;
let inspectionSourceState:'ready'|'pending'|'failed'='ready';
function refreshAnimationInspection(){if(inspectionSourceState!=='ready'){animationPanel?.unavailable(`ANIMATION_INSPECTION_SOURCE_${inspectionSourceState.toUpperCase()}: current model source is unavailable`);return;}animationPanel?.update(time,duration);animationPanel?.model(partModel,player?.current??'');animationPanel?.update(time,duration);}
let overlays:RigOverlays|null=null;
let chestEditor:RigScreenPorts['chestEditor']=null;
let meshEditor:RigScreenPorts['meshEditor']=null;
/** Setup · Weights (#107): a watch layer over the selected slot's setup-pose mesh. */
let weightsView:RigScreenPorts['weightsView']=null;
/** Setup · Bones (#109): the config's bone anchors on the stage, Check and a whole-rig Apply. */
let bonesPanel:RigScreenPorts['bonesPanel']=null;
let cutsPanel:RigScreenPorts['cutsPanel']=null;
let clothPanel:RigScreenPorts['clothPanel']=null;
/** The hash-verified compiled model document the parts catalog was read from (mesh edit reads attachments from it). */
let partModel:unknown=null;
let stageModelBones:string[]|null=null;
function activeSetupBones():string[]|null{return data?.capabilities?.preRig?stageModelBones:data.feedbackCatalog.bones;}
function hasStageModel():boolean{return Boolean(data.manifest.model||(data?.capabilities?.preRig&&stageSource&&player));}
/** Apply · Rebuild (#99): the inspected model's URL, the producer status, and the applied record while its scratch build is on the stage. */
let inspectedModel:RigScreenPorts['inspectedModel']=null,rebuildStatus:RigScreenPorts['rebuildStatus']=null,appliedOnStage:RigScreenPorts['appliedOnStage']=null,rebuildBusy=false,stageModelHash:string|null=null;
let appearance:ReturnType<typeof bindAppearance>|null=null;

let inspectorTabs:ReturnType<typeof bindInspectorTabs>|null=null;
let inspectorBlocks:RigScreenPorts['inspectorBlocks']=null;
let suspendedPreview=false;
let controlDispose:ReturnType<typeof connectControl>|null=null;
let controlWork=0,hiddenControlPlayback=false;
const mayRender=()=>isActive()||managed&&!disposed&&(controlWork>0||hiddenControlPlayback);
function bindScreenControl(adapter:Parameters<typeof connectControl>[0]):void {
 if(!managed){controlDispose=connectControl(adapter);return;}
 controlDispose=connectControl({...adapter,root:screenRoot,visible:isActive,apply:async(command,signal)=>{
  controlWork++;
  try{await adapter.apply(command,signal);}
  finally{controlWork--;}
 }});
}
const viewDisposers:(()=>void)[]=[];
const layers={images:true,mesh:false,bones:false,meshOpacity:.65};
let chestMapping:CropWorldMapping={available:false,reason:'CHEST_REGION_MAPPING_UNAVAILABLE: no compiled model drawn'};
let setupChestWorld:{x:number;y:number}|null=null;
const readSetupChest=(p:RigPlayer|null):{x:number;y:number}|null=>{if(!p)return null;try{const b=p.bone('chest');return b&&Number.isFinite(b.x)&&Number.isFinite(b.y)?{x:b.x,y:b.y}:null;}catch{return null;}};
const activeChestMapping=():CropWorldMapping=>posedChestMapping(chestMapping,chestPoseOffset(player,setupChestWorld));
let referenceSize: { width: number; height: number } | null = null;
let controlledVideoSample:{media:HTMLVideoElement;position:number;time:number}|null=null;
let referenceGeneration = 0;
let axisInspection = false;
let sequence:RigScreenPorts['sequence']=null;
let selectedPerson = '';
let lastPoseFrame = -1;
const audioPlaying = new Set<HTMLAudioElement>();
const reportView=createReportView({el,select,button,option,text,reportSource:()=>data.report,assetUrl:path=>assetUrl(path),
 catalog:()=>data.feedbackCatalog,pause:()=>pause(),seekMarker:(clip,exact,what)=>seekMarker(clip,exact,what),hasPlayback:()=>!!(player||video||sequence),message,
 selectTarget:target=>{if(target.kind==='bone')animationPanel?.select(target);else parts?.select({side:'single',slot:target.name,mode:parts.value()?.mode??'context'});},
});
// Animate's Environment block: the wind clock advances only with the steps the player takes.
const wind=createWindModel();
let joltQueue:RigScreenPorts['joltQueue']=[],environmentNote='';
const {environmentApplied,gravityValue,useWorld,stageWorld,syncEnvironmentInputs,stepEnvironment:stepWorldEnvironment}=bindEnvironmentInputs(input,wind,()=>joltQueue,()=>renderEnvironment());
/** Animate · Physics tuning (#103): the panel, the inspected model document it maps against, and the check lines of the build on the stage (null: the inspected build, which review has not checked). */
/** Animate · Idle tracks (#104): the panel; its preview drives `player.adjust`. */
let idlePanel:RigScreenPorts['idlePanel']=null;
/** Setup · Rig fields (#110): the panel; its turn dial and the idle preview share `player.adjust` (both run, idle first). */
let rigFieldsPanel:RigScreenPorts['rigFieldsPanel']=null,idleAdjust:BoneAdjust|null=null,dialAdjust:BoneAdjust|null=null;
let turnPad:RigScreenPorts['turnPad']=null,turnAdjust:BoneAdjust|null=null,animAdjust:BoneAdjust|null=null,inDrawRig=false;
function setAdjust(reposeHeld=false):void {
 if(!player||switchingSide)return;
 player.adjust=composeStageAdjust(idleAdjust,dialAdjust,turnAdjust,animAdjust);
 if(paired){
  if(!pairTransport?.playing){
   if(reposeHeld&&player.current)player.seek(player.time);
   player.draw();parts?.present(toolSide());redrawOverlay(true);
  }
  return;
 }
 if(!playing&&!inDrawRig)drawRig(()=>drawPlayer(player!));
}
/** #106: the Setup Mesh panel, and the overlay's last snapshot (bar 1 reads its per-slot triangle count). */
let meshPanel:RigScreenPorts['meshPanel']=null,lastOverlay:RigScreenPorts['lastOverlay']=null,densityStrip:RigScreenPorts['densityStrip']=null;
const physicsPreview=new PhysicsPreview();
let physicsPanel:RigScreenPorts['physicsPanel']=null,inspectedDocument:unknown=null,inspectedDocumentReason:string|null=null,stageCheck:RigScreenPorts['stageCheck']=null;
/** Animate · Readings (#108): the block, the last finished job (its ticks and worst lines), and the run in flight. */
let requirementsPanel:RigScreenPorts['requirementsPanel']=null,retargetPanel:RigScreenPorts['retargetPanel']=null;
let readingsPanel:RigScreenPorts['readingsPanel']=null,readingsJob:RigScreenPorts['readingsJob']=null,readingsBusy=false;

let commentRefusal = false;
function message(value: string, error = false, footerOnly = false, diagnostic?: string): void {
  if(disposed)return;
  commentRefusal = false;
  if(paired){text('message',value);el('message').classList.toggle('error',error);return;}
  if (!error) text('message', value);
  // A view readout (a Difference count) is not the act's state, so it stays in the footer only.
  if (footerOnly && !error) return;
  // A refusal belongs to the act row. Keep the previous status and its tooltip in the footer.
  const reviewMessage=el('review-message');
  const cleared = !error && reviewMessage.classList.contains('error');
  text('review-message', value); reviewMessage.classList.toggle('error', error);
  if (diagnostic) reviewMessage.title = diagnostic;
  if(error&&rigInspector.act.hidden){
    rigInspector.act.hidden=false;
    rigInspector.syncActRow?.();
  }
  if(cleared&&host?.ownerActAccess)syncJobActRow();
}
function reportCommentRefusal(value: string): void {
  message(value, true);
  commentRefusal = true;
}
function clearCommentRefusal(): void {
  if (commentRefusal && typeof el === 'function' && el('review-message').classList.contains('error')) {
    message(sourceTextContent(el('message')));
  }
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  if(managed)lifecycle.signal.throwIfAborted();
  const method = (init?.method ?? 'GET').toUpperCase();
  const hosted = host?.read(path, method); if (hosted) return await hosted as T;
  const route=paired&&path.startsWith('/api/')&&!path.startsWith('/api/compare')&&path!=='/api/access'?pairSidePrefix(editSide)+path.slice('/api'.length):path;
  const request=method==='GET'||method==='HEAD'?init:{...init,headers:access.headers(init?.headers)};
  const signal=managed?(init?.signal?AbortSignal.any([init.signal,lifecycle.signal]):lifecycle.signal):init?.signal;
  try{
   const response=await fetch(access.route(route),managed?{...request,signal}:request);
   if (!response.ok) throw new Error(`${response.status}: ${await response.text()}`);
   return await response.json() as T;
  }finally{if(managed)await waitForActive();}
}

function referenceUrl(reference:Reference):string {return data.explicitReference?.id===reference.id?access.route(data.explicitReference.url):data.sourcePainting?.id===reference.id?access.route(data.sourcePainting.url):assetUrl(reference.path);}

function assetUrl(path: string, base=access.route('/assets/')): string {
  if (!path || path.startsWith('/') || /[\\%?#\x00-\x1f]/.test(path) || /^[a-zA-Z]:/.test(path) || path.split('/').some(part => !part || part === '.' || part === '..')) throw new Error(`Unsupported package asset path: ${path}`);
  return base + path.split('/').map(encodeURIComponent).join('/');
}

function setView(value: typeof view):void {return presentSetView(stage, value);}

function leavePreviousBuild():void {return presentLeavePreviousBuild(stage);}
function chooseInspectionView(id:string):Promise<void> {return presentChooseInspectionView(stage, id);}
function leaveRigDifference():void {return presentLeaveRigDifference(stage);}
function layoutEligibility() {return presentLayoutEligibility(stage);}
function renderLayout():void {return presentRenderLayout(stage);}
function setReferenceInput(value:InputState):void {return presentSetReferenceInput(stage, value);}
function holdVideoReference(media:HTMLVideoElement,generation:number):void {return presentHoldVideoReference(stage, media, generation);}

function renderSequenceFrame():void {return presentRenderSequenceFrame(stage);}

function showReference(id:string,bound?:{name:string;src:string}):Promise<void> {return presentShowReference(stage, id, bound);}

function tick(now: number): void {
  if(!isActive()&&(!hiddenControlPlayback||disposed))return;
  // #356: the scrub box is read before this frame writes anything (a read after the writes forces a layout).
  if (playing) try { holdScrubBox(input('scrub')); tickPlaying(now,!previousBuildView?.active()); } finally { releaseScrubBox(); }
  else tickHeldPhysics(now);
  frameHandle=requestAnimationFrame(tick);
}

function sealedRecordRigReadOnly():string|null {return host?.record&&data?.recordSource?readOnly:null;}

function bind(): void {
  button('strip-export').onclick = () => { void exportStrip(); };
  bindChestForm({el,button,render:renderChest,exportChest});
  // A discarded local draft restores the form after its button's own handler; re-read the tool then.
  for (const id of ['draft-recovery', 'review-draft-recovery']) el(id).addEventListener('click', () => { renderChest(); restoreEnvironment(); physicsPanel?.restore(); bonesPanel?.restore(); cutsPanel?.restore(); clothPanel?.restore(); idlePanel?.restore(); rigFieldsPanel?.restore(); syncCorrectionStage(); });
  for (const id of ['strip-scope', ...paired?[]:['strip-reference'], 'strip-format']) select(id).onchange = () => stripStatus('Selection changed. Check the ranges, animation and reference video before downloading.');
  bindRigReferenceControls(stage);
  const transportControls=rigTransportControls({input,select,button,play:button('play'),text,playing:()=>playing,animation:()=>animation,chooseAnimation,
   playPreview,pause,seek,seekFrame,audioPlaying,stopAudio,syncPlayerLoop,renderIdle,canRepeatIdle});
  transportControls.bindAnimation();
  bindRigSubjectControls(stage,()=>rendererStatus(null,'failed').label);
  transportControls.bindTime();reportView.bind();
  // Saved browser defaults seed a new inspection; explicit links and source drafts restore over them.
  directionPanel=bindDirectionPanel(el('stage-layout'),()=>{
    const inspected=!!inspectedModel&&(!stageSource||stageSource.url===inspectedModel.url);
    const model=player&&stageModelHash?{path:inspected?data.manifest.model!:new URL(stageSource!.url).pathname,sha256:stageModelHash,inspected}:null;
    return {model,revision:data.manifest.revision,sourceHash:data.sourceHash,runtime:data.reviewedSource.runtimeVersion,
      dials:player?turnPad?.state.dials??[]:[],sets:player?.sets().map(set=>set.name)??[],activeSet:select('part-set').value,authored:data.direction,scene:data.scene};
  },name=>{
    const picker=select('part-set');picker.value=name;picker.dispatchEvent(new Event('change',{bubbles:true}));
  });
  directionPanel.show(!!data.direction);
  viewDisposers.push(()=>directionPanel?.dispose());
  bindWorkspace(!!data.manifest.model);
  if(paired){
   for(const side of ['a','b'] as const)pairOverlays[side]=new RigOverlays({canvas:el(side+'-overlay'),rigRoot:el(side+'-root')});
  }else overlays=new RigOverlays({canvas:el<HTMLCanvasElement>('rig-overlay'),rigRoot:el('rig-root')});
  bindRigInspectorTools({el,disposeWithScreen:dispose=>viewDisposers.push(dispose),unavailable:sealedRecordRigReadOnly,renderReadingTicks:()=>renderReadingTicks(),
   chestEditor:bind=>chestEditor=bind({root:screenDom,active:isActive,pane:editPane,canvas:editCanvas,project:()=>player?rigProject():null,mapping:()=>activeChestMapping(),
   job:host?(readOnly||host.direction?'read-only':{
    hasPublishedSpec:()=>!!host?.chestLandmarks?.length,
    seeds:()=>inspectionSourceState==='ready'&&stageModelHash===data.reviewedSource.rig?.sha256&&chestMapping.available?host?.chestLandmarks??[]:[],
    selection:()=>{const part=parts?.value();return part?{slot:part.slot,skin:part.identity?.skin??null,attachment:part.identity?.attachment??null}:null;},
    download:edit=>download('chest-landmarks.json',JSON.stringify(edit,null,2)+'\n','application/json'),
   }):undefined,
   changed:()=>{renderChest();if(host)renderEditDraftState();},download:()=>{void exportChest();},apply:()=>{void applyRebuild();},reset:()=>{void resetRebuild();},message,inspector:()=>selectedInspector(screenDom)}),
   meshEditor:(bind,editRefusal)=>meshEditor=bind({root:screenDom,active:isActive,pane:editPane,canvas:editCanvas,project:()=>player?rigProject():null,mapping:()=>chestMapping,inspector:()=>selectedInspector(screenDom),readOnly:!!editRefusal,source:meshSource,pause,editContext,
   job:host?(host.record||host.direction||!host.access.capability?'read-only':{slots:()=>data.feedbackCatalog.slots??[],modelHash:()=>inspectionSourceState==='ready'&&chestMapping.available?stageModelHash:null}):undefined,changed:()=>{if(host)renderEditDraftState();redrawOverlay(false);},download:doc=>{void exportMesh(doc);},
   apply:(doc,line)=>applyMeshDelta(doc,line),applied:()=>appliedOnStage?.schema==='rig-review-applied/3',resetBuild:()=>resetRebuild(stageWorld()),message,confirm:text=>window.confirm(tr(text)),token:name=>getComputedStyle(document.documentElement).getPropertyValue(name).trim()}),
   weightsView:bind=>weightsView=bind({root:screenDom,pane:editPane,canvas:editCanvas,project:()=>player?rigProject():null,inspector:()=>selectedInspector(screenDom),slot:()=>parts?.value()?.slot??stageDraftSelection?.slot??null,
   model:()=>hasStageModel()?partModel??undefined:null,setup:slot=>assets?setupPoseMesh(assets,partModel,slot,document.createElement('div')):null,changed:()=>redrawOverlay(false),
   token:name=>getComputedStyle(document.documentElement).getPropertyValue(name).trim()}),
   bonesPanel:bind=>bonesPanel=bind({el,root:inputRoot,active:isActive,pane:editPane,canvas:editCanvas,project:()=>player?rigProject():null,mapping:()=>chestMapping,inspector:()=>selectedInspector(screenDom),pause,changed:()=>redrawOverlay(false),saved:()=>persistence?.save(),
   check:checkBones,editContext,apply:async ops=>{await applyBones(ops);},reset:resetBonesBuild,token:name=>getComputedStyle(document.documentElement).getPropertyValue(name).trim()}),
   cutsPanel:bind=>cutsPanel=bind({el,root:inputRoot,active:isActive,pane:editPane,canvas:editCanvas,project:()=>player?rigProject():null,mapping:()=>chestMapping,inspector:()=>selectedInspector(screenDom),pause,changed:()=>redrawOverlay(false),saved:()=>persistence?.save(),
   apply:applyCuts,reset:resetCutsBuild,token:name=>getComputedStyle(document.documentElement).getPropertyValue(name).trim(),route:path=>access.route(path)}),
   clothPanel:bind=>clothPanel=bind({el,root:inputRoot,project:()=>player?rigProject():null,mapping:()=>chestMapping,inspector:()=>selectedInspector(screenDom),pause,changed:()=>redrawOverlay(false),saved:()=>persistence?.save(),
   apply:applyCloth,reset:resetClothBuild,token:name=>getComputedStyle(document.documentElement).getPropertyValue(name).trim()}),
   physicsPanel:bind=>physicsPanel=bind({el,root:inputRoot,preview:edits=>{const before=JSON.stringify(physicsPreview.read()),next=physicsPreview.sync(player,edits);if(player?.current&&!playing&&before!==JSON.stringify(next)){player.repose();drawRig(()=>drawPlayer(player!));}return physicsPreview.read();},previewRead:()=>physicsPreview.read(),apply:async ops=>{await applyPhysics(ops);},reset:resetPhysicsBuild,pane:editPane,saved:()=>persistence?.save(),
   bonePoints:bones=>{if(!player)return null;const project=rigProject(),pane=el('rig-pane').getBoundingClientRect(),view=el('rig-root').parentElement!.getBoundingClientRect(),out=new Map<string,{x:number;y:number}>();for(const name of bones){try{const b=player.bone(name),p=project(b.x,b.y);out.set(name,{x:p.x+view.left-pane.left,y:p.y+view.top-pane.top});}catch{/* a bone this model lacks is not pickable */}}return out;}}),
   meshPanel:bind=>meshPanel=bind({el,pane:editPane,project:()=>player?rigProject():null,mapping:()=>chestMapping,bones:()=>activeSetupBones()??[],
   apply:async(part,entry)=>{await applyMesh(part,entry);},reset:resetMeshBuild,folds:async()=>{await meshFolds();},changed:()=>{redrawOverlay(false);densityStrip?.changed();},saved:()=>persistence?.save(),
   token:name=>getComputedStyle(document.documentElement).getPropertyValue(name).trim()}),
   densityStrip:bind=>densityStrip=bind({part:()=>meshPanel?.part()??null,entry:()=>meshPanel?.entry()??null,build:buildDensityStrip,load:async i=>{await stageLoadStripRow(stageJobs(), i);},back:()=>stageStripBack(stageJobs()),close:closeDensityStrip}),
   idlePanel:bind=>idlePanel=bind({el,root:inputRoot,apply:async(ops,keys)=>{await applyIdle(ops,keys);},reset:resetIdleBuild,pane:editPane,saved:()=>persistence?.save(),
   preview:fn=>{idleAdjust=fn;setAdjust();},
   bonePoints:bones=>{if(!player)return null;const project=rigProject(),out=new Map<string,{x:number;y:number}>();for(const name of bones){try{const b=player.bone(name);out.set(name,project(b.x,b.y));}catch{/* a bone this model lacks has no handle */}}return out;}}),
   rigFieldsPanel:bind=>rigFieldsPanel=bind({el,root:inputRoot,active:isActive,apply:async ops=>{await applyRigFields(ops);},reset:resetRigFieldsBuild,reading:async(bone,relative)=>{await runReadings({readings:[{kind:'angle-range',bone,relative}]});},
   part:()=>parts?.value()?.slot??stageDraftSelection?.slot??null,inspector:()=>selectedInspector(screenDom),pause,saved:()=>persistence?.save(),
   toPane:(x,y)=>{if(!player||!chestMapping.available)return null;const w=chestMapping.toWorld(x,y);return rigProject()(w.x,w.y);},
   toRig:(x,y)=>player&&chestMapping.available?canvasToCrop(rigProject(),chestMapping.toWorld,{x,y}):null,
   slotBox:slot=>{const frame=player?.posedFrame();if(!frame)return null;try{const b=partBounds(frame,slot);if(!b)return null;const project=rigProject(),a=project(b.x,b.y),c=project(b.x+b.width,b.y+b.height);return {left:Math.min(a.x,c.x),right:Math.max(a.x,c.x),top:Math.min(a.y,c.y),bottom:Math.max(a.y,c.y)};}catch{return null;}},
   dial:fn=>{dialAdjust=fn as BoneAdjust|null;setAdjust();},
   hasTurn:()=>{if(!player)return false;try{player.bone(TURN_BONE);return true;}catch{return false;}}}),
   readingsPanel:bind=>readingsPanel=bind({el,run:()=>{void runReadings();},seek:seekReading}),
   retargetPanel:bind=>retargetPanel=bind({el,editContext,apply:body=>applyRetarget(body),reset:()=>{void resetRebuild(stageWorld());},seek:seekReading}),
   requirementsPanel:bind=>requirementsPanel=bind({el,editContext,check:runRequirements,seek:seekReading,animation:()=>animation,slot:()=>parts?.value()?.slot??stageDraftSelection?.slot??null,hash:sha256Hex}),
  });
  bindRigNavigation(stage);
  transportControls.bindRepeat();environmentPanel.bind();
  bindCommentDetailFocus(el,pause);
  bindInspector();
  if(!paired)document.addEventListener('visibilitychange',()=>{if(!isActive())return;if(document.hidden){const resume=playing;pause();suspendedPreview=resume;}else if(suspendedPreview){suspendedPreview=false;void playPreview();}},{signal:lifecycle.signal});
  const resize = viewport.observeResize();
  window.addEventListener('beforeunload', event => { if (isActive()&&(dirty||pairReview?.dirty)) { event.preventDefault(); event.returnValue = ''; } },{signal:lifecycle.signal});
  viewDisposers.push(()=>resize.disconnect());
}

/** The one shell and block binding, for either subject. */
function bindAnimationInspection():void {
 animationPanel=new AnimationInspectionPanel({active:isActive,hideGateBanner:!!host?.direction,readOnlyReason:()=>paired?readOnly:sealedRecordRigReadOnly(),hasTurnDial:()=>inspectionSourceState==='ready'?!!turnPad:undefined,host:el('animation-inspection'),stage:editViewport,project:(x,y)=>rigProject()(x,y),enabled:()=>isActive()&&inspectionSourceState==='ready'&&selectedInspector(screenDom)==='playback'&&!switchingSide,pause,preview:fn=>{animAdjust=fn;if(!player)return;player.adjust=composeStageAdjust(idleAdjust,dialAdjust,turnAdjust,animAdjust);if(!inDrawRig&&player.current&&!playing&&!switchingSide){if(paired){if(!pairTransport?.playing){player.seek(pairTransport?.time??time);player.draw();parts?.present(toolSide());redrawOverlay(true);}}else if(activeScene()||selectedSceneCamera())seek(time);else{player.seek(time);drawRig(()=>drawPlayer(player!));}}},apply:ops=>stageApplyAnimation(stageJobs(), ops),reset:()=>stageResetAnimation(stageJobs()),seek:exact=>{if(!Number.isFinite(exact)||exact<0||exact>duration){message('KEY_TIME_OUT_OF_DOMAIN: no substitute time was used.',true);return;}if(pairTransport)void pairTransport.seekTo(exact);else seekMarker(animation,exact,'Stored key');},select:value=>{const slot=value?.kind==='slot'?value.name:null;if((parts?.value()?.slot??null)!==slot)parts?.select(slot?{side:toolSide(),slot,mode:parts?.value()?.mode??'context'}:null);parts?.highlightBone(value?.kind==='bone'?value.name:null);redrawOverlay(false);}});viewDisposers.push(()=>animationPanel?.dispose());
}

function bindWorkspace(hasModel=false,empty=false):void {
  if(!workspace){
  const layout=screenRoot.querySelector<HTMLElement>('.layout')!;
  viewDisposers.push(communicationDock.attach(layout,el('stage-comment'),isActive,()=>workspace));
  workspace=bindWorkspaceUI({root:screenRoot,regions:{layout,left:screenRoot.querySelector<HTMLElement>('.left-panel')!,main:el('stage-layout').parentElement!,stage:el('stage-layout'),bottom:screenRoot.querySelector<HTMLElement>('.inspector')!,right:communicationDock.panel,columns:{left:'rightWidth',right:'communicationWidth'},rightPending:communicationDock.pending,bottomBound:()=>inspectorBlocks!==null,bottomHasControls:()=>paired&&selectedInspector(screenRoot)==='compare'},language:shell.language!,bottomPanel:rigInspector,changed:fitCamera,defaultTheme:theme=>appearance?.set(theme),currentTheme:()=>appearance?.get()});
  viewport.state.cameraSync=workspace.defaults().defaultCameraSync;input('camera-sync').checked=viewport.state.cameraSync;input('idle-repeat').checked=workspace.defaults().defaultIdleRepeat;
  appearance=bindAppearance(select('settings-theme'),workspace.defaults().theme,managed?isActive:undefined);
  }
  communicationDock.showQuestions(host?.questionSets);
  if(empty)return;
  bindReviewDialog();
  attachStageCommentList(rigInspector.comments.panel,communicationDock.panel,el);
  inspectorBlocks=bindRigInspectorBlocks({root:screenDom,el,paired,recordHasPicture:host?.record?.hasPicture,hasModel,partsOnly,strip:rigInspector.strip,changed:()=>{if(!paired&&!checkpointPair)syncQuestionImage();workspace?.refresh();persistence?.save();}});
  if(paired)inspectorBlocks.activate('compare');
  workspace?.refresh();
}
async function start(): Promise<void> {
  try {
    if(paired){await startOrderedPair();return;}
    if(host?.waiting){
      bindWorkspace(false,true);
      el('rig-pane').hidden=false;el('reference-pane').hidden=false;
      const partStatus=screenRoot.querySelector<HTMLElement>('[data-part-status]')!;
      const loadingCopy=[['message',sourceTextContent(el('message'))],['layout-state',sourceTextContent(el('layout-state'))]] as const,partStatusCopy=sourceTextContent(partStatus);
      for(const id of ['package-title','revision','rig-empty','reference-empty','dirty','message','layout-state'])text(id,'');
      setSourceText(partStatus,'');
      const controls=[...screenRoot.querySelectorAll<HTMLInputElement|HTMLSelectElement|HTMLButtonElement>('input,select,textarea,button')]
        .filter(control=>control.id!=='settings-language').map(control=>({control,disabled:control.disabled}));
      for(const {control}of controls)control.disabled=true;
      renderAskHeadline(t('job.waiting',undefined,'en'));syncJobActRow();
      await workspace?.settle();if(disposed)return;
      const next=await new Promise<RigHost>((resolve,reject)=>{
        lifecycle.signal.addEventListener('abort',()=>reject(new Error('JOB_PRELOAD_CANCELLED')),{once:true});
        host!.attach({publish:resolve,
          message:(value,error,diagnostic)=>message(value,error,false,diagnostic),syncActRow:syncJobActRow,progress:setJobProgress,suspend:()=>{},dispose:disposeScreen});
      });
      if(disposed)return;
      host=next;access=next.access;
      for(const [id,value]of loadingCopy)text(id,value);
      setSourceText(partStatus,partStatusCopy);
      for(const {control,disabled}of controls)control.disabled=disabled;
      if(next.subject==='parts')preparePartsProvider();
    }
    if(host?.record&&!host.record.hasPicture){await startRecord();return;}
    let writes: { capabilityRequired: boolean; control?: boolean };
    const opened=await api<ReviewResponse|PartsSubjectEntry|InterviewSubjectEntry>('/api/review');
    await waitForActive();
    if('subject' in opened&&opened.subject==='interview'){
      await startRecord(opened);
      return;
    }
    const [saved,accessState]=await Promise.all([api<ReviewSession|PartsSubjectSession>('/api/session'),api<{capabilityRequired:boolean;control?:boolean}>('/api/access')]);
    await waitForActive();
    if('subject' in opened&&opened.subject==='parts'){
      if(managed&&!partsOnly)preparePartsProvider();
      await startParts(opened,saved as PartsSubjectSession,accessState);return;
    }
    data=opened as ReviewResponse;session=saved as ReviewSession;writes=accessState;
    if(!host&&data.capabilities.feedback)localCommentSource={publicationId:'local-package:'+data.manifest.id,sourceHash:data.sourceHash};
    const previous=data.manifest?.previousBuild;
    if(previous){
      const base=data.assetsBase==='/assets/'?access.route(data.assetsBase):data.assetsBase;
      previousBuildView=createPreviousBuildView(previous,{el,signal:lifecycle.signal,
        url:path=>new URL(assetUrl(path,base),screenUrl.href).href,
        modelFetch:(url,hash)=>stageLoadInputs(url,hash,lifecycle.signal).fetch});
      viewDisposers.push(previousBuildView.dispose,controls.replaceViewSwitch(inspectionViewSwitch(chooseInspectionView,true,true)));
    }
    // A sealed record rig is the question's picture, so open its existing rig-only view.
    if(host?.record && data.recordSource)view='rig';
    readOnly = host?.unavailable?t('job.refusal.'+host.unavailable):host?.record ? tr('JOB_REVIEW_READ_ONLY') : readOnlyReason(access, writes.capabilityRequired);
    actReadOnly = readOnlyReason(access, writes.capabilityRequired, host?.ownerActAccess);
    if(data.capabilities.preRig&&!host?.record){rigInspector.comments.button.disabled=true;rigInspector.act.hidden=true;}
    submittedBaseline=structuredClone(session);
    text('package-title', data.manifest.title); text('revision', data.manifest.revision); setScreenTitle(`${data.manifest.title} · rig review`); text('source-hash', `source ${data.sourceHash.slice(0, 12)}`);
    select('reference-select').replaceChildren(); for (const reference of data.manifest.references) select('reference-select').append(option(reference.id, `${reference.label} · ${reference.type}`));
    for (const reference of data.manifest.references.filter(item => item.type === 'video')) select('strip-reference').append(option(reference.id, reference.label));
    if (!data.manifest.references.length) { select('reference-select').append(option('', 'No references supplied')); select('reference-select').disabled = true; }
    // Checkpoints and reference fold away when the package supplies neither.
    (el('package-context') as HTMLDetailsElement).open = data.manifest.checkpoints.length > 0 || data.manifest.references.length > 0;
    const sourceFiles = el('source-files'); for (const file of data.manifest.authoring) { const a = document.createElement('a'); a.href = assetUrl(file.path); a.textContent = file.label; a.className = 'source-link'; a.target = '_blank'; a.rel = 'noopener'; sourceFiles.append(a); } if (!data.manifest.authoring.length) sourceFiles.textContent = 'No source files supplied';sourceFiles.parentElement!.hidden=!data.manifest.authoring.length;
    populateChestBones(); bind(); parts=new PartExplorer(el('workspace-left'),el('selected-part'),previous=>{if(rigDifference){leaveRigDifference();renderLayout();}const part=parts?.value();if(!stageCorrectionRebinding&&(previous?.side!==part?.side||previous?.slot!==part?.slot||previous?.mode!==part?.mode))stageDraftRequestToken++;if(player&&inspectionSourceState==='ready')animationPanel?.capture(player,parts?.frame(toolSide()));else animationPanel?.capture(null,undefined);weightsView?.refresh();redrawOverlay(true);meshEditor?.selectionChanged();if(stageCorrectionPart&&!stageCorrectionRebinding&&(part?.slot??null)!==stageCorrectionPart){stageCorrectionPart=null;screenDom.getElementById('stage-draft-label')?.remove();}animationPanel?.fromParts(part?.slot??null);meshPanel?.select(part?.slot??null);if(host)chestEditor?.sync();else if(part&&!stageCorrectionRebinding)void openStageCorrection({part:part.slot,instrument:'selection'});requirementsPanel?.selectionChanged();renderDropNotices();if(part){viewport.state.activeCamera='rig';if(view==='reference')setView('rig');if(selectedInspector(screenDom)!=='playback')showInspector('rig');renderCameraControls();}if(!viewport.state.cameraRestoring&&(previous?.side!==part?.side||previous?.slot!==part?.slot))cameraAction(()=>fitActiveCamera(part?'rig':availableCamera()));persistence?.save();}); bindAnimationInspection(); updateStripControls(); renderCheckpoints(); renderProposals(); renderProvenance(); updateSavedState(); renderCues(); reportView.init();
    if(!host&&!data.capabilities.preRig)renderPendingSubjects([]);
    const requestedId = entryParams.get('checkpoint'),initial=initialReviewSelection(data.manifest,requestedId,data.explicitReference?.id,data.initialAnimation??undefined),first=initial.checkpoint;
    rigInput=data.manifest.model?{state:'pending'}:{state:'absent'};renderLayout();
    // A job rig subject lands in Animate before the model finishes loading (#709).
    if(host)showInspector(data.manifest.model?'playback':'rig',false);
    if(initial.referenceId){select('reference-select').value=initial.referenceId;await showReference(initial.referenceId);}
    await initPlayer(first);
    // initPlayer keeps `player` only after its first draw succeeded; a declared model path alone never counts.
    if(!host?.chestLandmarks?.length)updateChestMapping();
    rigInput=player?{state:'loaded'}:data.manifest.model?{state:'failed',reason:el('rig-empty').textContent||'compiled player unavailable'}:{state:'absent'};renderLayout();
    if (first) await chooseCheckpoint(first,initial); else renderCheckpoint();
    viewport.state.activeCamera=player?'rig':'reference';if(viewport.state.cameraSync)alignCameras();renderTransport();fitCamera();
    if (requestedId && !first) message(`Checkpoint "${requestedId}" is not in this package. Select one from the list.`, true);
    else if (actReadOnly) message(actReadOnly);
    else if (host?.ownerActAccess) message('Not submitted',false,true);
    else message(data.manifest.model ? 'Saves locally. The producer receives no feedback.' : 'No rig supplied. Review the available references and checkpoints.');
    frameHandle=requestAnimationFrame(tick);
    const restored=await setupPersistence();await waitForActive();if(localCommentSource)restoreLocalSentRows(session.feedback,'target');setupComments();renderPendingSubjects(host?.pendingSubjects?.()??[]);if(host?.direction)showRecordComments(true);else if(host?.record&&!data.manifest.model)showRecordComments();await loadRebuildStatus();await waitForActive();void loadRequirements();renderChest();restoreEnvironment();physicsPanel?.restore();bonesPanel?.restore();cutsPanel?.restore();clothPanel?.restore();idlePanel?.restore();rigFieldsPanel?.restore();meshPanel?.restore();void refreshDensityStrip();renderIdle();if(idlePreviewOnOpen(restored,!!host)&&canRepeatIdle()&&automaticIdlePreview(assets?.animations.map(item=>item.name)??[],animation,first,!!requestedId))void playPreview();
    // Only an instance that serves agent control is asked for its config: a plain open has no control endpoint (#164).
    if(!readOnly&&writes.control!==false)bindScreenControl({sourceHash:data.sourceHash,mode:'single',route:access.route,headers:()=>access.headers(),observe:controlState,apply:applyControl,onStatus:value=>text('control-state',value)});
    if(host){
      if(!player&&video){
        await waitReferenceMetadata(video,lifecycle.signal);
        if(video.readyState<2)await mediaReady(video,'loadeddata',lifecycle.signal);
        if(video.seeking)await mediaReady(video,'seeked',lifecycle.signal);
        if(!video.seeking&&video.readyState>=2&&video.currentTime===time)setReferenceInput({state:'loaded'});
      }
      if(!player&&(data.manifest.model||referenceInput.state!=='loaded'))throw new Error('JOB_VISUAL_UNAVAILABLE');
      await restorePublicationNavigation();markScreenReady();
      const screen:JobRigMeshScreen={recordForms:renderRecordForms,pendingSubjects:renderPendingSubjects,progress:setJobProgress,message:(value,error,diagnostic)=>message(value,error,false,diagnostic),syncActRow:syncJobActRow,...host.record?{}:{incompatible:()=>navigationMissing,navigation:()=>({subject:'rig' as const,bookmark:navigationBookmark()})},suspend:suspendScreen,resume:resumeScreen,dispose:disposeScreen,
        hasMeshEdits:()=>!!meshEditor?.hasJobEdits(),meshEdits:async()=>meshEditor?.jobEdits()??null,chestLandmarks:()=>chestEditor?.jobEdits()??null};
      hostAttached=true;host.attach(screen);showInspector(data.manifest.model?'playback':'rig',false);host.displayed();
    }
  } catch (error) { if(disposed)return;message(`Could not open review package: ${errorText(error)}`, true); text('dirty', 'Load failed'); host?.failed(error); }
}
function showCheckpointPair(mode:CheckpointPairMode):Promise<void> {return presentShowCheckpointPair(stage, mode);}

function syncCheckpointPair(keepReplay?:boolean,mode?:CheckpointPairMode):Promise<void> {return presentSyncCheckpointPair(stage, keepReplay, mode);}

function mountCheckpointPair(pair:CheckpointPairView|undefined,mode?:CheckpointPairMode):boolean {return presentMountCheckpointPair(stage, pair, mode);}

function syncQuestionImage():void {return presentSyncQuestionImage(stage);}
/** Record forms take the record section in the right panel (#1041). */
function suspendScreen():void {
 if(suspended||disposed)return;
 stopProgressTimer();
 if(managed)viewport.holdGeometry();
 hiddenControlPlayback=false;
 if(!controlWork&&!partsOnly&&(!host?.record||host.record.hasPicture)){
  if(managed&&paired)pairTransport?.suspend();else pause();
 }
 if(managed){
  persistence?.suspend();comments?.suspend();partsSubject?.suspendComments();turnPad?.suspend();
  resumeGate=new Promise(resolve=>{releaseResume=resolve;});
  if(editorWindow.rigReviewEditor===publicEditor)delete editorWindow.rigReviewEditor;
  suspendedPreview=false;pairScreen.pairGesture=null;++activation;
  screenRoot.inert=true;
 }else{persistence?.dispose();persistence=null;}
 suspended=true;cancelAnimationFrame(frameHandle);
}
async function resumeScreen():Promise<void> {
 if(disposed||!suspended)return;
 if(managed){
  const generation=++activation;
  suspended=false;screenRoot.inert=false;editorWindow.rigReviewEditor=publicEditor;
  releaseResume?.();releaseResume=undefined;resumeGate=undefined;
  if(!screenStarted){if(paired)await pairTransport?.resume();return;}
  await workspace?.settle();
  if(!isActive()||activation!==generation)return;
  setLanguageOnScreen();
  appearance?.set(appearance.get());
  fitCamera();turnPad?.resume();comments?.resume();partsSubject?.resumeComments();
  if(paired)await pairTransport?.resume();
  if(!isActive()||activation!==generation)return;
  persistence?.resume();
  hiddenControlPlayback=false;
  if(!partsOnly&&!paired){cancelAnimationFrame(frameHandle);frameHandle=requestAnimationFrame(tick);}
  return;
 }
 editorWindow.rigReviewEditor=publicEditor;
 const wasInert=screenRoot.inert;let ready=false;screenRoot.inert=true;document.body.removeAttribute('data-ready');
 try{
  await workspace?.settle();
  if(disposed)return;
  if(partsOnly){await setupPartsPersistence?.();if(disposed)return;}
  else if(!host?.record||host.record.hasPicture)await setupPersistence(true);
  suspended=false;if(rigActState.jobProgress)renderAskHeadline();
  if(!partsOnly&&(!host?.record||host.record.hasPicture))frameHandle=requestAnimationFrame(tick);ready=true;
 }finally{screenRoot.inert=ready?wasInert:true;if(ready&&!disposed)markScreenReady();}
}
function disposeScreen():void {checkpointPair?.release();releaseInterview?.();releaseInterview=null;
 if(disposed)return;suspendScreen();disposed=true;lifecycle.abort();releaseResume?.();releaseResume=undefined;
 persistence?.dispose();persistence=null;disconnectLive?.();
 comments?.dispose();partsSubject?.dispose();turnPad?.dispose();inspectorBlocks?.dispose();inspectorTabs?.dispose();
 workspace?.dispose();controlDispose?.();appearance?.dispose();rigInspector.actBar.dispose();shell.dispose();
 viewDisposers.forEach(dispose=>dispose());handoffRefresh.cancel();
 if(paired){
  for(const side of ['a','b'] as const){releasePairThumbnails(side);pairOverlays[side]?.dispose();pairPlayers[side]?.dispose();pairAssets[side]?.dispose();}
  parts=null;
 }else{overlays?.dispose();player?.dispose();assets?.dispose();}
 if(managed){video?.removeAttribute('src');video?.load();}
}
window.addEventListener('pagehide',disposeScreen,{once:true,signal:lifecycle.signal});
/** Old feedback bookmarks keep their inspection mode; only an explicit reveal opens the act. */
function showInspector(name:string,reveal=true):void {if(name==='feedback'){if(reveal)openReview();return;}if(reveal)inspectorTabs?.select(name);else inspectorTabs?.restore(name);}
function bindInspector(partsSubject=false):void {
 inspectorTabs?.dispose();
 rigInspector.row.reveal=()=>workspace?.revealInspector();
 inspectorTabs=bindInspectorTabs(()=>{const mode=inspectorTabs?.state();if(mode)inspectorBlocks?.activate(mode);if(!paired&&!checkpointPair)syncQuestionImage();workspace?.afterTab();renderLayout();if(paired)refreshPairMode();},()=>workspace?.beforeTab(),rigInspector.row);
 viewDisposers.push(bindHeaderModeAvailability({root:screenDom,...partsSubject?{model:false,parts:true}:{model:!!data.manifest.model,preRig:data.capabilities.preRig,parts:!!host?.record&&!data.manifest.model}}));
 for(const mode of screenDom.querySelectorAll<HTMLButtonElement>('[data-mode]'))if(mode.dataset.mode==='rig'||mode.dataset.mode==='playback'||paired&&mode.dataset.mode==='compare')mode.onclick=()=>{
  if(checkpointPair?.replayFor!==undefined)void syncCheckpointPair(false);
  showInspector(mode.dataset.mode!);
 };
}
/** Pause at the held time and reveal the existing act without changing Setup/Animate mode. */
function openReview():void {if(paired)void pairTransport?.pause(true).catch(error=>message(errorText(error),true));else pause();if(!paired&&!partsOnly)syncCorrectionStage();workspace?.revealCommunication();}
function unitScaleMessage(target:CameraTarget):void {return presentUnitScaleMessage(stage, target);}
function bindReviewDialog():void {select('correction-stage').onchange=syncCorrectionStage;describeNativeScale(button('native-one'));}

function currentAuthoredProjection() {return presentCurrentAuthoredProjection(stage);}
function rigProject() {return presentRigProject(stage);}
function redrawOverlay(fresh:boolean):void {return presentRedrawOverlay(stage, fresh);}
/** The pair keeps the source and the rebuild record of each pane when tools follow focus. */
const pairJobsUI=createJobUiState(()=>editSide);
const pairSinks={a:pairJobsUI.sink('a'),b:pairJobsUI.sink('b')};
let pairRebuildOwner:PairSide|null=null;
// Shared cells outlive a suspended screen and are released by disposeScreen.
let hostAttached=false;
let activeInterviewImages:readonly RecordPicture[]|null=null;
let activeInterviewImage:RecordPicture|null=null;
let releaseInterview:(()=>void)|null=null;
let environmentCheckBusy=false;
let stageDocumentSet=false;
let chestFormPart:string|null=null;
let appliedHistory:RigScreenPorts['appliedHistory']=null;
let readoutStage:RigScreenPorts['readoutStage']=null;
let stageSource:RigScreenPorts['stageSource']=null;
let stripView:RigScreenPorts['stripView']=null,densityBusy=false;
let stripPending:RigScreenPorts['stripPending']=null;
let stageCorrectionPart:string|null=null,stageCorrectionRebinding=0,stageDraftRequestToken=0;
let stageDraftSelection:RigScreenPorts['stageDraftSelection']=null;
let refreshStageParts:(()=>void)|null=null;
const ports:RigScreenPorts={
 screenUrl,managed,inputRoot,paired,pairPlayers,pairSidePrefix,toolSide,lifecycle,isActive,
 waitForActive,markScreenReady,setScreenTitle,persistenceOptions,onScreenLanguage,screenDom,chestField,
 el,input,select,button,text,option,errorText,controls,primaryToolbar,secondaryToolbar,rigInspector,
 rigAsk,partsCanvas,partsReference,boundSceneCamera,selectedSceneCamera,heldSceneCamera,activeScene,
 rebuildFramingBoxes,stage,viewport,rigFramingBox,fitCamera,paneFrame,renderCameraControls,updateCamera,
 fitActiveCamera,recordComments,localCommentNotes,refreshAnimationInspection,activeSetupBones,
 hasStageModel,viewDisposers,layers,readSetupChest,activeChestMapping,reportView,wind,
 environmentApplied,gravityValue,useWorld,stageWorld,syncEnvironmentInputs,stepWorldEnvironment,
 physicsPreview,message,reportCommentRefusal,clearCommentRefusal,api,referenceUrl,assetUrl,setView,
 chooseInspectionView,layoutEligibility,renderLayout,renderSequenceFrame,showReference,tick,
 bindWorkspace,showCheckpointPair,mountCheckpointPair,syncQuestionImage,suspendScreen,resumeScreen,
 disposeScreen,showInspector,bindInspector,openReview,currentAuthoredProjection,rigProject,
 redrawOverlay,pairSinks,dispatchSharedControl,rigActControls,rigActState,syncCheckpointPair,
 sendComments,mayRender,alignCameras,leaveRigDifference,sceneBox,leavePreviousBuild,setAdjust,
 holdVideoReference,audioPlaying,
 get feedbackEnvironment(){return feedbackEnvironment;},
 get feedbackSchedule(){return feedbackSchedule;},
 get readingsContext(){return readingsContext;},
 get inDrawRig(){return inDrawRig;},set inDrawRig(value){inDrawRig=value;},
 get drawnSceneCamera(){return drawnSceneCamera;},set drawnSceneCamera(value){drawnSceneCamera=value;},
 get sceneComposite(){return sceneComposite;},set sceneComposite(value){sceneComposite=value;},
 get overlays(){return overlays;},
 get turnAdjust(){return turnAdjust;},set turnAdjust(value){turnAdjust=value;},
 get enableEnvironment(){return enableEnvironment;},
 get clipDuration(){return clipDuration;},
 get referenceGeneration(){return referenceGeneration;},
 get suspendedPreview(){return suspendedPreview;},set suspendedPreview(value){suspendedPreview=value;},
 get lastFrame(){return lastFrame;},set lastFrame(value){lastFrame=value;},
 get playbackCarry(){return playbackCarry;},set playbackCarry(value){playbackCarry=value;},
 get stepEnvironment(){return stepEnvironment;},
 get controlWork(){return controlWork;},
 get renderPendingSubjects(){return renderPendingSubjects;},
 get syncJobActRow(){return syncJobActRow;},
 get setJobProgress(){return setJobProgress;},
 get renderAnswerControls(){return renderAnswerControls;},
 get markDirty(){return markDirty;},
 get updateSavedState(){return updateSavedState;},
 get isSentAlone(){return isSentAlone;},
 get carryRecordRows(){return carryRecordRows;},
 get hasUnsentComments(){return hasUnsentComments;},
 get restoreLocalSentRows(){return restoreLocalSentRows;},
 get renderDraftState(){return renderDraftState;},
 get renderProvenance(){return renderProvenance;},
 get renderCheckpoints(){return renderCheckpoints;},
 get renderCheckpoint(){return renderCheckpoint;},
 get renderTransport(){return renderTransport;},
 get renderReadingTicks(){return renderReadingTicks;},
 get activeFrameClock(){return activeFrameClock;},
 get drawRig(){return drawRig;},
 get drawPlayer(){return drawPlayer;},
 get seekSceneCameraPose(){return seekSceneCameraPose;},
 get authoredControlSeek(){return authoredControlSeek;},
 get chooseAnimation(){return chooseAnimation;},
 get seek(){return seek;},
 get pause(){return pause;},
 get renderCues(){return renderCues;},
 get configureTurnPad(){return configureTurnPad;},
 get stageLoadInputs(){return stageLoadInputs;},
 get sceneCameraError(){return sceneCameraError;},
 get loadSceneCamera(){return loadSceneCamera;},
 get configurePartSets(){return configurePartSets;},
 get createInspectionPlayer(){return createInspectionPlayer;},
 get restartSetupPlayer(){return restartSetupPlayer;},
 get chooseAxis(){return chooseAxis;},
 get applyAxis(){return applyAxis;},
 get isSubmittedFeedback(){return isSubmittedFeedback;},
 get renderProposals(){return renderProposals;},
 get renderCommentDetails(){return renderCommentDetails;},
 get download(){return download;},
 get canRepeatIdle(){return canRepeatIdle;},
 get renderIdle(){return renderIdle;},
 get playPreview(){return playPreview;},
 get feedbackAnimation(){return feedbackAnimation;},
 get editSide(){return editSide;},
 get pairTransport(){return pairTransport;},
 get suspended(){return suspended;},
 get disposed(){return disposed;},
 get frameHandle(){return frameHandle;},set frameHandle(value){frameHandle=value;},
 get navigationMissing(){return navigationMissing;},set navigationMissing(value){navigationMissing=value;},
 get publicEditor(){return publicEditor;},set publicEditor(value){publicEditor=value;},
 get workspace(){return workspace;},
 get host(){return host;},
 get access(){return access;},
 get partsOnly(){return partsOnly;},
 get video(){return video;},
 get previousBuildView(){return previousBuildView;},
 get partsSubject(){return partsSubject;},set partsSubject(value){partsSubject=value;},
 get setupPartsPersistence(){return setupPartsPersistence;},set setupPartsPersistence(value){setupPartsPersistence=value;},
 get rigDifference(){return rigDifference;},
 get checkpointPair(){return checkpointPair;},
 get sceneCameraBinding(){return sceneCameraBinding;},set sceneCameraBinding(value){sceneCameraBinding=value;},
 get sceneCameraTrack(){return sceneCameraTrack;},set sceneCameraTrack(value){sceneCameraTrack=value;},
 get sceneCameraRefusal(){return sceneCameraRefusal;},set sceneCameraRefusal(value){sceneCameraRefusal=value;},
 get readOnly(){return readOnly;},set readOnly(value){readOnly=value;},
 get actReadOnly(){return actReadOnly;},set actReadOnly(value){actReadOnly=value;},
 get data(){return data;},
 get directionPanel(){return directionPanel;},
 get session(){return session;},set session(value){session=value;},
 get dirty(){return dirty;},set dirty(value){dirty=value;},
 get saving(){return saving;},set saving(value){saving=value;},
 get stripBusy(){return stripBusy;},set stripBusy(value){stripBusy=value;},
 get pairData(){return pairData;},
 get pairReview(){return pairReview;},
 get persistence(){return persistence;},set persistence(value){persistence=value;},
 get submittedBaseline(){return submittedBaseline;},
 get draftConflict(){return draftConflict;},set draftConflict(value){draftConflict=value;},
 get draftStatus(){return draftStatus;},set draftStatus(value){draftStatus=value;},
 get checkpoint(){return checkpoint;},set checkpoint(value){checkpoint=value;},
 get assets(){return assets;},set assets(value){assets=value;},
 get player(){return player;},set player(value){player=value;},
 get animation(){return animation;},set animation(value){animation=value;},
 get playing(){return playing;},set playing(value){playing=value;},
 get time(){return time;},set time(value){time=value;},
 get stageClock(){return stageClock;},set stageClock(value){stageClock=value;},
 get duration(){return duration;},set duration(value){duration=value;},
 get comments(){return comments;},set comments(value){comments=value;},
 get recordCommentKey(){return recordCommentKey;},set recordCommentKey(value){recordCommentKey=value;},
 get partsSubmittedIssues(){return partsSubmittedIssues;},set partsSubmittedIssues(value){partsSubmittedIssues=value;},
 get localCommentSource(){return localCommentSource;},set localCommentSource(value){localCommentSource=value;},
 get view(){return view;},set view(value){view=value;},
 get rigInput(){return rigInput;},set rigInput(value){rigInput=value;},
 get referenceInput(){return referenceInput;},set referenceInput(value){referenceInput=value;},
 get effectiveView(){return effectiveView;},set effectiveView(value){effectiveView=value;},
 get seekingControl(){return seekingControl;},set seekingControl(value){seekingControl=value;},
 get parts(){return parts;},set parts(value){parts=value;},
 get animationPanel(){return animationPanel;},
 get inspectionSourceState(){return inspectionSourceState;},set inspectionSourceState(value){inspectionSourceState=value;},
 get chestEditor(){return chestEditor;},
 get meshEditor(){return meshEditor;},
 get weightsView(){return weightsView;},
 get bonesPanel(){return bonesPanel;},
 get cutsPanel(){return cutsPanel;},
 get clothPanel(){return clothPanel;},
 get partModel(){return partModel;},set partModel(value){partModel=value;},
 get stageModelBones(){return stageModelBones;},set stageModelBones(value){stageModelBones=value;},
 get inspectedModel(){return inspectedModel;},set inspectedModel(value){inspectedModel=value;},
 get rebuildStatus(){return rebuildStatus;},set rebuildStatus(value){rebuildStatus=value;},
 get appliedOnStage(){return appliedOnStage;},set appliedOnStage(value){appliedOnStage=value;},
 get rebuildBusy(){return rebuildBusy;},set rebuildBusy(value){rebuildBusy=value;},
 get stageModelHash(){return stageModelHash;},set stageModelHash(value){stageModelHash=value;},
 get appearance(){return appearance;},
 get inspectorBlocks(){return inspectorBlocks;},
 get hiddenControlPlayback(){return hiddenControlPlayback;},set hiddenControlPlayback(value){hiddenControlPlayback=value;},
 get chestMapping(){return chestMapping;},set chestMapping(value){chestMapping=value;},
 get setupChestWorld(){return setupChestWorld;},set setupChestWorld(value){setupChestWorld=value;},
 get referenceSize(){return referenceSize;},
 get controlledVideoSample(){return controlledVideoSample;},set controlledVideoSample(value){controlledVideoSample=value;},
 get axisInspection(){return axisInspection;},set axisInspection(value){axisInspection=value;},
 get sequence(){return sequence;},
 get selectedPerson(){return selectedPerson;},set selectedPerson(value){selectedPerson=value;},
 get lastPoseFrame(){return lastPoseFrame;},set lastPoseFrame(value){lastPoseFrame=value;},
 get joltQueue(){return joltQueue;},set joltQueue(value){joltQueue=value;},
 get environmentNote(){return environmentNote;},set environmentNote(value){environmentNote=value;},
 get idlePanel(){return idlePanel;},
 get rigFieldsPanel(){return rigFieldsPanel;},
 get idleAdjust(){return idleAdjust;},
 get dialAdjust(){return dialAdjust;},
 get turnPad(){return turnPad;},set turnPad(value){turnPad=value;},
 get animAdjust(){return animAdjust;},
 get meshPanel(){return meshPanel;},
 get lastOverlay(){return lastOverlay;},
 get densityStrip(){return densityStrip;},
 get physicsPanel(){return physicsPanel;},
 get inspectedDocument(){return inspectedDocument;},set inspectedDocument(value){inspectedDocument=value;},
 get inspectedDocumentReason(){return inspectedDocumentReason;},set inspectedDocumentReason(value){inspectedDocumentReason=value;},
 get stageCheck(){return stageCheck;},set stageCheck(value){stageCheck=value;},
 get requirementsPanel(){return requirementsPanel;},
 get retargetPanel(){return retargetPanel;},
 get readingsPanel(){return readingsPanel;},
 get readingsJob(){return readingsJob;},set readingsJob(value){readingsJob=value;},
 get readingsBusy(){return readingsBusy;},set readingsBusy(value){readingsBusy=value;},
 get commentRefusal(){return commentRefusal;},set commentRefusal(value){commentRefusal=value;},
 get hostAttached(){return hostAttached;},set hostAttached(value){hostAttached=value;},
 get activeInterviewImages(){return activeInterviewImages;},
 get activeInterviewImage(){return activeInterviewImage;},set activeInterviewImage(value){activeInterviewImage=value;},
 get validateSealedPictureMark(){return validateSealedPictureMark;},
 get manifestReferenceMatches(){return manifestReferenceMatches;},
 get recordPictures(){return recordPictures;},
 get checkpointPairTile(){return checkpointPairTile;},
 get inspectControlTime(){return inspectControlTime;},
 get numericView(){return numericView;},
 get inspectionBinding(){return inspectionBinding;},
 get inspectionBookmark(){return inspectionBookmark;},
 get restoreInspection(){return restoreInspection;},
 get navigationBookmark(){return navigationBookmark;},
 get inspectionReferenceInfo(){return inspectionReferenceInfo;},
 get inspectionTimeLimit(){return inspectionTimeLimit;},
 get chestRegions(){return chestRegions;},
 get chestCircles(){return chestCircles;},
 get chestMarkers(){return chestMarkers;},
 get populateChestBones(){return populateChestBones;},
 get updateChestMapping(){return updateChestMapping;},
 get renderChest(){return renderChest;},
 get applyEnvironment(){return applyEnvironment;},
 get clipMoved(){return clipMoved;},
 get environmentCheckBusy(){return environmentCheckBusy;},set environmentCheckBusy(value){environmentCheckBusy=value;},
 get stageDocumentSet(){return stageDocumentSet;},set stageDocumentSet(value){stageDocumentSet=value;},
 get boneSetup(){return boneSetup;},
 get chestFormPart(){return chestFormPart;},set chestFormPart(value){chestFormPart=value;},
 get rebindChestPart(){return rebindChestPart;},
 get loadRebuildStatus(){return loadRebuildStatus;},
 get appliedHistory(){return appliedHistory;},set appliedHistory(value){appliedHistory=value;},
 get readoutStage(){return readoutStage;},set readoutStage(value){readoutStage=value;},
 get stageSource(){return stageSource;},set stageSource(value){stageSource=value;},
 get stripView(){return stripView;},set stripView(value){stripView=value;},
 get densityBusy(){return densityBusy;},set densityBusy(value){densityBusy=value;},
 get stripPending(){return stripPending;},set stripPending(value){stripPending=value;},
 get stageCorrectionPart(){return stageCorrectionPart;},set stageCorrectionPart(value){stageCorrectionPart=value;},
 get stageCorrectionRebinding(){return stageCorrectionRebinding;},set stageCorrectionRebinding(value){stageCorrectionRebinding=value;},
 get stageDraftRequestToken(){return stageDraftRequestToken;},set stageDraftRequestToken(value){stageDraftRequestToken=value;},
 get stageDraftSelection(){return stageDraftSelection;},set stageDraftSelection(value){stageDraftSelection=value;},
 get refreshStageParts(){return refreshStageParts;},
 get canManageApplied(){return canManageApplied;},
 get draftInspectedTarget(){return draftInspectedTarget;},
 get draftScratchTarget(){return draftScratchTarget;},
 get prepareStageDraftBuild(){return prepareStageDraftBuild;},
 get openStageCorrection(){return openStageCorrection;},
 get pairRebuildOwner(){return pairRebuildOwner;},
 get setEditSide(){return setEditSide;},
 get pairMode(){return pairMode;},
 get readSideJobState(){return readSideJobState;},
 get loadPairRebuildStatus(){return loadPairRebuildStatus;},
 get pairHandoffs(){return pairHandoffs;},
 get refreshPairApplied(){return refreshPairApplied;},
 get pairStageJobs(){return pairStageJobs;},
 get sideBuilds(){return sideBuilds;},
 get pairRequirements(){return pairRequirements;},
 get pairFolds(){return pairFolds;},
};
// The mount owns the draw and frame callbacks so they can be observed independently.
const playerScreen=bindPlayerScreen(ports);
let {drawRig}=playerScreen;
const {
 drawPlayer,configureTurnPad,stageLoadInputs,sceneCameraError,loadSceneCamera,configurePartSets,
 createInspectionPlayer,restartSetupPlayer,initPlayer
}=playerScreen;
const playback=bindPlaybackScreen(ports);
let {tickPlaying}=playback;
const {
 renderTransport,renderReadingTicks,feedbackAnimation,activeFrameClock,seekFrame,seekSceneCameraPose,
 authoredControlSeek,chooseAnimation,seek,stopAudio,pause,renderCues,seekMarker,seekReading,
 tickHeldPhysics,chooseAxis,applyAxis,syncPlayerLoop,canRepeatIdle,renderIdle,playPreview
}=playback;
const {
 renderPendingSubjects,syncJobActRow,setJobProgress,stopProgressTimer,renderAskHeadline,
 renderAnswerControls,markDirty,updateSavedState,isSentAlone,carryRecordRows,hasUnsentComments,
 renderEditDraftState,restoreLocalSentRows,renderDraftState,renderProvenance,renderCheckpoints,
 chooseCheckpoint,renderCheckpoint,isSubmittedFeedback,renderProposals,renderCommentDetails,
 syncCorrectionStage,download
}=bindFeedbackScreen(ports);
const {
 canManageApplied,draftInspectedTarget,draftScratchTarget,prepareStageDraftBuild,openStageCorrection
}=bindStageDraft(ports);
const {exportStrip,stripStatus,updateStripControls}=bindStripExport(ports);
const jobs=bindStageJobsScreen(ports);
const {chestRegions,chestCircles,chestMarkers,populateChestBones,updateChestMapping,renderChest,
 exportChest,rebindChestPart}=jobs.chest;
const {environmentInputs,stepEnvironment,applyEnvironment,environmentPanel,renderEnvironment,
 clipDuration,checkAnimation,worldFor,clipMoved,feedbackSchedule,restoreEnvironment,feedbackEnvironment,
 enableEnvironment,refreshPhysics}=jobs.environment;
const {loadRebuildStatus,showRebuildStatus,handoffRefresh,refreshApplied,renderDropNotices,
 rigStageJobState,rigStageJobs,stageJobs,renderAppliedBlocks,renderApplied,appliedStatus,applyRebuild,
 resetRebuild,applyRetarget}=jobs.builds;
const {boneSetup,applyPhysics,runReadings,readingsContext,loadRequirements,runRequirements,checkBones,
 applyBones,applyCuts,applyCloth,resetClothBuild,resetCutsBuild,resetBonesBuild,applyRigFields,
 resetRigFieldsBuild,resetPhysicsBuild,applyIdle,resetIdleBuild}=jobs.panels;
const {meshSource,exportMesh,applyMeshDelta,applyMesh,resetMeshBuild,renderStrip,refreshDensityStrip,
 buildDensityStrip,closeDensityStrip,meshFolds}=jobs.mesh;
const {
 controlState,applyControl,inspectControlTime,numericView,inspectionBinding,inspectionBookmark,
 restoreInspection,navigationBookmark,inspectionReferenceInfo,inspectionTimeLimit,waitReferenceMetadata,
 setupPersistence
}=bindInspectionScreen(ports);
const {
 startParts,showRecordComments,startRecord,validateSealedPictureMark,manifestReferenceMatches,
 recordPictures,checkpointPairTile,renderRecordForms,restorePublicationNavigation,commentPreviewRefusal,
 commentCaptureRefusal,setupComments
}=bindRecordScreen(ports);

function applyControlLayers(value:{images:boolean;meshes:boolean;bones:boolean}):void {
 Object.assign(layers,{images:value.images,mesh:value.meshes,bones:value.bones});
 input('layer-images').checked=layers.images;input('layer-mesh').checked=layers.mesh;input('layer-bones').checked=layers.bones;
 redrawOverlay(false);
}
function dispatchSharedControl(command:ControlCommand,signal:AbortSignal,draftBusy:()=>boolean,layersAvailable:boolean):boolean {
 if(signal.aborted)throw new Error('CONTROL_SUPERSEDED');
 switch(command.type){
  case 'animation':
  case 'time':
  case 'playback':if(draftBusy())throw new Error('CONTROL_DRAFT_BUSY: preserve review draft');return false;
  case 'theme':appearance?.set(command.value);return true;
  case 'layout':fitCamera();return true;
  case 'camera-sync':setCameraSync(command.value);return true;
  case 'layers':
   if(!layersAvailable)throw new Error('CONTROL_LAYERS_UNAVAILABLE');
   applyControlLayers(command);return true;
  default:return false;
 }
}

const pairScreen=bindPairScreen({
  pairSinks,runReadings,api,pairSidePrefix,handoffRefresh,
  rigStageJobState,showRebuildStatus,renderApplied,rigStageJobs,stageWorld,useWorld,worldFor,
  checkAnimation,screenUrl,refreshDensityStrip,appliedStatus,renderAppliedBlocks,stage,pairJobsUI,
  viewport,inputRoot,populateChestBones,refreshPhysics,refreshAnimationInspection,updateChestMapping,
  renderReadingTicks,loadRequirements,renderStrip,applyEnvironment,setAdjust,environmentApplied,
  renderEnvironment,pairThumbnails,assetUrl,readSetupChest,stageLoadInputs,createInspectionPlayer,
  boneSetup,stepEnvironment,paneFrame,applyControlLayers,canRepeatIdle,pairToolBusy,dispatchSharedControl,
  updateCamera,commentPreviewRefusal,commentCaptureRefusal,openReview,persistenceOptions,
  renderChest,restoreEnvironment,setScreenTitle,bind,bindAnimationInspection,renderDropNotices,
  cameraAction,fitActiveCamera,mayRender,clipMoved,sendComments,download,updateStripControls,
  environmentInputs,syncEnvironmentInputs,refreshApplied,renderIdle,playPreview,markScreenReady,
  bindScreenControl,
 get inspectedModel(){return inspectedModel;},set inspectedModel(value){inspectedModel=value;},
 get stageSource(){return stageSource;},set stageSource(value){stageSource=value;},
 get stageModelHash(){return stageModelHash;},set stageModelHash(value){stageModelHash=value;},
 get rebuildStatus(){return rebuildStatus;},set rebuildStatus(value){rebuildStatus=value;},
 get appliedOnStage(){return appliedOnStage;},set appliedOnStage(value){appliedOnStage=value;},
 get stageCheck(){return stageCheck;},set stageCheck(value){stageCheck=value;},
 get appliedHistory(){return appliedHistory;},set appliedHistory(value){appliedHistory=value;},
 get stripPending(){return stripPending;},set stripPending(value){stripPending=value;},
 get stripView(){return stripView;},set stripView(value){stripView=value;},
 get readoutStage(){return readoutStage;},set readoutStage(value){readoutStage=value;},
 get partModel(){return partModel;},set partModel(value){partModel=value;},
 get inspectionSourceState(){return inspectionSourceState;},set inspectionSourceState(value){inspectionSourceState=value;},
 get setupChestWorld(){return setupChestWorld;},set setupChestWorld(value){setupChestWorld=value;},
 get inspectedDocument(){return inspectedDocument;},set inspectedDocument(value){inspectedDocument=value;},
 get inspectedDocumentReason(){return inspectedDocumentReason;},set inspectedDocumentReason(value){inspectedDocumentReason=value;},
 get stageDocumentSet(){return stageDocumentSet;},set stageDocumentSet(value){stageDocumentSet=value;},
 get chestFormPart(){return chestFormPart;},set chestFormPart(value){chestFormPart=value;},
 get readingsJob(){return readingsJob;},set readingsJob(value){readingsJob=value;},
 get stageClock(){return stageClock;},set stageClock(value){stageClock=value;},
 get pairData(){return pairData;},set pairData(value){pairData=value;},
 get meshPanel(){return meshPanel;},
 get requirementsPanel(){return requirementsPanel;},
 get editSide(){return editSide;},set editSide(value){editSide=value;},
 get chestEditor(){return chestEditor;},
 get animationPanel(){return animationPanel;},
 get rebuildBusy(){return rebuildBusy;},set rebuildBusy(value){rebuildBusy=value;},
 get pairRebuildOwner(){return pairRebuildOwner;},set pairRebuildOwner(value){pairRebuildOwner=value;},
 get comments(){return comments;},set comments(value){comments=value;},
 get access(){return access;},
 get retargetPanel(){return retargetPanel;},
 get cutsPanel(){return cutsPanel;},
 get clothPanel(){return clothPanel;},
 get parts(){return parts;},set parts(value){parts=value;},
 get readOnly(){return readOnly;},set readOnly(value){readOnly=value;},
 get switchingSide(){return switchingSide;},set switchingSide(value){switchingSide=value;},
 get player(){return player;},set player(value){player=value;},
 get physicsPanel(){return physicsPanel;},
 get editRevision(){return editRevision;},set editRevision(value){editRevision=value;},
 setData:value=>{data=value;},
 get assets(){return assets;},set assets(value){assets=value;},
 get overlays(){return overlays;},set overlays(value){overlays=value;},
 get idleAdjust(){return idleAdjust;},set idleAdjust(value){idleAdjust=value;},
 get dialAdjust(){return dialAdjust;},set dialAdjust(value){dialAdjust=value;},
 get animAdjust(){return animAdjust;},set animAdjust(value){animAdjust=value;},
 get turnAdjust(){return turnAdjust;},set turnAdjust(value){turnAdjust=value;},
 get meshEditor(){return meshEditor;},
 get weightsView(){return weightsView;},
 get bonesPanel(){return bonesPanel;},
 get idlePanel(){return idlePanel;},
 get rigFieldsPanel(){return rigFieldsPanel;},
 get readingsPanel(){return readingsPanel;},
 get pairTransport(){return pairTransport;},set pairTransport(value){pairTransport=value;},
 get time(){return time;},set time(value){time=value;},
 get persistence(){return persistence;},set persistence(value){persistence=value;},
 get disposed(){return disposed;},
 get activation(){return activation;},
 get duration(){return duration;},set duration(value){duration=value;},
 get joltQueue(){return joltQueue;},
 get turnPad(){return turnPad;},set turnPad(value){turnPad=value;},
 get appearance(){return appearance;},
 get pairReview(){return pairReview;},set pairReview(value){pairReview=value;},
 get stripBusy(){return stripBusy;},
 get video(){return video;},
 get hiddenControlPlayback(){return hiddenControlPlayback;},set hiddenControlPlayback(value){hiddenControlPlayback=value;},
 get workspace(){return workspace;},
 get inspectorBlocks(){return inspectorBlocks;},
 get draftConflict(){return draftConflict;},set draftConflict(value){draftConflict=value;},
 get animation(){return animation;},set animation(value){animation=value;},
 get actReadOnly(){return actReadOnly;},set actReadOnly(value){actReadOnly=value;},
 get referenceSize(){return referenceSize;},set referenceSize(value){referenceSize=value;},
});
const {setEditSide,pairMode,startOrderedPair,releasePairThumbnails,refreshPairMode,readSideJobState,
  loadPairRebuildStatus,pairHandoffs,refreshPairApplied,pairStageJobs,sideBuilds,pairRequirements,
  pairFolds}=pairScreen;
if(isActive())editorWindow.rigReviewEditor=publicEditor;
const ready=start().then(async()=>{
 if(!managed||disposed)return;
 try{await waitForActive();await workspace?.settle();await waitForActive();}
 catch(error){if(!disposed)throw error;return;}
 screenStarted=true;persistence?.resume();turnPad?.resume();comments?.resume();partsSubject?.resumeComments();markScreenReady();
});
return {dispose:disposeScreen,suspend:suspendScreen,resume:resumeScreen,ready};
}

// Package entries mount directly; the live host invokes the rig composition for each publication.
if (!rigHost()) {
  const root = document.getElementById('app');
  if (root?.dataset.reviewScreen === 'workspace') mountOwnerWorkspace(root,mountRigScreen);
  else if (/^\/jobs\/[^/]+\/$/.test(location.pathname)) void mountJobScreen(document.body);
  else mountRigScreen();
}
