import {checkAnimationEditGate,classifyAnimationTracks,type AnimationEditGate,type AnimationOpBuilder,type TrackClassification} from '../src/animation-ops.ts';
import type {DraftKey} from './animation-timeline-math.ts';

/** One panel's parsed draft and derived lookups, shared by its live controllers. */
export class AnimationDraftCache {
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
