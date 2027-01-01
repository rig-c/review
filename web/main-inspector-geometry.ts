import type {PosedFrame} from '@rig-c/play';
import {partBounds} from './part-selection.ts';
import type {OverlayPoint,OverlayProject} from './rig-overlays.ts';

type BoneSource = {bone(name:string):OverlayPoint};
type Origin = Pick<DOMRect,'left'|'top'>;

const finite=(point:OverlayPoint)=>Number.isFinite(point.x)&&Number.isFinite(point.y);

/** Idle handles live in the view. Physics picks are relative to its containing pane. */
export function inspectorBonePoints(player:BoneSource,bones:readonly string[],project:OverlayProject,
 offset?:{view:Origin;pane:Origin}){
 const out=new Map<string,OverlayPoint>();
 for(let i=0;i<bones.length;i++){
  if(!Object.hasOwn(bones,i))continue;
  const name=bones[i];
  if(typeof name!=='string'||out.has(name))continue;
  try{
   const b=player.bone(name);
   if(!finite(b))continue;
   const p=project(b.x,b.y);
   const point=offset?{x:p.x+offset.view.left-offset.pane.left,y:p.y+offset.view.top-offset.pane.top}:p;
   if(finite(point))out.set(name,point);
  }catch{/* A missing bone has neither a handle nor a pick target. */}
 }
 return out;
}

export function inspectorSlotBox(frame:PosedFrame|undefined,slot:string,rigProject:()=>OverlayProject){
 if(!frame)return null;
 try{
  const b=partBounds(frame,slot);
  if(!b)return null;
  const project=rigProject(),a=project(b.x,b.y),c=project(b.x+b.width,b.y+b.height);
  if(!finite(a)||!finite(c))return null;
  return {left:Math.min(a.x,c.x),right:Math.max(a.x,c.x),top:Math.min(a.y,c.y),bottom:Math.max(a.y,c.y)};
 }catch{return null;}
}
