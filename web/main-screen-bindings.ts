import {RigOverlays} from './rig-overlays.ts';
import {wireRigInspectorTools} from './rig-inspector-wiring.ts';
import {stageApplyAnimation,stageResetAnimation} from './rebuild-client.ts';
import {composeStageAdjust} from './preview.ts';
import type {BoneAdjust} from '@rig-c/play';
import type {PairSide} from './pair-transport.ts';
import type {RigScreenPorts} from './rig-screen-ports.ts';
import type {bindStageJobsScreen} from './stage-jobs-screen.ts';

type StageJobs = ReturnType<typeof bindStageJobsScreen>;

/** Mount the overlay canvas controller(s) for either a single rig or a paired comparison. */
export function mountMainOverlays(
  paired: boolean,
  el: <T extends HTMLElement = HTMLElement>(id: string) => T,
  pairOverlays: Partial<Record<PairSide, RigOverlays>>,
): RigOverlays | null {
  if (paired) {
    for (const side of ['a', 'b'] as const) {
      pairOverlays[side] = new RigOverlays({canvas: el<HTMLCanvasElement>(side + '-overlay'), rigRoot: el(side + '-root')});
    }
    return null;
  }
  return new RigOverlays({canvas: el<HTMLCanvasElement>('rig-overlay'), rigRoot: el('rig-root')});
}

/** Build the live direction panel snapshot from the screen's currently inspected model. */
export function readMainDirectionSnapshot(ports: RigScreenPorts) {
  const inspected = !!ports.inspectedModel && (!ports.stageSource || ports.stageSource.url === ports.inspectedModel.url);
  const model = ports.player && ports.stageModelHash
    ? {path: inspected ? ports.data.manifest.model! : new URL(ports.stageSource!.url).pathname, sha256: ports.stageModelHash, inspected}
    : null;
  return {
    model,
    revision: ports.data.manifest.revision,
    sourceHash: ports.data.sourceHash,
    runtime: ports.data.reviewedSource.runtimeVersion,
    dials: ports.player ? ports.turnPad?.state.dials ?? [] : [],
    sets: ports.player?.sets().map(set => set.name) ?? [],
    activeSet: ports.select('part-set').value,
    authored: ports.data.direction,
    scene: ports.data.scene,
  };
}

export interface MainInspectorToolSetters {
  readonly editPane: () => HTMLElement;
  readonly editCanvas: () => HTMLCanvasElement;
  readonly editContext: (() => number) | undefined;
  readonly unavailable: () => string | null;
  readonly jobs: StageJobs;
  readonly setIdleAdjust: (fn: BoneAdjust | null) => void;
  readonly setDialAdjust: (fn: BoneAdjust | null) => void;
  readonly setChestEditor: (value: RigScreenPorts['chestEditor']) => void;
  readonly setMeshEditor: (value: RigScreenPorts['meshEditor']) => void;
  readonly setWeightsView: (value: RigScreenPorts['weightsView']) => void;
  readonly setBonesPanel: (value: RigScreenPorts['bonesPanel']) => void;
  readonly setCutsPanel: (value: RigScreenPorts['cutsPanel']) => void;
  readonly setClothPanel: (value: RigScreenPorts['clothPanel']) => void;
  readonly setPhysicsPanel: (value: RigScreenPorts['physicsPanel']) => void;
  readonly setMeshPanel: (value: RigScreenPorts['meshPanel']) => void;
  readonly setDensityStrip: (value: RigScreenPorts['densityStrip']) => void;
  readonly setIdlePanel: (value: RigScreenPorts['idlePanel']) => void;
  readonly setRigFieldsPanel: (value: RigScreenPorts['rigFieldsPanel']) => void;
  readonly setReadingsPanel: (value: RigScreenPorts['readingsPanel']) => void;
  readonly setRetargetPanel: (value: RigScreenPorts['retargetPanel']) => void;
  readonly setRequirementsPanel: (value: RigScreenPorts['requirementsPanel']) => void;
  readonly renderEditDraftState: () => void;
  readonly seekReading: Parameters<typeof wireRigInspectorTools>[0]['seekReading'];
}

/** Connect setup and animate inspector tool panels to the mounted screen's live ports. */
export function wireMainInspectorTools(ports: RigScreenPorts, deps: MainInspectorToolSetters): void {
  wireRigInspectorTools({
    el: ports.el,
    screenDom: ports.screenDom,
    inputRoot: ports.inputRoot,
    isActive: ports.isActive,
    editPane: deps.editPane,
    editCanvas: deps.editCanvas,
    editContext: deps.editContext,
    disposeWithScreen: dispose => ports.viewDisposers.push(dispose),
    unavailable: deps.unavailable,
    renderReadingTicks: () => ports.renderReadingTicks(),
    host: () => ports.host,
    readOnly: () => ports.readOnly,
    accessRoute: path => ports.access.route(path),
    data: () => ports.data,
    player: () => ports.player,
    assets: () => ports.assets,
    animation: () => ports.animation,
    playing: () => ports.playing,
    partModel: () => ports.partModel,
    stageModelHash: () => ports.stageModelHash,
    inspectionSourceState: () => ports.inspectionSourceState,
    appliedOnStage: () => ports.appliedOnStage,
    stageDraftSelection: () => ports.stageDraftSelection,
    parts: () => ports.parts,
    activeSetupBones: ports.activeSetupBones,
    hasStageModel: ports.hasStageModel,
    chestMapping: () => ports.chestMapping,
    activeChestMapping: ports.activeChestMapping,
    rigProject: ports.rigProject,
    pause: ports.pause,
    redrawOverlay: ports.redrawOverlay,
    savePersistence: () => ports.persistence?.save(),
    renderChest: ports.renderChest,
    renderEditDraftState: deps.renderEditDraftState,
    drawRig: ports.drawRig,
    drawPlayer: ports.drawPlayer,
    physicsPreview: ports.physicsPreview,
    stageWorld: ports.stageWorld,
    seekReading: deps.seekReading,
    message: ports.message,
    download: ports.download,
    setIdleAdjust: deps.setIdleAdjust,
    setDialAdjust: deps.setDialAdjust,
    setAdjust: ports.setAdjust,
    setChestEditor: deps.setChestEditor,
    setMeshEditor: deps.setMeshEditor,
    setWeightsView: deps.setWeightsView,
    setBonesPanel: deps.setBonesPanel,
    setCutsPanel: deps.setCutsPanel,
    setClothPanel: deps.setClothPanel,
    setPhysicsPanel: deps.setPhysicsPanel,
    setMeshPanel: deps.setMeshPanel,
    meshPanel: () => ports.meshPanel,
    setDensityStrip: deps.setDensityStrip,
    densityStrip: () => ports.densityStrip,
    setIdlePanel: deps.setIdlePanel,
    setRigFieldsPanel: deps.setRigFieldsPanel,
    setReadingsPanel: deps.setReadingsPanel,
    setRetargetPanel: deps.setRetargetPanel,
    setRequirementsPanel: deps.setRequirementsPanel,
    jobs: deps.jobs,
  });
}

/** Build the animation inspection panel callbacks backed by live screen ports. */
export function createMainAnimationInspectionHandlers(
  ports: RigScreenPorts,
  deps: {
    readonly setAnimAdjust: (fn: BoneAdjust | null) => void;
    readonly stageJobs: () => Parameters<typeof stageApplyAnimation>[0];
    readonly seekMarker: (animation: string, exact: number, what: string) => void;
  },
) {
  return {
    preview: (fn: BoneAdjust | null) => {
      deps.setAnimAdjust(fn);
      const player = ports.player;
      if (!player) return;
      player.adjust = composeStageAdjust(ports.idleAdjust, ports.dialAdjust, ports.turnAdjust, fn);
      if (!ports.inDrawRig && player.current && !ports.playing && !ports.stage.switchingSide) {
        if (ports.paired) {
          if (!ports.pairTransport?.playing) {
            player.seek(ports.pairTransport?.time ?? ports.time);
            player.draw();
            ports.parts?.present(ports.toolSide());
            ports.redrawOverlay(true);
          }
        } else if (ports.activeScene() || ports.selectedSceneCamera()) {
          ports.seek(ports.time);
        } else {
          player.seek(ports.time);
          ports.drawRig(() => ports.drawPlayer(player));
        }
      }
    },
    apply: (ops: Parameters<typeof stageApplyAnimation>[1]) => stageApplyAnimation(deps.stageJobs(), ops),
    reset: () => stageResetAnimation(deps.stageJobs()),
    seek: (exact: number) => {
      if (!Number.isFinite(exact) || exact < 0 || exact > ports.duration) {
        ports.message('KEY_TIME_OUT_OF_DOMAIN: no substitute time was used.', true);
        return;
      }
      if (ports.pairTransport) void ports.pairTransport.seekTo(exact);
      else deps.seekMarker(ports.animation, exact, 'Stored key');
    },
    select: (value: {kind: 'bone' | 'slot'; name: string} | null) => {
      const slot = value?.kind === 'slot' ? value.name : null;
      if ((ports.parts?.value()?.slot ?? null) !== slot) {
        ports.parts?.select(slot ? {side: ports.toolSide(), slot, mode: ports.parts?.value()?.mode ?? 'context'} : null);
      }
      ports.parts?.highlightBone(value?.kind === 'bone' ? value.name : null);
      ports.redrawOverlay(false);
    },
  };
}
