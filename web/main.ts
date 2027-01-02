import {requestRigData,rigAssetUrl,rigReferenceUrl} from './rig-screen-source.ts';
import {mountRigPackagePreviousBuild,renderRigPackageChrome} from './rig-screen-package.ts';
import {rigHost,type CheckpointPairView} from './rig-host.ts';
import {takeSample} from './scene-plates.ts';
import type {InterviewSubjectEntry} from '../src/joined-project.ts';
import {mountOwnerWorkspace} from './owner-workspace.ts';
import {mountJobScreen,mediaReady} from './job-session.ts';
import type {PairSide} from './pair-transport.ts';
import {mountPairReview} from './pair-review.ts';
import type {JobRigMeshHost,JobRigMeshScreen} from './job-rig-screen.ts';
import {type PartsSubjectEntry,type PartsSubjectSession,leaveRigDifference as presentLeaveRigDifference} from './parts-viewport-provider.ts';
import {rigWorkspaceMarkup,rigReviewDialogMarkup as rigFeedbackMarkup} from '../src/rig-workspace-markup.ts';
import {attachStageCommentList,type CommentRow} from './stage-comments.ts';
import {PartExplorer} from './part-selection.ts';
import {AnimationInspectionPanel} from './animation-inspection.ts';
import {PartThumbnails} from './part-thumbnails.ts';
import {RigPlayer,type BoneAdjust,type ModelAssets,type PoseBounds} from '@rig-c/play';
import {type CameraTarget} from './viewport-controller.ts';
import {pairedViewportId,setView as presentSetView,chooseInspectionView as presentChooseInspectionView,layoutEligibility as presentLayoutEligibility,renderLayout as presentRenderLayout,bindRigNavigation,mountRigStagePanes,bindRigStageViewport} from './viewport-pair.ts';
import {type createPreviousBuildView,leavePreviousBuild as presentLeavePreviousBuild} from './previous-build-view.ts';
import {bindAppearance,bindInspectorTabs,automaticIdlePreview,idlePreviewOnOpen,unitScaleMessage as presentUnitScaleMessage,describeNativeScale,mountRigViewControls} from './view-controls.ts';
import {type RigOverlays,redrawOverlay as presentRedrawOverlay} from './rig-overlays.ts';
import {chestField as readChestField,chestPoseOffset,posedChestMapping} from './chest-editor.ts';
import {createJobUiState} from './rebuild-client.ts';
import {type CropWorldMapping} from '../src/chest-regions.ts';
import {mountWorkspaceShell,bindWorkspaceUI,bindHeaderModeAvailability,mountCommunicationDock,selectedInspector,type WorkspaceUI} from './workspace-ui.ts';
import {applyDomI18n,setSourceAttribute,setSourceText,sourceTextContent,t,tr} from './i18n.ts';
import {holdScrubBox,releaseScrubBox} from './scrub-box.ts';
import {mountRigInspector,mountRigActControls,mountCompareInspector,bindRigInspectorBlocks,rigTransportControls,type RigActState} from './inspector-blocks.ts';
import {connectLiveWindow} from './live-connection.ts';
import {pageInstanceAccess,readOnlyReason,type InstanceAccess} from './instance-access.ts';
import {type ControlCommand} from '../src/control.ts';
import {type InputState} from '../src/comparison-eligibility.ts';
import {initialReviewSelection} from '../src/open-selection.ts';
import type {Reference} from '../src/manifest.ts';
import type {ReviewSession} from '../src/session.ts';
import {createReportView} from './report-view.ts';
import {createWindModel} from '../src/environment.ts';
import {bindEnvironmentInputs} from './environment-world.ts';
import {composeStageAdjust,PhysicsPreview} from './preview.ts';
import {setReferenceInput as presentSetReferenceInput,holdVideoReference as presentHoldVideoReference,renderSequenceFrame as presentRenderSequenceFrame,showReference as presentShowReference,showCheckpointPair as presentShowCheckpointPair,syncCheckpointPair as presentSyncCheckpointPair,mountCheckpointPair as presentMountCheckpointPair,syncQuestionImage as presentSyncQuestionImage,type CheckpointPairMode} from './reference-pane.ts';
import {currentAuthoredProjection as presentCurrentAuthoredProjection,rigProject as presentRigProject} from './rig-viewport-provider.ts';
import {bindOwnedHandler,createManagedControlBinder,createScreenLanguageRegistry,disposeAudioElements,mountPairedChromeCleanup,scheduleNextFrame} from './main-dom-lifecycle.ts';
import {createMainAnimationInspectionHandlers} from './main-screen-bindings.ts';
import {mountMainStatusBar} from './main-screen-dom.ts';
import {bindMainPairScreen,bindMainScreenControllers,createMainScreenPorts,createMainScreenState,type MainPairScreen,type MainScreenControllers,type MainScreenControllersSlot} from './main-ports.ts';
import {bindMainScreenControls,createMainStageContext,restoreMainStartupPanels,awaitWaitingRigPublication} from './main-screen-setup.ts';
import type {RigScreenPorts,ReviewResponse} from './rig-screen-ports.ts';

/** Mount the existing composition again for a live publication; each instance owns its source-bound state. */
export function mountRigScreen(options?:{root:HTMLElement;url:URL;access:InstanceAccess}):{dispose():void;suspend():void;resume():Promise<void>;ready:Promise<void>} {
const screenRoot=options?.root??document.getElementById('app')!;
const screenUrl=new URL(options?.url??location.href);
if(options&&screenUrl.hash.startsWith('#cap='))screenUrl.hash='';
const managed=options!==undefined,inputRoot=managed?screenRoot:document;
const paired=screenRoot.dataset.reviewScreen==='compare';
const state=createMainScreenState();
let editSide:PairSide='a',editRevision=0,switchingSide=false;
const editContext=paired?()=>editRevision:undefined;
const pairPlayers:Partial<Record<PairSide,RigPlayer>>={},pairAssets:Partial<Record<PairSide,ModelAssets>>={};
const pairThumbnails:Partial<Record<PairSide,PartThumbnails>>={},pairOverlays:Partial<Record<PairSide,RigOverlays>>={};
const pairScales:Record<PairSide,number>={a:1,b:1};
let pairTransport:RigScreenPorts['pairTransport']=null;
const pairSidePrefix=(side:PairSide)=>'/api/compare/'+side;
const toolSide=()=>paired?editSide:'single';
const pairToolBusy=()=>rebuildBusy||state.densityBusy||state.readingsBusy||state.environmentCheckBusy||stageCorrectionRebinding>0;
const lifecycle=new AbortController();
let suspended=false,disposed=false,frameHandle=0,navigationMissing=false,activation=0,screenStarted=false;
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
const languageRegistry=createScreenLanguageRegistry(isActive,()=>applyDomI18n(screenRoot));
const {onScreenLanguage,setLanguageOnScreen}=languageRegistry;
let publicEditor:unknown,workspace:WorkspaceUI|null=null;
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
const input = (id: string) => el<HTMLInputElement>(id),select = (id: string) => el<HTMLSelectElement>(id),button = (id: string) => el<HTMLButtonElement>(id);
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
mountMainStatusBar(app,el,paired);
const shell=mountWorkspaceShell({compatibility:'rigStep1',paired,embedded:entryParams.has('stageEmbed'),home:app});
const {controls,primaryToolbar,secondaryToolbar}=mountRigViewControls(app,paired,button,chooseInspectionView,()=>{
 if(rigDifference){leaveRigDifference();renderLayout();}
});
const rigInspector=mountRigInspector(screenDom,shell.actRow??undefined,paired);
if(paired)mountPairedChromeCleanup(app,el,screenDom);
const rigActControls=mountRigActControls(rigInspector.act,el('review-draft-recovery'));
const {rigAsk,sendComments}=rigActControls;
if(paired)mountPairReview(el('inspector-compare'),sendComments,app.querySelector('.view-region-body')!,el('transport'),app.querySelector('.status-readouts')!,el('strip-panel'));
const rigActState:RigActState={pendingAnswers:[],firstPublicationPrompt,recordSaveStateShown:false,jobProgress:null,askSentence:''};
const {editPane,editViewport,editCanvas,viewportState,video:initialVideo,partsCanvas,partsReference}=
 mountRigStagePanes(el,paired,()=>editSide);
let video:HTMLVideoElement|null=initialVideo,previousBuildView:ReturnType<typeof createPreviousBuildView>|null=null;
let partsSubject:RigScreenPorts['partsSubject']=null,setupPartsPersistence:(()=>Promise<void>)|null=null;
let rigDifference:RigScreenPorts['rigDifference']=null,checkpointPair:RigScreenPorts['checkpointPair']=null;
let sceneCameraBinding:RigScreenPorts['sceneCameraBinding']=null,sceneCameraTrack:RigScreenPorts['sceneCameraTrack']=null;
let sceneComposite:RigScreenPorts['sceneComposite'],drawnSceneCamera:RigScreenPorts['drawnSceneCamera']=null;
const boundSceneCamera=()=>sceneCameraBinding?.assets===assets?sceneCameraBinding?.bound:null;
const selectedSceneCamera=()=>boundSceneCamera()&&sceneCameraTrack?.animation===animation?sceneCameraTrack:null;
const heldSceneCamera=()=>drawnSceneCamera?.player===player?drawnSceneCamera:null;
const activeScene=()=>!selectedSceneCamera()&&sceneComposite&&data.direction&&(!stageSource||stageSource.url===inspectedModel?.url)?data.direction:undefined;
const sceneBox=()=>{const direction=activeScene();return direction?takeSample(direction,time).box:null;};
const rebuildFramingBoxes=new WeakMap<ModelAssets,PoseBounds>();
// Presenters read the mounted screen's live state. The coordinator still owns transactions and lifetime.
const stage=createMainStageContext(()=>ports,state,{
 el,input,select,button,text,message,errorText,option,screenDom,screenRoot,shortcutDom,lifecycle,managed,paired,
 isActive,waitForActive,onScreenLanguage,heldSceneCamera,selectedSceneCamera,currentAuthoredProjection,rigProject,
 redrawOverlay,activeSetupBones,chooseInspectionView,setView,renderLayout,layoutEligibility,unitScaleMessage,
 showReference,referenceUrl,holdVideoReference,renderSequenceFrame,showCheckpointPair,syncCheckpointPair,
 leavePreviousBuild,leaveRigDifference,showInspector,pairAssets,pairOverlays,pairPlayers,pairScales,toolSide,
 controls,partsCanvas,getViewDisposers:()=>viewDisposers,getLayers:()=>layers,
 setLastOverlay:value=>{state.lastOverlay=value;},getPartsOnly:()=>partsOnly,getVideo:()=>video,
 setVideo:value=>{video=value;},getReleaseInterview:()=>releaseInterview,setReleaseInterview:value=>{releaseInterview=value;},
 getPairGesture:()=>pairScreen.pairGesture,setPairGesture:value=>{pairScreen.pairGesture=value;},
 getRigDifference:()=>rigDifference,setRigDifference:value=>{rigDifference=value;},
 getCheckpointPair:()=>checkpointPair,setCheckpointPair:value=>{checkpointPair=value;},
 getPreviousBuildView:()=>previousBuildView,getDrawnSceneCamera:()=>drawnSceneCamera,getPartsSubject:()=>partsSubject,
 getReferenceSize:()=>referenceSize,setReferenceSize:value=>{referenceSize=value;},
 getReferenceGeneration:()=>referenceGeneration,setReferenceGeneration:value=>{referenceGeneration=value;},
 getHost:()=>host,getHostAttached:()=>hostAttached,getDisposed:()=>disposed,getEditSide:()=>editSide,
 getSwitchingSide:()=>switchingSide,getMayRender:()=>mayRender(),getViewport:()=>viewport,getFitCamera:()=>fitCamera,
});
const {viewport,installPartsProvider,rigFramingBox}=bindRigStageViewport(stage,viewportState,partsReference,
 ()=>sceneBox()??(assets?rebuildFramingBoxes.get(assets)??null:null),
 managed?{detached:()=>!isActive(),coordinates:()=>lookup('view-coordinates')}:undefined);
function preparePartsProvider():void {partsOnly=true;installPartsProvider();}
const {fitCamera,paneFrame,availableCamera,alignCameras,renderCameraControls,setCameraSync,cameraAction,updateCamera,fitActiveCamera}=viewport;
// First, before any URL use: take the `#cap=` handoff into memory/session storage and strip it.
const disconnectLive=!managed&&!host?connectLiveWindow(access):undefined;
let readOnly:string|null=null,actReadOnly:string|null=null,data:ReviewResponse,session:ReviewSession;
let persistence:RigScreenPorts['persistence']=null,submittedBaseline:ReviewSession|null=null;
let assets:ModelAssets|null=null,player:RigPlayer|null=null,animation='',playing=false,time=0,duration=0;
/** #346: wall-clock seconds accumulated toward the next fixed playback step. */
let lastFrame=0,playbackCarry=0,comments:RigScreenPorts['comments']=null;
const recordComments:CommentRow[]=[],localCommentNotes={rows:[] as {id:string;summary:string}[]};
let localCommentSource:RigScreenPorts['localCommentSource']=null;
let view:'compare'|'reference'|'rig'='compare';
// Requested layout persists in the source-bound draft; the effective one follows actual load events only.
let rigInput:InputState={state:'pending'},parts:PartExplorer|null=null,animationPanel:AnimationInspectionPanel|null=null;
let inspectionSourceState:'ready'|'pending'|'failed'='ready';
function refreshAnimationInspection(){if(inspectionSourceState!=='ready'){animationPanel?.unavailable(`ANIMATION_INSPECTION_SOURCE_${inspectionSourceState.toUpperCase()}: current model source is unavailable`);return;}animationPanel?.update(time,duration);animationPanel?.model(partModel,player?.current??'');animationPanel?.update(time,duration);}
let overlays:RigOverlays|null=null;
let chestEditor:RigScreenPorts['chestEditor']=null,meshEditor:RigScreenPorts['meshEditor']=null,weightsView:RigScreenPorts['weightsView']=null;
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
let suspendedPreview=false,controlWork=0,hiddenControlPlayback=false;
const mayRender=()=>isActive()||managed&&!disposed&&(controlWork>0||hiddenControlPlayback);
const controlBinder=createManagedControlBinder({managed,screenRoot,isActive,onWorkChange:delta=>{controlWork+=delta;}});
const controlDispose=()=>controlBinder.dispose();
const bindScreenControl=controlBinder.bind;
const viewDisposers:(()=>void)[]=[];
const layers={images:true,mesh:false,bones:false,meshOpacity:.65};
let chestMapping:CropWorldMapping={available:false,reason:'CHEST_REGION_MAPPING_UNAVAILABLE: no compiled model drawn'};
let setupChestWorld:{x:number;y:number}|null=null;
const readSetupChest=(p:RigPlayer|null):{x:number;y:number}|null=>{if(!p)return null;try{const b=p.bone('chest');return b&&Number.isFinite(b.x)&&Number.isFinite(b.y)?{x:b.x,y:b.y}:null;}catch{return null;}};
const activeChestMapping=():CropWorldMapping=>posedChestMapping(chestMapping,chestPoseOffset(player,setupChestWorld));
let referenceSize: { width: number; height: number } | null = null;
let referenceGeneration = 0;
viewDisposers.push(()=>{
 // Invalidate queued image and video callbacks before detaching the media.
 ++referenceGeneration;
 if(!video)return;
 video.onloadedmetadata=null;video.onerror=null;
 video.pause();video.removeAttribute('src');video.load();
});
const audioPlaying = new Set<HTMLAudioElement>();
viewDisposers.push(()=>languageRegistry.dispose(),()=>disposeAudioElements(audioPlaying));
const reportView=createReportView({el,select,button,option,text,reportSource:()=>data.report,assetUrl:path=>assetUrl(path),
 catalog:()=>data.feedbackCatalog,pause:()=>pause(),seekMarker:(clip,exact,what)=>seekMarker(clip,exact,what),hasPlayback:()=>!!(player||video||state.sequence),message,
 selectTarget:target=>{if(target.kind==='bone')animationPanel?.select(target);else parts?.select({side:'single',slot:target.name,mode:parts.value()?.mode??'context'});},
});
// Animate's Environment block: the wind clock advances only with the steps the player takes.
const wind=createWindModel();
const {environmentApplied,gravityValue,useWorld,stageWorld,syncEnvironmentInputs,stepEnvironment:stepWorldEnvironment}=bindEnvironmentInputs(input,wind,()=>state.joltQueue,()=>controllers.jobs.environment.renderEnvironment());
/** Setup · Rig fields (#110): the panel; its turn dial and the idle preview share `player.adjust` (both run, idle first). */
let idleAdjust:BoneAdjust|null=null,dialAdjust:BoneAdjust|null=null;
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
let meshPanel:RigScreenPorts['meshPanel']=null,requirementsPanel:RigScreenPorts['requirementsPanel']=null;
const physicsPreview=new PhysicsPreview();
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
function reportCommentRefusal(value: string): void { message(value, true); commentRefusal = true; }
function clearCommentRefusal(): void {
  if (commentRefusal && typeof el === 'function' && el('review-message').classList.contains('error')) {
    message(sourceTextContent(el('message')));
  }
}
async function api<T>(path: string, init?: RequestInit): Promise<T> { return requestRigData<T>(ports,path,init); }
function referenceUrl(reference:Reference):string {return rigReferenceUrl(ports,reference);}
function assetUrl(path: string, base=access.route('/assets/')): string { return rigAssetUrl(path,base); }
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
  frameHandle=scheduleNextFrame(()=>isActive()||(hiddenControlPlayback&&!disposed),requestAnimationFrame,tick);
}
function sealedRecordRigReadOnly():string|null {return host?.record&&data?.recordSource?readOnly:null;}
function bind(): void {
  const transportControls=rigTransportControls({input,select,button,play:button('play'),text,playing:()=>playing,animation:()=>animation,chooseAnimation,playPreview,pause,seek,seekFrame,audioPlaying,stopAudio,syncPlayerLoop,renderIdle,canRepeatIdle});
  const directionPanel=bindMainScreenControls({ports,state,controllers,stage,transportControls,pairOverlays,editPane:()=>editPane,editCanvas:()=>editCanvas,editContext,unavailable:sealedRecordRigReadOnly,setIdleAdjust:fn=>{idleAdjust=fn;},setDialAdjust:fn=>{dialAdjust=fn;},setOverlays:value=>{overlays=value;},setChestEditor:value=>{chestEditor=value;},setMeshEditor:value=>{meshEditor=value;},setWeightsView:value=>{weightsView=value;},setMeshPanel:value=>{meshPanel=value;},setRequirementsPanel:value=>{requirementsPanel=value;},bindWorkspace,syncCorrectionStage});
  directionPanel.show(!!data.direction);
  transportControls.bindTime();
  bindRigNavigation(stage);
  bindInspector();
}
/** The one shell and block binding, for either subject. */
function bindAnimationInspection():void {
 animationPanel=new AnimationInspectionPanel({active:isActive,hideGateBanner:!!host?.direction,readOnlyReason:()=>paired?readOnly:sealedRecordRigReadOnly(),hasTurnDial:()=>inspectionSourceState==='ready'?!!turnPad:undefined,host:el('animation-inspection'),stage:editViewport,project:(x,y)=>rigProject()(x,y),enabled:()=>isActive()&&inspectionSourceState==='ready'&&selectedInspector(screenDom)==='playback'&&!switchingSide,pause,...createMainAnimationInspectionHandlers(ports,{setAnimAdjust:fn=>{animAdjust=fn;},stageJobs:controllers.jobs.builds.stageJobs,seekMarker})});viewDisposers.push(()=>animationPanel?.dispose());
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
  inspectorBlocks?.dispose();
  inspectorBlocks=bindRigInspectorBlocks({root:screenDom,el,paired,recordHasPicture:host?.record?.hasPicture,hasModel,partsOnly,strip:rigInspector.strip,changed:()=>{if(!paired&&!checkpointPair)syncQuestionImage();workspace?.refresh();persistence?.save();}});
  if(paired)inspectorBlocks.activate('compare');
  workspace?.refresh();
}
async function start(): Promise<void> {
  try {
    if(paired){await startOrderedPair();return;}
    if(host?.waiting){
      const next=await awaitWaitingRigPublication(host,ports,controllers,{bindWorkspace,getWorkspace:()=>workspace,isDisposed:()=>disposed,disposeScreen});
      if(!next)return;
      host=next;access=next.access;
      if(next.subject==='parts')preparePartsProvider();
    }
    if(host?.record&&!host.record.hasPicture){await startRecord();return;}
    let writes: { capabilityRequired: boolean; control?: boolean };
    const opened=await api<ReviewResponse|PartsSubjectEntry|InterviewSubjectEntry>('/api/review');
    await waitForActive();
    if(Object.hasOwn(opened,'subject')&&'subject' in opened&&opened.subject==='interview'){await startRecord(opened);return;}
    const [saved,accessState]=await Promise.all([api<ReviewSession|PartsSubjectSession>('/api/session'),api<{capabilityRequired:boolean;control?:boolean}>('/api/access')]);
    await waitForActive();
    if(Object.hasOwn(opened,'subject')&&'subject' in opened&&opened.subject==='parts'){
      if(managed&&!partsOnly)preparePartsProvider();
      await startParts(opened,saved as PartsSubjectSession,accessState);return;
    }
    data=opened as ReviewResponse;session=saved as ReviewSession;writes=accessState;
    if(!host&&data.capabilities.feedback)localCommentSource={publicationId:'local-package:'+data.manifest.id,sourceHash:data.sourceHash};
    // A sealed record rig is the question's picture, so open its existing rig-only view.
    if(host?.record && data.recordSource)view='rig';
    readOnly = host?.unavailable?t('job.refusal.'+host.unavailable):host?.record ? tr('JOB_REVIEW_READ_ONLY') : readOnlyReason(access, writes.capabilityRequired);
    actReadOnly = readOnlyReason(access, writes.capabilityRequired, host?.ownerActAccess);
    if(data.capabilities.preRig&&!host?.record){rigInspector.comments.button.disabled=true;rigInspector.act.hidden=true;}
    submittedBaseline=structuredClone(session);
    previousBuildView=mountRigPackagePreviousBuild(ports);
    renderRigPackageChrome(ports);
    populateChestBones(); bind(); parts=new PartExplorer(el('workspace-left'),el('selected-part'),previous=>{if(rigDifference){leaveRigDifference();renderLayout();}const part=parts?.value();if(!stageCorrectionRebinding&&(previous?.side!==part?.side||previous?.slot!==part?.slot||previous?.mode!==part?.mode))stageDraftRequestToken++;if(player&&inspectionSourceState==='ready')animationPanel?.capture(player,parts?.frame(toolSide()));else animationPanel?.capture(null,undefined);weightsView?.refresh();redrawOverlay(true);meshEditor?.selectionChanged();if(stageCorrectionPart&&!stageCorrectionRebinding&&(part?.slot??null)!==stageCorrectionPart){stageCorrectionPart=null;screenDom.getElementById('stage-draft-label')?.remove();}animationPanel?.fromParts(part?.slot??null);meshPanel?.select(part?.slot??null);if(host)chestEditor?.sync();else if(part&&!stageCorrectionRebinding)void openStageCorrection({part:part.slot,instrument:'selection'});requirementsPanel?.selectionChanged();renderDropNotices();if(part){viewport.state.activeCamera='rig';if(view==='reference')setView('rig');if(selectedInspector(screenDom)!=='playback')showInspector('rig');renderCameraControls();}if(!viewport.state.cameraRestoring&&(previous?.side!==part?.side||previous?.slot!==part?.slot))cameraAction(()=>fitActiveCamera(part?'rig':availableCamera()));persistence?.save();}); bindAnimationInspection(); updateStripControls(); renderCheckpoints(); renderProposals(); renderProvenance(); updateSavedState(); renderCues(); reportView.init();
    if(!host&&!data.capabilities.preRig)renderPendingSubjects([]);
    const requestedId = entryParams.get('checkpoint'),initial=initialReviewSelection(data.manifest,requestedId,data.explicitReference?.id,data.initialAnimation??undefined),first=initial.checkpoint;
    rigInput=data.manifest.model?{state:'pending'}:{state:'absent'};renderLayout();
    // A job rig subject lands in Animate before the model finishes loading (#709).
    if(host)showInspector(data.manifest.model?'playback':'rig',false);
    if(initial.referenceId){select('reference-select').value=initial.referenceId;await showReference(initial.referenceId);await waitForActive();}
    await initPlayer(first);
    await waitForActive();
    // initPlayer keeps `player` only after its first draw succeeded; a declared model path alone never counts.
    if(!host?.chestLandmarks?.length)updateChestMapping();
    rigInput=player?{state:'loaded'}:data.manifest.model?{state:'failed',reason:el('rig-empty').textContent||'compiled player unavailable'}:{state:'absent'};renderLayout();
    if (first) {await chooseCheckpoint(first,initial);await waitForActive();} else renderCheckpoint();
    viewport.state.activeCamera=player?'rig':'reference';if(viewport.state.cameraSync)alignCameras();renderTransport();fitCamera();
    if (requestedId && !first) message(`Checkpoint "${requestedId}" is not in this package. Select one from the list.`, true);
    else if (actReadOnly) message(actReadOnly);
    else if (host?.ownerActAccess) message('Not submitted',false,true);
    else message(data.manifest.model ? 'Saves locally. The producer receives no feedback.' : 'No rig supplied. Review the available references and checkpoints.');
    frameHandle=scheduleNextFrame(()=>isActive()||(hiddenControlPlayback&&!disposed),requestAnimationFrame,tick);
    const restored=await setupPersistence();
    if(disposed){persistence?.dispose();persistence=null;return;}
    await waitForActive();if(localCommentSource)restoreLocalSentRows(session.feedback,'target');setupComments();renderPendingSubjects(host?.pendingSubjects?.()??[]);if(host?.direction)showRecordComments(true);else if(host?.record&&!data.manifest.model)showRecordComments();await loadRebuildStatus();await waitForActive();restoreMainStartupPanels(state,controllers,meshPanel);if(idlePreviewOnOpen(restored,!!host)&&canRepeatIdle()&&automaticIdlePreview(assets?.animations.map(item=>item.name)??[],animation,first,!!requestedId))void playPreview();
    // Only an instance that serves agent control is asked for its config: a plain open has no control endpoint (#164).
    if(!readOnly&&writes.control!==false)bindScreenControl({sourceHash:data.sourceHash,mode:'single',route:access.route,headers:()=>access.headers(),observe:controlState,apply:applyControl,onStatus:value=>text('control-state',value)});
    if(host){
      if(!player&&video){
        await waitReferenceMetadata(video,lifecycle.signal);
        if(video.readyState<2)await mediaReady(video,'loadeddata',lifecycle.signal);
        if(video.seeking)await mediaReady(video,'seeked',lifecycle.signal);
        if(!video.seeking&&video.readyState>=2&&video.currentTime===time)setReferenceInput({state:'loaded'});
      }
      if(!player&&(data.manifest.model||state.referenceInput.state!=='loaded'))throw new Error('JOB_VISUAL_UNAVAILABLE');
      await restorePublicationNavigation();
      if(disposed)return;
      markScreenReady();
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
  suspendedPreview=false;pairScreen.pairGesture=null;++activation;
  screenRoot.inert=true;
 }else{persistence?.dispose();persistence=null;}
 if(editorWindow.rigReviewEditor===publicEditor)delete editorWindow.rigReviewEditor;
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
  if(partsOnly)await setupPartsPersistence?.();
  else if(!host?.record||host.record.hasPicture)await setupPersistence(true);
  if(disposed){persistence?.dispose();persistence=null;return;}
  suspended=false;if(rigActState.jobProgress)renderAskHeadline();
  if(!partsOnly&&(!host?.record||host.record.hasPicture)){cancelAnimationFrame(frameHandle);frameHandle=requestAnimationFrame(tick);}ready=true;
 }finally{screenRoot.inert=ready?wasInert:true;if(ready&&!disposed)markScreenReady();}
}
function disposeScreen():void {checkpointPair?.release();releaseInterview?.();releaseInterview=null;
 if(disposed)return;suspendScreen();disposed=true;lifecycle.abort();releaseResume?.();releaseResume=undefined;
 persistence?.dispose();persistence=null;disconnectLive?.();
 comments?.dispose();partsSubject?.dispose();parts?.dispose();parts=null;turnPad?.dispose();inspectorBlocks?.dispose();inspectorTabs?.dispose();
 workspace?.dispose();controlDispose?.();appearance?.dispose();rigInspector.actBar.dispose();shell.dispose();
 viewDisposers.forEach(dispose=>dispose());handoffRefresh.cancel();
 if(paired){
  for(const side of ['a','b'] as const){releasePairThumbnails(side);pairOverlays[side]?.dispose();pairPlayers[side]?.dispose();pairAssets[side]?.dispose();}
  parts=null;
 }else{overlays?.dispose();player?.dispose();assets?.dispose();}
}
window.addEventListener('pagehide',disposeScreen,{once:true,signal:lifecycle.signal});
/** Old feedback bookmarks keep their inspection mode; only an explicit reveal opens the act. */
function showInspector(name:string,reveal=true):void {if(name==='feedback'){if(reveal)openReview();return;}if(reveal)inspectorTabs?.select(name);else inspectorTabs?.restore(name);}
let modeDisposers:(()=>void)[]=[];
viewDisposers.push(()=>{for(const release of modeDisposers)release();modeDisposers=[];});
function bindInspector(partsSubject=false):void {
 inspectorTabs?.dispose();
 for(const release of modeDisposers)release();modeDisposers=[];
 rigInspector.row.reveal=()=>workspace?.revealInspector();
 inspectorTabs=bindInspectorTabs(()=>{const mode=inspectorTabs?.state();if(mode)inspectorBlocks?.activate(mode);if(!paired&&!checkpointPair)syncQuestionImage();workspace?.afterTab();renderLayout();if(paired)refreshPairMode();},()=>workspace?.beforeTab(),rigInspector.row);
 viewDisposers.push(bindHeaderModeAvailability({root:screenDom,...partsSubject?{model:false,parts:true}:{model:!!data.manifest.model,preRig:data.capabilities.preRig,parts:!!host?.record&&!data.manifest.model}}));
 for(const mode of screenDom.querySelectorAll<HTMLButtonElement>('[data-mode]'))if(mode.dataset.mode==='rig'||mode.dataset.mode==='playback'||paired&&mode.dataset.mode==='compare')modeDisposers.push(bindOwnedHandler(mode,'onclick',()=>{
  if(checkpointPair?.replayFor!==undefined)void syncCheckpointPair(false);
  showInspector(mode.dataset.mode!);
 }));
}
/** Pause at the held time and reveal the existing act without changing Setup/Animate mode. */
function openReview():void {if(paired)void pairTransport?.pause(true).catch(error=>message(errorText(error),true));else pause();if(!paired&&!partsOnly)syncCorrectionStage();workspace?.revealCommunication();}
function unitScaleMessage(target:CameraTarget):void {return presentUnitScaleMessage(stage, target);}
let reviewDialogDispose:(()=>void)|null=null;
viewDisposers.push(()=>{reviewDialogDispose?.();reviewDialogDispose=null;});
function bindReviewDialog():void {reviewDialogDispose?.();reviewDialogDispose=bindOwnedHandler(select('correction-stage'),'onchange',syncCorrectionStage);describeNativeScale(button('native-one'));}
function currentAuthoredProjection() {return presentCurrentAuthoredProjection(stage);}
function rigProject(authored?:ReturnType<typeof currentAuthoredProjection>) {return presentRigProject(stage,authored);}
function redrawOverlay(fresh:boolean):void {return presentRedrawOverlay(stage, fresh);}
/** The pair keeps the source and the rebuild record of each pane when tools follow focus. */
const pairJobsUI=createJobUiState(():PairSide=>editSide);
const pairSinks={a:pairJobsUI.sink('a'),b:pairJobsUI.sink('b')};
let hostAttached=false,releaseInterview:(()=>void)|null=null;
let chestFormPart:string|null=null;
let appliedHistory:RigScreenPorts['appliedHistory']=null;
let stageSource:RigScreenPorts['stageSource']=null;
let stripView:RigScreenPorts['stripView']=null;
let stageCorrectionPart:string|null=null,stageCorrectionRebinding=0,stageDraftRequestToken=0;
let stageDraftSelection:RigScreenPorts['stageDraftSelection']=null;
let refreshStageParts:(()=>void)|null=null;
const controllersSlot:MainScreenControllersSlot={};
let controllers:MainScreenControllers,pairScreen:MainPairScreen;
let drawRig:RigScreenPorts['drawRig']=(action,previousFrame)=>controllers.playerScreen.drawRig(action,previousFrame);
const ports:RigScreenPorts=createMainScreenPorts(state,{
 screenUrl,managed,inputRoot,paired,pairPlayers,pairSidePrefix,toolSide,lifecycle,isActive,waitForActive,markScreenReady,
 setScreenTitle,persistenceOptions,onScreenLanguage,screenDom,chestField,el,input,select,button,text,option,errorText,
 controls,primaryToolbar,secondaryToolbar,rigInspector,rigAsk,partsCanvas,partsReference,boundSceneCamera,
 selectedSceneCamera,heldSceneCamera,activeScene,rebuildFramingBoxes,stage,viewport,rigFramingBox,fitCamera,paneFrame,
 renderCameraControls,updateCamera,fitActiveCamera,recordComments,localCommentNotes,refreshAnimationInspection,
 activeSetupBones,hasStageModel,viewDisposers,layers,readSetupChest,activeChestMapping,reportView,wind,
 environmentApplied,gravityValue,useWorld,stageWorld,syncEnvironmentInputs,stepWorldEnvironment,physicsPreview,message,
 reportCommentRefusal,clearCommentRefusal,api,referenceUrl,assetUrl,setView,chooseInspectionView,layoutEligibility,
 renderLayout,renderSequenceFrame,showReference,tick,bindWorkspace,showCheckpointPair,mountCheckpointPair,
 syncQuestionImage,suspendScreen,resumeScreen,disposeScreen,showInspector,bindInspector,openReview,
 currentAuthoredProjection,rigProject,redrawOverlay,pairSinks,dispatchSharedControl,rigActControls,rigActState,
 syncCheckpointPair,sendComments,mayRender,alignCameras,leaveRigDifference,sceneBox,leavePreviousBuild,setAdjust,
 holdVideoReference,audioPlaying,
},{
 get inDrawRig(){return inDrawRig;},set inDrawRig(v){inDrawRig=v;},get drawnSceneCamera(){return drawnSceneCamera;},set drawnSceneCamera(v){drawnSceneCamera=v;},
 get sceneComposite(){return sceneComposite;},set sceneComposite(v){sceneComposite=v;},get overlays(){return overlays;},
 get turnAdjust(){return turnAdjust;},set turnAdjust(v){turnAdjust=v;},get referenceGeneration(){return referenceGeneration;},
 get suspendedPreview(){return suspendedPreview;},set suspendedPreview(v){suspendedPreview=v;},get lastFrame(){return lastFrame;},set lastFrame(v){lastFrame=v;},
 get playbackCarry(){return playbackCarry;},set playbackCarry(v){playbackCarry=v;},get controlWork(){return controlWork;},
 get editSide(){return editSide;},get pairTransport(){return pairTransport;},get suspended(){return suspended;},get disposed(){return disposed;},
 get frameHandle(){return frameHandle;},set frameHandle(v){frameHandle=v;},get navigationMissing(){return navigationMissing;},set navigationMissing(v){navigationMissing=v;},
 get publicEditor(){return publicEditor;},set publicEditor(v){publicEditor=v;},get workspace(){return workspace;},get host(){return host;},
 get access(){return access;},get partsOnly(){return partsOnly;},get video(){return video;},get previousBuildView(){return previousBuildView;},
 get partsSubject(){return partsSubject;},set partsSubject(v){partsSubject=v;},get setupPartsPersistence(){return setupPartsPersistence;},set setupPartsPersistence(v){setupPartsPersistence=v;},
 get rigDifference(){return rigDifference;},get checkpointPair(){return checkpointPair;},
 get sceneCameraBinding(){return sceneCameraBinding;},set sceneCameraBinding(v){sceneCameraBinding=v;},get sceneCameraTrack(){return sceneCameraTrack;},set sceneCameraTrack(v){sceneCameraTrack=v;},
 get readOnly(){return readOnly;},set readOnly(v){readOnly=v;},get actReadOnly(){return actReadOnly;},set actReadOnly(v){actReadOnly=v;},
 get data(){return data;},get session(){return session;},set session(v){session=v;},get persistence(){return persistence;},set persistence(v){persistence=v;},
 get submittedBaseline(){return submittedBaseline;},get assets(){return assets;},set assets(v){assets=v;},
 get player(){return player;},set player(v){player=v;},get animation(){return animation;},set animation(v){animation=v;},
 get playing(){return playing;},set playing(v){playing=v;},get time(){return time;},set time(v){time=v;},
 get duration(){return duration;},set duration(v){duration=v;},get comments(){return comments;},set comments(v){comments=v;},
 get localCommentSource(){return localCommentSource;},set localCommentSource(v){localCommentSource=v;},get view(){return view;},set view(v){view=v;},
 get rigInput(){return rigInput;},set rigInput(v){rigInput=v;},get parts(){return parts;},set parts(v){parts=v;},
 get animationPanel(){return animationPanel;},get inspectionSourceState(){return inspectionSourceState;},set inspectionSourceState(v){inspectionSourceState=v;},
 get chestEditor(){return chestEditor;},get meshEditor(){return meshEditor;},get weightsView(){return weightsView;},
 get partModel(){return partModel;},set partModel(v){partModel=v;},get stageModelBones(){return stageModelBones;},set stageModelBones(v){stageModelBones=v;},
 get inspectedModel(){return inspectedModel;},set inspectedModel(v){inspectedModel=v;},get rebuildStatus(){return rebuildStatus;},set rebuildStatus(v){rebuildStatus=v;},
 get appliedOnStage(){return appliedOnStage;},set appliedOnStage(v){appliedOnStage=v;},get rebuildBusy(){return rebuildBusy;},set rebuildBusy(v){rebuildBusy=v;},
 get stageModelHash(){return stageModelHash;},set stageModelHash(v){stageModelHash=v;},get appearance(){return appearance;},get inspectorBlocks(){return inspectorBlocks;},
 get hiddenControlPlayback(){return hiddenControlPlayback;},set hiddenControlPlayback(v){hiddenControlPlayback=v;},
 get chestMapping(){return chestMapping;},set chestMapping(v){chestMapping=v;},get setupChestWorld(){return setupChestWorld;},set setupChestWorld(v){setupChestWorld=v;},
 get referenceSize(){return referenceSize;},get idleAdjust(){return idleAdjust;},get dialAdjust(){return dialAdjust;},
 get turnPad(){return turnPad;},set turnPad(v){turnPad=v;},get animAdjust(){return animAdjust;},get meshPanel(){return meshPanel;},get requirementsPanel(){return requirementsPanel;},
 get commentRefusal(){return commentRefusal;},set commentRefusal(v){commentRefusal=v;},get hostAttached(){return hostAttached;},set hostAttached(v){hostAttached=v;},
 get chestFormPart(){return chestFormPart;},set chestFormPart(v){chestFormPart=v;},get appliedHistory(){return appliedHistory;},set appliedHistory(v){appliedHistory=v;},
 get stageSource(){return stageSource;},set stageSource(v){stageSource=v;},get stripView(){return stripView;},set stripView(v){stripView=v;},
 get stageCorrectionPart(){return stageCorrectionPart;},set stageCorrectionPart(v){stageCorrectionPart=v;},get stageCorrectionRebinding(){return stageCorrectionRebinding;},set stageCorrectionRebinding(v){stageCorrectionRebinding=v;},
 get stageDraftRequestToken(){return stageDraftRequestToken;},set stageDraftRequestToken(v){stageDraftRequestToken=v;},get stageDraftSelection(){return stageDraftSelection;},set stageDraftSelection(v){stageDraftSelection=v;},
 get refreshStageParts(){return refreshStageParts;},get drawRig(){return drawRig;},
},()=>controllersSlot as MainScreenControllers,()=>pairScreen);
// The mount owns the draw and frame callbacks so they can be observed independently.
controllers=bindMainScreenControllers(ports,controllersSlot);
drawRig=controllers.playerScreen.drawRig;
let {tickPlaying}=controllers.playback;
const {drawPlayer,initPlayer}=controllers.playerScreen;
const {renderTransport,chooseAnimation,seek,seekFrame,stopAudio,pause,renderCues,seekMarker,tickHeldPhysics,syncPlayerLoop,canRepeatIdle,renderIdle,playPreview,activeFrameClock}=controllers.playback;
const {renderPendingSubjects,syncJobActRow,setJobProgress,stopProgressTimer,renderAskHeadline,updateSavedState,restoreLocalSentRows,renderCheckpoints,chooseCheckpoint,renderCheckpoint,renderProposals,renderProvenance,syncCorrectionStage}=controllers.feedback;
const {openStageCorrection}=controllers.stageDraft,{updateStripControls}=controllers.stripExport;
const {populateChestBones,updateChestMapping}=controllers.jobs.chest;
const {loadRebuildStatus,handoffRefresh,renderDropNotices}=controllers.jobs.builds;
const {controlState,applyControl,waitReferenceMetadata,setupPersistence,navigationBookmark,numericView,inspectionBookmark,restoreInspection}=controllers.inspection;
const {startParts,showRecordComments,startRecord,renderRecordForms,restorePublicationNavigation,setupComments,commentCaptureRefusal}=controllers.record;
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
pairScreen=bindMainPairScreen(ports,state,controllers,{
 pairJobsUI,pairThumbnails,applyControlLayers,pairToolBusy,bind,bindAnimationInspection,cameraAction,bindScreenControl,
 getActivation:()=>activation,getEditRevision:()=>editRevision,setEditRevision:value=>{editRevision=value;},
 setEditSide:value=>{editSide=value;},getSwitchingSide:()=>switchingSide,setSwitchingSide:value=>{switchingSide=value;},
 setData:value=>{data=value;},setOverlays:value=>{overlays=value;},setPairTransport:value=>{pairTransport=value;},
 setReferenceSize:value=>{referenceSize=value;},setIdleAdjust:value=>{idleAdjust=value;},
 setDialAdjust:value=>{dialAdjust=value;},setAnimAdjust:value=>{animAdjust=value;},
});
const {startOrderedPair,releasePairThumbnails,refreshPairMode,pairMode}=pairScreen;
// Keep probe-observed lexical bindings reachable in mountRigScreen scope.
void [activeFrameClock,numericView,inspectionBookmark,restoreInspection,commentCaptureRefusal,pairMode];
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
