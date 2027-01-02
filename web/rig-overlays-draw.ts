/**
 * Pure projection, label placement and Canvas2D drawing routines for inspection overlays.
 */
import {t} from './i18n.ts';
import {boxesIntersect,placeLabels,type LabelBox} from './label-placement.ts';

export interface OverlayPoint {x:number;y:number}
export type OverlayProject=(x:number,y:number)=>OverlayPoint;

/** Designation polygons in rig world coordinates (Setup's Chest regions tool); colours are theme token values. */
/**
 * `handles` (#106, the Mesh panel's polygon regions): a square on every vertex, the `active` one filled with `handle`,
 * and the name as a label; `open` draws the outline unclosed (a polygon still being placed).
 */
export interface OverlayRegion {name:string;points:OverlayPoint[];stroke:string;fill:string;handles?:boolean;active?:number|null;open?:boolean;colors?:{handle:string;ink:string;labelBg:string}}
/**
 * A circle designation in rig world units (crop px = world px under the crop mapping): core r at full weight, dashed
 * outer circle at r + band. With handles it is the chest editor's drawing (centre, core edge on the right, band on
 * top, a label under the outer circle). Colours are theme token values.
 */
export interface OverlayCircle {center:OverlayPoint;r:number;band:number;/** #315: an ellipse row's vertical semi-axis (world px); absent for a circle. */ry?:number;/** #315: a clipped ellipse's medial clip x (world px). */clipX?:number;label?:string;/** Label rows below the outer circle, so two labels never overlap. */labelRow?:number;handles:boolean;flash?:boolean;colors:{stroke:string;fill:string;handle:string;ink:string;labelBg:string;flash:string}}
/**
 * Mesh edit preview in rig world coordinates: the selected slot's original triangles (cut out of the veil that dims the
 * rest of the rig), the edges after the delta by kind, moved-vertex ghosts and the vertices as handles. A box is in
 * canvas px. It is drawn over the original triangulation; nothing here retriangulates. Colours are theme token values.
 */
export interface OverlayMeshEdit {
 triangles:readonly OverlayPoint[][];
 edges:readonly {from:OverlayPoint;to:OverlayPoint;kind:'hull'|'interior'|'constraint'|'removed';hover?:boolean}[];
 ghosts:readonly {from:OverlayPoint;to:OverlayPoint}[];
 vertices:readonly {at:OverlayPoint;state:'source'|'moved'|'added'|'removed';selected:boolean;hover:boolean;pending:boolean}[];
 box?:{from:OverlayPoint;to:OverlayPoint};
 colors:{veil:string;edge:string;hull:string;constraint:string;removed:string;vertex:string;ink:string;selected:string;added:string;hover:string;box:string;boxFill:string};
}
/**
 * A chest landmark (#105) in rig world units: a diamond with its tag, and a guide from the cleavage to each apex (the
 * distance the producer derives a radius from). Colours are theme token values.
 */
export interface OverlayMarker {at:OverlayPoint;tag:string;active:boolean;colors:{stroke:string;fill:string;ink:string;labelBg:string};guideTo?:OverlayPoint[]}
/**
 * Setup weights (#107) in rig world coordinates: the selected slot's setup-pose mesh, each triangle filled with the mean
 * of its vertices' ramp colours and each vertex a dot in its own colour, over a veil that dims the rest of the rig.
 * `value` is the weight the colour was taken from (stored, never normalised); `hover` indexes `vertices` and draws its
 * label. Colours are theme token values.
 */
export interface OverlayWeights {
 triangles:readonly {points:readonly [number,number,number];color:string}[];
 vertices:readonly {at:OverlayPoint;index:number;value:number;color:string;label:string}[];
 hover:number|null;
 colors:{veil:string;edge:string;ink:string;labelBg:string;hover:string};
}
/**
 * Setup bones (#109) in rig world coordinates: every config anchor as a handle — an origin a square, a chain point a
 * circle, a tip a diamond — joined by its chain or bone-to-tip line; a pending anchor draws a dashed ghost from the
 * config's value; the hovered or selected anchor is ringed and labelled. Colours are theme token values.
 */
export interface OverlayAnchors {
 lines:readonly {from:OverlayPoint;to:OverlayPoint}[];
 anchors:readonly {at:OverlayPoint;from:OverlayPoint|null;kind:'at'|'point'|'tip';label:string;selected:boolean;hover:boolean}[];
 colors:{line:string;origin:string;point:string;tip:string;pending:string;selected:string;ink:string;labelBg:string};
}
export interface CircleLabelInput {center:OverlayPoint;pxBand:number;width:number;height?:number;row?:number}

export const isFinitePoint=(p:OverlayPoint):boolean=>Number.isFinite(p.x)&&Number.isFinite(p.y);
const validIndex=(i:unknown,len:number):i is number=>typeof i==='number'&&Number.isSafeInteger(i)&&i>=0&&i<len;
const LABEL_FONT='600 11px ui-monospace, monospace';

/** Canvas-pixel geometry of a circle designation, the same numbers the editor hit-tests against. */
export function projectCircle(project:OverlayProject,circle:Pick<OverlayCircle,'center'|'r'|'band'|'ry'>):{center:OverlayPoint;pxR:number;pxBand:number;pxRy?:number}|null {
 if(!isFinitePoint(circle.center)||!Number.isFinite(circle.r)||circle.r<0||!Number.isFinite(circle.band)||circle.band<0)return null;
 if(circle.ry!==undefined&&(!Number.isFinite(circle.ry)||circle.ry<0))return null;
 const {x,y}=circle.center,ry=circle.ry??circle.r,center=project(x,y),edge=project(x+circle.r,y),top=project(x,y+ry+circle.band);
 if(![center,edge,top].every(isFinitePoint))return null;
 const rawR=Math.hypot(edge.x-center.x,edge.y-center.y),rawTop=Math.hypot(top.x-center.x,top.y-center.y);
 if(!Number.isFinite(rawR)||!Number.isFinite(rawTop))return null;
 const pxR=Math.max(2,rawR);
 if(circle.ry===undefined)return {center,pxR,pxBand:Math.max(pxR+2,rawTop)};
 // #315: an ellipse row — pxRy is its vertical core; pxBand stays the distance to the band's top, where its handle sits.
 const low=project(x,y+ry);if(!isFinitePoint(low))return null;
 const rawRy=Math.hypot(low.x-center.x,low.y-center.y);if(!Number.isFinite(rawRy))return null;
 const pxRy=Math.max(2,rawRy);
 return {center,pxR,pxRy,pxBand:Math.max(pxRy+2,rawTop)};
}

/**
 * Circle coordinate label rects (#307): R (row 0 / image-left) anchors below-left of its outer ring, L (row 1 / image-right)
 * anchors below-right of its outer ring, away from the other circle. If two rects would still intersect, the later one
 * stacks vertically below the earlier one.
 */
export function circleLabelRects(items:readonly CircleLabelInput[]):LabelBox[] {
 const out:LabelBox[]=[];
 for(let i=0;i<items.length;i++){
  const item=items[i]!,w=item.width,h=item.height??15,other=items.length===2?items[1-i]:undefined;
  const leftSide=item.row!==undefined?item.row===0:other?item.center.x<=other.center.x:true;
  const x=items.length===1&&item.row===undefined?item.center.x-w/2:leftSide?item.center.x-w:item.center.x;
  let box:LabelBox={x,y:item.center.y+item.pxBand+3,w,h};
  for(let step=0;step<=out.length;step++){
   const hit=out.find(p=>boxesIntersect(box,p));if(!hit)break;
   const nextY=hit.y+Math.max(0,hit.h)+2;
   if(!Number.isFinite(nextY)||nextY<=box.y)break;
   box={...box,y:nextY};
  }
  out.push(box);
 }
 return out;
}

function projectDensePoints(raw:readonly OverlayPoint[],projected:(p:OverlayPoint)=>OverlayPoint|null):OverlayPoint[]|null {
 const out:OverlayPoint[]=[];
 for(let i=0;i<raw.length;i++){
  if(!Object.hasOwn(raw,i))return null;
  const p=projected(raw[i]!);if(!p)return null;
  out.push(p);
 }
 return out;
}

export function drawRegions(ctx:CanvasRenderingContext2D,regions:readonly OverlayRegion[],projected:(p:OverlayPoint)=>OverlayPoint|null):void {
 for(const region of regions){
  if(region.points.length<(region.open?1:3))continue;
  const points=projectDensePoints(region.points,projected);if(!points)continue;
  ctx.globalAlpha=1;ctx.setLineDash([]);ctx.beginPath();ctx.moveTo(points[0]!.x,points[0]!.y);for(const p of points.slice(1))ctx.lineTo(p.x,p.y);
  if(!region.open){ctx.closePath();ctx.fillStyle=region.fill;ctx.fill();}
  ctx.strokeStyle=region.stroke;ctx.lineWidth=1.6;ctx.stroke();
  if(region.handles&&region.colors){
   const c=region.colors;
   points.forEach((p,i)=>{const size=region.active===i?5:3.5;ctx.fillStyle=region.active===i?c.handle:c.ink;ctx.strokeStyle=region.stroke;ctx.lineWidth=1.5;ctx.fillRect(p.x-size,p.y-size,size*2,size*2);ctx.strokeRect(p.x-size,p.y-size,size*2,size*2);});
   const top=points.reduce((a,p)=>p.y<a.y?p:a,points[0]!);
   // An empty name draws no label (#111: one label per chain set, not per chain).
   if(region.name){ctx.font=LABEL_FONT;const width=ctx.measureText(region.name).width+8;ctx.fillStyle=c.labelBg;ctx.fillRect(top.x-width/2,top.y-24,width,15);ctx.fillStyle=region.stroke;ctx.fillText(region.name,top.x-width/2+4,top.y-13);}
  }
 }
}

export function drawCircles(ctx:CanvasRenderingContext2D,circles:readonly OverlayCircle[],project:OverlayProject):void {
 const drawnCircles=circles.flatMap(circle=>{const at=projectCircle(project,circle);return at?[{circle,at}]:[];});
 for(const {circle,at} of drawnCircles){
  const {center,pxR,pxBand}=at,pxRy=at.pxRy??pxR,c=circle.colors,ring=pxBand-pxRy;
  ctx.globalAlpha=.95;
  // #315: an ellipse row draws its own core and band ring; a clipped one is cut at its medial clip line.
  const clipPx=circle.clipX===undefined||!Number.isFinite(circle.clipX)?null:project(circle.clipX,circle.center.y).x;
  ctx.save();
  if(clipPx!==null&&Number.isFinite(clipPx)){ctx.beginPath();if(clipPx>center.x)ctx.rect(center.x-pxR-ring-4,center.y-pxBand-4,clipPx-(center.x-pxR-ring-4),2*pxBand+8);else ctx.rect(clipPx,center.y-pxBand-4,center.x+pxR+ring+4-clipPx,2*pxBand+8);ctx.clip();}
  ctx.beginPath();ctx.setLineDash([5,4]);ctx.strokeStyle=c.stroke;ctx.lineWidth=1.6;ctx.ellipse(center.x,center.y,pxR+ring,pxBand,0,0,Math.PI*2);ctx.stroke();
  ctx.beginPath();ctx.setLineDash([]);ctx.fillStyle=c.fill;ctx.lineWidth=2.2;ctx.ellipse(center.x,center.y,pxR,pxRy,0,0,Math.PI*2);ctx.fill();ctx.stroke();
  ctx.restore();ctx.strokeStyle=c.stroke;ctx.lineWidth=2.2;ctx.setLineDash([]);
  if(!circle.handles)continue;
  ctx.globalAlpha=1;
  ctx.beginPath();ctx.moveTo(center.x-7,center.y);ctx.lineTo(center.x+7,center.y);ctx.moveTo(center.x,center.y-7);ctx.lineTo(center.x,center.y+7);ctx.stroke();
  for(const [x,y,fill,stroke] of [[center.x,center.y,c.handle,c.stroke],[center.x+pxR,center.y,c.stroke,c.ink],[center.x,center.y-pxBand,c.ink,c.stroke]] as const){ctx.beginPath();ctx.fillStyle=fill;ctx.strokeStyle=stroke;ctx.lineWidth=2;ctx.arc(x,y,4.5,0,Math.PI*2);ctx.fill();ctx.stroke();}
 }
 const labelled=drawnCircles.filter(({circle})=>circle.handles&&!!circle.label);
 if(labelled.length){
  ctx.globalAlpha=1;ctx.font=LABEL_FONT;
  const rects=circleLabelRects(labelled.map(({circle,at})=>({center:at.center,pxBand:at.pxBand,width:ctx.measureText(circle.label!).width+8,row:circle.labelRow})));
  labelled.forEach(({circle},i)=>{
   const box=rects[i]!,c=circle.colors;
   ctx.fillStyle=circle.flash?c.flash:c.labelBg;ctx.fillRect(box.x,box.y,box.w,box.h);
   ctx.fillStyle=circle.flash?c.ink:c.stroke;ctx.fillText(circle.label!,box.x+4,box.y+11);
  });
 }
}

export function drawMarkers(ctx:CanvasRenderingContext2D,markers:readonly OverlayMarker[],projected:(p:OverlayPoint)=>OverlayPoint|null,width:number,height:number):void {
 const drawn:{marker:OverlayMarker;at:OverlayPoint}[]=[];
 for(const marker of markers){
  const at=projected(marker.at);if(!at)continue;const c=marker.colors;drawn.push({marker,at});
  ctx.globalAlpha=.9;ctx.setLineDash([3,3]);ctx.strokeStyle=c.stroke;ctx.lineWidth=1.2;
  for(const to of marker.guideTo??[]){const end=projected(to);if(!end)continue;ctx.beginPath();ctx.moveTo(at.x,at.y);ctx.lineTo(end.x,end.y);ctx.stroke();}
  ctx.setLineDash([]);ctx.globalAlpha=1;const size=marker.active?7:5.5;
  ctx.beginPath();ctx.moveTo(at.x,at.y-size);ctx.lineTo(at.x+size,at.y);ctx.lineTo(at.x,at.y+size);ctx.lineTo(at.x-size,at.y);ctx.closePath();
  ctx.fillStyle=c.fill;ctx.fill();ctx.strokeStyle=c.ink;ctx.lineWidth=marker.active?2.4:1.6;ctx.stroke();
 }
 // Labels avoid each other (#147): a moved label keeps a leader to its point; one with no free slot shows on hover only.
 ctx.font=LABEL_FONT;
 const placed=placeLabels(drawn.map(({marker,at})=>({at,width:ctx.measureText(t(marker.tag)).width+8,pinned:marker.active})),{gap:10,rise:3,bounds:{width,height},obstacles:drawn.map(({marker,at})=>{const r=marker.active?8:6.5;return {x:at.x-r,y:at.y-r,w:r*2,h:r*2};})});
 // Leaders first, so no leader crosses another joint's label.
 drawn.forEach(({marker,at},i)=>{
  const {box,visible,moved}=placed[i]!;if(!visible||!moved)return;
  const ex=Math.min(Math.max(at.x,box.x),box.x+box.w),ey=Math.min(Math.max(at.y,box.y),box.y+box.h);
  ctx.globalAlpha=.85;ctx.strokeStyle=marker.colors.stroke;ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(at.x,at.y);ctx.lineTo(ex,ey);ctx.stroke();ctx.globalAlpha=1;
 });
 drawn.forEach(({marker},i)=>{
  const {box,visible}=placed[i]!,c=marker.colors;if(!visible)return;
  ctx.fillStyle=c.labelBg;ctx.fillRect(box.x,box.y,box.w,box.h);ctx.fillStyle=c.stroke;ctx.fillText(t(marker.tag),box.x+4,box.y+11);
 });
}

export function drawMeshEdit(ctx:CanvasRenderingContext2D,edit:OverlayMeshEdit,projected:(p:OverlayPoint)=>OverlayPoint|null,width:number,height:number):void {
 const c=edit.colors;ctx.save();ctx.globalAlpha=1;ctx.setLineDash([]);
 // The rest of the rig dims; the edited slot's own triangles are cut out of the veil so its art stays at full opacity.
 ctx.fillStyle=c.veil;ctx.fillRect(0,0,width,height);
 ctx.globalCompositeOperation='destination-out';ctx.fillStyle=c.ink;ctx.beginPath();
 for(const triangle of edit.triangles){if(triangle.length<3)continue;const points=projectDensePoints(triangle,projected);if(!points)continue;ctx.moveTo(points[0]!.x,points[0]!.y);for(const p of points.slice(1))ctx.lineTo(p.x,p.y);ctx.closePath();}
 ctx.fill();ctx.globalCompositeOperation='source-over';
 const segment=(from:OverlayPoint,to:OverlayPoint)=>{const a=projected(from),b=projected(to);if(a&&b){ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);}};
 const stroke=(kind:OverlayMeshEdit['edges'][number]['kind'],color:string,lineWidth:number,dash:number[]=[])=>{ctx.beginPath();ctx.setLineDash(dash);ctx.strokeStyle=color;ctx.lineWidth=lineWidth;for(const e of edit.edges)if(e.kind===kind)segment(e.from,e.to);ctx.stroke();};
 stroke('removed',c.removed,1.4,[4,3]);stroke('interior',c.edge,1);stroke('constraint',c.constraint,2.4);stroke('hull',c.hull,2.2);
 ctx.beginPath();ctx.setLineDash([2,3]);ctx.strokeStyle=c.ink;ctx.lineWidth=1;for(const g of edit.ghosts)segment(g.from,g.to);ctx.stroke();
 ctx.beginPath();ctx.setLineDash([]);ctx.strokeStyle=c.hover;ctx.lineWidth=3.2;for(const e of edit.edges)if(e.hover)segment(e.from,e.to);ctx.stroke();
 for(const v of edit.vertices){
  const p=projected(v.at);if(!p)continue;
  if(v.state==='removed'){ctx.beginPath();ctx.strokeStyle=c.removed;ctx.lineWidth=1.6;ctx.moveTo(p.x-4,p.y-4);ctx.lineTo(p.x+4,p.y+4);ctx.moveTo(p.x+4,p.y-4);ctx.lineTo(p.x-4,p.y+4);ctx.stroke();continue;}
  const r=v.selected?4.6:3.4;ctx.beginPath();ctx.fillStyle=v.selected?c.selected:v.state==='added'?c.added:c.vertex;ctx.strokeStyle=v.state==='moved'?c.selected:c.ink;ctx.lineWidth=v.state==='moved'?2:1.2;ctx.arc(p.x,p.y,r,0,Math.PI*2);ctx.fill();ctx.stroke();
  if(v.hover||v.pending){ctx.beginPath();ctx.strokeStyle=v.pending?c.constraint:c.hover;ctx.lineWidth=2;ctx.arc(p.x,p.y,7.5,0,Math.PI*2);ctx.stroke();}
 }
 if(edit.box&&isFinitePoint(edit.box.from)&&isFinitePoint(edit.box.to)){const {from,to}=edit.box,x=Math.min(from.x,to.x),y=Math.min(from.y,to.y),w=Math.abs(to.x-from.x),h=Math.abs(to.y-from.y);ctx.fillStyle=c.boxFill;ctx.fillRect(x,y,w,h);ctx.setLineDash([4,3]);ctx.strokeStyle=c.box;ctx.lineWidth=1;ctx.strokeRect(x+.5,y+.5,w,h);}
 ctx.restore();
}

export function drawWeights(ctx:CanvasRenderingContext2D,w:OverlayWeights,projected:(p:OverlayPoint)=>OverlayPoint|null,width:number,height:number):void {
 const c=w.colors,points=w.vertices.map(v=>projected(v.at));ctx.save();ctx.globalAlpha=1;ctx.setLineDash([]);
 ctx.fillStyle=c.veil;ctx.fillRect(0,0,width,height);
 for(const tri of w.triangles){
  const i0=tri.points[0],i1=tri.points[1],i2=tri.points[2];
  if(!validIndex(i0,points.length)||!validIndex(i1,points.length)||!validIndex(i2,points.length))continue;
  const a=points[i0],b=points[i1],d=points[i2];if(!a||!b||!d)continue;
  ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.lineTo(d.x,d.y);ctx.closePath();ctx.globalAlpha=.72;ctx.fillStyle=tri.color;ctx.fill();ctx.globalAlpha=.5;ctx.strokeStyle=c.edge;ctx.lineWidth=.8;ctx.stroke();
 }
 ctx.globalAlpha=1;
 w.vertices.forEach((v,i)=>{const p=points[i];if(!p)return;ctx.beginPath();ctx.fillStyle=v.color;ctx.strokeStyle=c.ink;ctx.lineWidth=1.1;ctx.arc(p.x,p.y,3.4,0,Math.PI*2);ctx.fill();ctx.stroke();});
 const hi=w.hover!==null&&validIndex(w.hover,w.vertices.length)?w.hover:null;
 const h=hi===null?null:w.vertices[hi],hp=hi===null?null:points[hi];
 if(h&&hp){
  ctx.beginPath();ctx.strokeStyle=c.hover;ctx.lineWidth=2;ctx.arc(hp.x,hp.y,7.5,0,Math.PI*2);ctx.stroke();
  ctx.font=LABEL_FONT;const tw=ctx.measureText(h.label).width+10,lx=Math.min(Math.max(2,hp.x+11),width-tw-2),ly=Math.max(14,hp.y-11);
  ctx.fillStyle=c.labelBg;ctx.fillRect(lx,ly-12,tw,17);ctx.fillStyle=c.hover;ctx.fillText(h.label,lx+5,ly);
 }
 ctx.restore();
}

export function drawAnchors(ctx:CanvasRenderingContext2D,b:OverlayAnchors,projected:(p:OverlayPoint)=>OverlayPoint|null):void {
 const c=b.colors;ctx.save();ctx.globalAlpha=1;
 ctx.setLineDash([]);ctx.lineWidth=1.6;ctx.strokeStyle=c.line;ctx.beginPath();
 for(const l of b.lines){const from=projected(l.from),to=projected(l.to);if(from&&to){ctx.moveTo(from.x,from.y);ctx.lineTo(to.x,to.y);}}
 ctx.stroke();
 ctx.setLineDash([3,3]);ctx.strokeStyle=c.pending;ctx.lineWidth=1.2;ctx.beginPath();
 for(const a of b.anchors){if(!a.from)continue;const from=projected(a.from),to=projected(a.at);if(from&&to){ctx.moveTo(from.x,from.y);ctx.lineTo(to.x,to.y);}}
 ctx.stroke();ctx.setLineDash([]);
 const labels:{at:OverlayPoint;text:string;color:string}[]=[];
 for(const a of b.anchors){
  const p=projected(a.at);if(!p)continue;
  if(a.from){const g=projected(a.from);if(g){ctx.beginPath();ctx.strokeStyle=c.pending;ctx.lineWidth=1;ctx.arc(g.x,g.y,2.5,0,Math.PI*2);ctx.stroke();}}
  const fill=a.from?c.pending:a.kind==='at'?c.origin:a.kind==='point'?c.point:c.tip,size=a.selected||a.hover?6:4.5;
  ctx.beginPath();
  if(a.kind==='at')ctx.rect(p.x-size,p.y-size,size*2,size*2);
  else if(a.kind==='point')ctx.arc(p.x,p.y,size,0,Math.PI*2);
  else{ctx.moveTo(p.x,p.y-size-1);ctx.lineTo(p.x+size+1,p.y);ctx.lineTo(p.x,p.y+size+1);ctx.lineTo(p.x-size-1,p.y);ctx.closePath();}
  ctx.fillStyle=fill;ctx.fill();ctx.strokeStyle=c.ink;ctx.lineWidth=1.3;ctx.stroke();
  if(a.selected||a.hover){ctx.beginPath();ctx.strokeStyle=c.selected;ctx.lineWidth=2;ctx.arc(p.x,p.y,size+4,0,Math.PI*2);ctx.stroke();}
  if(a.selected||a.hover||a.from)labels.push({at:p,text:a.label,color:a.selected||a.hover?c.selected:c.pending});
 }
 ctx.font=LABEL_FONT;
 for(const l of labels){const w=ctx.measureText(l.text).width+8,lx=l.at.x+10,ly=l.at.y-9;ctx.fillStyle=c.labelBg;ctx.fillRect(lx,ly-11,w,15);ctx.fillStyle=l.color;ctx.fillText(l.text,lx+4,ly);}
 ctx.restore();
}
