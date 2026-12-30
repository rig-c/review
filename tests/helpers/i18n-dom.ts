interface TestDocument {
 documentElement:TestElement;
 createElement(tag:string):TestElement;
 addEventListener():void;
 removeEventListener():void;
 getElementById(id:string):TestElement|null;
 createTreeWalker(start:TestElement):{nextNode():TestTextNode|null};
}

// Minimal DOM tree supporting applyDomI18n (querySelectorAll('*') + createTreeWalker(root, 4)).
class TestTextNode {
 nodeType=3;
 nodeValue:string;
 parentElement:TestElement|null=null;
 constructor(val:string){this.nodeValue=val;}
}
export class TestElement {
 nodeType=1;
 tagName:string;
 id='';
 className='';
 hidden=false;
 disabled=false;
 readOnly=false;
 type='';
 value='';
 maxLength=0;
 clientWidth=100;
 clientHeight=100;
 clientLeft=0;
 clientTop=0;
 parentElement:TestElement|null=null;
 ownerDocument:unknown=null;
 children:TestElement[]=[];
 childNodes:(TestElement|TestTextNode)[]=[];
 attrs=new Map<string,string>();
 style:Record<string,string>={};
 dataset:Record<string,string>={};
 onclick:Function|null=null;
 onsubmit:Function|null=null;
 onkeydown:Function|null=null;
 classList={
  contains:(c:string)=>this.className.split(/\s+/).includes(c),
  toggle:()=>{},
 };
 constructor(tag:string,ownerDoc?:unknown){
  this.tagName=tag.toUpperCase();
  this.ownerDocument=ownerDoc??null;
 }
 get title():string{return this.attrs.get('title')??'';}
 set title(v:string){if(v)this.attrs.set('title',v);else this.attrs.delete('title');}
 get placeholder():string{return this.attrs.get('placeholder')??'';}
 set placeholder(v:string){if(v)this.attrs.set('placeholder',v);else this.attrs.delete('placeholder');}
 get textContent():string{
  return this.childNodes.map(n=>n.nodeType===3?(n as TestTextNode).nodeValue:(n as TestElement).textContent).join('');
 }
 set textContent(v:string){
  this.children=[];
  this.childNodes=[];
  if(v!==''){
   const tn=new TestTextNode(v);
   tn.parentElement=this;
   this.childNodes.push(tn);
  }
 }
 getAttribute(k:string):string|null{return this.attrs.get(k)??null;}
 setAttribute(k:string,v:string):void{this.attrs.set(k,v);}
 removeAttribute(k:string):void{this.attrs.delete(k);}
 append(...nodes:(TestElement|TestTextNode|string)[]):void{
  for(const raw of nodes){
   const n=typeof raw==='string'?new TestTextNode(raw):raw;
   n.parentElement=this;
   this.childNodes.push(n);
   if(n.nodeType===1)this.children.push(n as TestElement);
  }
 }
 after(...nodes:TestElement[]):void{
  if(!this.parentElement)return;
  this.parentElement.append(...nodes);
 }
 replaceChildren(...nodes:(TestElement|TestTextNode|string)[]):void{
  this.children=[];
  this.childNodes=[];
  this.append(...nodes);
 }
 remove():void{
  if(!this.parentElement)return;
  this.parentElement.children=this.parentElement.children.filter(c=>c!==this);
  this.parentElement.childNodes=this.parentElement.childNodes.filter(c=>c!==this);
 }
 closest(selector:string):TestElement|null{
  const tags=selector.split(',').map(s=>s.trim().toUpperCase());
  let cur:TestElement|null=this;
  while(cur){
   if(tags.includes(cur.tagName))return cur;
   if(selector==='p.hint'&&cur.tagName==='P'&&cur.classList.contains('hint'))return cur;
   if(selector==='main'&&cur.tagName==='MAIN')return cur;
   cur=cur.parentElement;
  }
  return null;
 }
 querySelectorAll(sel:string):TestElement[]{
  const out:TestElement[]=[];
  const walk=(el:TestElement)=>{
   for(const c of el.children){
    if(sel==='*'||c.classList.contains(sel.replace(/^\./,''))||c.tagName===sel.toUpperCase())out.push(c);
    walk(c);
   }
  };
  walk(this);
  return out;
 }
 prepend(...nodes:(TestElement|TestTextNode|string)[]):void{const existing=[...this.childNodes];this.replaceChildren(...nodes,...existing);}
 dispatchEvent(_event:Event):boolean{return true;}
 focus():void{}
 getBoundingClientRect(){return {left:0,top:0};}
 addEventListener():void{}
 removeEventListener():void{}
}
export function makeTestDoc(){
 const doc={} as TestDocument;
 const root=new TestElement('HTML',doc);
 doc.documentElement=root;
 doc.createElement=(tag:string)=>new TestElement(tag,doc);
 doc.addEventListener=()=>{};
 doc.removeEventListener=()=>{};
 doc.getElementById=(id:string)=>{
  if(root.id===id)return root;
  return root.querySelectorAll('*').find((e:TestElement)=>e.id===id)??null;
 };
 doc.createTreeWalker=(start:TestElement)=>{
  const textNodes:TestTextNode[]=[];
  const collect=(el:TestElement)=>{
   for(const n of el.childNodes){
    if(n.nodeType===3)textNodes.push(n as TestTextNode);
    else collect(n as TestElement);
   }
  };
  collect(start);
  let idx=-1;
  return {nextNode:()=>idx+1<textNodes.length?textNodes[++idx]!:null};
 };
 return {doc:doc as TestDocument,root};
}
