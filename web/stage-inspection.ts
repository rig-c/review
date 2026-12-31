import type {BoneAdjust,RigPlayer} from '@rig-c/play';
import type {environmentFor} from '../src/environment.ts';

function validSchedule(dt:number,count:number){
 return Number.isFinite(dt)&&dt>0&&Number.isSafeInteger(count)&&count>=0;
}

export function overlayTriangles(counts:Record<string,number>|undefined,slot:string){
 return counts&&Object.hasOwn(counts,slot)?counts[slot]??null:null;
}

export function bindStageInspection(live:{player:RigPlayer|null;time:number},pause:()=>void,draw:(player:RigPlayer)=>void,renderTransport:()=>void,environment:()=>ReturnType<typeof environmentFor>|null){
 /**
  * Inspection only, a fixed schedule: pause, reopen the track at 0 and step it `round(t/dt)` times by `dt`. With `steps`
  * (`rigc-environment/1` steps: x right, y down) each step is set before the step that poses the first frame at or after
  * its `t`, the way `rigc render --environment` steps a build; without, the environment as it stands. The page's own
  * environment is put back afterwards; no jolt is replayed and the wind clock is untouched.
  */
 const replay=(t:number,dt:number,steps:readonly {t:number;wind?:[number,number];gravity?:[number,number]}[]=[])=>{
  const count=Math.round(t/dt);
  if(!live.player?.current||!Number.isFinite(t)||t<0||!validSchedule(dt,count))return null;
  for(const step of steps)if(!step||!Number.isFinite(step.t))return null;
  const at=(k:number)=>{for(const step of steps)if(Math.max(0,Math.ceil(step.t/dt-1e-9))===k)live.player!.environment({...(step.wind?{wind:step.wind}:{}),...(step.gravity?{gravity:step.gravity}:{})});};
  pause();if(steps.length)live.player.environment(null);at(0);live.player.seek(0);live.player.hold(false);live.player.resume();
  try{for(let k=1;k<=count;k++){at(k);live.player.frame(dt);}}finally{live.player.hold(true);live.player.pause();}
  draw(live.player);live.time=live.player.time;renderTransport();
  const posedTime=live.player.time;if(steps.length){live.player.environment(environment());}
  return posedTime;};
/**
 * Inspection only (#104 bar 1): pause, reopen the track at 0 and step it `n` times by `dt`, reading `bone`'s locals on
 * every pose after the timelines and the preview's adjust (when one is set) — what the pose holds before constraints.
 */
function sampleLocals(bone:string,dt:number,n:number):{t:number;rotation:number;x:number;y:number;scaleX:number;scaleY:number;shearX:number;shearY:number}[]|null {
 if(!live.player?.current||!validSchedule(dt,n))return null;
 const p=live.player,inner=p.adjust,rows=new Map<number,{t:number;rotation:number;x:number;y:number;scaleX:number;scaleY:number;shearX:number;shearY:number}>();
 let recording=false;
 const read:BoneAdjust=(bones,ctx)=>{inner?.(bones,ctx);if(!recording)return;const l=bones.bone(bone);rows.set(ctx.trackTime??0,{t:ctx.trackTime??0,rotation:l.rotation,x:l.x,y:l.y,scaleX:l.scaleX,scaleY:l.scaleY,shearX:l.shearX,shearY:l.shearY});};
 pause();p.adjust=read;
 try{p.seek(0);recording=true;p.repose();p.hold(false);p.resume();for(let k=1;k<=n;k++)p.frame(dt);}
 finally{recording=false;p.hold(true);p.pause();p.adjust=inner;draw(p);live.time=p.time;renderTransport();}
 return [...rows.values()].sort((a,b)=>a.t-b.t);
}
 return {replay,sampleLocals};
}
