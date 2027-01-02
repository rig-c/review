/** Inspection graphics from the last successfully drawn public player pose. */
import {partBounds} from './part-selection.ts';
import {
 drawAnchors,
 drawCircles,
 drawMarkers,
 drawMeshEdit,
 drawRegions,
 drawWeights,
 isFinitePoint,
 type OverlayAnchors,
 type OverlayCircle,
 type OverlayMarker,
 type OverlayMeshEdit,
 type OverlayPoint,
 type OverlayProject,
 type OverlayRegion,
 type OverlayWeights,
} from './rig-overlays-draw.ts';
import type {CompareResponse} from '../src/compare.ts';
import type {ControlPart} from '../src/control.ts';
import type {BoneWorld,PosedFrame,RigPlayer} from '@rig-c/play';

export {
 circleLabelRects,
 projectCircle,
 type CircleLabelInput,
 type OverlayAnchors,
 type OverlayCircle,
 type OverlayMarker,
 type OverlayMeshEdit,
 type OverlayPoint,
 type OverlayProject,
 type OverlayRegion,
 type OverlayWeights,
} from './rig-overlays-draw.ts';

export interface BoneOverlaySpec {name:string;parent?:string;length?:number}
export interface RigOverlaySettings {images:boolean;mesh:boolean;bones:boolean;meshOpacity:number}
export interface OverlayPlayer extends Pick<RigPlayer,'posedFrame'|'bone'> {}
interface OverlayLine {from:OverlayPoint;to:OverlayPoint;slot?:string}
interface OverlayBone {name:string;point:OverlayPoint;xAxis:OverlayPoint;yAxis:OverlayPoint}
/** `meshTriangles`: per slot, the triangles the mesh layer draws from the captured pose (#106 bar 1 reads it). */
export interface RigOverlayGeometry {selection:OverlayLine[];mesh:OverlayLine[];meshTriangles:Record<string,number>;bones:OverlayLine[];joints:OverlayBone[];warnings:string[];captured:{mesh:boolean;bones:boolean}}
export interface OverlaySnapshot {
 available:boolean;needsCapture:boolean;meshEdges:number;meshTriangles:Record<string,number>;boneCount:number;
 capabilities:{images:boolean;mesh:boolean;bones:boolean};warnings:string[];
}
export interface OverlayView {project:OverlayProject;settings:RigOverlaySettings;dpr?:number;regions?:readonly OverlayRegion[];circles?:readonly OverlayCircle[];markers?:readonly OverlayMarker[];meshEdit?:OverlayMeshEdit|null;weights?:OverlayWeights|null;anchors?:OverlayAnchors|null;clip?:{x:number;y:number;width:number;height:number}}
export interface OverlayRefresh extends OverlayView {player:OverlayPlayer|null;bones:readonly BoneOverlaySpec[];frame?:PosedFrame;selectedSlot?:string|null}

const point=(x:number,y:number):OverlayPoint=>({x,y});
const message=(error:unknown)=>error instanceof Error?error.message:String(error);
const validTriIndex=(index:unknown,vertexLength:number):index is number=>
 typeof index==='number'&&Number.isSafeInteger(index)&&index>=0&&index*2+1<vertexLength;

// Slot names are data, including __proto__ and constructor. Keep missing slots absent in snapshots too.
function triangleCounts(source?:Record<string,number>):Record<string,number>{
 const counts:Record<string,number>=Object.create(null);
 return source?Object.assign(counts,source):counts;
}

function meshLines(frame:PosedFrame,warnings:string[],triangles:Record<string,number>):OverlayLine[]{
 const lines:OverlayLine[]=[];
 for(const slot of frame.order){
  if(slot.kind!=='mesh')continue;
  const edges=new Set<string>(),vLen=slot.vertices.length,tLen=slot.triangles.length;
  if(vLen%2||tLen%3){warnings.push(`Mesh overlay ${slot.slot}: incomplete coordinates or triangle`);continue;}
  for(let i=0;i<tLen;i+=3){
   const i0=Object.hasOwn(slot.triangles,i)?slot.triangles[i]:undefined;
   const i1=Object.hasOwn(slot.triangles,i+1)?slot.triangles[i+1]:undefined;
   const i2=Object.hasOwn(slot.triangles,i+2)?slot.triangles[i+2]:undefined;
   if(!validTriIndex(i0,vLen)||!validTriIndex(i1,vLen)||!validTriIndex(i2,vLen)){warnings.push(`Mesh overlay ${slot.slot}: triangle index outside posed vertices`);continue;}
   const p0=point(slot.vertices[i0*2]!,slot.vertices[i0*2+1]!);
   const p1=point(slot.vertices[i1*2]!,slot.vertices[i1*2+1]!);
   const p2=point(slot.vertices[i2*2]!,slot.vertices[i2*2+1]!);
   if(!isFinitePoint(p0)||!isFinitePoint(p1)||!isFinitePoint(p2)){warnings.push(`Mesh overlay ${slot.slot}: nonfinite posed vertex`);continue;}
   triangles[slot.slot]=(triangles[slot.slot]??0)+1;
   const ids=[i0,i1,i2] as const,pts=[p0,p1,p2] as const;
   for(let edge=0;edge<3;edge++){
    const a=ids[edge]!,b=ids[(edge+1)%3]!,key=a<b?`${a}:${b}`:`${b}:${a}`;
    if(edges.has(key))continue;edges.add(key);
    lines.push({from:{...pts[edge]!},to:{...pts[(edge+1)%3]!},slot:slot.slot});
   }
  }
 }
 return lines;
}

/** Takes copies; later seeks cannot turn an old overlay into a prepared pose. */
export function captureRigGeometry(player:OverlayPlayer,specs:readonly BoneOverlaySpec[],layers:Pick<RigOverlaySettings,'mesh'|'bones'>,frame?:PosedFrame,selectedSlot?:string|null):RigOverlayGeometry{
 const geometry:RigOverlayGeometry={selection:[],mesh:[],meshTriangles:triangleCounts(),bones:[],joints:[],warnings:[],captured:{mesh:false,bones:false}};
 if(selectedSlot){try{const bounds=partBounds(frame??player.posedFrame(null),selectedSlot);if(bounds&&[bounds.x,bounds.y,bounds.width,bounds.height].every(Number.isFinite)&&bounds.width>=0&&bounds.height>=0){const {x,y,width,height}=bounds,points=[point(x,y),point(x+width,y),point(x+width,y+height),point(x,y+height)];geometry.selection=points.map((from,i)=>({from,to:points[(i+1)%4]!,slot:selectedSlot}));}}catch(error){geometry.warnings.push(`Selection bounds unavailable: ${message(error)}`);}}
 if(layers.mesh){
  try{geometry.mesh=meshLines(frame??player.posedFrame(),geometry.warnings,geometry.meshTriangles);geometry.captured.mesh=true;}
  catch(error){geometry.warnings.push(`Mesh overlay unavailable: ${message(error)}`);}
 }
 if(layers.bones){
  const found=new Map<string,BoneWorld>();
  const read=(name:string):BoneWorld|null=>{
   if(found.has(name))return found.get(name)!;
   try{const value=player.bone(name);if(![value.x,value.y,value.a,value.b,value.c,value.d].every(Number.isFinite))throw new Error('nonfinite world transform');const copied={...value};found.set(name,copied);return copied;}
   catch(error){geometry.warnings.push(`Bone overlay ${name}: ${message(error)}`);return null;}
  };
  const names=new Set<string>();
  for(const spec of specs){
   if(!spec.name||names.has(spec.name)){geometry.warnings.push('Bone overlay: missing or duplicate declared name');continue;}names.add(spec.name);
   const bone=read(spec.name);if(!bone?.active)continue;
   const from=point(bone.x,bone.y);
   geometry.joints.push({name:spec.name,point:from,xAxis:point(bone.a,bone.c),yAxis:point(bone.b,bone.d)});
   if(spec.length!==undefined&&(!Number.isFinite(spec.length)||spec.length<0)){geometry.warnings.push(`Bone overlay ${spec.name}: invalid declared length`);continue;}
   if(spec.length!==undefined&&spec.length>0){
    const to=point(bone.x+bone.a*spec.length,bone.y+bone.c*spec.length);
    if(!isFinitePoint(to)){geometry.warnings.push(`Bone overlay ${spec.name}: invalid declared length`);continue;}
    geometry.bones.push({from:{...from},to});
   } else if(spec.parent){const parent=read(spec.parent);if(parent?.active)geometry.bones.push({from:point(parent.x,parent.y),to:{...from}});}
  }
  geometry.captured.bones=true;
 }
 return geometry;
}

/**
 * The canvas must be a sibling above rigRoot. refresh follows an actual successful
 * draw; redraw is for camera/layer changes and never samples a prepared player.
 */
export class RigOverlays {
 private geometry:RigOverlayGeometry|null=null;
 private playerAvailable=false;
 private disposed=false;
 private readonly visibility:string;
 private readonly pointerEvents:string;
 constructor(private readonly host:{canvas:HTMLCanvasElement;rigRoot:HTMLElement}){
  this.visibility=host.rigRoot.style.visibility;this.pointerEvents=host.canvas.style.pointerEvents;
  host.canvas.style.pointerEvents='none';
 }
 refresh(input:OverlayRefresh):OverlaySnapshot{
  if(this.disposed)return this.unavailable('Overlay has been disposed');
  this.playerAvailable=!!input.player;
  this.geometry=input.player?captureRigGeometry(input.player,input.bones,input.settings,input.frame,input.selectedSlot):null;
  return this.redraw(input);
 }
 redraw({project,settings,dpr=globalThis.devicePixelRatio??1,regions=[],circles=[],markers=[],meshEdit=null,weights=null,anchors=null,clip}:OverlayView):OverlaySnapshot{
  if(this.disposed)return this.unavailable('Overlay has been disposed');
  this.host.rigRoot.style.visibility=settings.images?this.visibility:'hidden';
  const warnings=[...(this.geometry?.warnings??[])],ctx=this.host.canvas.getContext('2d');
  const captured=this.geometry?.captured;
  const needsCapture=this.playerAvailable&&((settings.mesh&&!captured?.mesh)||(settings.bones&&!captured?.bones));
  if(needsCapture)warnings.push('Overlay pending: a successful rig draw is required for the selected layers');
  if(!this.playerAvailable&&(settings.mesh||settings.bones))warnings.push('Overlay unavailable: no successfully drawn rig pose');
  if(!ctx){warnings.push('Overlay unavailable: Canvas2D context missing');return this.snapshot(false,needsCapture,warnings);}
  const width=this.host.canvas.clientWidth,height=this.host.canvas.clientHeight;
  if(!Number.isFinite(dpr)||dpr<=0){warnings.push('Overlay unavailable: positive finite pixel ratio required');ctx.clearRect(0,0,this.host.canvas.width,this.host.canvas.height);return this.snapshot(false,needsCapture,warnings);}
  if(!Number.isFinite(width)||!Number.isFinite(height)){warnings.push('OVERLAY_BOUNDS_INVALID');ctx.clearRect(0,0,this.host.canvas.width,this.host.canvas.height);return this.snapshot(false,needsCapture,warnings);}
  if(width<=0||height<=0){ctx.clearRect(0,0,this.host.canvas.width,this.host.canvas.height);return this.snapshot(true,needsCapture,warnings);}
  const pw=Math.max(1,Math.round(width*dpr)),ph=Math.max(1,Math.round(height*dpr));
  if(!Number.isFinite(pw)||!Number.isFinite(ph)){warnings.push('OVERLAY_BOUNDS_INVALID');ctx.clearRect(0,0,this.host.canvas.width,this.host.canvas.height);return this.snapshot(false,needsCapture,warnings);}
  if(this.host.canvas.width!==pw)this.host.canvas.width=pw;
  if(this.host.canvas.height!==ph)this.host.canvas.height=ph;
  ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,width,height);
  const projected=(p:OverlayPoint):OverlayPoint|null=>{
   const value=project(p.x,p.y);if(isFinitePoint(value))return value;
   if(!warnings.includes('Overlay projection returned nonfinite coordinates'))warnings.push('Overlay projection returned nonfinite coordinates');return null;
  };
  const line=(value:OverlayLine)=>{const from=projected(value.from),to=projected(value.to);if(from&&to){ctx.moveTo(from.x,from.y);ctx.lineTo(to.x,to.y);}};
  ctx.save();
  try{
   if(clip&&[clip.x,clip.y,clip.width,clip.height].every(Number.isFinite)&&clip.width>=0&&clip.height>=0){ctx.beginPath();ctx.rect(clip.x,clip.y,clip.width,clip.height);ctx.clip();}
   if(settings.mesh&&captured?.mesh){
    ctx.strokeStyle='#007d98';ctx.lineWidth=2.3;ctx.globalAlpha=Math.max(0,Math.min(1,Number.isFinite(settings.meshOpacity)?settings.meshOpacity:0));
    ctx.beginPath();for(const edge of this.geometry!.mesh)line(edge);ctx.stroke();
    ctx.strokeStyle='#69f1ff';ctx.lineWidth=.9;ctx.beginPath();for(const edge of this.geometry!.mesh)line(edge);ctx.stroke();
   }
   if(settings.bones&&captured?.bones){
    ctx.globalAlpha=1;ctx.strokeStyle='#5c3b00';ctx.lineWidth=3;ctx.beginPath();for(const edge of this.geometry!.bones)line(edge);ctx.stroke();
    ctx.strokeStyle='#ffe26b';ctx.lineWidth=1.3;ctx.beginPath();for(const edge of this.geometry!.bones)line(edge);ctx.stroke();
    for(const bone of this.geometry!.joints){
     const center=projected(bone.point);if(!center)continue;
     // Axis ticks are display glyphs, not invented bone lengths.
     for(const [axis,color] of [[bone.xAxis,'#ff876f'],[bone.yAxis,'#80e9a2']] as const){
      const end=projected(point(bone.point.x+axis.x,bone.point.y+axis.y));if(!end)continue;
      const dx=end.x-center.x,dy=end.y-center.y,length=Math.hypot(dx,dy);if(!Number.isFinite(length)||length===0)continue;
      ctx.strokeStyle=color;ctx.lineWidth=1.5;ctx.beginPath();ctx.moveTo(center.x,center.y);ctx.lineTo(center.x+dx/length*9,center.y+dy/length*9);ctx.stroke();
     }
     ctx.fillStyle='#ffe26b';ctx.strokeStyle='#44310d';ctx.lineWidth=1;ctx.beginPath();ctx.arc(center.x,center.y,2.8,0,Math.PI*2);ctx.fill();ctx.stroke();
    }
   }
   // Designations are drawn over the drawn rig only; they are values the reviewer typed, not rig geometry.
   if(this.playerAvailable){
    drawRegions(ctx,regions,projected);
    drawCircles(ctx,circles,project);
    drawMarkers(ctx,markers,projected,width,height);
    ctx.globalAlpha=1;
    if(meshEdit)drawMeshEdit(ctx,meshEdit,projected,width,height);
    else if(weights)drawWeights(ctx,weights,projected,width,height);
    if(anchors)drawAnchors(ctx,anchors,projected);
   }
   if(this.geometry?.selection.length&&!meshEdit&&!weights&&!anchors){ctx.globalAlpha=1;ctx.strokeStyle='#ffbb47';ctx.lineWidth=2;ctx.setLineDash([5,3]);ctx.beginPath();for(const edge of this.geometry.selection)line(edge);ctx.stroke();ctx.setLineDash([]);}
  }finally{ctx.restore();}
  return this.snapshot(true,needsCapture,warnings);
 }
 clear():void{
  this.geometry=null;this.playerAvailable=false;
  const ctx=this.host.canvas.getContext('2d');if(ctx){ctx.save();ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,this.host.canvas.width,this.host.canvas.height);ctx.restore();}
 }
 dispose():void{
  if(this.disposed)return;this.clear();this.host.rigRoot.style.visibility=this.visibility;this.host.canvas.style.pointerEvents=this.pointerEvents;this.disposed=true;
 }
 private snapshot(canvasAvailable:boolean,needsCapture:boolean,warnings:string[]):OverlaySnapshot{
  return {available:this.playerAvailable&&canvasAvailable,needsCapture,meshEdges:this.geometry?.mesh.length??0,meshTriangles:triangleCounts(this.geometry?.meshTriangles),boneCount:this.geometry?.joints.length??0,capabilities:{images:this.playerAvailable,mesh:this.playerAvailable&&canvasAvailable,bones:this.playerAvailable&&canvasAvailable},warnings};
 }
 private unavailable(warning:string):OverlaySnapshot{return {available:false,needsCapture:false,meshEdges:0,meshTriangles:triangleCounts(),boneCount:0,capabilities:{images:false,mesh:false,bones:false},warnings:[warning]};}
}

type OverlaySide=Exclude<ControlPart['side'],'single'>;
type ClippedProjection={clip:NonNullable<OverlayView['clip']>};

/** The drawing inputs used by overlays, independent of the mounted screen. */
interface RigOverlayContext<Projection extends ClippedProjection> {
 readonly activeSetupBones:() => readonly string[]|null;
 readonly animationPanel:{redraw(bonePoints:boolean):void}|null;
 readonly bonesPanel:{overlay():OverlayAnchors|null}|null;
 readonly chestCircles:() => readonly OverlayCircle[];
 readonly chestMarkers:() => readonly OverlayMarker[];
 readonly chestRegions:() => readonly OverlayRegion[];
 readonly clothPanel:{overlayRegions():readonly OverlayRegion[]}|null;
 readonly currentAuthoredProjection:() => Projection|null;
 readonly cutsPanel:{overlayRegions():readonly OverlayRegion[];overlayMarkers():readonly OverlayMarker[]}|null;
 readonly drawPlayer:(player:RigPlayer) => void;
 readonly drawRig:(draw:() => void) => void;
 readonly duration:number;
 readonly editSide:OverlaySide;
 readonly el:(id:string) => HTMLElement;
 readonly heldSceneCamera:() => {pose:PosedFrame}|null;
 readonly idlePanel:{place(duration:number):void}|null;
 readonly inDrawRig:boolean;
 lastOverlay:OverlaySnapshot|null;
 readonly layers:RigOverlaySettings;
 readonly managed:boolean;
 readonly mayRender:() => boolean;
 readonly meshEditor:{overlay():OverlayMeshEdit|null}|null;
 readonly meshPanel:{overlayRegions():readonly OverlayRegion[];overlayCircles():readonly OverlayCircle[]}|null;
 readonly overlays:Pick<RigOverlays,'refresh'|'redraw'>|null;
 readonly pairData:Pick<CompareResponse,'a'|'b'>|null;
 readonly pairOverlays:Partial<Record<OverlaySide,Pick<RigOverlays,'refresh'|'redraw'>>>;
 readonly pairPlayers:Partial<Record<OverlaySide,OverlayPlayer>>;
 readonly pairScales:Record<OverlaySide,number>;
 readonly paired:boolean;
 readonly parts:{frame(side:ControlPart['side']):PosedFrame|undefined;value():Pick<ControlPart,'slot'|'side'>|null}|null;
 readonly player:RigPlayer|null;
 readonly playing:boolean;
 readonly rigDifference:object|null;
 readonly rigFieldsPanel:{place():void}|null;
 readonly rigProject:(authored:Projection|null) => OverlayProject;
 readonly seekingControl:boolean;
 readonly switchingSide:boolean;
 readonly text:(id:string,value:string) => void;
 readonly toolSide:() => ControlPart['side'];
 readonly weightsView:{overlay():OverlayWeights|null}|null;
}

export function redrawOverlay<Projection extends ClippedProjection>(stage:RigOverlayContext<Projection>, fresh:boolean):void {
 if(stage.managed&&!stage.mayRender())return;
 if(stage.switchingSide)return;
 // Fit and editor notifications inside drawRig are followed by its fresh capture.
 if(stage.rigDifference||!fresh&&stage.inDrawRig)return;
 if(stage.paired)redrawOtherSide(stage, fresh);
 const authored=stage.currentAuthoredProjection();
 stage.animationPanel?.redraw(stage.layers.bones);
 if(!stage.overlays||!stage.player)return;
 const project=stage.rigProject(authored);
 const regions=[...stage.chestRegions(),...(stage.meshPanel?.overlayRegions()??[]),...(stage.cutsPanel?.overlayRegions()??[]),...(stage.clothPanel?.overlayRegions()??[])],circles=[...stage.chestCircles(),...(stage.meshPanel?.overlayCircles()??[])],markers=[...stage.chestMarkers(),...(stage.cutsPanel?.overlayMarkers()??[])];
 const overlayView={project,settings:stage.layers,regions,circles,markers,meshEdit:stage.meshEditor?.overlay(),weights:stage.weightsView?.overlay(),anchors:stage.bonesPanel?.overlay(),clip:authored?.clip};
 const value=fresh?stage.overlays.refresh({...overlayView,player: stage.player,frame:stage.heldSceneCamera()?.pose??stage.parts?.frame(stage.toolSide()),selectedSlot:stage.parts?.value()?.slot,bones:(stage.activeSetupBones()??[]).map(name=>({name}))}):stage.overlays.redraw(overlayView);
 stage.lastOverlay=value;
 stage.text('layer-state',value.warnings.join(' · ')||'Actual last-drawn mesh edges / bone points');stage.idlePanel?.place(stage.duration);stage.rigFieldsPanel?.place();if(!stage.paired&&!fresh&&value.needsCapture&&!stage.playing&&!stage.seekingControl)stage.drawRig(()=>stage.drawPlayer(stage.player!));
}

function redrawOtherSide<Projection extends ClippedProjection>(stage:RigOverlayContext<Projection>, fresh:boolean):void {
 const side=stage.editSide==='a'?'b':'a',overlay=stage.pairOverlays[side],rig=stage.pairPlayers[side];
 if(!overlay||!rig||!stage.pairData)return;
 const root=stage.el(side+'-root'),scale=stage.pairScales[side];
 const project=(x:number,y:number)=>({x:parseFloat(root.style.left||'0')+x*scale,y:parseFloat(root.style.top||'0')-y*scale});
 if(fresh)overlay.refresh({player:rig,frame:stage.parts?.frame(side),selectedSlot:stage.parts?.value()?.side===side?stage.parts.value()?.slot:null,
  bones:(stage.pairData[side].feedbackCatalog.bones??[]).map(name=>({name})),project,settings:stage.layers});
 else overlay.redraw({project,settings:stage.layers});
}
