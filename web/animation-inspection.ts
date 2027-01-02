import type {BoneAdjust,PosedFrame,RigPlayer} from '@rig-c/play';
import {boneHierarchy,type AnimationInspection,type InspectionTarget} from '../src/animation-inspection.ts';
import type {
 AnimationEditGate,
 AnimationOpBuilder,
 AnimationSourceOp,
 TrackClassification,
} from '../src/animation-ops.ts';
import type {AppliedAnimation} from '../src/applied-context.ts';
import {sourceTextContent} from './i18n.ts';
import type {AnimationSourceView} from './rebuild-client.ts';
import {InspectionSelection} from './inspection-selection.ts';
import {actionButton as button} from './view-controls.ts';
import {isMotionNumber} from '../src/animation-ops-curves.ts';
import {bindAnimationInspectionEvents} from './animation-inspection-events.ts';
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
import {
 AnimationInspectionSession,
 clampAnimationZoom,
 isValidPoseMode,
 releaseHostButtonHandlers,
} from './animation-inspection-session.ts';
import {
 buildSetKeyValueOp,
 executeAnimationOp,
 executeDeleteSelection,
 executeMoveSelection,
 executeUndoOp,
} from './animation-inspection-ops.ts';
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
 private readonly session:AnimationInspectionSession;
 private readonly selection:InspectionSelection;
 private readonly stage:AnimationStage;
 private readonly keySelection:AnimationKeySelection;
 private space=false;
 private readonly unbindEvents:()=>void;
 private disposed=false;

 private readonly dock:AnimationDock;
 private readonly keys:AnimationKeyInspector;
 private readonly timeline:AnimationTimeline;
 private readonly curves:AnimationCurves;

 private get inspection(){return this.session.inspection;}
 get track(){return this.session.track;}

 constructor(private options:AnimationPanelOptions){
  const {host}=options;
  const session=this.session=new AnimationInspectionSession(
   {
    buildSideState:buildAnimationSideState,
    cloneOps:cloneAnimationOps,
    computeGate:computeAnimationEditGate,
    computeEffective:computeEffectiveInspection,
    opsDiffer:opsDifferFromApplied,
    shouldClearStatus:shouldClearAppliedStatus,
   },
   {
    readOnlyReason:()=>typeof options.readOnlyReason==='function'?options.readOnlyReason():options.readOnlyReason,
    hasApply:Boolean(options.apply),
    hasPreview:Boolean(options.preview),
    hasTurnDial:()=>options.hasTurnDial?.(),
    preview:(adjust,active)=>options.preview?.(adjust,active),
    cancelDrags:()=>this.cancelDrags(),
    clearView:()=>{this.curves.clearChannel();this.stage.clear();},
    renderTree:()=>this.renderTree(),
    setStatus:text=>{this.dock.status.textContent=text;this.dock.status.title=text;},
    editorStatus:()=>({text:sourceTextContent(this.dock.editorStatus),error:this.dock.editorStatus.classList.contains('error')}),
    setEditorStatus:(text,error)=>this.setEditorStatus(text,error),
    renderGateBanner:()=>this.dock.renderGateBanner(),
    renderEditorBar:()=>this.renderEditorBar(),
    renderSelection:()=>this.renderSelection(),
    refreshEdit:rebuild=>this.refreshEdit(rebuild),
    applyPoseMode:(mode,locked)=>this.setStagePoseMode(mode,locked),
    applyZoom:zoom=>this.setZoom(zoom),
    afterModelLoad:()=>{
     const selected=this.selection.value();
     if(selected&&!this.has(selected))this.selection.select(null);
     else this.renderSelection();
    },
   },
  );
  const view:AnimationView={
   options,
   get animation(){return session.animation;},
   get inspection(){return session.inspection;},
   get source(){return session.source;},
   get builder(){return session.builder;},
   get isBusy(){return session.isBusy;},
   get zoom(){return session.zoom;},
   get runtimeDuration(){return session.runtimeDuration;},
   get at(){return session.at;},
   set at(value){session.at=value;},
   get track(){return session.track;},
   set track(value){session.track=value;},
   get channel(){return session.channel;},
   set channel(value){session.channel=value;},
   get selectedKey(){return session.selectedKey;},
   set selectedKey(value){session.selectedKey=value;},
   get selectedKeys(){return session.selectedKeys;},
   set selectedKeys(value){session.selectedKeys=value;},
   draftDocument:()=>session.draft.document(session.builder),
   readDraftTrackKeys:index=>session.draft.keys(session.builder,session.animation,index),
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
  this.stage=new AnimationStage(this,view,()=>this.space,value=>this.has(value),()=>session.document,rebuild=>this.refreshEdit(rebuild));
  this.unbindEvents=bindAnimationInspectionEvents({
   host,active:options.active,
   space:down=>{
    if(this.space===down)return;
    this.space=down;
    if(options.active?.()!==false)this.stage.refreshPick();
   },
   blur:()=>{this.space=false;if(options.active?.()!==false)this.stage.resetPick();},
   remove:event=>{
    if(session.isBusy)return;
    if(session.selectedKeys.length>1){
     event.preventDefault();
     this.deleteSelection();
    }else if(session.selectedKey&&session.selectedKey.animation===session.animation){
     event.preventDefault();
     this.deleteKey(session.selectedKey.trackIndex,session.selectedKey.keyIndex);
    }
   },
   resize:()=>this.timeline.syncDockHeight(true),
  });
  this.show('timeline');
  this.renderEditorBar();
 }

 stagePoseMode():'rotate'|'translate'{return this.session.poseMode;}

 setStagePoseMode(mode:'rotate'|'translate',lockedByUser=true){
  if(!isValidPoseMode(mode))return;
  if(lockedByUser)this.session.poseModeLockedByUser=true;
  if(this.session.poseMode===mode)return;
  this.session.poseMode=mode;
  for(const pb of this.dock.poseModeButtons){
   pb.setAttribute('aria-pressed',String(pb.dataset.stagePoseMode===this.session.poseMode));
  }
  this.redraw();
 }

 private autoSyncPoseModeFromProperty(property:string|undefined){
  if(this.session.poseModeLockedByUser||!property)return;
  if(property==='rotate')this.setStagePoseMode('rotate',false);
  else if(property==='translate'||property==='translatex'||property==='translatey')this.setStagePoseMode('translate',false);
 }

 zoomLevel():number{return this.session.zoom;}

 setZoom(nextZoom:number){
  const clamped=clampAnimationZoom(nextZoom);
  if(this.session.zoom===clamped)return;
  this.session.zoom=clamped;
  for(const zb of this.dock.zoomButtons){
   zb.setAttribute('aria-pressed',String(Number(zb.dataset.animationZoom)===this.session.zoom));
  }
  this.timeline.renderTimeline();
 }

 private opsHost(){
  const s=this.session;
  if(s){
   return {
    get animation(){return s.animation;},
    get builder(){return s.builder;},
    get sourceAvailable(){return !!s.source?.available;},
    get selectedKeys(){return s.selectedKeys;},
    gateInfo:()=>this.gateInfo(),
    pause:()=>this.options.pause?.(),
    refreshEdit:(rebuild:boolean)=>this.refreshEdit(rebuild),
    setEditorStatus:(text:string,error=false)=>this.setEditorStatus(text,error),
    clearSelection:()=>{s.selectedKey=null;s.selectedKeys=[];},
   };
  }
  const legacy=this as unknown as {
   animation:string;
   builder:AnimationOpBuilder|null;
   source:{available?:boolean}|null;
   selectedKeys?:SelectedAnimationKey[];
   selectedKey?:SelectedAnimationKey|null;
  };
  return {
   get animation(){return legacy.animation;},
   get builder(){return legacy.builder;},
   get sourceAvailable(){return Boolean(legacy.source?.available);},
   get selectedKeys(){return legacy.selectedKeys??[];},
   gateInfo:()=>this.gateInfo(),
   pause:()=>this.options?.pause?.(),
   refreshEdit:(rebuild:boolean)=>this.refreshEdit(rebuild),
   setEditorStatus:(text:string,error=false)=>this.setEditorStatus(text,error),
   clearSelection:()=>{legacy.selectedKey=null;legacy.selectedKeys=[];},
  };
 }

 setSourceLoading(){this.session.setSourceLoading();}
 exportSideState():AnimationSideState{return this.session.exportSideState();}
 importSideState(state:AnimationSideState|null){this.session.importSideState(state);}
 loadSource(source:AnimationSourceView|null,fallbackReason:string|null=null){this.session.loadSource(source,fallbackReason);}
 model(doc:unknown,animation:string){this.session.model(doc,animation);}
 gateInfo():AnimationEditGate{return this.session.gateInfo();}
 tracksInfo():TrackClassification[]{return this.session.tracksInfo();}
 hasUnappliedPreview():boolean{return this.session.hasUnappliedPreview();}
 ops():readonly AnimationSourceOp[]{return this.session.ops();}
 unappliedOps():readonly AnimationSourceOp[]{return this.session.unappliedOps();}
 overlaidInspection():AnimationInspection|null{return this.session.inspection;}
 sourceInfo(){return this.session.sourceInfo();}

 setEditorStatus(text:string,error=false){
  this.dock.editorStatus.textContent=text;
  this.dock.editorStatus.title=text;
  this.dock.editorStatus.classList.toggle('error',error);
  this.dock.editorStatus.setAttribute('role',error?'alert':'status');
 }

 busy(isBusy:boolean){
  this.session.isBusy=isBusy;
  if(isBusy)this.cancelDrags();
  this.options.host.setAttribute('aria-busy',String(isBusy));
  this.renderEditorBar();
  this.syncKeyInspectorInPlace();
  this.curves.renderCurve();
 }

 markApplied(ops:readonly AnimationSourceOp[],statusText:string,isError=false){this.session.markApplied(ops,statusText,isError);}

 /**
  * Reconcile the stage's currently active animation record without wiping pending edits in `this.builder`.
  * When another kind of Apply (Bones, Mesh, Idle, Retarget, Chest, etc.) replaces the stage build, `applied` is `null`
  * and `this.appliedOps` clears to `[]` while `this.builder.ops` stays intact as pending unapplied edits.
  */
 reconcileStageApplied(applied:AppliedAnimation|null,restoredOutcome?:{text:string;error:boolean}|null){
  this.session.reconcileStageApplied(applied,restoredOutcome);
 }

 syncApplied(applied:AppliedAnimation|null){this.session.syncApplied(applied);}
 applyOp(op:AnimationSourceOp,opts:{skipTimelineDomRebuild?:boolean}={}){return executeAnimationOp(this.opsHost(),op,opts);}

 setKeyTime(trackIndex:number,keyIndex:number,time:number){
  return this.applyOp({op:'set_key_time',animation:this.session.animation,track:trackIndex,key:keyIndex,time},{skipTimelineDomRebuild:true});
 }

 setKeyValue(trackIndex:number,keyIndex:number,channel:number|undefined,value:number|readonly number[]){
  return this.applyOp(buildSetKeyValueOp(this.session.animation,trackIndex,keyIndex,channel,value),{skipTimelineDomRebuild:true});
 }

 setKeyCurve(trackIndex:number,keyIndex:number,curve:readonly number[]|'stepped'|null){
  return this.applyOp({op:'set_key_curve',animation:this.session.animation,track:trackIndex,key:keyIndex,curve},{skipTimelineDomRebuild:true});
 }

 setKeyEase(trackIndex:number,keyIndex:number,ease:string|null){
  return this.applyOp({op:'set_key_ease',animation:this.session.animation,track:trackIndex,key:keyIndex,ease},{skipTimelineDomRebuild:true});
 }

 insertKey(trackIndex:number,time:number,value?:readonly number[]){return this.keySelection.insertKey(trackIndex,time,value);}
 deleteKey(trackIndex:number,keyIndex:number){return this.keySelection.deleteKey(trackIndex,keyIndex);}
 deleteSelection(selections?:ReadonlyArray<{track:number;key:number}>){return executeDeleteSelection(this.opsHost(),selections);}
 moveSelection(selections:ReadonlyArray<{track:number;key:number}>,deltaTime:number){return executeMoveSelection(this.opsHost(),selections,deltaTime);}
 undoOp():boolean{return executeUndoOp(this.opsHost());}
 clearPending():void{this.session.clearPending();}
 resetEdits():void{this.session.resetEdits();}
 isKeySelected(trackIndex:number,keyIndex:number):boolean{return this.keySelection.isKeySelected(trackIndex,keyIndex);}
 selectedKeysInfo():SelectedAnimationKey[]{return this.keySelection.selectedKeysInfo();}
 selectedKeyInfo(){return this.keySelection.selectedKeyInfo();}
 toggleKeySelection(trackIndex:number,keyIndex:number,pointerHint?:string):boolean{return this.keySelection.toggleKeySelection(trackIndex,keyIndex,pointerHint);}
 selectKeys(selections:ReadonlyArray<{track:number;key:number}>):boolean{return this.keySelection.selectKeys(selections);}
 selectKey(trackIndex:number,keyIndex:number):boolean{return this.keySelection.selectKey(trackIndex,keyIndex);}

 private has(value:InspectionTarget){return !value||!!this.inspection&&(value.kind==='bone'?this.inspection.bones:this.inspection.slots).some(x=>x.name===value.name);}
 unavailable(reason:string){this.model(null,'');this.capture(null,undefined);this.dock.status.textContent=reason;this.dock.status.title=reason;}
 select(value:InspectionTarget){if(this.has(value))this.selection.select(value);}
 fromParts(slot:string|null){this.selection.select(slot?{kind:'slot',name:slot}:null);}
 value(){return this.selection.value();}
 show(view:string){this.dock.show(view);}

 // Editing commands request a refresh without depending on individual view controllers.
 private renderEditorBar(){this.dock.renderEditorBar(this.session.appliedOps);}
 private syncTimelineKeysInPlace(){this.timeline.syncTimelineKeysInPlace();}
 private syncKeyInspectorInPlace(){this.keys.sync();}
 private renderChannels(){this.curves.renderChannels();}

 private syncEffectiveInspection(notifyPreview=true){this.session.syncEffectiveInspection(notifyPreview);}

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
  this.session.at=time;this.session.runtimeDuration=duration;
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
  if(this.disposed)return;
  this.disposed=true;
  this.cancelDrags();
  this.unbindEvents();
  this.stage.dispose();
  releaseHostButtonHandlers(this.options.host);
 }
}
