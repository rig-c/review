import type {BoneAdjust} from '@rig-c/play';
import type {AnimationInspection,InspectionTrack} from '../src/animation-inspection.ts';
import type {
 AnimationEditGate,
 AnimationOpBuilder,
 AnimationSourceOp,
 EasingTuple,
 TrackClassification,
} from '../src/animation-ops.ts';
import type {AppliedAnimation} from '../src/applied-context.ts';
import {AnimationDraftCache} from './animation-draft-cache.ts';
import type {AnimationSideState,SelectedAnimationKey} from './animation-inspection-state.ts';
import {readPanelInspection} from './animation-inspection-source.ts';
import type {AnimationSourceView} from './rebuild-client.ts';
import type {DraftKey} from './animation-timeline-math.ts';

const VALID_ZOOMS=new Set([1,2,4,8]);
const DOCK_ACTION_SELECTORS=[
 '[data-animation-undo-op]',
 '[data-animation-clear-ops]',
 '[data-animation-apply]',
 '[data-animation-reset]',
] as const;

export function isValidPoseMode(value:unknown):value is 'rotate'|'translate'{
 return value==='rotate'||value==='translate';
}

export function clampAnimationZoom(nextZoom:number):number{
 return VALID_ZOOMS.has(nextZoom)?nextZoom:1;
}

function isSelectedAnimationKey(value:unknown):value is SelectedAnimationKey{
 if(!value||typeof value!=='object')return false;
 const item=value as Record<string,unknown>;
 return typeof item.animation==='string'
  &&typeof item.trackIndex==='number'&&Number.isInteger(item.trackIndex)&&item.trackIndex>=0
  &&typeof item.keyIndex==='number'&&Number.isInteger(item.keyIndex)&&item.keyIndex>=0
  &&typeof item.pointer==='string';
}

function cloneSelectedKey(value:SelectedAnimationKey|null|undefined):SelectedAnimationKey|null{
 return isSelectedAnimationKey(value)
  ?{animation:value.animation,trackIndex:value.trackIndex,keyIndex:value.keyIndex,pointer:value.pointer}
  :null;
}

function cloneSelectedKeys(values:readonly SelectedAnimationKey[]|null|undefined):SelectedAnimationKey[]{
 if(!Array.isArray(values))return [];
 const next:SelectedAnimationKey[]=[];
 for(let i=0;i<values.length;i++){
  if(!Object.hasOwn(values,i))continue;
  const cloned=cloneSelectedKey(values[i]);
  if(cloned)next.push(cloned);
 }
 return next;
}

function pruneSelectedKeys(
 selectedKey:SelectedAnimationKey|null,
 selectedKeys:readonly SelectedAnimationKey[],
 animation:string,
 readKeys:(trackIndex:number)=>readonly DraftKey[],
):{selectedKey:SelectedAnimationKey|null;selectedKeys:SelectedAnimationKey[]}{
 const exists=(key:SelectedAnimationKey)=>{
  if(key.animation!==animation)return false;
  const keys=readKeys(key.trackIndex);
  return key.keyIndex>=0&&key.keyIndex<keys.length&&Object.hasOwn(keys,key.keyIndex);
 };
 const nextKeys=selectedKeys.filter(exists);
 const nextKey=selectedKey&&exists(selectedKey)?selectedKey:nextKeys.at(-1)??null;
 return {selectedKey:nextKey,selectedKeys:nextKeys};
}

function sameEasings(
 a:Readonly<Record<string,EasingTuple>>|null|undefined,
 b:Readonly<Record<string,EasingTuple>>|null|undefined,
):boolean{
 if(a===b)return true;
 const aEntries=a?Object.entries(a):[];
 const bEntries=b?Object.entries(b):[];
 if(aEntries.length!==bEntries.length)return false;
 for(const [key,tuple] of aEntries){
  if(!b||!Object.hasOwn(b,key))return false;
  const other=b[key];
  if(!other||other.length!==tuple.length)return false;
  for(let i=0;i<tuple.length;i++){
   if(other[i]!==tuple[i])return false;
  }
 }
 return true;
}

function sameAnimationSource(
 prev:AnimationSourceView|null,
 next:AnimationSourceView|null,
):boolean{
 return prev?.available===next?.available
  &&prev?.text===next?.text
  &&sameEasings(prev?.easings,next?.easings);
}

function replayAnimationBuilder(
 source:AnimationSourceView|null,
 builder:AnimationOpBuilder|null,
 appliedOps:readonly AnimationSourceOp[],
 prevEasings:Readonly<Record<string,EasingTuple>>|null|undefined,
):AnimationOpBuilder|null{
 if(!source?.available||!source.text)return null;
 if(builder&&builder.baseText===source.text&&sameEasings(prevEasings,source.easings))return builder;
 return AnimationDraftCache.replay(source.text,source.easings,builder?.ops??appliedOps);
}

interface StateOps {
 buildSideState(input:{
  document:unknown;animation:string;baseInspection:AnimationInspection|null;
  source:AnimationSourceView|null;sourceLoaded:boolean;sourceFallbackReason:string|null;
  builder:AnimationOpBuilder|null;appliedOps:readonly AnimationSourceOp[];
  selectedKey:SelectedAnimationKey|null;selectedKeys:readonly SelectedAnimationKey[];
  editorStatusText:string;editorStatusError:boolean;
  poseMode:'rotate'|'translate';poseModeLockedByUser:boolean;zoom:number;
 }):AnimationSideState;
 cloneOps(ops:readonly AnimationSourceOp[]):AnimationSourceOp[];
 computeGate(input:{
  animation:string;source:AnimationSourceView|null;sourceLoaded:boolean;
  sourceFallbackReason:string|null;readOnlyReason:string|null|undefined;
  hasApply:boolean;hasPreview:boolean;hasTurnDial:boolean|undefined;
  draftGate:()=>AnimationEditGate;
 }):AnimationEditGate;
 computeEffective(input:{
  baseInspection:AnimationInspection|null;builder:AnimationOpBuilder|null;
  source:AnimationSourceView|null;appliedOps:readonly AnimationSourceOp[];
  currentTrack:InspectionTrack|null;animation:string;
  tracksInfo:()=>TrackClassification[];notifyPreview:boolean;
 }):{inspection:AnimationInspection|null;track:InspectionTrack|null;preview?:{adjust:BoneAdjust|null;active:boolean}};
 opsDiffer(ops:readonly AnimationSourceOp[],appliedOps:readonly AnimationSourceOp[]):boolean;
 shouldClearStatus(curStatus:string):boolean;
}

interface SessionHooks {
 readOnlyReason:()=>string|null|undefined;
 hasApply:boolean;
 hasPreview:boolean;
 hasTurnDial:()=>boolean|undefined;
 preview:(adjust:BoneAdjust|null,active:boolean)=>void;
 cancelDrags:()=>void;
 clearView:()=>void;
 renderTree:()=>void;
 setStatus:(text:string)=>void;
 editorStatus:()=>{text:string;error:boolean};
 setEditorStatus:(text:string,error:boolean)=>void;
 renderGateBanner:()=>void;
 renderEditorBar:()=>void;
 renderSelection:()=>void;
 refreshEdit:(rebuild:boolean)=>void;
 applyPoseMode:(mode:'rotate'|'translate',lockedByUser:boolean)=>void;
 applyZoom:(zoom:number)=>void;
 afterModelLoad:()=>void;
}

/** Mutable inspection session state and lifecycle transitions, decoupled from panel DOM wiring. */
export class AnimationInspectionSession {
 baseInspection:AnimationInspection|null=null;
 inspection:AnimationInspection|null=null;
 document:unknown=null;
 animation='';
 at=0;
 runtimeDuration=0;
 track:InspectionTrack|null=null;
 channel=0;
 zoom=1;
 poseMode:'rotate'|'translate'='rotate';
 poseModeLockedByUser=false;
 source:AnimationSourceView|null=null;
 sourceLoaded=false;
 sourceFallbackReason:string|null=null;
 builder:AnimationOpBuilder|null=null;
 appliedOps:AnimationSourceOp[]=[];
 readonly draft=new AnimationDraftCache();
 selectedKey:SelectedAnimationKey|null=null;
 selectedKeys:SelectedAnimationKey[]=[];
 lastNonEmptyAnimation='';
 forceNextModelReload=false;
 isBusy=false;

 constructor(private readonly stateOps:StateOps,private readonly hooks:SessionHooks){}

 setSourceLoading(){
  const hadBuilder=this.builder!==null;
  this.hooks.cancelDrags();
  this.sourceLoaded=false;
  this.source=null;
  this.sourceFallbackReason=null;
  this.builder=null;
  this.appliedOps=[];
  this.selectedKey=null;
  this.selectedKeys=[];
  this.syncEffectiveInspection(hadBuilder);
  this.hooks.renderGateBanner();
  this.hooks.renderEditorBar();
  this.hooks.renderSelection();
 }

 exportSideState():AnimationSideState{
  const status=this.hooks.editorStatus();
  return this.stateOps.buildSideState({
   document:this.document,
   animation:this.animation,
   baseInspection:this.baseInspection,
   source:this.source,
   sourceLoaded:this.sourceLoaded,
   sourceFallbackReason:this.sourceFallbackReason,
   builder:this.builder,
   appliedOps:this.appliedOps,
   selectedKey:this.selectedKey,
   selectedKeys:this.selectedKeys,
   editorStatusText:status.text,
   editorStatusError:status.error,
   poseMode:this.poseMode,
   poseModeLockedByUser:this.poseModeLockedByUser,
   zoom:this.zoom,
  });
 }

 importSideState(state:AnimationSideState|null){
  this.hooks.cancelDrags();
  this.forceNextModelReload=true;
  if(!state){
   this.lastNonEmptyAnimation='';
   this.poseModeLockedByUser=false;
   this.document=null;
   this.animation='';
   this.baseInspection=null;
   this.inspection=null;
   this.track=null;
   this.hooks.clearView();
   this.source=null;
   this.sourceLoaded=false;
   this.sourceFallbackReason=null;
   this.builder=null;
   this.appliedOps=[];
   this.selectedKey=null;
   this.selectedKeys=[];
   this.hooks.setEditorStatus('',false);
  }else{
   const selectedKey=cloneSelectedKey(state.selectedKey);
   const nextDoc=state.document??null;
   const nextAnimation=state.animation!==undefined?state.animation:this.animation;
   const clearView=nextDoc!==this.document||nextAnimation!==this.animation;
   // The next model belongs to the incoming side. Compare its clip with that side's saved clip.
   this.lastNonEmptyAnimation=state.animation||selectedKey?.animation||'';
   this.poseModeLockedByUser=Boolean(state.poseModeLockedByUser);
   this.document=nextDoc;
   if(state.animation!==undefined)this.animation=state.animation;
   this.baseInspection=state.baseInspection??null;
   this.inspection=this.baseInspection;
   if(clearView){
    this.track=null;
    this.hooks.clearView();
   }
   this.source=state.source;
   this.sourceLoaded=state.sourceLoaded;
   this.sourceFallbackReason=state.sourceFallbackReason;
   this.builder=state.builder;
   this.appliedOps=Array.isArray(state.appliedOps)?this.stateOps.cloneOps(state.appliedOps):[];
   this.selectedKey=selectedKey;
   this.selectedKeys=cloneSelectedKeys(state.selectedKeys);
   const status=state.editorStatus;
   this.hooks.setEditorStatus(typeof status?.text==='string'?status.text:'',Boolean(status?.error));
   if(isValidPoseMode(state.poseMode))this.hooks.applyPoseMode(state.poseMode,this.poseModeLockedByUser);
   if(typeof state.zoom==='number')this.hooks.applyZoom(clampAnimationZoom(state.zoom));
  }
  this.syncEffectiveInspection(true);
  this.hooks.renderGateBanner();
  this.hooks.renderEditorBar();
  this.hooks.renderSelection();
 }

 loadSource(source:AnimationSourceView|null,fallbackReason:string|null=null){
  const hadBuilder=this.builder!==null;
  const prevEasings=this.source?.easings;
  if(!sameAnimationSource(this.source,source))this.hooks.cancelDrags();
  this.sourceLoaded=true;
  this.source=source;
  this.sourceFallbackReason=fallbackReason;
  this.builder=replayAnimationBuilder(source,this.builder,this.appliedOps,prevEasings);
  if(!this.builder){
   this.appliedOps=[];
   this.selectedKey=null;
   this.selectedKeys=[];
  }
  this.syncEffectiveInspection(hadBuilder&&!this.builder);
  this.hooks.renderGateBanner();
  this.hooks.renderEditorBar();
  this.hooks.renderSelection();
 }

 model(doc:unknown,animation:string){
  if(!this.forceNextModelReload&&this.document===doc&&this.animation===animation)return;
  this.hooks.cancelDrags();
  this.forceNextModelReload=false;
  if(animation&&this.lastNonEmptyAnimation&&this.lastNonEmptyAnimation!==animation){
   this.selectedKey=null;
   this.selectedKeys=[];
   this.hooks.setEditorStatus('',false);
  }
  if(animation)this.lastNonEmptyAnimation=animation;
  this.document=doc;
  this.animation=animation;
  this.baseInspection=null;
  this.inspection=null;
  this.track=null;
  this.hooks.clearView();
  try{
   this.inspection=readPanelInspection(doc,animation);
   // Build and validate the hierarchy once, before making the model available for draft replay.
   this.hooks.renderTree();
   this.baseInspection=this.inspection;
   this.syncEffectiveInspection(true);
   this.hooks.setStatus(`${animation||'Setup'} · ${this.inspection!.tracks.length} stored tracks · key times in seconds; frames require a declared clock.`);
  }catch(e){
   this.inspection=null;
   this.baseInspection=null;
   this.syncEffectiveInspection(true);
   this.hooks.renderTree();
   this.hooks.setStatus(e instanceof Error?e.message:String(e));
  }
  this.hooks.renderGateBanner();
  this.hooks.renderEditorBar();
  this.hooks.afterModelLoad();
 }

 gateInfo():AnimationEditGate{
  return this.stateOps.computeGate({
   animation:this.animation,
   source:this.source,
   sourceLoaded:this.sourceLoaded,
   sourceFallbackReason:this.sourceFallbackReason,
   readOnlyReason:this.hooks.readOnlyReason(),
   hasApply:this.hooks.hasApply,
   hasPreview:this.hooks.hasPreview,
   hasTurnDial:this.hooks.hasTurnDial(),
   draftGate:()=>this.draft.gate(this.builder,this.animation,this.source!.path),
  });
 }

 tracksInfo():TrackClassification[]{return this.draft.tracks(this.builder,this.animation);}
 ops():readonly AnimationSourceOp[]{return this.builder?this.builder.ops:[];}
 hasUnappliedPreview():boolean{return !!this.builder&&this.stateOps.opsDiffer(this.builder.ops,this.appliedOps);}
 unappliedOps():readonly AnimationSourceOp[]{
  const all=this.ops();
  return this.stateOps.opsDiffer(all,this.appliedOps)?all:[];
 }

 sourceInfo(){
  return this.source?{
   available:this.source.available,
   reason:this.source.reason,
   path:this.source.path,
   sha256:this.source.sha256,
  }:null;
 }

 syncEffectiveInspection(notifyPreview=true){
  const next=this.stateOps.computeEffective({
   baseInspection:this.baseInspection,
   builder:this.builder,
   source:this.source,
   appliedOps:this.appliedOps,
   currentTrack:this.track,
   animation:this.animation,
   tracksInfo:()=>this.tracksInfo(),
   notifyPreview,
  });
  this.inspection=next.inspection;
  this.track=next.track;
  if(next.preview)this.hooks.preview(next.preview.adjust,next.preview.active);
 }

 markApplied(ops:readonly AnimationSourceOp[],statusText:string,isError=false){
  this.appliedOps=this.stateOps.cloneOps(ops);
  this.hooks.refreshEdit(true);
  this.hooks.setEditorStatus(statusText,isError);
 }

 reconcileStageApplied(applied:AppliedAnimation|null,restoredOutcome?:{text:string;error:boolean}|null){
  const nextApplied=applied?this.stateOps.cloneOps(applied.ops):[];
  if(this.stateOps.opsDiffer(this.appliedOps,nextApplied)){
   this.appliedOps=nextApplied;
   this.hooks.refreshEdit(true);
  }
  const curStatus=this.hooks.editorStatus().text.trim();
  if(applied){
   if(restoredOutcome)this.hooks.setEditorStatus(restoredOutcome.text,restoredOutcome.error);
  }else if(this.stateOps.shouldClearStatus(curStatus)){
   this.hooks.setEditorStatus('',false);
  }
 }

 syncApplied(applied:AppliedAnimation|null){
  this.hooks.cancelDrags();
  this.appliedOps=applied?this.stateOps.cloneOps(applied.ops):[];
  this.builder=replayAnimationBuilder(this.source,null,this.appliedOps,undefined);
  this.syncEffectiveInspection(true);
  this.hooks.renderEditorBar();
  this.hooks.renderSelection();
 }

 clearPending(){
  if(!this.builder||!this.source?.text)return;
  this.hooks.cancelDrags();
  this.builder=AnimationDraftCache.replay(this.source.text,this.source.easings,this.appliedOps);
  const pruned=pruneSelectedKeys(this.selectedKey,this.selectedKeys,this.animation,i=>this.draft.keys(this.builder,this.animation,i));
  this.selectedKey=pruned.selectedKey;
  this.selectedKeys=pruned.selectedKeys;
  this.hooks.refreshEdit(true);
  this.hooks.setEditorStatus('Discarded unapplied animation edits.',false);
 }

 resetEdits(){
  this.hooks.cancelDrags();
  this.appliedOps=[];
  this.builder=replayAnimationBuilder(this.source,null,[],undefined);
  this.selectedKey=null;
  this.selectedKeys=[];
  this.hooks.refreshEdit(true);
  this.hooks.setEditorStatus('Reset: no pending animation ops.',false);
 }
}

export function releaseHostButtonHandlers(host:HTMLElement):void{
 for(const selector of DOCK_ACTION_SELECTORS){
  const node=host.querySelector<HTMLButtonElement>(selector);
  if(node)node.onclick=null;
 }
}
