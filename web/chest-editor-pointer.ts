/** Pointer and keyboard gesture wiring for the chest editor. */
import {CHEST_CIRCLE_LIMITS,type ChestCircle,type CropWorldMapping} from '../src/chest-regions.ts';
import type {RigPoint} from '../src/chest-landmarks.ts';
import {type ChestFieldReader} from './chest-regions-tool.ts';
import {projectCircle,type OverlayPoint,type OverlayProject} from './rig-overlays.ts';
import {textEntryFocused} from './view-controls.ts';
import {LANDMARKS,landmarkInputId,type LandmarkKey} from './rebuild-client-landmarks.ts';
import {
 type BustDrag,type BustSide,type ProjectedBust,
 canvasToCrop,dragBust,hitBustHandle,hitLandmark,rowCircle,rowShape,
} from './chest-editor-geometry.ts';

function capturePointer(pane:HTMLElement,pointerId:number):void {
 try{pane.setPointerCapture(pointerId);}catch{/* Synthetic or detached pointers may refuse capture. */}
}
function releasePointer(pane:HTMLElement,pointerId:number):void {
 if(pane.hasPointerCapture(pointerId))pane.releasePointerCapture(pointerId);
}
function isFinitePoint(point:OverlayPoint):boolean {
 return Number.isFinite(point.x)&&Number.isFinite(point.y);
}

export interface ChestPointerDeps {
 pane:HTMLElement;
 canvas:HTMLElement;
 read:ChestFieldReader;
 project:()=>OverlayProject|null;
 mapping:()=>CropWorldMapping;
 sides:readonly {side:BustSide;row:number}[];
 sideRow:(side:BustSide)=>number;
 isActive:()=>boolean;
 isHostActive:()=>boolean;
 mode:()=>'circles'|'landmarks';
 nextPoint:()=>LandmarkKey|null;
 clearArmed:()=>void;
 writePoint:(key:LandmarkKey,at:RigPoint)=>void;
 commit:(side:BustSide,next:ReturnType<typeof dragBust>)=>boolean;
 landmarkChanged:()=>void;
 sync:()=>void;
 changed:()=>void;
}

/** Own pointer capture, handle/landmark drag state and Space-pan gating for the chest overlay. */
export function bindChestPointerHandlers(deps:ChestPointerDeps){
 const {pane,canvas,read,project,mapping,sides,sideRow,isActive,isHostActive,mode,nextPoint,clearArmed,writePoint,commit,landmarkChanged,sync,changed}=deps;
 let space=false;
 let drag:(BustDrag&{pointer:number;other:ChestCircle|null})|null=null;
 let landmarkDrag:{key:LandmarkKey;pointer:number}|null=null;

 const local=(event:PointerEvent):OverlayPoint=>{
  const rect=canvas.getBoundingClientRect();
  return {x:event.clientX-rect.left,y:event.clientY-rect.top};
 };
 const scale=()=>{
  const proj=project();if(!proj)return 0;
  const a=proj(0,0),b=proj(1,0);
  const dist=Math.hypot(b.x-a.x,b.y-a.y);
  return Number.isFinite(dist)?dist:0;
 };
 const cropAt=(p:OverlayPoint):RigPoint|null=>{
  const proj=project(),map=mapping();
  return proj&&map.available&&isFinitePoint(p)?canvasToCrop(proj,map.toWorld,p):null;
 };
 const landmarkMarkers=():{key:LandmarkKey;at:OverlayPoint}[]=>{
  const proj=project(),map=mapping();if(!proj||!map.available)return [];
  return LANDMARKS.flatMap(({key})=>{
   const x=Number((read(landmarkInputId(key,'x'))?.value??'').trim()||NaN);
   const y=Number((read(landmarkInputId(key,'y'))?.value??'').trim()||NaN);
   if(!Number.isFinite(x)||!Number.isFinite(y))return [];
   const w=map.toWorld(x,y);if(!isFinitePoint(w))return [];
   const at=proj(w.x,w.y);
   return isFinitePoint(at)?[{key,at}]:[];
  });
 };
 const projected=():ProjectedBust[]=>{
  const proj=project(),map=mapping();if(!proj||!map.available)return [];
  return sides.flatMap(({side,row})=>{
   const c=rowShape(read,row);if(!c)return [];
   const at=projectCircle(proj,{center:map.toWorld(c.cx,c.cy),r:c.r,...(c.ry===undefined?{}:{ry:c.ry}),band:c.band});
   return at?[{side,...at}]:[];
  });
 };
 const cancelGesture=()=>{
  for(const pointer of [drag?.pointer,landmarkDrag?.pointer])if(pointer!==undefined)releasePointer(pane,pointer);
  drag=null;landmarkDrag=null;clearArmed();delete pane.dataset.chestHover;
 };
 const keyDown=(event:KeyboardEvent)=>{if(isHostActive()&&event.code==='Space'&&!textEntryFocused(event.target))space=true;};
 const keyUp=(event:KeyboardEvent)=>{if(event.code==='Space')space=false;};
 const blur=()=>{space=false;};
 const down=(event:PointerEvent)=>{
  if(!isActive()||space||!event.isPrimary||event.button!==0)return;
  const target=event.target;if(target instanceof Element&&target.closest('button,input,select,textarea,a'))return;
  const p=local(event);if(!isFinitePoint(p))return;
  if(mode()==='landmarks'){
   const hitKey=hitLandmark(landmarkMarkers(),p),place=hitKey?null:nextPoint();
   if(!hitKey&&!place)return;
   const at=cropAt(p);if(!at)return;
   // A landmark click or drag edits values; it never reaches the viewport's pan.
   event.stopPropagation();event.preventDefault();
   const key=(hitKey??place)!;writePoint(key,at);if(place)clearArmed();
   landmarkDrag={key,pointer:event.pointerId};capturePointer(pane,event.pointerId);pane.dataset.chestHover='move';
   landmarkChanged();return;
  }
  const circles=projected(),hit=hitBustHandle(circles,p);if(!hit)return;
  const row=sideRow(hit.side),from=rowShape(read,row),at=circles.find(c=>c.side===hit.side);if(!from||!at)return;
  // A handle drag edits values; it never reaches the viewport's pan and never moves the camera.
  event.stopPropagation();event.preventDefault();
  drag={side:hit.side,mode:hit.mode,start:p,centre:at.center,from,pointer:event.pointerId,other:rowCircle(read,sideRow(hit.side==='r'?'l':'r'))};
  capturePointer(pane,event.pointerId);pane.dataset.chestHover=hit.mode;
 };
 const move=(event:PointerEvent)=>{
  const p=local(event);if(!isFinitePoint(p))return;
  if(landmarkDrag&&event.pointerId===landmarkDrag.pointer){event.stopPropagation();const at=cropAt(p);if(at){writePoint(landmarkDrag.key,at);landmarkChanged();}return;}
  if(isActive()&&!space&&mode()==='landmarks'){if(hitLandmark(landmarkMarkers(),p))pane.dataset.chestHover='move';else delete pane.dataset.chestHover;return;}
  if(drag&&event.pointerId===drag.pointer){event.stopPropagation();if(commit(drag.side,dragBust(drag,p,scale()))){sync();changed();}return;}
  if(isActive()&&!space&&!drag){const hit=hitBustHandle(projected(),p);if(hit)pane.dataset.chestHover=hit.mode;else delete pane.dataset.chestHover;}
 };
 const end=(event:PointerEvent)=>{
  if(landmarkDrag&&event.pointerId===landmarkDrag.pointer){landmarkDrag=null;delete pane.dataset.chestHover;releasePointer(pane,event.pointerId);changed();return;}
  if(!drag||event.pointerId!==drag.pointer)return;
  drag=null;delete pane.dataset.chestHover;releasePointer(pane,event.pointerId);changed();
 };
 const dispose=()=>{
  pane.removeEventListener('pointerdown',down,true);
  pane.removeEventListener('pointermove',move,true);
  for(const type of ['pointerup','pointercancel','lostpointercapture'] as const)pane.removeEventListener(type,end,true);
  document.removeEventListener('keydown',keyDown,true);
  window.removeEventListener('keyup',keyUp,true);
  window.removeEventListener('blur',blur);
  space=false;
  cancelGesture();
 };
 pane.addEventListener('pointerdown',down,true);
 pane.addEventListener('pointermove',move,true);
 for(const type of ['pointerup','pointercancel','lostpointercapture'] as const)pane.addEventListener(type,end,true);
 document.addEventListener('keydown',keyDown,true);
 window.addEventListener('keyup',keyUp,true);
 window.addEventListener('blur',blur);
 return {cancelGesture,dispose,limits:CHEST_CIRCLE_LIMITS};
}
