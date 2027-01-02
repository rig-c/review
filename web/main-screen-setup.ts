import {bindCommentDetailFocus} from './stage-comments.ts';
import {bindChestForm} from './chest-editor.ts';
import {bindDirectionPanel} from './direction-panel.ts';
import {bindOwnedHandler} from './main-dom-lifecycle.ts';
import {mountMainOverlays,readMainDirectionSnapshot,wireMainInspectorTools} from './main-screen-bindings.ts';
import {createRigStageContext,type RigStageDirectDeps} from './main-stage-context.ts';
import type {MainScreenControllers,MainScreenState} from './main-ports.ts';
import {rendererStatus} from './renderer-status.ts';
import {bindRigRecovery,bindRigWindowEvents} from './rig-screen-events.ts';
import type {RigScreenPorts} from './rig-screen-ports.ts';
import type {RigStageContext} from './rig-stage-context.ts';
import type {RigOverlays} from './rig-overlays.ts';
import type {BoneAdjust} from '@rig-c/play';
import type {PairSide} from './pair-transport.ts';
import {bindRigReferenceControls,bindRigSubjectControls} from './view-controls.ts';
import type {rigTransportControls} from './inspector-blocks.ts';
import {showWaitingRig,waitForRigPublication} from './rig-screen-preload.ts';
import {t} from './i18n.ts';
import type {JobRigMeshHost} from './job-rig-screen.ts';
import type {WorkspaceUI} from './workspace-ui.ts';

type StageStateBridgeKeys =
  | 'getActiveInterviewImage' | 'setActiveInterviewImage'
  | 'getActiveInterviewImages' | 'setActiveInterviewImages'
  | 'getControlledVideoSample' | 'setControlledVideoSample'
  | 'getSequence' | 'setSequence'
  | 'getSelectedPerson' | 'setSelectedPerson';

/** Create the stage presenter facade with MainScreenState-backed accessors filled in. */
export function createMainStageContext(
  getPorts: () => RigScreenPorts,
  state: MainScreenState,
  direct: Omit<RigStageDirectDeps, StageStateBridgeKeys>,
): RigStageContext {
  return createRigStageContext(getPorts, {
    ...direct,
    getActiveInterviewImage: () => state.activeInterviewImage,
    setActiveInterviewImage: value => { state.activeInterviewImage = value; },
    getActiveInterviewImages: () => state.activeInterviewImages,
    setActiveInterviewImages: value => { state.activeInterviewImages = value; },
    getControlledVideoSample: () => state.controlledVideoSample,
    setControlledVideoSample: value => { state.controlledVideoSample = value; },
    getSequence: () => state.sequence,
    setSequence: value => { state.sequence = value; },
    getSelectedPerson: () => state.selectedPerson,
    setSelectedPerson: value => { state.selectedPerson = value; },
  });
}

export interface BindMainControlsDeps {
  readonly ports: RigScreenPorts;
  readonly state: MainScreenState;
  readonly controllers: MainScreenControllers;
  readonly stage: RigStageContext;
  readonly transportControls: ReturnType<typeof rigTransportControls>;
  readonly pairOverlays: Partial<Record<PairSide, RigOverlays>>;
  readonly editPane: () => HTMLElement;
  readonly editCanvas: () => HTMLCanvasElement;
  readonly editContext: (() => number) | undefined;
  readonly unavailable: () => string | null;
  readonly setIdleAdjust: (fn: BoneAdjust | null) => void;
  readonly setDialAdjust: (fn: BoneAdjust | null) => void;
  readonly setOverlays: (value: RigOverlays | null) => void;
  readonly setChestEditor: (value: RigScreenPorts['chestEditor']) => void;
  readonly setMeshEditor: (value: RigScreenPorts['meshEditor']) => void;
  readonly setWeightsView: (value: RigScreenPorts['weightsView']) => void;
  readonly setMeshPanel: (value: RigScreenPorts['meshPanel']) => void;
  readonly setRequirementsPanel: (value: RigScreenPorts['requirementsPanel']) => void;
  readonly bindWorkspace: (hasModel: boolean) => void;
  readonly syncCorrectionStage: () => void;
}

function restoreToolPanels(state: MainScreenState, controllers: MainScreenControllers): void {
  controllers.jobs.chest.renderChest();
  controllers.jobs.environment.restoreEnvironment();
  state.physicsPanel?.restore();
  state.bonesPanel?.restore();
  state.cutsPanel?.restore();
  state.clothPanel?.restore();
  state.idlePanel?.restore();
  state.rigFieldsPanel?.restore();
}

/** Attach form, strip, direction, overlay, inspector-tool and window bindings for the active screen. */
export function bindMainScreenControls(deps: BindMainControlsDeps): ReturnType<typeof bindDirectionPanel> {
  const {ports, state, controllers, stage, transportControls, pairOverlays} = deps;
  const {el, select, button, lifecycle, paired, viewDisposers} = ports;
  const {jobs, feedback, stripExport, playback} = controllers;
  viewDisposers.push(bindOwnedHandler(button('strip-export'), 'onclick', () => { void stripExport.exportStrip(); }));
  bindChestForm({el, button, signal: lifecycle.signal, render: jobs.chest.renderChest, exportChest: jobs.chest.exportChest});
  // A discarded local draft restores the form after its button's own handler; re-read the tool then.
  bindRigRecovery(el, lifecycle.signal, () => { restoreToolPanels(state, controllers); deps.syncCorrectionStage(); });
  for (const id of ['strip-scope', ...(paired ? [] : ['strip-reference']), 'strip-format']) {
    viewDisposers.push(bindOwnedHandler(select(id), 'onchange', () => stripExport.stripStatus('Selection changed. Check the ranges, animation and reference video before downloading.')));
  }
  bindRigReferenceControls(stage);
  transportControls.bindAnimation();
  bindRigSubjectControls(stage, () => rendererStatus(null, 'failed').label);
  ports.reportView.bind();
  // Saved browser defaults seed a new inspection; explicit links and source drafts restore over them.
  state.directionPanel = bindDirectionPanel(el('stage-layout'), () => readMainDirectionSnapshot(ports), name => {
    const picker = select('part-set');
    picker.value = name;
    picker.dispatchEvent(new Event('change', {bubbles: true}));
  });
  viewDisposers.push(() => state.directionPanel?.dispose());
  deps.bindWorkspace(!!ports.data.manifest.model);
  deps.setOverlays(mountMainOverlays(paired, el, pairOverlays));
  wireMainInspectorTools(ports, {
    editPane: deps.editPane,
    editCanvas: deps.editCanvas,
    editContext: deps.editContext,
    unavailable: deps.unavailable,
    jobs,
    setIdleAdjust: deps.setIdleAdjust,
    setDialAdjust: deps.setDialAdjust,
    setChestEditor: deps.setChestEditor,
    setMeshEditor: deps.setMeshEditor,
    setWeightsView: deps.setWeightsView,
    setBonesPanel: value => { state.bonesPanel = value; },
    setCutsPanel: value => { state.cutsPanel = value; },
    setClothPanel: value => { state.clothPanel = value; },
    setPhysicsPanel: value => { state.physicsPanel = value; },
    setMeshPanel: deps.setMeshPanel,
    setDensityStrip: value => { state.densityStrip = value; },
    setIdlePanel: value => { state.idlePanel = value; },
    setRigFieldsPanel: value => { state.rigFieldsPanel = value; },
    setReadingsPanel: value => { state.readingsPanel = value; },
    setRetargetPanel: value => { state.retargetPanel = value; },
    setRequirementsPanel: deps.setRequirementsPanel,
    renderEditDraftState: feedback.renderEditDraftState,
    seekReading: playback.seekReading,
  });
  transportControls.bindRepeat();
  jobs.environment.environmentPanel.bind();
  bindCommentDetailFocus(el, playback.pause);
  bindRigWindowEvents(ports);
  return state.directionPanel;
}

/** Restore every tool panel's saved state once the rig startup sequence finishes loading. */
export function restoreMainStartupPanels(
  state: MainScreenState,
  controllers: MainScreenControllers,
  meshPanel: RigScreenPorts['meshPanel'],
): void {
  void controllers.jobs.panels.loadRequirements();
  restoreToolPanels(state, controllers);
  meshPanel?.restore();
  void controllers.jobs.mesh.refreshDensityStrip();
  controllers.playback.renderIdle();
}

/** Display the waiting publication state until the host attaches the next live rig host. */
export async function awaitWaitingRigPublication(
  host: JobRigMeshHost,
  ports: RigScreenPorts,
  controllers: MainScreenControllers,
  deps: {
    bindWorkspace: (hasModel: boolean, empty: boolean) => void;
    getWorkspace: () => WorkspaceUI | null;
    isDisposed: () => boolean;
    disposeScreen: () => void;
  },
): Promise<JobRigMeshHost | null> {
  deps.bindWorkspace(false, true);
  const restoreWaitingRig = showWaitingRig(ports);
  controllers.feedback.renderAskHeadline(t('job.waiting', undefined, 'en'));
  controllers.feedback.syncJobActRow();
  await deps.getWorkspace()?.settle();
  if (deps.isDisposed()) return null;
  const next = await waitForRigPublication(ports.lifecycle.signal, publish => host.attach({
    publish,
    message: (value, error, diagnostic) => ports.message(value, error, false, diagnostic),
    syncActRow: controllers.feedback.syncJobActRow,
    progress: controllers.feedback.setJobProgress,
    suspend: () => {},
    dispose: deps.disposeScreen,
  }));
  if (deps.isDisposed()) return null;
  restoreWaitingRig();
  return next;
}
