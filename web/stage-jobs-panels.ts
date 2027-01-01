import type {AnimationInspectionPanel} from './animation-inspection.ts';
import {requestBonesCheck,type BonesCheckView} from './bones-panel.ts';
import type {WorldExport} from './environment-world.ts';
import type {PairSide} from './pair-transport.ts';
import {readingsContext as buildReadingsContext,type ReadingsJobView,type ReadingsRefusal} from './readings-panel.ts';
import {bindPanelRebuilds,bindRequirementsCatalog,directJobUiSink,inspectedCheckView as readInspectedCheck,
 runReadingsRequest,stageApplyAnimation,stageApplyPatch,stageResetAnimation,stageResetRebuild,type StageJobScreen} from './rebuild-client.ts';
import {runRequirementsRequest,type RequirementsJobView,type RequirementsRefusal} from './requirements-panel.ts';
import type {PoseMap} from './retarget-panel.ts';
import type {RigScreenPorts} from './rig-screen-ports.ts';
import type {PatchOp} from '../src/config-patch.ts';
import {environmentFor} from '../src/environment.ts';
import type {InspectedCheckView} from '../src/physics-tuning.ts';
import type {ReadingsContext} from '../src/readings.ts';
import type {RequirementsRequest} from '../src/requirements.ts';
import type {RetargetFlags} from '../src/retarget.ts';
import {patchRoute} from '../src/retune-route.ts';

type PanelPorts=Pick<RigScreenPorts,
 'paired'|'editSide'|'pairSinks'|'readSideJobState'|'loadPairRebuildStatus'|'pairSidePrefix'|'pairRequirements'|
 'screenDom'|'el'|'input'|'api'|'errorText'|'redrawOverlay'|'renderReadingTicks'|'stageWorld'|'stageCheck'|
 'player'|'animation'|'wind'|'gravityValue'|'environmentApplied'|'useWorld'|'rebuildStatus'|'sideBuilds'|
 'readingsBusy'|'readingsJob'|'readingsPanel'|'requirementsPanel'|'physicsPanel'|'idlePanel'|'meshPanel'|
 'bonesPanel'|'cutsPanel'|'clothPanel'|'rigFieldsPanel'|'animationPanel'|'retargetPanel'>;

interface PanelActions {
 rigStageJobs:StageJobScreen;
 stageJobs:(side?:PairSide)=>StageJobScreen;
 inspectedCheckView:()=>InspectedCheckView|null;
 followInspectedCheck:(show:()=>void,side?:PairSide)=>Promise<void>;
 worldFor:(name:string)=>WorldExport|{error:string};
}

/** Bind the stage's rebuild, readings and requirements panels to the same jobs as their editor actions. */
export function bindStageJobsPanels(live:PanelPorts,actions:PanelActions){
 const {paired,pairSinks,pairSidePrefix,stageWorld,redrawOverlay,screenDom,el,input,api,errorText,
  wind,gravityValue,environmentApplied,useWorld,renderReadingTicks}=live;
 const {rigStageJobs,stageJobs,inspectedCheckView,followInspectedCheck,worldFor}=actions;
 const {state:rigStageJobState,loadStatus:loadRebuildStatus}=rigStageJobs;

const panelRebuilds=bindPanelRebuilds({
 bones:()=>live.bonesPanel,cloth:()=>live.clothPanel,cuts:()=>live.cutsPanel,idle:()=>live.idlePanel,
 mesh:()=>live.meshPanel,physics:()=>live.physicsPanel,'rig-fields':()=>live.rigFieldsPanel,
},{
 origin:()=>paired?live.editSide:undefined,sink:origin=>origin?pairSinks[origin]:directJobUiSink,
 status:origin=>origin?live.readSideJobState(origin).rebuildStatus:live.rebuildStatus,
 loadStatus:origin=>origin?live.loadPairRebuildStatus(origin):loadRebuildStatus(),
 stageWorld,canReset:(origin,key)=>{const side=origin?live.readSideJobState(origin):rigStageJobState;return !!side.appliedOnStage||(key==='mesh'&&!!side.stripPending);},
 apply:(origin,patch,world)=>stageApplyPatch(stageJobs(origin),patch,world,origin?pairSinks[origin]:undefined),
 reset:(origin,world)=>stageResetRebuild(stageJobs(origin),world,origin?pairSinks[origin]:undefined),
 before:origin=>origin?live.readSideJobState(origin).stageCheck:live.stageCheck,
 inspected:origin=>origin?readInspectedCheck(live.readSideJobState(origin).rebuildStatus):inspectedCheckView(),follow:(origin,show)=>followInspectedCheck(show,origin),
 redraw:()=>redrawOverlay(true),
 progress:(_origin,key,patch,status,keys)=>{
  const {ops,producer}=patch;
  if(key==='cuts')return `Applying ${ops.length} op(s) with ${producer.name} ${producer.version}: build (assemble → rig → check), compile… (a full build takes minutes)`;
  if(key==='cloth'){
   const route=status?.cloth?.route==='build'?'build (assemble → rig → check)':'rig --config, check';
   return `Applying ${ops.length} op(s) with ${producer.name} ${producer.version}: propose --cloth --write-config, then ${route}, compile…`;
  }
  if(key==='idle')return `Applying ${ops.length} op(s) with ${producer.name} ${producer.version}: ${patchRoute(ops,producer.version)} --config${keys?` --idle-keys ${keys}`:''}, compile, check…`;
  return `Applying ${ops.length} op(s) with ${producer.name} ${producer.version}: ${patchRoute(ops,producer.version)} --config, compile, check…`;
 },
});
/**
 * Readings (#108): the pickers' readings of the drawn animation go to `POST /api/readings`, which runs `rigc render`
 * once per reading on the inspected build and on the latest scratch build; the finished job's frames become ticks and
 * its worst frames lines. The Environment block's wind and gravity go along only while its controls are applied.
 */
async function runReadings(override?:{readings:import('../src/readings.ts').ReadingRequest[]}):Promise<ReadingsJobView|ReadingsRefusal|null> {
 if(!live.readingsPanel||live.readingsBusy)return null;
 const origin=paired?live.editSide:null,ui=origin?pairSinks[origin]:directJobUiSink;
 const status=(text:string,error:boolean)=>ui.outcome('readings',()=>live.readingsPanel?.status(text,error),()=>live.readingsPanel?.status('',false));
 const progress=(text:string)=>ui.transient('readings',()=>live.readingsPanel?.status(text,false),()=>live.readingsPanel?.status('',false));
 const busy=(value:boolean)=>ui.projectBusy('readings',value,next=>live.readingsPanel?.busy(next));
 const chosen=override??live.readingsPanel.requests();
 if('error' in chosen){live.readingsPanel.status(chosen.error,true);return {status:'refused',error:chosen.error};}
 if(!live.animation){live.readingsPanel.status('READINGS_NO_ANIMATION: no animation is drawn',true);return null;}
 // #112: with "Use for readings" on, the exported schedule of the drawn clip goes in place of the standing world.
 let environment:ReturnType<typeof environmentFor>|WorldExport['schedule']|null=live.player&&environmentApplied()?environmentFor(wind.read(),gravityValue()):null;
 if(environment&&useWorld()){const world=worldFor(live.animation);if('error' in world){live.readingsPanel.status(world.error,true);return {status:'refused',error:world.error};}environment=world.schedule;}
 const body={animation:live.animation,readings:chosen.readings,environment};
 live.readingsBusy=true;busy(true);progress(`Running ${chosen.readings.length} reading(s) of ${live.animation} with rigc render…`);
 const started=performance.now();
 try{
  const job=await runReadingsRequest(body,{api,path:origin?pairSidePrefix(origin)+'/readings':'/api/readings',onError:text=>status(text,true),onProgress:job=>{
   const done=job.runs.reduce((n,r)=>n+r.results.length,0),total=job.runs.length*job.request.readings.length;
   progress(`Running readings of ${live.animation}: ${done} of ${total} done…`);
  }});
  if(job.status!=='done')return job;
  if(origin&&live.editSide!==origin)live.sideBuilds[origin]!.readingsJob=job;
  else {live.readingsJob=job;live.readingsPanel.lines(job);renderReadingTicks(true);}
  const ticks=job.runs.map(r=>`${r.build} ${r.results.reduce((n,x)=>n+x.frames.length,0)} tick(s)`).join(' · ');
  const refused=job.runs.flatMap(r=>r.results).find(r=>r.status!=='read');
  const scheduled=job.request.environment&&'spec' in job.request.environment?job.request.environment:null;
  const env=job.environment.requested?(job.environment.passed?(scheduled?` · the exported schedule (${scheduled.steps.length} step(s)) passed as --environment`:' · wind and gravity passed as --environment'):' · this rigc has no --environment; the environment was not passed'):'';
  status(`${refused?`${refused.refusal} · `:''}Readings of ${job.request.animation}: ${ticks}${job.runs.length<2?' · no scratch build yet (Apply builds one)':''}${env} · ${((performance.now()-started)/1000).toFixed(1)} s`,!!refused);
  return job;
 }catch(error){status(`READINGS_FAILED: ${errorText(error)}`,true);return null;}
 finally{live.readingsBusy=false;busy(false);}
}
function readingsContext():ReadingsContext|null {return buildReadingsContext(live.readingsJob);}
/** Requirements (#113): what the handoff's rig spec offers the panel, or why nothing does. */
const loadRigRequirements=bindRequirementsCatalog({root:screenDom,api,path:'/api/requirements',ui:directJobUiSink,panel:()=>live.requirementsPanel});
function loadRequirements(){return paired?live.pairRequirements[live.editSide]():loadRigRequirements();}
function runRequirements(body:RequirementsRequest):Promise<RequirementsJobView|RequirementsRefusal|null> {
 const side=paired?live.editSide:null;
 return runRequirementsRequest(body,{api,path:side?pairSidePrefix(side)+'/requirements':'/api/requirements',
  refresh:side?live.pairRequirements[side]:loadRigRequirements});

}
async function checkBones(ops:PatchOp[]):Promise<BonesCheckView> {
 const side=paired?live.editSide:null;
 const status=live.rebuildStatus??await loadRebuildStatus();
 if(side&&live.editSide!==side)throw new Error('CONTROL_SUPERSEDED');
 return requestBonesCheck(ops,status,{api,path:side?pairSidePrefix(side)+'/bones-check':'/api/bones-check'});
}
/**
 * Bones Apply (#109): the pending ops become one config patch (`rig`, then check) against the handoff config — a
 * whole-rig op, so the server refuses it (`EDIT_BASELINE_MISMATCH`) unless the baseline reproduced the inspected rig.
 * On a build the re-weighted rig reloads in place (the Weights view reads the revision); a refusal is shown verbatim.
 */
const applyBones=panelRebuilds.apply.bind(null,'bones');
/**
 * Cuts Apply (#115): the pending cut / patch / range / joint ops become one `rig` patch, which the server runs as
 * `rig-parts build` (assemble → rig → check) from the handoff's painting and runs; the scratch build reloads in place
 * and the panel shows the refusals, the recomposite, the seam pairs and the build's wall clock.
 */
const applyCuts=panelRebuilds.apply.bind(null,'cuts');
/**
 * Cloth Apply (#111): the pending recipe ops become one `rig` patch, which the server runs as `rig-parts propose --cloth
 * --write-config` and then builds the written config; the scratch build reloads in place under the stage's world.
 */
const applyCloth=panelRebuilds.apply.bind(null,'cloth');
/** Cloth Reset: the inspected build back on the stage (same world), and no pending op. */
const resetClothBuild=panelRebuilds.reset.bind(null,'cloth');
/** Cuts Reset: the inspected build back on the stage (same world), and no pending op. */
const resetCutsBuild=panelRebuilds.reset.bind(null,'cuts');
/** Bones Reset: the inspected build back on the stage (same world), and no pending op. */
const resetBonesBuild=panelRebuilds.reset.bind(null,'bones');
/**
 * Rig fields Apply (#110): the pending ops (in the block's scope, `RIG_FIELDS_OP_OUT_OF_SCOPE` otherwise) become one
 * config patch (`rig`, then check) against the handoff config — a whole-rig op behind the baseline guard (`/stops`,
 * `/bones`, `/regions`, `/turn` and the blink still are outside retune's scope, #136). On a build the revision reloads in place and the readout shows BLINK_NO_HOLE and FEET_STAY_LEVEL
 * before and after; a refusal shows the producer's line verbatim and leaves the stage as it was.
 */
const applyRigFields=panelRebuilds.apply.bind(null,'rig-fields');
/** Rig fields Reset: the dial off, no pending op, and the inspected build back under the same world. */
const resetRigFieldsBuild=panelRebuilds.reset.bind(null,'rig-fields');
/** Physics Reset: the inspected build back under the same world, and no pending op. */
const resetPhysicsBuild=panelRebuilds.reset.bind(null,'physics');
/**
 * Idle tracks Apply (#104): the pending ops become one config patch (`rig --idle-keys <the inspected rig's keys>`, no
 * flag when they could not be read, then check) against the handoff config. The preview was cleared when Apply was pressed; on a built job the scratch build
 * reloads under the same world and its built idle plays, and the readout shows CHAIN_LAG, TIP_OVER_ROOT, BREATH_VISIBLE
 * and the loop line before and after. A refusal shows the producer's line verbatim and leaves the stage as it was.
 */
const applyIdle=panelRebuilds.apply.bind(null,'idle');
/** Idle Reset: the preview cleared, no pending op, and the inspected build back under the same world. */
const resetIdleBuild=panelRebuilds.reset.bind(null,'idle');

 const editor={
 /** #115: the Cuts block — its handles as client pixels (for a real-pointer drag), its ops, Apply and Reset. */
 cuts:{source:()=>live.cutsPanel?.source()??null,ops:()=>live.cutsPanel?.ops()??[],handles:()=>live.cutsPanel?.handles()??[],active:()=>live.cutsPanel?.active()??false,setActive:(on:boolean)=>live.cutsPanel?.setActive(on),
  setVertex:(cut:number,k:number,value:[number,number])=>live.cutsPanel?.setVertex(cut,k,value),setBox:(i:number,value:[number,number,number,number])=>live.cutsPanel?.setBox(i,value),setRange:(limb:string,k:number,value:[number,number]|null)=>live.cutsPanel?.setRange(limb,k,value),
  apply:()=>live.cutsPanel?.apply()??Promise.resolve(null),reset:()=>resetCutsBuild(),applied:()=>live.cutsPanel?.appliedItems()??[]},
 /** #111: the Cloth block — the selected tag, its form values, the pending ops, the link preview, Apply and Reset. */
 cloth:{tag:()=>live.clothPanel?.tag()??'',select:(tag:string)=>live.clothPanel?.select(tag),values:(tag?:string)=>live.clothPanel?.values(tag)??{},set:(key:string,text:string,tag?:string)=>live.clothPanel?.set(key,text,tag),declare:(on:boolean,tag?:string)=>live.clothPanel?.declare(on,tag),
  ops:()=>live.clothPanel?.ops()??[],links:()=>live.clothPanel?.links()??null,active:()=>live.clothPanel?.active()??false,setActive:(on:boolean)=>live.clothPanel?.setActive(on),apply:()=>live.clothPanel?.apply()??Promise.resolve(null),reset:()=>resetClothBuild(),applied:()=>live.clothPanel?.appliedItems()??[],status:()=>el('cloth-status').textContent,readout:()=>[...screenDom.querySelectorAll('#cloth-readout code')].map(c=>c.textContent)},
 bones:{anchors:()=>live.bonesPanel?.anchors()??[],edits:()=>live.bonesPanel?.edits()??[],set:(path:string,value:[number,number])=>live.bonesPanel?.set(path,value),select:(name:string|null)=>live.bonesPanel?.select(name),
  active:()=>live.bonesPanel?.active()??false,setActive:(on:boolean)=>live.bonesPanel?.setActive(on),handles:()=>live.bonesPanel?.handles()??[],check:()=>live.bonesPanel?.check()??Promise.resolve(null),
  apply:()=>applyBones((live.bonesPanel?.edits()??[]).map(e=>({op:'replace' as const,path:e.path,value:[...e.value],name:e.name}))),reset:()=>resetBonesBuild(),
  status:()=>el('bones-status').textContent,lines:()=>[...screenDom.querySelectorAll('#bones-lint code, #bones-lint summary')].map(c=>c.textContent),compare:()=>[...screenDom.querySelectorAll('#bones-compare code')].map(c=>c.textContent),pending:()=>input('bones-pending').value},
 /** Rig fields (#110): the block's source, edits and ops, each field's setter, the dial, the stage handles, Apply and Reset. */
 fields:{source:()=>live.rigFieldsPanel?.source()??null,edits:()=>live.rigFieldsPanel?.edits()??[],ops:()=>live.rigFieldsPanel?.ops()??[],
  region:(part:string,bone:string)=>live.rigFieldsPanel?.region(part,bone),still:(part:string,entry:{row:number;bone:string}|null)=>live.rigFieldsPanel?.still(part,entry),stop:(index:number,bounds:{inward?:number;outward?:number})=>live.rigFieldsPanel?.stop(index,bounds),
  inherit:(index:number,mode:string|null,link?:string)=>live.rigFieldsPanel?.inherit(index,mode,link),turn:(target:{pivot:number}|{part:string;depth:number})=>live.rigFieldsPanel?.turn(target),
  select:(kind:'part'|'still'|'stop'|'bone',value:string|number|null)=>live.rigFieldsPanel?.select(kind,value),setDial:(x:number)=>live.rigFieldsPanel?.setDial(x),dial:()=>live.rigFieldsPanel?.dialState()??null,handles:()=>live.rigFieldsPanel?.handles()??[],
  apply:()=>applyRigFields(live.rigFieldsPanel?.ops()??[]),reset:()=>resetRigFieldsBuild(),status:()=>el('rig-fields-status').textContent,readout:()=>[...screenDom.querySelectorAll('#rig-fields-readout code')].map(c=>c.textContent),pending:()=>input('rig-fields-pending').value},
 /** Retarget (#114): the editor's map and flags, Apply (through the panel's own pre-check) and the listed lines shown. */
 retarget:{map:()=>live.retargetPanel?.map()??null,setMap:(map:PoseMap)=>live.retargetPanel?.setMap(map),include:(chain:string,on:boolean)=>live.retargetPanel?.include(chain,on),pick:(chain:string,index:number,bone:string)=>live.retargetPanel?.pick(chain,index,bone),flags:()=>live.retargetPanel?.flags()??null,setFlags:(flags:Partial<RetargetFlags>)=>live.retargetPanel?.setFlags(flags),apply:()=>{const button=screenDom.getElementById('retarget-apply') as HTMLButtonElement|null;button?.click();},status:()=>el('retarget-status').textContent,lines:()=>live.retargetPanel?.shownLines()??[],refusals:()=>[...screenDom.querySelectorAll('#retarget-refusals code')].map(c=>c.textContent)},
 /** Keyed animation editor (#235): the single pending op list, dopesheet/inspector actions, preview state, Apply and Reset. */
 animation:{
  ops:()=>live.animationPanel?.ops()??[],
  unappliedOps:()=>live.animationPanel?.unappliedOps()??[],
  hasPreview:()=>live.animationPanel?.hasUnappliedPreview()??false,
  source:()=>live.animationPanel?.sourceInfo()??null,
  setSourceLoading:()=>live.animationPanel?.setSourceLoading(),
  setSource:(source:Parameters<AnimationInspectionPanel['loadSource']>[0],fallbackReason?:string|null)=>live.animationPanel?.loadSource(source,fallbackReason),
  gate:()=>live.animationPanel?.gateInfo()??null,
  tracks:()=>live.animationPanel?.tracksInfo()??[],
  selectedKey:()=>live.animationPanel?.selectedKeyInfo()??null,
  selectedKeys:()=>live.animationPanel?.selectedKeysInfo()??[],
  selectKey:(track:number,key:number)=>live.animationPanel?.selectKey(track,key)??false,
  selectKeys:(selections:ReadonlyArray<{track:number;key:number}>)=>live.animationPanel?.selectKeys(selections)??false,
  toggleKeySelection:(track:number,key:number)=>live.animationPanel?.toggleKeySelection(track,key)??false,
  deleteSelection:()=>live.animationPanel?.deleteSelection()??{ok:false,error:'ANIMATION_PANEL_UNAVAILABLE'},
  stagePoseMode:()=>live.animationPanel?.stagePoseMode()??'rotate',
  setStagePoseMode:(mode:'rotate'|'translate')=>live.animationPanel?.setStagePoseMode(mode),
  poseBone:(boneName:string,arg2:'rotate'|'translate'|number,arg3:number,arg4:number|'rotate'|'translate')=>{const mode=typeof arg2==='string'?arg2:(arg4 as 'rotate'|'translate');const clientX=typeof arg2==='number'?arg2:arg3;const clientY=typeof arg2==='number'?arg3:(arg4 as number);return live.animationPanel?.poseBoneOnStage(boneName,mode,clientX,clientY)??{ok:false,error:'ANIMATION_PANEL_UNAVAILABLE'};},
  overlaid:()=>live.animationPanel?.overlaidInspection()??null,
  boneWorld:(boneName:string)=>live.animationPanel?.boneWorldMatrix(boneName)??null,
  setKeyTime:(track:number,key:number,t:number)=>live.animationPanel?.setKeyTime(track,key,t)??{ok:false,error:'ANIMATION_PANEL_UNAVAILABLE'},
  setKeyValue:(track:number,key:number,channel:number|undefined,value:number|readonly number[])=>live.animationPanel?.setKeyValue(track,key,channel,value)??{ok:false,error:'ANIMATION_PANEL_UNAVAILABLE'},
  setKeyCurve:(track:number,key:number,curve:readonly number[]|'stepped'|null)=>live.animationPanel?.setKeyCurve(track,key,curve)??{ok:false,error:'ANIMATION_PANEL_UNAVAILABLE'},
  setKeyEase:(track:number,key:number,ease:string|null)=>live.animationPanel?.setKeyEase(track,key,ease)??{ok:false,error:'ANIMATION_PANEL_UNAVAILABLE'},
  insertKey:(track:number,t:number,value?:readonly number[])=>live.animationPanel?.insertKey(track,t,value)??{ok:false,error:'ANIMATION_PANEL_UNAVAILABLE'},
  deleteKey:(track:number,key:number)=>live.animationPanel?.deleteKey(track,key)??{ok:false,error:'ANIMATION_PANEL_UNAVAILABLE'},
  moveSelection:(selections:ReadonlyArray<{track:number;key:number}>,deltaTime:number)=>live.animationPanel?.moveSelection(selections,deltaTime)??{ok:false,error:'ANIMATION_PANEL_UNAVAILABLE'},
  undoOp:()=>live.animationPanel?.undoOp()??false,
  clearPending:()=>live.animationPanel?.clearPending(),
  zoom:()=>live.animationPanel?.zoomLevel()??1,
  setZoom:(z:number)=>live.animationPanel?.setZoom(z),
  apply:()=>stageApplyAnimation(stageJobs(),live.animationPanel?.ops()??[]),
  reset:()=>stageResetAnimation(stageJobs()),
  status:()=>screenDom.querySelector('[data-animation-editor-status]')?.textContent??'',
 },
 };
 return {panelRebuilds,editor,runReadings,readingsContext,loadRequirements,runRequirements,checkBones,
  applyBones,applyCuts,applyCloth,resetClothBuild,resetCutsBuild,resetBonesBuild,applyRigFields,
  resetRigFieldsBuild,resetPhysicsBuild,applyIdle,resetIdleBuild};
}
