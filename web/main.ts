import {rigHost,type CheckpointPairView,type RigHost} from './rig-host.ts';
import {cameraFromSignature,cameraSignature} from './camera-view.ts';
import {advanceTake,applyTakeStep,bindScenePlates,loadScenePlates,takeSample,type TakeStep,paintAuthoredRig,drawPlayer as presentDrawPlayer} from './scene-plates.ts';
import type {InterviewSubjectEntry} from '../src/joined-project.ts';
import {mountJobScreen,mediaReady,jobSubmissionRefusal} from './job-session.ts';
import {mountOwnerWorkspace} from './owner-workspace.ts';
import type {CompareResponse} from '../src/compare.ts';
import {bindPairTransport,type PairSide} from './pair-transport.ts';
import {bindPairReview,mountPairReview} from './pair-review.ts';
import {compareSeekStep} from '../src/compare-playhead.ts';
import {partsIssueComments,parsePartsIssue,type PartsIssue} from '../src/parts-comment.ts';
import type {JobRigMeshHost,JobRigMeshScreen} from './job-rig-screen.ts';
import {bindPartsSubject,type PartsSubjectEntry,type PartsSubjectSession,leaveRigDifference as presentLeaveRigDifference} from './parts-viewport-provider.ts';
import {rigWorkspaceMarkup,rigReviewDialogMarkup as rigFeedbackMarkup} from '../src/rig-workspace-markup.ts';
import {bindDirectionPanel} from './direction-panel.ts';
import type {DirectionInspection} from '../src/direction-inspection.ts';
import {feedbackContextComments,requireFeedbackFrames} from '../src/stage-comment.ts';
import {attachStageCommentList,bindCommentDetailFocus,bindStageComments,clearPairCommentDetails,renderCheckpointCommentDetail,renderCommentProposals,renderCommentProvenance,renderFeedbackDetails,setStageCommentCount,syncCommentCorrectionStage,type CommentRow} from './stage-comments.ts';
import {discoverTurnDials} from '../src/turn-pad.ts';
import {bindTurnPad,type TurnPad} from './turn-pad.ts';
import {PartExplorer,loadPartModel,partBounds,partCatalog} from './part-selection.ts';
import {AnimationInspectionPanel} from './animation-inspection.ts';
import {formatSeconds} from './format-seconds.ts';
import {PartThumbnails,pageRegionTable} from './part-thumbnails.ts';
import {CanvasRenderer,loadModel,RigPlayer,type BoneAdjust,type ModelAssets,type PoseBounds} from '@rig-c/play';
import {bindSceneCamera,sceneCameraProjection,ComposedTakeError,SCENE_CAMERA_REPORT_MAX_BYTES,type BoundSceneCamera,type SceneCameraFrame} from '@rig-c/play/composed-take';
import {type CameraTarget} from './viewport-controller.ts';
import {pairedViewportId,setView as presentSetView,chooseInspectionView as presentChooseInspectionView,layoutEligibility as presentLayoutEligibility,renderLayout as presentRenderLayout,bindRigNavigation,mountRigStagePanes,bindRigStageViewport} from './viewport-pair.ts';
import {createPreviousBuildView,leavePreviousBuild as presentLeavePreviousBuild} from './previous-build-view.ts';
import {rendererStatus} from './renderer-status.ts';
import {panelMake,inspectionViewSwitch,bindAppearance,bindInspectorTabs,initialIdleAnimation,automaticIdlePreview,idlePreviewOnOpen,describeLayerToggles,unitScaleMessage as presentUnitScaleMessage,bindRigReferenceControls,bindRigSubjectControls,mountRigViewControls,describeNativeScale} from './view-controls.ts';
import {RigOverlays,type OverlaySnapshot,redrawOverlay as presentRedrawOverlay} from './rig-overlays.ts';
import {type MeshPanel} from './mesh-panel.ts';
import {type DensityStripPanel,type DensityStripViewLike} from './density-strip-panel.ts';
import {bindChestForm,canvasToCrop,chestField as readChestField,chestPoseOffset,posedChestMapping,type ChestEditor} from './chest-editor.ts';
import {sha256Hex,type MeshEditor} from './mesh-editor.ts';
import {setupPoseMesh,type WeightsView} from './weights-view.ts';
import {type BonesPanel} from './bones-panel.ts';
import {type CutsPanel} from './cuts-panel.ts';
import {type ClothPanel} from './cloth-panel.ts';
import {type AppliedAnimation,type AppliedRetarget,stageApplyAnimation,stageLoadStripRow,stageResetAnimation,stageStripBack,createJobUiState,type AppliedHistoryView,type AppliedDelta,type AppliedPatch,type AppliedRecord,type RebuildStatusView} from './rebuild-client.ts';
import {type RetargetPanel} from './retarget-panel.ts';
import {type CropWorldMapping} from '../src/chest-regions.ts';
import {mountWorkspaceShell,mountStatusBar,bindWorkspaceUI,bindHeaderModeAvailability,mountCommunicationDock,selectedInspector,type WorkspaceUI} from './workspace-ui.ts';
import {applyDomI18n,setSourceAttribute,setSourceText,sourceTextContent,onLanguageChange,t,tr} from './i18n.ts';
import {holdScrubBox,releaseScrubBox} from './scrub-box.ts';
import {mountRigInspector,mountRigActControls,bindRigAct,mountCompareInspector,bindRigInspectorBlocks,bindRigInspectorTools,rigTransportControls,createRigSound,renderRigTransport,renderRigFrameTransport,type InspectorBlocks,type RigActState} from './inspector-blocks.ts';
import {connectControl} from './control.ts';
import {connectLiveWindow} from './live-connection.ts';
import {pageInstanceAccess,readOnlyReason,type InstanceAccess} from './instance-access.ts';
import {type ControlCommand} from '../src/control.ts';
import {type InputState,type SingleLayout} from '../src/comparison-eligibility.ts';
import {type PersistenceConnection} from './inspection-persistence.ts';
import {initialPlayerAnimation} from '../src/animation-selection.ts';
import {initialReviewSelection} from '../src/open-selection.ts';
import type {Checkpoint,Json,Reference} from '../src/manifest.ts';
import type {Feedback,ReviewSession} from '../src/session.ts';
import {timeAtFrame,transportClock,type StageClock} from '../src/frame-clock.ts';
import {createReportView} from './report-view.ts';
import type {StripInterval,StripRequest} from '../src/strip.ts';
import {createWindModel,type JoltStep} from '../src/environment.ts';
import {createReadingSeek,createReadingTickPlacement,type ReadingsJobView,type ReadingsPanel} from './readings-panel.ts';
import {bindEnvironmentInputs,type ClipMove} from './environment-world.ts';
import {type RequirementsPanel} from './requirements-panel.ts';
import type {CheckSummary} from '../src/applied-context.ts';
import {type PhysicsPanel} from './physics-panel.ts';
import {type IdlePanel} from './idle-panel.ts';
import {composeStageAdjust,PhysicsPreview} from './preview.ts';
import {advancePlayback,cueDue} from './playback-clock.ts';
import {type RigFieldsPanel} from './rig-fields-panel.ts';
import {TURN_BONE} from '../src/rig-fields.ts';
import {setReferenceInput as presentSetReferenceInput,holdVideoReference as presentHoldVideoReference,renderSequenceFrame as presentRenderSequenceFrame,showReference as presentShowReference,showCheckpointPair as presentShowCheckpointPair,syncCheckpointPair as presentSyncCheckpointPair,mountCheckpointPair as presentMountCheckpointPair,syncQuestionImage as presentSyncQuestionImage,type CheckpointPairMode,type CheckpointPairState,type PoseSequence,type RecordPicture} from './reference-pane.ts';
import {currentAuthoredProjection as presentCurrentAuthoredProjection,rigProject as presentRigProject} from './rig-viewport-provider.ts';
import {type RigStageContext,type AuthoredRigFrame,type RigDifferenceView} from './rig-stage-context.ts';
import {bindPairScreen} from './pair-screen.ts';
import type {RigScreenPorts,ReviewResponse} from './rig-screen-ports.ts';
import {bindStageDraft} from './stage-draft.ts';
import {bindStageJobsScreen} from './stage-jobs-screen.ts';
import {bindInspectionScreen} from './inspection-screen.ts';
import {bindRecordScreen} from './record-screen.ts';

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
let pairData:CompareResponse|null=null,pairTransport:ReturnType<typeof bindPairTransport>|null=null,pairReview:ReturnType<typeof bindPairReview>|null=null;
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
let commentSendState:'idle'|'sent'='idle';let commentSending=false;
const rowStoreCache=new Map<string,{key:string;rows:Record<string,string>}>();
const rigActState:RigActState={pendingAnswers:[],firstPublicationPrompt,recordSaveStateShown:false,jobProgress:null,askSentence:''};
const {editPane,editViewport,editCanvas,viewportState,video:initialVideo,partsCanvas,partsReference}=
 mountRigStagePanes(el,paired,()=>editSide);
let video:HTMLVideoElement|null=initialVideo;
let previousBuildView:ReturnType<typeof createPreviousBuildView>|null=null;
let partsSubject:ReturnType<typeof bindPartsSubject>|null=null;
let setupPartsPersistence:(()=>Promise<void>)|null=null;
let rigDifference:RigDifferenceView|null=null;
let checkpointPair:CheckpointPairState|null=null;
let sceneComposite:ReturnType<typeof bindScenePlates>|undefined;
let sceneCameraBinding:{bound:BoundSceneCamera;assets:ModelAssets}|null=null;
let sceneCameraTrack:SceneCameraFrame|null=null;
let drawnSceneCamera:AuthoredRigFrame|null=null;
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
 applyAxis,chooseAxis,showInspector,
 drawPlayer,drawRig,heldSceneCamera,selectedSceneCamera,currentAuthoredProjection,rigProject,redrawOverlay,
 chestCircles:()=>chestCircles(),chestMarkers:()=>chestMarkers(),chestRegions:()=>chestRegions(),activeSetupBones,
 chooseInspectionView,setView,renderLayout,layoutEligibility,unitScaleMessage,
 showReference,referenceUrl,holdVideoReference,renderSequenceFrame,
 showCheckpointPair,syncCheckpointPair,inspectionBookmark:()=>inspectionBookmark(),
 leavePreviousBuild,leaveRigDifference,pause,renderTransport,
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
let persistence:PersistenceConnection|null=null,submittedBaseline:ReviewSession|null=null,draftConflict=false,draftStatus:string|null=null;
let checkpoint: Checkpoint | undefined;
let assets: ModelAssets | null = null;
let player: RigPlayer | null = null;
let animation = '';
let playing = false;
let heldPhysicsFailed = false;
let time = 0;
/** The clock a scratch build on the stage states for its own animation (a retarget's report frameTimes, #164). */
let stageClock: StageClock | null = null;
let duration = 0;
let lastFrame = 0;
/** #346: wall-clock seconds accumulated toward the next fixed playback step. */
let playbackCarry = 0;
let comments:ReturnType<typeof bindStageComments>|null=null;
const recordComments:CommentRow[]=[];
let recordCommentKey='';
/** #1242: record rows as an answered record act carried them, by id; a row written or edited after it is unsent. */
let answerInFlightRows:readonly CommentRow[]=[];let recordAnswered=false;
/** #1242: pinned parts issues an answered parts verdict carried (startParts owns the set). */
let partsSubmittedIssues:ReadonlySet<string>=new Set();
let localCommentSource:{publicationId:string;sourceHash:string;jobId?:undefined;draftId?:undefined;previousPublicationId?:undefined}|null=null;
let localCommentAttempt:{key:string;sendId:string}|null=null;
const localCommentNotes={rows:[] as {id:string;summary:string}[]};
let view: 'compare' | 'reference' | 'rig' = 'compare';
// Requested layout persists in the source-bound draft; the effective one follows actual load events only.
let rigInput:InputState={state:'pending'},referenceInput:InputState={state:'absent'},effectiveView:SingleLayout|null=null;
let playbackIntent=0,desiredPlay=false,seekingControl=false;
let parts:PartExplorer|null=null;
let animationPanel:AnimationInspectionPanel|null=null;
let inspectionSourceState:'ready'|'pending'|'failed'='ready';
function refreshAnimationInspection(){if(inspectionSourceState!=='ready'){animationPanel?.unavailable(`ANIMATION_INSPECTION_SOURCE_${inspectionSourceState.toUpperCase()}: current model source is unavailable`);return;}animationPanel?.update(time,duration);animationPanel?.model(partModel,player?.current??'');animationPanel?.update(time,duration);}
let overlays:RigOverlays|null=null;
let chestEditor:ChestEditor|null=null;
let meshEditor:MeshEditor|null=null;
/** Setup · Weights (#107): a watch layer over the selected slot's setup-pose mesh. */
let weightsView:WeightsView|null=null;
/** Setup · Bones (#109): the config's bone anchors on the stage, Check and a whole-rig Apply. */
let bonesPanel:BonesPanel|null=null;
let cutsPanel:CutsPanel|null=null;
let clothPanel:ClothPanel|null=null;
/** The hash-verified compiled model document the parts catalog was read from (mesh edit reads attachments from it). */
let partModel:unknown=null;
let stageModelBones:string[]|null=null;
function activeSetupBones():string[]|null{return data?.capabilities?.preRig?stageModelBones:data.feedbackCatalog.bones;}
function hasStageModel():boolean{return Boolean(data.manifest.model||(data?.capabilities?.preRig&&stageSource&&player));}
/** Apply · Rebuild (#99): the inspected model's URL, the producer status, and the applied record while its scratch build is on the stage. */
let inspectedModel:{url:string;prefix:string;sha256:string}|null=null,rebuildStatus:RebuildStatusView|null=null,appliedOnStage:AppliedRecord|AppliedPatch|AppliedDelta|AppliedRetarget|AppliedAnimation|null=null,rebuildBusy=false,stageModelHash:string|null=null;
let appearance:ReturnType<typeof bindAppearance>|null=null;

let inspectorTabs:ReturnType<typeof bindInspectorTabs>|null=null;
let inspectorBlocks:InspectorBlocks|null=null;
let idleHeld=false;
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
const rigAct=bindRigAct(rigInspector,rigActControls,{
 paired,state:rigActState,host:()=>host,notice:el('review-message'),suspended:()=>suspended,disposed:()=>disposed,
 commentHost,hasUnsentContent:()=>hasUnsentContent(),hasSentComments:()=>Object.keys(sentAloneRows()).length>0,
 readDraft:()=>({saving,draftConflict,actReadOnly,draftStatus,dirty,commentSending,commentSendState,updatedAt:session?.updatedAt}),
 readSend:()=>({readOnly,pendingComment:!!(partsOnly?partsSubject:comments)?.hasPendingComment?.(),partsLoading:partsOnly&&rigInput.state!=='loaded'}),
 restoring:()=>!!persistence?.restoring(),refreshDraftState:renderDraftState,
 syncCheckpointPair:()=>{void syncCheckpointPair();},refreshVerdictComments:()=>{comments?.refresh();partsSubject?.refreshComments();},
});
const {renderPendingSubjects,syncJobActRow,setJobProgress,stopProgressTimer,renderAskHeadline,renderAnswerControls}=rigAct;
if(host)viewDisposers.push(onScreenLanguage(()=>{if(host?.checkpointPairs&&checkpointPair)renderLayout();if(rigActState.jobProgress&&!rigActState.pendingAnswers.length)renderAskHeadline();}));
const layers={images:true,mesh:false,bones:false,meshOpacity:.65};
let chestMapping:CropWorldMapping={available:false,reason:'CHEST_REGION_MAPPING_UNAVAILABLE: no compiled model drawn'};
let setupChestWorld:{x:number;y:number}|null=null;
const readSetupChest=(p:RigPlayer|null):{x:number;y:number}|null=>{if(!p)return null;try{const b=p.bone('chest');return b&&Number.isFinite(b.x)&&Number.isFinite(b.y)?{x:b.x,y:b.y}:null;}catch{return null;}};
const activeChestMapping=():CropWorldMapping=>posedChestMapping(chestMapping,chestPoseOffset(player,setupChestWorld));
let referenceSize: { width: number; height: number } | null = null;
let controlledVideoSample:{media:HTMLVideoElement;position:number;time:number}|null=null;
let referenceGeneration = 0;
let axisInspection = false;
let sequence: PoseSequence | null = null;
let selectedPerson = '';
let lastPoseFrame = -1;
const audioPlaying = new Set<HTMLAudioElement>();
const reportView=createReportView({el,select,button,option,text,reportSource:()=>data.report,assetUrl:path=>assetUrl(path),
 catalog:()=>data.feedbackCatalog,pause,seekMarker,hasPlayback:()=>!!(player||video||sequence),message,
 selectTarget:target=>{if(target.kind==='bone')animationPanel?.select(target);else parts?.select({side:'single',slot:target.name,mode:parts.value()?.mode??'context'});},
});
// Animate's Environment block: the wind clock advances only with the steps the player takes.
const wind=createWindModel();
let joltQueue:JoltStep[]=[],environmentNote='';
const {environmentApplied,gravityValue,useWorld,stageWorld,syncEnvironmentInputs,stepEnvironment:stepWorldEnvironment}=bindEnvironmentInputs(input,wind,()=>joltQueue,()=>renderEnvironment());
/** Animate · Physics tuning (#103): the panel, the inspected model document it maps against, and the check lines of the build on the stage (null: the inspected build, which review has not checked). */
/** Animate · Idle tracks (#104): the panel; its preview drives `player.adjust`. */
let idlePanel:IdlePanel|null=null;
/** Setup · Rig fields (#110): the panel; its turn dial and the idle preview share `player.adjust` (both run, idle first). */
let rigFieldsPanel:RigFieldsPanel|null=null,idleAdjust:BoneAdjust|null=null,dialAdjust:BoneAdjust|null=null;
let turnPad:TurnPad|null=null,turnAdjust:BoneAdjust|null=null,animAdjust:BoneAdjust|null=null,inDrawRig=false;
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
let meshPanel:MeshPanel|null=null,lastOverlay:OverlaySnapshot|null=null,densityStrip:DensityStripPanel|null=null;
const physicsPreview=new PhysicsPreview();
let physicsPanel:PhysicsPanel|null=null,inspectedDocument:unknown=null,inspectedDocumentReason:string|null=null,stageCheck:{lines:string[];check:CheckSummary|null}|null=null;
/** Animate · Readings (#108): the block, the last finished job (its ticks and worst lines), and the run in flight. */
let requirementsPanel:RequirementsPanel|null=null,retargetPanel:RetargetPanel|null=null;
let readingsPanel:ReadingsPanel|null=null,readingsJob:ReadingsJobView|null=null,readingsBusy=false;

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

function markDirty(): void {
  dirty = true;
  updateSavedState();
}

function updateSavedState(): void {
  if (saving) { text('review-message', ''); el('review-message').classList?.toggle('error', false); }
  text('dirty', dirty ? 'Unsubmitted changes' : session.updatedAt ? 'Submitted' : 'Not submitted');
  el('dirty').classList.toggle('dirty', dirty);
  renderDraftState();
  renderAnswerControls();
}

/** #1226: the publication the screen's comments are bound to; #1242: rig and parts verdict comments, direction or record. */
const commentBinding=()=>host?.verdictComments??host?.direction??host?.record??(typeof localCommentSource!=='undefined'?localCommentSource:null);
/** #1226/#1242: a live rig, direction, parts or record screen can send its comments without an ask. */
function commentHost():boolean {return !!commentBinding()&&(!!host?.submitComments||typeof localCommentSource!=='undefined'&&!!localCommentSource);}
/** #1226: rows sent on their own as act@10, by id with the exact content sent. Such a row is shown Submitted and
 * is never sent again inside a later act (CONTRACT §1). Bound to the displayed publication and source. */
function sentAloneRows(store='rig-review-sent-alone/1'):Record<string,string> {
  const binding=commentBinding(),key=binding?`${store}:${binding.publicationId}:${binding.sourceHash}`:'';
  let cached=rowStoreCache.get(store);
  if(cached?.key!==key){
    const rows:Record<string,string>={};
    try{const stored=key?JSON.parse(localStorage.getItem(key)??'{}'):{};
      if(stored&&typeof stored==='object'&&!Array.isArray(stored))for(const [id,json] of Object.entries(stored))if(typeof json==='string')rows[id]=json;}catch{/* in memory only */}
    cached={key,rows};rowStoreCache.set(store,cached);
  }
  return cached.rows;
}
function isSentAlone(row:{id:string}):boolean {
  const sent=sentAloneRows();
  return typeof localCommentSource!=='undefined'&&localCommentSource
    ? Object.hasOwn(sent,row.id) : sent[row.id]===JSON.stringify(row);
}
function markSentAlone(rows:readonly {id:string}[],store='rig-review-sent-alone/1'):void {
  const sent=sentAloneRows(store);for(const row of rows)sent[row.id]=JSON.stringify(row);
  const key=rowStoreCache.get(store)?.key;
  try{if(key)localStorage.setItem(key,JSON.stringify(sent));}catch{/* in memory only */}
}
/** #1242: rows a successful record answer carried, by id with the exact content, kept across reloads. Rows the
 * answer did not carry (written later, or while it was in flight) stay for Send comments. */
const answerCarriedStore='rig-review-answer-carried/1';
const isAnswerCarried=(row:{id:string})=>sentAloneRows(answerCarriedStore)[row.id]===JSON.stringify(row);
/** The rows the record answer being submitted carries; committed only when that answer is saved. Draft saves read
 * the same words, so the snapshot holds still while an answer is in flight. */
function carryRecordRows(rows:readonly CommentRow[]):readonly CommentRow[] {
  if(host?.record&&host.recordSubmission?.()!=='sending')answerInFlightRows=rows.map(row=>structuredClone(row));
  return rows;
}
function commitAnswerCarried():void {
  if(answerInFlightRows.length)markSentAlone(answerInFlightRows,answerCarriedStore);
  answerInFlightRows=[];
}
const unsentFeedback=()=>(session?.feedback??[]).filter(row=>!isSubmittedFeedback(row.id));
/** #1242: what Send comments carries on this screen: rows neither sent on their own nor carried by an answered act. */
function unsentComments():{feedback:Feedback[];general:{id:string;summary:string}[];issues:PartsIssue[]} {
  const fresh=(row:{id:string})=>!isSentAlone(row);
  if((host?.direction||host?.record)&&typeof recordComments!=='undefined'){
    const rows=recordComments.filter(row=>fresh(row)&&!isAnswerCarried(row));
    return {feedback:rows.filter(row=>'target' in row) as Feedback[],issues:rows.filter(row=>'schema' in row) as unknown as PartsIssue[],
      general:rows.filter(row=>!('target' in row)&&!('schema' in row))};
  }
  const general=(host?.verdictComments?.rows??(typeof localCommentNotes!=='undefined'?localCommentNotes.rows:[])).filter(fresh);
  if(typeof partsOnly!=='undefined'&&partsOnly)return {feedback:[],general,issues:(partsSubject?.issues()??[]).filter(issue=>fresh(issue)&&!partsSubmittedIssues.has(issue.id))};
  return {feedback:unsentFeedback(),general,issues:[]};
}
const hasUnsentComments=()=>{const unsent=unsentComments();return unsent.feedback.length+unsent.general.length+unsent.issues.length>0;};
/** #1231: a pending Edit Mesh or chest edit is content Send comments carries, as an unsent comment is. */
const hasUnsentContent=()=>hasUnsentComments()||!!host?.canSubmitMeshEdits?.();
/** An edit draft changes the answer controls and, beside Send comments, the save state (#1231). */
const renderEditDraftState=()=>commentHost()?renderDraftState():renderAnswerControls();
/** #1226: Send comments sends the screen's unsent comments as one act@10. #1242: bound once for every screen that
 * holds the act bar (rig, direction, parts and record), not by the rig workspace alone. */
sendComments.onclick=async()=>{
  if(managed&&!isActive()||!commentHost()||sendComments.disabled||saving)return;
  // The rig workspace's saved-state renderer reads its session; parts and a record without a picture have none.
  const savedState=()=>session?updateSavedState():renderDraftState();
  const composer=typeof partsOnly!=='undefined'&&partsOnly?partsSubject:comments;
  if(composer?.hasPendingComment?.()&&!await composer.commitDraft())return;
  if(managed&&!mayRender())return;
  const {feedback,general:generalRows,issues}=unsentComments(),general=generalRows.map(row=>row.summary);
  if(!feedback.length&&!general.length&&!issues.length&&!host?.canSubmitMeshEdits?.())return;
  // A new attempt replaces the previous refusal in the shared act row.
  if(typeof el==='function'&&el('review-message').classList.contains('error'))message(sourceTextContent(el('message')));
  saving=true;commentSending=true;savedState();
  let failure:ReturnType<typeof jobSubmissionRefusal>|null=null;
  try{
    const local=typeof localCommentSource!=='undefined'?localCommentSource:null;
    const sent=local
      ? await saveLocalComments(local.sourceHash,feedback,general,issues)
      : await host!.submitComments!(structuredClone(feedback),general,structuredClone(issues));
    // Sent rows stay in the list and show Submitted, pinned and general alike.
    markSentAlone([...feedback,...generalRows,...issues]);
    commentSendState='sent';dirty=hasUnsentContent();
    if(disposed)return;
    comments?.refresh();if(typeof partsSubject!=='undefined')partsSubject?.refreshComments();if(session)renderProposals();if(sent)message(sent);
    if(managed)void persistence?.save();
  }catch(error){
    if(disposed)return;
    failure=jobSubmissionRefusal(error);
    if(typeof localCommentSource!=='undefined'&&localCommentSource&&error instanceof Error)failure.title=error.message;
    message(failure.text,true);
  }
  finally{
    saving=false;commentSending=false;
    if(!disposed){savedState();if(failure)rigInspector.actBar.setSaveState({kind:'failed',text:failure.text,title:failure.title});}
  }
};
async function saveLocalComments(sourceHash:string,feedback:readonly Feedback[],general:readonly string[],issues:readonly PartsIssue[]):Promise<string> {
  const comments=[...feedbackContextComments(feedback),...partsIssueComments(issues),...general.map(text=>({text}))];
  const value={comments},key=JSON.stringify({sourceHash,value});
  if(localCommentAttempt?.key!==key)localCommentAttempt={key,sendId:crypto.randomUUID()};
  const {sendId}=localCommentAttempt;
  const response=await fetch(access.route('/api/local-comments'),{
    method:'POST',headers:access.headers({'Content-Type':'application/json'}),
    body:JSON.stringify({sourceHash,sendId,value}),
  });
  const result=await response.json() as {error?:string;sendId?:string};
  if(!response.ok){
    if(response.status<500)localCommentAttempt=null;
    throw new Error(result.error??'JOB_ACT_INVALID');
  }
  if(result.sendId!==sendId)throw new Error('JOB_ACT_INVALID');
  localCommentAttempt=null;
  return '';
}
/** Rehydrate the shared sent-row cache for a local screen after navigation in the same browser. */
function restoreLocalSentRows<Row extends Feedback|PartsIssue>(rows:Row[],type:'target'|'schema'):void {
  for(const [id,raw] of Object.entries(sentAloneRows())){
    if(rows.some(row=>row.id===id))continue;
    try{
      const row=JSON.parse(raw);
      if(row&&row.id===id&&type in row)rows.push(type==='schema'?parsePartsIssue(row,false,true,false) as Row:row);
    }catch{/* Invalid browser cache has no authority. */}
  }
}
function renderDraftState(): void {
  if(paired)return;
  const recordSubmission=host?.recordSubmission?.();
  // #1242: the rows an answered record act carried are not sent again by Send comments.
  if(host?.record){
    if(recordSubmission==='submitted'&&!recordAnswered)commitAnswerCarried();
    recordAnswered=recordSubmission==='submitted';
  }
  rigAct.renderDraftState(recordSubmission);
}

function renderProvenance(): void {
  renderCommentProvenance({el,text},session);
}
viewDisposers.push(onScreenLanguage(()=>{if(session)renderProvenance();}));

function renderCheckpoints(): void {
  const list = el('checkpoints'); list.replaceChildren();
  for (const point of data.manifest.checkpoints) {
    const item = document.createElement('button'); item.type = 'button'; item.className = 'checkpoint';
    item.setAttribute('aria-current', String(point.id === checkpoint?.id));
    const label = document.createElement('span'); label.textContent = point.title;
    item.append(label); item.onclick = () => { void chooseCheckpoint(point); }; list.append(item);
  }
  if (!data.manifest.checkpoints.length) list.textContent = 'No checkpoints supplied.';
}

async function chooseCheckpoint(point: Checkpoint,initial?:{referenceId?:string;updateUrl:boolean}): Promise<void> {
  pause(); checkpoint = point; axisInspection = false;
  if(!host&&initial?.updateUrl!==false){
   const url=managed?screenUrl:new URL(location.href);url.searchParams.set('checkpoint',point.id);
   if(!managed)history.replaceState(null,'',url);
  }
  if (point.animation) chooseAnimation(point.animation);
  time = point.time ?? 0;
  const referenceId=initial?.referenceId??point.reference;
  if (referenceId && select('reference-select').value !== referenceId) {
    select('reference-select').value = referenceId; await showReference(referenceId);
  }
  viewport.state.zoom = Math.min(8, Math.max(.25, point.camera?.zoom ?? 1));
  if(viewport.state.cameraSync)viewport.state.activeCamera=player?'rig':'reference';
  viewport.state.cameraCenter = point.camera ? { x: point.camera.x, y: point.camera.y } : null;
  // A checkpoint without its own camera opens at Fit, held until the panes are measured and until someone moves it.
  if(point.camera)viewport.cancelFit();else viewport.requestFit();
  seek(time);
  if (point.axis && player && !input('axis-value').disabled) {
    select('axis-select').value = point.axis.id; chooseAxis(); input('axis-value').value = String(point.axis.value); applyAxis();
  }
  if(viewport.state.cameraSync)alignCameras();fitCamera(); renderCheckpoint(); renderCheckpoints();
}

function renderCheckpoint(): void {
  renderCheckpointCommentDetail({el,text},checkpoint,id=>session.checkpoints[id]?.note);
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

function renderTransport(): void {
 if(paired)return;
 refreshAnimationInspection();
 renderRigTransport({input,play:button('play'),text,time,duration,sourceStart:sequence&&!previousBuildView?.active()?sequence.frames[0]!.t:undefined,hasPlayback:!!(player||video||sequence)});
 renderFrameTransport();renderReadingTicks();idlePanel?.place(duration);physicsPanel?.refreshPreview();
}
const placeReadingTicks=createReadingTickPlacement(()=>input('scrub'),()=>readingsPanel);
const renderReadingTicks=(force=false)=>placeReadingTicks(readingsJob,animation,duration,force);

function feedbackAnimation(): string | null { return player && player.current !== animation ? null : animation || null; }

function renderFrameTransport(): void {
 renderRigFrameTransport({el,input,text,active:activeTransportClock(),time,hasPlayer:!!player,animation:player?.current??animation,
  takeDuration:host?.direction&&data.direction?data.direction.take.duration:undefined,report:data.report});
}

function activeTransportClock() {
  if(activeScene())return null;
  const active = player && player.current !== animation ? '' : animation;
  const clock=transportClock({ clock: data.report?.clock, animation: data.report?.animation, frameClocks: data.feedbackCatalog?.frameClocks }, active, !!player, stageClock, stageModelHash);
  return clock?{...clock,time:heldSceneCamera()?.frame.compiledSeconds??time}:null;
}
function activeFrameClock() { return activeScene()?null:activeTransportClock()?.clock ?? null; }

function seekFrame(frame: number): void {
  const compiled = timeAtFrame(activeFrameClock(), frame);
  if (compiled === null) { message('Select an integer frame within the explicit clock bounds.', true); renderFrameTransport(); return; }
  const track=selectedSceneCamera();
  const exact=track&&compiled<=track.compiledSeconds?(compiled===track.compiledSeconds?track.authoredSeconds:
   boundSceneCamera()!.sample(track.animation,{basis:'compiled',seconds:compiled})!.authoredSeconds):compiled;
  pause();
  if ((track?compiled>track.compiledSeconds:duration>0&&exact>duration) || (video && video.readyState >= 1 && Number.isFinite(video.duration) && exact > video.duration)) { message(`F${frame} maps to ${exact} s, outside the current reference range. The requested time was not changed.`, true); renderFrameTransport(); return; }
  seek(exact);
  message(`F${frame} · Explicit time ${exact} s${!player && !video && !sequence ? ' (No playback reference · time display only)' : ''}`);
}

function drawRig(action:()=>void,previousFrame?:'seek'|((view:NonNullable<typeof previousBuildView>)=>void)):void {
 if(managed&&!mayRender())return;
 if(rigDifference&&rigDifference.assets!==assets){leaveRigDifference();renderLayout();}
 inDrawRig=true;
 try{
  const previousCamera=heldSceneCamera();
  const box=sceneBox();if(box&&player?.renderer instanceof CanvasRenderer)player.renderer.viewport=box;
  action();
  const track=selectedSceneCamera();
  const entry=track&&player?.entry(0);
  if(track&&entry?.animation===track.animation&&player){
   const frame=boundSceneCamera()!.sample(track.animation,!entry.loop&&entry.animationTime===track.compiledSeconds
    ?{endpoint:'terminal'}:{basis:'compiled',seconds:entry.animationTime})!;
   const renderer=player.renderer;
   if(!(renderer instanceof CanvasRenderer))throw new ComposedTakeError('SCENE_CAMERA_VIEW_INVALID',
    t('camera.rendererRequired',[t('DOM renderer')]));
   const drawn={player,frame,projection:sceneCameraProjection(frame),canvas:renderer.canvas,pose:player.posedFrame()};
   paintAuthoredRig(drawn,drawn.pose);
   drawnSceneCamera=drawn;
  }else drawnSceneCamera=null;
  sceneCameraRefusal=null;
  if(box&&player)sceneComposite?.draw(player,box);
  parts?.present(toolSide());chestEditor?.syncJobTarget();
  if(player&&previousBuildView?.active()){
   try{
    if(typeof previousFrame==='function')previousFrame(previousBuildView);
    else previousBuildView.present(player,previousFrame==='seek');
   }catch(error){leavePreviousBuild();renderLayout();message(errorText(error),true);}
  }
  if(box||!!previousCamera!==!!heldSceneCamera()||previousCamera&&track&&previousCamera.frame.output!==track.output)viewport.fitCamera();
  if(player&&inspectionSourceState==='ready')animationPanel?.capture(player,parts?.frame(toolSide()));else animationPanel?.capture(null,undefined);
  text('renderer-state',rendererStatus(player?.renderer??null,'succeeded').label);redrawOverlay(true);
 }
 catch(error){
  animationPanel?.capture(null,undefined);overlays?.clear();text('renderer-state',rendererStatus(null,'failed').label);
  if(selectedSceneCamera()){
   drawnSceneCamera=null;sceneCameraRefusal=sceneCameraError(error);
   if(player?.renderer instanceof CanvasRenderer)player.renderer.canvas.style.visibility='hidden';
   throw new Error(sceneCameraRefusal,{cause:error});
  }
  throw error;
 }
 finally{inDrawRig=false;}
}


function drawPlayer(current:RigPlayer):void {return presentDrawPlayer(stage, current);}

function candidateTake(name:string):DirectionInspection['take']|undefined {
 const direction=data?.direction;
 return direction?.candidateClip===name?direction.take:undefined;
}

function seekSceneCameraPose(current:RigPlayer,seconds:number):void {
 const track=selectedSceneCamera();
 const take=candidateTake(animation);
 if(!track&&!take){current.seek(seconds);return;}
 const terminal=seconds===(track?.authoredSeconds??take?.duration);
 const loop=(track?.loop??take?.loop??false)&&!terminal;
 const compiled=track
  ?boundSceneCamera()!.sample(track.animation,terminal?{endpoint:'terminal'}:{basis:'authored',seconds})!.compiledSeconds
  :terminal?clipDuration(animation):seconds*current.timeScale;
 if(current.entry(0)?.loop!==loop)current.play(animation,{loop});
 current.seek(compiled);
}

function authoredControlSeek():((seconds:number)=>void)|undefined {
 return (selectedSceneCamera()||candidateTake(animation))&&player?seconds=>drawRig(()=>{
  seekSceneCameraPose(player!,seconds);
  drawPlayer(player!);
 },'seek'):undefined;
}

function chooseAnimation(name: string, move: ClipMove = { kind: 'choose' }): void {
  const candidateClip=data.direction?.candidateClip;
  if(candidateClip&&name!==candidateClip)return;
  if(rigDifference){leaveRigDifference();renderLayout();}
  const wasAuthored=!!selectedSceneCamera();
  const oldFrame=boundSceneCamera()?paneFrame('rig'):null;
  const inspection=oldFrame?cameraSignature(viewport.paneCamera('rig'),oldFrame):null;
  pause(); animation = name; axisInspection = false; el('angle-panel').hidden = true;
  const runtimeAnimation = assets?.animations.find(item => item.name === name);
  sceneCameraTrack=runtimeAnimation?boundSceneCamera()?.sample(name,{endpoint:'terminal'})??null:null;
  const track=selectedSceneCamera();
  const take=candidateTake(name);
  duration = track?.authoredSeconds??take?.duration??activeScene()?.take.duration??clipDuration(name);
  select('animation-select').value = name;
  // #191: the wind restarts before the clip's first frame is drawn, so the paused stage shows the schedule's t=0 world.
  time = 0; const scene=activeScene();if(!scene)clipMoved(move);
  if (player && runtimeAnimation) {
    restartSetupPlayer(wasAuthored!==!!track);
    // Camera-free takes step the ordinary player on the authored clock while keeping the compiled loop seam.
    if(candidateClip)player!.timeScale=!track&&take?runtimeAnimation.duration/take.duration:1;
    if(wasAuthored!==!!track&&inspection){
     const output=paneFrame('rig');
     if(output)viewport.writeCamera('rig',cameraFromSignature(inspection,output));
    }
    if(scene){player.play(name,{loop:canRepeatIdle()});player.pause();seek(0,move);}
    else drawRig(()=>{player!.play(name,{loop:canRepeatIdle()});player!.pause();refreshAnimationInspection();drawPlayer(player!);},'seek');
    if(wasAuthored&&!track)fitCamera();
  }
  else if (player && name){text('renderer-state',rendererStatus(null,'failed').label);message(`Animation "${name}" is not present in the rig.`, true);}
  renderTransport(); renderCues();renderIdle();
}

function seek(value: number, move?: ClipMove): void {
 if(pairTransport){void pairTransport.seekTo(value);return;}
  if(rigDifference){leaveRigDifference();renderLayout();}
  time = duration > 0 ? Math.min(Math.max(0, value), duration) : Math.max(0, value);
  clipMoved(move ?? { kind: 'seek', to: time });
  if (player?.current) { try { drawRig(()=>{
   const scene=activeScene();
   if(scene){player!.seek(takeSample(scene,time).sourceTime);player!.draw();}
   else{seekSceneCameraPose(player!,time);drawPlayer(player!);}
  },'seek'); } catch (error) {text('renderer-state',rendererStatus(null,'failed').label); message(errorText(error), true); } }
  if (video && video.readyState >= 1 && !previousBuildView?.active()) holdVideoReference(video, referenceGeneration);
  renderSequenceFrame(); renderTransport();
}

function stopAudio(): void { for (const audio of audioPlaying) audio.pause(); audioPlaying.clear(); }
function pause(): void { hiddenControlPlayback=false;if(pairTransport){void pairTransport.pause();return;}++playbackIntent;desiredPlay=false;suspendedPreview=false;idleHeld=true; heldPhysicsFailed=false; playing = false; lastFrame = 0; playbackCarry = 0; player?.hold(true); player?.resume(); video?.pause(); stopAudio(); button('play').textContent = '▶'; button('play').setAttribute('aria-label', 'Play'); }

const {audition,activeCues,renderCues}=createRigSound({audio:()=>data.manifest.audio,animation:()=>animation,assetUrl:path=>assetUrl(path),
 el,input,audioPlaying,message,pause,seek,errorText});

/**
 * The timeline-marker seek: report events and reading ticks (#108) both land here — pause, switch to the marker's
 * animation when the rig has it, refuse a time past the clip, else seek to the exact time.
 */
function seekMarker(clip: string | undefined, exact: number, what: string): boolean {
  pause();
  if (clip && player && !assets?.animations.some(item => item.name === clip)) { message(`${what} animation "${clip}" is absent from the current rig; no seek was performed.`, true); return false; }
  if (clip && assets?.animations.some(item => item.name === clip) && animation !== clip) chooseAnimation(clip);
  if (duration > 0 && exact > duration) { message(`Explicit time ${formatSeconds(exact)} s is outside the current range of ${formatSeconds(duration)} s. No substitute time was used.`, true); return false; }
  seek(exact);
  return true;
}
const seekReading=createReadingSeek({pair:()=>pairTransport,duration:()=>duration,clipDuration:name=>clipDuration(name),seekMarker,message,
 hasMessageError:()=>!!screenDom.getElementById('message')?.classList.contains('error')});


function tick(now: number): void {
  if(!isActive()&&(!hiddenControlPlayback||disposed))return;
  // #356: the scrub box is read before this frame writes anything (a read after the writes forces a layout).
  if (playing) try { holdScrubBox(input('scrub')); tickPlaying(now,!previousBuildView?.active()); } finally { releaseScrubBox(); }
  else tickHeldPhysics(now);
  frameHandle=requestAnimationFrame(tick);
}

/** A callback can owe zero or several fixed steps. Each stepped rig draws once after the batch. */
function drawRigSteps(current:RigPlayer,steps:readonly number[],held:boolean,take?:{direction:NonNullable<ReturnType<typeof activeScene>>;from:number}):void {
 const paired=previousBuildView?.active();
 const takeSteps:TakeStep[]|undefined=paired&&take?[]:undefined;
 const track=!take&&!held?selectedSceneCamera():null;
 const advance=(rig:RigPlayer)=>{for(const step of steps)rig.advance(step);};
 drawRig(()=>{
  if(take){advanceTake(current,take.direction,take.from,steps,takeSteps);current.draw();}
  else if(track)advanceSceneCameraPose(current,track,steps,time===track.authoredSeconds);
  else if(held){advance(current);if(activeScene())current.draw();else drawPlayer(current);}
  else{advance(current);current.draw();}
 },paired?view=>view.step(takeSteps?rig=>{
  for(const {kind,seconds} of takeSteps)applyTakeStep(rig,kind,seconds);
 }:track?rig=>advanceSceneCameraPose(rig,track,steps,false):advance,held,take||track?1:current.timeScale):undefined);
}

/** Advance compiled deltas continuously through repeats, using the authored transport's fixed steps. */
function advanceSceneCameraPose(current:RigPlayer,track:SceneCameraFrame,steps:readonly number[],terminal:boolean):void {
 const original=current.timeScale;
 current.timeScale=1;
 try {
  const ratio=track.compiledSeconds/track.authoredSeconds;
  for(const step of steps)current.advance(step*ratio);
  if(terminal&&!track.loop&&current.time<track.compiledSeconds)
   current.advance(track.compiledSeconds-current.time);
 }finally{current.timeScale=original;}
}

/** Animate steps held physics under the standing environment; wind time and queued jolts stay frozen. */
function tickHeldPhysics(now:number):void {
 const elapsed=lastFrame?Math.min((now-lastFrame)/1000,.1):0;lastFrame=now;
 if(heldPhysicsFailed||!player?.current||document.hidden||selectedInspector(screenDom)!=='playback'||seekingControl){playbackCarry=0;return;}
 const next=advancePlayback({time,duration,carry:playbackCarry,elapsed,repeat:false,held:true});
 playbackCarry=next.carry;
 if(!next.steps.length)return;
 try{
  player.hold(true);player.resume();
  drawRigSteps(player,next.steps,true);
 }catch(error){heldPhysicsFailed=true;player.pause();playbackCarry=0;message(errorText(error),true);}
}

function tickPlaying(now: number,useReference=true): void {
  const dt = lastFrame ? Math.min((now - lastFrame) / 1000, .1) : 0;
  // #346: fixed PLAYBACK_STEP steps from wall-clock time; a repeating clip wraps here with no seek, so physics carries across the loop.
  const previous = time, next = advancePlayback({ time, duration, carry: playbackCarry, elapsed: dt, repeat: canRepeatIdle() && !idleHeld });
  playbackCarry = next.carry; time = next.time;
  const stepped = next.steps.reduce((sum, step) => sum + step, 0);
  // The wrap does what the replaced seek(0) did besides the player: restart the wind clock and re-hold the reference at the wrapped time.
  if (next.wrapped) { stopAudio(); clipMoved({ kind: 'replay' }); if (video && useReference) { if (video.readyState >= 1) holdVideoReference(video, referenceGeneration); void video.play().catch(error => { pause(); message(errorText(error), true); }); } }
  if (player && player.current && next.steps.length) {
   try {
    const direction=activeScene();stepEnvironment(stepped);
    drawRigSteps(player,next.steps,false,direction?{direction,from:previous}:undefined);
   } catch (error) { pause(); message(errorText(error), true); }
  }
  if (useReference && video && video.readyState >= 1 && time > video.duration) { if (referenceInput.state !== 'out-of-domain') holdVideoReference(video, referenceGeneration); } else if (useReference && video && referenceInput.state === 'loaded' && Math.abs(video.currentTime - time) > .15) video.currentTime = time;
  if (input('sync-audio').checked) for (const cue of activeCues()) if (cueDue(cue.time, previous, next, duration)) void audition(cue.clip);
  renderSequenceFrame(); renderTransport(); if (next.ended) pause(); lastFrame = now;
}

function configureTurnPad(model:unknown):void {
 const previous=turnPad?.snapshot();turnPad?.dispose();turnPad=null;turnAdjust=null;screenDom.getElementById('turn-pad-host')?.remove();
 const dials=discoverTurnDials(model,assets?.animations);if(!dials.length){setAdjust();workspace?.refresh();return;}
 const host=document.createElement('div');host.id='turn-pad-host';el('stage-layout').before(host);
 turnPad=bindTurnPad({active:isActive,host,stages:[el('rig-viewport')],dials,blocked:()=>!!persistence?.restoring()||!!screenDom.querySelector('dialog[open]')||!!rebuildBusy,
  draw:state=>{if(!player)return;turnAdjust=state.adjust();setAdjust();if(playing)drawRig(()=>drawPlayer(player!));},save:()=>persistence?.save(),error:value=>message(value,true)});
 if(previous&&turnPad){try{turnPad.restore(previous);}catch{message('TURN_STATE_MODEL_MISMATCH: turn values reset for this build.',true);}}
 workspace?.refresh();
}
/** Verify the same response consumed by Play, rather than a second read of its source. One request per input per
 * load (#1050): the verified response is kept for this load, and the part catalog and model document read it again
 * through the same fetch. A new load (a rebuild, another build) calls this again and gets a fresh request. */
function stageLoadInputs(modelUrl:string, modelHash:string, previousSignal?:AbortSignal) {
 const setsUrl=!previousSignal&&modelUrl===inspectedModel?.url&&data.manifest.sets&&data.setsHash
  ?new URL(assetUrl(data.manifest.sets),screenUrl.href).href:null;
 const verified=new Map<string,Promise<{response:Response;sha256?:string}>>();
 const checkedFetch=new Proxy(fetch,{apply:async(_target,_this,args:Parameters<typeof fetch>)=>{
  const url=String(args[0]),expected=url===modelUrl?modelHash:url===setsUrl?data.setsHash:null;
  if(!expected)throw new Error('DIRECTION_SOURCE_CHANGED: undeclared playback input');
  let pending=verified.get(url);
  if(!pending){pending=(async()=>{
   const signal=previousSignal??(managed?lifecycle.signal:undefined);
   const response=signal?await fetch(args[0],{...args[1],signal}):await fetch(...args);
   if(!response.ok)return {response};
   const bytes=await response.arrayBuffer();
   const sha256=await playbackDigest(bytes);
   if(sha256!==expected)throw new Error('DIRECTION_SOURCE_CHANGED: playback bytes differ from the bound SHA-256');
   return {response:new Response(bytes,{status:response.status,statusText:response.statusText,headers:response.headers}),sha256};
  })();verified.set(url,pending);}
  return (await pending).response.clone();
 }});
 return {setsUrl,fetch:checkedFetch,modelDigest:async()=>(await verified.get(modelUrl))?.sha256};
}

async function playbackDigest(bytes:ArrayBuffer):Promise<string> {
 return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
}

function sceneCameraError(error:unknown):string {
 const value=errorText(error);
 return error instanceof ComposedTakeError&&data.manifest.sceneReport
  ?`${error.code}: ${data.manifest.sceneReport.path} · ${t(value.slice(error.code.length+2))}`:value;
}

async function loadSceneCamera(loaded:ModelAssets,modelDigest:string|undefined):Promise<typeof sceneCameraBinding> {
 const report=data.manifest.sceneReport;
 if(!report)return null;
 const required=()=>new Error(t('scene.required',[report.path]));
 const mismatch=()=>new Error(t('SCENE_SOURCE_MISMATCH: {0}',[report.path]));
 let url:string;
 try{url=assetUrl(report.path);}catch{throw mismatch();}
 if(!/^[a-f0-9]{64}$/.test(report.sha256))throw mismatch();
 const response=await fetch(url,{signal:lifecycle.signal,redirect:'error'}).catch(()=>{throw required();});
 if(!response.ok)throw required();
 let size=0;
 const body=response.body?.pipeThrough(new TransformStream<Uint8Array,Uint8Array>({
  transform(chunk,controller){
   size+=chunk.byteLength;
   if(size>SCENE_CAMERA_REPORT_MAX_BYTES)throw new ComposedTakeError('SCENE_CAMERA_REPORT_TOO_LARGE',
    t('camera.reportSize',[size,SCENE_CAMERA_REPORT_MAX_BYTES]));
   controller.enqueue(chunk);
  },
 }));
 const bytes=await new Response(body).arrayBuffer().catch(error=>{
  if(error instanceof ComposedTakeError)throw error;
  throw required();
 });
 const observed=await playbackDigest(bytes);
 if(observed!==report.sha256)throw mismatch();
 const bound=bindSceneCamera(new Uint8Array(bytes),{sha256:modelDigest??'',stage:loaded.stage,animations:loaded.animations});
 return bound?{bound,assets:loaded}:null;
}

function configurePartSets(keep=''):void {
 const picker=select('part-set'),presets=player?.sets()??[];
 picker.replaceChildren(option('', 'Original set'),...presets.map(set=>option(set.name,set.name)));
 picker.disabled=!presets.length;
 if(keep&&presets.some(set=>set.name===keep)){player!.setSet(keep);picker.value=keep;}
}

/** One creation path for initial load, rebuilds and a post-Setup single-track restart. */
function createInspectionPlayer(root:HTMLElement,loaded:ModelAssets,mode?:RigPlayer['mode'],source?:{url:string;sha256:string},authored=false):RigPlayer {
 const direction=source&&data.direction;
 const declared=source&&direction?.composed&&source.url===inspectedModel?.url&&source.sha256===direction.model.sha256?loaded.stage:null;
 const stage=declared&&declared.width>0&&declared.height>0?declared:null;
 const next=new RigPlayer(root,loaded,{mode:authored||stage?'canvas':mode,...paired?{seekStep:compareSeekStep}:{}});
 if(!authored&&stage&&next.renderer instanceof CanvasRenderer){
  next.renderer.viewport=stage;
  // Play rounds its canvas origin outward in Y-down space. Clip the rounded raster in canvas-local CSS units.
  const top=-(stage.y+stage.height);
  const x=stage.x-Math.floor(stage.x),y=top-Math.floor(top);
  const right=x+stage.width,bottom=y+stage.height;
  const corners=[[x,y],[right,y],[right,bottom],[x,bottom]].map(point=>point.map(value=>`${value}px`).join(' '));
  next.renderer.canvas.style.clipPath='polygon('+corners.join(', ')+')';
 }
 next.on('event',event=>{text('event-log',`Runtime event: ${event.name} · ${event.time.toFixed(2)} s`);});
 return next;
}
/** Public clear composes tracks permanently; restart single-track seeking over the same immutable assets. */
function restartSetupPlayer(force=false):void {
 const previous=player,loaded=assets;if(!previous||!loaded||!force&&(previous.current!==null||!previous.composed))return;
 const skin=previous.skin,sets=[...previous.activeSets],slots=previous.slots,adjust=previous.adjust,world=previous.environment(),mode=previous.mode;
 const entries=partModel&&inspectionSourceState==='ready'?partCatalog(partModel,data.feedbackCatalog.slots??[]):null;
 const source=data.direction?.composed?(stageSource?{url:stageSource.url,sha256:stageSource.hash}:inspectedModel??undefined):undefined;
 const track=selectedSceneCamera(),legacyMode=force&&boundSceneCamera()?(sceneComposite?'canvas':undefined):mode;
 previous.dispose();player=createInspectionPlayer(el('rig-root'),loaded,legacyMode,source,!!track);
 player.skin=skin;if(sets.length)player.setSets(sets);player.slots=slots;player.adjust=adjust;player.environment(world);
 setupChestWorld=readSetupChest(player);
 if(entries)parts?.register(toolSide(),entries,track?authoredPartPlayer(player):player,new PartThumbnails(pageRegionTable(partModel),loaded.pageImages));
}

/** PartExplorer's Solo draw uses the same committed projection as the whole pose. */
function authoredPartPlayer(current:RigPlayer):import('./part-selection.ts').PartPlayer {
 return {
  get generation(){return current.generation;},get skin(){return current.skin;},get set(){return current.set;},
  posedFrame:current.posedFrame.bind(current),slotIdentity:current.slotIdentity.bind(current),
  renderer:{render:pose=>{if('order' in pose&&drawnSceneCamera?.player===current)paintAuthoredRig(drawnSceneCamera,pose);}},
 };
}
async function initPlayer(initialCheckpoint?:Checkpoint): Promise<void> {
  text('renderer-state',rendererStatus(null,'pending').label);
  if (!data.manifest.model) { text('player-state', 'No rig supplied · reference review is available'); return; }
  text('player-state', 'Loading compiled rig…');
  try {
    const modelUrl = new URL(assetUrl(data.manifest.model), screenUrl.href).href;
    inspectedModel={url:modelUrl,prefix:access.route('/assets/'),sha256:data.reviewedSource.rig?.sha256??''};stageModelHash=inspectedModel.sha256||null;
    const inputs=stageLoadInputs(modelUrl,inspectedModel.sha256);
    const loaded = await loadModel({ modelUrl, ...inputs, resolvePage: (name, url) => {
      const target = new URL(name, url); if (target.origin !== screenUrl.origin || !target.pathname.startsWith(access.route('/assets/'))) throw new Error(`Model page escapes local package: ${name}`); return target.href;
    } });
    try{await waitForActive();}catch(error){loaded.dispose();throw error;}
    assets=loaded;
    if(data.manifest.sceneReport)sceneCameraBinding=await loadSceneCamera(assets,await inputs.modelDigest());
    const candidateClip=data.direction?.candidateClip;
    if(candidateClip&&!assets.animations.some(clip=>clip.name===candidateClip&&clip.duration>0))throw new Error('DIRECTION_TAKE_MISMATCH');
    if(data.scene)sceneComposite=bindScenePlates(data.scene,await loadScenePlates(data.scene,assetUrl));
    if(data.scene||candidateClip){input('idle-repeat').checked=data.direction!.take.loop;input('idle-repeat').disabled=true;}
    player = createInspectionPlayer(el('rig-root'), assets,sceneComposite?'canvas':undefined,inspectedModel);
    setupChestWorld = readSetupChest(player);
    // Parts inspection is an add-on: a catalog refusal is shown in the explorer and never aborts the rig.
    try{const catalog=await loadPartModel(modelUrl,data.reviewedSource.rig!.sha256,data.feedbackCatalog.slots??[],inputs.fetch);inspectionSourceState='ready';partModel=catalog.model;configureTurnPad(catalog.model);refreshAnimationInspection();weightsView?.refresh();parts?.register(toolSide(),catalog.entries,player,new PartThumbnails(pageRegionTable(catalog.model),assets.pageImages));}catch(error){inspectionSourceState='failed';partModel=null;refreshAnimationInspection();parts?.refuseCatalog(toolSide(),error);}
    const animations = select('animation-select'); animations.replaceChildren();
    for (const item of assets.animations) animations.append(option(item.name, data.manifest.animations.find(a => a.id === item.name)?.label ?? item.name));
    animations.disabled = assets.animations.length === 0 || !!data.scene || !!candidateClip;
    if(host?.chestLandmarks?.length)updateChestMapping();
    const names=assets.animations.map(clip=>clip.name),initial=candidateClip??data.scene?.animation??initialIdleAnimation(names,initialPlayerAnimation(names,data.initialAnimation??undefined,initialCheckpoint),!!data.initialAnimation||!!initialCheckpoint?.animation||!!initialCheckpoint?.axis);
    if(initial)chooseAnimation(initial);else drawRig(()=>drawPlayer(player!));
    el('rig-empty').hidden = true; text('player-state', '@rig-c/play · Actual rig');
    configurePartSets();
    const validAxes = data.manifest.axes.filter(axis => (!candidateClip || axis.animation === candidateClip) &&
      assets?.animations.some(item => item.name === axis.animation));
    text('axis-state', validAxes.length ? `${validAxes.length} axes` : 'No inspection axes supplied');
    select('axis-select').replaceChildren(); for (const axis of validAxes) select('axis-select').append(option(axis.id, axis.label));
    input('axis-value').disabled = !validAxes.length;
    for(const id of ['layer-images','layer-mesh','layer-bones'])input(id).disabled=false;
    enableEnvironment(modelUrl,inputs.fetch);
    describeLayerToggles(screenDom,el('layer-state').textContent??'');
    fitCamera();
  } catch (error) { if(disposed)return;const refusal=sceneCameraError(error);turnPad?.dispose();turnPad=null;screenDom.getElementById('turn-pad-host')?.remove();text('renderer-state',rendererStatus(null,'failed').label);player?.dispose(); player = null; assets?.dispose(); assets = null; text('player-state', 'Rig load failed'); text('rig-empty', `Could not open rig: ${refusal}`); message(refusal, true); }
  directionPanel?.refresh();
}

function chooseAxis(): void {
  const axis = data.manifest.axes.find(item => item.id === select('axis-select').value);
  const clip = assets?.animations.find(item => item.name === axis?.animation); if (!axis || !clip || !player) return;
  pause(); chooseAnimation(clip.name); axisInspection = true; syncPlayerLoop(); el('angle-panel').hidden = false;
  input('axis-value').min = String(axis.min); input('axis-value').max = String(axis.max); input('axis-value').step = String((axis.max - axis.min) / 200); input('axis-value').value = String((axis.max + axis.min) / 2); text('axis-label', axis.label); applyAxis();
}

function applyAxis(): void {
  const axis = data.manifest.axes.find(item => item.id === select('axis-select').value);
  if (!axis || !player) return;
  const value = Number(input('axis-value').value); text('axis-value-label', value.toFixed(3)); seek((value - axis.min) / (axis.max - axis.min) * duration);
}

/** A changed draft with the same id is still editable; only the exact submitted row is locked. */
function isSubmittedFeedback(id:string):boolean {
  const row=session.feedback.find(item=>item.id===id);
  if(typeof isSentAlone==='function'){const sent=row??host?.verdictComments?.rows.find(item=>item.id===id)??(typeof localCommentNotes!=='undefined'?localCommentNotes.rows.find(item=>item.id===id):undefined);if(sent&&isSentAlone(sent))return true;}
  return !!row&&!!submittedBaseline?.updatedAt&&submittedBaseline.feedback.some(item=>item.id===id&&JSON.stringify(item)===JSON.stringify(row));
}

function renderProposals(): void {
  comments?.refresh();
  if(host?.direction){setStageCommentCount(rigInspector.comments.button,recordComments.length);return;}
  const count=session.feedback.length+(host?.verdictComments?.rows.length??(typeof localCommentNotes!=='undefined'?localCommentNotes.rows.length:0));
  setStageCommentCount(rigInspector.comments.button,count);
  renderCommentProposals({el,text},session,!!comments,renderCommentDetails);
  updateSavedState();
}

function renderCommentDetails(feedback:Feedback,row:HTMLElement):void {
  renderFeedbackDetails(feedback,row,{
    direction:()=>!!data.direction,
    canCorrect:id=>!readOnly&&!isSubmittedFeedback(id),
    canRecordMade:()=>!!appliedOnStage&&!rebuildBusy,
    correct:recordCommentCorrection,
    warnings:()=>session.feedbackWarnings,
    remove:id=>{
      session.feedback=session.feedback.filter(item=>item.id!==id);
      session.feedbackWarnings=session.feedbackWarnings.filter(warning=>warning.id!==id);
      markDirty();renderProposals();
    },
  });
}

function recordCommentCorrection(feedback:Feedback,path:'described'|'made'):void {
  try {
    if (saving || readOnly || isSubmittedFeedback(feedback.id) || !session.feedback.includes(feedback)) return;
    if (!feedback.summary.trim() || feedback.summary.length>1000) throw new Error(tr('Correction text must be valid UTF-8 and at most 1,000 characters.'));
    const correction=correctionSelection(path),applied=appliedOnStage,context=feedback.context as Record<string,Json>|undefined;
    if (path==='made' && (!applied || rebuildBusy)) throw new Error(tr('CORRECTION_APPLY_PENDING: Apply and check the correction first.'));
    feedback.context={...context,correction,...(path==='made'?{
      applied:structuredClone(applied) as unknown as Json,
      environment: feedbackEnvironment(),
      environmentSchedule: feedbackSchedule() as unknown as Json,
      readings: readingsContext() as unknown as Json,
      requirements:(requirementsPanel?.context()??null) as unknown as Json,
    }:context?.correction ? {applied:null} : {})};
    markDirty();renderProposals();void persistence?.save();
  } catch (error) { message(errorText(error),true); }
}

function syncCorrectionStage():void {syncCommentCorrectionStage(el);}

function correctionSelection(path: 'described' | 'made'): Json {
  const stage = select('correction-stage').value, identity = input('correction-selector').value;
  const joined = data.direction?.joined;
  if (stage === 'direction-review' && joined) {
    if (path === 'made') throw new Error(t('direction.cameraApplyUnavailable'));
    if (identity !== String(joined.postVersion)) throw new Error(tr('Choose the joined Create post version.'));
  }
  if (stage === 'parts-review' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(identity)) {
    return { path, selector: { stage, kind: 'draft', id: identity } };
  }
  const version = Number(identity);
  if (/^[1-9][0-9]*$/.test(identity) && Number.isSafeInteger(version)) {
    if (stage === 'rig-review') return { path, selector: { stage, kind: 'rig', version } };
    const modelFile = input('correction-model').value;
    if (stage === 'direction-review') {
      if (path === 'described' && data.direction && modelFile !== data.reviewedSource.rig?.path) {
        throw new Error(tr('Use the inspected compiled model path for an authored direction request.'));
      }
      if (modelFile) return { path, selector: { stage, kind: 'post', version, modelFile } };
    }
  }
  throw new Error(tr('Choose the explicit Create source identity.'));
}

function download(name: string, content: string, mime: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: mime })); const anchor = document.createElement('a'); anchor.href = url; anchor.download = name; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function downloadStrip(name: string, content: Blob): void {
  const url = URL.createObjectURL(content), link = document.createElement('a'); link.href = url; link.download = name; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function stripStatus(value: string, error = false): void { text('strip-status', value); el('strip-status').setAttribute('role', error ? 'alert' : 'status'); }

function updateStripControls(): void {
  if(!paired)el('strip-panel').hidden=!!readOnly||!data.manifest.references.some(reference=>reference.type==='video');
  el('strip-panel').setAttribute('aria-busy', String(stripBusy));
  for (const id of ['strip-scope', ...paired?[]:['strip-reference'], 'strip-format']) select(id).disabled = stripBusy;
  button('strip-export').disabled = stripBusy || !!readOnly; button('strip-export').title = readOnly ?? ''; button('strip-export').textContent = stripBusy ? 'Generating strip…' : 'Download strip';
}

async function exportStrip(): Promise<void> {
  if (stripBusy) return;
  stripStatus('Checking the selected range…');
  try {
    const format = select('strip-format').value, selectedAnimation = pairData?.animation??feedbackAnimation();
    if (format !== 'png' && format !== 'json') throw new Error('Select PNG or JSON.');
    if (!selectedAnimation) throw new Error('Explicitly select an animation to export.');
    const intervals: StripInterval[] = [];
    const rows=pairReview?pairReview.session.feedback.map(feedback=>({feedback,basis:feedback.side})):
     session.feedback.map(feedback=>({feedback,basis:'single' as const}));
    if (!rows.length) throw new Error('No feedback ranges to export.');
    for (const {feedback,basis} of rows) {
      const context = feedback.context;
      if (!context || typeof context !== 'object' || Array.isArray(context) || context.animation !== selectedAnimation) throw new Error(pairData?
       `Feedback ${feedback.id}: Its animation is missing or differs from the comparison animation. The range was not reassigned to another animation.`:
       `Feedback ${feedback.id}: Its animation is missing or differs from the selected animation. Batch export supports ranges from the same animation only.`);
      intervals.push({ id: feedback.id, feedbackId: feedback.id, basis, ...requireFeedbackFrames(feedback) });
    }
    for (const interval of intervals) if (!Number.isSafeInteger(interval.frameStart) || !Number.isSafeInteger(interval.frameEnd) || interval.frameStart < 0 || interval.frameEnd < interval.frameStart) throw new Error(`${interval.id}: Specify an inclusive range of nonnegative integer frames.`);
    const referenceId = paired?'':select('strip-reference').value;
    const request: StripRequest = { format, sourceHash: pairData?.sourceHash??data.sourceHash, animation: selectedAnimation, ...(referenceId ? { referenceId } : {}), intervals };
    stripBusy = true; updateStripControls(); stripStatus(`${selectedAnimation} · ${intervals.length} ranges · Generating ${format.toUpperCase()}…`);
    const response = await fetch(access.route(paired?'/api/compare/strip':'/api/strip'), { method: 'POST', headers: access.headers({ 'Content-Type': 'application/json' }), body: JSON.stringify(request) });
    if (!response.ok) {
      const failure: unknown = await response.json().catch(() => null);
      throw new Error(failure && typeof failure === 'object' && 'error' in failure && typeof failure.error === 'string' ? failure.error : `Strip export failed · HTTP ${response.status}`);
    }
    const mime = format === 'png' ? 'image/png' : 'application/json';
    if (!(response.headers.get('content-type') ?? '').toLowerCase().startsWith(mime)) throw new Error('The strip response format does not match the request.');
    downloadStrip(`review-strip.${format}`, await response.blob()); stripStatus(`${selectedAnimation} · ${intervals.length} ranges · Requested ${format.toUpperCase()} download. Review status was not changed.`);
  } catch (error) { stripStatus(errorText(error), true); }
  finally { stripBusy = false; updateStripControls(); }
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
/**
 * #346: the player loops exactly when Animate repeats, so a repeating clip wraps inside the track and its physics
 * carries across the seam. Changing the mode reopens the track at the current time, as a seek does.
 */
function syncPlayerLoop():void {
 const want=canRepeatIdle();
 if(selectedSceneCamera()||candidateTake(animation))return; // A terminal seek may hold a looping take on a non-looping entry until Play seeks to zero.
 if(!player?.current||player.composed||player.entry(0)?.loop===want)return;
 try{drawRig(()=>{player!.play(animation,{loop:want});if(!playing)player!.pause();player!.seek(activeScene()?takeSample(activeScene()!,time).sourceTime:time);player!.draw();},'seek');}
 catch(error){message(errorText(error),true);}
}
function canRepeatIdle():boolean{if(paired)return pairData?.animation==='idle'&&!!pairTransport?.end&&input('idle-repeat').checked;const track=selectedSceneCamera();if(track)return track.loop;const direction=activeScene();if(direction)return direction.take.loop;if(data?.direction?.candidateClip===animation)return data.direction.take.loop;return !!player&&!!assets?.animations.some(clip=>clip.name===animation)&&!axisInspection&&input('idle-repeat').checked&&duration>0;}
function renderIdle():void {text('idle-state',canRepeatIdle()?animation&&animation!=='idle'?`${data.manifest?.animations?.find(a=>a.id===animation)?.label??animation} · repeating`:'Actual idle · repeat enabled':animation==='idle'?'Idle repeat paused':'Non-idle inspection · no automatic playback');}
async function playPreview():Promise<void> {
 if(pairTransport){if(mayRender()&&(!document.hidden||controlWork))await pairTransport.play().catch(error=>message(errorText(error),true));return;}
 if(!mayRender()||document.hidden&&!controlWork||(!player&&!video&&!sequence)||duration<=0)return;
 const intent=++playbackIntent;desiredPlay=true;idleHeld=false;syncPlayerLoop();if(time>=duration)seek(0,{kind:'replay'});
 if(video&&referenceInput.state==='loaded'&&!previousBuildView?.active()){try{await video.play();}catch(error){pause();message(`Playback is paused: ${errorText(error)}. Use Play to retry.`,true);return;}}
 if(!mayRender()||intent!==playbackIntent||!desiredPlay){if(!desiredPlay)video?.pause();return;}playing=true;lastFrame=0;player?.hold(false);player?.resume();button('play').textContent='Ⅱ';button('play').setAttribute('aria-label','Pause');
}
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
let appliedHistory:AppliedHistoryView|null=null;
let readoutStage:AppliedRecord|AppliedPatch|AppliedDelta|AppliedRetarget|AppliedAnimation|null=null;
let stageSource:{url:string;prefix:string;hash:string}|null=null;
let stripView:DensityStripViewLike|null=null,densityBusy=false;
let stripPending:{index:number;id:string;candidate:string;back:{url:string;prefix:string;hash:string;applied:AppliedRecord|AppliedPatch|AppliedDelta|AppliedRetarget|AppliedAnimation|null;check:{lines:string[];check:CheckSummary|null}|null}}|null=null;
let stageCorrectionPart:string|null=null,stageCorrectionRebinding=0,stageDraftRequestToken=0;
let stageDraftSelection:{part:string;slot:string;skin:string;attachment:string;sourceHash:string;buildId:string}|null=null;
let refreshStageParts:(()=>void)|null=null;
const ports:RigScreenPorts={
 screenUrl,managed,inputRoot,paired,pairPlayers,pairSidePrefix,toolSide,lifecycle,isActive,waitForActive,
 markScreenReady,setScreenTitle,persistenceOptions,onScreenLanguage,screenDom,chestField,el,input,select,
 button,text,option,errorText,controls,primaryToolbar,secondaryToolbar,rigInspector,rigAsk,partsCanvas,
 partsReference,boundSceneCamera,selectedSceneCamera,heldSceneCamera,activeScene,rebuildFramingBoxes,
 stage,viewport,rigFramingBox,fitCamera,paneFrame,renderCameraControls,updateCamera,fitActiveCamera,
 recordComments,localCommentNotes,refreshAnimationInspection,activeSetupBones,hasStageModel,
 viewDisposers,renderPendingSubjects,syncJobActRow,setJobProgress,renderAnswerControls,layers,
 readSetupChest,activeChestMapping,reportView,wind,environmentApplied,gravityValue,useWorld,stageWorld,
 syncEnvironmentInputs,stepWorldEnvironment,physicsPreview,message,reportCommentRefusal,
 clearCommentRefusal,api,referenceUrl,assetUrl,markDirty,updateSavedState,isSentAlone,carryRecordRows,
 hasUnsentComments,restoreLocalSentRows,renderDraftState,renderProvenance,renderCheckpoints,
 renderCheckpoint,setView,chooseInspectionView,layoutEligibility,renderLayout,renderSequenceFrame,
 showReference,renderTransport,renderReadingTicks,activeFrameClock,drawRig,drawPlayer,
 seekSceneCameraPose,authoredControlSeek,chooseAnimation,seek,pause,renderCues,tick,configureTurnPad,
 stageLoadInputs,sceneCameraError,loadSceneCamera,configurePartSets,createInspectionPlayer,
 restartSetupPlayer,chooseAxis,applyAxis,isSubmittedFeedback,renderProposals,renderCommentDetails,
 download,bindWorkspace,showCheckpointPair,mountCheckpointPair,syncQuestionImage,suspendScreen,
 resumeScreen,disposeScreen,showInspector,bindInspector,openReview,currentAuthoredProjection,rigProject,
 redrawOverlay,canRepeatIdle,renderIdle,playPreview,pairSinks,dispatchSharedControl,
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
 get sceneCameraRefusal(){return sceneCameraRefusal;},
 get readOnly(){return readOnly;},set readOnly(value){readOnly=value;},
 get actReadOnly(){return actReadOnly;},set actReadOnly(value){actReadOnly=value;},
 get data(){return data;},
 get directionPanel(){return directionPanel;},
 get session(){return session;},set session(value){session=value;},
 get dirty(){return dirty;},set dirty(value){dirty=value;},
 get saving(){return saving;},
 get stripBusy(){return stripBusy;},
 get persistence(){return persistence;},set persistence(value){persistence=value;},
 get submittedBaseline(){return submittedBaseline;},
 get draftConflict(){return draftConflict;},set draftConflict(value){draftConflict=value;},
 get draftStatus(){return draftStatus;},set draftStatus(value){draftStatus=value;},
 get checkpoint(){return checkpoint;},set checkpoint(value){checkpoint=value;},
 get assets(){return assets;},set assets(value){assets=value;},
 get player(){return player;},set player(value){player=value;},
 get animation(){return animation;},set animation(value){animation=value;},
 get playing(){return playing;},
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
 get inspectedModel(){return inspectedModel;},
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
 get axisInspection(){return axisInspection;},
 get sequence(){return sequence;},
 get selectedPerson(){return selectedPerson;},set selectedPerson(value){selectedPerson=value;},
 get lastPoseFrame(){return lastPoseFrame;},set lastPoseFrame(value){lastPoseFrame=value;},
 get joltQueue(){return joltQueue;},set joltQueue(value){joltQueue=value;},
 get environmentNote(){return environmentNote;},set environmentNote(value){environmentNote=value;},
 get idlePanel(){return idlePanel;},
 get rigFieldsPanel(){return rigFieldsPanel;},
 get idleAdjust(){return idleAdjust;},
 get dialAdjust(){return dialAdjust;},
 get turnPad(){return turnPad;},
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
const {
 canManageApplied,draftInspectedTarget,draftScratchTarget,prepareStageDraftBuild,openStageCorrection
}=bindStageDraft(ports);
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
