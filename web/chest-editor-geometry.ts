/** Geometry used by the chest editor. No editor state or DOM access. */
import {CHEST_CIRCLE_LIMITS, type ChestCircle, type CropWorldMapping} from '../src/chest-regions.ts';
import type {RigPoint} from '../src/chest-landmarks.ts';
import {chestRowId, type ChestFieldReader} from './chest-regions-tool.ts';
import type {CameraPoint} from './camera-view.ts';
import type {StageProject} from './stage-pick.ts';
import type {LandmarkKey} from './rebuild-client-landmarks.ts';

const finitePoint = (p: CameraPoint) => Number.isFinite(p.x) && Number.isFinite(p.y);
export type BustSide='r'|'l';
export type BustMode='move'|'r'|'band';
const sideTag=(side:BustSide)=>side==='r'?'R':'L';

export interface BoneWorldReader {bone:(name:string)=>{x:number;y:number}|null|undefined}
/** World-space delta of the posed `chest` bone from its setup-pose world position, matching Family's poseDx/poseDy. */
export function chestPoseOffset(player:BoneWorldReader|null|undefined,setupChest:{x:number;y:number}|null|undefined):{x:number;y:number} {
 if(!player||!setupChest)return {x:0,y:0};
 try{const b=player.bone('chest');if(b){const delta={x:b.x-setupChest.x,y:b.y-setupChest.y};if(finitePoint(delta))return delta;}}catch{/* rig lacks a chest bone */}
 return {x:0,y:0};
}
/** Shifts a crop → world mapping by the posed chest bone's world offset so overlays and hit-testing follow the chest bone. */
export function posedChestMapping<T extends CropWorldMapping>(mapping:T,offset:{x:number;y:number}):T {
 if(!mapping.available||(!offset.x&&!offset.y))return mapping;
 return {...mapping,toWorld:(x:number,y:number)=>{const w=mapping.toWorld(x,y);return {x:w.x+offset.x,y:w.y+offset.y};}};
}

const number=(read:ChestFieldReader,id:string)=>{const raw=(read(id)?.value??'').trim();if(!raw)return null;const value=Number(raw);return Number.isFinite(value)?value:null;};
/** A row is a circle when its semi-axes are equal and it has no medial clip; then r is that semi-axis. */
export function rowCircle(read:ChestFieldReader,row:number):ChestCircle|null {
 const cx=number(read,chestRowId(row,'cx')),cy=number(read,chestRowId(row,'cy')),ax=number(read,chestRowId(row,'ax')),ay=number(read,chestRowId(row,'ay')),band=number(read,chestRowId(row,'band'));
 if(cx===null||cy===null||ax===null||band===null||ax<=0||ay!==ax||(read(chestRowId(row,'clip'))?.value??'').trim())return null;
 return {cx,cy,r:ax,band};
}
/**
 * #315: a row the handles edit — a circle, or an axis-aligned ellipse (`r` = ax, `ry` = ay) with an optional medial clip.
 * The rule for an ellipse: the r handle sets ax and scales ay and the clip's offset from the centre by the same factor
 * (the shape keeps its aspect); the band handle sets band from the core's top (ay); a move shifts the centre and the clip.
 */
export interface BustShape extends ChestCircle {ry?:number;clip?:number}
export function rowShape(read:ChestFieldReader,row:number):BustShape|null {
 const circle=rowCircle(read,row);if(circle)return circle;
 const cx=number(read,chestRowId(row,'cx')),cy=number(read,chestRowId(row,'cy')),ax=number(read,chestRowId(row,'ax')),ay=number(read,chestRowId(row,'ay')),band=number(read,chestRowId(row,'band'));
 const clipText=(read(chestRowId(row,'clip'))?.value??'').trim(),clip=clipText?number(read,chestRowId(row,'clip')):undefined;
 if(cx===null||cy===null||ax===null||ay===null||band===null||ax<=0||ay<=0||clip===null)return null;
 return {cx,cy,r:ax,ry:ay,band,...(clip===undefined?{}:{clip})};
}
export const grid=(value:number)=>Math.round(value*256)/256;
/** The ellipse rule's resize: r → ax, and ay and the clip offset scale with it; a circle just takes r. */
export function resizeBust(from:BustShape,r:number):BustShape {
 if(from.ry===undefined&&from.clip===undefined)return {...from,r};
 const k=from.r>0?r/from.r:1;
 return {...from,r,...(from.ry===undefined?{}:{ry:grid(from.ry*k)}),...(from.clip===undefined?{}:{clip:grid(from.cx+(from.clip-from.cx)*k)})};
}
/** Field values that store a shape in a detail row: a circle's r writes both semi-axes; an ellipse's ry writes ay. */
export function circleFields(row:number,circle:Partial<BustShape>):Record<string,string> {
 const out:Record<string,string>={};
 if(circle.cx!==undefined)out[chestRowId(row,'cx')]=String(circle.cx);
 if(circle.cy!==undefined)out[chestRowId(row,'cy')]=String(circle.cy);
 if(circle.r!==undefined){out[chestRowId(row,'ax')]=String(circle.r);out[chestRowId(row,'ay')]=String(circle.ry??circle.r);}
 if(circle.band!==undefined)out[chestRowId(row,'band')]=String(circle.band);
 if(circle.clip!==undefined)out[chestRowId(row,'clip')]=String(circle.clip);
 return out;
}
export const bustLabel=(side:BustSide,c:BustShape)=>c.ry===undefined?`${sideTag(side)} (${Math.round(c.cx)},${Math.round(c.cy)}) r:${Math.round(c.r)} b:${Math.round(c.band)}`:`${sideTag(side)} (${Math.round(c.cx)},${Math.round(c.cy)}) r:${Math.round(c.r)}×${Math.round(c.ry)} b:${Math.round(c.band)}`;

export interface ProjectedBust {side:BustSide;center:CameraPoint;pxR:number;pxBand:number;/** #315: an ellipse's vertical semi-axis in canvas px. */pxRy?:number}
/** Canvas distance from the centre to the core's edge toward p: pxR for a circle, the ellipse's radius along p for an ellipse. */
const edgeAlong=(c:ProjectedBust,dx:number,dy:number)=>{if(c.pxRy===undefined)return c.pxR;const d=Math.hypot(dx,dy);if(!d)return Math.min(c.pxR,c.pxRy);return c.pxR*c.pxRy/Math.hypot(c.pxRy*dx/d,c.pxR*dy/d);};
/** The example's hit order: core handle or core edge → r, band handles or outer edge → band, anywhere inside the outer band disc → move (#307). */
export function hitBustHandle(circles:readonly ProjectedBust[],p:CameraPoint):{side:BustSide;mode:BustMode}|null {
 for(const c of circles){
  const toR=Math.hypot(p.x-(c.center.x+c.pxR),p.y-c.center.y),toBand=Math.min(Math.hypot(p.x-c.center.x,p.y-(c.center.y-c.pxBand)),Math.hypot(p.x-c.center.x,p.y-(c.center.y+c.pxBand))),toCenter=Math.hypot(p.x-c.center.x,p.y-c.center.y);
  const core=edgeAlong(c,p.x-c.center.x,p.y-c.center.y),outer=core+(c.pxBand-(c.pxRy??c.pxR));
  if(toR<=10||Math.abs(toCenter-core)<=6)return {side:c.side,mode:'r'};
  if(toBand<=10||Math.abs(toCenter-outer)<=6)return {side:c.side,mode:'band'};
 }
 let best:{side:BustSide;dist:number}|null=null;
 for(const c of circles){
  const toCenter=Math.hypot(p.x-c.center.x,p.y-c.center.y);
  const outer=edgeAlong(c,p.x-c.center.x,p.y-c.center.y)+(c.pxBand-(c.pxRy??c.pxR));
  if(toCenter<=Math.max(12,outer)&&(!best||toCenter<best.dist))best={side:c.side,dist:toCenter};
 }
 return best?{side:best.side,mode:'move'}:null;
}
export const limit=(value:number,[low,high]:readonly [number,number])=>Math.max(low,Math.min(high,value));
export interface BustDrag {side:BustSide;mode:BustMode;start:CameraPoint;centre:CameraPoint;from:BustShape}
/** Pointer (canvas px) → source px through the camera scale (canvas px per source px), rounded as the example does; an ellipse follows the BustShape rule. */
export function dragBust(drag:BustDrag,p:CameraPoint,scale:number):BustShape {
 const from=drag.from;if(!(scale>0)||!Number.isFinite(scale)||!finitePoint(p)||!finitePoint(drag.start)||!finitePoint(drag.centre))return {...from};
 if(drag.mode==='move'){const cx=Math.round(from.cx+(p.x-drag.start.x)/scale),cy=Math.round(from.cy+(p.y-drag.start.y)/scale);return {...from,cx,cy,...(from.clip===undefined?{}:{clip:grid(from.clip+cx-from.cx)})};}
 const distance=Math.hypot(p.x-drag.centre.x,p.y-drag.centre.y)/scale;
 if(from.ry!==undefined){
  // #316: an ellipse is measured along the grab ray. The core's radius there (r_dir) is what the pointer holds, so a grab
  // changes nothing until it moves, and +d along the ray scales the core by (r_dir + d) / r_dir or grows the band by d.
  const gx=drag.start.x-drag.centre.x,gy=drag.start.y-drag.centre.y,grabbed=Math.hypot(gx,gy)/scale;
  const [ux,uy]=grabbed>0?[gx,gy]:[p.x-drag.centre.x,p.y-drag.centre.y],u=Math.hypot(ux,uy);
  const rDir=u>0?from.r*from.ry/Math.hypot(from.ry*ux/u,from.r*uy/u):from.r;
  // A grab at the centre (no ray) reads the pointer as on the edge, or on the band ring, along its own ray.
  const held=grabbed>0?grabbed:drag.mode==='r'?rDir:rDir+from.band,d=distance-held;
  if(d===0)return {...from};
  if(drag.mode==='r')return resizeBust(from,limit(Math.round(from.r*(rDir+d)/rDir),CHEST_CIRCLE_LIMITS.r));
  return {...from,band:limit(Math.round(from.band+d),CHEST_CIRCLE_LIMITS.band)};
 }
 if(drag.mode==='r')return resizeBust(from,limit(Math.round(distance),CHEST_CIRCLE_LIMITS.r));
 return {...from,band:limit(Math.round(distance-from.r),CHEST_CIRCLE_LIMITS.band)};
}
/** Mirror: L takes R's y, core radius and band; L keeps its own x. */
export const mirrorBust=(right:ChestCircle,left:Pick<ChestCircle,'cx'>):ChestCircle=>({cx:left.cx,cy:right.cy,r:right.r,band:right.band});

/**
 * Canvas px → crop px through the camera projection and the crop → world mapping, both affine: each is read off three
 * points and inverted. Null when either is degenerate.
 */
export function canvasToCrop(project:StageProject,toWorld:(x:number,y:number)=>{x:number;y:number},p:CameraPoint):RigPoint|null {
 const invert=(f:(x:number,y:number)=>{x:number;y:number},q:{x:number;y:number})=>{
  const o=f(0,0),ex=f(1,0),ey=f(0,1),a=ex.x-o.x,b=ey.x-o.x,c=ex.y-o.y,d=ey.y-o.y,det=a*d-b*c;
  if(!Number.isFinite(det)||Math.abs(det)<1e-12)return null;
  const dx=q.x-o.x,dy=q.y-o.y;const point={x:(d*dx-b*dy)/det,y:(a*dy-c*dx)/det};
  return finitePoint(point)?point:null;
 };
 const world=invert(project,p);if(!world)return null;
 const crop=invert(toWorld,world);return crop?[crop.x,crop.y]:null;
}
/** The marker under the pointer (canvas px), within 10 px. */
export function hitLandmark(markers:readonly {key:LandmarkKey;at:CameraPoint}[],p:CameraPoint):LandmarkKey|null {
 let best:LandmarkKey|null=null,distance=10;
 for(const m of markers){const d=Math.hypot(p.x-m.at.x,p.y-m.at.y);if(d<=distance){best=m.key;distance=d;}}
 return best;
}
