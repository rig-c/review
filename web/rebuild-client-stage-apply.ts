/** Apply mesh deltas, config patches and chest regions to the stage. */
import type {ConfigPatch} from '../src/config-patch.ts';
import type {ChestEditor} from './chest-editor.ts';
import type {StageWorld} from './environment-world.ts';
import {landmarksRequest,designatedRegions,chestSeed,pickPart} from './rebuild-client-chest.ts';
import type {ScopedJobUiSink} from './rebuild-client-job-ui.ts';
import {runRebuildApply} from './rebuild-client-requests.ts';
import {
 deltaOutcomeLine, deltaAppliedRecord, patchOutcomeLine, patchAppliedRecord, noContourReason,
 outcomeLine, appliedRecord,
} from './rebuild-client-results.ts';
import {type StageJobScreen,loadStage,stageBuildErrorText} from './rebuild-client-stage.ts';
import type {
 DeltaRequestBody, PatchJobView, RebuildRefusal, RebuildRequestBody,
} from './rebuild-client-types.ts';

/**
 * Edit Mesh's Apply · Rebuild (#135): `{part, delta, configHash}` to `/api/rebuild`, where the server runs
 * `rig-parts remesh --delta` and the shared tail; on a built job the revision replaces the drawn rig in place under the
 * same world, and the draft keeps the applied delta (by content and hash), the producer's line, op "remesh", the
 * per-file diff and the part's counts. A refusal leaves the stage as it was and returns the producer's line verbatim.
 */
export async function stageApplyMeshDelta(screen:StageJobScreen,doc:DeltaRequestBody['delta'],line:(text:string)=>void):Promise<{built:boolean;text:string;error:boolean}> {
 if(screen.busy())return {built:false,text:'REBUILD_BUSY: an Apply is still running',error:true};
 const readOnly=screen.readOnly();
 if(readOnly)return {built:false,text:readOnly,error:true};
 const {state,draft}=screen;
 const beforeStatus=draft?.deltaRefusal();
 if(beforeStatus)return {built:false,text:beforeStatus,error:true};
 const status=state.rebuildStatus??await screen.loadStatus();
 const afterStatus=draft?.deltaRefusal();
 if(afterStatus)return {built:false,text:afterStatus,error:true};
 if(!status?.inputs)return {built:false,text:status?.reason??'REBUILD_STATUS_UNAVAILABLE',error:true};
 const body:DeltaRequestBody={part:doc.slot,delta:doc,configHash:status.inputs.configHash},world=screen.world();
 const restore=draft?.begin('apply');
 screen.setBusy(true);
 try{
  const {outcome,next}=await runRebuildApply(body,{api:screen.api,path:screen.path,formatOutcome:deltaOutcomeLine,
   onLine:text=>{if(screen.selected())line(text);}});
  if(!next){screen.message(outcome.text,true);return {built:false,text:outcome.text,error:true};}
  await loadStage(screen,next,world,restore);
  state.appliedOnStage=deltaAppliedRecord(next.job);state.stageCheck=null;screen.changed({kind:'apply',via:'delta'});
  if(!state.inspectedModel)draft?.refresh();
  if(screen.selected()){
   screen.meshNote(outcome.text);
   screen.writeDraft();
  }else screen.inactive?.([]);
  screen.message(outcome.text);
  return {built:true,text:outcome.text,error:false};
 }catch(error){
  const text=`REBUILD_FAILED: ${stageBuildErrorText(error)}`;
  screen.message(text,true);
  return {built:false,text,error:true};
 }finally{screen.setBusy(false);}
}

/**
 * Apply a config patch (#102): the same stream, in-place reload and Reset as a region Apply. The patch goes to the
 * installed producer through `POST /api/rebuild {patch}`; on a built job the scratch build replaces the drawn rig with
 * the same camera, animation, time, set and environment, and the draft keeps the patch, its hash, the producer's line
 * and check's summary. A refusal leaves the stage as it was and shows the producer's line verbatim.
 */
export async function stageApplyPatch(screen:StageJobScreen,patch:ConfigPatch,world:StageWorld|null=null,ui?:ScopedJobUiSink):Promise<PatchJobView|RebuildRefusal> {
 if(screen.busy())return {status:'refused',error:'REBUILD_BUSY: an Apply is still running',producerLine:null};
 const output=screen.chestOutput(ui);
 ui?.clearOutcome('chest');
 const readOnly=screen.readOnly();
 if(readOnly){output.notice(readOnly,true);return {status:'refused',error:readOnly,producerLine:null};}
 const {state,draft}=screen,lines:string[]=[];
 const restore=draft?.begin('apply');
 screen.setScopedBusy(true,ui);
 output.progress(()=>screen.chest()?.notify(screen.patchStart(patch),false,[]));
 try{
  // #112: with "Use for readings" on, Apply's check reads the exported schedule of the clip check renders (its idle).
  const scheduled=screen.schedule();
  if(scheduled&&'error' in scheduled){
   output.notice(scheduled.error,true);output.message(scheduled.error,true);
   return {status:'refused',error:scheduled.error,producerLine:scheduled.error};
  }
  const {result,outcome,next}=await runRebuildApply({patch,...(scheduled?{environment:scheduled.schedule}:{})},{
   api:screen.api,path:screen.path,formatOutcome:patchOutcomeLine,
   onLine:line=>{lines.push(line);output.progress(()=>screen.chest()?.notify(line.trim()||'…',false,lines.slice(-6)));},
  });
  if(!next){output.notice(outcome.text,true,[...lines.slice(-5),outcome.text]);output.message(outcome.text,true);return result;}
  await loadStage(screen,next,world,restore);
  state.appliedOnStage=patchAppliedRecord(next.job);state.stageCheck={lines:[...next.job.lines],check:next.job.check};
  screen.changed({kind:'apply',via:'patch'});
  if(!state.inspectedModel)draft?.refresh();
  if(screen.selected())screen.writeDraft();else screen.inactive?.([]);
  output.notice(outcome.text,outcome.error,[]);output.message(outcome.text,outcome.error);
  return result;
 }catch(error){
  const text=`REBUILD_FAILED: ${stageBuildErrorText(error)}`;
  output.notice(text,true);output.message(text,true);
  return {status:'refused',error:text,producerLine:null};
 }finally{screen.setScopedBusy(false,ui);}
}

/** Apply · Rebuild: the rows go to the installed producer; on success its scratch build replaces the drawn rig in place. */
export async function stageApplyRebuild(screen:StageJobScreen):Promise<void> {
 if(screen.busy())return;
 const ro=screen.readOnly();
 if(ro){screen.chest()?.notify(ro,true);return;}
 const {state,draft,buildLetter}=screen;
 const loaded=state.rebuildStatus??await screen.loadStatus();
 if(!screen.selected())return;
 const status=draft?draft.regionStatus(loaded):loaded;
 const refusal=draft?.regionRefusal();
 if(refusal){screen.chest()?.notify(refusal,true);return;}
 const notify=(...args:Parameters<ChestEditor['notify']>)=>{if(screen.selected())screen.chest()?.notify(...args);};
 if(!status||!status.available||!status.inputs){
  const noContour=status?noContourReason(status):null,reason=noContour?.text??status?.reason??'REBUILD_STATUS_UNAVAILABLE';
  notify(reason,!noContour,noContour?.lines??[reason]);screen.message(reason,!noContour);return;
 }
 let part:string,body:RebuildRequestBody;
 const lines:string[]=[],chest=screen.chest();
 if(chest?.mode()==='landmarks'){
  // #105: refused here, before anything is sent, when a point is missing or the circles would not clear.
  const request=landmarksRequest(status,chest.landmarks());
  if('error' in request){
   if(screen.selected())chest.notify(request.error,true,[request.error]);
   screen.message(request.error,true);return;
  }
  ({part,body}=request);
 }else{
  const designated=designatedRegions(screen.chestField,chestSeed(status));
  if('error' in designated){notify(designated.error,true);return;}
  const picked=pickPart(status,designated.regions);
  if(!picked){notify(`REBUILD_PART_AMBIGUOUS: the config states ${status.parts.length} contour meshes and the designated bones name none of them alone`,true);return;}
  part=picked;body={part,regions:designated.regions,configHash:status.inputs.configHash};
 }
 const restore=draft?.begin('apply');
 screen.setBusy(true);
 notify(buildLetter===undefined?`Rebuilding ${part} with ${status.producer?.package} ${status.producer?.version}…`
  :`Rebuilding ${part} on Build ${buildLetter} with ${status.producer?.package} ${status.producer?.version}…`,false,[]);
 try{
  const {outcome,next}=await runRebuildApply(body,{api:screen.api,path:screen.path,formatOutcome:outcomeLine,
   onLine:line=>{lines.push(line);notify(line.trim()||'…',false,lines.slice(-6));},
  });
  // A refusal stays readable in full: the bar's status line is one line, so the log ends with the producer's line verbatim.
  if(!next){notify(outcome.text,true,[...lines.slice(-5),outcome.text]);screen.message(outcome.text,true);return;}
  await loadStage(screen,next,undefined,restore);
  state.appliedOnStage=appliedRecord(next.job);state.stageCheck=null;screen.changed({kind:'apply',via:'regions'});
  if(!state.inspectedModel)draft?.refresh();
  if(screen.selected()){
   screen.writeDraft();
   // The log closes on success so nothing floats over the rebuilt stage; a refusal keeps it open.
   screen.chest()?.notify(outcome.text,false,[]);
  }else screen.inactive?.([]);
  screen.message(outcome.text);
 }catch(error){
  if(screen.selected())screen.chest()?.notify(`REBUILD_FAILED: ${stageBuildErrorText(error)}`,true);
  screen.message(`REBUILD_FAILED: ${stageBuildErrorText(error)}`,true);
 }finally{screen.setBusy(false);}
}
