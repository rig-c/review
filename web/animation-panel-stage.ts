import type {PosedFrame,RigPlayer} from '@rig-c/play';
import type {AnimationInspection,InspectionTarget} from '../src/animation-inspection.ts';
import {cleanMotionNumber,findBoneConstraint,type AnimationOpBuilder,type AnimationSourceOp,type TrackClassification} from '../src/animation-ops.ts';
import type {AnimationInspectionPanel,SelectedAnimationKey} from './animation-inspection.ts';
import type {AnimationView} from './animation-panel-view.ts';
import {bindStagePick,domHoverPainter,stageWorld,type StagePick} from './stage-pick.ts';
import {AnimationBoneTargets} from './animation-bone-targets.ts';
import {inspectionBoneMatrix,poseTargets} from './animation-bone-math.ts';
import {actionButton as button} from './view-controls.ts';
import {formatSeconds} from './format-seconds.ts';

type Actions=Pick<AnimationInspectionPanel,'gateInfo'|'tracksInfo'|'setEditorStatus'|'value'|'select'|'stagePoseMode'>;
type View=Pick<AnimationView,'at'|'animation'|'inspection'|'options'|'source'|'builder'|'readDraftTrackKeys'|'selectedKey'|'selectedKeys'|'isBusy'>;
type PoseMode='rotate'|'translate';
type Matrix=ReturnType<typeof inspectionBoneMatrix>;
export type PoseGesture={
 undoGroupId:number;
 originWorld:{x:number;y:number};
 parentWorld:Matrix;
};

function poseTracks(inspection:AnimationInspection,document:unknown,tracks:TrackClassification[],
 boneName:string,mode:PoseMode,animation:string,path:string){
 const setup=inspection.bones.find(b=>b.name===boneName);
 if(!setup)throw new Error(`ANIMATION_BONE_NO_TRACK: unknown bone "${boneName}"`);
 const properties=mode==='rotate'?['rotate']:['translate','translatex','translatey'];
 const matches=tracks.filter(c=>c.targetKind==='bone'&&c.target===boneName&&properties.includes(c.property));
 const locked=matches.find(c=>!c.editable);
 if(locked)throw new Error(`ANIMATION_TRACK_READ_ONLY: ${locked.reason}`);
 if(matches.length)return {setup,matches};
 const constraint=findBoneConstraint(document,boneName);
 if(constraint)throw new Error(`ANIMATION_BONE_CONSTRAINED: bone "${boneName}" is driven by ${constraint.kind} constraint "${constraint.name}" and cannot be posed directly on stage`);
 const compiledOnly=inspection.tracks.find(t=>t.kind==='bone'&&t.target===boneName&&properties.includes(t.name));
 if(compiledOnly)throw new Error(`ANIMATION_TRACK_READ_ONLY: bone track "${boneName}.${compiledOnly.name}" is not an editable source track in ${path}`);
 throw new Error(`ANIMATION_BONE_NO_TRACK: bone "${boneName}" has no editable "${mode}" track in animation "${animation}" (${path})`);
}

/** Stage handles and hit tests share the same captured frame and live panel selection. */
export class AnimationStage {
 private readonly picks:HTMLElement;
 private readonly stagePick:StagePick;
 private readonly bones=new Map<string,Matrix&{hasMatrix:boolean}>();
 private frame:PosedFrame|null=null;
 private readonly boneButtons=new Map<string,HTMLButtonElement>();
 private bonePoints=false;
 private suppressNextBoneClick=false;
 private suppressClickTimer:ReturnType<typeof setTimeout>|null=null;
 private disposed=false;
 private draggingStageBone:(PoseGesture&{
  pointerId:number;
  boneName:string;
  mode:PoseMode;
  startX:number;
  startY:number;
  moved:boolean;
  button:HTMLButtonElement;
 })|null=null;
 private readonly targets=new AnimationBoneTargets({
  bones:()=>this.bones,inspection:()=>this.view.inspection,selection:()=>this.panel.value(),
  hasLayout:name=>(this.boneButtons.get(name)?.getBoundingClientRect?.().width??0)>0,
  project:(x,y)=>this.view.options.project(x,y),
  editable:()=>this.panel.gateInfo().editable,tracks:()=>this.panel.tracksInfo(),
 });

 constructor(private readonly panel:Actions,private readonly view:View,private readonly held:()=>boolean,
  has:(target:InspectionTarget)=>boolean,private readonly model:()=>unknown,
  private readonly refresh:(rebuild:boolean)=>void){
  const {options}=view,{stage}=options;
  this.picks=document.createElement('div');this.picks.className='animation-stage-picks';stage.append(this.picks);
  // #330: the click and the hover preview are one hit test (web/stage-pick.ts `pickAt`); the panel only supplies its state.
  this.stagePick=bindStagePick({stage,project:(x,y)=>options.project(x,y),frame:()=>this.frame,enabled:()=>options.enabled(),held:this.held,
   selectable:slot=>has({kind:'slot',name:slot}),select:slot=>panel.select({kind:'slot',name:slot}),paint:domHoverPainter(this.picks)});
 }

 refreshPick(){this.stagePick.refresh();}
 resetPick(){this.stagePick.reset();}

 clear(){
  this.stagePick.reset();
  this.frame=null;
  this.bones.clear();
  this.boneButtons.clear();
  this.picks.replaceChildren();
 }

 private clearSuppressClickTimer(){
  if(this.suppressClickTimer!==null){clearTimeout(this.suppressClickTimer);this.suppressClickTimer=null;}
 }

 cancelDrag(){
  const drag=this.draggingStageBone;
  this.draggingStageBone=null;
  this.clearSuppressClickTimer();
  this.suppressNextBoneClick=false;
  if(drag?.button.hasPointerCapture?.(drag.pointerId))drag.button.releasePointerCapture(drag.pointerId);
 }

 selectionChanged(target:InspectionTarget){
  const drag=this.draggingStageBone;
  // A drag selects its own bone at the movement threshold.
  if(!drag?.moved||target?.kind!=='bone'||target.name!==drag.boneName)this.cancelDrag();
 }

 boneWorldMatrix(boneName:string):{x:number;y:number;a:number;b:number;c:number;d:number}{
  const captured=this.bones.get(boneName);
  if(captured&&captured.hasMatrix){
   return {x:captured.x,y:captured.y,a:captured.a,b:captured.b,c:captured.c,d:captured.d};
  }
  if(!this.view.inspection)return {x:captured?.x??0,y:captured?.y??0,a:1,b:0,c:0,d:1};
  return inspectionBoneMatrix(this.view.inspection,boneName,this.view.at);
 }

 private parentMatrix(parent?:string|null):Matrix{
  return parent?this.boneWorldMatrix(parent):{x:0,y:0,a:1,b:0,c:0,d:1};
 }

 /** Commit all axes together. A refused sample must retain the last good drag and its selection. */
 private writePose(builder:AnimationOpBuilder,boneName:string,targets:NonNullable<ReturnType<typeof poseTargets>>,time:number,gesture?:PoseGesture){
  const {animation,inspection,options}=this.view;
  const group=gesture?.undoGroupId??builder.beginUndoGroup();
  return builder.withUndoGroup(group,()=>{
   if(gesture)builder.unwindUndoGroup(group);
   let rebuild=false;
   let selected:SelectedAnimationKey|null=null;
   for(const item of targets){
    const track=item.trackIndex;
    const value=typeof item.value==='number'?[item.value]:item.value;
    const atPlayhead=(k:{t:number})=>Math.abs(k.t-time)<=5e-4;
    let key=this.view.readDraftTrackKeys(track).findIndex(atPlayhead);
    if(key>=0){
     builder.apply({op:'set_key_value',animation,track,key,value});
    }else{
     builder.apply({op:'insert_key',animation,track,time,value});
     const after=this.view.readDraftTrackKeys(track);
     key=after.findIndex(atPlayhead);
     if(options.host.querySelectorAll(`.animation-key[data-source-track="${track}"]`).length!==after.length)rebuild=true;
    }
    const source=inspection?.tracks.find(t=>t.kind==='bone'&&t.target===boneName&&t.name===item.property);
    if(key>=0)selected={animation,trackIndex:track,keyIndex:key,pointer:source?.pointer??''};
   }
   return {rebuild,selected};
  });
 }

 poseBoneOnStage(boneName:string,mode:PoseMode,clientX:number,clientY:number,gesture?:PoseGesture):
  {ok:true;ops:readonly AnimationSourceOp[]}|{ok:false;error:string}{
  const gate=this.panel.gateInfo();
  const {builder,source,inspection,options,animation}=this.view;
  try{
   if(!gate.editable)throw new Error(`${gate.code}: ${gate.reason??'animation is read-only'}`);
   if(!builder||!source?.available||!inspection)throw new Error('ANIMATION_SOURCE_MISSING: animation source is not loaded');
   const {setup,matches}=poseTracks(inspection,this.model(),this.panel.tracksInfo(),boneName,mode,animation,source.path??'animations_from');
   const rect=this.picks.getBoundingClientRect();
   const world=stageWorld(rect.width>0?rect:options.stage.getBoundingClientRect(),(x,y)=>options.project(x,y),clientX,clientY);
   if(!Number.isFinite(world.x)||!Number.isFinite(world.y)){
    throw new Error(`ANIMATION_NUMBER_NONFINITE: ${!Number.isFinite(world.x)?world.x:world.y}`);
   }
   const parent=gesture?.parentWorld??this.parentMatrix(setup.parent);
   const origin=gesture?.originWorld??this.boneWorldMatrix(boneName);
   const targets=poseTargets(mode,matches,setup,world,origin,parent);
   if(!targets)return {ok:true,ops:builder.ops};
   options.pause?.();
   const time=cleanMotionNumber(this.view.at);
   const {rebuild,selected}=this.writePose(builder,boneName,targets,time,gesture);
   if(selected){
    this.view.selectedKey=selected;
    this.view.selectedKeys=[selected];
   }
   this.refresh(rebuild);
   const ops=builder.ops;
   this.panel.setEditorStatus(
    `Posed bone "${boneName}" (${mode}) at ${formatSeconds(time)} s (${ops.length} pending op(s), preview active).`,false,
   );
   return {ok:true,ops};
  }catch(e){
   const error=e instanceof Error?e.message:String(e);
   this.panel.setEditorStatus(error,true);
   return {ok:false,error};
  }
 }

 private bindStageBoneDrag(btn:HTMLButtonElement,boneName:string){
  btn.addEventListener('pointerdown',e=>{
   if(!e.isPrimary||e.button!==0||this.view.isBusy||this.held())return;
   e.stopPropagation();
   this.clearSuppressClickTimer();
   this.suppressNextBoneClick=false;
   const poseMode=this.panel.stagePoseMode();
   const mode:'rotate'|'translate'=e.altKey?(poseMode==='rotate'?'translate':'rotate'):poseMode;
   const targetBone=this.targets.resolveBoneForStageDrag(boneName,mode);
   const setup=this.view.inspection?.bones.find(b=>b.name===targetBone);
   const originWorld=this.boneWorldMatrix(targetBone);
   const parentWorld=this.parentMatrix(setup?.parent);
   const undoGroupId=this.view.builder?.beginUndoGroup()??1;
   this.draggingStageBone={
    pointerId:e.pointerId,button:btn,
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
   if(!drag||drag.button!==btn||drag.pointerId!==e.pointerId)return;
   if(!drag.moved&&Math.hypot(e.clientX-drag.startX,e.clientY-drag.startY)<2)return;
   if(!drag.moved){
    drag.moved=true;
    this.suppressNextBoneClick=true;
    this.panel.select({kind:'bone',name:drag.boneName});
   }
   if(this.draggingStageBone!==drag)return;
   const poseMode=this.panel.stagePoseMode();
   const activeMode:'rotate'|'translate'=e.altKey?(poseMode==='rotate'?'translate':'rotate'):drag.mode;
   this.poseBoneOnStage(drag.boneName,activeMode,e.clientX,e.clientY,drag);
  });

  const endBoneDrag=(e:PointerEvent)=>{
   const drag=this.draggingStageBone;
   if(!drag||drag.button!==btn||drag.pointerId!==e.pointerId)return;
   this.draggingStageBone=null;
   if(btn.hasPointerCapture?.(e.pointerId))btn.releasePointerCapture(e.pointerId);
   if(drag.moved){
    e.preventDefault();
    this.clearSuppressClickTimer();
    if(!this.disposed){
     this.suppressClickTimer=setTimeout(()=>{
      this.suppressClickTimer=null;
      this.suppressNextBoneClick=false;
     },0);
    }
   }
  };
  btn.addEventListener('pointerup',endBoneDrag);
  btn.addEventListener('pointercancel',endBoneDrag);
 }

 capture(player:Pick<RigPlayer,'bone'>|null,frame:PosedFrame|undefined){
  this.frame=frame??null;this.bones.clear();
  for(const b of player&&frame?this.view.inspection?.bones??[]:[]){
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
  const {stage}=this.view.options,selected=this.panel.value();
  stage.dataset.heldFrame=this.frame?'available':'unavailable';
  stage.dataset.selectedKind=selected?.kind??'';
  stage.dataset.selectedName=selected?.name??'';
  const enabled=this.view.options.enabled();
  this.picks.hidden=!enabled;
  this.stagePick.refresh();
  const poseMode=this.panel.stagePoseMode();
  const otherMode:'rotate'|'translate'=poseMode==='rotate'?'translate':'rotate';
  let order=0;
  for(const [name,p]of this.bones){
   let b=this.boneButtons.get(name);
   if(!b){
    b=button('',()=>{
     if(this.suppressNextBoneClick){
      this.suppressNextBoneClick=false;
      return;
     }
     const targetName=this.targets.resolveBoneForStageClick(name,this.panel.stagePoseMode());
     this.panel.select({kind:'bone',name:targetName});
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
   const editableNow=this.targets.isBoneEditableInMode(name,poseMode);
   const editableOther=this.targets.isBoneEditableInMode(name,otherMode);
   b.dataset.poseEditable=editableNow?'true':editableOther?'other':'false';
   const zRank=isSelected&&editableNow
    ?500
    :editableNow
    ?400-Math.min(90,this.targets.firstEditableTrackIndexForBone(name,poseMode))
    :isSelected||editableOther
    ?200+order
    :100+order;
   order++;
   b.style.zIndex=String(zRank);
   const at=this.view.options.project(p.x,p.y);
   b.style.left=`${at.x}px`;
   b.style.top=`${at.y}px`;
  }
 }

 dispose(){
  this.disposed=true;
  this.cancelDrag();
  this.stagePick.dispose();
  this.picks.remove();
 }
}
