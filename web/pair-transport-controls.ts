import type {RigPlayer} from '@rig-c/play';
import type {CompareResponse} from '../src/compare.ts';
import type {InstanceAccess} from './instance-access.ts';

import type {CompareTrace,InspectionPlayer} from '../src/compare-playhead.ts';
import type {VideoInfo} from '../src/reference-frames.ts';
import {clockForAnimation,lastFrame,timeAtFrame} from '../src/frame-clock.ts';

export type PairSide='a'|'b';
type Side=PairSide;
type SeekMode='present'|'settle'|'seek';
export type PairTransportHost={
 data:CompareResponse;access:InstanceAccess;video:HTMLVideoElement;signal:AbortSignal;active?:()=>boolean;visible?:()=>boolean;url?:URL;
 el:<T extends HTMLElement=HTMLElement>(id:string)=>T;
 input:(id:string)=>HTMLInputElement;select:(id:string)=>HTMLSelectElement;button:(id:string)=>HTMLButtonElement;
 api:<T>(path:string)=>Promise<T>;
 text:(id:string,value:string)=>void;message:(value:string,error?:boolean)=>void;
 beginInspectionStatus?:()=>((value:string)=>void);
 players:Partial<Record<Side,RigPlayer>>;
 player:(side:Side,mode:SeekMode)=>InspectionPlayer;
 seekMode:(time:number,continuing:boolean)=>Exclude<SeekMode,'present'>;
 repeat:()=>boolean;presented:()=>void;redraw:(fresh:boolean)=>void;
 labels:(trace:CompareTrace|null)=>void;clear:()=>void;
};

interface FrameState {
 ready:boolean;
 seeking:boolean;
 associations:Record<Side,Map<number,number|null>>;
 referenceFrames:VideoInfo|null;
}

/** Bind the ordered pair's seconds and producer-frame inputs to the same seek. */
export function bindPairSeekControls(host:PairTransportHost,
 seekTo:(time:number,producer?:{side:Side;frame:number;time:number})=>Promise<void>,state:()=>FrameState){
 const {select,input,button,video,message,data,players}=host;
 function frameControls():void {
  const {ready,seeking,associations,referenceFrames}=state();
  const exact=!!referenceFrames&&typeof video.requestVideoFrameCallback==='function';
  const basis=select('frame-basis');
  for(const side of ['a','b'] as const){
   const option=basis.querySelector<HTMLOptionElement>(`option[value="${side}"]`);
   const disabled=associations[side].size===0;
   if(option&&option.disabled!==disabled)option.disabled=disabled;
  }
  const side=basis.value,clock=side==='a'||side==='b'?data[side].report?.clock:null;
  const field=input('frame-input'),seek=button('frame-seek'),max=String(lastFrame(clock)??0);
  const disabled=!exact||!clock||!ready||seeking;
  if(field.max!==max)field.max=max;
  if(field.disabled!==disabled)field.disabled=disabled;
  if(seek.disabled!==disabled)seek.disabled=disabled;
 }
 select('frame-basis').onchange=frameControls;
 button('frame-seek').onclick=()=>{
  const side=select('frame-basis').value as Side,raw=input('frame-input').value.trim(),frame=Number(raw);
  if(side!=='a'&&side!=='b')return;
  const clock=clockForAnimation(data[side].report?.clock,data[side].report?.animation,players[side]?.current??'',true),time=timeAtFrame(clock,frame);
  if(!raw||time===null){message('Choose an integer frame inside the explicit producer clock.',true);return;}
  void seekTo(time,{side,frame,time});
 };
 input('scrub').step='0.0001';
 input('scrub').oninput=()=>{void seekTo(Number(input('scrub').value));};
 input('time-input').onkeydown=event=>{if(event.key==='Enter'){event.preventDefault();button('seek').click();}};
 button('seek').onclick=()=>{
  const value=input('time-input').value.trim();
  if(!value){message('Enter a time in seconds.',true);return;}
  void seekTo(Number(value));
 };
 return frameControls;
}
