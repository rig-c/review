import type {PoseBounds} from '@rig-c/play';
import {readFile} from 'node:fs/promises';
import {createViewportState,type ViewportController} from '../../web/viewport-controller.ts';
import {bindRigStageViewport,renderOrderedLayout as presentRenderOrderedLayout} from '../../web/viewport-pair.ts';
import {cameraSignature,type CameraFrame,type CameraPoint} from '../../web/camera-view.ts';
import {restoredZoom,restoreTransaction,type InspectionBookmark} from '../../web/inspection-persistence.ts';
import {requireCommonTime} from '../../src/compare-playhead.ts';
import type {ControlView} from '../../src/control.ts';

/** DOM-free event host for the real compare provider/controller wiring. */
export class CameraNode {
 constructor(public clientWidth=600,public clientHeight=400){}
 hidden=false;style:Record<string,string>={};dataset:Record<string,string>={};checked=true;textContent='';
 handlers=new Map<string,Function[]>();captured=new Set<number>();
 addEventListener(key:string,fn:Function){this.handlers.set(key,[...this.handlers.get(key)??[],fn]);}
 removeEventListener(key:string,fn:Function){this.handlers.set(key,(this.handlers.get(key)??[]).filter(value=>value!==fn));}
 emit(key:string,value:Record<string,unknown>={}){for(const fn of this.handlers.get(key)??[])fn({target:this,button:0,isPrimary:true,preventDefault(){},...value});}
 closest(){return null;}querySelectorAll(){return [];}getBoundingClientRect(){return {left:10,top:20};}
 setPointerCapture(id:number){this.captured.add(id);}hasPointerCapture(id:number){return this.captured.has(id);}
 releasePointerCapture(id:number){this.captured.delete(id);this.emit('lostpointercapture',{pointerId:id});}
 onclick:(()=>void)|null=null;onchange:(()=>void)|null=null;
}
type CompareCameraState={view:ControlView;scales:{a:number;b:number};referenceTransform:string;positions:{a:Record<string,string>;b:Record<string,string>}};
export interface CompareCameraHarness {
 nodes:Map<string,CameraNode>;viewport:ViewportController;frame(target:string,hidden?:boolean):CameraFrame|null;activate(target:string):void;
 mode(mode:string,side:string):void;edge():void;pan(target:string,dx:number,dy:number):void;zoom(factor:number,target?:string,point?:CameraPoint):void;
 sync(value:boolean):void;fit(target?:string):void;part(value:unknown,bounds:unknown):void;status():{value:string;error:boolean}|undefined;
 remote(command:unknown):Promise<void>;restore(value:InspectionBookmark):Promise<void>;bookmark():InspectionBookmark;
 state():CompareCameraState;signature(target:string):{zoom:number;pan:CameraPoint};
 startInspection():Promise<void>;resize():void;inspectionEvents:string[];
}
export async function openCompareCamera(initialFit=true,drawnBounds?:PoseBounds):Promise<CompareCameraHarness>{
 const source=await readFile(new URL('../../web/pair-screen.ts',import.meta.url),'utf8');
 const main=await readFile(new URL('../../web/main.ts',import.meta.url),'utf8');
 const shared=main.slice(main.indexOf('function applyControlLayers('),main.indexOf('const pairScreen=bindPairScreen('));
 const slice=(from:string,to:string)=>{const a=source.indexOf(from),b=source.indexOf(to,a);if(a<0||b<a)throw new Error('ordered viewport boundary missing: '+from);return source.slice(a,b);};
 const orderedLayout=slice('function renderOrderedLayout(', 'function refreshPairMode(');
 const adapters=shared+slice('async function restorePairBookmark(', 'function pairControlState(')+slice('async function applyPairControl(', 'function pairCommentRefusal(');
 const setup=slice(' viewport.state.activeCamera=live.player?initialSide:', '  const restored=await connectPairPersistence();');
 const layout=setup.indexOf('renderOrderedLayout();'),seek=setup.indexOf('await live.pairTransport.seekTo(0);');
 if(layout<0||seek<layout)throw Error('pair layout must occur before the initial held seek');
 const startup=setup.slice(layout,setup.indexOf(' if(live.pairTransport.ready)'))+setup.slice(seek);
 const script=`function open(deps) {
  const {bindRigStageViewport,createViewportState,presentRenderOrderedLayout,makeNode,initialFit,drawnBounds,cameraSignature,restoredZoom,restoreTransaction,requireCommonTime}=deps;
  const viewportState=createViewportState(), paired=true, managed=false, inputRoot={}, pairScales={a:1,b:1};
  const live={get editSide(){return editSide;},hiddenControlPlayback:false};
  const waitForActive=async()=>{};
  viewportState.cameras={a:{zoom:1,center:null},b:{zoom:1,center:null},reference:{zoom:1,center:null}};
  viewportState.activeCamera='a';
  let editSide='a',mode='compare',selected=null,selectedBounds=null;
  const pairMode=()=>mode, setEditSide=side=>{editSide=side;},showInspector=id=>{mode=id==='rig'?'setup':id==='playback'?'animate':'compare';};
  const pairData={animation:'idle',reference:{sha256:'reference'},a:{manifest:{title:'First'}},b:{manifest:{title:'Second'}}};
  const pairBinding=()=>({mode:'compare',sourceHash:'a'.repeat(64),rigs:['b'.repeat(64),'c'.repeat(64)]});
  const controls={setMode(){},setDisabled(){}},pairPaneLabels=()=>{},movePairHandles=()=>{};
  const nodes=new Map(), statuses=[], inspectionEvents=[];
  const el=id=>{if(!nodes.has(id)){const size=id.startsWith('a-')?[600,400]:id.startsWith('b-')?[400,600]:[300,800];nodes.set(id,makeNode(...size));}return nodes.get(id);};
  const input=el,text=(id,value)=>{el(id).textContent=value;},message=(value,error=false)=>{statuses.push({value,error});},redrawOverlay=()=>{};
  const video={videoWidth:1920,videoHeight:1080,style:{},muted:true},referenceSize={width:1920,height:1080};
  const playerFor=side=>({generation:1,slots:null,time:0,bounds:()=>side==='a'?drawnBounds:undefined,draw(){inspectionEvents.push(side+':draw');},renderer:{syncPixelRatio(){inspectionEvents.push(side+':ratio');}}});
  const pairPlayers={a:playerFor('a'),b:playerFor('b')},pairAssets={a:{stage:{x:-300,y:80,width:200,height:600}},b:{stage:{x:-200,y:90,width:300,height:580}}};
  const player=pairPlayers.a,assets=pairAssets.a;
  const parts={value:()=>selected,bounds:()=>selectedBounds,frame:()=>undefined,validate(){},select(value){selected=value;},assertIdentity(){}};
  const layers={images:true,mesh:false,bones:false},turnPad=null,appearance=null;
  const comments=null,pairReview={busy:false,dirty:false},captureInputs=()=>({}),restoreInputs=()=>{};
  const pairTransport={
   ready:true,eligibility:{effective:'compare',reasons:{}},time:null,trace:null,
   requireTime:time=>requireCommonTime(time,{start:0,end:2}),restoreAudio(){},pause(){},
   async seekTo(time){this.time=time;this.trace={reference:time};pairPlayers.a.draw();pairPlayers.b.draw();},
  };
  const stage={el,message,paired,partsCanvas:{width:0,height:0},partsOnly:false,pairPlayers,pairAssets,pairScales,pairData,pairMode,
   get editSide(){return editSide;},video,player,assets,view:'',referenceGeneration:0,referenceSize,parts,text,redrawOverlay,
   selectedSceneCamera:()=>null,heldSceneCamera:()=>null,pairTransport,controls,get fitCamera(){return fitCamera;}};
  const {viewport}=bindRigStageViewport(stage,viewportState,{width:0,height:0},()=>null);
  viewport.renderNumericView=()=>{};
  const {fitCamera,paneFrame,setCameraSync,updateCamera,fitActiveCamera,zoomCamera,panCamera}=viewport;
  const pairBookmark=()=>({schema:'rig-review-inspection/1',binding:pairBinding(),animation:'idle',time:pairTransport.time,theme:'dark',layers:{images:true,meshes:false,bones:false},selection:{reference:'reference',mode,side:editSide,part:selected},view:viewport.numericView()});
  Object.assign(live,{player,pairData,pairReview,pairTransport,turnPad,appearance,parts,comments});
  ${orderedLayout}
  ${adapters}
  if(initialFit)fitCamera();
  const state=()=>({view:viewport.numericView(),scales:{...pairScales},referenceTransform:video.style.transform??el('reference-content').style.transform,positions:{a:{...el('a-root').style},b:{...el('b-root').style}}});
  return {nodes,viewport,frame:paneFrame,activate:viewport.activateCamera,mode:(next,side)=>{mode=next;editSide=side;},
   edge:()=>{video.videoWidth=referenceSize.width=2*Number.MAX_SAFE_INTEGER-1000;viewportState.cameras.reference.center=null;},
   pan:panCamera,zoom:zoomCamera,sync:setCameraSync,fit:fitActiveCamera,
   part:(value,bounds)=>{selected=value;selectedBounds=bounds;},status:()=>statuses.at(-1),
   remote:command=>applyPairControl(command,new AbortController().signal),restore:value=>restorePairBookmark(value,new AbortController().signal),
   bookmark:pairBookmark,state,signature:target=>cameraSignature(viewport.paneCamera(target),paneFrame(target)),
   startInspection:async()=>{${startup}},resize:fitCamera,inspectionEvents};
 }`;
 const code=new Bun.Transpiler({loader:'ts',target:'bun'}).transformSync(script);
 return new Function('deps',code+';return open(deps);')({bindRigStageViewport,createViewportState,presentRenderOrderedLayout,makeNode:(width:number,height:number)=>new CameraNode(width,height),initialFit,drawnBounds,cameraSignature,restoredZoom,restoreTransaction,requireCommonTime});
}
