/** Handoff polling, applied-history refresh, drop notices and physics-apply helper for the stage jobs screen. */
import {type PairSide} from './pair-transport.ts';
import {
 createHandoffRefresh,directJobUiSink,
 type AppliedHistoryView,type RebuildStatusView,
} from './rebuild-client.ts';
import {chestPartForNotice} from './chest-editor.ts';
import {renderInspectorDropNotices} from './inspector-blocks.ts';
import type {StageJobsScreenPorts} from './stage-jobs-screen-public.ts';

/** Bind handoff line refresh, applied history fetches and drop notices for single and paired views. */
export function bindStageJobsHandoff(live:StageJobsScreenPorts,{
 renderApplied,
}:{
 renderApplied:()=>void;
}){
 const {api,paired,el,screenDom,chestField,errorText}=live;
 /** The handoff line (#101): path, hash and how it was found, then the baseline; re-read while the baseline runs. */
 const handoffRefresh=createHandoffRefresh(()=>el('handoff-line'));
 const singleHandoff=handoffRefresh.bind({
  api,path:'/api/rebuild',ui:directJobUiSink,read:()=>live.rebuildStatus,save:next=>{live.rebuildStatus=next;},
 });
 let appliedRequestToken=0;
 function renderHandoff(status:RebuildStatusView):void {
  (paired?live.pairHandoffs[live.editSide]:singleHandoff).renderHandoff(status);
 }
 function followInspectedCheck(show:()=>void,side?:PairSide){
  return (side?live.pairHandoffs[side]:paired?live.pairHandoffs[live.editSide]:singleHandoff).followInspectedCheck(show);
 }
 /** #166: the session's applied records (the server's stack), the last one on the stage when the stage shows it. */
 async function refreshApplied():Promise<void> {
  if(paired){await live.refreshPairApplied(live.editSide);return;}
  if(live.disposed||!live.canManageApplied())return;
  const token=++appliedRequestToken;
  try{
   const history=await api<AppliedHistoryView>('/api/rebuild/history');
   if(live.disposed||token!==appliedRequestToken)return;
   live.appliedHistory=history;
  }catch{return;}
  renderApplied();
 }
 function rebuildState():void {
  live.chestEditor?.rebuildState({busy:live.rebuildBusy,applied:!!live.appliedOnStage});
  renderApplied();
  live.comments?.refresh();
  if(!live.rebuildBusy)void refreshApplied();
 }
 function renderDropNotices():void {
  const slot=live.parts?.value()?.slot??live.stageDraftSelection?.slot??null;
  renderInspectorDropNotices({
   root:screenDom,slot,meshPart:live.meshPanel?.part()??slot,
   chestPart:chestPartForNotice(live.rebuildStatus,live.chestEditor,chestField,live.chestFormPart),
   appliedOnStage:live.appliedOnStage,rebuildStatus:live.rebuildStatus,errorText,
  });
 }
 return {handoffRefresh,renderHandoff,followInspectedCheck,refreshApplied,rebuildState,renderDropNotices};
}
