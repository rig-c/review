/** Render applied history, undo controls and each panel’s applied state. */
import {
 type RestoredPanelOutcome, appliedBuildOwner, appliedPanelOps, reconcilePanelStatuses,
 type RebuildPanelKind, staleReadouts,
} from '../src/applied-blocks.ts';
import {type CheckSummary,APPLIED_ANIMATION_SCHEMA} from '../src/applied-context.ts';
import {meshApplyOutcome} from '../src/mesh-entry.ts';
import type {AnimationInspectionPanel} from './animation-inspection.ts';
import type {BonesPanel} from './bones-panel.ts';
import type {ChestEditor} from './chest-editor.ts';
import type {ClothPanel} from './cloth-panel.ts';
import type {CutsPanel} from './cuts-panel.ts';
import {setSourceText,sourceTextContent} from './i18n.ts';
import type {IdlePanel} from './idle-panel.ts';
import type {MeshEditor} from './mesh-editor.ts';
import type {MeshPanel} from './mesh-panel.ts';
import type {PhysicsPanel} from './physics-panel.ts';
import {
 type parseApplied, recordFor, outcomeLine, deltaOutcomeLine, retargetOutcomeLine,
 animationOutcomeLine, patchOutcomeLine,
} from './rebuild-client-results.ts';
import type {
 AppliedHistoryView, AnyJobView, RebuildJobView, DeltaJobView, PatchJobView, RetargetJobView,
 AnimationJobView,
} from './rebuild-client-types.ts';
import type {RetargetPanel} from './retarget-panel.ts';
import type {RigFieldsPanel} from './rig-fields-panel.ts';

export function appliedCheckState(check:CheckSummary|null|undefined):'passed'|'failed'|'unavailable' {
 if(check?.pass==null)return 'unavailable';
 return check.pass&&check.exitCode===0?'passed':'failed';
}

/** Write English source text so the DOM locale machinery can translate and switch languages in place. */
export function renderHistoryCheck(node:HTMLElement, record:AppliedHistoryView['records'][number]):void {
 const state=appliedCheckState(record.check);
 node.dataset.checkVerdict=state;
 const label=state==='passed'?'Producer check passed':state==='failed'?'Producer check failed':'Producer check unavailable';
 const failedBars=record.failedBarLines;
 const details=state==='failed'&&failedBars?.length?failedBars
  :state!=='passed'&&record.check?.line?[record.check.line]:[];
 setSourceText(node,[label,...details].join(' · '));
}

/** #166: one record's line in the list: its place, what it applied, the op and the model; the stage's last is marked. */
export function historyRow(history:AppliedHistoryView,index:number):string {
 const r=history.records[index]!,last=index===history.records.length-1;
 return `${index+1}. ${r.kind} (${r.op}) · ${r.what} · model ${r.modelHash.slice(0,12)}…${last?' · on the stage':r.kept?'':' · build evicted, an undo to it re-runs its step'}`;
}

export function renderAppliedHistory(list:HTMLElement,history:AppliedHistoryView|null,stageId:string|null):void {
 const previousLast=(list.lastElementChild as HTMLElement|null)?.dataset.buildId;
 const {scrollLeft,scrollTop}=list;
 list.replaceChildren(...(history?.records??[]).map((record,index)=>{
  const row=list.ownerDocument.createElement('li');
  const verdict=list.ownerDocument.createElement('span');
  row.dataset.buildId=record.id;
  row.classList.toggle('on-stage',index===history!.records.length-1&&stageId===record.id);
  renderHistoryCheck(verdict,record);
  row.append(verdict,` · ${historyRow(history!,index)}`);
  return row;
 }));
 if(previousLast===history?.records.at(-1)?.id){
  list.scrollLeft=scrollLeft;
  list.scrollTop=scrollTop;
 }else{
  // Single review stacks rows vertically. Compare lays them out horizontally.
  const first=list.firstElementChild?.getBoundingClientRect();
  const last=list.lastElementChild?.getBoundingClientRect();
  list.scrollLeft=first&&last?last.left-first.left:0;
  list.scrollTop=first&&last?last.top-first.top:0;
 }
}

/** #166: the Undo control's label and whether it can run: the depth, and what the stage returns to. */
export function undoControl(history:AppliedHistoryView|null,stageId:string|null,busy:boolean):{label:string;enabled:boolean;title:string} {
 const depth=history?.depth??0,top=history?.records.at(-1)??null;
 const label=`Undo last Apply (${depth} deep)`;
 if(!top)return {label,enabled:false,title:'No Apply is on the stage'};
 if(stageId!==top.id)return {label,enabled:false,title:'The stage does not show the last Apply (Reset shows the inspected build); undo acts on the last Apply only'};
 const back=depth>1?`record ${depth-1} (model ${history!.records[depth-2]!.modelHash.slice(0,12)}…)`:'the inspected build';
 return {label,enabled:!busy,title:`Return the stage to ${back}; the package is unchanged`};
}

export function appliedStatus(node:HTMLElement,text:string,error=false):void {
 node.textContent=text;
 node.classList.toggle('error',error);
}

export function renderApplied(
 renderBlocks:()=>void,
 readStage:()=>{appliedHistory:AppliedHistoryView|null;appliedOnStage:ReturnType<typeof parseApplied>},
 blocked:()=>boolean,
 el:<T extends HTMLElement=HTMLElement>(id:string)=>T,
 doc:Pick<Document,'getElementById'>=document,
):void {
 renderBlocks();
 const section=doc.getElementById('applied-records');if(!section)return;
 const stage=readStage(),h=stage.appliedHistory;
 section.hidden=!h||h.depth===0;
 renderAppliedHistory(el('applied-list'),h,stage.appliedOnStage?.buildId??null);
 const control=undoControl(h,stage.appliedOnStage?.buildId??null,blocked()),undo=el<HTMLButtonElement>('applied-undo');
 undo.textContent=control.label;undo.disabled=!control.enabled;undo.title=control.title;
}

/** #250: the owning panel and status outcome line for a built job (used when Undo restores a previous Apply onto the stage). */
export function restoredOutcomeForJob(job:AnyJobView):(RestoredPanelOutcome&{error:boolean})|null {
 if(job.status!=='built'||!job.build)return null;
 const owner=appliedBuildOwner(recordFor(job));
 if(!owner)return null;
 const outcome=
  owner.panel==='chest'?outcomeLine(job as RebuildJobView)
  :owner.panel==='mesh-edit'?deltaOutcomeLine(job as DeltaJobView)
  :owner.panel==='mesh'?meshApplyOutcome(job as PatchJobView)
  :owner.panel==='retarget'?retargetOutcomeLine(job as RetargetJobView)
  :owner.panel==='animation'?animationOutcomeLine(job as AnimationJobView)
  :patchOutcomeLine(job as PatchJobView);
 return {panel:owner.panel,...(owner.part?{part:owner.part}:{}),text:outcome.text,error:outcome.error};
}

type AppliedPanelStage={
 readonly appliedOnStage:ReturnType<typeof parseApplied>;
 readoutStage:ReturnType<typeof parseApplied>;
 readonly stripPending:unknown;
};

type AppliedPanels={
 chestEditor?:Pick<ChestEditor,'noticeText'|'notify'>|null;
 meshEditor?:Pick<MeshEditor,'statusNote'|'setStatusNote'>|null;
 meshPanel?:Pick<MeshPanel,'status'|'counts'|'readout'>|null;
 bonesPanel?:Pick<BonesPanel,'applied'|'status'>|null;
 rigFieldsPanel?:Pick<RigFieldsPanel,'applied'|'status'|'readout'>|null;
 cutsPanel?:Pick<CutsPanel,'applied'|'status'|'shown'>|null;
 clothPanel?:Pick<ClothPanel,'applied'|'status'|'shown'>|null;
 physicsPanel?:Pick<PhysicsPanel,'applied'|'status'|'readout'>|null;
 idlePanel?:Pick<IdlePanel,'applied'|'status'|'readout'>|null;
 retargetPanel?:Pick<RetargetPanel,'status'|'result'>|null;
 animationPanel?:Pick<AnimationInspectionPanel,'reconcileStageApplied'>|null;
};

/** #172 / #250: every panel marks as applied only what the stage's applied record holds for that panel, and clears stale applied-outcome status text on non-owning panels (restoring it on Undo). */
export function renderAppliedBlocks(
 stage:AppliedPanelStage,
 panels:AppliedPanels,
 renderDropNotices:()=>void,
 restoredJob:AnyJobView|null=null,
 doc:Pick<Document,'getElementById'|'querySelector'>=document,
):void {
 const {chestEditor,meshEditor,meshPanel,bonesPanel,rigFieldsPanel,cutsPanel,clothPanel,physicsPanel,idlePanel,retargetPanel,animationPanel}=panels;
 const on=appliedPanelOps(stage.appliedOnStage);
 cutsPanel?.applied(on.cuts);clothPanel?.applied(on.cloth);
 physicsPanel?.applied(on.physics);bonesPanel?.applied(on.bones);
 const applied=stage.appliedOnStage;
 idlePanel?.applied(on.idle,appliedCheckState(applied&&'check' in applied?applied.check:null));
 rigFieldsPanel?.applied(on['rig-fields']);
 const restored=restoredJob?restoredOutcomeForJob(restoredJob):null;
 animationPanel?.reconcileStageApplied(
  stage.appliedOnStage?.schema===APPLIED_ANIMATION_SCHEMA?stage.appliedOnStage:null,
  restored?.panel==='animation'?{text:restored.text,error:restored.error}:null,
 );
 const statusText=(id:string)=>sourceTextContent(doc.getElementById(id));
 const reconciled=reconcilePanelStatuses(
  {
   chest:chestEditor?.noticeText()??'',
   'mesh-edit':meshEditor?.statusNote()??'',
   mesh:statusText('mesh-status'),
   bones:statusText('bones-status'),
   'rig-fields':statusText('rig-fields-status'),
   cuts:statusText('cuts-status'),
   cloth:statusText('cloth-status'),
   physics:statusText('physics-apply-status'),
   idle:statusText('idle-apply-status'),
   retarget:statusText('retarget-status'),
   animation:sourceTextContent(doc.querySelector('[data-animation-editor-status]')),
  },
  stage.appliedOnStage,
  restored,
 );
 const owner=appliedBuildOwner(stage.appliedOnStage);
 if(owner?.panel!=='chest'){
  if(reconciled.chest!==(chestEditor?.noticeText()??''))chestEditor?.notify(null,false,[]);
 }else if(restored?.panel==='chest'){
  chestEditor?.notify(restored.text,restored.error,[]);
 }
 if(owner?.panel!=='mesh-edit'){
  if(reconciled['mesh-edit']!==(meshEditor?.statusNote()??''))meshEditor?.setStatusNote('',false);
 }else if(restored?.panel==='mesh-edit'){
  meshEditor?.setStatusNote(restored.text,restored.error);
 }
 const syncPanelStatus=(panel:RebuildPanelKind,id:string,set:(t:string,e:boolean)=>void,clearExtra?:()=>void)=>{
  const cur=statusText(id),next=reconciled[panel];
  if(owner?.panel!==panel){
   if(next!==cur){set('',false);clearExtra?.();}
  }else if(restored?.panel===panel){
   set(restored.text,restored.error);
  }
 };
 syncPanelStatus('mesh','mesh-status',(t,e)=>meshPanel?.status(t,e),()=>{if(!stage.stripPending){meshPanel?.counts([]);meshPanel?.readout([]);}});
 syncPanelStatus('bones','bones-status',(t,e)=>bonesPanel?.status(t,e));
 syncPanelStatus('rig-fields','rig-fields-status',(t,e)=>rigFieldsPanel?.status(t,e),()=>rigFieldsPanel?.readout([]));
 syncPanelStatus('cuts','cuts-status',(t,e)=>cutsPanel?.status(t,e));
 syncPanelStatus('cloth','cloth-status',(t,e)=>clothPanel?.status(t,e));
 syncPanelStatus('physics','physics-apply-status',(t,e)=>physicsPanel?.status(t,e),()=>physicsPanel?.readout([]));
 syncPanelStatus('idle','idle-apply-status',(t,e)=>idlePanel?.status(t,e),()=>idlePanel?.readout([]));
 syncPanelStatus('retarget','retarget-status',(t,e)=>retargetPanel?.status(t,e),()=>retargetPanel?.result(null));
 if(restored?.panel==='retarget'&&restoredJob&&(restoredJob as RetargetJobView).kind==='retarget'){
  retargetPanel?.result(restoredJob as RetargetJobView);
 }
 renderDropNotices();
 // #186: when the stage record changes, a Cuts / Cloth readout the new record is not that block's names an older build.
 for(const block of staleReadouts(stage.readoutStage,stage.appliedOnStage))(block==='cuts'?cutsPanel:clothPanel)?.shown(null);
 stage.readoutStage=stage.appliedOnStage;
}
