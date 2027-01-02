import {environmentFor,loadModelDocument,environmentContext,environmentJson,type WindSnapshot} from '../src/environment.ts';
import type {PairSide} from './pair-transport.ts';
import type {RigScreenPorts} from './rig-screen-ports.ts';
import {directJobUiSink,inspectedCheckView as readInspectedCheck,type StageJobScreen} from './rebuild-client.ts';
import {checkAnimation as selectCheckAnimation,windClockOnMove,resetWindClock,type ClipMove,bindEnvironmentCheck,scheduleContext,worldExport,type WorldExport} from './environment-world.ts';

type Ports=Pick<RigScreenPorts,
 'api'|'assets'|'button'|'data'|'editSide'|'el'|'input'|'errorText'|'environmentApplied'|
 'environmentCheckBusy'|'gravityValue'|'inspectedDocument'|'inspectedDocumentReason'|'joltQueue'|
 'message'|'paired'|'pairSidePrefix'|'pairSinks'|'player'|'playing'|'animation'|'readingsPanel'|
 'readSideJobState'|'syncEnvironmentInputs'|'text'|'useWorld'|'wind'> & {readonly lifecycle?:Pick<AbortController,'signal'>};

/** Connect stage environment evidence, draft restore and checks to the shared world tools. */
export function bindStageJobsEnvironment(live:Ports,{
 environmentInputs,applyEnvironment,followInspectedCheck,readAppliedStage,refreshPhysics,
}:{
 environmentInputs:readonly string[];applyEnvironment:()=>void;refreshPhysics:()=>void;
 followInspectedCheck:(show:()=>void,side?:PairSide)=>Promise<void>;
 readAppliedStage:()=>StageJobScreen['state'];
}){
 const {api,button,el,input,errorText,environmentApplied,gravityValue,message,paired,pairSidePrefix,pairSinks,
  syncEnvironmentInputs,text,useWorld,wind}=live;

 function clipDuration(name:string):number{return live.assets?.animations.find(item=>item?.name===name)?.duration??live.data.manifest.animations.find(item=>item?.id===name)?.duration??0;}
 function checkAnimation():string{return selectCheckAnimation(live.assets?.animations,()=>live.animation);}
 let worldCache:{key:string;value:WorldExport|{error:string}}|null=null;
 function worldFor(name:string):WorldExport|{error:string} {
  const inputs=[wind.snapshot(),gravityValue(),environmentApplied(),name,clipDuration(name)] as const;
  const key=JSON.stringify(inputs);
  if(worldCache?.key!==key)worldCache={key,value:worldExport(...inputs)};
  return worldCache.value;
 }
 /** A fresh wind clock at the same settings (a repeating gust restarts at 0), advanced to `at`; pending jolts keep their distance in time. */
 function restartWindClock(at=0):void {live.joltQueue=resetWindClock(wind,live.joltQueue,at);}
 /** #183: every clip restart restarts the wind clock while the schedule is watched. #935: a paused seek sets it to the seek's time. */
 function clipMoved(move:ClipMove):void {const at=live.player?windClockOnMove(move,useWorld(),live.playing):null;if(at!==null){restartWindClock(at);applyEnvironment();}}
 function feedbackSchedule(){if(!live.player||!environmentApplied())return null;const world=worldFor(live.animation);return 'error' in world?null:scheduleContext(world,useWorld());}
 /** Check under this world: `rig-parts check --environment` on the build on the stage, beside that build's default-world check. */
 function bindStageEnvironmentCheck(side?:PairSide){
  const state=()=>side?live.readSideJobState(side):readAppliedStage();
  return bindEnvironmentCheck({
   api,path:side?pairSidePrefix(side)+'/environment-check':'/api/environment-check',ui:side?pairSinks[side]:directJobUiSink,out:()=>el('environment-check-lines'),
   busy:()=>live.environmentCheckBusy,setBusy:value=>{live.environmentCheckBusy=value;},
   paintBusy:value=>{button('environment-check').disabled=value||!live.player;},
   animation:checkAnimation,worldFor,applied:()=>!!state().appliedOnStage,before:()=>state().stageCheck,
   baseline:()=>state().rebuildStatus?.baseline,inspected:()=>readInspectedCheck(state().rebuildStatus),follow:show=>followInspectedCheck(show,side),
   scratchLabel:()=>{
    const applied=state().appliedOnStage,environment=applied&&'environment'in applied?applied.environment:null;
    return `the scratch build's Apply check${environment?` (under schedule sha256 ${environment.sha256.slice(0,16)})`:' (default world)'}`;
   },
   missingDefault:(name,line)=>`${name}: no default-world check — ${line} (check a schedule of wind 1, gravity 1 for the runtime's world)`,
   initial:(name,build,scheduled)=>`Checking the ${build} build under ${name}'s schedule (${scheduled.schedule.steps.length} step(s), sha256 ${scheduled.sha256.slice(0,16)}) with rig-parts check --environment…`,
   progress:(build,job,started)=>`check --environment running on the ${build} build · ${((performance.now()-started)/1000).toFixed(0)} s · ${job.lines.at(-1)?.trim()??''}`,
   signal:live.lifecycle?.signal,
  });
 }
 function runEnvironmentCheck(){return (paired?pairEnvironmentChecks[live.editSide]:rigEnvironmentCheck)();}

 /** Draft restore: the inputs are already back; rebuild the wind model from them (a fresh gust clock). */
 function restoreEnvironment():void {
  const readNumber=(id:string)=>{
   const value=input(id).value.trim();
   return value===''?NaN:Number(value);
  };
  const snapshot:WindSnapshot={version:1,base:readNumber('wind-base'),breeze:input('wind-breeze').checked,repeat:input('wind-repeat').checked,gustPeak:readNumber('wind-gust-peak'),gustDuration:readNumber('wind-gust-duration')};
  try{wind.restore(snapshot);environmentFor(wind.read(),readNumber('gravity'));}
  catch(error){wind.restore(null);input('environment-applied').checked=false;input('gravity').value='1';message(`Saved environment not restored: ${errorText(error)}`,true);}
  syncEnvironmentInputs();
  if(live.player){if(environmentApplied())applyEnvironment();else live.player.environment(null);}
 }
 function feedbackEnvironment(){return live.player?environmentJson(environmentContext(wind.read(),gravityValue(),environmentApplied(),live.player.environment())):null;}
 function enableEnvironment(modelUrl:string,fetcher:typeof fetch):void {
  for(const id of environmentInputs)el<HTMLInputElement|HTMLButtonElement>(id).disabled=false;
  syncEnvironmentInputs();text('physics-panel-state','Reading the compiled model…');text('idle-tracks-state','Reading the compiled model…');
  live.readingsPanel?.catalog(live.data.feedbackCatalog.slots??[],live.data.feedbackCatalog.bones??[]);live.readingsPanel?.status('Pick readings, then Run: each runs on the inspected build and on the latest scratch build.',false);
  const rig=live.data.reviewedSource.rig;
  if(!rig){live.inspectedDocumentReason='PHYSICS_TUNING_UNAVAILABLE: no reviewed rig identity';refreshPhysics();return;}
  void loadModelDocument(modelUrl,rig.sha256,fetcher).then(loaded=>{if(loaded.ok)live.inspectedDocument=loaded.document;else live.inspectedDocumentReason=`PHYSICS_TUNING_UNAVAILABLE: ${loaded.reason}`;refreshPhysics();},error=>{live.inspectedDocumentReason=`PHYSICS_TUNING_UNAVAILABLE: ${errorText(error)}`;refreshPhysics();});
 }

 const rigEnvironmentCheck=bindStageEnvironmentCheck();
 const pairEnvironmentChecks={a:bindStageEnvironmentCheck('a'),b:bindStageEnvironmentCheck('b')};

 return {clipDuration,checkAnimation,worldFor,restartWindClock,clipMoved,feedbackSchedule,runEnvironmentCheck,
  restoreEnvironment,feedbackEnvironment,enableEnvironment};
}
