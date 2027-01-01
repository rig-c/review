import {
 AnimationOpBuilder,
 checkAnimationEditGate,
 classifyAnimationTracks,
 type AnimationEditGate,
 type AnimationSourceOp,
 type EasingTuple,
 type TrackClassification,
} from '../src/animation-ops.ts';
import type {DraftKey} from './animation-timeline-math.ts';

type EditResult={ok:true;ops:readonly AnimationSourceOp[]}|{ok:false;error:string};
type EditCommand=(builder:AnimationOpBuilder)=>{ops:readonly AnimationSourceOp[];status:string};

/** One panel's parsed draft and derived lookups, shared by its live controllers. */
export class AnimationDraftCache {
 /** A changed handoff can invalidate a later op. Retain the same replayable prefix on every reload. */
 static replay(text:string,easings:Readonly<Record<string,EasingTuple>>|null|undefined,ops:readonly AnimationSourceOp[]=[]){
  const builder=new AnimationOpBuilder(text,easings??undefined);
  for(const op of ops){
   try{builder.apply(op);}catch{break;}
  }
  return builder;
 }

 static runEdit(
  command:EditCommand,
  gate:AnimationEditGate,
  builder:AnimationOpBuilder|null,
  sourceAvailable:boolean,
  report:(text:string,error?:boolean)=>void,
 ):EditResult{
  const refuse=(error:string):EditResult=>{
   report(error,true);
   return {ok:false,error};
  };
  if(!gate.editable)return refuse(`${gate.code}: ${gate.reason??'animation is read-only'}`);
  if(!builder||!sourceAvailable)return refuse('ANIMATION_SOURCE_MISSING: animation source is not loaded');
  try{
   const {ops,status}=command(builder);
   report(status);
   return {ok:true,ops};
  }catch(e){
   return refuse(e instanceof Error?e.message:String(e));
  }
 }

 private cachedDraftText:string|null=null;
 private cachedDraftDoc:unknown=undefined;
 private cachedTracksKey='';
 private cachedTracks:TrackClassification[]=[];
 private cachedGateKey='';
 private cachedGate:AnimationEditGate|null=null;

 document(builder:AnimationOpBuilder|null):unknown{
  if(!builder)return undefined;
  const text=builder.text;
  if(text===this.cachedDraftText)return this.cachedDraftDoc;
  this.cachedDraftText=text;
  try{this.cachedDraftDoc=JSON.parse(text);}catch{this.cachedDraftDoc=undefined;}
  return this.cachedDraftDoc;
 }

 gate(builder:AnimationOpBuilder|null,animation:string,path:string|null):AnimationEditGate{
  const gateKey=`${animation}\0${path??''}\0${builder?.text??''}`;
  if(gateKey===this.cachedGateKey&&this.cachedGate)return this.cachedGate;
  const gate=checkAnimationEditGate(animation,path,this.document(builder));
  this.cachedGateKey=gateKey;
  this.cachedGate=gate;
  return gate;
 }

 tracks(builder:AnimationOpBuilder|null,animation:string):TrackClassification[]{
  const doc=this.document(builder);
  if(!doc||!animation)return [];
  const key=`${animation}\0${builder?.text??''}`;
  if(key===this.cachedTracksKey)return this.cachedTracks;
  this.cachedTracksKey=key;
  this.cachedTracks=classifyAnimationTracks(doc,animation);
  return this.cachedTracks;
 }

 keys(builder:AnimationOpBuilder|null,animation:string,trackIndex:number):DraftKey[]{
  const doc=this.document(builder) as {animations?:Record<string,{tracks?:Array<{keys?:DraftKey[]}>}>}|undefined;
  const animations=doc?.animations;
  if(!animations||!Object.hasOwn(animations,animation))return [];
  const keys=animations[animation]?.tracks?.[trackIndex]?.keys;
  return Array.isArray(keys)?keys:[];
 }
}
