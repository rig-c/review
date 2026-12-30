import type {channelSegments,InspectionTrack} from '../src/animation-inspection.ts';
import {cleanMotionNumber,seedCubicCurve,type EasingTuple} from '../src/animation-ops.ts';

export const numeric=(value:number)=>Object.is(value,-0)?'-0':String(value);

/** Clean ruler tick positions from 0 to end for the given horizontal zoom factor. */
export function buildRulerTicks(end:number,zoom=1):number[] {
 if(!(end>0)||!Number.isFinite(end))return [0];
 const cleanEnd=Number(end.toFixed(4));
 const niceSteps=[0.02,0.05,0.1,0.2,0.25,0.5,1,2,5,10];
 const targetCount=Math.max(6,Math.min(32,Math.round(8*Math.max(1,zoom))));
 const step=niceSteps.find(s=>cleanEnd/s<=targetCount)??niceSteps.at(-1)!;
 const ticks:number[]=[0];
 for(let i=1;i*step<cleanEnd-step*0.35;i++){
  ticks.push(Number((i*step).toFixed(4)));
 }
 if(ticks.at(-1)!==cleanEnd)ticks.push(cleanEnd);
 return ticks;
}

export function timelinePercent(time:number,end:number){
 return Math.max(0,Math.min(100,time/end*100));
}

export function intersectsKey(
 r:{left:number;right:number;top:number;bottom:number},
 minX:number,maxX:number,minY:number,maxY:number,
){
 const cx=(r.left+r.right)/2;
 const cy=(r.top+r.bottom)/2;
 return r.right>=minX&&r.left<=maxX&&r.bottom>=minY&&r.top<=maxY&&
  cx>=minX-4&&cx<=maxX+4&&cy>=minY-4&&cy<=maxY+4;
}

export type DraftKey={t:number;v:number[];ease?:string;curve?:number[]|'stepped'};

export function mergeEasings(source:Readonly<Record<string,EasingTuple>>|null|undefined,draft:unknown):Record<string,EasingTuple>{
 const out:Record<string,EasingTuple>={...(source??{})};
 const doc=draft as {easings?:Record<string,unknown>}|undefined;
 if(doc?.easings&&typeof doc.easings==='object'&&!Array.isArray(doc.easings)){
  for(const [k,v] of Object.entries(doc.easings)){
   if(Array.isArray(v)&&v.length===4&&v.every(n=>typeof n==='number'&&Number.isFinite(n))){
    out[k]=[v[0] as number,v[1] as number,v[2] as number,v[3] as number];
   }
  }
 }
 return out;
}

export function fullSegmentCubic(
 rawKeys:readonly DraftKey[],segmentIndex:number,availableEasings:()=>Record<string,EasingTuple>,
):number[]|null{
 const k0=rawKeys[segmentIndex],k1=rawKeys[segmentIndex+1];
 if(!k0||!k1)return null;
 const numChannels=k0.v.length;
 if(Array.isArray(k0.curve)&&k0.curve.length===numChannels*4){
  return k0.curve.map(n=>cleanMotionNumber(n));
 }
 if(typeof k0.ease==='string'&&k0.ease!=='stepped'){
  const handles=availableEasings()[k0.ease];
  if(handles&&handles.length===4){
   const [hx1,hy1,hx2,hy2]=handles;
   const dt=k1.t-k0.t;
   const out:number[]=[];
   for(let c=0;c<numChannels;c++){
    const v1=k0.v[c]!,dv=k1.v[c]!-v1;
    out.push(
     cleanMotionNumber(k0.t+dt*hx1),
     cleanMotionNumber(v1+dv*hy1),
     cleanMotionNumber(k0.t+dt*hx2),
     cleanMotionNumber(v1+dv*hy2),
    );
   }
   return out;
  }
 }
 return seedCubicCurve(k0.t,k0.v,k1.t,k1.v);
}

export function curveBounds(track:InspectionTrack,field:string,segments:ReturnType<typeof channelSegments>,duration:number){
 const values=track.keys.map(k=>k[field] as number);
 for(const s of segments)if(Array.isArray(s.curve))values.push(s.curve[1]!,s.curve[3]!);
 const low=Math.min(...values),high=Math.max(...values),span=high-low||1;
 const end=Math.max(duration,track.keys.at(-1)!.time,Number.MIN_VALUE);
 return {low,high,span,end};
}

type CurveBounds=ReturnType<typeof curveBounds>;

export function curvePoint(time:number,value:number,{end,low,span}:CurveBounds){
 return {x:48+time/end*728,y:195-(value-low)/span*160};
}

export function curveValue(x:number,y:number,{end,low,span}:CurveBounds){
 return {rawT:((x-48)/728)*end,rawV:low+((195-y)/160)*span};
}
