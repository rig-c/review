import {bindDensityStripJobs} from './density-strip-panel.ts';
import type {StageWorld} from './environment-world.ts';
import type {PairSide} from './pair-transport.ts';
import {bindMeshFolds,directJobUiSink,makePatch,stageLoadStripRow,stageStripBack,
 type ConfigPatch,type PatchJobView,type RebuildRefusal,type StageJobScreen} from './rebuild-client.ts';
import type {RigScreenPorts} from './rig-screen-ports.ts';
import {assertMeshPatch,countsText,meshApplyOutcome,meshPatchOps,triangleAgreement,type MeshEntry} from '../src/mesh-entry.ts';
import {readoutRows,type InspectedCheckView} from '../src/physics-tuning.ts';

type MeshPorts=Pick<RigScreenPorts,
 'paired'|'pairSinks'|'pairSidePrefix'|'pairFolds'|'editSide'|'sideBuilds'|'readSideJobState'|'loadPairRebuildStatus'|
 'meshPanel'|'densityStrip'|'densityBusy'|'stripPending'|'stripView'|'rebuildBusy'|'readOnly'|'animation'|
 'stageWorld'|'stageCheck'|'rebuildStatus'|'appliedOnStage'|'stageModelHash'|'message'|'api'|'errorText'|'el'|'input'|'screenDom'>;

interface MeshActions {
 rigStageJobs:StageJobScreen;
 stageJobs:(side?:PairSide)=>StageJobScreen;
 applyPatch:(patch:ConfigPatch,world:StageWorld)=>Promise<PatchJobView|RebuildRefusal>;
 inspectedCheckView:()=>InspectedCheckView|null;
 followInspectedCheck:(show:()=>void)=>Promise<void>;
 runReadings:Parameters<typeof bindMeshFolds>[2];
 resetMeshBuild:()=>Promise<void>;
 renderDropNotices:()=>void;
}

/** Keep the pending mesh patch and density strip local to this mount. */
export function bindStageJobsMesh(live:MeshPorts,actions:MeshActions){
 const {paired,pairSinks,pairSidePrefix,stageWorld,api,message,errorText,el,input,screenDom}=live;
 const {rigStageJobs,stageJobs,applyPatch,inspectedCheckView,followInspectedCheck,runReadings,resetMeshBuild,renderDropNotices}=actions;
 const {state:rigStageJobState,loadStatus:loadRebuildStatus,stripLoad}=rigStageJobs;

/**
 * Mesh Apply (#106): the pending `meshes.<part>` entry becomes one config patch — `replace /meshes/<part>` and nothing
 * else (bar 3) — run by `remesh --part <part>` through the patch runner (compile, check). On a build the revision
 * reloads with the mesh edges on, and the panel shows remesh.json's counts, the revision model's and the overlay's
 * triangle counts (bar 1) and TEXTURE_STRETCH before and after. A refusal leaves the stage and the pending entry as
 * they were and shows the producer's line verbatim (bar 2).
 */
let lastMeshPatch:ConfigPatch|null=null;
async function applyMesh(part:string,entry:MeshEntry):Promise<PatchJobView|RebuildRefusal|null> {
 const origin=paired?live.editSide:null,ui=origin?pairSinks[origin]:directJobUiSink;
 const projectBusy=(value:boolean)=>ui.projectBusy('mesh',value,next=>live.meshPanel?.busy(next));
 const status=live.rebuildStatus??await loadRebuildStatus();
 if(origin&&live.editSide!==origin)return null;
 const problems=live.meshPanel?.precheck()??[];
 if(problems.length){live.meshPanel?.status(`${problems[0]} (review pre-check; nothing sent)`,true);return null;}
 const patch=status?makePatch(status,meshPatchOps(part,entry),{cmd:'remesh',args:['--part',part]}):null;
 if(!patch){live.meshPanel?.status(status?.reason??'REBUILD_STATUS_UNAVAILABLE',true);return null;}
 try{assertMeshPatch(patch,part);}catch(error){live.meshPanel?.status(errorText(error),true);return null;}
 lastMeshPatch=patch;
 const world=stageWorld(),before=live.stageCheck;
 projectBusy(true);live.meshPanel?.status(`Applying meshes.${part} with ${patch.producer.name} ${patch.producer.version}: remesh --mesh, compile, check…`,false);
 try{
  const result=await applyPatch(patch,world);
  const outcome=meshApplyOutcome(result as Parameters<typeof meshApplyOutcome>[0]);
  ui.outcome('mesh',()=>live.meshPanel?.status(outcome.text,outcome.error),()=>live.meshPanel?.status('',false));
  if(origin&&live.editSide!==origin)return result;
  if('id' in result&&result.status==='built'){
   // #173 / #183: the pending strip row (if any) was cleared by applyPatch's landing, as after every Apply.
   // The new triangulation is drawn: the mesh edges go on and the overlay captures the reloaded pose.
   stripLoad.draw();
   const counts=result.remesh??null,overlay=stripLoad.triangles(part),agree=triangleAgreement(counts,counts?.modelTriangles??null,overlay);
   live.meshPanel?.counts([
    ...(counts?[{label:'BEFORE',text:`${counts.part} ${countsText(counts.before)} (remesh.json)`},{label:'AFTER',text:`${counts.part} ${countsText(counts.after)} (remesh.json)`}]:[]),
    {label:agree.ok?'AGREE':'DIFFER',text:agree.line,error:!agree.ok},
   ]);
   const after={lines:[...result.lines],check:result.check};
   const show=()=>live.meshPanel?.readout(readoutRows(before,before?null:inspectedCheckView(),after,['TEXTURE_STRETCH']));
   show();if(!before)void followInspectedCheck(show);
  }
  return result;
 }finally{projectBusy(false);}
}
/**
 * #173 · Density strip. Build: one Mesh-panel patch per value (the pending entry with its density field at that value),
 * sent together to `POST /api/density-strip` and polled until every candidate settles. Load: a built row's revision on
 * the stage as pending — the applied record, the undo stack and the feedback context's applied state are left alone
 * (the context reads null while a pending row is on the stage: nothing applied is on it), and Undo is unavailable until
 * Back returns the stage to what it showed or an Apply lands (the Mesh panel's reuses the row's build; any Apply, Reset or Undo clears the pending row, #183). Close removes
 * the strip's scratch.
 */
const densityLine=(text:string,error=false)=>{live.densityStrip?.status(text,error);if(error)message(text,true);};
const renderStrip=()=>live.densityStrip?.show(live.stripView,live.stripPending&&live.stripView?.id===live.stripPending.id?live.stripPending.index:null,live.densityBusy||live.rebuildBusy||!!live.readOnly);
function bindStageDensityStrip(side?:PairSide){
 const state=()=>side?live.readSideJobState(side):rigStageJobState;
 const ui=side?pairSinks[side]:directJobUiSink;
 return bindDensityStripJobs({
 api,path:side?pairSidePrefix(side)+'/density-strip':'/api/density-strip',ui,view:()=>state().stripView,
 save:next=>{if(!side||side===live.editSide)live.stripView=next;else if(live.sideBuilds[side])live.sideBuilds[side]!.stripView=next;},
 render:renderStrip,busy:()=>live.densityBusy,setBusy:value=>{live.densityBusy=value;},pendingId:()=>state().stripPending?.id,
 back:()=>stageStripBack(stageJobs(side),ui),panel:()=>live.densityStrip,
 footer:text=>message(text,true),clearFooter:side?()=>message('Inspecting both rigs at the actual reference video time.'):undefined,readOnly:()=>live.readOnly,
 status:()=>state().rebuildStatus,loadStatus:()=>side?live.loadPairRebuildStatus(side):loadRebuildStatus(),mesh:()=>live.meshPanel,
 selected:side?()=>live.editSide===side:undefined,
 initial:(part,values)=>`Building a strip of ${values.length} on ${part}: ${values.join(', ')} — remesh, compile and remesh's own check per value…`,
 summary:(view,passing)=>`Strip of ${view.rows.length} on ${view.part} settled in ${((view.wallMs??0)/1000).toFixed(1)} s (at most ${view.concurrency} at once): ${passing} passing, ${view.rows.length-passing} refused or failing. Labels only — nothing is applied; Load puts a row on the stage as pending.`,
 });
}
function refreshDensityStrip(side?:PairSide){return (paired?pairDensityStrips[side??live.editSide]:rigDensityStrip).refresh();}
function buildDensityStrip(values:number[]){return (paired?pairDensityStrips[live.editSide]:rigDensityStrip).build(values);}
function closeDensityStrip(){return (paired?pairDensityStrips[live.editSide]:rigDensityStrip).close();}
const rigMeshFolds=bindMeshFolds(directJobUiSink,()=>live.animation||'(no animation)',runReadings,()=>live.meshPanel);
function meshFolds(){return (paired?live.pairFolds[live.editSide]:rigMeshFolds)();}

const rigDensityStrip=bindStageDensityStrip();
const pairDensityStrips={a:bindStageDensityStrip('a'),b:bindStageDensityStrip('b')};

 async function loadStripRow(index:number){
  const screen=stageJobs(),rows=screen.state.stripView?.rows;
  if(!rows||!Number.isSafeInteger(index)||index<0||index>=rows.length||!Object.hasOwn(rows,index))return {error:'DENSITY_STRIP_NOT_FOUND'};
  return stageLoadStripRow(screen,index);
 }
 const editor={
 part:()=>live.meshPanel?.part()??null,select:(part:string)=>{live.meshPanel?.select(part);renderDropNotices();},entry:()=>live.meshPanel?.entry()??null,configEntry:()=>live.meshPanel?.configEntry()??null,set:(path:string[],value:import('../src/config-patch.ts').JsonValue|undefined)=>live.meshPanel?.set(path,value),setEntry:(entry:MeshEntry)=>live.meshPanel?.setEntry(entry),
  regions:()=>live.meshPanel?.regions.list()??[],addRegion:(region:import('../src/mesh-entry.ts').MeshRegion)=>live.meshPanel?.regions.add(region),moveRegion:(region:number,vertex:number,to:[number,number])=>live.meshPanel?.regions.move(region,vertex,to),drawRegions:(on:boolean)=>live.meshPanel?.regions.draw(on),placing:()=>live.meshPanel?.regions.placing()??null,
  precheck:()=>live.meshPanel?.precheck()??[],apply:()=>{const part=live.meshPanel?.part(),entry=live.meshPanel?.entry();return part&&entry?applyMesh(part,entry):Promise.resolve(null);},reset:()=>resetMeshBuild(),folds:()=>meshFolds(),
  overlayTriangles:stripLoad.triangles,status:()=>el('mesh-status').textContent,counts:()=>[...screenDom.querySelectorAll('#mesh-counts code')].map(c=>c.textContent),readout:()=>[...screenDom.querySelectorAll('#mesh-readout code')].map(c=>c.textContent),pending:()=>input('mesh-pending').value,lastPatch:()=>lastMeshPatch?JSON.parse(JSON.stringify(lastMeshPatch)):null,
  /** #173: the density strip — build N values, the view, load a row as pending, back, close. */
  strip:{build:(values:number[])=>buildDensityStrip(values),view:()=>live.stripView?JSON.parse(JSON.stringify(live.stripView)):null,load:loadStripRow,back:()=>stageStripBack(stageJobs()),close:()=>closeDensityStrip(),pending:()=>live.stripPending?{index:live.stripPending.index,candidate:live.stripPending.candidate}:null,
   applied:()=>live.appliedOnStage?JSON.parse(JSON.stringify(live.appliedOnStage)):null,stageHash:()=>live.stageModelHash},
 };
 return {editor,applyMesh,densityLine,renderStrip,refreshDensityStrip,buildDensityStrip,closeDensityStrip,meshFolds};
}
