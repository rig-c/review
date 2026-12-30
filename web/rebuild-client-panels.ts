/** Bind editor panels to patch jobs and the mesh folds reading. */
import type {AppliedPatchPanel} from '../src/applied-blocks.ts';
import type {ConfigPatch,PatchOp} from '../src/config-patch.ts';
import {IDLE_READOUT_BARS} from '../src/idle-tracks.ts';
import {readoutRows,type InspectedCheckView} from '../src/physics-tuning.ts';
import {type ReadingsRequest,worstLine} from '../src/readings.ts';
import {RIG_FIELDS_READOUT_BARS,assertRigFieldOps} from '../src/rig-fields.ts';
import type {BonesPanel} from './bones-panel.ts';
import type {ClothPanel} from './cloth-panel.ts';
import type {CutsPanel} from './cuts-panel.ts';
import type {StageWorld} from './environment-world.ts';
import type {IdlePanel} from './idle-panel.ts';
import type {MeshPanel} from './mesh-panel.ts';
import type {PhysicsPanel} from './physics-panel.ts';
import type {ReadingsJobView,ReadingsRefusal} from './readings-panel.ts';
import {type ScopedJobUiSink,directJobUiSink} from './rebuild-client-job-ui.ts';
import {makePatch} from './rebuild-client-requests.ts';
import {patchOutcomeLine} from './rebuild-client-results.ts';
import type {PatchJobView,RebuildRefusal,RebuildStatusView} from './rebuild-client-types.ts';
import type {RigFieldsPanel} from './rig-fields-panel.ts';

/** The folds reading (#108) has one summary line per inspected/scratch build. */
export function bindMeshFolds(ui:ScopedJobUiSink,animation:()=>string,
 read:(request:Pick<ReadingsRequest,'readings'>)=>Promise<ReadingsJobView|ReadingsRefusal|null>,panel:()=>MeshPanel|null,
):()=>Promise<string[]> {
 const clear=()=>panel()?.status('',false);
 const outcome=(text:string,error:boolean)=>ui.outcome('mesh',()=>panel()?.status(text,error),clear);
 return async()=>{
  const name=animation();
  ui.clearOutcome('mesh');
  ui.transient('mesh',()=>panel()?.status(`Running the folds reading of ${name}…`,false),clear);
  const job=await read({readings:[{kind:'folds'}]});
  if(!job||!('runs' in job)){
   const text=job&&'error' in job&&job.error?job.error:'READINGS_UNAVAILABLE: no reading ran';
   outcome(text,true);
   return [text];
  }
  const lines=job.runs.map(run=>{
   const result=run.results[0];
   return result?worstLine(run.build,result):`${run.build} · folds: not run`;
  });
  if(job.runs.length<2)lines.push('scratch · folds: no scratch build yet (Apply builds one)');
  outcome(lines.join(' | '),job.runs.some(run=>run.results.some(result=>result.status!=='read')));
  return lines;
 };
}

type PanelRebuildKey = AppliedPatchPanel | 'mesh';

type IdleKeys = 'ctl' | 'direct' | null;

type PanelReadout = ReturnType<typeof readoutRows>;

type PatchResult = PatchJobView | RebuildRefusal;

interface PanelRebuildEditors {
 bones:()=>BonesPanel|null;
 cloth:()=>ClothPanel|null;
 cuts:()=>CutsPanel|null;
 idle:()=>IdlePanel|null;
 mesh:()=>MeshPanel|null;
 physics:()=>PhysicsPanel|null;
 'rig-fields':()=>RigFieldsPanel|null;
}

interface PanelRebuildScreen<S> {
 origin:()=>S;
 sink:(origin:S)=>ScopedJobUiSink;
 status:(origin:S)=>RebuildStatusView|null;
 loadStatus:(origin:S)=>Promise<RebuildStatusView|null>;
 stageWorld:()=>StageWorld;
 canReset:(origin:S,key:PanelRebuildKey)=>boolean;
 apply:(origin:S,patch:ConfigPatch,world:StageWorld,ui:ScopedJobUiSink)=>Promise<PatchResult>;
 reset:(origin:S,world:StageWorld,ui:ScopedJobUiSink)=>Promise<void>;
 before:(origin:S)=>Parameters<typeof readoutRows>[0];
 inspected:(origin:S)=>InspectedCheckView|null;
 follow:(origin:S,show:()=>void,ui:ScopedJobUiSink)=>Promise<void>;
 redraw:()=>void;
 progress:(origin:S,key:AppliedPatchPanel,patch:ConfigPatch,status:RebuildStatusView|null,keys:IdleKeys)=>string;
}

const panelEmpty:Record<AppliedPatchPanel,string>={
 bones:'BONES_NOTHING_PENDING: no pending ops',
 cloth:'CLOTH_NOTHING_PENDING: no pending ops',
 cuts:'CUTS_NOTHING_PENDING: no pending ops',
 idle:'IDLE_NOTHING_PENDING: no pending ops',
 physics:'PHYSICS_NOTHING_PENDING: no pending ops',
 'rig-fields':'RIG_FIELDS_NOTHING_PENDING: no pending ops',
};

const panelReset:Partial<Record<PanelRebuildKey,string>>={
 idle:'Reset: the inspected build is on the stage; no pending ops; the preview is cleared.',
 mesh:'Reset: the inspected build is on the stage; the pending entry is the config\'s.',
 'rig-fields':'Reset: the inspected build is on the stage; no pending ops; the dial is at 0.',
};

export function preparePanelPatch(status:RebuildStatusView|null,ops:PatchOp[],empty:string,
 panel:{status(text:string,error:boolean):void},args?:string[]):ConfigPatch|null {
 const patch=status&&ops.length?makePatch(status,ops,{cmd:'rig',args}):null;
 if(!patch)panel.status(!ops.length?empty:status?.reason??'REBUILD_STATUS_UNAVAILABLE',true);
 return patch;
}

/** BEFORE for the inspected build is its stored background check (#108, HQ ruling); re-read while it still runs. */
function followApplyReadout(
 before:Parameters<typeof readoutRows>[0],result:PatchJobView,inspected:()=>InspectedCheckView|null,
 show:(rows:ReturnType<typeof readoutRows>)=>void,follow:(refresh:()=>void)=>Promise<void>,
 bars?:readonly string[],
):void {
 const after={lines:[...result.lines],check:result.check};
 let last:InspectedCheckView|null|undefined;
 const refresh=()=>{
  const check=before?null:inspected();
  if(check===last)return;
  last=check;
  show(readoutRows(before,check,after,bars));
 };
 refresh();
 if(!before)void follow(refresh).then(refresh);
}

/** Captures the origin for each job while resolving the mounted editor at the time of the write. */
export function bindPanelRebuilds<S>(editors:PanelRebuildEditors,screen:PanelRebuildScreen<S>) {
 const readoutOwners=new WeakMap<ScopedJobUiSink,Map<PanelRebuildKey,symbol>>();

 function beginPanelRebuild<K extends PanelRebuildKey>(key:K) {
  const origin=screen.origin(),ui=screen.sink(origin),editor=editors[key];
  const clear=()=>editor()?.status('',false);
  const readoutKey=`${key}-readout`,owner=Symbol();
  ui.clearOutcome('message');
  ui.clearOutcome(key);
  const panel=editor();
  if(ui!==directJobUiSink&&panel&&'readout' in panel){
   // A prior Apply can still be following the inspected check on this side.
   ui.clearOutcome(readoutKey);
   let owners=readoutOwners.get(ui);
   if(!owners)readoutOwners.set(ui,owners=new Map());
   owners.set(key,owner);
  }
  const writeReadout=(rows:PanelReadout)=>{
   const mounted=editor();
   if(mounted&&'readout' in mounted)mounted.readout(rows);
  };
  return {
   key,origin,ui,
   busy:(value:boolean)=>ui.projectBusy(key,value,busy=>editor()?.busy(busy)),
   progress:(text:()=>string)=>ui.transient(key,()=>editor()?.status(text(),false),clear),
   status:(text:string,error:boolean)=>ui.outcome(key,()=>editor()?.status(text,error),clear),
   readout:(rows:PanelReadout)=>{
    if(ui===directJobUiSink||readoutOwners.get(ui)?.get(key)===owner)
     ui.outcome(readoutKey,()=>writeReadout(rows),()=>writeReadout([]));
   },
  };
 }

 type ApplyJob=ReturnType<typeof beginPanelRebuild<AppliedPatchPanel>>;
 function readsCheck(key:AppliedPatchPanel):boolean {
  return key==='physics'||key==='idle'||key==='rig-fields';
 }

 async function applyPanelPatch(job:ApplyJob,patch:ConfigPatch,status:RebuildStatusView|null,keys:IdleKeys,run:()=>Promise<PatchResult>):Promise<PatchResult> {
  const {key,origin,ui}=job;
  const before=readsCheck(key)?screen.before(origin):null;
  job.busy(true);
  job.progress(()=>screen.progress(origin,key,patch,status,keys));
  try{
   const result=await run();
   const {text,error}=patchOutcomeLine(result);
   job.status(text,error);
   if('id' in result&&result.status==='built'){
    if(key==='bones'||key==='physics'||key==='rig-fields')
     ui.render(()=>editors[key]()?.applied(result.request.patch.ops));
    if(key==='bones'||key==='cuts'||key==='cloth')ui.render(screen.redraw);
    if(readsCheck(key)){
     const bars=key==='idle'?IDLE_READOUT_BARS:key==='rig-fields'?RIG_FIELDS_READOUT_BARS:undefined;
     followApplyReadout(before,result,()=>screen.inspected(origin),job.readout,show=>screen.follow(origin,show,ui),bars);
    }
   }
   return result;
  }finally{job.busy(false);}
 }

 async function apply(key:AppliedPatchPanel,ops:PatchOp[],keys:IdleKeys=null):Promise<PatchResult|null> {
  const job=beginPanelRebuild(key),{origin,ui}=job;
  const status=screen.status(origin)??await screen.loadStatus(origin);
  if(key==='rig-fields'){
   try{assertRigFieldOps(ops);}catch(error){
    job.status(error instanceof Error?error.message:String(error),true);
    return null;
   }
  }
  const patch=preparePanelPatch(status,ops,panelEmpty[key],job,keys?['--idle-keys',keys]:undefined);
  if(!patch)return null;
  if(key==='physics')ui.render(()=>editors.physics()?.clearPreview());
  const world=readsCheck(key)?screen.stageWorld():null;
  return applyPanelPatch(job,patch,status,keys,()=>screen.apply(origin,patch,world??screen.stageWorld(),ui));
 }

 async function resetPanelBuild(key:PanelRebuildKey):Promise<void> {
  const job=beginPanelRebuild(key),{origin,ui}=job;
  ui.render(()=>{
   const panel=editors[key]();
   if(!panel)return;
   if('setDial' in panel)panel.setDial(0);
   if('clear' in panel)panel.clear();
   if('shown' in panel)panel.shown(null);
   else if('applied' in panel)panel.applied(null);
   if('counts' in panel)panel.counts([]);
   if('readout' in panel)panel.readout([]);
  });
  if(screen.canReset(origin,key)){
   job.busy(true);
   try{await screen.reset(origin,screen.stageWorld(),ui);}finally{job.busy(false);}
  }
  job.status(panelReset[key]??'Reset: the inspected build is on the stage; no pending ops.',false);
 }

 return {beginPanelRebuild,applyPanelPatch,apply,reset:resetPanelBuild};
}
