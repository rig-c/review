import type {ModelAssets,PosedFrame,RigPlayer} from '@rig-c/play';
import type {SceneCameraFrame,sceneCameraProjection} from '@rig-c/play/composed-take';
import type {InputState,SingleLayout,singleEligibility} from '../src/comparison-eligibility.ts';
import type {CompareResponse} from '../src/compare.ts';
import type {Reference,ReviewManifest} from '../src/manifest.ts';
import type {InspectionBookmark} from './inspection-persistence.ts';
import type {AnimationInspectionPanel} from './animation-inspection.ts';
import type {BonesPanel} from './bones-panel.ts';
import type {ClothPanel} from './cloth-panel.ts';
import type {CutsPanel} from './cuts-panel.ts';
import type {IdlePanel} from './idle-panel.ts';
import type {JobRigMeshHost} from './job-rig-screen.ts';
import type {MeshEditor} from './mesh-editor.ts';
import type {MeshPanel} from './mesh-panel.ts';
import type {bindPairTransport,PairSide} from './pair-transport.ts';
import type {PartExplorer} from './part-selection.ts';
import type {bindPartsSubject} from './parts-viewport-provider.ts';
import type {createPreviousBuildView} from './previous-build-view.ts';
import type {CheckpointPairState,PoseSequence,RecordPicture} from './reference-pane.ts';
import type {OverlayCircle,OverlayMarker,OverlayProject,OverlayRegion,OverlaySnapshot,RigOverlays} from './rig-overlays.ts';
import type {RigFieldsPanel} from './rig-fields-panel.ts';
import type {authoredPaneProjection} from './rig-viewport-provider.ts';
import type {createViewControls} from './view-controls.ts';
import type {CameraTarget,ViewportController,ViewportState} from './viewport-controller.ts';
import type {WeightsView} from './weights-view.ts';
import type {WorkspaceUI} from './workspace-ui.ts';

export interface AuthoredRigFrame {
 player:RigPlayer;
 frame:SceneCameraFrame;
 projection:ReturnType<typeof sceneCameraProjection>;
 canvas:HTMLCanvasElement;
 pose:PosedFrame;
}

export interface RigDifferenceView {
 assets:ModelAssets;
 painting:HTMLImageElement;
 camera:ViewportState;
 hidden:Map<HTMLElement,boolean>;
 label:string;
 bookmark:InspectionBookmark;
}

/** Live inputs and commands from one mounted screen. No presenter creates alternate source or clock state. */
export interface RigStageContext {
 readonly el:<T extends HTMLElement = HTMLElement>(id: string) => T;
 readonly input:(id: string) => HTMLInputElement;
 readonly select:(id: string) => HTMLSelectElement;
 readonly button:(id: string) => HTMLButtonElement;
 readonly text:(id: string, value: string) => void;
 readonly message:(value: string, error?: boolean, footerOnly?: boolean, diagnostic?: string | undefined) => void;
 readonly errorText:(error: unknown) => string;
 readonly option:(value: string, label: string) => HTMLOptionElement;
 readonly screenDom:Pick<Document,'getElementById'|'querySelector'|'querySelectorAll'>;
 readonly screenRoot:HTMLElement;
 readonly shortcutDom:Pick<Document,'getElementById'|'addEventListener'|'removeEventListener'>;
 readonly lifecycle:AbortController;
 readonly managed:boolean;
 readonly paired:boolean;
 readonly isActive:() => boolean;
 readonly waitForActive:() => Promise<void>;
 readonly onScreenLanguage:(refresh: () => void) => () => void;
 readonly viewDisposers:(() => void)[];
 readonly viewport:ViewportController;
 readonly fitCamera:() => void;
 readonly controls:ReturnType<typeof createViewControls>;
 readonly partsCanvas:HTMLCanvasElement;
 readonly layers:{ images: boolean; mesh: boolean; bones: boolean; meshOpacity: number; };
 activeInterviewImage:RecordPicture|null;
 activeInterviewImages:readonly RecordPicture[]|null;
 readonly activeSetupBones:() => string[] | null;
 readonly animationPanel:Pick<AnimationInspectionPanel,'redraw'>|null;
 readonly applyAxis:() => void;
 readonly assets:ModelAssets | null;
 readonly bonesPanel:Pick<BonesPanel,'overlay'>|null;
 checkpointPair:CheckpointPairState|null;
 readonly chestCircles:() => OverlayCircle[];
 readonly chestMarkers:() => OverlayMarker[];
 readonly chestRegions:() => OverlayRegion[];
 readonly chooseAxis:() => void;
 readonly chooseInspectionView:(id: string) => Promise<void>;
 readonly clothPanel:Pick<ClothPanel,'overlayRegions'>|null;
 readonly comments:{active():boolean;refresh():void}|null;
 controlledVideoSample:{ media: HTMLVideoElement; position: number; time: number; } | null;
 readonly currentAuthoredProjection:()=>ReturnType<typeof authoredPaneProjection>|null;
 readonly cutsPanel:Pick<CutsPanel,'overlayRegions'|'overlayMarkers'>|null;
 readonly data:{manifest:Pick<ReviewManifest,'references'>;sourcePainting?:{id:string;path:string}};
 readonly disposed:boolean;
 readonly drawPlayer:(current: RigPlayer) => void;
 readonly drawRig:(action:()=>void)=>void;
 readonly drawnSceneCamera:AuthoredRigFrame|null;
 duration:number;
 readonly editSide:PairSide;
 effectiveView:SingleLayout|null;
 readonly heldSceneCamera:()=>AuthoredRigFrame|null;
 readonly holdVideoReference:(media: HTMLVideoElement, generation: number) => void;
 readonly host:JobRigMeshHost | null;
 readonly hostAttached:boolean;
 readonly idlePanel:Pick<IdlePanel,'place'>|null;
 readonly inDrawRig:boolean;
 readonly inspectionBookmark:() => InspectionBookmark;
 lastOverlay:OverlaySnapshot | null;
 lastPoseFrame:number;
 readonly layoutEligibility:()=>ReturnType<typeof singleEligibility>;
 readonly leavePreviousBuild:() => void;
 readonly leaveRigDifference:() => void;
 readonly mayRender:() => boolean;
 readonly meshEditor:Pick<MeshEditor,'overlay'>|null;
 readonly meshPanel:Pick<MeshPanel,'overlayRegions'|'overlayCircles'>|null;
 readonly overlays:RigOverlays | null;
 readonly pairAssets:Partial<Record<PairSide,ModelAssets>>;
 readonly pairData:CompareResponse | null;
 pairGesture:number | null;
 readonly pairMode:() => "compare" | "animate" | "setup";
 readonly pairOverlays:Partial<Record<PairSide, RigOverlays>>;
 readonly pairPlayers:Partial<Record<PairSide, RigPlayer>>;
 readonly pairScales:Record<PairSide, number>;
 readonly pairTransport:Pick<ReturnType<typeof bindPairTransport>,'eligibility'|'frame'>|null;
 readonly parts:PartExplorer | null;
 readonly partsOnly:boolean;
 readonly partsSubject:ReturnType<typeof bindPartsSubject>|null;
 readonly pause:() => void;
 readonly player:RigPlayer | null;
 readonly playing:boolean;
 previousBuildCamera:{ camera: ViewportState; referenceGeneration: number; } | null;
 previousBuildEnteredFromDifference:boolean;
 previousBuildSelection:number;
 readonly previousBuildView:ReturnType<typeof createPreviousBuildView>|null;
 readonly redrawOverlay:(fresh: boolean) => void;
 referenceGeneration:number;
 referenceInput:InputState;
 referenceSize:{ width: number; height: number; } | null;
 readonly referenceUrl:(reference: Reference) => string;
 releaseInterview:(() => void) | null;
 readonly renderLayout:() => void;
 readonly renderSequenceFrame:() => void;
 readonly renderTransport:() => void;
 rigDifference:RigDifferenceView|null;
 rigDifferenceFailure:string | null;
 readonly rigFieldsPanel:Pick<RigFieldsPanel,'place'>|null;
 readonly rigInput:InputState;
 readonly rigProject:(authored?:ReturnType<typeof authoredPaneProjection>|null)=>OverlayProject;
 readonly seekingControl:boolean;
 selectedPerson:string;
 readonly selectedSceneCamera:() => SceneCameraFrame | null;
 sequence:PoseSequence | null;
 sequenceSvg:SVGSVGElement | null;
 readonly setEditSide:(next: PairSide) => void;
 readonly setView:(value: "compare" | "rig" | "reference") => void;
 readonly showCheckpointPair:(mode: "compare" | "before" | "after" | "difference") => Promise<void>;
 readonly showInspector:(name: string, reveal?: boolean) => void;
 readonly showReference:(id: string, bound?: { name: string; src: string; } | undefined) => Promise<void>;
 readonly switchingSide:boolean;
 readonly syncCheckpointPair:(keepReplay?: boolean, mode?: "compare" | "before" | "after" | "difference") => Promise<void>;
 readonly time:number;
 readonly toolSide:() => PairSide | "single";
 readonly unitScaleMessage:(target: CameraTarget) => void;
 video:HTMLVideoElement | null;
 view:SingleLayout;
 readonly weightsView:Pick<WeightsView,'overlay'>|null;
 readonly workspace:Pick<WorkspaceUI,'layoutNow'|'refresh'>|null;
}

export type StageControlContext = Pick<RigStageContext,
 'applyAxis' |
 'chooseAxis' |
 'controls' |
 'drawPlayer' |
 'drawRig' |
 'el' |
 'errorText' |
 'fitCamera' |
 'input' |
 'isActive' |
 'lastPoseFrame' |
 'layers' |
 'message' |
 'onScreenLanguage' |
 'option' |
 'partsOnly' |
 'partsSubject' |
 'player' |
 'renderLayout' |
 'renderSequenceFrame' |
 'screenDom' |
 'select' |
 'selectedPerson' |
 'selectedSceneCamera' |
 'shortcutDom' |
 'showInspector' |
 'showReference' |
 'text' |
 'unitScaleMessage' |
 'view' |
 'viewDisposers' |
 'viewport'>;

export type PreviousBuildContext = Pick<RigStageContext,
 'activeInterviewImages' |
 'assets' |
 'checkpointPair' |
 'chooseInspectionView' |
 'comments' |
 'controls' |
 'disposed' |
 'effectiveView' |
 'el' |
 'errorText' |
 'fitCamera' |
 'holdVideoReference' |
 'inspectionBookmark' |
 'layoutEligibility' |
 'leaveRigDifference' |
 'message' |
 'partsCanvas' |
 'pause' |
 'player' |
 'playing' |
 'previousBuildCamera' |
 'previousBuildEnteredFromDifference' |
 'previousBuildSelection' |
 'previousBuildView' |
 'referenceGeneration' |
 'referenceInput' |
 'renderLayout' |
 'renderTransport' |
 'rigDifference' |
 'rigDifferenceFailure' |
 'rigInput' |
 'screenDom' |
 'setView' |
 'text' |
 'video' |
 'viewport' |
 'waitForActive'>;

export type RigDifferenceContext = Pick<RigStageContext,
 'assets' |
 'el' |
 'errorText' |
 'inspectionBookmark' |
 'message' |
 'partsCanvas' |
 'pause' |
 'player' |
 'referenceInput' |
 'renderLayout' |
 'rigDifference' |
 'rigDifferenceFailure' |
 'rigInput' |
 'screenDom' |
 'setView' |
 'text' |
 'viewport'>;

export type ReferencePaneContext = Pick<RigStageContext,
 'activeInterviewImage' |
 'activeInterviewImages' |
 'button' |
 'checkpointPair' |
 'chooseInspectionView' |
 'comments' |
 'controlledVideoSample' |
 'controls' |
 'data' |
 'disposed' |
 'duration' |
 'el' |
 'errorText' |
 'fitCamera' |
 'host' |
 'hostAttached' |
 'inspectionBookmark' |
 'lastPoseFrame' |
 'leavePreviousBuild' |
 'leaveRigDifference' |
 'lifecycle' |
 'managed' |
 'message' |
 'option' |
 'pause' |
 'player' |
 'referenceGeneration' |
 'referenceInput' |
 'referenceSize' |
 'referenceUrl' |
 'releaseInterview' |
 'renderLayout' |
 'renderTransport' |
 'rigDifferenceFailure' |
 'select' |
 'selectedPerson' |
 'sequence' |
 'sequenceSvg' |
 'text' |
 'time' |
 'unitScaleMessage' |
 'video' |
 'view' |
 'viewport' |
 'waitForActive' |
 'workspace'>;

export type RigOverlayContext = Pick<RigStageContext,
 'activeSetupBones' |
 'animationPanel' |
 'bonesPanel' |
 'chestCircles' |
 'chestMarkers' |
 'chestRegions' |
 'clothPanel' |
 'currentAuthoredProjection' |
 'cutsPanel' |
 'drawPlayer' |
 'drawRig' |
 'duration' |
 'editSide' |
 'el' |
 'heldSceneCamera' |
 'idlePanel' |
 'inDrawRig' |
 'lastOverlay' |
 'layers' |
 'managed' |
 'mayRender' |
 'meshEditor' |
 'meshPanel' |
 'overlays' |
 'pairData' |
 'pairOverlays' |
 'pairPlayers' |
 'pairScales' |
 'paired' |
 'parts' |
 'player' |
 'playing' |
 'rigDifference' |
 'rigFieldsPanel' |
 'rigProject' |
 'seekingControl' |
 'switchingSide' |
 'text' |
 'toolSide' |
 'weightsView'>;
