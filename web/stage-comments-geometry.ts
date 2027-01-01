/** Pane-space resizing and pin placement for comments whose codec supports geometry edits. */
import type {CameraPoint} from './camera-view.ts';
import {t} from './i18n.ts';

type PaneRegion=CameraPoint&{width:number;height:number};
type PaneSize=Pick<HTMLElement,'clientWidth'|'clientHeight'>;
type ResizeHandle=readonly [name:string,x:number,y:number];
export interface CommentGeometryDrag {
 id:number;
 start:CameraPoint;
 screen:PaneRegion;
 handle:string;
}

export function dragCommentRegion(drag:CommentGeometryDrag,point:CameraPoint,pane:PaneSize):PaneRegion {
 const {screen,handle,start}=drag,dx=point.x-start.x,dy=point.y-start.y;
 let {x,y}=screen,right=x+screen.width,bottom=y+screen.height;
 if(handle==='move'){
  x=Math.max(0,Math.min(pane.clientWidth-screen.width,x+dx));
  y=Math.max(0,Math.min(pane.clientHeight-screen.height,y+dy));
  right=x+screen.width;bottom=y+screen.height;
 }else{
  if(handle.includes('w'))x=Math.max(0,Math.min(right-1,x+dx));
  if(handle.includes('e'))right=Math.min(pane.clientWidth,Math.max(x+1,right+dx));
  if(handle.includes('n'))y=Math.max(0,Math.min(bottom-1,y+dy));
  if(handle.includes('s'))bottom=Math.min(pane.clientHeight,Math.max(y+1,bottom+dy));
 }
 return {x,y,width:right-x,height:bottom-y};
}

/** Keep resized areas on whole source pixels with a one-pixel minimum on the held edge. */
export function snapCommentCorners(a:CameraPoint,b:CameraPoint,handle?:string):[CameraPoint,CameraPoint] {
 let x=Math.round(a.x),y=Math.round(a.y),right=Math.round(b.x),bottom=Math.round(b.y);
 if(right<=x){if(handle?.includes('w'))x=right-1;else right=x+1;}
 if(bottom<=y){if(handle?.includes('n'))y=bottom-1;else bottom=y+1;}
 return [{x,y},{x:right,y:bottom}];
}

/** Fit the pin in the pane and keep its center clear of earlier pins and the active resize handles. */
export function placeGeometryPin(pin:HTMLButtonElement,anchor:CameraPoint,pane:PaneSize,placed:PaneRegion[]):void {
 const width=pin.offsetWidth||24,height=pin.offsetHeight||24;
 const clamp=(n:number,size:number,limit:number)=>Math.max(size/2,Math.min(limit-size/2,n));
 const clear=(x:number,y:number)=>placed.every(p=>Math.abs(p.x-x)>=(p.width+width)/2+2||Math.abs(p.y-y)>=(p.height+height)/2+2);
 let x=clamp(anchor.x,width,pane.clientWidth),y=clamp(anchor.y,height,pane.clientHeight),distance=Infinity;
 if(!clear(x,y)){
  for(let py=height/2;py<=pane.clientHeight-height/2;py+=height+4){
   for(let px=width/2;px<=pane.clientWidth-width/2;px+=width+4){
    const d=(px-anchor.x)**2+(py-anchor.y)**2;
    if(d<distance&&clear(px,py)){x=px;y=py;distance=d;}
   }
  }
 }
 placed.push({x,y,width,height});
 Object.assign(pin.style,{left:x+'px',top:y+'px'});
}


/** Paint the editable box and its eight handles on the existing comment layer. */
export function renderCommentGeometry(layer:HTMLElement,box:HTMLDivElement,r:PaneRegion,handles:readonly ResizeHandle[]):void {
 box.dataset.commentHandle='move';
 Object.assign(box.style,{pointerEvents:'auto',cursor:'move'});
 layer.prepend(box);
 for(const [name,x,y] of handles){
  const handle=document.createElement('button');
  handle.type='button';handle.dataset.commentHandle=name;handle.className='stage-comment-ui';
  handle.setAttribute('aria-label',t('Resize comment area: {0}').replace('{0}',name));
  Object.assign(handle.style,{
   position:'absolute',left:r.x+r.width*x+'px',top:r.y+r.height*y+'px',
   width:'12px',height:'12px',minWidth:'12px',minHeight:'12px',padding:'0',
   transform:'translate(-50%,-50%)',pointerEvents:'auto',cursor:name+'-resize',
   borderWidth:'2px',borderStyle:'solid',borderColor:'var(--link)',background:'var(--rv-panel)',
  });
  layer.append(handle);
 }
}
