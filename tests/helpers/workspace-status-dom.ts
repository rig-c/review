import {makeTestDoc} from './i18n-dom.ts';
import {readFile} from 'node:fs/promises';
import {mountStatusBar} from '../../web/workspace-ui.ts';
import {panelMake} from '../../web/view-controls.ts';
import {rigWorkspaceMarkup,rigReviewDialogMarkup} from '../../src/rig-workspace-markup.ts';

// The host supplies array-backed children and queries. The owner fixture adds
// document head/body and navigation before using the mounted elements.
type StatusElement={
 children:StatusElement[];
 firstElementChild:StatusElement;
 lastElementChild:StatusElement;
 disabled:boolean;
 querySelector(selector:string):StatusElement;
 querySelectorAll(selector:string):StatusElement[];
 onclick:()=>void;
 textContent:string;
} & HTMLElement;

/** Reuse the existing i18n DOM host; this helper adds no product renderer or DOM implementation. */
export async function statusDom(){
 return makeTestDoc() as unknown as {
  doc:{createElement(tag:string):HTMLElement;body:HTMLElement;head:StatusElement;getElementById(id:string):StatusElement;
   addEventListener(type:string,listener:EventListener):void;removeEventListener(type:string,listener:EventListener):void};
  root:StatusElement;
 };
}
export async function mountedRigStatus(paired=false){
 const {doc,root}=await statusDom(),previous=Object.getOwnPropertyDescriptor(globalThis,'document');
 Object.defineProperty(globalThis,'document',{configurable:true,value:doc});
 try{
  const source=await readFile(new URL('../../web/main-screen-dom.ts',import.meta.url),'utf8'),start=source.indexOf('const rigStatusBar=mountStatusBar('),end=source.indexOf('  return rigStatusBar;',start);
  if(start<0||end<start)throw new Error('STATUS_TEST_RIG_MOUNT_MISSING');
  const app={querySelector:()=>({replaceWith:(footer:HTMLElement)=>root.append(footer)})};
  new Function('mountStatusBar','panelMake','app','el','paired',new Bun.Transpiler({loader:'ts'}).transformSync(source.slice(start,end)))(mountStatusBar,panelMake,app,(id:string)=>doc.getElementById(id),paired);
  return {doc,root,footer:root.children[0] as StatusElement};
 }finally{if(previous)Object.defineProperty(globalThis,'document',previous);else Reflect.deleteProperty(globalThis,'document');}
}
const escape=(value:string)=>value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');
/** Generic test-host serialization, never a handwritten footer or application rendering path. */
function serializeStatusDom(node:Node):string {
 if(node.nodeType===3)return escape(node.nodeValue!);
 const el=node as HTMLElement & {attrs:Map<string,string>};
 const attrs=new Map(el.attrs);if(el.id)attrs.set('id',el.id);if(el.className)attrs.set('class',el.className);
 return '<'+el.tagName.toLowerCase()+[...attrs].map(([name,value])=>' '+name+'="'+escape(value)+'"').join('')+'>'+Array.from(node.childNodes,serializeStatusDom).join('')+'</'+el.tagName.toLowerCase()+'>';
}
export async function composedRigMarkup(){
 const {footer}=await mountedRigStatus();
 return rigWorkspaceMarkup.replace('<div data-workspace-status></div>',serializeStatusDom(footer))+rigReviewDialogMarkup;
}
/** Parses the immutable original footer into the same i18n host for independent DOM comparison. */
export async function originalRigStatus(){
 const {doc,root}=await statusDom(),stack:HTMLElement[]=[root];
 const original=await readFile(new URL('../fixtures/workspace-status/rig-footer.html',import.meta.url),'utf8');
 for(const token of original.match(/<[^>]*>|[^<]+/g)??[]){
  if(token.startsWith('</')){stack.pop();continue;}
  if(token.startsWith('<')){
   const tag=token.match(/^<([a-z0-9-]+)/)![1]!,node=doc.createElement(tag);
   for(const attr of token.matchAll(/([a-z-]+)="([^"]*)"/g)){node.setAttribute(attr[1]!,attr[2]!);if(attr[1]==='id')node.id=attr[2];if(attr[1]==='class')node.className=attr[2];}
   stack.at(-1)!.append(node);stack.push(node);
  }else stack.at(-1)!.append(token);
 }
 return {doc,root,footer:root.children[0] as StatusElement};
}
export function statusDomSnapshot(node:Node):unknown {
 if(node.nodeType===3)return {text:node.nodeValue};
 const el=node as HTMLElement & {attrs:Map<string,string>};
 const attrs=new Map(el.attrs);if(el.id)attrs.set('id',el.id);if(el.className)attrs.set('class',el.className);
 return {tag:el.tagName,attrs:[...attrs].sort(([a],[b])=>a.localeCompare(b)),children:Array.from(node.childNodes,statusDomSnapshot)};
}
