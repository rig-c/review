import type {BoneAdjust,PosedFrame,RigPlayer} from '@rig-c/play';
import {
 boneHierarchy,
 type AnimationInspection,
 type InspectionTarget,
 type InspectionTrack,
} from '../src/animation-inspection.ts';
import {
 type AnimationEditGate,
 type AnimationOpBuilder,
 type AnimationSourceOp,
 type TrackClassification,
} from '../src/animation-ops.ts';
import type {AppliedAnimation} from '../src/applied-context.ts';
import {sourceTextContent} from './i18n.ts';
import type {AnimationSourceView} from './rebuild-client.ts';
import {InspectionSelection} from './inspection-selection.ts';
import {actionButton as button} from './view-controls.ts';
import {formatSeconds} from './format-seconds.ts';
import {isMotionNumber} from '../src/animation-ops-curves.ts';
import {bindAnimationInspectionEvents} from './animation-inspection-events.ts';
import {readPanelInspection} from './animation-inspection-source.ts';
import {AnimationDraftCache} from './animation-draft-cache.ts';
import type {AnimationView} from './animation-panel-view.ts';
import {AnimationDock} from './animation-panel-dock.ts';
import {AnimationKeyInspector} from './animation-panel-keys.ts';
import {AnimationTimeline} from './animation-panel-timeline.ts';
import {AnimationCurves} from './animation-panel-curves.ts';
import {AnimationStage,type PoseGesture} from './animation-panel-stage.ts';
import {AnimationKeySelection} from './animation-panel-selection.ts';
import {
 buildAnimationSideState,
 cloneAnimationOps,
 computeAnimationEditGate,
 computeEffectiveInspection,
 opsDifferFromApplied,
 shouldClearAppliedStatus,
 type AnimationSideState,
 type SelectedAnimationKey,
} from './animation-inspection-state.ts';
export {buildRulerTicks} from './animation-timeline-math.ts';
export {formatSeconds} from './format-seconds.ts';
export type {AnimationSideState,SelectedAnimationKey};

export interface AnimationPanelOptions {
 active?:()=>boolean;
 host:HTMLElement;
 stage:HTMLElement;
 select:(value:InspectionTarget)=>void;
 seek:(time:number)=>void;
 project:(x:number,y:number)=>{x:number;y:number};
 enabled:()=>boolean;
 preview?:(adjust:BoneAdjust|null,active:boolean)=>void;
 apply?:(ops:readonly AnimationSourceOp[])=>Promise<unknown>;
 reset?:()=>Promise<void>;
 pause?:()=>void;
 readOnlyReason?:string|null|(()=>string|null);
 hideGateBanner?:boolean;
 hasTurnDial?:()=>boolean|undefined;
}

export const ANIMATION_APPLY_ISOLATION_NOTE =
 'An animation Apply builds from the handoff config.json and animations_from file into scratch (rig-parts rig → rigc build → rig-parts check), so it does not carry another kind\'s Apply on the stage.';

export class AnimationInspectionPanel {
 private baseInspection:AnimationInspection|null=null;
 private inspection:AnimationInspection|null=null;
 private document:unknown=null;
 private animation='';
 private at=0;
 private runtimeDuration=0;
 private track:InspectionTrack|null=null;
 private channel=0;
 private zoom=1;
 private poseMode:'rotate'|'translate'='rotate';
 private poseModeLockedByUser=false;
 private readonly selection:InspectionSelection;
 private readonly stage:AnimationStage;
 private readonly keySelection:AnimationKeySelection;
 private space=false;
 private readonly unbindEvents:()=>void;

 private source:AnimationSourceView|null=null;
 private sourceLoaded=false;
 private sourceFallbackReason:string|null=null;
 private builder:AnimationOpBuilder|null=null;
 private appliedOps:AnimationSourceOp[]=[];
 private readonly draft=new AnimationDraftCache();
 private selectedKey:SelectedAnimationKey|null=null;
 private selectedKeys:SelectedAnimationKey[]=[];
 private lastNonEmptyAnimation='';
 private forceNextModelReload=false;
 private isBusy=false;

 private readonly dock:AnimationDock;
 private readonly keys:AnimationKeyInspector;
 private readonly timeline:AnimationTimeline;
 private readonly curves:AnimationCurves;

 constructor(private options:AnimationPanelOptions){
  const {host}=options;
  const panel=this;
  const view:AnimationView={
   options,
   get animation(){return panel.animation;},
   get inspection(){return panel.inspection;},
   get source(){return panel.source;},
   get builder(){return panel.builder;},
   get isBusy(){return panel.isBusy;},
   get zoom(){return panel.zoom;},
   get runtimeDuration(){return panel.runtimeDuration;},
   get at(){return panel.at;},
   set at(value){panel.at=value;},
   get track(){return panel.track;},
   set track(value){panel.track=value;},
   get channel(){return panel.channel;},
   set channel(value){panel.channel=value;},
   get selectedKey(){return panel.selectedKey;},
   set selectedKey(value){panel.selectedKey=value;},
   get selectedKeys(){return panel.selectedKeys;},
   set selectedKeys(value){panel.selectedKeys=value;},
   draftDocument:()=>this.draft.document(this.builder),
   readDraftTrackKeys:index=>this.draft.keys(this.builder,this.animation,index),
   autoSyncPoseModeFromProperty:property=>this.autoSyncPoseModeFromProperty(property),
   renderChannels:()=>this.renderChannels(),
  };
  this.dock=new AnimationDock(this,view,ANIMATION_APPLY_ISOLATION_NOTE);
  this.keys=new AnimationKeyInspector(this,view);
  this.timeline=new AnimationTimeline(this,view,this.dock.panes.get('timeline')!,this.keys);
  this.selection=new InspectionSelection(value=>{
   this.timeline.cancelDrag();
   this.curves.cancelDrag();
   this.stage.selectionChanged(value);
   options.select(value);
   this.renderSelection();
  });
  this.keySelection=new AnimationKeySelection(this,view,()=>this.cancelDrags(),()=>{
   this.syncTimelineKeysInPlace();
   this.syncKeyInspectorInPlace();
  });
  this.curves=new AnimationCurves(this,view,this.timeline,this.keys);
  this.stage=new AnimationStage(this,view,()=>this.space,value=>this.has(value),()=>this.document,rebuild=>this.refreshEdit(rebuild));
  this.unbindEvents=bindAnimationInspectionEvents({
   host,active:options.active,
   space:down=>{
    if(this.space===down)return;
    this.space=down;
    if(options.active?.()!==false)this.stage.refreshPick();
   },
   blur:()=>{this.space=false;if(options.active?.()!==false)this.stage.resetPick();},
   remove:event=>{
    if(this.isBusy)return;
    if(this.selectedKeys.length>1){
     event.preventDefault();
     this.deleteSelection();
    }else if(this.selectedKey&&this.selectedKey.animation===this.animation){
     event.preventDefault();
     this.deleteKey(this.selectedKey.trackIndex,this.selectedKey.keyIndex);
    }
   },
   resize:()=>this.timeline.syncDockHeight(true),
  });
  this.show('timeline');
  this.renderEditorBar();
 }

 stagePoseMode():'rotate'|'translate'{
  return this.poseMode;
 }

 setStagePoseMode(mode:'rotate'|'translate',lockedByUser=true){
  if(mode!=='rotate'&&mode!=='translate')return;
  if(lockedByUser)this.poseModeLockedByUser=true;
  if(this.poseMode===mode)return;
  this.poseMode=mode;
  for(const pb of this.dock.poseModeButtons){
   pb.setAttribute('aria-pressed',String(pb.dataset.stagePoseMode===this.poseMode));
  }
  this.redraw();
 }

 private autoSyncPoseModeFromProperty(property:string|undefined){
  if(this.poseModeLockedByUser||!property)return;
  if(property==='rotate')this.setStagePoseMode('rotate',false);
  else if(property==='translate'||property==='translatex'||property==='translatey')this.setStagePoseMode('translate',false);
 }

 zoomLevel():number{
  return this.zoom;
 }

 setZoom(nextZoom:number){
  const clamped=[1,2,4,8].includes(nextZoom)?nextZoom:1;
  if(this.zoom===clamped)return;
  this.zoom=clamped;
  for(const zb of this.dock.zoomButtons){
   zb.setAttribute('aria-pressed',String(Number(zb.dataset.animationZoom)===this.zoom));
  }
  this.timeline.renderTimeline();
 }

 setSourceLoading(){
  this.cancelDrags();
  this.sourceLoaded=false;
  this.source=null;
  this.sourceFallbackReason=null;
  this.builder=null;
  this.appliedOps=[];
  this.selectedKey=null;
  this.selectedKeys=[];
  this.syncEffectiveInspection(false);
  this.dock.renderGateBanner();
  this.renderEditorBar();
  this.renderSelection();
 }

 exportSideState():AnimationSideState{
  return buildAnimationSideState({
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
   editorStatusText:this.dock.editorStatus.textContent??'',
   editorStatusError:this.dock.editorStatus.classList.contains('error'),
   poseMode:this.poseMode,
   poseModeLockedByUser:this.poseModeLockedByUser,
   zoom:this.zoom,
  });
 }

 importSideState(state:AnimationSideState|null){
  this.cancelDrags();
  this.forceNextModelReload=true;
  // The next model belongs to the incoming side. Compare its clip with that side's saved clip.
  this.lastNonEmptyAnimation=state?.animation||state?.selectedKey?.animation||'';
  this.poseModeLockedByUser=state?.poseModeLockedByUser??false;
  if(!state){
   this.document=null;
   this.baseInspection=null;
   this.inspection=null;
   this.source=null;
   this.sourceLoaded=false;
   this.sourceFallbackReason=null;
   this.builder=null;
   this.appliedOps=[];
   this.selectedKey=null;
   this.selectedKeys=[];
   this.setEditorStatus('',false);
  }else{
   this.document=state.document??null;
   if(state.animation!==undefined)this.animation=state.animation;
   this.baseInspection=state.baseInspection??null;
   this.inspection=this.baseInspection;
   this.source=state.source;
   this.sourceLoaded=state.sourceLoaded;
   this.sourceFallbackReason=state.sourceFallbackReason;
   this.builder=state.builder;
   this.appliedOps=cloneAnimationOps(state.appliedOps);
   this.selectedKey=state.selectedKey?{...state.selectedKey}:null;
   this.selectedKeys=state.selectedKeys.map(k=>({...k}));
   this.setEditorStatus(state.editorStatus.text,state.editorStatus.error);
   this.setStagePoseMode(state.poseMode,state.poseModeLockedByUser);
   this.setZoom(state.zoom);
  }
  this.syncEffectiveInspection(true);
  this.dock.renderGateBanner();
  this.renderEditorBar();
  this.renderSelection();
 }

 loadSource(source:AnimationSourceView|null,fallbackReason:string|null=null){
  if(this.source?.text!==source?.text)this.cancelDrags();
  this.sourceLoaded=true;
  this.source=source;
  this.sourceFallbackReason=fallbackReason;
  if(source?.available&&source.text){
   if(!this.builder||this.builder.baseText!==source.text){
    this.builder=AnimationDraftCache.replay(source.text,source.easings,this.builder?.ops??this.appliedOps);
   }
  }else{
   this.builder=null;
   this.appliedOps=[];
   this.selectedKey=null;
   this.selectedKeys=[];
  }
  this.syncEffectiveInspection(false);
  this.dock.renderGateBanner();
  this.renderEditorBar();
  this.renderSelection();
 }

 model(doc:unknown,animation:string){
  if(!this.forceNextModelReload&&this.document===doc&&this.animation===animation)return;
  this.cancelDrags();
  this.forceNextModelReload=false;
  if(animation&&this.lastNonEmptyAnimation&&this.lastNonEmptyAnimation!==animation){
   this.selectedKey=null;
   this.selectedKeys=[];
   this.setEditorStatus('',false);
  }
  if(animation)this.lastNonEmptyAnimation=animation;
  this.document=doc;
  this.animation=animation;
  this.baseInspection=null;
  this.inspection=null;
  this.track=null;
  this.curves.clearChannel();
  this.stage.clear();
  try{
   this.inspection=readPanelInspection(doc,animation);
   // Build and validate the hierarchy once, before making the model available for draft replay.
   this.renderTree();
   this.baseInspection=this.inspection;
   this.syncEffectiveInspection(true);
   this.dock.status.textContent=`${animation||'Setup'} · ${this.inspection!.tracks.length} stored tracks · key times in seconds; frames require a declared clock.`;
   this.dock.status.title=this.dock.status.textContent;
  }catch(e){
   this.inspection=null;
   this.baseInspection=null;
   this.renderTree();
   this.dock.status.textContent=e instanceof Error?e.message:String(e);
   this.dock.status.title=this.dock.status.textContent;
  }
  this.dock.renderGateBanner();
  this.renderEditorBar();
  const selected=this.selection.value();
  if(selected&&!this.has(selected))this.selection.select(null);
  else this.renderSelection();
 }

 gateInfo():AnimationEditGate{
  const readOnlyReason=typeof this.options.readOnlyReason==='function'?this.options.readOnlyReason():this.options.readOnlyReason;
  return computeAnimationEditGate({
   animation:this.animation,
   source:this.source,
   sourceLoaded:this.sourceLoaded,
   sourceFallbackReason:this.sourceFallbackReason,
   readOnlyReason,
   hasApply:Boolean(this.options.apply),
   hasPreview:Boolean(this.options.preview),
   hasTurnDial:this.options.hasTurnDial?.(),
   draftGate:()=>this.draft.gate(this.builder,this.animation,this.source!.path),
  });
 }

 tracksInfo():TrackClassification[]{
  return this.draft.tracks(this.builder,this.animation);
 }

 hasUnappliedPreview():boolean{
  return !!this.builder&&opsDifferFromApplied(this.builder.ops,this.appliedOps);
 }

 ops():readonly AnimationSourceOp[]{
  return this.builder?this.builder.ops:[];
 }

 unappliedOps():readonly AnimationSourceOp[]{
  const all=this.ops();
  return opsDifferFromApplied(all,this.appliedOps)?all:[];
 }

 overlaidInspection():AnimationInspection|null{
  return this.inspection;
 }

 sourceInfo(){
  return this.source?{
   available:this.source.available,
   reason:this.source.reason,
   path:this.source.path,
   sha256:this.source.sha256,
  }:null;
 }

 private syncEffectiveInspection(notifyPreview=true){
  const next=computeEffectiveInspection({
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
  if(next.preview)this.options.preview?.(next.preview.adjust,next.preview.active);
 }

 setEditorStatus(text:string,error=false){
  this.dock.editorStatus.textContent=text;
  this.dock.editorStatus.title=text;
  this.dock.editorStatus.classList.toggle('error',error);
  this.dock.editorStatus.setAttribute('role',error?'alert':'status');
 }

 busy(isBusy:boolean){
  this.isBusy=isBusy;
  this.options.host.setAttribute('aria-busy',String(isBusy));
  this.renderEditorBar();
  this.syncKeyInspectorInPlace();
  this.curves.renderCurve();
 }

 markApplied(ops:readonly AnimationSourceOp[],statusText:string,isError=false){
  this.appliedOps=cloneAnimationOps(ops);
  this.refreshEdit(true);
  this.setEditorStatus(statusText,isError);
 }

 /**
  * Reconcile the stage's currently active animation record without wiping pending edits in `this.builder`.
  * When another kind of Apply (Bones, Mesh, Idle, Retarget, Chest, etc.) replaces the stage build, `applied` is `null`
  * and `this.appliedOps` clears to `[]` while `this.builder.ops` stays intact as pending unapplied edits.
  */
 reconcileStageApplied(applied:AppliedAnimation|null,restoredOutcome?:{text:string;error:boolean}|null){
  const nextApplied=applied?cloneAnimationOps(applied.ops):[];
  if(JSON.stringify(this.appliedOps)!==JSON.stringify(nextApplied)){
   this.appliedOps=nextApplied;
   this.refreshEdit(true);
  }
  const curStatus=sourceTextContent(this.dock.editorStatus).trim();
  if(applied){
   if(restoredOutcome){
    this.setEditorStatus(restoredOutcome.text,restoredOutcome.error);
   }
  }else if(shouldClearAppliedStatus(curStatus)){
   this.setEditorStatus('',false);
  }
 }

 syncApplied(applied:AppliedAnimation|null){
  this.cancelDrags();
  this.appliedOps=applied?cloneAnimationOps(applied.ops):[];
  if(this.source?.available&&this.source.text){
   this.builder=AnimationDraftCache.replay(this.source.text,this.source.easings,this.appliedOps);
  }
  this.syncEffectiveInspection(true);
  this.renderEditorBar();
  this.renderSelection();
 }

 private runEdit(command:Parameters<typeof AnimationDraftCache.runEdit>[0]){
  return AnimationDraftCache.runEdit(
   command,this.gateInfo(),this.builder,!!this.source?.available,(text,error)=>this.setEditorStatus(text,error),
  );
 }

 applyOp(
  op:AnimationSourceOp,
  opts:{skipTimelineDomRebuild?:boolean}={},
 ):{ok:true;ops:readonly AnimationSourceOp[]}|{ok:false;error:string}{
  return this.runEdit(builder=>{
   this.options.pause?.();
   builder.apply(op);
   this.refreshEdit(!opts.skipTimelineDomRebuild);
   const ops=builder.ops;
   return {ops,status:`Applied ${op.op} on ${op.animation} track ${op.track} (${ops.length} pending op(s), preview active).`};
  });
 }

 setKeyTime(trackIndex:number,keyIndex:number,time:number){
  return this.applyOp(
   {op:'set_key_time',animation:this.animation,track:trackIndex,key:keyIndex,time},
   {skipTimelineDomRebuild:true},
  );
 }

 setKeyValue(trackIndex:number,keyIndex:number,channel:number|undefined,value:number|readonly number[]){
  return this.applyOp(
   channel!==undefined
    ?{op:'set_key_value',animation:this.animation,track:trackIndex,key:keyIndex,channel,value:value as number}
    :{op:'set_key_value',animation:this.animation,track:trackIndex,key:keyIndex,value:value as readonly number[]},
   {skipTimelineDomRebuild:true},
  );
 }

 setKeyCurve(trackIndex:number,keyIndex:number,curve:readonly number[]|'stepped'|null){
  return this.applyOp(
   {op:'set_key_curve',animation:this.animation,track:trackIndex,key:keyIndex,curve},
   {skipTimelineDomRebuild:true},
  );
 }

 setKeyEase(trackIndex:number,keyIndex:number,ease:string|null){
  return this.applyOp(
   {op:'set_key_ease',animation:this.animation,track:trackIndex,key:keyIndex,ease},
   {skipTimelineDomRebuild:true},
  );
 }

 insertKey(trackIndex:number,time:number,value?:readonly number[]){
  return this.keySelection.insertKey(trackIndex,time,value);
 }

 deleteKey(trackIndex:number,keyIndex:number){
  return this.keySelection.deleteKey(trackIndex,keyIndex);
 }

 deleteSelection(
  selections?:ReadonlyArray<{track:number;key:number}>,
 ):{ok:true;ops:readonly AnimationSourceOp[]}|{ok:false;error:string}{
  return this.runEdit(builder=>{
   const targets=selections??this.selectedKeys
    .filter(s=>s.animation===this.animation)
    .map(s=>({track:s.trackIndex,key:s.keyIndex}));
   if(targets.length===0)throw new Error('ANIMATION_KEY_OUT_OF_RANGE: no keys selected to delete');
   this.options.pause?.();
   builder.deleteSelection(this.animation,targets);
   this.selectedKey=null;
   this.selectedKeys=[];
   this.refreshEdit(true);
   const ops=builder.ops;
   return {ops,status:`Deleted ${targets.length} selected key(s) (${ops.length} pending op(s)).`};
  });
 }

 moveSelection(
  selections:ReadonlyArray<{track:number;key:number}>,
  deltaTime:number,
 ):{ok:true;ops:readonly AnimationSourceOp[]}|{ok:false;error:string}{
  return this.runEdit(builder=>{
   this.options.pause?.();
   builder.moveSelection(this.animation,selections,deltaTime);
   this.refreshEdit(false);
   const ops=builder.ops;
   return {ops,status:`Moved ${selections.length} selected key(s) by ${formatSeconds(deltaTime)} s (${ops.length} pending op(s)).`};
  });
 }

 undoOp():boolean{
  if(!this.builder)return false;
  const undone=this.builder.undo();
  if(!undone)return false;
  this.refreshEdit(true);
  this.setEditorStatus(`Undid last pending op (${this.builder.ops.length} pending op(s) remaining).`,false);
  return true;
 }

 clearPending():void{
  if(!this.builder||!this.source?.text)return;
  this.cancelDrags();
  this.builder=AnimationDraftCache.replay(this.source.text,this.source.easings,this.appliedOps);
  this.refreshEdit(true);
  this.setEditorStatus('Discarded unapplied animation edits.',false);
 }

 resetEdits():void{
  this.cancelDrags();
  this.appliedOps=[];
  if(this.source?.available&&this.source.text){
   this.builder=AnimationDraftCache.replay(this.source.text,this.source.easings);
  }
  this.selectedKey=null;
  this.selectedKeys=[];
  this.refreshEdit(true);
  this.setEditorStatus('Reset: no pending animation ops.',false);
 }

 isKeySelected(trackIndex:number,keyIndex:number):boolean{
  return this.keySelection.isKeySelected(trackIndex,keyIndex);
 }

 selectedKeysInfo():SelectedAnimationKey[]{return this.keySelection.selectedKeysInfo();}
 selectedKeyInfo(){return this.keySelection.selectedKeyInfo();}

 toggleKeySelection(trackIndex:number,keyIndex:number,pointerHint?:string):boolean{
  return this.keySelection.toggleKeySelection(trackIndex,keyIndex,pointerHint);
 }

 selectKeys(selections:ReadonlyArray<{track:number;key:number}>):boolean{
  return this.keySelection.selectKeys(selections);
 }

 selectKey(trackIndex:number,keyIndex:number):boolean{
  return this.keySelection.selectKey(trackIndex,keyIndex);
 }

 private has(value:InspectionTarget){return !value||!!this.inspection&&(value.kind==='bone'?this.inspection.bones:this.inspection.slots).some(x=>x.name===value.name);}
 unavailable(reason:string){this.model(null,'');this.capture(null,undefined);this.dock.status.textContent=reason;}
 select(value:InspectionTarget){if(this.has(value))this.selection.select(value);}
 fromParts(slot:string|null){this.selection.select(slot?{kind:'slot',name:slot}:null);}
 value(){return this.selection.value();}
 show(view:string){this.dock.show(view);}

 // Editing commands request a refresh without depending on individual view controllers.
 private renderEditorBar(){this.dock.renderEditorBar(this.appliedOps);}
 private syncTimelineKeysInPlace(){this.timeline.syncTimelineKeysInPlace();}
 private syncKeyInspectorInPlace(){this.keys.sync();}
 private renderChannels(){this.curves.renderChannels();}

 private refreshEdit(rebuild:boolean){
  this.syncEffectiveInspection(true);
  this.renderEditorBar();
  if(rebuild)this.timeline.renderTimeline();
  else{
   this.syncTimelineKeysInPlace();
   this.syncKeyInspectorInPlace();
  }
  this.renderChannels();
 }

 private renderSelection(){
  const selected=this.selection.value();this.options.host.dataset.selectedKind=selected?.kind??'';this.options.host.dataset.selectedName=selected?.name??'';
  for(const b of this.options.host.querySelectorAll<HTMLButtonElement>('[data-tree-kind]'))b.setAttribute('aria-pressed',String(b.dataset.treeKind===selected?.kind&&b.dataset.treeName===selected?.name));
  this.timeline.renderTimeline();this.renderChannels();this.redraw();
 }

 private renderTree(){
  const pane=this.dock.panes.get('tree')!;pane.replaceChildren();if(!this.inspection)return;
  const hierarchy=boneHierarchy(this.inspection);
  pane.append(button('Whole rig',()=>this.select(null)));const root=document.createElement('ul');root.className='animation-tree';pane.append(root);const parents=new Map<string,HTMLElement>();
  for(const b of hierarchy){
   const li=document.createElement('li'),pick=button(b.name,()=>this.select({kind:'bone',name:b.name}));pick.dataset.treeKind='bone';pick.dataset.treeName=b.name;li.append(pick);(b.parent?parents.get(b.parent)??root:root).append(li);
   const children=document.createElement('ul');li.append(children);parents.set(b.name,children);
   for(const name of b.slots){const row=document.createElement('li'),slot=button('◇ '+name,()=>this.select({kind:'slot',name}));slot.dataset.treeKind='slot';slot.dataset.treeName=name;row.append(slot);children.append(row);}
  }
  const note=document.createElement('p');note.className='hint';note.textContent='Enable Bone points to pick bones on stage. Overlapping points pick the last active bone in source order; use the tree for an exact target. Attached Parts rows highlight together.';pane.prepend(note);
 }

 /** Reject invalid samples before changing either the clock or the rendered fields. */
 update(time:number,duration:number){
  if(!isMotionNumber(time)||!isMotionNumber(duration)){
   throw new Error(`ANIMATION_NUMBER_NONFINITE: ${!isMotionNumber(time)?time:duration}`);
  }
  this.at=time;this.runtimeDuration=duration;
  this.curves.update(time,duration);
 }

 private cancelDrags(){
  this.timeline.cancelDrag();
  this.curves.cancelDrag();
  this.stage.cancelDrag();
 }

 boneWorldMatrix(boneName:string){return this.stage.boneWorldMatrix(boneName);}

 poseBoneOnStage(boneName:string,mode:'rotate'|'translate',clientX:number,clientY:number,gesture?:PoseGesture){
  return this.stage.poseBoneOnStage(boneName,mode,clientX,clientY,gesture);
 }

 capture(player:Pick<RigPlayer,'bone'>|null,frame:PosedFrame|undefined){this.stage.capture(player,frame);}
 redraw(bonePoints?:boolean){this.stage.redraw(bonePoints);}

 dispose(){
  this.cancelDrags();
  this.unbindEvents();
  this.stage.dispose();
 }
}
