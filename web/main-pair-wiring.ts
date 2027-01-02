import type {PairContext} from './pair-side-builds.ts';
import type {RigScreenPorts} from './rig-screen-ports.ts';

export type PairScreenExtraDeps = Pick<
  PairContext,
  | 'runReadings'
  | 'handoffRefresh'
  | 'rigStageJobState'
  | 'showRebuildStatus'
  | 'renderApplied'
  | 'rigStageJobs'
  | 'worldFor'
  | 'checkAnimation'
  | 'refreshDensityStrip'
  | 'appliedStatus'
  | 'renderAppliedBlocks'
  | 'pairJobsUI'
  | 'populateChestBones'
  | 'refreshPhysics'
  | 'updateChestMapping'
  | 'loadRequirements'
  | 'renderStrip'
  | 'applyEnvironment'
  | 'environmentApplied'
  | 'renderEnvironment'
  | 'pairThumbnails'
  | 'boneSetup'
  | 'applyControlLayers'
  | 'pairToolBusy'
  | 'commentPreviewRefusal'
  | 'commentCaptureRefusal'
  | 'renderChest'
  | 'restoreEnvironment'
  | 'bind'
  | 'bindAnimationInspection'
  | 'renderDropNotices'
  | 'cameraAction'
  | 'clipMoved'
  | 'updateStripControls'
  | 'environmentInputs'
  | 'refreshApplied'
  | 'bindScreenControl'
  | 'setData'
> & {
  readonly getActivation: () => number;
  readonly getEditRevision: () => number;
  readonly setEditRevision: (value: number) => void;
  readonly setEditSide: (value: PairContext['editSide']) => void;
  readonly getSwitchingSide: () => boolean;
  readonly setSwitchingSide: (value: boolean) => void;
  readonly setPairData: (value: PairContext['pairData']) => void;
  readonly setPairRebuildOwner: (value: PairContext['pairRebuildOwner']) => void;
  readonly setOverlays: (value: PairContext['overlays']) => void;
  readonly setPairTransport: (value: PairContext['pairTransport']) => void;
  readonly setPairReview: (value: PairContext['pairReview']) => void;
  readonly setReferenceSize: (value: PairContext['referenceSize']) => void;
  readonly setIdleAdjust: (value: PairContext['idleAdjust']) => void;
  readonly setDialAdjust: (value: PairContext['dialAdjust']) => void;
  readonly setAnimAdjust: (value: PairContext['animAdjust']) => void;
};

/** Adapt live screen ports and mount-local callbacks into the pair-screen context. */
export function createPairScreenContext(
  ports: RigScreenPorts,
  extra: PairScreenExtraDeps,
): PairContext {
  return {
    pairSinks: ports.pairSinks,
    runReadings: extra.runReadings,
    api: ports.api,
    pairSidePrefix: ports.pairSidePrefix,
    handoffRefresh: extra.handoffRefresh,
    rigStageJobState: extra.rigStageJobState,
    showRebuildStatus: extra.showRebuildStatus,
    renderApplied: extra.renderApplied,
    rigStageJobs: extra.rigStageJobs,
    stageWorld: ports.stageWorld,
    useWorld: ports.useWorld,
    worldFor: extra.worldFor,
    checkAnimation: extra.checkAnimation,
    screenUrl: ports.screenUrl,
    refreshDensityStrip: extra.refreshDensityStrip,
    appliedStatus: extra.appliedStatus,
    renderAppliedBlocks: extra.renderAppliedBlocks,
    stage: ports.stage,
    pairJobsUI: extra.pairJobsUI,
    viewport: ports.viewport,
    inputRoot: ports.inputRoot,
    populateChestBones: extra.populateChestBones,
    refreshPhysics: extra.refreshPhysics,
    refreshAnimationInspection: ports.refreshAnimationInspection,
    updateChestMapping: extra.updateChestMapping,
    renderReadingTicks: ports.renderReadingTicks,
    loadRequirements: extra.loadRequirements,
    renderStrip: extra.renderStrip,
    applyEnvironment: extra.applyEnvironment,
    setAdjust: ports.setAdjust,
    environmentApplied: extra.environmentApplied,
    renderEnvironment: extra.renderEnvironment,
    pairThumbnails: extra.pairThumbnails,
    assetUrl: ports.assetUrl,
    readSetupChest: ports.readSetupChest,
    stageLoadInputs: ports.stageLoadInputs,
    createInspectionPlayer: ports.createInspectionPlayer,
    boneSetup: extra.boneSetup,
    stepEnvironment: ports.stepEnvironment,
    paneFrame: ports.paneFrame,
    applyControlLayers: extra.applyControlLayers,
    canRepeatIdle: ports.canRepeatIdle,
    pairToolBusy: extra.pairToolBusy,
    dispatchSharedControl: ports.dispatchSharedControl,
    updateCamera: ports.updateCamera,
    commentPreviewRefusal: extra.commentPreviewRefusal,
    commentCaptureRefusal: extra.commentCaptureRefusal,
    openReview: ports.openReview,
    persistenceOptions: ports.persistenceOptions,
    renderChest: extra.renderChest,
    restoreEnvironment: extra.restoreEnvironment,
    setScreenTitle: ports.setScreenTitle,
    bind: extra.bind,
    bindAnimationInspection: extra.bindAnimationInspection,
    renderDropNotices: extra.renderDropNotices,
    cameraAction: extra.cameraAction,
    fitActiveCamera: ports.fitActiveCamera,
    mayRender: ports.mayRender,
    clipMoved: extra.clipMoved,
    sendComments: ports.sendComments,
    download: ports.download,
    updateStripControls: extra.updateStripControls,
    environmentInputs: extra.environmentInputs,
    syncEnvironmentInputs: ports.syncEnvironmentInputs,
    refreshApplied: extra.refreshApplied,
    renderIdle: ports.renderIdle,
    playPreview: ports.playPreview,
    markScreenReady: ports.markScreenReady,
    bindScreenControl: extra.bindScreenControl,
    get inspectedModel() { return ports.inspectedModel; },
    set inspectedModel(value) { ports.inspectedModel = value; },
    get stageSource() { return ports.stageSource; },
    set stageSource(value) { ports.stageSource = value; },
    get stageModelHash() { return ports.stageModelHash; },
    set stageModelHash(value) { ports.stageModelHash = value; },
    get rebuildStatus() { return ports.rebuildStatus; },
    set rebuildStatus(value) { ports.rebuildStatus = value; },
    get appliedOnStage() { return ports.appliedOnStage; },
    set appliedOnStage(value) { ports.appliedOnStage = value; },
    get stageCheck() { return ports.stageCheck; },
    set stageCheck(value) { ports.stageCheck = value; },
    get appliedHistory() { return ports.appliedHistory; },
    set appliedHistory(value) { ports.appliedHistory = value; },
    get stripPending() { return ports.stripPending; },
    set stripPending(value) { ports.stripPending = value; },
    get stripView() { return ports.stripView; },
    set stripView(value) { ports.stripView = value; },
    get readoutStage() { return ports.readoutStage; },
    set readoutStage(value) { ports.readoutStage = value; },
    get partModel() { return ports.partModel; },
    set partModel(value) { ports.partModel = value; },
    get inspectionSourceState() { return ports.inspectionSourceState; },
    set inspectionSourceState(value) { ports.inspectionSourceState = value; },
    get setupChestWorld() { return ports.setupChestWorld; },
    set setupChestWorld(value) { ports.setupChestWorld = value; },
    get inspectedDocument() { return ports.inspectedDocument; },
    set inspectedDocument(value) { ports.inspectedDocument = value; },
    get inspectedDocumentReason() { return ports.inspectedDocumentReason; },
    set inspectedDocumentReason(value) { ports.inspectedDocumentReason = value; },
    get stageDocumentSet() { return ports.stageDocumentSet; },
    set stageDocumentSet(value) { ports.stageDocumentSet = value; },
    get chestFormPart() { return ports.chestFormPart; },
    set chestFormPart(value) { ports.chestFormPart = value; },
    get readingsJob() { return ports.readingsJob; },
    set readingsJob(value) { ports.readingsJob = value; },
    get stageClock() { return ports.stageClock; },
    set stageClock(value) { ports.stageClock = value; },
    get pairData() { return ports.pairData; },
    set pairData(value) { extra.setPairData(value); },
    get meshPanel() { return ports.meshPanel; },
    get requirementsPanel() { return ports.requirementsPanel; },
    get editSide() { return ports.editSide; },
    set editSide(value) { extra.setEditSide(value); },
    get chestEditor() { return ports.chestEditor; },
    get animationPanel() { return ports.animationPanel; },
    get rebuildBusy() { return ports.rebuildBusy; },
    set rebuildBusy(value) { ports.rebuildBusy = value; },
    get pairRebuildOwner() { return ports.pairRebuildOwner; },
    set pairRebuildOwner(value) { extra.setPairRebuildOwner(value); },
    get comments() { return ports.comments; },
    set comments(value) { ports.comments = value; },
    get access() { return ports.access; },
    get retargetPanel() { return ports.retargetPanel; },
    get cutsPanel() { return ports.cutsPanel; },
    get clothPanel() { return ports.clothPanel; },
    get parts() { return ports.parts; },
    set parts(value) { ports.parts = value; },
    get readOnly() { return ports.readOnly; },
    set readOnly(value) { ports.readOnly = value; },
    get switchingSide() { return extra.getSwitchingSide(); },
    set switchingSide(value) { extra.setSwitchingSide(value); },
    get player() { return ports.player; },
    set player(value) { ports.player = value; },
    get physicsPanel() { return ports.physicsPanel; },
    get editRevision() { return extra.getEditRevision(); },
    set editRevision(value) { extra.setEditRevision(value); },
    setData: extra.setData,
    get assets() { return ports.assets; },
    set assets(value) { ports.assets = value; },
    get overlays() { return ports.overlays; },
    set overlays(value) { extra.setOverlays(value); },
    get idleAdjust() { return ports.idleAdjust; },
    set idleAdjust(value) { extra.setIdleAdjust(value); },
    get dialAdjust() { return ports.dialAdjust; },
    set dialAdjust(value) { extra.setDialAdjust(value); },
    get animAdjust() { return ports.animAdjust; },
    set animAdjust(value) { extra.setAnimAdjust(value); },
    get turnAdjust() { return ports.turnAdjust; },
    set turnAdjust(value) { ports.turnAdjust = value; },
    get meshEditor() { return ports.meshEditor; },
    get weightsView() { return ports.weightsView; },
    get bonesPanel() { return ports.bonesPanel; },
    get idlePanel() { return ports.idlePanel; },
    get rigFieldsPanel() { return ports.rigFieldsPanel; },
    get readingsPanel() { return ports.readingsPanel; },
    get pairTransport() { return ports.pairTransport; },
    set pairTransport(value) { extra.setPairTransport(value); },
    get time() { return ports.time; },
    set time(value) { ports.time = value; },
    get persistence() { return ports.persistence; },
    set persistence(value) { ports.persistence = value; },
    get disposed() { return ports.disposed; },
    get activation() { return extra.getActivation(); },
    get duration() { return ports.duration; },
    set duration(value) { ports.duration = value; },
    get joltQueue() { return ports.joltQueue; },
    get turnPad() { return ports.turnPad; },
    set turnPad(value) { ports.turnPad = value; },
    get appearance() { return ports.appearance; },
    get pairReview() { return ports.pairReview; },
    set pairReview(value) { extra.setPairReview(value); },
    get stripBusy() { return ports.stripBusy; },
    get video() { return ports.video; },
    get hiddenControlPlayback() { return ports.hiddenControlPlayback; },
    set hiddenControlPlayback(value) { ports.hiddenControlPlayback = value; },
    get workspace() { return ports.workspace; },
    get inspectorBlocks() { return ports.inspectorBlocks; },
    get draftConflict() { return ports.draftConflict; },
    set draftConflict(value) { ports.draftConflict = value; },
    get animation() { return ports.animation; },
    set animation(value) { ports.animation = value; },
    get actReadOnly() { return ports.actReadOnly; },
    set actReadOnly(value) { ports.actReadOnly = value; },
    get referenceSize() { return ports.referenceSize; },
    set referenceSize(value) { extra.setReferenceSize(value); },
  };
}
