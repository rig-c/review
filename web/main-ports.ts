import {bindFeedbackScreen} from './feedback-screen.ts';
import {bindInspectionScreen} from './inspection-screen.ts';
import {createPairScreenContext} from './main-pair-wiring.ts';
import {bindPairScreen} from './pair-screen.ts';
import type {PairSide} from './pair-transport.ts';
import {bindPlaybackScreen} from './playback-screen.ts';
import {bindPlayerScreen} from './player-screen.ts';
import {bindRecordScreen} from './record-screen.ts';
import type {RecordPicture} from './reference-pane.ts';
import type {RigScreenPorts} from './rig-screen-ports.ts';
import {bindStageDraft} from './stage-draft.ts';
import {bindStageJobsScreen} from './stage-jobs-screen.ts';
import {bindStripExport} from './strip-export-controls.ts';
import type {bindDirectionPanel} from './direction-panel.ts';
import type {InputState} from '../src/comparison-eligibility.ts';

/** Mutable controller-shared screen state that does not need lexical bindings in main.ts. */
export interface MainScreenState {
  activeInterviewImages: readonly RecordPicture[] | null;
  activeInterviewImage: RecordPicture | null;
  axisInspection: boolean;
  bonesPanel: RigScreenPorts['bonesPanel'];
  checkpoint: RigScreenPorts['checkpoint'];
  clothPanel: RigScreenPorts['clothPanel'];
  controlledVideoSample: {media: HTMLVideoElement; position: number; time: number} | null;
  cutsPanel: RigScreenPorts['cutsPanel'];
  densityBusy: boolean;
  densityStrip: RigScreenPorts['densityStrip'];
  directionPanel: ReturnType<typeof bindDirectionPanel> | undefined;
  dirty: boolean;
  draftConflict: boolean;
  draftStatus: string | null;
  effectiveView: RigScreenPorts['effectiveView'];
  environmentCheckBusy: boolean;
  environmentNote: string;
  idlePanel: RigScreenPorts['idlePanel'];
  inspectedDocument: unknown;
  inspectedDocumentReason: string | null;
  joltQueue: RigScreenPorts['joltQueue'];
  lastOverlay: RigScreenPorts['lastOverlay'];
  lastPoseFrame: number;
  pairData: RigScreenPorts['pairData'];
  pairRebuildOwner: PairSide | null;
  pairReview: RigScreenPorts['pairReview'];
  partsSubmittedIssues: ReadonlySet<string>;
  physicsPanel: RigScreenPorts['physicsPanel'];
  readingsBusy: boolean;
  readingsJob: RigScreenPorts['readingsJob'];
  readingsPanel: RigScreenPorts['readingsPanel'];
  readoutStage: RigScreenPorts['readoutStage'];
  recordCommentKey: string;
  referenceInput: InputState;
  retargetPanel: RigScreenPorts['retargetPanel'];
  rigFieldsPanel: RigScreenPorts['rigFieldsPanel'];
  saving: boolean;
  sceneCameraRefusal: string | null;
  seekingControl: boolean;
  selectedPerson: string;
  sequence: RigScreenPorts['sequence'];
  stageCheck: RigScreenPorts['stageCheck'];
  stageClock: RigScreenPorts['stageClock'];
  stageDocumentSet: boolean;
  stripBusy: boolean;
  stripPending: RigScreenPorts['stripPending'];
}

export function createMainScreenState(): MainScreenState {
  return {
    activeInterviewImages: null,
    activeInterviewImage: null,
    axisInspection: false,
    bonesPanel: null,
    checkpoint: undefined,
    clothPanel: null,
    controlledVideoSample: null,
    cutsPanel: null,
    densityBusy: false,
    densityStrip: null,
    directionPanel: undefined,
    dirty: false,
    draftConflict: false,
    draftStatus: null,
    effectiveView: null,
    environmentCheckBusy: false,
    environmentNote: '',
    idlePanel: null,
    inspectedDocument: null,
    inspectedDocumentReason: null,
    joltQueue: [],
    lastOverlay: null,
    lastPoseFrame: -1,
    pairData: null,
    pairRebuildOwner: null,
    pairReview: null,
    partsSubmittedIssues: new Set(),
    physicsPanel: null,
    readingsBusy: false,
    readingsJob: null,
    readingsPanel: null,
    readoutStage: null,
    recordCommentKey: '',
    referenceInput: {state: 'absent'},
    retargetPanel: null,
    rigFieldsPanel: null,
    saving: false,
    sceneCameraRefusal: null,
    seekingControl: false,
    selectedPerson: '',
    sequence: null,
    stageCheck: null,
    stageClock: null,
    stageDocumentSet: false,
    stripBusy: false,
    stripPending: null,
  };
}

export interface MainScreenControllers {
  readonly playerScreen: ReturnType<typeof bindPlayerScreen>;
  readonly playback: ReturnType<typeof bindPlaybackScreen>;
  readonly feedback: ReturnType<typeof bindFeedbackScreen>;
  readonly stageDraft: ReturnType<typeof bindStageDraft>;
  readonly stripExport: ReturnType<typeof bindStripExport>;
  readonly jobs: ReturnType<typeof bindStageJobsScreen>;
  readonly inspection: ReturnType<typeof bindInspectionScreen>;
  readonly record: ReturnType<typeof bindRecordScreen>;
}

export type MainScreenControllersSlot = {
  -readonly [K in keyof MainScreenControllers]?: MainScreenControllers[K];
};

/** Instantiate every per-mount single-rig controller in initialization order, populating target incrementally. */
export function bindMainScreenControllers(
  ports: RigScreenPorts,
  target: MainScreenControllersSlot = {},
): MainScreenControllers {
  target.playerScreen = bindPlayerScreen(ports);
  target.playback = bindPlaybackScreen(ports);
  target.feedback = bindFeedbackScreen(ports);
  target.stageDraft = bindStageDraft(ports);
  target.stripExport = bindStripExport(ports);
  target.jobs = bindStageJobsScreen(ports);
  target.inspection = bindInspectionScreen(ports);
  target.record = bindRecordScreen(ports);
  return target as MainScreenControllers;
}

export type MainPairScreen = ReturnType<typeof bindPairScreen>;

/** Fixed callbacks, DOM handles and view helpers provided by mountRigScreen. */
export type MainScreenPortsBase = Pick<RigScreenPorts,
  | 'screenUrl' | 'managed' | 'inputRoot' | 'paired' | 'pairPlayers' | 'pairSidePrefix' | 'toolSide'
  | 'lifecycle' | 'isActive' | 'waitForActive' | 'markScreenReady' | 'setScreenTitle' | 'persistenceOptions'
  | 'onScreenLanguage' | 'screenDom' | 'chestField' | 'el' | 'input' | 'select' | 'button' | 'text'
  | 'option' | 'errorText' | 'controls' | 'primaryToolbar' | 'secondaryToolbar' | 'rigInspector'
  | 'rigAsk' | 'partsCanvas' | 'partsReference' | 'boundSceneCamera' | 'selectedSceneCamera'
  | 'heldSceneCamera' | 'activeScene' | 'rebuildFramingBoxes' | 'stage' | 'viewport' | 'rigFramingBox'
  | 'fitCamera' | 'paneFrame' | 'renderCameraControls' | 'updateCamera' | 'fitActiveCamera'
  | 'recordComments' | 'localCommentNotes' | 'refreshAnimationInspection' | 'activeSetupBones'
  | 'hasStageModel' | 'viewDisposers' | 'layers' | 'readSetupChest' | 'activeChestMapping'
  | 'reportView' | 'wind' | 'environmentApplied' | 'gravityValue' | 'useWorld' | 'stageWorld'
  | 'syncEnvironmentInputs' | 'stepWorldEnvironment' | 'physicsPreview' | 'message'
  | 'reportCommentRefusal' | 'clearCommentRefusal' | 'api' | 'referenceUrl' | 'assetUrl' | 'setView'
  | 'chooseInspectionView' | 'layoutEligibility' | 'renderLayout' | 'renderSequenceFrame'
  | 'showReference' | 'tick' | 'bindWorkspace' | 'showCheckpointPair' | 'mountCheckpointPair'
  | 'syncQuestionImage' | 'suspendScreen' | 'resumeScreen' | 'disposeScreen' | 'showInspector'
  | 'bindInspector' | 'openReview' | 'currentAuthoredProjection' | 'rigProject' | 'redrawOverlay'
  | 'pairSinks' | 'dispatchSharedControl' | 'rigActControls' | 'rigActState' | 'syncCheckpointPair'
  | 'sendComments' | 'mayRender' | 'alignCameras' | 'leaveRigDifference' | 'sceneBox'
  | 'leavePreviousBuild' | 'setAdjust' | 'holdVideoReference' | 'audioPlaying'
>;

/** Lexical cells kept directly inside mountRigScreen for probe and source-slice compatibility. */
export type MainScreenAnchoredPorts = Pick<RigScreenPorts,
  | 'inDrawRig' | 'drawnSceneCamera' | 'sceneComposite' | 'overlays' | 'turnAdjust'
  | 'referenceGeneration' | 'suspendedPreview' | 'lastFrame' | 'playbackCarry' | 'controlWork'
  | 'editSide' | 'pairTransport' | 'suspended' | 'disposed' | 'frameHandle' | 'navigationMissing'
  | 'publicEditor' | 'workspace' | 'host' | 'access' | 'partsOnly' | 'video' | 'previousBuildView'
  | 'partsSubject' | 'setupPartsPersistence' | 'rigDifference' | 'checkpointPair' | 'sceneCameraBinding' | 'sceneCameraTrack' | 'readOnly'
  | 'actReadOnly' | 'data' | 'session' | 'persistence' | 'submittedBaseline' | 'assets' | 'player'
  | 'animation' | 'playing' | 'time' | 'duration' | 'comments' | 'localCommentSource' | 'view'
  | 'rigInput' | 'parts' | 'animationPanel' | 'inspectionSourceState' | 'chestEditor' | 'meshEditor'
  | 'weightsView' | 'partModel' | 'stageModelBones' | 'inspectedModel' | 'rebuildStatus'
  | 'appliedOnStage' | 'rebuildBusy' | 'stageModelHash' | 'appearance' | 'inspectorBlocks'
  | 'hiddenControlPlayback' | 'chestMapping' | 'setupChestWorld' | 'referenceSize' | 'idleAdjust'
  | 'dialAdjust' | 'turnPad' | 'animAdjust' | 'meshPanel' | 'requirementsPanel' | 'commentRefusal'
  | 'hostAttached' | 'chestFormPart' | 'appliedHistory' | 'stageSource' | 'stripView'
  | 'stageCorrectionPart' | 'stageCorrectionRebinding' | 'stageDraftRequestToken'
  | 'stageDraftSelection' | 'refreshStageParts'
>;

/** Build the unified RigScreenPorts facade forwarding state, anchored cells and mounted controllers. */
export function createMainScreenPorts(
  state: MainScreenState,
  base: MainScreenPortsBase,
  anchored: MainScreenAnchoredPorts,
  getControllers: () => MainScreenControllers,
  getPairScreen: () => MainPairScreen,
): RigScreenPorts {
  const ports: RigScreenPorts = {
    ...base,
    // State cells owned by MainScreenState.
    get activeInterviewImages(){return state.activeInterviewImages;},
    get activeInterviewImage(){return state.activeInterviewImage;},set activeInterviewImage(value){state.activeInterviewImage=value;},
    get axisInspection(){return state.axisInspection;},set axisInspection(value){state.axisInspection=value;},
    get bonesPanel(){return state.bonesPanel;},
    get checkpoint(){return state.checkpoint;},set checkpoint(value){state.checkpoint=value;},
    get clothPanel(){return state.clothPanel;},
    get controlledVideoSample(){return state.controlledVideoSample;},set controlledVideoSample(value){state.controlledVideoSample=value;},
    get cutsPanel(){return state.cutsPanel;},
    get densityBusy(){return state.densityBusy;},set densityBusy(value){state.densityBusy=value;},
    get densityStrip(){return state.densityStrip;},
    get directionPanel(){return state.directionPanel;},
    get dirty(){return state.dirty;},set dirty(value){state.dirty=value;},
    get draftConflict(){return state.draftConflict;},set draftConflict(value){state.draftConflict=value;},
    get draftStatus(){return state.draftStatus;},set draftStatus(value){state.draftStatus=value;},
    get effectiveView(){return state.effectiveView;},set effectiveView(value){state.effectiveView=value;},
    get environmentCheckBusy(){return state.environmentCheckBusy;},set environmentCheckBusy(value){state.environmentCheckBusy=value;},
    get environmentNote(){return state.environmentNote;},set environmentNote(value){state.environmentNote=value;},
    get idlePanel(){return state.idlePanel;},
    get inspectedDocument(){return state.inspectedDocument;},set inspectedDocument(value){state.inspectedDocument=value;},
    get inspectedDocumentReason(){return state.inspectedDocumentReason;},set inspectedDocumentReason(value){state.inspectedDocumentReason=value;},
    get joltQueue(){return state.joltQueue;},set joltQueue(value){state.joltQueue=value;},
    get lastOverlay(){return state.lastOverlay;},
    get lastPoseFrame(){return state.lastPoseFrame;},set lastPoseFrame(value){state.lastPoseFrame=value;},
    get pairData(){return state.pairData;},
    get pairRebuildOwner(){return state.pairRebuildOwner;},
    get pairReview(){return state.pairReview;},
    get partsSubmittedIssues(){return state.partsSubmittedIssues;},set partsSubmittedIssues(value){state.partsSubmittedIssues=value;},
    get physicsPanel(){return state.physicsPanel;},
    get readingsBusy(){return state.readingsBusy;},set readingsBusy(value){state.readingsBusy=value;},
    get readingsJob(){return state.readingsJob;},set readingsJob(value){state.readingsJob=value;},
    get readingsPanel(){return state.readingsPanel;},
    get readoutStage(){return state.readoutStage;},set readoutStage(value){state.readoutStage=value;},
    get recordCommentKey(){return state.recordCommentKey;},set recordCommentKey(value){state.recordCommentKey=value;},
    get referenceInput(){return state.referenceInput;},set referenceInput(value){state.referenceInput=value;},
    get retargetPanel(){return state.retargetPanel;},
    get rigFieldsPanel(){return state.rigFieldsPanel;},
    get saving(){return state.saving;},set saving(value){state.saving=value;},
    get sceneCameraRefusal(){return state.sceneCameraRefusal;},set sceneCameraRefusal(value){state.sceneCameraRefusal=value;},
    get seekingControl(){return state.seekingControl;},set seekingControl(value){state.seekingControl=value;},
    get selectedPerson(){return state.selectedPerson;},set selectedPerson(value){state.selectedPerson=value;},
    get sequence(){return state.sequence;},
    get stageCheck(){return state.stageCheck;},set stageCheck(value){state.stageCheck=value;},
    get stageClock(){return state.stageClock;},set stageClock(value){state.stageClock=value;},
    get stageDocumentSet(){return state.stageDocumentSet;},set stageDocumentSet(value){state.stageDocumentSet=value;},
    get stripBusy(){return state.stripBusy;},set stripBusy(value){state.stripBusy=value;},
    get stripPending(){return state.stripPending;},set stripPending(value){state.stripPending=value;},
    // Anchored lexical cells forwarded straight from mountRigScreen.
    get inDrawRig(){return anchored.inDrawRig;},set inDrawRig(value){anchored.inDrawRig=value;},
    get drawnSceneCamera(){return anchored.drawnSceneCamera;},set drawnSceneCamera(value){anchored.drawnSceneCamera=value;},
    get sceneComposite(){return anchored.sceneComposite;},set sceneComposite(value){anchored.sceneComposite=value;},
    get overlays(){return anchored.overlays;},
    get turnAdjust(){return anchored.turnAdjust;},set turnAdjust(value){anchored.turnAdjust=value;},
    get referenceGeneration(){return anchored.referenceGeneration;},
    get suspendedPreview(){return anchored.suspendedPreview;},set suspendedPreview(value){anchored.suspendedPreview=value;},
    get lastFrame(){return anchored.lastFrame;},set lastFrame(value){anchored.lastFrame=value;},
    get playbackCarry(){return anchored.playbackCarry;},set playbackCarry(value){anchored.playbackCarry=value;},
    get controlWork(){return anchored.controlWork;},
    get editSide(){return anchored.editSide;},
    get pairTransport(){return anchored.pairTransport;},
    get suspended(){return anchored.suspended;},
    get disposed(){return anchored.disposed;},
    get frameHandle(){return anchored.frameHandle;},set frameHandle(value){anchored.frameHandle=value;},
    get navigationMissing(){return anchored.navigationMissing;},set navigationMissing(value){anchored.navigationMissing=value;},
    get publicEditor(){return anchored.publicEditor;},set publicEditor(value){anchored.publicEditor=value;},
    get workspace(){return anchored.workspace;},
    get host(){return anchored.host;},
    get access(){return anchored.access;},
    get partsOnly(){return anchored.partsOnly;},
    get video(){return anchored.video;},
    get previousBuildView(){return anchored.previousBuildView;},
    get partsSubject(){return anchored.partsSubject;},set partsSubject(value){anchored.partsSubject=value;},
    get setupPartsPersistence(){return anchored.setupPartsPersistence;},set setupPartsPersistence(value){anchored.setupPartsPersistence=value;},
    get rigDifference(){return anchored.rigDifference;},
    get checkpointPair(){return anchored.checkpointPair;},
    get sceneCameraBinding(){return anchored.sceneCameraBinding;},set sceneCameraBinding(value){anchored.sceneCameraBinding=value;},
    get sceneCameraTrack(){return anchored.sceneCameraTrack;},set sceneCameraTrack(value){anchored.sceneCameraTrack=value;},
    get readOnly(){return anchored.readOnly;},set readOnly(value){anchored.readOnly=value;},
    get actReadOnly(){return anchored.actReadOnly;},set actReadOnly(value){anchored.actReadOnly=value;},
    get data(){return anchored.data;},
    get session(){return anchored.session;},set session(value){anchored.session=value;},
    get persistence(){return anchored.persistence;},set persistence(value){anchored.persistence=value;},
    get submittedBaseline(){return anchored.submittedBaseline;},
    get assets(){return anchored.assets;},set assets(value){anchored.assets=value;},
    get player(){return anchored.player;},set player(value){anchored.player=value;},
    get animation(){return anchored.animation;},set animation(value){anchored.animation=value;},
    get playing(){return anchored.playing;},set playing(value){anchored.playing=value;},
    get time(){return anchored.time;},set time(value){anchored.time=value;},
    get duration(){return anchored.duration;},set duration(value){anchored.duration=value;},
    get comments(){return anchored.comments;},set comments(value){anchored.comments=value;},
    get localCommentSource(){return anchored.localCommentSource;},set localCommentSource(value){anchored.localCommentSource=value;},
    get view(){return anchored.view;},set view(value){anchored.view=value;},
    get rigInput(){return anchored.rigInput;},set rigInput(value){anchored.rigInput=value;},
    get parts(){return anchored.parts;},set parts(value){anchored.parts=value;},
    get animationPanel(){return anchored.animationPanel;},
    get inspectionSourceState(){return anchored.inspectionSourceState;},set inspectionSourceState(value){anchored.inspectionSourceState=value;},
    get chestEditor(){return anchored.chestEditor;},
    get meshEditor(){return anchored.meshEditor;},
    get weightsView(){return anchored.weightsView;},
    get partModel(){return anchored.partModel;},set partModel(value){anchored.partModel=value;},
    get stageModelBones(){return anchored.stageModelBones;},set stageModelBones(value){anchored.stageModelBones=value;},
    get inspectedModel(){return anchored.inspectedModel;},set inspectedModel(value){anchored.inspectedModel=value;},
    get rebuildStatus(){return anchored.rebuildStatus;},set rebuildStatus(value){anchored.rebuildStatus=value;},
    get appliedOnStage(){return anchored.appliedOnStage;},set appliedOnStage(value){anchored.appliedOnStage=value;},
    get rebuildBusy(){return anchored.rebuildBusy;},set rebuildBusy(value){anchored.rebuildBusy=value;},
    get stageModelHash(){return anchored.stageModelHash;},set stageModelHash(value){anchored.stageModelHash=value;},
    get appearance(){return anchored.appearance;},
    get inspectorBlocks(){return anchored.inspectorBlocks;},
    get hiddenControlPlayback(){return anchored.hiddenControlPlayback;},set hiddenControlPlayback(value){anchored.hiddenControlPlayback=value;},
    get chestMapping(){return anchored.chestMapping;},set chestMapping(value){anchored.chestMapping=value;},
    get setupChestWorld(){return anchored.setupChestWorld;},set setupChestWorld(value){anchored.setupChestWorld=value;},
    get referenceSize(){return anchored.referenceSize;},
    get idleAdjust(){return anchored.idleAdjust;},
    get dialAdjust(){return anchored.dialAdjust;},
    get turnPad(){return anchored.turnPad;},set turnPad(value){anchored.turnPad=value;},
    get animAdjust(){return anchored.animAdjust;},
    get meshPanel(){return anchored.meshPanel;},
    get requirementsPanel(){return anchored.requirementsPanel;},
    get commentRefusal(){return anchored.commentRefusal;},set commentRefusal(value){anchored.commentRefusal=value;},
    get hostAttached(){return anchored.hostAttached;},set hostAttached(value){anchored.hostAttached=value;},
    get chestFormPart(){return anchored.chestFormPart;},set chestFormPart(value){anchored.chestFormPart=value;},
    get appliedHistory(){return anchored.appliedHistory;},set appliedHistory(value){anchored.appliedHistory=value;},
    get stageSource(){return anchored.stageSource;},set stageSource(value){anchored.stageSource=value;},
    get stripView(){return anchored.stripView;},set stripView(value){anchored.stripView=value;},
    get stageCorrectionPart(){return anchored.stageCorrectionPart;},set stageCorrectionPart(value){anchored.stageCorrectionPart=value;},
    get stageCorrectionRebinding(){return anchored.stageCorrectionRebinding;},set stageCorrectionRebinding(value){anchored.stageCorrectionRebinding=value;},
    get stageDraftRequestToken(){return anchored.stageDraftRequestToken;},set stageDraftRequestToken(value){anchored.stageDraftRequestToken=value;},
    get stageDraftSelection(){return anchored.stageDraftSelection;},set stageDraftSelection(value){anchored.stageDraftSelection=value;},
    get refreshStageParts(){return anchored.refreshStageParts;},
    // Controller-forwarded methods.
    get drawRig(){return getControllers().playerScreen.drawRig;},
    get drawPlayer(){return getControllers().playerScreen.drawPlayer;},
    get configureTurnPad(){return getControllers().playerScreen.configureTurnPad;},
    get stageLoadInputs(){return getControllers().playerScreen.stageLoadInputs;},
    get sceneCameraError(){return getControllers().playerScreen.sceneCameraError;},
    get loadSceneCamera(){return getControllers().playerScreen.loadSceneCamera;},
    get configurePartSets(){return getControllers().playerScreen.configurePartSets;},
    get createInspectionPlayer(){return getControllers().playerScreen.createInspectionPlayer;},
    get restartSetupPlayer(){return getControllers().playerScreen.restartSetupPlayer;},
    get renderTransport(){return getControllers().playback.renderTransport;},
    get renderReadingTicks(){return getControllers().playback.renderReadingTicks;},
    get feedbackAnimation(){return getControllers().playback.feedbackAnimation;},
    get activeFrameClock(){return getControllers().playback.activeFrameClock;},
    get seekSceneCameraPose(){return getControllers().playback.seekSceneCameraPose;},
    get authoredControlSeek(){return getControllers().playback.authoredControlSeek;},
    get chooseAnimation(){return getControllers().playback.chooseAnimation;},
    get seek(){return getControllers().playback.seek;},
    get pause(){return getControllers().playback.pause;},
    get renderCues(){return getControllers().playback.renderCues;},
    get chooseAxis(){return getControllers().playback.chooseAxis;},
    get applyAxis(){return getControllers().playback.applyAxis;},
    get canRepeatIdle(){return getControllers().playback.canRepeatIdle;},
    get renderIdle(){return getControllers().playback.renderIdle;},
    get playPreview(){return getControllers().playback.playPreview;},
    get renderPendingSubjects(){return getControllers().feedback.renderPendingSubjects;},
    get syncJobActRow(){return getControllers().feedback.syncJobActRow;},
    get setJobProgress(){return getControllers().feedback.setJobProgress;},
    get renderAnswerControls(){return getControllers().feedback.renderAnswerControls;},
    get markDirty(){return getControllers().feedback.markDirty;},
    get updateSavedState(){return getControllers().feedback.updateSavedState;},
    get isSentAlone(){return getControllers().feedback.isSentAlone;},
    get carryRecordRows(){return getControllers().feedback.carryRecordRows;},
    get hasUnsentComments(){return getControllers().feedback.hasUnsentComments;},
    get restoreLocalSentRows(){return getControllers().feedback.restoreLocalSentRows;},
    get renderDraftState(){return getControllers().feedback.renderDraftState;},
    get renderProvenance(){return getControllers().feedback.renderProvenance;},
    get renderCheckpoints(){return getControllers().feedback.renderCheckpoints;},
    get renderCheckpoint(){return getControllers().feedback.renderCheckpoint;},
    get isSubmittedFeedback(){return getControllers().feedback.isSubmittedFeedback;},
    get renderProposals(){return getControllers().feedback.renderProposals;},
    get renderCommentDetails(){return getControllers().feedback.renderCommentDetails;},
    get download(){return getControllers().feedback.download;},
    get canManageApplied(){return getControllers().stageDraft.canManageApplied;},
    get draftInspectedTarget(){return getControllers().stageDraft.draftInspectedTarget;},
    get draftScratchTarget(){return getControllers().stageDraft.draftScratchTarget;},
    get prepareStageDraftBuild(){return getControllers().stageDraft.prepareStageDraftBuild;},
    get openStageCorrection(){return getControllers().stageDraft.openStageCorrection;},
    get chestRegions(){return getControllers().jobs.chest.chestRegions;},
    get chestCircles(){return getControllers().jobs.chest.chestCircles;},
    get chestMarkers(){return getControllers().jobs.chest.chestMarkers;},
    get populateChestBones(){return getControllers().jobs.chest.populateChestBones;},
    get updateChestMapping(){return getControllers().jobs.chest.updateChestMapping;},
    get renderChest(){return getControllers().jobs.chest.renderChest;},
    get rebindChestPart(){return getControllers().jobs.chest.rebindChestPart;},
    get feedbackEnvironment(){return getControllers().jobs.environment.feedbackEnvironment;},
    get feedbackSchedule(){return getControllers().jobs.environment.feedbackSchedule;},
    get enableEnvironment(){return getControllers().jobs.environment.enableEnvironment;},
    get clipDuration(){return getControllers().jobs.environment.clipDuration;},
    get stepEnvironment(){return getControllers().jobs.environment.stepEnvironment;},
    get applyEnvironment(){return getControllers().jobs.environment.applyEnvironment;},
    get clipMoved(){return getControllers().jobs.environment.clipMoved;},
    get loadRebuildStatus(){return getControllers().jobs.builds.loadRebuildStatus;},
    get readingsContext(){return getControllers().jobs.panels.readingsContext;},
    get boneSetup(){return getControllers().jobs.panels.boneSetup;},
    get inspectControlTime(){return getControllers().inspection.inspectControlTime;},
    get numericView(){return getControllers().inspection.numericView;},
    get inspectionBinding(){return getControllers().inspection.inspectionBinding;},
    get inspectionBookmark(){return getControllers().inspection.inspectionBookmark;},
    get restoreInspection(){return getControllers().inspection.restoreInspection;},
    get navigationBookmark(){return getControllers().inspection.navigationBookmark;},
    get inspectionReferenceInfo(){return getControllers().inspection.inspectionReferenceInfo;},
    get inspectionTimeLimit(){return getControllers().inspection.inspectionTimeLimit;},
    get validateSealedPictureMark(){return getControllers().record.validateSealedPictureMark;},
    get manifestReferenceMatches(){return getControllers().record.manifestReferenceMatches;},
    get recordPictures(){return getControllers().record.recordPictures;},
    get checkpointPairTile(){return getControllers().record.checkpointPairTile;},
    get setEditSide(){return getPairScreen().setEditSide;},
    get pairMode(){return getPairScreen().pairMode;},
    get readSideJobState(){return getPairScreen().readSideJobState;},
    get loadPairRebuildStatus(){return getPairScreen().loadPairRebuildStatus;},
    get pairHandoffs(){return getPairScreen().pairHandoffs;},
    get refreshPairApplied(){return getPairScreen().refreshPairApplied;},
    get pairStageJobs(){return getPairScreen().pairStageJobs;},
    get sideBuilds(){return getPairScreen().sideBuilds;},
    get pairRequirements(){return getPairScreen().pairRequirements;},
    get pairFolds(){return getPairScreen().pairFolds;},
  };
  return ports;
}

/** Bind the compare pair screen using the screen's shared controllers and state cells. */
export function bindMainPairScreen(
  ports: RigScreenPorts,
  state: MainScreenState,
  controllers: MainScreenControllers,
  extra: Pick<Parameters<typeof createPairScreenContext>[1],
    | 'pairJobsUI' | 'pairThumbnails' | 'applyControlLayers' | 'pairToolBusy' | 'bind'
    | 'bindAnimationInspection' | 'cameraAction' | 'bindScreenControl' | 'getActivation'
    | 'getEditRevision' | 'setEditRevision' | 'setEditSide' | 'getSwitchingSide' | 'setSwitchingSide'
    | 'setData' | 'setOverlays' | 'setPairTransport' | 'setReferenceSize'
    | 'setIdleAdjust' | 'setDialAdjust' | 'setAnimAdjust'
  >,
): MainPairScreen {
  const {jobs, record, stripExport} = controllers;
  return bindPairScreen(createPairScreenContext(ports, {
    ...extra,
    runReadings: jobs.panels.runReadings,
    handoffRefresh: jobs.builds.handoffRefresh,
    rigStageJobState: jobs.builds.rigStageJobState,
    showRebuildStatus: jobs.builds.showRebuildStatus,
    renderApplied: jobs.builds.renderApplied,
    rigStageJobs: jobs.builds.rigStageJobs,
    worldFor: jobs.environment.worldFor,
    checkAnimation: jobs.environment.checkAnimation,
    refreshDensityStrip: jobs.mesh.refreshDensityStrip,
    appliedStatus: jobs.builds.appliedStatus,
    renderAppliedBlocks: jobs.builds.renderAppliedBlocks,
    populateChestBones: jobs.chest.populateChestBones,
    refreshPhysics: jobs.environment.refreshPhysics,
    updateChestMapping: jobs.chest.updateChestMapping,
    loadRequirements: jobs.panels.loadRequirements,
    renderStrip: jobs.mesh.renderStrip,
    applyEnvironment: jobs.environment.applyEnvironment,
    environmentApplied: ports.environmentApplied,
    renderEnvironment: jobs.environment.renderEnvironment,
    boneSetup: jobs.panels.boneSetup,
    commentPreviewRefusal: record.commentPreviewRefusal,
    commentCaptureRefusal: record.commentCaptureRefusal,
    renderChest: jobs.chest.renderChest,
    restoreEnvironment: jobs.environment.restoreEnvironment,
    renderDropNotices: jobs.builds.renderDropNotices,
    clipMoved: jobs.environment.clipMoved,
    updateStripControls: stripExport.updateStripControls,
    environmentInputs: jobs.environment.environmentInputs,
    refreshApplied: jobs.builds.refreshApplied,
    setPairData: value => { state.pairData = value; },
    setPairRebuildOwner: value => { state.pairRebuildOwner = value; },
    setPairReview: value => { state.pairReview = value; },
  }));
}
