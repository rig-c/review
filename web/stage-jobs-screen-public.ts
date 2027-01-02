/** Shared port contract and automation/inspection `publicEditor` surface for the stage jobs screen. */
import {type PairSide} from './pair-transport.ts';
import type {ConfigPatch,PatchJobView,RebuildRefusal,RebuildStatusView,StageJobScreen} from './rebuild-client.ts';
import {type StageWorld,type WorldExport} from './environment-world.ts';
import type {PhysicsPanel} from './physics-panel.ts';
import type {IdlePanel} from './idle-panel.ts';
import type {PatchOp} from '../src/config-patch.ts';
import type {ReadingRequest} from '../src/readings.ts';
import type {bindStageInspection} from './stage-inspection.ts';
import type {bindStageJobsPanels} from './stage-jobs-panels.ts';
import type {bindStageJobsMesh} from './stage-jobs-mesh.ts';
import type {RigScreenPorts} from './rig-screen-ports.ts';

export type StageJobsScreenPorts=Pick<RigScreenPorts,
 'screenUrl'|'disposed'|'paired'|'editSide'|'pairPlayers'|'pairTransport'|'pairSidePrefix'|'toolSide'|
 'waitForActive'|'publicEditor'|'screenDom'|'chestField'|'el'|'input'|'select'|'button'|'text'|'option'|
 'errorText'|'host'|'access'|'sceneCameraBinding'|'sceneCameraTrack'|'selectedSceneCamera'|
 'heldSceneCamera'|'rebuildFramingBoxes'|'viewport'|'rigFramingBox'|'fitCamera'|'readOnly'|'data'|
 'directionPanel'|'persistence'|'assets'|'player'|'animation'|'playing'|'time'|'stageClock'|'duration'|
 'comments'|'parts'|'animationPanel'|'inspectionSourceState'|'refreshAnimationInspection'|'chestEditor'|
 'meshEditor'|'weightsView'|'bonesPanel'|'cutsPanel'|'clothPanel'|'partModel'|'activeSetupBones'|
 'hasStageModel'|'inspectedModel'|'rebuildStatus'|'appliedOnStage'|'rebuildBusy'|'stageModelHash'|
 'layers'|'chestMapping'|'setupChestWorld'|'readSetupChest'|'activeChestMapping'|'wind'|'joltQueue'|
 'environmentNote'|'environmentApplied'|'gravityValue'|'useWorld'|'stageWorld'|'syncEnvironmentInputs'|
 'stepWorldEnvironment'|'idlePanel'|'rigFieldsPanel'|'meshPanel'|'lastOverlay'|'densityStrip'|
 'physicsPreview'|'physicsPanel'|'inspectedDocument'|'inspectedDocumentReason'|'stageCheck'|
 'requirementsPanel'|'retargetPanel'|'readingsPanel'|'readingsJob'|'readingsBusy'|'message'|'api'|
 'showReference'|'renderTransport'|'renderReadingTicks'|'drawRig'|'drawPlayer'|'seekSceneCameraPose'|
 'chooseAnimation'|'seek'|'pause'|'renderCues'|'configureTurnPad'|'stageLoadInputs'|'sceneCameraError'|
 'loadSceneCamera'|'configurePartSets'|'createInspectionPlayer'|'download'|'rigProject'|'redrawOverlay'|
 'renderIdle'|'playPreview'|'environmentCheckBusy'|'stageDocumentSet'|'chestFormPart'|'appliedHistory'|
 'readoutStage'|'stageSource'|'stripView'|'densityBusy'|'stripPending'|'stageCorrectionPart'|
 'stageCorrectionRebinding'|'stageDraftRequestToken'|'stageDraftSelection'|'refreshStageParts'|
 'canManageApplied'|'draftInspectedTarget'|'draftScratchTarget'|'prepareStageDraftBuild'|
 'openStageCorrection'|'pairSinks'|'pairRebuildOwner'|'setEditSide'|'pairMode'|'readSideJobState'|
 'loadPairRebuildStatus'|'pairHandoffs'|'refreshPairApplied'|'pairStageJobs'|'sideBuilds'|
 'pairRequirements'|'pairFolds'>;

export interface StagePublicEditorDeps {
 rigStageJobState:StageJobScreen['state'];
 applyPatch:(patch:ConfigPatch,world?:StageWorld|null)=>Promise<PatchJobView|RebuildRefusal>;
 resetRebuild:(world?:StageWorld|null)=>Promise<void>;
 undoApply:()=>Promise<unknown>;
 loadRebuildStatus:()=>Promise<RebuildStatusView|null>;
 chestCounts:()=>{circles:number;regions:number;markers:number};
 applyPhysics:(ops:PatchOp[])=>Promise<PatchJobView|RebuildRefusal|null>;
 resetPhysicsBuild:()=>Promise<unknown>;
 replay:ReturnType<typeof bindStageInspection>['replay'];
 worldFor:(name:string)=>WorldExport|{error:string};
 runEnvironmentCheck:()=>unknown;
 runReadings:(override?:{readings:ReadingRequest[]})=>unknown;
 readingsContext:ReturnType<typeof bindStageJobsPanels>['readingsContext'];
 applyIdle:ReturnType<typeof bindStageJobsPanels>['applyIdle'];
 resetIdleBuild:ReturnType<typeof bindStageJobsPanels>['resetIdleBuild'];
 sampleLocals:ReturnType<typeof bindStageInspection>['sampleLocals'];
 mesh:ReturnType<typeof bindStageJobsMesh>['editor'];
 panelEditor:ReturnType<typeof bindStageJobsPanels>['editor'];
}

/** Build the inspection and automation editor API bound to live stage ports. */
export function createStagePublicEditor(live:StageJobsScreenPorts,deps:StagePublicEditorDeps){
 const {paired,pairPlayers,screenDom,el,input,heldSceneCamera,physicsPreview,useWorld,rigProject}=live;
 const {rigStageJobState,applyPatch,resetRebuild,undoApply,loadRebuildStatus,chestCounts,
  applyPhysics,resetPhysicsBuild,replay,worldFor,runEnvironmentCheck,runReadings,readingsContext,
  applyIdle,resetIdleBuild,sampleLocals,mesh,panelEditor}=deps;
 const pairModeForEditor=()=>live.pairMode();
 return {
  applyPatch,reset:()=>resetRebuild(),
  /** #166: undo the last Apply, and the applied records as the server holds them. */
  undo:()=>undoApply(),history:()=>live.appliedHistory?JSON.parse(JSON.stringify(live.appliedHistory)):null,
  status:async()=>live.rebuildStatus??await loadRebuildStatus(),
  /** #345: what the stage draws for the chest tools right now (zero of each while the toggle is off). */
  chest:{drawn:chestCounts},
  physics:{rows:()=>live.physicsPanel?.rows()??[],chains:()=>live.physicsPanel?.chains()??[],edits:()=>live.physicsPanel?.edits()??[],preview:()=>physicsPreview.read(),clearPreview:()=>live.physicsPanel?.clearPreview(),set:(name:string,field:Parameters<PhysicsPanel['set']>[1],value:number)=>live.physicsPanel?.set(name,field,value),ramp:(id:string,field:Parameters<PhysicsPanel['set']>[1],root:number,tip:number)=>live.physicsPanel?.ramp(id,field,root,tip),select:(name:string)=>live.physicsPanel?.select(name),apply:()=>applyPhysics(live.physicsPanel?.edits().map(e=>({op:e.op,path:e.path,value:e.value,name:e.name}))??[]),reset:()=>resetPhysicsBuild()},
  /** Inspection only: one slot's posed world geometry on the drawn frame (what the stage drew), for comparing against `rigc render --geometry`. */
  posed:(slot:string)=>{const frame=heldSceneCamera()?.pose??live.player?.posedFrame();const found=frame?.order.find(item=>item?.slot===slot);return found?JSON.parse(JSON.stringify(found,(key,value)=>key==='bitmap'||key==='image'||key==='page'?undefined:value)):null;},
  ...(paired?{pickedSide:()=>live.editSide,pickSide:(side:PairSide)=>live.setEditSide(side),mode:pairModeForEditor}:{}),
  bone:(name:string,side?:PairSide)=>{const current=side!==undefined&&paired?(side==='a'||side==='b'?pairPlayers[side]:null):live.player;return current?JSON.parse(JSON.stringify(current.bone(name))):null;},
  /** Inspection only (#100): Edit Mesh's setup-space source (crop px per vertex, unrounded) and its drawn vertices as page client pixels. */
  meshEdit:()=>{
   const session=live.meshEditor?.session(),overlay=live.meshEditor?.overlay();if(!session||!overlay)return null;
   const pane=el('rig-root').parentElement;if(!pane)return null;
   const s=session.source,project=rigProject(),view=pane.getBoundingClientRect();
   return {slot:s.slot,skin:s.skin,attachment:s.attachment,hash:s.hash,hull:s.hull,triangles:s.triangles.length/3,vertices:s.vertices,ops:session.ops(),
    drawn:overlay.vertices.map(v=>{const p=project(v.at.x,v.at.y);return {x:p.x+view.left,y:p.y+view.top,state:v.state};})};
  },
  /** Inspection only: a world point (y up) as page client pixels on the rig pane, the projection the overlays draw with. */
  screen:(x:number,y:number)=>{
   if(!Number.isFinite(x)||!Number.isFinite(y))return null;
   const pane=el('rig-root').parentElement;if(!pane)return null;
   const p=rigProject()(x,y),view=pane.getBoundingClientRect(),authored=!!heldSceneCamera();
   const point={x:p.x+view.left+(authored?pane.clientLeft:0),y:p.y+view.top+(authored?pane.clientTop:0)};
   return Number.isFinite(point.x)&&Number.isFinite(point.y)?point:null;
  },
  replay,
  /** #112: the exported schedule of a clip (the drawn one by default), Use for readings, and Check under this world. */
  world:{schedule:(name?:string)=>{const w=worldFor(name??live.animation);return 'error' in w?w:{text:w.text,sha256:w.sha256,summary:w.summary,form:w.export.form,tolerance:w.export.tolerance};},use:(on:boolean)=>{input('environment-use').checked=on;input('environment-use').dispatchEvent(new Event('change'));return useWorld();},check:()=>runEnvironmentCheck(),lines:()=>[...el('environment-check-lines').children].map(c=>c.textContent??'')},
  /** Readings (#108): run (the pickers' choice, or the given readings), the last job, the ticks drawn and the worst lines shown. */
  readings:{run:(readings?:ReadingRequest[])=>runReadings(readings?{readings}:undefined),job:()=>live.readingsJob?JSON.parse(JSON.stringify(live.readingsJob)):null,ticks:()=>[...screenDom.querySelectorAll<HTMLButtonElement>('#reading-ticks .reading-tick')].map(t=>({build:t.dataset.build,frame:Number(t.dataset.frame),left:t.style.left})),lines:()=>live.readingsPanel?.shownLines()??[],context:()=>readingsContext()},
  /** Idle tracks (#104): the panel's state and ops, its edits, Apply and Reset, the preview, and the inspection-only `sample`. */
  idle:{state:()=>live.idlePanel?.state()??null,ops:()=>live.idlePanel?.ops()??[],source:()=>live.idlePanel?.source()??null,keying:()=>live.idlePanel?.keying()??null,refusals:()=>live.idlePanel?.refusals()??[],
   select:(key:string)=>live.idlePanel?.select(key),field:(key:string,field:Parameters<IdlePanel['field']>[1],value:number|null)=>live.idlePanel?.field(key,field,value),linkAmp:(key:string,link:number,value:number)=>live.idlePanel?.linkAmp(key,link,value),
   add:(spec:Parameters<IdlePanel['add']>[0])=>live.idlePanel?.add(spec),remove:(key:string)=>live.idlePanel?.remove(key),blink:(field:Parameters<IdlePanel['blink']>[0],value:number)=>live.idlePanel?.blink(field,value),
   preview:()=>live.idlePanel?.previewing()??null,setPreview:(on:boolean)=>live.idlePanel?.setPreview(on),
   apply:()=>applyIdle(live.idlePanel?.ops()??[],live.idlePanel?.keying()?.keys??null),reset:()=>resetIdleBuild(),
   sample:(bone:string,dt:number,n:number)=>sampleLocals(bone,dt,n),adjustSet:()=>!!live.player?.adjust},
  /** Mesh panel (#106): the selected part's pending entry, its edits, Apply, Reset, the folds reading and the overlay's triangle count per slot. */
  mesh,
  ...panelEditor,
  stage:(side?:PairSide)=>{
   if(paired&&side!==undefined&&side!=='a'&&side!=='b')return null;
   const bound=side&&paired?live.readSideJobState(side):rigStageJobState,rig=side&&paired?pairPlayers[side]:live.player;
   if(!bound)return null;
   return {modelHash:bound.stageModelHash,inspectedHash:bound.inspectedModel?.sha256??null,
    applied:bound.appliedOnStage?structuredClone(bound.appliedOnStage):null,animation:rig?.current??live.animation,
    time:rig?.time??live.time,playing:live.pairTransport?.playing??live.playing,busy:live.rebuildBusy};
  },
 };
}
