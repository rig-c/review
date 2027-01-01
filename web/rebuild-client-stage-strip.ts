/** Load and discard temporary density-strip rows over the stage. */
import {type MeshEntry,triangleAgreement} from '../src/mesh-entry.ts';
import {type ScopedJobUiSink,directJobUiSink} from './rebuild-client-job-ui.ts';
import {
 type StageJobScreen, stageBuildErrorText, type StagePending, type StageChange,
} from './rebuild-client-stage.ts';

export async function stageStripBack(screen:StageJobScreen,ui?:ScopedJobUiSink):Promise<void> {
 const {state,buildLetter}=screen,pending=state.stripPending;
 if(!pending||screen.busy())return;
 screen.setScopedBusy(true,ui);
 try{
  const {url,prefix,hash}=pending.back;
  await screen.swap({url,prefix,hash},screen.world());
  state.appliedOnStage=pending.back.applied;state.stageCheck=pending.back.check;state.stripPending=null;
  const write=()=>{screen.writeDraft();screen.mesh()?.counts([]);};
  if(ui)ui.render(write);
  else if(screen.selected())write();
  screen.redrawStripBack();
  screen.reportStrip(buildLetter===undefined
   ?`Back: the stage shows ${state.appliedOnStage?`the last applied record (model ${hash.slice(0,12)}…)`:`the inspected build (model ${hash.slice(0,12)}…)`}.`
   :`Back: Build ${buildLetter} shows ${state.appliedOnStage?'the last applied record':'the inspected build'}.`,false,ui);
 }catch(error){screen.reportStrip(`DENSITY_STRIP_BACK_FAILED: ${stageBuildErrorText(error)}`,true,ui);}
 finally{
  screen.setScopedBusy(false,ui);
  (ui??directJobUiSink).render(()=>screen.renderStrip());
 }
}

export async function stageLoadStripRow(screen:StageJobScreen,index:number):Promise<{line:string;ok:boolean}|{error:string}> {
 const {state,stripLoad:options}=screen;
 const view=state.stripView;
 const row=view&&Number.isInteger(index)&&index>=0&&index<view.rows.length&&Object.hasOwn(view.rows,index)
  ?view.rows[index]:undefined;
 if(!view||!row)return {error:'DENSITY_STRIP_NOT_FOUND'};
 if(!row.modelUrl||!row.modelHash){
  const text=`DENSITY_STRIP_ROW_NOT_LOADABLE: ${row.value} — ${row.applied?'applied already':row.verdict}`;
  screen.reportStrip(text,true);
  return {error:text};
 }
 if(screen.busy()||options.densityBusy())return {error:'REBUILD_BUSY'};
 const back=state.stripPending?.back??{
  url:state.stageSource?.url??state.inspectedModel!.url,
  prefix:state.stageSource?.prefix??state.inspectedModel!.prefix,
  hash:state.stageSource?.hash??state.inspectedModel!.sha256,
  applied:state.appliedOnStage,
  check:state.stageCheck,
 };
 screen.setBusy(true);
 try{
  const target=screen.target({id:row.id,url:row.modelUrl,hash:row.modelHash},view.id);
  await screen.swap(target,screen.world());
  const pending:StagePending={index,id:view.id,candidate:row.id,back};
  state.stripPending=pending;
  // Pending, not applied: no record, no undo entry; the feedback context names no applied state while it is on the stage.
  state.appliedOnStage=null;state.stageCheck=null;
  if(screen.selected()){
   screen.writeDraft();
   screen.mesh()?.setEntry(row.entry as MeshEntry);
  }else screen.inactive?.([]);
  options.draw();
  const counts=row.counts?{vertices:row.counts.vertices,triangles:row.counts.triangles,hull:0}:null;
  const agree=triangleAgreement(counts?{part:view.part,before:counts,after:counts}:null,row.modelTriangles,options.triangles(view.part));
  if(screen.selected())screen.mesh()?.counts([
   {label:'PENDING',text:options.pendingCount(view,row)},
   {label:agree.ok?'AGREE':'DIFFER',text:agree.line,error:!agree.ok},
  ]);
  screen.reportStrip(options.pendingStatus(view,row,index,agree.line),!agree.ok);
  return {line:agree.line,ok:agree.ok};
 }catch(error){
  const text=`DENSITY_STRIP_LOAD_FAILED: ${stageBuildErrorText(error)}`;
  screen.reportStrip(text,true);
  return {error:text};
 }finally{
  screen.setBusy(false);
  screen.renderStrip();
 }
}

export function stripPendingAfter<P>(pending:P|null,change:StageChange<P>):P|null {
 if(change.kind==='load')return change.row;
 if(change.kind==='refused')return pending;
 return null;
}

/** #183: after every landed Apply, Reset or Undo the pending row and Back go (`stripPendingAfter`); the strip re-reads (a row Applied is marked). */
export function stageChanged<P>(stage:{stripPending:P|null},change:StageChange<P>,refresh:()=>Promise<void>):void {
 const next=stripPendingAfter(stage.stripPending,change);
 if(next===stage.stripPending)return;
 stage.stripPending=next;
 void refresh();
}
