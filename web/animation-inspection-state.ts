import type {BoneAdjust} from '@rig-c/play';
import type {AnimationInspection,InspectionTrack} from '../src/animation-inspection.ts';
import {
 checkAnimationEditGate,
 overlayDraftOnInspection,
 type AnimationEditGate,
 type AnimationOpBuilder,
 type AnimationSourceOp,
 type TrackClassification,
} from '../src/animation-ops.ts';
import {animationPreviewAdjust} from './preview.ts';
import type {AnimationSourceView} from './rebuild-client.ts';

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

export function cloneAnimationOps(ops:readonly AnimationSourceOp[]):AnimationSourceOp[]{
 return ops.map(o=>structuredClone(o));
}

export function opsDifferFromApplied(
 ops:readonly AnimationSourceOp[],
 appliedOps:readonly AnimationSourceOp[],
):boolean{
 if(ops.length!==appliedOps.length)return true;
 return ops.length>0&&JSON.stringify(ops)!==JSON.stringify(appliedOps);
}

export function shouldClearAppliedStatus(curStatus:string):boolean{
 return /^Applied [0-9a-f]{6,}…/.test(curStatus)
  ||(curStatus.startsWith('Applied ')&&curStatus.includes(' with ')&&curStatus.includes('Reset returns to the inspected build'));
}

export function buildAnimationSideState(input:{
 document:unknown;
 animation:string;
 baseInspection:AnimationInspection|null;
 source:AnimationSourceView|null;
 sourceLoaded:boolean;
 sourceFallbackReason:string|null;
 builder:AnimationOpBuilder|null;
 appliedOps:readonly AnimationSourceOp[];
 selectedKey:SelectedAnimationKey|null;
 selectedKeys:readonly SelectedAnimationKey[];
 editorStatusText:string;
 editorStatusError:boolean;
 poseMode:'rotate'|'translate';
 poseModeLockedByUser:boolean;
 zoom:number;
}):AnimationSideState{
 return {
  document:input.document,
  animation:input.animation,
  baseInspection:input.baseInspection,
  source:input.source,
  sourceLoaded:input.sourceLoaded,
  sourceFallbackReason:input.sourceFallbackReason,
  builder:input.builder,
  appliedOps:cloneAnimationOps(input.appliedOps),
  selectedKey:input.selectedKey?{...input.selectedKey}:null,
  selectedKeys:input.selectedKeys.map(k=>({...k})),
  editorStatus:{
   text:input.editorStatusText,
   error:input.editorStatusError,
  },
  poseMode:input.poseMode,
  poseModeLockedByUser:input.poseModeLockedByUser,
  zoom:input.zoom,
 };
}

export function computeAnimationEditGate(input:{
 animation:string;
 source:AnimationSourceView|null;
 sourceLoaded:boolean;
 sourceFallbackReason:string|null;
 readOnlyReason:string|null|undefined;
 hasApply:boolean;
 hasPreview:boolean;
 hasTurnDial:boolean|undefined;
 draftGate:()=>AnimationEditGate;
}):AnimationEditGate{
 if(!input.animation){
  return {editable:false,code:'ANIMATION_NOT_IN_SOURCE',reason:'No animation selected.',note:null};
 }
 if(input.animation==='idle'){
  const gate=checkAnimationEditGate('idle',input.source?.path??null,undefined,input.hasTurnDial);
  return gate.code==='ANIMATION_IDLE_NOT_KEY_EDITABLE'
   ?{...gate,reason:"The producer generates the idle clip, so its keys can't be edited here."}
   :gate;
 }
 if(input.readOnlyReason||!input.hasApply||!input.hasPreview){
  return {
   editable:false,
   code:'ANIMATION_COMPARE_READ_ONLY',
   reason:
    input.readOnlyReason??
    'keyed animation editing is read-only in comparison sessions until per-side animation rebuild is wired.',
   note:null,
  };
 }
 if(!input.sourceLoaded){
  return {
   editable:false,
   code:'ANIMATION_SOURCE_LOADING',
   reason:'Reading the producer handoff…',
   note:null,
  };
 }
 if(!input.source||!input.source.available||!input.source.text){
  const r=input.source?.reason??input.sourceFallbackReason??'config.json does not declare an "animations_from" motion spec file.';
  const clean=r.replace(/^ANIMATION_SOURCE_MISSING:\s*/,'');
  return {editable:false,code:'ANIMATION_SOURCE_MISSING',reason:clean,note:null};
 }
 return input.draftGate();
}

export function computeEffectiveInspection(input:{
 baseInspection:AnimationInspection|null;
 builder:AnimationOpBuilder|null;
 source:AnimationSourceView|null;
 appliedOps:readonly AnimationSourceOp[];
 currentTrack:InspectionTrack|null;
 animation:string;
 tracksInfo:()=>TrackClassification[];
 notifyPreview:boolean;
}):{
 inspection:AnimationInspection|null;
 track:InspectionTrack|null;
 preview?:{adjust:BoneAdjust|null;active:boolean};
}{
 if(!input.baseInspection){
  return {
   inspection:null,
   track:input.currentTrack,
   ...(input.notifyPreview?{preview:{adjust:null,active:false}}:{}),
  };
 }
 const ops=input.builder?input.builder.ops:[];
 const hasPreview=!!input.builder&&opsDifferFromApplied(ops,input.appliedOps);
 let inspection:AnimationInspection=input.baseInspection;
 if(hasPreview&&input.builder){
  try{
   inspection=overlayDraftOnInspection(
    input.baseInspection,
    input.builder.text,
    input.source?.easings??undefined,
   );
  }catch{
   inspection=input.baseInspection;
  }
 }
 const track=input.currentTrack
  ?inspection.tracks.find(t=>t.pointer===input.currentTrack!.pointer)??input.currentTrack
  :input.currentTrack;

 if(!input.notifyPreview){
  return {inspection,track};
 }
 if(hasPreview&&input.builder){
  const clss=input.tracksInfo();
  const editedBones=new Set<string>();
  for(const op of [...ops,...input.appliedOps]){
   if(op.animation===input.animation){
    const c=clss[op.track];
    if(c&&c.targetKind==='bone'&&c.target)editedBones.add(c.target);
   }
  }
  return {
   inspection,
   track,
   preview:{adjust:animationPreviewAdjust(inspection,editedBones,false),active:editedBones.size>0},
  };
 }
 return {inspection,track,preview:{adjust:null,active:false}};
}
