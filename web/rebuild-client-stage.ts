/** Share the stage ports and restore a stage on Reset or Undo. */
import type {AnimationSourceOp} from '../src/animation-ops.ts';
import {recordBlock} from '../src/applied-blocks.ts';
import {
 type AppliedPatch, type AppliedDelta, type AppliedRetarget, type AppliedAnimation,
 type CheckSummary, APPLIED_ANIMATION_SCHEMA,
} from '../src/applied-context.ts';
import type {ConfigPatch} from '../src/config-patch.ts';
import type {AnimationInspectionPanel} from './animation-inspection.ts';
import type {ChestEditor} from './chest-editor.ts';
import type {ChestFieldReader} from './chest-regions-tool.ts';
import type {DensityStripViewLike} from './density-strip-panel.ts';
import type {StageWorld,WorldExport} from './environment-world.ts';
import type {MeshPanel} from './mesh-panel.ts';
import type {ScopedJobUiSink} from './rebuild-client-job-ui.ts';
import {type JobApi,runRebuildUndo} from './rebuild-client-requests.ts';
import {retargetStage,recordFor,isPatchJob} from './rebuild-client-results.ts';
import type {
 AppliedRecord, RebuildStatusView, AppliedHistoryView, AnyJobView, PatchJobView, RetargetJobView,
 UndoView,
} from './rebuild-client-types.ts';
import type {RetargetPanel} from './retarget-panel.ts';

/**
 * #183: a density-strip row pending on the stage after a stage change. Every landed Apply — whichever block sent it
 * (regions, any patch block, Edit Mesh's delta, retarget) — and every Reset and Undo replaces the stage the row was
 * loaded over and moves the server's stack, so the row stops being pending and Back has nothing to return to (returning
 * would restore a stale stage over the applied record). A refused or failed step leaves the stage, and the row, as they
 * were; only Load puts a row on the stage.
 */
export type StageChange<P>=
 |{kind:'apply';via:'regions'|'mesh'|'physics'|'idle'|'cuts'|'cloth'|'rig-fields'|'bones'|'patch'|'delta'|'retarget'|'animation'}
 |{kind:'reset'}|{kind:'undo'}|{kind:'refused'}
 |{kind:'load';row:P};

type StageRecord=AppliedRecord|AppliedPatch|AppliedDelta|AppliedRetarget|AppliedAnimation;

type StageCheck={lines:string[];check:CheckSummary|null};

type StageTarget={url:string;prefix:string;hash:string};

type ScratchTarget={id:string;url:string;hash:string};

export type StagePending={index:number;id:string;candidate:string;back:StageTarget&{applied:StageRecord|null;check:StageCheck|null}};

type DraftRestore=(next:ScratchTarget|null,world?:StageWorld|null)=>Promise<void>;

interface RigStageDraftHook {
 canManage():boolean;
 deltaRefusal():string|null;
 begin(kind:'apply'|'reset'|'undo'):DraftRestore;
 refresh():void;
 regionStatus(loaded:RebuildStatusView|null):RebuildStatusView|null;
 regionRefusal():string|null;
}

export interface StageJobScreen extends JobApi {
 state:{
  inspectedModel:{url:string;prefix:string;sha256:string}|null;
  stageSource:StageTarget|null;stageModelHash:string|null;rebuildStatus:RebuildStatusView|null;
  appliedOnStage:StageRecord|null;stageCheck:StageCheck|null;appliedHistory:AppliedHistoryView|null;
  stripPending:StagePending|null;stripView:DensityStripViewLike|null;
 };
 readOnly():string|null;
 loadStatus():Promise<RebuildStatusView|null>;
 selected():boolean;
 busy():boolean;
 setBusy(value:boolean):void;
 setScopedBusy(value:boolean,ui?:ScopedJobUiSink):void;
 world():StageWorld|null;
 swap(target:StageTarget,world?:StageWorld|null,animation?:string):Promise<void>;
 target(next:ScratchTarget,stripId?:string):StageTarget;
 changed(change:StageChange<StagePending>):void;
 writeDraft():void;
 message(text:string,error?:boolean):void;
 chest():ChestEditor|null;
 chestField:ChestFieldReader;
 mesh():MeshPanel|null;
 meshNote(text:string):void;
 animation():AnimationInspectionPanel|null;
 retarget():RetargetPanel|null;
 schedule():WorldExport|{error:string}|null;
 draft?:RigStageDraftHook;
 inactive?(ops:readonly AnimationSourceOp[]|undefined,status?:{text:string;error:boolean},clearSelection?:boolean):void;
 buildLetter?:'A'|'B';
 chestOutput(ui?:ScopedJobUiSink):StageChestOutput;
 patchStart(patch:ConfigPatch):string;
 resetNote:string;
 resetMessage:string;
 finishReset?():void;
 undoStatus(text:string,error?:boolean):void;
 undoText(result:StageUndoResult):string;
 restoreUndoRetarget?(retarget:ReturnType<typeof retargetStage>):void;
 finishUndo(job:AnyJobView|null):void;
 undoReadouts(cuts:PatchJobView|null,cloth:PatchJobView|null):void;
 redrawUndo():void;
 setRetargetClock?(job:RetargetJobView,hash:string):void;
 selectRetargetPlayback?(job:RetargetJobView):void|Promise<void>;
 redrawStripBack():void;
 renderStrip():void;
 reportStrip(text:string,error:boolean,ui?:ScopedJobUiSink):void;
 animationApplyText(path:string,count:number):string;
 animationResetText:string;
 resetForAnimation():Promise<void>;
 beforeAnimationReset?():void;
 rememberAnimation?():void;
 stripLoad:StageStripPresentation;
}

export async function loadStage(screen:StageJobScreen,next:ScratchTarget|null,world?:StageWorld|null,draft?:DraftRestore,animation?:string):Promise<void> {
 const inspected=screen.state.inspectedModel;
 if(!inspected&&draft)return draft(next,world);
 if(next)return screen.swap(screen.target(next),world,animation);
 if(inspected)return screen.swap({url:inspected.url,prefix:inspected.prefix,hash:inspected.sha256},world,animation);
}

export function writeRebuildDraft(node:HTMLTextAreaElement,record:StageRecord|null):void {
 node.value=record?JSON.stringify(record):'';
 node.dispatchEvent(new Event('input',{bubbles:true}));
}

interface StageChestOutput {
 progress(write:()=>void):void;
 notice(text:string,error:boolean,lines?:readonly string[]):void;
 message(text:string,error?:boolean):void;
}

type StageUndoResult=Extract<UndoView,{status:'inspected'|'built'}>;

export const stageBuildErrorText=(error:unknown)=>error instanceof Error?error.message:String(error);

export async function stageResetRebuild(screen:StageJobScreen,world:StageWorld|null=null,ui?:ScopedJobUiSink):Promise<void> {
 const {state,draft}=screen;
 if(screen.busy()||(!state.appliedOnStage&&!state.stripPending)||!(draft?draft.canManage():state.inspectedModel))return;
 const restore=draft?.begin('reset');
 const output=screen.chestOutput(ui);
 ui?.clearOutcome('chest');
 screen.setScopedBusy(true,ui);
 try{
  await loadStage(screen,null,world,restore);
  state.appliedOnStage=null;state.stageCheck=null;screen.changed({kind:'reset'});
  if(!state.inspectedModel)draft?.refresh();
  if(screen.selected()){
   screen.animation()?.reconcileStageApplied(null);
   screen.finishReset?.();
  }else screen.inactive?.([]);
  output.notice(screen.resetNote,false);
  output.message(screen.resetMessage);
 }catch(error){output.notice(`REBUILD_RESET_FAILED: ${stageBuildErrorText(error)}`,true);}
 finally{screen.setScopedBusy(false,ui);}
}

/**
 * #166: Undo last Apply — the last record leaves the server's stack and the stage returns to its predecessor's build
 * (kept on disk, or re-run from its record when evicted) or to the inspected build, under the same world. The feedback
 * context then carries the post-undo record (or null), never the reverted one. A refusal leaves the stage as it was.
 */
export async function stageUndoApply(screen:StageJobScreen):Promise<UndoView|null> {
 const {state,draft}=screen,from=state.appliedOnStage?.buildId;
 if(screen.busy()||screen.readOnly()||!from||!(draft?draft.canManage():state.inspectedModel))return null;
 const world=screen.world(),restore=draft?.begin('undo');
 screen.setBusy(true);screen.undoStatus('Undoing the last Apply…');
 try{
  const result=await runRebuildUndo(from,{api:screen.api,path:screen.path,onLine:line=>screen.undoStatus(line),
   ...(draft?{}:{showLines:()=>screen.selected()}),
  });
  if(result.status==='refused'){
   if(screen.selected())screen.undoStatus(result.error,true);
   screen.message(result.error,true);
   return result;
  }
  const job=result.status==='built'?result.job:null;
  if(job){
   if(!job.build)throw new Error('the restored job carries no build');
   const modelHash=job.build.modelHash;
   await loadStage(screen,{id:job.id,url:job.build.modelUrl,hash:modelHash},world,restore);
   state.appliedOnStage=recordFor(job);state.stageCheck=isPatchJob(job)?{lines:[...job.lines],check:job.check}:null;
   // #186: a restored retarget build gets what its Apply set — its own clock, then its animation selected.
   screen.restoreUndoRetarget?.(retargetStage(job,modelHash));
  }else{
   await loadStage(screen,null,world,restore);
   state.appliedOnStage=null;state.stageCheck=null;
  }
  if(!state.inspectedModel)draft?.refresh();
  screen.changed({kind:'undo'});
  if(!draft)state.appliedHistory=result.history;
  const earlyText=draft?null:screen.undoText(result),selected=screen.selected();
  if(selected){
   // The panels mark the ops the stage's build applied; the pending edits stay as they are.
   screen.finishUndo(job);
   // #172: the Cuts and Cloth readouts show the restored build's job when it is theirs, else nothing (never the reverted one).
   const restored=job&&isPatchJob(job)?job:null,block=recordBlock(state.appliedOnStage);
   screen.undoReadouts(block==='cuts'?restored:null,block==='cloth'?restored:null);
   screen.writeDraft();
  }else screen.inactive?.(state.appliedOnStage?.schema===APPLIED_ANIMATION_SCHEMA?state.appliedOnStage.ops:[]);
  if(draft)state.appliedHistory=result.history;
  const text=earlyText??screen.undoText(result);
  if(selected)screen.undoStatus(text);
  screen.message(text);screen.redrawUndo();
  return result;
 }catch(error){
  const text=`UNDO_FAILED: ${stageBuildErrorText(error)}`;
  if(screen.selected())screen.undoStatus(text,true);
  screen.message(text,true);
  return {status:'refused',error:text,producerLine:null};
 }finally{screen.setBusy(false);}
}

type StageStripRow=DensityStripViewLike['rows'][number];

interface StageStripPresentation {
 densityBusy():boolean;
 draw():void;
 triangles(part:string):number|null;
 pendingCount(view:DensityStripViewLike,row:StageStripRow):string;
 pendingStatus(view:DensityStripViewLike,row:StageStripRow,index:number,agreementLine:string):string;
}
