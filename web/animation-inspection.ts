import type {BoneAdjust,PosedFrame,RigPlayer} from '@rig-c/play';
import {
 boneHierarchy,
 CHANNELS,
 evaluateStoredChannel,
 readAnimationInspection,
 type AnimationInspection,
 type InspectionTarget,
 type InspectionTrack,
} from '../src/animation-inspection.ts';
import {
 AnimationOpBuilder,
 checkAnimationEditGate,
 classifyAnimationTracks,
 cleanMotionNumber,
 findBoneConstraint,
 overlayDraftOnInspection,
 type AnimationEditGate,
 type AnimationSourceOp,
 type EasingTuple,
 type TrackClassification,
} from '../src/animation-ops.ts';
import type {AppliedAnimation} from '../src/applied-context.ts';
import {sourceTextContent} from './i18n.ts';
import type {AnimationSourceView} from './rebuild-client.ts';
import {bindStagePick,domHoverPainter,type StagePick} from './stage-pick.ts';
import {InspectionSelection} from './inspection-selection.ts';
import {animationPreviewAdjust} from './preview.ts';
import {actionButton as button} from './view-controls.ts';
import {formatSeconds} from './format-seconds.ts';
import {isMotionNumber} from '../src/animation-ops-curves.ts';
import type {DraftKey} from './animation-timeline-math.ts';
import type {AnimationView} from './animation-panel-view.ts';
import {AnimationDock} from './animation-panel-dock.ts';
import {AnimationKeyInspector} from './animation-panel-keys.ts';
import {AnimationTimeline} from './animation-panel-timeline.ts';
import {AnimationCurves} from './animation-panel-curves.ts';
import {inspectionBoneMatrix} from './animation-bone-math.ts';
export {buildRulerTicks} from './animation-timeline-math.ts';
export {formatSeconds} from './format-seconds.ts';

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

export interface SelectedAnimationKey {
 animation:string;
 trackIndex:number;
 keyIndex:number;
 pointer:string;
}

export interface AnimationSideState {
 document?:unknown;
 animation?:string;
 baseInspection?:AnimationInspection|null;
 source:AnimationSourceView|null;
 sourceLoaded:boolean;
 sourceFallbackReason:string|null;
 builder:AnimationOpBuilder|null;
 appliedOps:AnimationSourceOp[];
 selectedKey:SelectedAnimationKey|null;
 selectedKeys:SelectedAnimationKey[];
 editorStatus:{text:string;error:boolean};
 poseMode:'rotate'|'translate';
 poseModeLockedByUser:boolean;
 zoom:number;
}

export const ANIMATION_APPLY_ISOLATION_NOTE =
 'An animation Apply builds from the handoff config.json and animations_from file into scratch (rig-parts rig → rigc build → rig-parts check), so it does not carry another kind\'s Apply on the stage.';

function requireReadyBuilder(gate:AnimationEditGate,builder:unknown,source:{available:boolean}|null):{error:string}|null{
 if(!gate.editable)return {error:`${gate.code}: ${gate.reason??'animation is read-only'}`};
 if(!builder||!source?.available)return {error:'ANIMATION_SOURCE_MISSING: animation source is not loaded'};
 return null;
}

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
 private selection:InspectionSelection;
 private picks:HTMLElement;
 private bones=new Map<string,{x:number;y:number;a:number;b:number;c:number;d:number;hasMatrix:boolean}>();
 private frame:PosedFrame|null=null;
 private space=false;
 private stagePick:StagePick|null=null;
 private disposers:(()=>void)[]=[];
 private boneButtons=new Map<string,HTMLButtonElement>();
 private bonePoints=false;

 // Keyed animation editing state (Slice 3 / Slice 3b / Slice 4a / Slice 4b / Slice 4c)
 private source:AnimationSourceView|null=null;
 private sourceLoaded=false;
 private sourceFallbackReason:string|null=null;
 private builder:AnimationOpBuilder|null=null;
 private appliedOps:AnimationSourceOp[]=[];
 private cachedDraftText:string|null=null;
 private cachedDraftDoc:unknown=undefined;
 private cachedTracksKey='';
 private cachedTracks:TrackClassification[]=[];
 private cachedGateKey='';
 private cachedGate:AnimationEditGate|null=null;
 private selectedKey:SelectedAnimationKey|null=null;
 private selectedKeys:SelectedAnimationKey[]=[];
 private lastNonEmptyAnimation='';
 private forceNextModelReload=false;
 private isBusy=false;
 private suppressNextBoneClick=false;
 private draggingStageBone:{
  pointerId:number;
  boneName:string;
  mode:'rotate'|'translate';
  startX:number;
  startY:number;
  moved:boolean;
  undoGroupId:number;
  originWorld:{x:number;y:number};
  parentWorld:{x:number;y:number;a:number;b:number;c:number;d:number};
 }|null=null;

 private readonly dock:AnimationDock;
 private readonly keys:AnimationKeyInspector;
 private readonly timeline:AnimationTimeline;
 private readonly curves:AnimationCurves;

 constructor(private options:AnimationPanelOptions){
  const {host,stage}=options;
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
   draftDocument:()=>this.draftDocument(),
   readDraftTrackKeys:index=>this.readDraftTrackKeys(index),
   autoSyncPoseModeFromProperty:property=>this.autoSyncPoseModeFromProperty(property),
   renderChannels:()=>this.curves.renderChannels(),
  };
  this.dock=new AnimationDock(this,view,ANIMATION_APPLY_ISOLATION_NOTE);
  this.keys=new AnimationKeyInspector(this,view);
  this.timeline=new AnimationTimeline(this,view,this.dock.panes.get('timeline')!,this.keys);
  this.selection=new InspectionSelection(value=>{options.select(value);this.renderSelection();});
  this.curves=new AnimationCurves(this,view,this.timeline,this.keys);
  this.picks=document.createElement('div');this.picks.className='animation-stage-picks';stage.append(this.picks);
  // #330: the click and the hover preview are one hit test (web/stage-pick.ts `pickAt`); the panel only supplies its state.
  this.stagePick=bindStagePick({stage,project:(x,y)=>options.project(x,y),frame:()=>this.frame,enabled:()=>options.enabled(),held:()=>this.space,
   selectable:slot=>this.has({kind:'slot',name:slot}),select:slot=>this.select({kind:'slot',name:slot}),paint:domHoverPainter(this.picks)});
  const key=(e:KeyboardEvent)=>{
   if(options.active?.()===false){if(e.code==='Space'&&e.type==='keyup')this.space=false;return;}
   if(e.code==='Space'){this.space=e.type==='keydown';this.stagePick?.refresh();}
   if(e.type==='keydown'&&(e.key==='Delete'||e.key==='Backspace')&&!this.isBusy){
    const active=document.activeElement as Element|null;
    const inField=active&&typeof active.closest==='function'&&active.closest('input,textarea,select');
    const inHost=active&&typeof this.options.host.contains==='function'&&this.options.host.contains(active);
    if(!inField&&inHost){
     if(this.selectedKeys.length>1){
      e.preventDefault();
      this.deleteSelection();
     }else if(this.selectedKey&&this.selectedKey.animation===this.animation){
      e.preventDefault();
      this.deleteKey(this.selectedKey.trackIndex,this.selectedKey.keyIndex);
     }
    }
   }
  };
  const blur=()=>{this.space=false;if(options.active?.()!==false)this.stagePick?.reset();};
  window.addEventListener('keydown',key);window.addEventListener('keyup',key);window.addEventListener('blur',blur);
  this.disposers.push(()=>{this.stagePick?.dispose();window.removeEventListener('keydown',key);window.removeEventListener('keyup',key);window.removeEventListener('blur',blur);});

  if(typeof ResizeObserver!=='undefined'&&typeof host.closest==='function'){
   const playbackPanel=host.closest<HTMLElement>('[data-inspector-panel]');
   const dockPanel=host.closest<HTMLElement>('.inspector');
   const ro=new ResizeObserver(()=>{this.timeline.syncDockHeight(true);});
   if(playbackPanel)ro.observe(playbackPanel);
   if(dockPanel&&dockPanel!==playbackPanel)ro.observe(dockPanel);
   ro.observe(host);
   this.disposers.push(()=>ro.disconnect());
  }
  this.show('timeline');
  this.dock.renderEditorBar(this.appliedOps);
 }

 stagePoseMode():'rotate'|'translate'{
  return this.poseMode;
 }

 setStagePoseMode(mode:'rotate'|'translate',lockedByUser=true){
  if(mode!=='rotate'&&mode!=='translate')return;
  this.poseMode=mode;
  if(lockedByUser)this.poseModeLockedByUser=true;
  for(const pb of this.dock.poseModeButtons){
   pb.setAttribute('aria-pressed',String(pb.dataset.stagePoseMode===this.poseMode));
  }
  this.redraw();
 }

 private isBoneEditableInMode(boneName:string,mode:'rotate'|'translate'=this.poseMode):boolean{
  if(!this.gateInfo().editable)return false;
  const props=mode==='rotate'?['rotate']:['translate','translatex','translatey'];
  return this.tracksInfo().some(
   c=>c.targetKind==='bone'&&c.target===boneName&&c.editable&&props.includes(c.property),
  );
 }

 private firstEditableTrackIndexForBone(boneName:string,mode:'rotate'|'translate'=this.poseMode):number{
  const props=mode==='rotate'?['rotate']:['translate','translatex','translatey'];
  const hit=this.tracksInfo().find(
   c=>c.targetKind==='bone'&&c.target===boneName&&c.editable&&props.includes(c.property),
  );
  return hit?hit.trackIndex:Number.MAX_SAFE_INTEGER;
 }

 private overlappingBonesFor(boneName:string,maxScreenDistPx:number):string[]{
  const origin=this.bones.get(boneName);
  if(!origin)return [boneName];
  const originScreen=this.options.project(origin.x,origin.y);
  const btn=this.boneButtons.get(boneName);
  const hasRealDomLayout=(btn?.getBoundingClientRect?.().width??0)>0;
  const out:string[]=[];
  for(const [name,p] of this.bones){
   const worldDist=Math.hypot(p.x-origin.x,p.y-origin.y);
   if(worldDist<=1e-3){
    out.push(name);
    continue;
   }
   if(hasRealDomLayout&&maxScreenDistPx>0){
    const sc=this.options.project(p.x,p.y);
    if(Math.hypot(sc.x-originScreen.x,sc.y-originScreen.y)<=maxScreenDistPx){
     out.push(name);
    }
   }
  }
  return out.length>0?out:[boneName];
 }

 private sortOverlappingBones(candidates:readonly string[],mode:'rotate'|'translate'=this.poseMode):string[]{
  const otherMode:'rotate'|'translate'=mode==='rotate'?'translate':'rotate';
  const boneOrder=new Map((this.inspection?.bones??[]).map((b,i)=>[b.name,i]));
  return [...candidates].sort((a,b)=>{
   const aEdit=this.isBoneEditableInMode(a,mode);
   const bEdit=this.isBoneEditableInMode(b,mode);
   if(aEdit!==bEdit)return aEdit?-1:1;
   if(aEdit&&bEdit){
    const ta=this.firstEditableTrackIndexForBone(a,mode);
    const tb=this.firstEditableTrackIndexForBone(b,mode);
    if(ta!==tb)return ta-tb;
   }
   const aOther=this.isBoneEditableInMode(a,otherMode);
   const bOther=this.isBoneEditableInMode(b,otherMode);
   if(aOther!==bOther)return aOther?-1:1;
   return (boneOrder.get(a)??0)-(boneOrder.get(b)??0);
  });
 }

 private resolveBoneForStageDrag(boneName:string,mode:'rotate'|'translate'=this.poseMode):string{
  const selected=this.selection.value();
  const exactGroup=this.overlappingBonesFor(boneName,2);
  const editableExact=this.sortOverlappingBones(
   exactGroup.filter(n=>this.isBoneEditableInMode(n,mode)),
   mode,
  );
  if(editableExact.length>0){
   if(selected?.kind==='bone'&&editableExact.includes(selected.name)){
    return selected.name;
   }
   return editableExact[0]!;
  }
  const hitboxGroup=this.overlappingBonesFor(boneName,12);
  const editableNearby=this.sortOverlappingBones(
   hitboxGroup.filter(n=>this.isBoneEditableInMode(n,mode)),
   mode,
  );
  if(editableNearby.length>0){
   if(selected?.kind==='bone'&&editableNearby.includes(selected.name)){
    return selected.name;
   }
   return editableNearby[0]!;
  }
  return boneName;
 }

 private resolveBoneForStageClick(boneName:string):string{
  const group=this.overlappingBonesFor(boneName,2);
  const candidates=group.length>1?group:this.overlappingBonesFor(boneName,10);
  if(candidates.length<=1)return boneName;
  const ordered=this.sortOverlappingBones(candidates,this.poseMode);
  const selected=this.selection.value();
  const curIdx=selected?.kind==='bone'?ordered.indexOf(selected.name):-1;
  if(curIdx<0)return ordered[0]!;
  return ordered[(curIdx+1)%ordered.length]!;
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
  this.dock.renderEditorBar(this.appliedOps);
  this.renderSelection();
 }

 exportSideState():AnimationSideState{
  return {
   document:this.document,
   animation:this.animation,
   baseInspection:this.baseInspection,
   source:this.source,
   sourceLoaded:this.sourceLoaded,
   sourceFallbackReason:this.sourceFallbackReason,
   builder:this.builder,
   appliedOps:this.appliedOps.map(o=>structuredClone(o)),
   selectedKey:this.selectedKey?{...this.selectedKey}:null,
   selectedKeys:this.selectedKeys.map(k=>({...k})),
   editorStatus:{
    text:this.dock.editorStatus.textContent??'',
    error:this.dock.editorStatus.classList.contains('error'),
   },
   poseMode:this.poseMode,
   poseModeLockedByUser:this.poseModeLockedByUser,
   zoom:this.zoom,
  };
 }

 importSideState(state:AnimationSideState|null){
  this.cancelDrags();
  this.forceNextModelReload=true;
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
   this.appliedOps=state.appliedOps.map(o=>structuredClone(o));
   this.selectedKey=state.selectedKey?{...state.selectedKey}:null;
   this.selectedKeys=state.selectedKeys.map(k=>({...k}));
   this.setEditorStatus(state.editorStatus.text,state.editorStatus.error);
   this.setStagePoseMode(state.poseMode,state.poseModeLockedByUser);
   this.setZoom(state.zoom);
  }
  this.syncEffectiveInspection(true);
  this.dock.renderGateBanner();
  this.dock.renderEditorBar(this.appliedOps);
  this.renderSelection();
 }

 loadSource(source:AnimationSourceView|null,fallbackReason:string|null=null){
  if(this.source?.text!==source?.text)this.cancelDrags();
  this.sourceLoaded=true;
  this.source=source;
  this.sourceFallbackReason=fallbackReason;
  if(source?.available&&source.text){
   if(!this.builder||this.builder.baseText!==source.text){
    const prevOps=this.builder?[...this.builder.ops]:[...this.appliedOps];
    this.builder=new AnimationOpBuilder(source.text,(source.easings??undefined) as Readonly<Record<string,EasingTuple>>|undefined);
    for(const op of prevOps){
     try{this.builder.apply(op);}catch{break;}
    }
   }
  }else{
   this.builder=null;
   this.appliedOps=[];
   this.selectedKey=null;
   this.selectedKeys=[];
  }
  this.syncEffectiveInspection(false);
  this.dock.renderGateBanner();
  this.dock.renderEditorBar(this.appliedOps);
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
  this.frame=null;
  this.bones.clear();
  this.boneButtons.clear();
  this.picks.replaceChildren();
  try{
   this.baseInspection=readAnimationInspection(doc,animation);
   boneHierarchy(this.baseInspection);
   this.syncEffectiveInspection(true);
   this.dock.status.textContent=`${animation||'Setup'} · ${this.inspection!.tracks.length} stored tracks · key times in seconds; frames require a declared clock.`;
   this.dock.status.title=this.dock.status.textContent;
  }catch(e){
   this.dock.status.textContent=e instanceof Error?e.message:String(e);
   this.dock.status.title=this.dock.status.textContent;
  }
  if(this.selection.value()&&!this.has(this.selection.value()))this.selection.select(null);
  this.dock.renderGateBanner();
  this.dock.renderEditorBar(this.appliedOps);
  this.renderTree();
  this.renderSelection();
 }

 private draftDocument():unknown{
  if(!this.builder)return undefined;
  const text=this.builder.text;
  if(text===this.cachedDraftText)return this.cachedDraftDoc;
  this.cachedDraftText=text;
  try{this.cachedDraftDoc=JSON.parse(text);}catch{this.cachedDraftDoc=undefined;}
  return this.cachedDraftDoc;
 }

 gateInfo():AnimationEditGate{
  if(!this.animation){
   return {editable:false,code:'ANIMATION_NOT_IN_SOURCE',reason:'No animation selected.',note:null};
  }
  if(this.animation==='idle'){
   const gate=checkAnimationEditGate('idle',this.source?.path??null,undefined,this.options.hasTurnDial?.());
   return gate.code==='ANIMATION_IDLE_NOT_KEY_EDITABLE'
    ?{...gate,reason:"The producer generates the idle clip, so its keys can't be edited here."}
    :gate;
  }
  const ro=typeof this.options.readOnlyReason==='function'?this.options.readOnlyReason():this.options.readOnlyReason;
  if(ro||!this.options.apply||!this.options.preview){
   return {
    editable:false,
    code:'ANIMATION_COMPARE_READ_ONLY',
    reason:
     ro??
     'keyed animation editing is read-only in comparison sessions until per-side animation rebuild is wired.',
    note:null,
   };
  }
  if(!this.sourceLoaded){
   return {
    editable:false,
    code:'ANIMATION_SOURCE_LOADING',
    reason:'Reading the producer handoff…',
    note:null,
   };
  }
  if(!this.source||!this.source.available||!this.source.text){
   const r=this.source?.reason??this.sourceFallbackReason??'config.json does not declare an "animations_from" motion spec file.';
   const clean=r.replace(/^ANIMATION_SOURCE_MISSING:\s*/,'');
   return {editable:false,code:'ANIMATION_SOURCE_MISSING',reason:clean,note:null};
  }
  const gateKey=`${this.animation}\0${this.source.path??''}\0${this.builder?.text??''}`;
  if(gateKey===this.cachedGateKey&&this.cachedGate)return this.cachedGate;
  const gate=checkAnimationEditGate(this.animation,this.source.path,this.draftDocument());
  this.cachedGateKey=gateKey;
  this.cachedGate=gate;
  return gate;
 }

 tracksInfo():TrackClassification[]{
  const doc=this.draftDocument();
  if(!doc||!this.animation)return [];
  const key=`${this.animation}\0${this.builder?.text??''}`;
  if(key===this.cachedTracksKey)return this.cachedTracks;
  this.cachedTracksKey=key;
  this.cachedTracks=classifyAnimationTracks(doc,this.animation);
  return this.cachedTracks;
 }

 hasUnappliedPreview():boolean{
  if(!this.builder)return false;
  return JSON.stringify(this.builder.ops)!==JSON.stringify(this.appliedOps);
 }

 ops():readonly AnimationSourceOp[]{
  return this.builder?this.builder.ops:[];
 }

 unappliedOps():readonly AnimationSourceOp[]{
  const all=this.ops();
  if(!this.hasUnappliedPreview())return [];
  return all;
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
  if(!this.baseInspection){
   this.inspection=null;
   if(notifyPreview)this.options.preview?.(null,false);
   return;
  }
  const hasPreview=this.hasUnappliedPreview();
  if(hasPreview&&this.builder){
   try{
    this.inspection=overlayDraftOnInspection(
     this.baseInspection,
     this.builder.text,
     (this.source?.easings??undefined) as Readonly<Record<string,EasingTuple>>|undefined,
    );
   }catch{
    this.inspection=this.baseInspection;
   }
  }else{
   this.inspection=this.baseInspection;
  }

  if(this.track&&this.inspection){
   this.track=this.inspection.tracks.find(t=>t.pointer===this.track!.pointer)??this.track;
  }

  if(notifyPreview){
   if(hasPreview&&this.inspection&&this.builder){
    const clss=this.tracksInfo();
    const editedBones=new Set<string>();
    for(const op of [...this.builder.ops,...this.appliedOps]){
     if(op.animation===this.animation){
      const c=clss[op.track];
      if(c&&c.targetKind==='bone'&&c.target)editedBones.add(c.target);
     }
    }
    const adjust=animationPreviewAdjust(this.inspection,editedBones,false);
    this.options.preview?.(adjust,editedBones.size>0);
   }else{
    this.options.preview?.(null,false);
   }
  }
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
  this.dock.renderEditorBar(this.appliedOps);
  this.keys.sync();
  this.curves.renderCurve();
 }

 markApplied(ops:readonly AnimationSourceOp[],statusText:string,isError=false){
  this.appliedOps=ops.map(o=>structuredClone(o));
  this.syncEffectiveInspection(true);
  this.dock.renderEditorBar(this.appliedOps);
  this.timeline.renderTimeline();
  this.curves.renderChannels();
  this.setEditorStatus(statusText,isError);
 }

 /**
  * Reconcile the stage's currently active animation record without wiping pending edits in `this.builder`.
  * When another kind of Apply (Bones, Mesh, Idle, Retarget, Chest, etc.) replaces the stage build, `applied` is `null`
  * and `this.appliedOps` clears to `[]` while `this.builder.ops` stays intact as pending unapplied edits.
  */
 reconcileStageApplied(applied:AppliedAnimation|null,restoredOutcome?:{text:string;error:boolean}|null){
  const nextApplied=applied?applied.ops.map(o=>structuredClone(o)):[];
  if(JSON.stringify(this.appliedOps)!==JSON.stringify(nextApplied)){
   this.appliedOps=nextApplied;
   this.syncEffectiveInspection(true);
   this.dock.renderEditorBar(this.appliedOps);
   this.timeline.renderTimeline();
   this.curves.renderChannels();
  }
  const curStatus=sourceTextContent(this.dock.editorStatus).trim();
  if(applied){
   if(restoredOutcome){
    this.setEditorStatus(restoredOutcome.text,restoredOutcome.error);
   }
  }else if(/^Applied [0-9a-f]{6,}…/.test(curStatus)||(curStatus.startsWith('Applied ')&&curStatus.includes(' with ')&&curStatus.includes('Reset returns to the inspected build'))){
   this.setEditorStatus('',false);
  }
 }

 syncApplied(applied:AppliedAnimation|null){
  this.appliedOps=applied?applied.ops.map(o=>structuredClone(o)):[];
  if(this.source?.available&&this.source.text){
   this.builder=new AnimationOpBuilder(this.source.text,(this.source.easings??undefined) as Readonly<Record<string,EasingTuple>>|undefined);
   for(const op of this.appliedOps){
    try{this.builder.apply(op);}catch{break;}
   }
  }
  this.syncEffectiveInspection(true);
  this.dock.renderEditorBar(this.appliedOps);
  this.renderSelection();
 }

 applyOp(
  op:AnimationSourceOp,
  opts:{skipTimelineDomRebuild?:boolean}={},
 ):{ok:true;ops:readonly AnimationSourceOp[]}|{ok:false;error:string}{
  const bad=requireReadyBuilder(this.gateInfo(),this.builder,this.source);
  if(bad){this.setEditorStatus(bad.error,true);return {ok:false,error:bad.error};}
  try{
   this.options.pause?.();
   this.builder!.apply(op);
   this.syncEffectiveInspection(true);
   this.dock.renderEditorBar(this.appliedOps);
   if(opts.skipTimelineDomRebuild){
    this.timeline.syncTimelineKeysInPlace();
    this.keys.sync();
   }else{
    this.timeline.renderTimeline();
   }
   this.curves.renderChannels();
   this.setEditorStatus(`Applied ${op.op} on ${op.animation} track ${op.track} (${this.builder!.ops.length} pending op(s), preview active).`,false);
   return {ok:true,ops:this.builder!.ops};
  }catch(e){
   const msg=e instanceof Error?e.message:String(e);
   this.setEditorStatus(msg,true);
   return {ok:false,error:msg};
  }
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
  const gate=this.gateInfo();
  if(!gate.editable){
   const err=`${gate.code}: ${gate.reason??'animation is read-only'}`;
   this.setEditorStatus(err,true);
   return {ok:false as const,error:err};
  }
  const clss=this.tracksInfo();
  const cls=clss[trackIndex];
  if(!cls||!cls.editable){
   const err=cls?`ANIMATION_TRACK_READ_ONLY: ${cls.reason}`:`ANIMATION_TRACK_OUT_OF_RANGE: track ${trackIndex}`;
   this.setEditorStatus(err,true);
   return {ok:false as const,error:err};
  }
  let resolvedValue=value;
  if(!resolvedValue){
   const inspTrack=this.inspection?.tracks.find(t=>t.kind==='bone'&&t.target===cls.target&&t.name===cls.property);
   const vals:number[]=[];
   for(let c=0;c<cls.channels;c++){
    const sampled=inspTrack?evaluateStoredChannel(inspTrack,c,time):null;
    if(sampled!==null&&Number.isFinite(sampled)){
     vals.push(cleanMotionNumber(sampled));
    }else{
     const doc=this.draftDocument() as {animations?:Record<string,{tracks?:Array<{keys?:Array<{v?:number[]}>}>}>}|undefined;
     const fallback=doc?.animations?.[this.animation]?.tracks?.[trackIndex]?.keys?.[0]?.v?.[c]??0;
     vals.push(cleanMotionNumber(fallback));
    }
   }
   resolvedValue=vals;
  }
  const res=this.applyOp({
   op:'insert_key',
   animation:this.animation,
   track:trackIndex,
   time,
   value:resolvedValue,
  });
  if(res.ok){
   const rawKeys=this.readDraftTrackKeys(trackIndex);
   const insertedIdx=rawKeys.findIndex(k=>k.t===cleanMotionNumber(time));
   if(insertedIdx>=0){
    const inspTrack=this.inspection?.tracks.find(t=>t.kind==='bone'&&t.target===cls.target&&t.name===cls.property);
    const sel={animation:this.animation,trackIndex,keyIndex:insertedIdx,pointer:inspTrack?.pointer??''};
    this.selectedKey=sel;
    this.selectedKeys=[sel];
    this.autoSyncPoseModeFromProperty(cls.property);
    this.timeline.syncTimelineKeysInPlace();
    this.keys.sync();
   }
  }
  return res;
 }

 deleteKey(trackIndex:number,keyIndex:number){
  const res=this.applyOp({op:'delete_key',animation:this.animation,track:trackIndex,key:keyIndex});
  if(res.ok){
   const rawKeys=this.readDraftTrackKeys(trackIndex);
   if(this.selectedKey&&this.selectedKey.trackIndex===trackIndex){
    if(rawKeys.length===0){
     this.selectedKey=null;
     this.selectedKeys=[];
    }else{
     this.selectedKey={...this.selectedKey,keyIndex:Math.min(keyIndex,rawKeys.length-1)};
     this.selectedKeys=[this.selectedKey];
    }
    this.timeline.syncTimelineKeysInPlace();
    this.keys.sync();
   }
  }
  return res;
 }

 deleteSelection(
  selections?:ReadonlyArray<{track:number;key:number}>,
 ):{ok:true;ops:readonly AnimationSourceOp[]}|{ok:false;error:string}{
  const bad=requireReadyBuilder(this.gateInfo(),this.builder,this.source);
  if(bad){this.setEditorStatus(bad.error,true);return {ok:false,error:bad.error};}
  const targets=
   selections??
   this.selectedKeys
    .filter(s=>s.animation===this.animation)
    .map(s=>({track:s.trackIndex,key:s.keyIndex}));
  if(targets.length===0){
   const err='ANIMATION_KEY_OUT_OF_RANGE: no keys selected to delete';
   this.setEditorStatus(err,true);
   return {ok:false,error:err};
  }
  try{
   this.options.pause?.();
   this.builder!.deleteSelection(this.animation,targets);
   this.selectedKey=null;
   this.selectedKeys=[];
   this.syncEffectiveInspection(true);
   this.dock.renderEditorBar(this.appliedOps);
   this.timeline.renderTimeline();
   this.curves.renderChannels();
   this.setEditorStatus(`Deleted ${targets.length} selected key(s) (${this.builder!.ops.length} pending op(s)).`,false);
   return {ok:true,ops:this.builder!.ops};
  }catch(e){
   const msg=e instanceof Error?e.message:String(e);
   this.setEditorStatus(msg,true);
   return {ok:false,error:msg};
  }
 }

 moveSelection(
  selections:ReadonlyArray<{track:number;key:number}>,
  deltaTime:number,
 ):{ok:true;ops:readonly AnimationSourceOp[]}|{ok:false;error:string}{
  const bad=requireReadyBuilder(this.gateInfo(),this.builder,this.source);
  if(bad){this.setEditorStatus(bad.error,true);return {ok:false,error:bad.error};}
  try{
   this.options.pause?.();
   this.builder!.moveSelection(this.animation,selections,deltaTime);
   this.syncEffectiveInspection(true);
   this.dock.renderEditorBar(this.appliedOps);
   this.timeline.syncTimelineKeysInPlace();
   this.keys.sync();
   this.curves.renderChannels();
   this.setEditorStatus(`Moved ${selections.length} selected key(s) by ${formatSeconds(deltaTime)} s (${this.builder!.ops.length} pending op(s)).`,false);
   return {ok:true,ops:this.builder!.ops};
  }catch(e){
   const msg=e instanceof Error?e.message:String(e);
   this.setEditorStatus(msg,true);
   return {ok:false,error:msg};
  }
 }

 undoOp():boolean{
  if(!this.builder)return false;
  const undone=this.builder.undo();
  if(!undone)return false;
  this.syncEffectiveInspection(true);
  this.dock.renderEditorBar(this.appliedOps);
  this.timeline.renderTimeline();
  this.curves.renderChannels();
  this.setEditorStatus(`Undid last pending op (${this.builder.ops.length} pending op(s) remaining).`,false);
  return true;
 }

 clearPending():void{
  if(!this.builder||!this.source?.text)return;
  this.builder=new AnimationOpBuilder(this.source.text,(this.source.easings??undefined) as Readonly<Record<string,EasingTuple>>|undefined);
  for(const op of this.appliedOps){
   try{this.builder.apply(op);}catch{break;}
  }
  this.syncEffectiveInspection(true);
  this.dock.renderEditorBar(this.appliedOps);
  this.timeline.renderTimeline();
  this.curves.renderChannels();
  this.setEditorStatus('Discarded unapplied animation edits.',false);
 }

 resetEdits():void{
  this.appliedOps=[];
  if(this.source?.available&&this.source.text){
   this.builder=new AnimationOpBuilder(this.source.text,(this.source.easings??undefined) as Readonly<Record<string,EasingTuple>>|undefined);
  }
  this.selectedKey=null;
  this.selectedKeys=[];
  this.syncEffectiveInspection(true);
  this.dock.renderEditorBar(this.appliedOps);
  this.timeline.renderTimeline();
  this.curves.renderChannels();
  this.setEditorStatus('Reset: no pending animation ops.',false);
 }

 isKeySelected(trackIndex:number,keyIndex:number):boolean{
  if(this.selectedKeys.some(s=>s.animation===this.animation&&s.trackIndex===trackIndex&&s.keyIndex===keyIndex)){
   return true;
  }
  return (
   this.selectedKey!==null&&
   this.selectedKey.animation===this.animation&&
   this.selectedKey.trackIndex===trackIndex&&
   this.selectedKey.keyIndex===keyIndex
  );
 }

 selectedKeysInfo():SelectedAnimationKey[]{
  const list=this.selectedKeys.filter(s=>s.animation===this.animation);
  if(list.length>0)return [...list];
  if(this.selectedKey&&this.selectedKey.animation===this.animation)return [this.selectedKey];
  return [];
 }

 private resolveEditableKey(trackIndex:number,keyIndex:number){
  const gate=this.gateInfo();
  if(!gate.editable){this.setEditorStatus(`${gate.code}: ${gate.reason}`,true);return null;}
  const cls=this.tracksInfo()[trackIndex];
  if(!cls){this.setEditorStatus(`ANIMATION_TRACK_OUT_OF_RANGE: track ${trackIndex}`,true);return null;}
  if(!cls.editable){this.setEditorStatus(`ANIMATION_TRACK_READ_ONLY: ${cls.reason}`,true);return null;}
  const k=this.readDraftTrackKeys(trackIndex)[keyIndex];
  if(!k){this.setEditorStatus(`ANIMATION_KEY_OUT_OF_RANGE: key ${keyIndex} on track ${trackIndex}`,true);return null;}
  const inspTrack=this.inspection?.tracks.find(t=>t.kind==='bone'&&t.target===cls.target&&t.name===cls.property)??null;
  return {cls,inspTrack,k};
 }

 toggleKeySelection(trackIndex:number,keyIndex:number,pointerHint?:string):boolean{
  const resolved=this.resolveEditableKey(trackIndex,keyIndex);
  if(!resolved)return false;
  const {cls,inspTrack}=resolved;
  const pointer=pointerHint??inspTrack?.pointer??'';
  const current=this.selectedKeysInfo();
  const existingIdx=current.findIndex(s=>s.trackIndex===trackIndex&&s.keyIndex===keyIndex);
  if(existingIdx>=0){
   current.splice(existingIdx,1);
   this.selectedKeys=current;
   this.selectedKey=current.at(-1)??null;
  }else{
   const entry:SelectedAnimationKey={animation:this.animation,trackIndex,keyIndex,pointer};
   current.push(entry);
   this.selectedKeys=current;
   this.selectedKey=entry;
   this.autoSyncPoseModeFromProperty(cls.property);
  }
  this.timeline.syncTimelineKeysInPlace();
  this.keys.sync();
  this.setEditorStatus(`Selected ${this.selectedKeys.length} key(s) across ${new Set(this.selectedKeys.map(s=>s.trackIndex)).size} track(s).`,false);
  return true;
 }

 selectKeys(selections:ReadonlyArray<{track:number;key:number}>):boolean{
  const gate=this.gateInfo();
  if(!gate.editable){
   this.setEditorStatus(`${gate.code}: ${gate.reason}`,true);
   return false;
  }
  const clss=this.tracksInfo();
  const next:SelectedAnimationKey[]=[];
  const seen=new Set<string>();
  const skippedReadonly=new Set<string>();
  for(const sel of selections){
   const cls=clss[sel.track];
   if(!cls)continue;
   if(!cls.editable){
    skippedReadonly.add(`${cls.target}.${cls.property}`);
    continue;
   }
   const rawKeys=this.readDraftTrackKeys(sel.track);
   if(!rawKeys[sel.key])continue;
   const id=`${sel.track}:${sel.key}`;
   if(seen.has(id))continue;
   seen.add(id);
   const inspTrack=this.inspection?.tracks.find(t=>t.kind==='bone'&&t.target===cls.target&&t.name===cls.property)??null;
   next.push({animation:this.animation,trackIndex:sel.track,keyIndex:sel.key,pointer:inspTrack?.pointer??''});
  }
  this.selectedKeys=next;
  this.selectedKey=next.at(-1)??null;
  if(this.selectedKey){
   const lastCls=clss[this.selectedKey.trackIndex];
   this.autoSyncPoseModeFromProperty(lastCls?.property);
  }
  this.timeline.syncTimelineKeysInPlace();
  this.keys.sync();
  if(skippedReadonly.size>0){
   this.setEditorStatus(
    `Selected ${next.length} editable key(s); skipped read-only track(s): ${[...skippedReadonly].join(', ')} (ANIMATION_TRACK_READ_ONLY).`,
    false,
   );
  }else{
   this.setEditorStatus(`Selected ${next.length} key(s) across ${new Set(next.map(s=>s.trackIndex)).size} track(s).`,false);
  }
  return next.length>0;
 }

 selectKey(trackIndex:number,keyIndex:number):boolean{
  const resolved=this.resolveEditableKey(trackIndex,keyIndex);
  if(!resolved)return false;
  const {cls,inspTrack,k}=resolved;
  const curTarget=this.selection.value();
  if(curTarget&&(curTarget.kind!==cls.targetKind||curTarget.name!==cls.target)){
   this.selection.select(null);
  }
  const sel={animation:this.animation,trackIndex,keyIndex,pointer:inspTrack?.pointer??''};
  this.selectedKey=sel;
  this.selectedKeys=[sel];
  this.autoSyncPoseModeFromProperty(cls.property);
  if(inspTrack){
   this.track=inspTrack;
   this.channel=0;
   this.curves.renderChannels();
  }
  if(k.t>=0&&k.t<=this.runtimeDuration){
   this.options.seek(k.t);
  }
  this.timeline.syncTimelineKeysInPlace();
  this.keys.sync();
  return true;
 }

 selectedKeyInfo(){
  if(!this.selectedKey||this.selectedKey.animation!==this.animation)return null;
  const clss=this.tracksInfo();
  const cls=clss[this.selectedKey.trackIndex];
  if(!cls||!cls.editable)return null;
  const rawKeys=this.readDraftTrackKeys(this.selectedKey.trackIndex);
  const k=rawKeys[this.selectedKey.keyIndex];
  if(!k)return null;
  const spec=CHANNELS[cls.property]??[];
  return {
   animation:this.animation,
   trackIndex:this.selectedKey.trackIndex,
   keyIndex:this.selectedKey.keyIndex,
   bone:cls.target,
   property:cls.property,
   time:k.t,
   values:[...k.v],
   channels:spec.map((ch,idx)=>({index:idx,field:ch.field,local:ch.local,value:k.v[idx]!})),
  };
 }

 private readDraftTrackKeys(trackIndex:number):DraftKey[]{
  const doc=this.draftDocument() as {animations?:Record<string,{tracks?:Array<{keys?:DraftKey[]}>}>}|undefined;
  const keys=doc?.animations?.[this.animation]?.tracks?.[trackIndex]?.keys;
  return Array.isArray(keys)?keys:[];
 }

 private has(value:InspectionTarget){return !value||!!this.inspection&&(value.kind==='bone'?this.inspection.bones:this.inspection.slots).some(x=>x.name===value.name);}
 unavailable(reason:string){this.model(null,'');this.capture(null,undefined);this.dock.status.textContent=reason;}
 select(value:InspectionTarget){if(this.has(value))this.selection.select(value);}
 fromParts(slot:string|null){this.selection.select(slot?{kind:'slot',name:slot}:null);}
 value(){return this.selection.value();}
 show(view:string){this.dock.show(view);}

 private renderSelection(){
  const selected=this.selection.value();this.options.host.dataset.selectedKind=selected?.kind??'';this.options.host.dataset.selectedName=selected?.name??'';
  for(const b of this.options.host.querySelectorAll<HTMLButtonElement>('[data-tree-kind]'))b.setAttribute('aria-pressed',String(b.dataset.treeKind===selected?.kind&&b.dataset.treeName===selected?.name));
  this.timeline.renderTimeline();this.curves.renderChannels();this.redraw();
 }

 private renderTree(){
  const pane=this.dock.panes.get('tree')!;pane.replaceChildren();if(!this.inspection)return;
  pane.append(button('Whole rig',()=>this.select(null)));const root=document.createElement('ul');root.className='animation-tree';pane.append(root);const parents=new Map<string,HTMLElement>();
  for(const b of boneHierarchy(this.inspection)){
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
  this.draggingStageBone=null;
 }

 boneWorldMatrix(boneName:string):{x:number;y:number;a:number;b:number;c:number;d:number}{
  const captured=this.bones.get(boneName);
  if(captured&&captured.hasMatrix){
   return {x:captured.x,y:captured.y,a:captured.a,b:captured.b,c:captured.c,d:captured.d};
  }
  if(!this.inspection)return {x:captured?.x??0,y:captured?.y??0,a:1,b:0,c:0,d:1};
  return inspectionBoneMatrix(this.inspection,boneName,this.at);
 }

 private clientToWorld(clientX:number,clientY:number):{x:number;y:number}{
  const pickRect=this.picks.getBoundingClientRect();
  const rect=pickRect.width>0?pickRect:this.options.stage.getBoundingClientRect();
  const p0=this.options.project(0,0);
  const px=this.options.project(1,0);
  const py=this.options.project(0,1);
  const sx=px.x-p0.x||1;
  const sy=py.y-p0.y||1;
  return {
   x:(clientX-rect.left-p0.x)/sx,
   y:(clientY-rect.top-p0.y)/sy,
  };
 }

 /**
  * Pose `boneName` on stage in `mode` ('rotate' or 'translate') at viewport client coordinates
  * `(clientX, clientY)`. When the playhead sits on an existing key (within 5e-4 s), sets that key's
  * value; otherwise inserts a key at the playhead (`this.at`) and sets it as one undo group.
  */
 poseBoneOnStage(
  boneName:string,
  mode:'rotate'|'translate',
  clientX:number,
  clientY:number,
  gesture?:{
   undoGroupId:number;
   originWorld:{x:number;y:number};
   parentWorld:{x:number;y:number;a:number;b:number;c:number;d:number};
  },
 ):{ok:true;ops:readonly AnimationSourceOp[]}|{ok:false;error:string}{
  const gate=this.gateInfo();
  if(!gate.editable){
   const err=`${gate.code}: ${gate.reason??'animation is read-only'}`;
   this.setEditorStatus(err,true);
   return {ok:false,error:err};
  }
  if(!this.builder||!this.source?.available||!this.inspection){
   const err='ANIMATION_SOURCE_MISSING: animation source is not loaded';
   this.setEditorStatus(err,true);
   return {ok:false,error:err};
  }
  const setup=this.inspection.bones.find(b=>b.name===boneName);
  if(!setup){
   const err=`ANIMATION_BONE_NO_TRACK: unknown bone "${boneName}"`;
   this.setEditorStatus(err,true);
   return {ok:false,error:err};
  }
  const clss=this.tracksInfo();
  const boneTracks=clss.filter(c=>c.targetKind==='bone'&&c.target===boneName);
  const matchingProps=mode==='rotate'?['rotate']:['translate','translatex','translatey'];
  const matchingTracks=boneTracks.filter(c=>matchingProps.includes(c.property));
  const readonlyMatch=matchingTracks.find(c=>!c.editable);
  if(readonlyMatch){
   const err=`ANIMATION_TRACK_READ_ONLY: ${readonlyMatch.reason}`;
   this.setEditorStatus(err,true);
   return {ok:false,error:err};
  }
  // Also check if compiled inspection has a bone track for this property that is missing from source
  const editableMatches=matchingTracks.filter(c=>c.editable);
  if(editableMatches.length===0){
   const constraint=findBoneConstraint(this.document,boneName);
   if(constraint){
    const err=`ANIMATION_BONE_CONSTRAINED: bone "${boneName}" is driven by ${constraint.kind} constraint "${constraint.name}" and cannot be posed directly on stage`;
    this.setEditorStatus(err,true);
    return {ok:false,error:err};
   }
   const compiledOnly=this.inspection.tracks.find(
    t=>t.kind==='bone'&&t.target===boneName&&matchingProps.includes(t.name),
   );
   if(compiledOnly){
    const err=`ANIMATION_TRACK_READ_ONLY: bone track "${boneName}.${compiledOnly.name}" is not an editable source track in ${this.source.path??'animations_from'}`;
    this.setEditorStatus(err,true);
    return {ok:false,error:err};
   }
   const err=`ANIMATION_BONE_NO_TRACK: bone "${boneName}" has no editable "${mode}" track in animation "${this.animation}" (${this.source.path??'animations_from'})`;
   this.setEditorStatus(err,true);
   return {ok:false,error:err};
  }

  const worldPt=this.clientToWorld(clientX,clientY);
  const parentWorld=
   gesture?.parentWorld??
   (setup.parent?this.boneWorldMatrix(setup.parent):{x:0,y:0,a:1,b:0,c:0,d:1});
  const originWorld=gesture?.originWorld??this.boneWorldMatrix(boneName);
  const det=parentWorld.a*parentWorld.d-parentWorld.b*parentWorld.c;

  let targetOps:Array<{trackIndex:number;property:string;channel?:number;value:number|readonly number[]}>=[];

  if(mode==='rotate'){
   const rotTrack=editableMatches.find(c=>c.property==='rotate')!;
   const vx=worldPt.x-originWorld.x;
   const vy=worldPt.y-originWorld.y;
   if(Math.hypot(vx,vy)<1e-6){
    return {ok:true,ops:this.builder.ops};
   }
   const lvx=Math.abs(det)>1e-8?(parentWorld.d*vx-parentWorld.b*vy)/det:vx;
   const lvy=Math.abs(det)>1e-8?(-parentWorld.c*vx+parentWorld.a*vy)/det:vy;
   const angleDeg=Math.atan2(lvy,lvx)*(180/Math.PI);
   const rawDelta=angleDeg-(setup.rotation??0);
   const wrapped=((((rawDelta+180)%360)+360)%360)-180;
   const rotVal=cleanMotionNumber(wrapped);
   targetOps=[{trackIndex:rotTrack.trackIndex,property:'rotate',value:[rotVal]}];
  }else{
   const dx=worldPt.x-parentWorld.x;
   const dy=worldPt.y-parentWorld.y;
   const localX=Math.abs(det)>1e-8?(parentWorld.d*dx-parentWorld.b*dy)/det:dx;
   const localY=Math.abs(det)>1e-8?(-parentWorld.c*dx+parentWorld.a*dy)/det:dy;
   const trackValX=cleanMotionNumber(localX-(setup.x??0));
   const trackValY=cleanMotionNumber(localY-(setup.y??0));
   const tr2d=editableMatches.find(c=>c.property==='translate');
   if(tr2d){
    targetOps=[{trackIndex:tr2d.trackIndex,property:'translate',value:[trackValX,trackValY]}];
   }else{
    const trx=editableMatches.find(c=>c.property==='translatex');
    const tryTrack=editableMatches.find(c=>c.property==='translatey');
    if(trx)targetOps.push({trackIndex:trx.trackIndex,property:'translatex',value:[trackValX]});
    if(tryTrack)targetOps.push({trackIndex:tryTrack.trackIndex,property:'translatey',value:[trackValY]});
   }
  }

  const groupId=gesture?.undoGroupId??this.builder.beginUndoGroup();
  const savedText=this.builder.text;
  try{
   this.options.pause?.();
   if(gesture){
    this.builder.unwindUndoGroup(groupId);
   }
   let keyCountChanged=false;
   const playheadTime=cleanMotionNumber(this.at);
   this.builder.withUndoGroup(groupId,()=>{
    for(const item of targetOps){
     const beforeKeys=this.readDraftTrackKeys(item.trackIndex);
     const existingIdx=beforeKeys.findIndex(k=>Math.abs(k.t-playheadTime)<=5e-4);
     const arrVal=Array.isArray(item.value)?item.value:[item.value as number];
     if(existingIdx>=0){
      this.builder!.apply({
       op:'set_key_value',
       animation:this.animation,
       track:item.trackIndex,
       key:existingIdx,
       value:arrVal,
      });
      const inspTrack=this.inspection?.tracks.find(t=>t.kind==='bone'&&t.target===boneName&&t.name===item.property);
      const sel={animation:this.animation,trackIndex:item.trackIndex,keyIndex:existingIdx,pointer:inspTrack?.pointer??''};
      this.selectedKey=sel;
      this.selectedKeys=[sel];
     }else{
      this.builder!.apply({
       op:'insert_key',
       animation:this.animation,
       track:item.trackIndex,
       time:playheadTime,
       value:arrVal,
      });
      const afterKeys=this.readDraftTrackKeys(item.trackIndex);
      const newIdx=afterKeys.findIndex(k=>Math.abs(k.t-playheadTime)<=5e-4);
      const inspTrack=this.inspection?.tracks.find(t=>t.kind==='bone'&&t.target===boneName&&t.name===item.property);
      if(newIdx>=0){
       const sel={animation:this.animation,trackIndex:item.trackIndex,keyIndex:newIdx,pointer:inspTrack?.pointer??''};
       this.selectedKey=sel;
       this.selectedKeys=[sel];
      }
      const domLaneKeys=this.options.host.querySelectorAll(`.animation-key[data-source-track="${item.trackIndex}"]`).length;
      if(domLaneKeys!==afterKeys.length)keyCountChanged=true;
     }
    }
   });
   this.syncEffectiveInspection(true);
   this.dock.renderEditorBar(this.appliedOps);
   if(keyCountChanged){
    this.timeline.renderTimeline();
   }else{
    this.timeline.syncTimelineKeysInPlace();
    this.keys.sync();
   }
   this.curves.renderChannels();
   this.setEditorStatus(
    `Posed bone "${boneName}" (${mode}) at ${formatSeconds(playheadTime)} s (${this.builder.ops.length} pending op(s), preview active).`,
    false,
   );
   return {ok:true,ops:this.builder.ops};
  }catch(e){
   if(this.builder.text!==savedText&&gesture){
    this.builder.unwindUndoGroup(groupId);
   }
   const msg=e instanceof Error?e.message:String(e);
   this.setEditorStatus(msg,true);
   return {ok:false,error:msg};
  }
 }

 private bindStageBoneDrag(btn:HTMLButtonElement,boneName:string){
  btn.addEventListener('pointerdown',e=>{
   if(!e.isPrimary||e.button!==0||this.isBusy||this.space)return;
   e.stopPropagation();
   const mode:'rotate'|'translate'=e.altKey?(this.poseMode==='rotate'?'translate':'rotate'):this.poseMode;
   const targetBone=this.resolveBoneForStageDrag(boneName,mode);
   const setup=this.inspection?.bones.find(b=>b.name===targetBone);
   const originWorld=this.boneWorldMatrix(targetBone);
   const parentWorld=setup?.parent?this.boneWorldMatrix(setup.parent):{x:0,y:0,a:1,b:0,c:0,d:1};
   const undoGroupId=this.builder?this.builder.beginUndoGroup():1;
   this.draggingStageBone={
    pointerId:e.pointerId,
    boneName:targetBone,
    mode,
    startX:e.clientX,
    startY:e.clientY,
    moved:false,
    undoGroupId,
    originWorld:{x:originWorld.x,y:originWorld.y},
    parentWorld,
   };
   btn.setPointerCapture?.(e.pointerId);
  });

  btn.addEventListener('pointermove',e=>{
   const drag=this.draggingStageBone;
   if(!drag||drag.pointerId!==e.pointerId)return;
   if(!drag.moved&&Math.hypot(e.clientX-drag.startX,e.clientY-drag.startY)<2)return;
   if(!drag.moved){
    drag.moved=true;
    this.suppressNextBoneClick=true;
    this.select({kind:'bone',name:drag.boneName});
   }
   const activeMode:'rotate'|'translate'=e.altKey?(this.poseMode==='rotate'?'translate':'rotate'):drag.mode;
   this.poseBoneOnStage(drag.boneName,activeMode,e.clientX,e.clientY,{
    undoGroupId:drag.undoGroupId,
    originWorld:drag.originWorld,
    parentWorld:drag.parentWorld,
   });
  });

  const endBoneDrag=(e:PointerEvent)=>{
   const drag=this.draggingStageBone;
   if(!drag||drag.pointerId!==e.pointerId)return;
   this.draggingStageBone=null;
   if(btn.hasPointerCapture?.(e.pointerId))btn.releasePointerCapture(e.pointerId);
   if(drag.moved){
    e.preventDefault();
    setTimeout(()=>{this.suppressNextBoneClick=false;},0);
   }
  };
  btn.addEventListener('pointerup',endBoneDrag);
  btn.addEventListener('pointercancel',endBoneDrag);
 }

 capture(player:Pick<RigPlayer,'bone'>|null,frame:PosedFrame|undefined){
  this.frame=frame??null;this.bones.clear();
  for(const b of player&&frame?this.inspection?.bones??[]:[]){
   try{
    const p=player!.bone(b.name) as {x:number;y:number;active:boolean;a?:number;b?:number;c?:number;d?:number};
    if(p.active){
     const hasMatrix=typeof p.a==='number'&&typeof p.b==='number'&&typeof p.c==='number'&&typeof p.d==='number';
     this.bones.set(b.name,{
      x:p.x,
      y:p.y,
      a:hasMatrix?p.a!:1,
      b:hasMatrix?p.b!:0,
      c:hasMatrix?p.c!:0,
      d:hasMatrix?p.d!:1,
      hasMatrix,
     });
    }
   }catch{/* unavailable bones have no stage handle */}
  }
  this.redraw();
 }

 redraw(bonePoints=this.bonePoints){
  this.bonePoints=bonePoints;
  for(const [name,node]of this.boneButtons)if(!this.bones.has(name)){node.remove();this.boneButtons.delete(name);}
  const {stage}=this.options,selected=this.selection.value();
  stage.dataset.heldFrame=this.frame?'available':'unavailable';
  stage.dataset.selectedKind=selected?.kind??'';
  stage.dataset.selectedName=selected?.name??'';
  const enabled=this.options.enabled();
  this.picks.hidden=!enabled;
  this.stagePick?.refresh();
  const otherMode:'rotate'|'translate'=this.poseMode==='rotate'?'translate':'rotate';
  let order=0;
  for(const [name,p]of this.bones){
   let b=this.boneButtons.get(name);
   if(!b){
    b=button('',()=>{
     if(this.suppressNextBoneClick){
      this.suppressNextBoneClick=false;
      return;
     }
     const targetName=this.resolveBoneForStageClick(name);
     this.select({kind:'bone',name:targetName});
    });
    b.className='animation-bone-pick';
    b.title=`Select or drag bone ${name}`;
    b.setAttribute('aria-label',`Select bone ${name}`);
    b.dataset.bone=name;
    this.bindStageBoneDrag(b,name);
    this.boneButtons.set(name,b);
    this.picks.append(b);
   }
   const isSelected=selected?.kind==='bone'&&selected.name===name;
   const visible=enabled&&(bonePoints||isSelected);
   // #347: placed on every played frame; write only what changed.
   const hidden=!bonePoints&&!isSelected,pressed=String(isSelected);
   if(b.hidden!==hidden)b.hidden=hidden;
   if(b.getAttribute('aria-pressed')!==pressed)b.setAttribute('aria-pressed',pressed);
   if(!visible){
    order++;
    continue;
   }
   const editableNow=this.isBoneEditableInMode(name,this.poseMode);
   const editableOther=this.isBoneEditableInMode(name,otherMode);
   b.dataset.poseEditable=editableNow?'true':editableOther?'other':'false';
   const zRank=isSelected&&editableNow
    ?500
    :editableNow
    ?400-Math.min(90,this.firstEditableTrackIndexForBone(name,this.poseMode))
    :isSelected||editableOther
    ?200+order
    :100+order;
   order++;
   b.style.zIndex=String(zRank);
   const at=this.options.project(p.x,p.y);
   b.style.left=`${at.x}px`;
   b.style.top=`${at.y}px`;
  }
 }

 dispose(){for(const dispose of this.disposers)dispose();this.picks.remove();}
}
