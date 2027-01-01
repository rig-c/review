import type {AnimationInspectionPanel} from './animation-inspection.ts';
import type {StageWorld} from './environment-world.ts';
import {bindSideBuilds,type PairContext} from './pair-side-builds.ts';
import type {PairSide} from './pair-transport.ts';
import {stageChanged as updateDensityPending,writeRebuildDraft,stageResetRebuild,type StageJobScreen,bindRequirementsCatalog,bindMeshFolds,type AppliedHistoryView,type RebuildStatusView} from './rebuild-client.ts';
import type {RequirementsPanel} from './requirements-panel.ts';

type SwapOrderedRig=(side:PairSide,url:string,prefix:string,hash:string,world?:StageWorld|null,clip?:string)=>Promise<void>;

/** Keep job outcomes and editor snapshots with their originating build as focus moves. */
export function bindPairScreenJobs(live:PairContext,swapOrderedRig:SwapOrderedRig){
 const {api,screenUrl,pairSidePrefix,pairSinks,handoffRefresh,rigStageJobState,rigStageJobs,
  showRebuildStatus,renderApplied,renderAppliedBlocks,appliedStatus,refreshDensityStrip,runReadings,
  stageWorld,useWorld,worldFor,checkAnimation}=live;
 const {screenDom,el,message,errorText,redrawOverlay}=live.stage;
const {captureSideBuild,restoreSideBuild}=bindSideBuilds(live);
const sideBuilds:Partial<Record<PairSide,ReturnType<typeof captureSideBuild>>>=Object.create(null);
const sideAnimation:Partial<Record<PairSide,ReturnType<AnimationInspectionPanel['exportSideState']>>>={};
const bindPairFolds=(side:PairSide)=>bindMeshFolds(pairSinks[side],()=>live.pairData!.animation,runReadings,()=>live.meshPanel);
const pairFolds={a:bindPairFolds('a'),b:bindPairFolds('b')};

const pairRequirementsCatalog:Partial<Record<PairSide,Parameters<RequirementsPanel['load']>[0]>>={};
const pairRequirements=Object.fromEntries((['a','b'] as const).map(side=>[side,
 bindRequirementsCatalog({root:screenDom,api,path:pairSidePrefix(side)+'/requirements',ui:pairSinks[side],panel:()=>live.requirementsPanel,
  save:catalog=>{pairRequirementsCatalog[side]=catalog;}})
])) as Record<PairSide,ReturnType<typeof bindRequirementsCatalog>>;
const pairHandoffs=Object.fromEntries((['a','b'] as const).map(side=>[side,handoffRefresh.bind({
 api,path:pairSidePrefix(side)+'/rebuild',ui:pairSinks[side],
 read:()=>readSideJobState(side).rebuildStatus,save:next=>{if(side===live.editSide)live.rebuildStatus=next;else if(sideBuilds[side])sideBuilds[side]!.rebuildStatus=next;},
})])) as Record<PairSide,ReturnType<typeof handoffRefresh.bind>>;

function readSideJobState(side:PairSide):StageJobScreen['state'] {
 if(side===live.editSide)return rigStageJobState;
 const saved=side==='a'||side==='b'?sideBuilds[side]:undefined;
 return saved!;
}
async function loadPairRebuildStatus(side:PairSide):Promise<RebuildStatusView|null> {
 if(live.disposed||(side!=='a'&&side!=='b'))return null;
 try {
  const status=await api<RebuildStatusView>(pairSidePrefix(side)+'/rebuild');
  if(live.disposed)return null;
  if(side===live.editSide){live.rebuildStatus=status;showRebuildStatus(status);}
  else if(sideBuilds[side])sideBuilds[side]!.rebuildStatus=status;
  return status;
 }catch(error){
  if(live.disposed)return null;
  if(side===live.editSide){
   live.rebuildStatus=null;
   const reason=`REBUILD_STATUS_UNAVAILABLE: ${errorText(error)}`;live.chestEditor?.notify(reason,true);live.animationPanel?.loadSource(null,reason);
  }else if(sideBuilds[side])sideBuilds[side]!.rebuildStatus=null;
  return null;
 }
}
const pairStageJobs=Object.fromEntries((['a','b'] as const).map(side=>{
 const ui=pairSinks[side];
 const selected=()=>live.editSide===side;
 const state=new Proxy({} as StageJobScreen['state'],{
  get:(_state,key)=>{
   const current=readSideJobState(side);
   return current&&Object.hasOwn(current,key)?Reflect.get(current,key):undefined;
  },
  set:(_state,key,value)=>{
   const current=readSideJobState(side);
   return !!current&&Object.hasOwn(current,key)&&Reflect.set(current,key,value);
  },
 });
 const setBusy=(value:boolean)=>{
  live.rebuildBusy=value;live.pairRebuildOwner=value?side:null;
  ui.projectBusy('rebuild',value,busy=>live.chestEditor?.rebuildState({busy,applied:!!live.appliedOnStage}));
  ui.render(renderApplied);live.comments?.refresh();
  if(!value)void refreshPairApplied(side);
 };
 const screen:StageJobScreen={
  ...rigStageJobs,state,path:pairSidePrefix(side)+'/rebuild',draft:undefined,selected,buildLetter:side==='a'?'A':'B',
  loadStatus:()=>loadPairRebuildStatus(side),setBusy,setScopedBusy:setBusy,
  world:()=>selected()?stageWorld():null,schedule:()=>selected()&&useWorld()?worldFor(checkAnimation()):null,
  swap:({url,prefix,hash},world,clip)=>swapOrderedRig(side,url,prefix,hash,world,clip),
  target:(next,stripId)=>({url:new URL(live.access.route(next.url),screenUrl.href).href,
   prefix:live.access.route(stripId?`/compare-density-strip/${side}/${stripId}/${next.id}/`:`/compare-rebuild/${side}/${next.id}/`),hash:next.hash}),
  changed:change=>updateDensityPending(state,change,()=>refreshDensityStrip(side)),
  message:(value,error)=>ui.outcome('message',()=>message(value,error),()=>message('Inspecting both rigs at the actual reference video time.')),
  chest:()=>selected()?live.chestEditor:null,mesh:()=>selected()?live.meshPanel:null,retarget:()=>selected()?live.retargetPanel:null,
  animation:()=>selected()?live.animationPanel:null,
  inactive:(ops,status,clearSelection)=>{
   const cached=sideAnimation[side];if(!cached)return;
   if(ops)cached.appliedOps=ops.map(op=>structuredClone(op));
   if(status)cached.editorStatus=status;
   if(clearSelection){cached.selectedKey=null;cached.selectedKeys=[];}
  },
  rememberAnimation:()=>{if(selected()&&live.animationPanel)sideAnimation[side]=live.animationPanel.exportSideState();},
  chestOutput:()=>({
   progress:write=>ui.transient('chest',write,()=>live.chestEditor?.notify('',false)),
   notice:(value,error,lines)=>ui.outcome('chest',()=>live.chestEditor?.notify(value,error,lines),()=>live.chestEditor?.notify('',false)),
   message:(value,error)=>ui.outcome('message',()=>message(value,error),()=>message('Inspecting both rigs at the actual reference video time.')),
  }),
  writeDraft:()=>{if(selected())writeRebuildDraft(el('rebuild-applied'),state.appliedOnStage);},
  undoStatus:(value,error)=>ui.outcome('undo',()=>appliedStatus(value,error),()=>appliedStatus('')),
  finishUndo:job=>ui.render(()=>renderAppliedBlocks(job)),
  undoReadouts:(cuts,cloth)=>ui.render(()=>{live.cutsPanel?.shown(cuts);live.clothPanel?.shown(cloth);}),
  redrawUndo:()=>ui.render(()=>redrawOverlay(true)),
  restoreUndoRetarget:undefined,setRetargetClock:undefined,selectRetargetPlayback:undefined,
  finishReset:()=>{if(selected())writeRebuildDraft(el('rebuild-applied'),null);},
  resetForAnimation:()=>stageResetRebuild(screen,screen.world(),ui),
 };
 return [side,screen];
})) as Record<PairSide,StageJobScreen>;
async function refreshPairApplied(side:PairSide):Promise<void> {
 if(live.disposed||(side!=='a'&&side!=='b'))return;
 try{
  const history=await api<AppliedHistoryView>(pairSidePrefix(side)+'/rebuild/history');
  if(live.disposed)return;
  const state=readSideJobState(side);if(!state)return;
  state.appliedHistory=history;if(side===live.editSide)renderApplied();
 }catch{return;}
}

 return {captureSideBuild,restoreSideBuild,sideBuilds,sideAnimation,pairRequirementsCatalog,
  readSideJobState,loadPairRebuildStatus,pairHandoffs,refreshPairApplied,pairStageJobs,pairRequirements,pairFolds};
}
