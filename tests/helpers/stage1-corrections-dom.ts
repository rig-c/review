import {createCanvas} from '@napi-rs/canvas';
import {chestRegionRows,chestRowId} from '../../web/chest-regions-tool.ts';

export function previewDom(){
 const matchesSelector=(node:any,sel:string):boolean=>{
  if(node.selector===sel)return true;
  if(sel.startsWith('.'))return typeof node.className==='string'&&node.className.split(/\s+/).includes(sel.slice(1));
  if(sel.startsWith('#'))return node.id===sel.slice(1);
  if(sel==='[data-view]')return node.dataset?.view!==undefined;
  if(sel==='[data-inspector][aria-selected=true],[data-inspector][aria-pressed=true]'){
   return node.dataset?.inspector!==undefined&&(node.getAttribute('aria-selected')==='true'||node.getAttribute('aria-pressed')==='true');
  }
  const attrMatch=/^\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]$/.exec(sel);
  if(attrMatch){
   const [,attr,val]=attrMatch;
   const dataKey=attr!.startsWith('data-')?attr!.slice(5).replace(/-([a-z])/g,(_,c)=>c.toUpperCase()):null;
   const actual=node.getAttribute(attr!)??(dataKey?node.dataset?.[dataKey]:undefined);
   return val===undefined?actual!==null&&actual!==undefined:actual===val;
  }
  return node.tagName===sel.toUpperCase();
 };

 class FakeHTMLElement {
  tag:string;
  tagName:string;
  id:string;
  selector='';
  private _value='';
  get value():string{return this._value;}
  set value(v:string){
   const next=String(v??'');
   this._value=this.tag==='select'?(this.options.some(o=>o.value===next)?next:''):next;
  }
  defaultValue='';
  checked=false;
  defaultChecked=false;
  disabled=false;
  readOnly=false;
  hidden=false;
  title='';
  className='';
  type='';
  clientWidth=320;
  clientHeight=240;
  style:Record<string,string>={clipPath:'',left:'',top:'',transform:'',transformOrigin:''};
  dataset:Record<string,string>={};
  parentElement:FakeHTMLElement|null=null;
  childNodes:FakeHTMLElement[]=[];
  children:FakeHTMLElement[]=[];
  options:FakeHTMLElement[]=[];
  attrs=new Map<string,string>();
  onclick:(()=>void)|null=null;
  onchange:(()=>void)|null=null;
  private content='';
  classList={
   toggle:(cls:string,force?:boolean)=>{
    const set=new Set(this.className.split(/\s+/).filter(Boolean));
    const on=force===undefined?!set.has(cls):force;
    if(on)set.add(cls);else set.delete(cls);
    this.className=[...set].join(' ');
   },
  };
  constructor(tag:string,id=''){
   this.tag=tag.toLowerCase();
   this.tagName=tag.toUpperCase();
   this.id=id;
  }
  get textContent():string{
   return this.content+this.children.map(c=>c.textContent).join('');
  }
  set textContent(v:string){
   for(const c of this.children)c.parentElement=null;
   this.children=[];
   this.childNodes=[];
   if(this.tag==='select'){this.options=[];this._value='';}
   this.content=String(v??'');
  }
  setAttribute(k:string,v:string){
   this.attrs.set(k,String(v));
   if(k.startsWith('data-')){
    const key=k.slice(5).replace(/-([a-z])/g,(_,c)=>c.toUpperCase());
    this.dataset[key]=String(v);
   }
  }
  getAttribute(k:string){
   if(this.attrs.has(k))return this.attrs.get(k)!;
   if(k.startsWith('data-')){
    const key=k.slice(5).replace(/-([a-z])/g,(_,c)=>c.toUpperCase());
    if(key in this.dataset)return this.dataset[key]!;
   }
   return null;
  }
  removeAttribute(k:string){
   this.attrs.delete(k);
   if(k.startsWith('data-')){
    const key=k.slice(5).replace(/-([a-z])/g,(_,c)=>c.toUpperCase());
    delete this.dataset[key];
   }
  }
  contains(target:FakeHTMLElement|null):boolean{
   return !!target&&(target===this||this.children.some(c=>c.contains(target)));
  }
  append(...items:(FakeHTMLElement|string)[]){
   for(const child of items){
    const item=typeof child==='string'?Object.assign(new FakeHTMLElement('span'),{textContent:child}):child;
    if(item.parentElement){
     item.parentElement.children=item.parentElement.children.filter(c=>c!==item);
     item.parentElement.childNodes=item.parentElement.childNodes.filter(c=>c!==item);
    }
    item.parentElement=this;
    this.childNodes.push(item);
    this.children.push(item);
   }
   if(this.tag==='select')this.options=this.children;
  }
  appendChild(item:FakeHTMLElement){
   this.append(item);
   return item;
  }
  prepend(...items:FakeHTMLElement[]){
   for(const item of [...items].reverse()){
    if(item.parentElement){
     item.parentElement.children=item.parentElement.children.filter(c=>c!==item);
     item.parentElement.childNodes=item.parentElement.childNodes.filter(c=>c!==item);
    }
    item.parentElement=this;
    this.childNodes.unshift(item);
    this.children.unshift(item);
   }
   if(this.tag==='select')this.options=this.children;
  }
  replaceChildren(...items:FakeHTMLElement[]){
   for(const c of this.children)c.parentElement=null;
   this.childNodes=[];
   this.children=[];
   this.content='';
   this.append(...items);
   if(this.tag==='select'){this.options=this.children;this._value=this.options[0]?.value??'';}
  }
  remove(){
   if(this.parentElement){
    this.parentElement.children=this.parentElement.children.filter(c=>c!==this);
    this.parentElement.childNodes=this.parentElement.childNodes.filter(c=>c!==this);
    this.parentElement=null;
   }
   if(this.id)elements.delete(this.id);
  }
  addEventListener(){}
  dispatchEvent(){return true;}
  focus(){}
  click(){this.onclick?.();}
  getBoundingClientRect(){return {left:0,top:0,width:this.clientWidth,height:this.clientHeight,right:this.clientWidth,bottom:this.clientHeight,x:0,y:0,toJSON(){}};}
  querySelector(sel:string):FakeHTMLElement|null{return this.querySelectorAll(sel)[0]??null;}
  querySelectorAll(sel:string):FakeHTMLElement[]{
   const out:FakeHTMLElement[]=[];
   for(const child of this.children){
    if(matchesSelector(child,sel))out.push(child);
    out.push(...child.querySelectorAll(sel));
   }
   return out;
  }
 }
 class FakeHTMLInputElement extends FakeHTMLElement {}

 const makeNode=(tag:string,id=''):FakeHTMLElement=>tag==='input'?new FakeHTMLInputElement(tag,id):new FakeHTMLElement(tag,id);

 const elements=new Map<string,FakeHTMLElement>();
 const bodyNode=makeNode('body','body');
 const ensureEl=(id:string,tag='div')=>{
  if(!elements.has(id)){
   const n=makeNode(tag,id);
   elements.set(id,n);
   bodyNode.append(n);
  }
  return elements.get(id)!;
 };
 const rigPane=ensureEl('rig-pane','div');
 const rigViewport=ensureEl('rig-viewport','div');
 const rigRoot=ensureEl('rig-root','div');
 rigRoot.style.clipPath='inset(2px)';
 rigViewport.append(rigRoot);
 rigPane.append(rigViewport);
 const rigEmpty=ensureEl('rig-empty','div');
 rigEmpty.hidden=false;

 const refPane=ensureEl('reference-pane','div');
 const refViewport=ensureEl('reference-viewport','div');
 const refContent=ensureEl('reference-content','div');
 refViewport.append(refContent);
 refPane.append(refViewport);

 ensureEl('player-state','span').textContent='No rig supplied · reference review is available';
 ensureEl('renderer-state','span');
 ensureEl('layout-state','span');
 ensureEl('view-menu-label','span');
 ensureEl('zoom-value','span');
 ensureEl('coordinates','span');
 ensureEl('view-coordinates','pre');
 ensureEl('fit','button');
 ensureEl('camera-sync','input');
 ensureEl('event-log','span');
 const animSelectEl=ensureEl('animation-select','select');
 animSelectEl.disabled=true;
 const partSetEl=ensureEl('part-set','select');
 partSetEl.disabled=true;

 ensureEl('applied-status','span');
 ensureEl('applied-records','section');
 ensureEl('applied-list','div');
 ensureEl('rebuild-applied','textarea');
 ensureEl('chest-regions','div');
 ensureEl('chest-mapping','span');
 ensureEl('chest-status','span');
 ensureEl('chest-crop-w','input');
 ensureEl('chest-crop-h','input');
 ensureEl('lm-bones','datalist');
 for(const row of chestRegionRows){
  ensureEl(chestRowId(row,'bone'),'select');
  for(const field of ['name','cx','cy','ax','ay','band','spacing','clip'] as const)ensureEl(chestRowId(row,field),'input');
 }
 for(const id of ['layer-images','layer-mesh','layer-bones','bust-mode']){
  const inputEl=ensureEl(id,'input');
  if(id.startsWith('layer-'))inputEl.disabled=true;
 }
 const chestEditBtn=ensureEl('chest-edit','button');
 chestEditBtn.setAttribute('aria-pressed','false');
 chestEditBtn.onclick=()=>chestEditBtn.setAttribute('aria-pressed',chestEditBtn.getAttribute('aria-pressed')==='true'?'false':'true');
 const meshEditBtn=ensureEl('mesh-edit','button');
 meshEditBtn.setAttribute('aria-pressed','false');
 meshEditBtn.onclick=()=>meshEditBtn.setAttribute('aria-pressed',meshEditBtn.getAttribute('aria-pressed')==='true'?'false':'true');
 ensureEl('applied-undo','button');

 const viewbar=makeNode('div','viewbar');
 viewbar.className='viewbar';
 bodyNode.append(viewbar);
 for(const layout of ['compare','reference','rig'] as const){
  const btn=makeNode('button',`view-btn-${layout}`);
  btn.setAttribute('data-view',layout);
  btn.setAttribute('aria-pressed',String(layout==='reference'));
  viewbar.append(btn);
 }
 const inspectorTabs:FakeHTMLElement[]=[];
 for(const tab of ['view','rig','playback'] as const){
  const btn=makeNode('button',`inspector-tab-${tab}`);
  btn.setAttribute('data-inspector',tab);
  btn.setAttribute('aria-selected',String(tab==='view'));
  inspectorTabs.push(btn);
  bodyNode.append(btn);
 }

 const workspaceLeft=ensureEl('workspace-left','aside');
 for(const [selector,tag] of [['[data-part-search]','input'],['[data-part-list]','ul'],['[data-part-solo]','input'],['[data-part-whole]','button'],['[data-part-status]','p']] as const){
  const child=makeNode(tag);
  child.selector=selector;
  const attr=/^\[([a-z-]+)\]$/.exec(selector)![1]!;
  child.setAttribute(attr,'');
  workspaceLeft.append(child);
 }
 ensureEl('selected-part','section');

 const fakeDocument:any={
  baseURI:'http://127.0.0.1:4173/',
  body:bodyNode,
  activeElement:bodyNode,
  getElementById:(id:string)=>elements.get(id)??bodyNode.querySelector(`#${id}`),
  createElement:(tag:string)=>{
   if(tag==='canvas'){
    const raw=createCanvas(64,64) as any;
    const node=makeNode('canvas');
    return Object.assign(raw,{
     tag:'canvas',
     tagName:'CANVAS',
     id:'',
     selector:'',
     className:'',
     hidden:false,
     title:'',
     style:{clipPath:'',left:'',top:'',transform:'',transformOrigin:''},
     dataset:node.dataset,
     attrs:node.attrs,
     parentElement:null,
     childNodes:[],
     children:[],
     setAttribute:node.setAttribute.bind(raw),
     getAttribute:node.getAttribute.bind(raw),
     removeAttribute:node.removeAttribute.bind(raw),
     contains:node.contains.bind(raw),
     append:node.append.bind(raw),
     appendChild:node.appendChild.bind(raw),
     prepend:node.prepend.bind(raw),
     replaceChildren:node.replaceChildren.bind(raw),
     remove:node.remove.bind(raw),
     querySelector:node.querySelector.bind(raw),
     querySelectorAll:node.querySelectorAll.bind(raw),
    });
   }
   const n=makeNode(tag);
   return n;
  },
  querySelector:(sel:string)=>bodyNode.querySelector(sel),
  querySelectorAll:(sel:string)=>bodyNode.querySelectorAll(sel),
 };
 return {
  FakeHTMLElement,FakeHTMLInputElement,makeNode,ensureEl,rigRoot,
  rigEmpty,animSelectEl,inspectorTabs,workspaceLeft,fakeDocument,
 };
}
