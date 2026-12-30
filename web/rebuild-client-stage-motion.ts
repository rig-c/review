/** Apply retargets and keyed animation edits to the stage. */
import type {AnimationSourceOp} from '../src/animation-ops.ts';
import type {RetargetFlags} from '../src/retarget.ts';
import {runRebuildApply} from './rebuild-client-requests.ts';
import {
 retargetOutcomeLine, retargetAppliedRecord, animationOutcomeLine, animationAppliedRecord,
} from './rebuild-client-results.ts';
import {type StageJobScreen,loadStage,stageBuildErrorText} from './rebuild-client-stage.ts';
import type {
 RetargetJobView, RebuildRefusal, RetargetRequestBody, AnimationJobView, AnimationRequestBody,
} from './rebuild-client-types.ts';

/**
 * Retarget Apply (#114): `{retarget: {sequence, map, flags, configHash}}` to `/api/rebuild`, where the server runs the
 * installed `rig-pose clean` and `rig-pose retarget` and the shared tail into scratch. On a built job the scratch build
 * replaces the drawn rig in place, the new animation is chosen and the sequence is shown as the reference beside it; the
 * draft keeps the record (map by content, flags and their argv), the producer's line, the motion summary and the lines.
 * A refusal leaves the stage as it was and shows every FAIL line verbatim.
 */
export async function stageApplyRetarget(screen:StageJobScreen,body:{
 sequence:string;map:import('./retarget-panel.ts').PoseMap;flags:RetargetFlags;
}):Promise<RetargetJobView|RebuildRefusal|null> {
 if(screen.busy()){screen.retarget()?.status('REBUILD_BUSY: an Apply is still running',true);return null;}
 const ro=screen.readOnly();
 if(ro){screen.retarget()?.status(ro,true);return null;}
 const {state,buildLetter}=screen;
 const status=state.rebuildStatus??await screen.loadStatus();
 if(!status?.inputs){
  if(screen.selected())screen.retarget()?.status(status?.reason??'REBUILD_STATUS_UNAVAILABLE',true);
  return null;
 }
 const request:RetargetRequestBody={retarget:{...body,configHash:status.inputs.configHash}};
 const world=screen.world();
 screen.setBusy(true);
 if(screen.selected()){
  screen.retarget()?.busy(true);screen.retarget()?.result(null);
  screen.retarget()?.status(buildLetter===undefined
   ?`Retargeting ${body.sequence} as "${body.flags.animation}" with ${status.retarget?.producer?.package??'@rig-c/pose'} ${status.retarget?.producer?.version??''}: ${body.flags.clean?'clean, ':''}retarget, compile…`
   :`Retargeting ${body.sequence} as "${body.flags.animation}" on Build ${buildLetter}…`,false);
 }
 try{
  const {result,outcome,next}=await runRebuildApply(request,{api:screen.api,path:screen.path,formatOutcome:retargetOutcomeLine,
   onLine:text=>{if(screen.selected())screen.retarget()?.line(text);},
  });
  if(screen.selected()){screen.retarget()?.result(result);screen.retarget()?.status(outcome.text,outcome.error);}
  if(!next){screen.message(outcome.text,true);return result;}
  const animation=buildLetter===undefined?undefined:next.job.request.record.flags.animation;
  await loadStage(screen,next,world,undefined,animation);
  // The new animation's own clock (the run's report frameTimes), bound to this build: the transport counter and the rig pane read it.
  screen.setRetargetClock?.(next.job,next.hash);
  state.appliedOnStage=retargetAppliedRecord(next.job);state.stageCheck=null;screen.changed({kind:'apply',via:'retarget'});
  if(screen.selected())screen.writeDraft();
  else screen.inactive?.([]);
  // The new animation plays against the reference: choose it, and show the sequence it was made from beside it.
  const reference=screen.selectRetargetPlayback?.(next.job);
  if(reference)await reference;
  screen.message(outcome.text,outcome.error);
  return result;
 }catch(error){
  const text=`REBUILD_FAILED: ${stageBuildErrorText(error)}`;
  if(screen.selected())screen.retarget()?.status(text,true);
  screen.message(text,true);
  return {status:'refused',error:text,producerLine:null};
 }finally{screen.setBusy(false);screen.retarget()?.busy(false);}
}

/**
 * Keyed animation Apply (#235): sends the entire cumulative pending op list with the handoff's `configHash` and
 * `animationsFromHash` to `POST /api/rebuild {animation}`. A second Apply sends the first edits too. On a built job the
 * scratch build reloads in place under the same world and the pending preview is cleared; a refusal leaves the stage and
 * the pending op list as they were and shows the producer/compiler refusal verbatim.
 */
export async function stageApplyAnimation(screen:StageJobScreen,ops:readonly AnimationSourceOp[]):Promise<AnimationJobView|RebuildRefusal|null> {
 // A pending Compare request can finish after the shared panel has switched sides.
 const reportError=(text:string)=>{
  if(screen.selected())screen.animation()?.setEditorStatus(text,true);
  else screen.inactive?.(undefined,{text,error:true});
 };
 if(screen.busy()){screen.animation()?.setEditorStatus('REBUILD_BUSY: an Apply is still running',true);return null;}
 const readOnly=screen.readOnly();
 if(readOnly){screen.animation()?.setEditorStatus(readOnly,true);return null;}
 if(!ops.length){screen.animation()?.setEditorStatus('ANIMATION_OPS_EMPTY: no pending animation ops to apply',true);return null;}
 const {state}=screen;
 const status=state.rebuildStatus??await screen.loadStatus();
 if(!status?.inputs){
  const reason=status?.reason??'REBUILD_STATUS_UNAVAILABLE';
  reportError(reason);
  return null;
 }
 const animSource=status.animations;
 if(!animSource?.available||!animSource.sha256){
  const reason=animSource?.reason??'ANIMATION_SOURCE_MISSING: config.json does not declare an "animations_from" motion spec file.';
  reportError(reason);
  return null;
 }
 const scheduled=screen.schedule();
 if(scheduled&&'error' in scheduled){
  reportError(scheduled.error);
  screen.message(scheduled.error,true);
  return {status:'refused',error:scheduled.error,producerLine:scheduled.error};
 }
 const keying=status.idle?.keying,keys=keying&&'keys' in keying?keying.keys:null;
 const request:AnimationRequestBody={
  animation:{configHash:status.inputs.configHash,animationsFromHash:animSource.sha256,ops:[...ops],...(keys?{args:['--idle-keys',keys]}:{})},
  ...(scheduled?{environment:scheduled.schedule}:{}),
 };
 const world=screen.world();
 screen.setBusy(true);
 // Compare shares one panel. Its side-scoped accessor returns null after a switch.
 const panel=screen.animation();
 if(screen.selected()){
  panel?.busy(true);
  screen.animation()?.setEditorStatus(screen.animationApplyText(animSource.path??'animations_from',ops.length),false);
 }
 try{
  const {result,outcome,next}=await runRebuildApply(request,{
   api:screen.api,path:screen.path,formatOutcome:animationOutcomeLine,
   onLine:line=>{if(screen.selected())screen.animation()?.setEditorStatus(line.trim()||'…',false);},
  });
  if(!next){
   reportError(outcome.text);
   screen.message(outcome.text,true);
   return result;
  }
  if(screen.selected())screen.animation()?.markApplied(ops,outcome.text,outcome.error);
  await loadStage(screen,next,world);
  state.appliedOnStage=animationAppliedRecord(next.job);
  state.stageCheck={lines:[...next.job.lines],check:next.job.check};
  screen.changed({kind:'apply',via:'animation'});
  if(screen.selected()){
   screen.writeDraft();
   screen.animation()?.setEditorStatus(outcome.text,outcome.error);
   screen.rememberAnimation?.();
  }else screen.inactive?.(ops,outcome);
  screen.message(outcome.text,outcome.error);
  return result;
 }catch(error){
  const text=`REBUILD_FAILED: ${stageBuildErrorText(error)}`;
  reportError(text);
  screen.message(text,true);
  return {status:'refused',error:text,producerLine:null};
 }finally{
  screen.setBusy(false);
  panel?.busy(false);
 }
}

/** Animation Reset: clears pending ops and preview, and restores the inspected build on stage. */
export async function stageResetAnimation(screen:StageJobScreen):Promise<void> {
 screen.animation()?.resetEdits();
 screen.beforeAnimationReset?.();
 if(screen.state.appliedOnStage){
  const panel=screen.animation();
  panel?.busy(true);
  try{await screen.resetForAnimation();}
  finally{
   panel?.busy(false);
   if(screen.selected())screen.animation()?.resetEdits();
   else screen.inactive?.([],undefined,true);
  }
 }
 const text=screen.animationResetText;
 if(screen.selected()){
  screen.animation()?.setEditorStatus(text,false);
  screen.rememberAnimation?.();
 }else screen.inactive?.(undefined,{text,error:false});
}
