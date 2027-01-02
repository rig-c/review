import type {RigScreenPorts} from './rig-screen-ports.ts';
import type {RigStageContext} from './rig-stage-context.ts';

export interface RigStageDirectDeps {
  readonly el: RigStageContext['el'];
  readonly input: RigStageContext['input'];
  readonly select: RigStageContext['select'];
  readonly button: RigStageContext['button'];
  readonly text: RigStageContext['text'];
  readonly message: RigStageContext['message'];
  readonly errorText: RigStageContext['errorText'];
  readonly option: RigStageContext['option'];
  readonly screenDom: RigStageContext['screenDom'];
  readonly screenRoot: RigStageContext['screenRoot'];
  readonly shortcutDom: RigStageContext['shortcutDom'];
  readonly lifecycle: RigStageContext['lifecycle'];
  readonly managed: RigStageContext['managed'];
  readonly paired: RigStageContext['paired'];
  readonly isActive: RigStageContext['isActive'];
  readonly waitForActive: RigStageContext['waitForActive'];
  readonly onScreenLanguage: RigStageContext['onScreenLanguage'];
  readonly heldSceneCamera: RigStageContext['heldSceneCamera'];
  readonly selectedSceneCamera: RigStageContext['selectedSceneCamera'];
  readonly currentAuthoredProjection: RigStageContext['currentAuthoredProjection'];
  readonly rigProject: RigStageContext['rigProject'];
  readonly redrawOverlay: RigStageContext['redrawOverlay'];
  readonly activeSetupBones: RigStageContext['activeSetupBones'];
  readonly chooseInspectionView: RigStageContext['chooseInspectionView'];
  readonly setView: RigStageContext['setView'];
  readonly renderLayout: RigStageContext['renderLayout'];
  readonly layoutEligibility: RigStageContext['layoutEligibility'];
  readonly unitScaleMessage: RigStageContext['unitScaleMessage'];
  readonly showReference: RigStageContext['showReference'];
  readonly referenceUrl: RigStageContext['referenceUrl'];
  readonly holdVideoReference: RigStageContext['holdVideoReference'];
  readonly renderSequenceFrame: RigStageContext['renderSequenceFrame'];
  readonly showCheckpointPair: RigStageContext['showCheckpointPair'];
  readonly syncCheckpointPair: RigStageContext['syncCheckpointPair'];
  readonly leavePreviousBuild: RigStageContext['leavePreviousBuild'];
  readonly leaveRigDifference: RigStageContext['leaveRigDifference'];
  readonly showInspector: RigStageContext['showInspector'];
  readonly pairAssets: RigStageContext['pairAssets'];
  readonly pairOverlays: RigStageContext['pairOverlays'];
  readonly pairPlayers: RigStageContext['pairPlayers'];
  readonly pairScales: RigStageContext['pairScales'];
  readonly toolSide: RigStageContext['toolSide'];
  readonly controls: RigStageContext['controls'];
  readonly partsCanvas: RigStageContext['partsCanvas'];
  readonly getViewDisposers: () => RigStageContext['viewDisposers'];
  readonly getLayers: () => RigStageContext['layers'];
  readonly setLastOverlay: (value: RigStageContext['lastOverlay']) => void;
  readonly getPartsOnly: () => boolean;
  readonly getVideo: () => HTMLVideoElement | null;
  readonly setVideo: (value: HTMLVideoElement | null) => void;
  readonly getReleaseInterview: () => (() => void) | null;
  readonly setReleaseInterview: (value: (() => void) | null) => void;
  readonly getPairGesture: () => number | null;
  readonly setPairGesture: (value: number | null) => void;
  readonly getRigDifference: () => RigStageContext['rigDifference'];
  readonly setRigDifference: (value: RigStageContext['rigDifference']) => void;
  readonly getCheckpointPair: () => RigStageContext['checkpointPair'];
  readonly setCheckpointPair: (value: RigStageContext['checkpointPair']) => void;
  readonly getPreviousBuildView: () => RigStageContext['previousBuildView'];
  readonly getDrawnSceneCamera: () => RigScreenPorts['drawnSceneCamera'];
  readonly getPartsSubject: () => RigScreenPorts['partsSubject'];
  readonly getActiveInterviewImage: () => RigStageContext['activeInterviewImage'];
  readonly setActiveInterviewImage: (value: RigStageContext['activeInterviewImage']) => void;
  readonly getActiveInterviewImages: () => RigStageContext['activeInterviewImages'];
  readonly setActiveInterviewImages: (value: RigStageContext['activeInterviewImages']) => void;
  readonly getReferenceSize: () => RigStageContext['referenceSize'];
  readonly setReferenceSize: (value: RigStageContext['referenceSize']) => void;
  readonly getControlledVideoSample: () => RigStageContext['controlledVideoSample'];
  readonly setControlledVideoSample: (value: RigStageContext['controlledVideoSample']) => void;
  readonly getReferenceGeneration: () => number;
  readonly setReferenceGeneration: (value: number) => void;
  readonly getSequence: () => RigStageContext['sequence'];
  readonly setSequence: (value: RigStageContext['sequence']) => void;
  readonly getSelectedPerson: () => string;
  readonly setSelectedPerson: (value: string) => void;
  readonly getHost: () => RigStageContext['host'];
  readonly getHostAttached: () => boolean;
  readonly getDisposed: () => boolean;
  readonly getEditSide: () => RigStageContext['editSide'];
  readonly getSwitchingSide: () => boolean;
  readonly getMayRender: () => boolean;
  readonly getViewport: () => RigStageContext['viewport'];
  readonly getFitCamera: () => RigStageContext['fitCamera'];
}

/** Build the live stage context view backed by the screen's ports and direct mount bindings. */
export function createRigStageContext(
  getPorts: () => RigScreenPorts,
  direct: RigStageDirectDeps,
): RigStageContext {
  return {
    el: direct.el,
    input: direct.input,
    select: direct.select,
    button: direct.button,
    text: direct.text,
    message: direct.message,
    errorText: direct.errorText,
    option: direct.option,
    screenDom: direct.screenDom,
    screenRoot: direct.screenRoot,
    shortcutDom: direct.shortcutDom,
    lifecycle: direct.lifecycle,
    managed: direct.managed,
    paired: direct.paired,
    isActive: direct.isActive,
    waitForActive: direct.waitForActive,
    onScreenLanguage: direct.onScreenLanguage,
    get applyAxis() { return getPorts().applyAxis; },
    get chooseAxis() { return getPorts().chooseAxis; },
    showInspector: direct.showInspector,
    get drawPlayer() { return getPorts().drawPlayer; },
    get drawRig() { return getPorts().drawRig; },
    heldSceneCamera: direct.heldSceneCamera,
    selectedSceneCamera: direct.selectedSceneCamera,
    currentAuthoredProjection: direct.currentAuthoredProjection,
    rigProject: direct.rigProject,
    redrawOverlay: direct.redrawOverlay,
    chestCircles: () => getPorts().chestCircles(),
    chestMarkers: () => getPorts().chestMarkers(),
    chestRegions: () => getPorts().chestRegions(),
    activeSetupBones: direct.activeSetupBones,
    chooseInspectionView: direct.chooseInspectionView,
    setView: direct.setView,
    renderLayout: direct.renderLayout,
    layoutEligibility: direct.layoutEligibility,
    unitScaleMessage: direct.unitScaleMessage,
    showReference: direct.showReference,
    referenceUrl: direct.referenceUrl,
    holdVideoReference: direct.holdVideoReference,
    renderSequenceFrame: direct.renderSequenceFrame,
    showCheckpointPair: direct.showCheckpointPair,
    syncCheckpointPair: direct.syncCheckpointPair,
    inspectionBookmark: () => getPorts().inspectionBookmark(),
    leavePreviousBuild: direct.leavePreviousBuild,
    leaveRigDifference: direct.leaveRigDifference,
    get pause() { return getPorts().pause; },
    get renderTransport() { return getPorts().renderTransport; },
    pairAssets: direct.pairAssets,
    pairOverlays: direct.pairOverlays,
    pairPlayers: direct.pairPlayers,
    pairScales: direct.pairScales,
    setEditSide: side => getPorts().setEditSide(side),
    toolSide: direct.toolSide,
    controls: direct.controls,
    partsCanvas: direct.partsCanvas,
    get viewDisposers() { return direct.getViewDisposers(); },
    get viewport() { return direct.getViewport(); },
    get fitCamera() { return direct.getFitCamera(); },
    get layers() { return direct.getLayers(); },
    get activeInterviewImage() { return direct.getActiveInterviewImage(); },
    set activeInterviewImage(value) { direct.setActiveInterviewImage(value); },
    get activeInterviewImages() { return direct.getActiveInterviewImages(); },
    set activeInterviewImages(value) { direct.setActiveInterviewImages(value); },
    get animationPanel() { return getPorts().animationPanel; },
    get assets() { return getPorts().assets; },
    get bonesPanel() { return getPorts().bonesPanel; },
    get checkpointPair() { return direct.getCheckpointPair(); },
    set checkpointPair(value) { direct.setCheckpointPair(value); },
    get clothPanel() { return getPorts().clothPanel; },
    get comments() { return getPorts().comments; },
    get controlledVideoSample() { return direct.getControlledVideoSample(); },
    set controlledVideoSample(value) { direct.setControlledVideoSample(value); },
    get cutsPanel() { return getPorts().cutsPanel; },
    get data() { return getPorts().data; },
    get disposed() { return direct.getDisposed(); },
    get drawnSceneCamera() { return direct.getDrawnSceneCamera(); },
    get duration() { return getPorts().duration; },
    set duration(value) { getPorts().duration = value; },
    get editSide() { return direct.getEditSide(); },
    get effectiveView() { return getPorts().effectiveView; },
    set effectiveView(value) { getPorts().effectiveView = value; },
    get host() { return direct.getHost(); },
    get hostAttached() { return direct.getHostAttached(); },
    get idlePanel() { return getPorts().idlePanel; },
    get inDrawRig() { return getPorts().inDrawRig; },
    get lastOverlay() { return getPorts().lastOverlay; },
    set lastOverlay(value) { direct.setLastOverlay(value); },
    get lastPoseFrame() { return getPorts().lastPoseFrame; },
    set lastPoseFrame(value) { getPorts().lastPoseFrame = value; },
    mayRender: direct.getMayRender,
    get meshEditor() { return getPorts().meshEditor; },
    get meshPanel() { return getPorts().meshPanel; },
    get overlays() { return getPorts().overlays; },
    get pairData() { return getPorts().pairData; },
    get pairGesture() { return direct.getPairGesture(); },
    set pairGesture(value) { direct.setPairGesture(value); },
    get pairMode() { return getPorts().pairMode; },
    get pairTransport() { return getPorts().pairTransport; },
    get parts() { return getPorts().parts; },
    get partsOnly() { return direct.getPartsOnly(); },
    get partsSubject() { return direct.getPartsSubject(); },
    get player() { return getPorts().player; },
    get playing() { return getPorts().playing; },
    previousBuildCamera: null,
    previousBuildEnteredFromDifference: false,
    previousBuildSelection: 0,
    get previousBuildView() { return direct.getPreviousBuildView(); },
    get referenceGeneration() { return direct.getReferenceGeneration(); },
    set referenceGeneration(value) { direct.setReferenceGeneration(value); },
    get referenceInput() { return getPorts().referenceInput; },
    set referenceInput(value) { getPorts().referenceInput = value; },
    get referenceSize() { return direct.getReferenceSize(); },
    set referenceSize(value) { direct.setReferenceSize(value); },
    get releaseInterview() { return direct.getReleaseInterview(); },
    set releaseInterview(value) { direct.setReleaseInterview(value); },
    get rigDifference() { return direct.getRigDifference(); },
    set rigDifference(value) { direct.setRigDifference(value); },
    rigDifferenceFailure: null,
    get rigFieldsPanel() { return getPorts().rigFieldsPanel; },
    get rigInput() { return getPorts().rigInput; },
    get seekingControl() { return getPorts().seekingControl; },
    get selectedPerson() { return direct.getSelectedPerson(); },
    set selectedPerson(value) { direct.setSelectedPerson(value); },
    get sequence() { return direct.getSequence(); },
    set sequence(value) { direct.setSequence(value); },
    sequenceSvg: null,
    get switchingSide() { return direct.getSwitchingSide(); },
    get time() { return getPorts().time; },
    get video() { return direct.getVideo(); },
    set video(value) { direct.setVideo(value); },
    get view() { return getPorts().view; },
    set view(value) { getPorts().view = value; },
    get weightsView() { return getPorts().weightsView; },
    get workspace() { return getPorts().workspace; },
  };
}
