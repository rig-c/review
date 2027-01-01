import {clockForAnimation} from '../src/frame-clock.ts';
import {producerFrameAssociations,requireUniqueReferencePts,type ReferenceFrameIndex} from '../src/reference-frames.ts';
import {isPlainObject} from '../src/value-checks.ts';
import type {CompareResponse} from '../src/compare.ts';
import type {ReferenceSample} from '../src/compare-playhead.ts';

/** Check wire shape before using the shared PTS ordering and association rules. */
export function pairFrameIndex(value:ReferenceFrameIndex,data:CompareResponse){
 if(!isPlainObject(value)||!Object.hasOwn(value,'available'))throw new Error('Reference frame index identity differs');
 if(value.available===false&&Object.hasOwn(value,'reason')&&typeof value.reason==='string')return value.reason;
 if(value.available!==true||!Object.hasOwn(value,'sourceHash')||value.sourceHash!==data.sourceHash||
   !Object.hasOwn(value,'referenceSha256')||value.referenceSha256!==data.reference.sha256)throw new Error('Reference frame index identity differs');
 const video=value.video;
 if(!Object.hasOwn(value,'video')||!isPlainObject(video)||!Object.hasOwn(video,'duration')||
   !Object.hasOwn(video,'frames')||!Array.isArray(video.frames))throw new Error('REFERENCE_FRAME_INDEX_INVALID: finite duration and frames required');
 for(let i=0;i<video.frames.length;i++){
  const frame=video.frames[i];
  if(!Object.hasOwn(video.frames,i)||!isPlainObject(frame)||!Object.hasOwn(frame,'time')||!Object.hasOwn(frame,'index'))
   throw new Error('REFERENCE_FRAME_INDEX_INVALID: ordered finite frames inside video duration required');
 }
 requireUniqueReferencePts(video);
 const associate=(report:CompareResponse['a']['report'])=>
  producerFrameAssociations(clockForAnimation(report?.clock,report?.animation,data.animation,true),video);
 return {video,associations:{a:associate(data.a.report),b:associate(data.b.report)}};
}

/** The observer owns exactly one scheduled sample, including while loading metadata. */
export function bindReferenceMedia(video:HTMLVideoElement,signal:AbortSignal,active:()=>boolean,
 report:(sample:ReferenceSample,metadata?:VideoFrameCallbackMetadata)=>void){
 let videoCallback:number|null=null,fallbackCallback:number|null=null;
 function observeVideoFrames():void {
  if(!active()||signal.aborted||videoCallback!==null||fallbackCallback!==null)return;
  if(typeof video.requestVideoFrameCallback==='function'){
   const next=()=>{videoCallback=video.requestVideoFrameCallback((_now,metadata)=>{
    videoCallback=null;
    if(!active())return;
    report({time:metadata.mediaTime,source:'video-frame'},metadata);
    if(active())next();
   });};
   next();
  }else{
   // Sample only the media clock. Never advance a rig by elapsed wall time.
   const next=()=>{
    fallbackCallback=null;
    if(!active())return;
    report({time:video.currentTime,source:'current-time'});
    if(active())fallbackCallback=requestAnimationFrame(next);
   };
   next();
  }
 }
 function stopObserving():void {
  if(videoCallback!==null)video.cancelVideoFrameCallback(videoCallback);
  if(fallbackCallback!==null)cancelAnimationFrame(fallbackCallback);
  videoCallback=fallbackCallback=null;
 }
 function load(url:string):Promise<number>{
  return new Promise((resolve,reject)=>{
   const listeners=new AbortController();
   const finish=(error?:unknown)=>{
    clearTimeout(timer);
    listeners.abort();
    signal.removeEventListener('abort',aborted);
    if(error!==undefined){stopObserving();reject(error);}
    else resolve(video.duration);
   };
   const aborted=()=>finish(new DOMException('Reference seek aborted','AbortError'));
   const timer=setTimeout(()=>finish(new Error('Could not read reference video metadata / first frame.')),15000);
   if(signal.aborted){aborted();return;}
   signal.addEventListener('abort',aborted,{once:true});
   try{
    observeVideoFrames();
    video.addEventListener('loadeddata',()=>finish(!Number.isFinite(video.duration)||video.duration<0?new Error('Reference video duration must be finite.'):undefined),{signal:listeners.signal});
    video.addEventListener('error',()=>finish(new Error('Reference video load failed')),{signal:listeners.signal});
    video.src=url;
    video.load();
   }catch(error){finish(error);}
  });
 }
 return {observeVideoFrames,stopObserving,load};
}
