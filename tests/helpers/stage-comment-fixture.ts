import {createHash} from 'node:crypto';
import {createCanvas} from '@napi-rs/canvas';
import {beforeEach,afterEach} from 'bun:test';

// Each suite owns its hooks, including restoration if an assertion interrupts cleanup.
export function registerCommentCleanup(){
 const globals=['document','window','Element','MutationObserver','requestAnimationFrame','cancelAnimationFrame','getComputedStyle'];
 let saved: (readonly [string,PropertyDescriptor|undefined])[]=[];
 beforeEach(()=>{saved=globals.map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)] as const);});
 afterEach(()=>{
  for(const [key,descriptor] of saved){
   if(descriptor)Object.defineProperty(globalThis,key,descriptor);
   else Reflect.deleteProperty(globalThis,key);
  }
  saved=[];
 });
}

export const row=(slot:string,z:number,vertices:number[],triangles=[0,1,2],clip?:any)=>({kind:'mesh' as const,slot,z,vertices,triangles,uvs:vertices.map(()=>0),page:'p',pma:false,sequence:0,tint:[1,1,1,1] as [number,number,number,number],blend:'Normal' as const,...(clip?{clip}:{})});
export const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAABHNCSVQICAgIfAhkiAAAAAFzUkdCAK7OHOkAAAALSURBVAiZY2AAAgAABQABYlUyiAAAAABJRU5ErkJggg==';
export function mark(p:any):any {const sha=createHash('sha256').update(Buffer.from(png,'base64')).digest('hex');return {schema:'rig-review-comment/1',mode:'animate',viewport:'rig',frame:{index:0,basis:'producer'},time:0,animation:null,sourceHash:p.sourceHash,modelHash:null,referenceHash:null,referenceId:null,camera:{space:'world',center:{x:0,y:0},zoom:1,viewport:{width:100,height:100},visible:{x:-50,y:-50,width:100,height:100}},screen:{x:50,y:50,width:0,height:0},world:{x:0,y:0,width:0,height:0},slots:[],crop:{path:`comment-crops/${sha}.png`,sha256:sha,png:'data:image/png;base64,'+png,width:1,height:1},bookmark:{schema:'rig-review-inspection/1',binding:{mode:'single',sourceHash:p.sourceHash,rigs:[null]},time:0,animation:null,theme:'dark',layers:{images:true,meshes:false,bones:false},view:{schema:'rig-review-view/1',cameras:{rig:{space:'world',center:{x:0,y:0},zoom:1,viewport:{width:100,height:100},visible:{x:-50,y:-50,width:100,height:100}},a:null,b:null,reference:null}},selection:{inspector:'playback'}}};}

const {bindStageComments}=await import(process.env.RIG_REVIEW_COMMENTS_ADAPTER??'../../web/stage-comments.ts');
/** Event/DOM adapter control only; this does not claim browser pixels or native capture. */
export function commentUI(feedback:any[]=[],options:{general?:boolean;generalRows?:{id:string;summary:string}[];generalRefusal?:()=>string|null;blocked?:()=>boolean;changedImpl?:()=>Promise<void>;locked?:(id:string)=>boolean;cropImpl?:()=>Promise<any>;canvasFactory?:()=>any;inline?:boolean;restoreImpl?:()=>Promise<void>;noPicture?:boolean;openList?:()=>void;compare?:{view:'a'|'b'|'reference';lastFrame:(side:'a'|'b',animation:string|null)=>number|null};codec?:import("../../web/stage-comments.ts").CommentCodec<any,any>}={}) {
 class Node {
  children:Node[]=[];parent:Node|null=null;style:any={};dataset:Record<string,string>={};className='';id='';textContent='';title='Comment · C';value='';placeholder='';type='';maxLength=0;hidden=false;disabled=false;readOnly=false;clientWidth=100;clientHeight=100;clientLeft=0;clientTop=0;captured=new Set<number>();attributes=new Map<string,string>();listeners=new Map<string,Function[]>();onclick:Function|null=null;onsubmit:Function|null=null;onkeydown:Function|null=null;
  max='';min='';
  get valueAsNumber(){return this.value===''?NaN:Number(this.value);}
  set innerHTML(html:string){
   this.replaceChildren();
   for(const [,id] of html.matchAll(/ id="([^"]+)"/g)){const n=new Node();n.id=id!;this.append(n);}
  }
  querySelector(selector:string){return this.children.find(n=>'#'+n.id===selector)??null;}
  before(node:Node){if(this.parent){node.parent=this.parent;this.parent.children.splice(this.parent.children.indexOf(this),0,node);}}
  classList={toggle:(name:string,on:boolean)=>{
   const tokens=new Set(this.className.split(/\s+/).filter(Boolean));
   if(on)tokens.add(name);else tokens.delete(name);
   this.className=[...tokens].join(' ');
  }};
  append(...nodes:Node[]){for(const n of nodes){n.parent=this;this.children.push(n);}}after(...nodes:Node[]){for(const n of nodes){n.parent=this;this.children.push(n);}}replaceChildren(...nodes:Node[]){this.children=[];this.append(...nodes);}remove(){if(this.parent)this.parent.children=this.parent.children.filter(n=>n!==this);}setAttribute(k:string,v:string){this.attributes.set(k,v);}getAttribute(k:string){return this.attributes.get(k)??null;}closest(){return null;}focus(){}getBoundingClientRect(){return {left:0,top:0};}
  addEventListener(k:string,f:Function){this.listeners.set(k,[...(this.listeners.get(k)??[]),f]);}removeEventListener(k:string,f:Function){this.listeners.set(k,(this.listeners.get(k)??[]).filter(fn=>fn!==f));}dispatch(k:string,e:any={}){for(const f of this.listeners.get(k)??[])f(e);}async emit(k:string,e:any={}){await Promise.all((this.listeners.get(k)??[]).map(f=>f(e)));}setPointerCapture(id:number){this.captured.add(id);}hasPointerCapture(id:number){return this.captured.has(id);}releasePointerCapture(id:number){this.captured.delete(id);this.dispatch('lostpointercapture',{pointerId:id});}
 }
 const toggle=new Node(),toolbar=new Node(),workspace=new Node(),side=new Node(),pane=new Node(),doc=new Node() as any,win=new Node(),saved=new Map<string,any>(),errors:string[]=[];let next:Function=()=>{},restores=0,changes=0;
 toolbar.closest=((selector:string)=>selector==='main'?workspace:null) as any;
 doc.createElement=(tag:string)=>tag==='canvas'&&options.canvasFactory?options.canvasFactory():new Node();
 doc.getElementById=(id:string)=>id==='stage-comment'?toggle:null;
 doc.documentElement=new Node();
 const prevGetComputedStyle=(globalThis as any).getComputedStyle;
 for(const [k,v]of Object.entries({document:doc,window:win,Element:Node,MutationObserver:class{observe(){}disconnect(){}},requestAnimationFrame:(f:Function)=>{next=f;return 1;},cancelAnimationFrame:()=>{},getComputedStyle:()=>({getPropertyValue:()=>'#3b82f6',backgroundColor:'rgb(20, 24, 32)',backgroundImage:'none',backgroundSize:'auto',backgroundPosition:'0% 0%',display:'block',visibility:'visible',opacity:'1',filter:'none',transformOrigin:'0px 0px',transform:'matrix(1, 0, 0, 1, 0, 0)',zIndex:'0',width:'100px',height:'100px',mixBlendMode:'normal'})})){saved.set(k,(globalThis as any)[k]);(globalThis as any)[k]=v;}
 let pose:any={mode:'animate',camera:mark({sourceHash:'a'.repeat(64)}).camera,frame:{index:0,basis:'producer'},time:0,animation:'idle',turn:null,sourceHash:'a'.repeat(64),modelHash:null,referenceHash:null,referenceId:null,rig:'probe'};
 const view=options.compare?.view??'rig';
 if(view!=='rig')Object.assign(pose,{mode:'compare',side:view==='b'?'b':'a'});
 const bookmark=()=>{
  const b=mark({sourceHash:'a'.repeat(64)}).bookmark;
  if(view!=='rig'){b.binding.mode='compare';b.binding.rigs=[null,null];b.selection.mode='compare';}
  return b;
 };
 const tool=bindStageComments({general:options.general?{create:(summary:string)=>({id:crypto.randomUUID(),summary}),matches:(row:any)=>!row.target,rows:options.generalRows,refusal:options.generalRefusal}:undefined,toolbar:toolbar as any,listHost:options.inline?side as any:undefined,openList:options.openList,viewports:options.noPicture?{}:{[view]:pane as any},pose:()=>options.compare?{...pose}:pose,pause:async()=>{},bookmark,compareRangeLastFrame:options.compare?.lastFrame,restore:async()=>{restores++;await options.restoreImpl?.();},feedback:()=>feedback,locked:options.locked??(()=>false),add:(f:any,side?:'a'|'b')=>feedback.push(side?{...f,side}:f),changed:()=>{changes++;return options.changedImpl?.();},error:(m:string)=>errors.push(m),blocked:options.blocked??(()=>false),codec:options.codec});
 const event=(extra:any={})=>({button:0,isPrimary:true,pointerId:7,clientX:50,clientY:50,target:new Node(),preventDefault(){},stopImmediatePropagation(){},...extra});
 const list=()=>(options.inline?side:workspace).children.find(n=>n.id==='stage-comment-list')!;
 return {toggle,pane,workspace,side,list,tool,pose,errors,restores:()=>restores,changes:()=>changes,tick:()=>next(),down:()=>{if(!tool.active())toggle.onclick?.();pane.dispatch('pointerdown',event());},up:()=>pane.emit('pointerup',event()),key:(k:string)=>doc.dispatch('keydown',event({key:k})),escape:()=>doc.dispatch('keydown',event({key:'Escape'})),blur:()=>win.dispatch('blur'),cleanup:()=>{tool.dispose();for(const [k,v]of saved)(globalThis as any)[k]=v;if(prevGetComputedStyle===undefined)delete (globalThis as any).getComputedStyle;}};
}

export function realCanvasNode(width=100,height=100){
 const c=createCanvas(width,height);
 return {
  get width(){return c.width;},
  set width(v:number){c.width=v;},
  get height(){return c.height;},
  set height(v:number){c.height=v;},
  getContext:(kind:'2d')=>c.getContext(kind),
  toDataURL:(mime?:'image/png')=>c.toDataURL(mime as any),
  raw:c,
 };
}
