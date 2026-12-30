import {cleanMotionNumber} from '../src/animation-ops-curves.ts';
import {evaluateBoneLocals,type AnimationInspection} from '../src/animation-inspection.ts';

/** Compose local transforms when no captured player matrix is available. */
export function inspectionBoneMatrix(inspection:AnimationInspection,boneName:string,at:number){
 const chain:string[]=[];
 let curr:string|undefined=boneName;
 const visited=new Set<string>();
 while(curr&&!visited.has(curr)){
  visited.add(curr);
  chain.unshift(curr);
  const b=inspection.bones.find(x=>x.name===curr);
  curr=b?.parent;
 }
 let wa=1,wb=0,wc=0,wd=1,wx=0,wy=0;
 for(const name of chain){
  const locals=evaluateBoneLocals(inspection,name,at);
  const rx=(locals.rotation+locals.shearX)*(Math.PI/180);
  const ry=(locals.rotation+90+locals.shearY)*(Math.PI/180);
  const la=Math.cos(rx)*locals.scaleX;
  const lb=Math.cos(ry)*locals.scaleY;
  const lc=Math.sin(rx)*locals.scaleX;
  const ld=Math.sin(ry)*locals.scaleY;
  const nx=wa*locals.x+wb*locals.y+wx;
  const ny=wc*locals.x+wd*locals.y+wy;
  const na=wa*la+wb*lc;
  const nb=wa*lb+wb*ld;
  const nc=wc*la+wd*lc;
  const nd=wc*lb+wd*ld;
  wx=nx;wy=ny;wa=na;wb=nb;wc=nc;wd=nd;
 }
 return {x:wx,y:wy,a:wa,b:wb,c:wc,d:wd};
}

type Point={x:number;y:number};

/** Convert a world-space gesture to source values in the parent bone's frame. */
export function poseTargets(
 mode:'rotate'|'translate',editableMatches:readonly {property:string;trackIndex:number}[],
 setup:AnimationInspection['bones'][number],worldPt:Point,originWorld:Point,
 parentWorld:ReturnType<typeof inspectionBoneMatrix>,
){
 const det=parentWorld.a*parentWorld.d-parentWorld.b*parentWorld.c;

 let targetOps:Array<{trackIndex:number;property:string;channel?:number;value:number|readonly number[]}>=[];

 if(mode==='rotate'){
  const rotTrack=editableMatches.find(c=>c.property==='rotate')!;
  const vx=worldPt.x-originWorld.x;
  const vy=worldPt.y-originWorld.y;
  if(Math.hypot(vx,vy)<1e-6){
   return null;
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
 return targetOps;
}
