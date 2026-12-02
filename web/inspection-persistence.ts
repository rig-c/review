import {actionButton} from './view-controls.ts';
import {isTimeOnlyFeedback,hasStageComment,parseStageComment} from '../src/stage-comment.ts';
import {parseTurnSnapshot,type TurnSnapshot} from '../src/turn-pad.ts';
/** Versioned local drafts and public numeric view links. No capability or review decision is put in a URL. */
import {parseControlPart,parseControlView,type ControlPart,type ControlView} from '../src/control.ts';
import type {Json} from '../src/manifest.ts';
import {record} from '../src/report.ts';
/** Feedback stores an inert JSON value, independently copied from the typed control observation. */
export function serializableView(view:ControlView):Record<string,Json> {
 const camera=(value:ControlView['cameras']['rig']):Record<string,Json>|null=>value===null?null:{space:value.space,center:{x:value.center.x,y:value.center.y},zoom:value.zoom,viewport:{width:value.viewport.width,height:value.viewport.height},visible:{x:value.visible.x,y:value.visible.y,width:value.visible.width,height:value.visible.height}};
 const value:Record<string,Json>={schema:view.schema,cameras:{rig:camera(view.cameras.rig),a:camera(view.cameras.a),b:camera(view.cameras.b),reference:camera(view.cameras.reference)}};
 if(view.cameraSync!==undefined)value.cameraSync=view.cameraSync;if(view.activeCamera!==undefined)value.activeCamera=view.activeCamera;return value;
}
export interface InspectionBinding {mode:'single'|'compare';sourceHash:string;rigs:(string|null)[]}
export interface InspectionSelection {turn?:TurnSnapshot;part?:ControlPart|null;workspace?:'modeling'|'motion';view?:'compare'|'reference'|'rig';checkpoint?:string|null;reference?:string|null;person?:string|null;inspector?:string;partSet?:string|null;axis?:{id:string;value:number}|null;mode?:'setup'|'animate'|'compare';side?:'a'|'b'}
export interface InspectionBookmark {
 schema:'rig-review-inspection/1';binding:InspectionBinding;animation:string|null;time:number|null;
 theme:'system'|'dark'|'light';layers:{images:boolean;meshes:boolean;bones:boolean};view:ControlView;selection:InspectionSelection;
}
export interface InputValue {value:string;checked?:boolean}
export type FormInputs=Record<string,InputValue>;
export interface LocalInspectionDraft {schema:'rig-review-local-draft/1';sourceHash:string;baseline:string;savedAt:string;reviewDirty:boolean;bookmark:InspectionBookmark;inputs:FormInputs;session:unknown;ui:Record<string,string|number|null>}
export const maximumLinkBytes=16384,maximumDraftBytes=512*1024;
const keys=(o:Record<string,unknown>,allowed:string[],name:string)=>{for(const key of Object.keys(o))if(!allowed.includes(key))throw new Error(`${name}.${key}: unknown field`);};
const text=(value:unknown,name:string,max=256):string=>{if(typeof value!=='string'||value.length>max||/[\x00-\x1f]/.test(value))throw new Error(`${name}: invalid text`);return value;};
const hash=(value:unknown):string=>{const s=text(value,'source hash',64);if(!/^[a-f0-9]{64}$/.test(s))throw new Error('View source hash: expected SHA-256');return s;};
export function sameBinding(a:InspectionBinding,b:InspectionBinding):boolean{return a.mode===b.mode&&a.sourceHash===b.sourceHash&&JSON.stringify(a.rigs)===JSON.stringify(b.rigs);}
export function parseBookmark(value:unknown,expected?:InspectionBinding):InspectionBookmark {
 const o=record(value,'inspection');keys(o,['schema','binding','animation','time','theme','layers','view','selection'],'inspection');
 if(o.schema!=='rig-review-inspection/1')throw new Error('View link version unsupported');
 const b=record(o.binding,'inspection.binding');keys(b,['mode','sourceHash','rigs'],'binding');if(b.mode!=='single'&&b.mode!=='compare')throw new Error('View mode unavailable');
 if(!Array.isArray(b.rigs)||b.rigs.length!==(b.mode==='single'?1:2))throw new Error('View rig binding invalid');
 const binding:InspectionBinding={mode:b.mode,sourceHash:hash(b.sourceHash),rigs:b.rigs.map(v=>v===null?null:hash(v))};
 if(expected&&!sameBinding(binding,expected))throw new Error('VIEW_SOURCE_CHANGED: view belongs to different reviewed inputs');
 const animation=o.animation===null?null:text(o.animation,'animation');if(animation==='')throw new Error('View animation must be named or null');
 if(o.time!==null&&(typeof o.time!=='number'||!Number.isFinite(o.time)||o.time<0||o.time>Number.MAX_SAFE_INTEGER))throw new Error('View time requires finite nonnegative seconds');
 if(!['system','dark','light'].includes(String(o.theme)))throw new Error('View appearance invalid');
 const layers=record(o.layers,'layers');keys(layers,['images','meshes','bones'],'layers');for(const k of ['images','meshes','bones'])if(typeof layers[k]!=='boolean')throw new Error('View layers must be boolean');
 const selection=record(o.selection,'selection');keys(selection,['workspace','view','checkpoint','reference','person','inspector','partSet','axis','part','turn','mode','side'],'selection');
 if(selection.workspace!==undefined&&!['modeling','motion'].includes(String(selection.workspace)))throw new Error('View workspace invalid');
 if(selection.view!==undefined&&!['compare','reference','rig'].includes(String(selection.view)))throw new Error('View selection invalid');
 if(selection.mode!==undefined&&!['setup','animate','compare'].includes(String(selection.mode)))throw new Error('View workspace mode invalid');
 if(selection.mode==='compare'&&binding.mode==='single')throw new Error('Compare mode is unavailable without a second build');
 if(selection.side!==undefined&&!['a','b'].includes(String(selection.side)))throw new Error('View build side invalid');
 if(selection.side!==undefined&&binding.mode==='single')throw new Error('Build side is unavailable in single review mode');
 for(const k of ['checkpoint','reference','person','inspector','partSet'])if(selection[k]!==undefined&&selection[k]!==null)text(selection[k],k);
 if(selection.axis!==undefined&&selection.axis!==null){const axis=record(selection.axis,'axis');keys(axis,['id','value'],'axis');text(axis.id,'axis id');if(typeof axis.value!=='number'||!Number.isFinite(axis.value))throw new Error('View axis value invalid');}
 if(selection.inspector!==undefined&&!['view','rig','playback','feedback'].includes(String(selection.inspector)))throw new Error('Inspector selection invalid');
 if(selection.part!==undefined){const part=parseControlPart(selection.part);if(part&&(binding.mode==='single'?part.side!=='single':part.side==='single'))throw new Error('View part side unavailable in this review mode');selection.part=part;}
 if(selection.turn!==undefined)selection.turn=parseTurnSnapshot(selection.turn);
 const view=parseControlView(o.view);
 if(view.activeCamera&&(binding.mode==='single'&&(view.activeCamera==='a'||view.activeCamera==='b')||binding.mode==='compare'&&view.activeCamera==='rig'))throw new Error('View active camera is unavailable in this review mode');
 return {schema:o.schema,binding,animation,time:o.time as number|null,theme:o.theme as InspectionBookmark['theme'],layers:{images:layers.images as boolean,meshes:layers.meshes as boolean,bones:layers.bones as boolean},view,selection:{...selection} as InspectionSelection};
}
export function encodeBookmark(value:InspectionBookmark):string {
 const parsed=parseBookmark(value),bytes=new TextEncoder().encode(JSON.stringify(parsed));
 let binary='';for(const byte of bytes)binary+=String.fromCharCode(byte);
 const fragment='#review='+btoa(binary).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
 if(fragment.length>maximumLinkBytes)throw new Error('View link exceeds 16 KiB');return fragment;
}
export function decodeBookmark(fragment:string,expected:InspectionBinding):InspectionBookmark|null {
 if(!fragment.startsWith('#review='))return null;if(fragment.length>maximumLinkBytes)throw new Error('View link exceeds 16 KiB');
 const encoded=fragment.slice(8);if(!/^[A-Za-z0-9_-]+$/.test(encoded))throw new Error('View link encoding invalid');
 const binary=atob(encoded.replaceAll('-','+').replaceAll('_','/'));const bytes=Uint8Array.from(binary,c=>c.charCodeAt(0));
 return parseBookmark(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)),expected);
}
/** Preserve only public fixed-instance landing digests, never arbitrary query capabilities. */
export function inspectionLink(current:string,bookmark:InspectionBookmark):URL {
 const source=new URL(current),url=new URL(source.pathname,source.origin);
 for(const name of ['input','handoff']){const values=source.searchParams.getAll(name);if(values.length>1||values.length===1&&!/^[a-f0-9]{64}$/.test(values[0]!))throw new Error('View landing binding invalid: '+name);if(values.length)url.searchParams.set(name,values[0]!);}
 url.hash=encodeBookmark(bookmark);return url;
}
/** Preparation is nonmutating; runtime failures restore the previously inspected state. */
export async function restoreTransaction<T>(prepare:()=>Promise<void>,capture:()=>T,apply:()=>Promise<void>,rollback:(previous:T)=>Promise<void>):Promise<void> {
 await prepare();const previous=capture();
 try{await apply();}catch(error){try{await rollback(previous);}catch(recovery){throw new Error(`Inspection restore failed (${error instanceof Error?error.message:String(error)}); previous inspection recovery failed (${recovery instanceof Error?recovery.message:String(recovery)})`);}throw error;}
}
/** CSS camera rectangles are measured in source units; world y is up, image y is down. */
export function numericCamera(space:'world'|'image',center:{x:number;y:number},zoom:number,scale:number,width:number,height:number) {
 if(![center.x,center.y,zoom,scale,width,height].every(Number.isFinite)||scale<=0||width<=0||height<=0)return null;
 return {space,center:{...center},zoom,viewport:{width,height},visible:{x:center.x-width/(2*scale),y:center.y-height/(2*scale),width:width/scale,height:height/scale}};
}
/** Restore saved source-region coverage under a different viewport aspect, without pixel-pan guesses. */
export function restoredZoom(camera:NonNullable<ControlView['cameras']['rig']>,baseScale:number,width:number,height:number):number {
 // Reuse the captured value when the same pane/fit reproduces its exact region.
 // Inverting visible extent can otherwise lose one ULP on each bookmark jump.
 if(camera.viewport.width===width&&camera.viewport.height===height&&camera.zoom>=.25&&camera.zoom<=8){const current=numericCamera(camera.space,camera.center,camera.zoom,baseScale*camera.zoom,width,height);if(current&&JSON.stringify(current.visible)===JSON.stringify(camera.visible))return camera.zoom;}
 const scale=Math.min(width/camera.visible.width,height/camera.visible.height),zoom=scale/baseScale;
 if(!Number.isFinite(zoom)||zoom<.25||zoom>8)throw new Error('VIEW_CAMERA_RANGE: saved region cannot fit within zoom 0.25..8');return zoom;
}
export function captureInputs(root:ParentNode=document):FormInputs {
 const result:FormInputs={};for(const node of root.querySelectorAll<HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement>('input,select,textarea')){
  const key=node.id||(node instanceof HTMLInputElement&&node.type==='radio'&&node.name?`radio:${node.name}:${node.value}`:'');
  // Browser-wide Settings are not inspection state and never enter a source draft.
  if(!key||node.hasAttribute('data-app-preference')||node instanceof HTMLInputElement&&['password','file'].includes(node.type))continue;
  result[key]={value:node.value,...(node instanceof HTMLInputElement&&['checkbox','radio'].includes(node.type)?{checked:node.checked}:{})};
 }return result;
}
export function restoreInputs(inputs:FormInputs,excluded:ReadonlySet<string>=new Set(),root:ParentNode=document):void {
 for(const [key,value]of Object.entries(inputs)){
  if(excluded.has(key))continue;
  const node=key.startsWith('radio:')?[...root.querySelectorAll<HTMLInputElement>('input[type=radio]')].find(n=>`radio:${n.name}:${n.value}`===key):root.querySelector<HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement>('#'+CSS.escape(key));
  if(!node||node.hasAttribute('data-app-preference'))continue;if(node instanceof HTMLSelectElement&&![...node.options].some(o=>o.value===value.value))continue;
  if(node instanceof HTMLInputElement&&['password','file'].includes(node.type))continue;
  node.value=value.value;if(node instanceof HTMLInputElement&&value.checked!==undefined)node.checked=value.checked;
 }
}
function parseInputs(value:unknown):FormInputs {
 const o=record(value,'draft inputs'),entries=Object.entries(o);if(entries.length>256)throw new Error('Draft input count exceeds 256');const result:FormInputs={};
 for(const [k,v]of entries){text(k,'input id');if(['__proto__','constructor','prototype'].includes(k))throw new Error('Draft input key invalid');const input=record(v,'input');keys(input,['value','checked'],'input');if(typeof input.value!=='string'||input.value.length>32768||input.checked!==undefined&&typeof input.checked!=='boolean')throw new Error('Draft input invalid');result[k]={value:input.value,...(input.checked===undefined?{}:{checked:input.checked as boolean})};}return result;
}
export async function sessionFingerprint(value:unknown):Promise<string> {const bytes=new TextEncoder().encode(JSON.stringify(value));return [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(v=>v.toString(16).padStart(2,'0')).join('');}
function sameReviewedSource(value:unknown,expected:unknown):boolean {
 if(JSON.stringify(value)===JSON.stringify(expected))return true;
 if(!value||typeof value!=='object'||Array.isArray(value)||!expected||typeof expected!=='object'||Array.isArray(expected))return false;
 const v=value as Record<string,unknown>,e=expected as Record<string,unknown>,vk=Object.keys(v),ek=Object.keys(e);
 if(vk.length!==ek.length||!vk.every(k=>ek.includes(k)))return false;
 for(const k of ['viewerVersion','runtimeVersion'])if(typeof v[k]!=='string'||!v[k]||v[k].length>256||/[\x00-\x1f]/.test(v[k])||typeof e[k]!=='string'||!e[k])return false;
 return ek.every(k=>k==='viewerVersion'||k==='runtimeVersion'||JSON.stringify(v[k])===JSON.stringify(e[k]));
}
function sameCompareBinding(value:unknown,expected:unknown):boolean {
 if(JSON.stringify(value)===JSON.stringify(expected))return true;
 if(!value||typeof value!=='object'||Array.isArray(value)||!expected||typeof expected!=='object'||Array.isArray(expected))return false;
 const v=value as Record<string,unknown>,e=expected as Record<string,unknown>,vk=Object.keys(v),ek=Object.keys(e);
 if(vk.length!==ek.length||!vk.every(k=>ek.includes(k))||v.schema!==e.schema||v.animation!==e.animation||JSON.stringify(v.reference)!==JSON.stringify(e.reference))return false;
 for(const side of ['a','b'] as const){
  const vs=v[side],es=e[side];if(!vs||typeof vs!=='object'||Array.isArray(vs)||!es||typeof es!=='object'||Array.isArray(es))return false;
  const a=vs as Record<string,unknown>,b=es as Record<string,unknown>,ak=Object.keys(a),bk=Object.keys(b);
  if(ak.length!==bk.length||!ak.every(k=>bk.includes(k))||a.id!==b.id||a.revision!==b.revision||a.sourceHash!==b.sourceHash||!sameReviewedSource(a.reviewedSource,b.reviewedSource))return false;
 }
 return true;
}
export function recoverSession<T extends {id:string;revision:string;sourceHash:string;status?:string;feedback:unknown[]}>(value:unknown,baseline:T):T|null {
 if(!value||typeof value!=='object'||Array.isArray(value))return null;const o=value as Record<string,unknown>,base=baseline as Record<string,unknown>;for(const key of Object.keys(o))if(key!=='status'&&!Object.keys(baseline).includes(key))return null;
 const isCompare='binding'in baseline&&base.binding!==undefined;
 if(isCompare){
  const sameBindingJson=JSON.stringify(o.binding)===JSON.stringify(base.binding);
  if(o.revision!==base.revision||!sameCompareBinding(o.binding,base.binding)||(sameBindingJson?o.sourceHash!==base.sourceHash||o.id!==base.id:typeof o.sourceHash!=='string'||!/^[a-f0-9]{64}$/.test(o.sourceHash)||o.id!==(o.sourceHash===base.sourceHash?base.id:`compare-${o.sourceHash.slice(0,16)}`))||JSON.stringify(o.reviewedSource)!==JSON.stringify(base.reviewedSource)||JSON.stringify(o.referenceBinding)!==JSON.stringify(base.referenceBinding))return null;
 }else{
  for(const k of ['id','revision','sourceHash','referenceBinding','binding'])if(JSON.stringify(o[k])!==JSON.stringify(base[k]))return null;
  if(!sameReviewedSource(o.reviewedSource,base.reviewedSource))return null;
 }
 if((o.status!==undefined&&!['pending','approved','changes-requested'].includes(String(o.status)))||!Array.isArray(o.feedback)||!Array.isArray(o.feedbackWarnings))return null;
 for(const item of o.feedback){if(!item||typeof item!=='object')return null;const f=item as Record<string,unknown>,target=f.target as Record<string,unknown>|undefined;const comment=(f.context as any)?.comment;if(hasStageComment(comment)){try{parseStageComment(comment);}catch{return null;}}if(hasStageComment(comment)&&(comment.frame===null||comment.timeBasis!==undefined)&&!isTimeOnlyFeedback(f))return null;if(typeof f.id!=='string'||typeof f.summary!=='string'||(!Number.isInteger(f.frameStart)||!Number.isInteger(f.frameEnd))&&!isTimeOnlyFeedback(f)||!target||!['bone','slot','rig'].includes(String(target.kind))||typeof target.name!=='string'||!['defect','quality'].includes(String(f.category)))return null;}
 if('checkpoints'in baseline){if(!o.checkpoints||typeof o.checkpoints!=='object'||Array.isArray(o.checkpoints))return null;for(const value of Object.values(o.checkpoints)){if(!value||typeof value!=='object'||Array.isArray(value))return null;const item=value as Record<string,unknown>;if(!['pending','pass','fail'].includes(String(item.outcome))||typeof item.note!=='string'||item.note.length>32768)return null;}}
 const next:Record<string,unknown>={...o};
 if(!('status'in baseline))delete next.status;else if(next.status===undefined)next.status=base.status;
 if('reviewedSource'in baseline&&base.reviewedSource!==undefined)next.reviewedSource=structuredClone(base.reviewedSource);
 if(isCompare){
  next.id=base.id;next.sourceHash=base.sourceHash;next.binding=structuredClone(base.binding);
  if(o.sourceHash!==base.sourceHash)next.feedback=(o.feedback as Record<string,unknown>[]).map(item=>{const c=(item.context as any)?.comment;return c?.bookmark?.binding?.sourceHash===o.sourceHash?{...item,context:{...(item.context as object),comment:{...c,bookmark:{...c.bookmark,binding:{...c.bookmark.binding,sourceHash:base.sourceHash}}}}}:item;});
 }
 return next as T;
}
/** Drafts kept per origin before least-recently-written eviction; recent drafts are never evicted. */
export const maximumDrafts=32,protectedDraftMs=24*60*60*1000;
const draftPrefix='rig-review-draft/1:',draftIndex='rig-review-draft-index/1';
const cropDatabase='rig-review-inspection-drafts',cropStore='crops',cropReference='draft-crop:';
/** Existing rig feedback and native parts issues share the private crop transport. */
function draftCrops(session:unknown):{row:{id:string};crop:Record<string,unknown>;parts:boolean}[] {
 if(!session||typeof session!=='object')return [];
 const value=session as {feedback?:unknown[];subject?:unknown;issues?:unknown[]};
 const rows=[...(Array.isArray(value.feedback)?value.feedback:[]),...(value.subject==='parts'&&Array.isArray(value.issues)?value.issues:[])];
 return rows.flatMap(item=>{
  const row=record(item,'draft'),parts=value.subject==='parts'&&(row.schema==='rig-review-parts-comment/1'||row.schema==='rig-review-parts-comment/2');
  const comment=parts?row:(item as {context?:{comment?:unknown}}|null)?.context?.comment;
  if(!parts&&!hasStageComment(comment))return [];
  const crop=record((comment as {crop:unknown}).crop,'crop');
  // Finalized parts rows may retain only their server-backed path/hash, without inline pixels.
  if(parts&&!Object.hasOwn(crop,'png'))return [];
  if(typeof row.id!=='string')throw new Error('Draft review state invalid');
  return [{row:row as {id:string},crop,parts}];
 });
}
/** Browser counterpart of comment-crops.ts's signature/dimension/digest boundary (no Node imports). */
async function draftPng(blob:Blob,crop:Record<string,unknown>):Promise<string|null> {
 if(!(blob instanceof Blob)||blob.size>150000)return null;
 const bytes=new Uint8Array(await blob.arrayBuffer()),view=new DataView(bytes.buffer);
 if(bytes.length<33||[137,80,78,71,13,10,26,10].some((value,i)=>bytes[i]!==value)||
  view.getUint32(8)!==13||String.fromCharCode(...bytes.slice(12,16))!=='IHDR'||
  ![crop.width,crop.height].every(n=>Number.isSafeInteger(n)&&Number(n)>0&&Number(n)<=1024)||
  view.getUint32(16)!==crop.width||view.getUint32(20)!==crop.height)return null;
 const digest=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(n=>n.toString(16).padStart(2,'0')).join('');
 if(digest!==crop.sha256||crop.path!==`comment-crops/${digest}.png`)return null;
 let binary='';for(const byte of bytes)binary+=String.fromCharCode(byte);
 const png='data:image/png;base64,'+btoa(binary);if(png.length>200000)return null;return png;
}
/** Storage is confined to this app; the scope carries the source identity (`single:<id>:<sourceHash>`), so
 * revisions of one package opened on one origin keep separate drafts. Opening deletes nothing; writing evicts
 * the least-recently-written drafts beyond 32, except any written within the last 24 hours. */
export class InspectionDraftStore {
 private storage:Storage|null=null;
 private blocked=false;
 private rawRecovery:string|null=null;
 private priorKey:string|null=null;
 private pending:Promise<void>=Promise.resolve();
 recovery():string|null{return this.rawRecovery;}
 migrated():boolean{return this.priorKey!==null;}
 readonly key:string;
 constructor(private readonly scope:string,private readonly binding:InspectionBinding,private readonly warn:(message:string)=>void,storage?:Storage,private readonly now:()=>number=Date.now,private readonly factory?:IDBFactory|null,private readonly legacyScopes:readonly string[]=[]){
  this.binding=structuredClone(binding);
  this.key=`${draftPrefix}${scope}:${binding.sourceHash}`;
  try{this.storage=storage??localStorage;this.storage.getItem(draftIndex);}catch{this.storage=null;warn('Local draft storage unavailable. Keep this page open or export feedback before leaving.');}
 }
 /** Written-at times by key; a draft missing from the index falls back to its own savedAt. */
 private written():Map<string,number>{
  const storage=this.storage!,times=new Map<string,number>();let index:Record<string,unknown>={};try{const raw=storage.getItem(draftIndex);const parsed=raw?JSON.parse(raw):{};if(parsed&&typeof parsed==='object'&&!Array.isArray(parsed))index=parsed;}catch{}
  for(let i=0;i<storage.length;i++){const key=storage.key(i);if(!key?.startsWith(draftPrefix))continue;let time=Number(index[key]);if(!Number.isFinite(time)){try{time=Date.parse(JSON.parse(storage.getItem(key)??'').savedAt);}catch{time=NaN;}}times.set(key,Number.isFinite(time)?time:0);}
  return times;
 }
 private evict():void{
  const storage=this.storage!,now=this.now(),times=new Map(this.written());if(this.priorKey&&this.priorKey!==this.key){storage.removeItem(this.priorKey);times.delete(this.priorKey);}times.set(this.key,now);
  const old=[...times].filter(([key,time])=>key!==this.key&&now-time>protectedDraftMs).sort((a,b)=>a[1]-b[1]);
  for(const [key]of old){if(times.size<=maximumDrafts)break;storage.removeItem(key);times.delete(key);}
  storage.setItem(draftIndex,JSON.stringify(Object.fromEntries(times)));
 }
 private parseDraft(raw:string,expectedBinding:InspectionBinding):LocalInspectionDraft{
  if(new TextEncoder().encode(raw).length>maximumDraftBytes)throw new Error('Draft exceeds 512 KiB');const o=record(JSON.parse(raw),'draft');keys(o,['schema','sourceHash','baseline','savedAt','reviewDirty','bookmark','inputs','session','ui'],'draft');if(o.schema!=='rig-review-local-draft/1'||o.sourceHash!==expectedBinding.sourceHash)throw new Error('Draft binding/version differs');if(typeof o.reviewDirty!=='boolean')throw new Error('Draft review state invalid');const bookmark=parseBookmark(o.bookmark,expectedBinding),baseline=hash(o.baseline);if(typeof o.savedAt!=='string'||!Number.isFinite(Date.parse(o.savedAt)))throw new Error('Draft timestamp invalid');const ui=record(o.ui,'draft UI');for(const [k,v]of Object.entries(ui)){text(k,'draft UI key');if(v!==null&&typeof v!=='string'&&typeof v!=='number'||typeof v==='number'&&!Number.isFinite(v))throw new Error('Draft UI value invalid');}return {schema:o.schema,sourceHash:this.binding.sourceHash,baseline,savedAt:o.savedAt,reviewDirty:o.reviewDirty,bookmark:{...bookmark,binding:{...bookmark.binding,sourceHash:this.binding.sourceHash}},inputs:parseInputs(o.inputs),session:o.session,ui:ui as LocalInspectionDraft['ui']};
 }
 private ordered<T>(operation:()=>Promise<T>):Promise<T> {
  const result=this.pending.then(operation);this.pending=result.then(()=>{},()=>{});return result;
 }
 private openCrops():Promise<IDBDatabase> {
  return new Promise<IDBDatabase>((resolve,reject)=>{
   const factory=this.factory===undefined?globalThis.indexedDB:this.factory;
   if(!factory){reject(new Error('COMMENT_CROP_STATE_UNAVAILABLE: stored crop cannot be read'));return;}
   const request=factory.open(cropDatabase,1);let blocked=false;
   request.onupgradeneeded=()=>request.result.createObjectStore(cropStore);
   request.onerror=()=>reject(request.error);
   request.onblocked=()=>{blocked=true;reject(new Error('COMMENT_CROP_STATE_UNAVAILABLE: stored crop cannot be read'));};
   request.onsuccess=()=>{if(blocked)request.result.close();else resolve(request.result);};
  });
 }
 /** Resolve only on transaction completion, never an individual request's success. */
 private async crops(mode:IDBTransactionMode,visit:(store:IDBObjectStore)=>void):Promise<void> {
  const db=await this.openCrops();
  try{await new Promise<void>((resolve,reject)=>{
   const transaction=db.transaction(cropStore,mode);
   transaction.oncomplete=()=>resolve();transaction.onabort=()=>reject(transaction.error);
   transaction.onerror=()=>{};
   try{visit(transaction.objectStore(cropStore));}catch(error){transaction.abort();reject(error);}
  });}finally{db.close();}
 }
 private async unpack(raw:string,key:string,expected:InspectionBinding):Promise<LocalInspectionDraft> {
  if(new TextEncoder().encode(raw).length>maximumDraftBytes)throw new Error('Draft exceeds 512 KiB');
  const packed=record(JSON.parse(raw),'draft');
  if(packed.schema!=='rig-review-local-draft/2')return this.parseDraft(raw,expected);
  // Check the bounded envelope/binding before touching IDB; validate the full session only after hydration.
  const draft=this.parseDraft(JSON.stringify({...packed,schema:'rig-review-local-draft/1'}),expected);
  // Earlier /2 parts drafts stored inline PNGs; migrate them only on their next save.
  const crops=draftCrops(draft.session).filter(({parts,crop})=>!(parts&&typeof crop.png==='string'&&/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(crop.png))),blobs=new Map<{id:string},Blob>();
  if(crops.length)await this.crops('readonly',store=>{
   for(const {row,crop}of crops){
    if(crop.png!==cropReference+crop.sha256)throw new Error('COMMENT_CROP_STATE_UNAVAILABLE: stored crop cannot be read');
    const request=store.get([key,row.id,hash(crop.sha256)]);request.onsuccess=()=>blobs.set(row,request.result);
   }
  });
  // A completed read with missing/corrupt bytes loses only that image comment; transport failures still throw.
  const unavailable=new Set<unknown>();
  for(const {row,crop}of crops){const png=await draftPng(blobs.get(row)!,crop);if(png===null)unavailable.add(row);else crop.png=png;}
  if(unavailable.size){const session=record(draft.session,'draft');for(const key of ['feedback','issues'])if(Array.isArray(session[key]))session[key]=(session[key] as unknown[]).filter(row=>!unavailable.has(row));}
  return draft;
 }
 read(canRecover?:(session:unknown)=>boolean):Promise<LocalInspectionDraft|null> {
  return this.ordered(async()=>{
   if(!this.storage)return null;try{const raw=this.storage.getItem(this.key);if(!raw){
    for(const legacyScope of this.legacyScopes){
     const candidateKey=`${draftPrefix}${legacyScope}:${this.binding.sourceHash}`;
     if(candidateKey===this.key)continue;
     const candidateRaw=this.storage.getItem(candidateKey);if(!candidateRaw)continue;
     this.priorKey=candidateKey;this.rawRecovery=candidateRaw;
     const parsed=await this.unpack(candidateRaw,candidateKey,this.binding);
     this.rawRecovery=JSON.parse(candidateRaw).schema==='rig-review-local-draft/2'?JSON.stringify(parsed):candidateRaw;
     return parsed;
    }
    if(this.binding.mode==='compare'&&canRecover){
     const prefix=`${draftPrefix}${this.scope}:`,candidates=[...this.written().entries()].filter(([k])=>k!==this.key&&k.startsWith(prefix)).sort((a,b)=>b[1]-a[1]);
     for(const [candidateKey]of candidates){
      const candidateRaw=this.storage.getItem(candidateKey);if(!candidateRaw)continue;
      let parsed:LocalInspectionDraft;
      try{const sourceHash=hash(candidateKey.slice(prefix.length));parsed=await this.unpack(candidateRaw,candidateKey,{...this.binding,sourceHash});}
      catch(error){let referenced=false;try{referenced=JSON.parse(candidateRaw).schema==='rig-review-local-draft/2';}catch{}if(!referenced)continue;this.priorKey=candidateKey;this.rawRecovery=candidateRaw;throw error;}
      if(!canRecover(parsed.session))continue;this.priorKey=candidateKey;this.rawRecovery=JSON.parse(candidateRaw).schema==='rig-review-local-draft/2'?JSON.stringify(parsed):candidateRaw;return parsed;
     }
    }
    return null;
   }this.rawRecovery=raw;const parsed=await this.unpack(raw,this.key,this.binding);this.rawRecovery=JSON.parse(raw).schema==='rig-review-local-draft/2'?JSON.stringify(parsed):raw;return parsed;}catch(error){this.blocked=true;this.warn(`Saved local draft was not restored: ${error instanceof Error?error.message:String(error)}. It remains in storage for recovery.`);return null;}
  });
 }
 write(draft:LocalInspectionDraft):Promise<boolean> {
  // Snapshot at invocation, before any await or queued storage operation can observe later edits.
  const snapshot=JSON.stringify(draft);
  return this.ordered(async()=>{
   if(!this.storage||this.blocked)return false;
   try{
    const packed=JSON.parse(snapshot) as LocalInspectionDraft;
    // Clean sessions are already durable on the server and are never restored as unsent feedback.
    if(!packed.reviewDirty&&packed.session&&typeof packed.session==='object'&&'feedback'in packed.session){
     packed.session={...packed.session,feedback:[]};
    }
    const crops=draftCrops(packed.session),blobs:{key:IDBValidKey;blob:Blob}[]=[];
    for(const {row,crop}of crops){
     if(typeof crop.png!=='string'||crop.png.length>200000||!/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(crop.png))throw new Error('COMMENT_CROP_STATE_UNAVAILABLE: stored crop cannot be read');
     blobs.push({key:[this.key,row.id,hash(crop.sha256)],blob:new Blob([Uint8Array.from(atob(crop.png.slice(22)),c=>c.charCodeAt(0))],{type:'image/png'})});
     crop.png=cropReference+crop.sha256;
    }
    let value=JSON.stringify({...packed,schema:'rig-review-local-draft/2'});
    if(new TextEncoder().encode(value).length>maximumDraftBytes)throw new Error('Draft exceeds 512 KiB');
    try{if(blobs.length)await this.crops('readwrite',store=>{for(const {key,blob}of blobs)store.put(blob,key);});}
    catch{value=snapshot;if(new TextEncoder().encode(value).length>maximumDraftBytes)throw new Error('Draft exceeds 512 KiB');}
    // IDB has committed before localStorage can publish a crop reference. Failure retains the old draft.
    this.storage.setItem(this.key,value);try{this.evict();}catch{}return true;
   }catch(error){this.warn(`Local draft could not be saved: ${error instanceof Error?error.message:String(error)}. Export feedback before leaving.`);return false;}
  });
 }
 clear():Promise<void> {
  return this.ordered(async()=>{
   const keys=[this.key,...(this.priorKey&&this.priorKey!==this.key?[this.priorKey]:[])];
   try{
    for(const key of keys)this.storage?.removeItem(key);
    this.priorKey=null;this.blocked=false;this.rawRecovery=null;
    // Only explicit clear/submission reclaims blobs, never opening, autosave or draft-index eviction.
    try{await this.crops('readwrite',store=>{
     const request=store.openCursor();request.onsuccess=()=>{const cursor=request.result;if(cursor){if(Array.isArray(cursor.key)&&keys.includes(String(cursor.key[0])))cursor.delete();cursor.continue();}};
    });}catch{} // Unavailable IDB must not prevent clearing the local draft.
   }catch{this.warn('Local draft could not be cleared.');}
  });
 }
}

interface PersistenceSession {id:string;revision:string;sourceHash:string;status?:string;feedback:unknown[]}
interface PersistenceAdapter<T> {
 recover?:(value:unknown,baseline:T)=>T|null;
 legacyScopes?:readonly string[];
 root?:HTMLElement;url?:URL;active?:()=>boolean;whenActive?:()=>Promise<void>;signal?:AbortSignal;
 scope:string;binding:InspectionBinding;baseline:T;session:()=>T;reviewDirty:()=>boolean;
 restoreSession:(value:T,dirty:boolean)=>void;bookmark:()=>InspectionBookmark;
 restoreBookmark:(bookmark:InspectionBookmark,signal:AbortSignal)=>Promise<void>;
 ui:()=>Record<string,string|number|null>;restoreUI:(ui:Record<string,string|number|null>)=>void;
 /** Saved UI state accompanies restored inputs. Discard restores the initial inputs without saved UI state. */
 afterInputs:(draft?:Pick<LocalInspectionDraft,'ui'>)=>void;onConflict:(conflict:boolean)=>void;onStatus:(message:string)=>void;
}
export interface PersistenceConnection {restored:boolean;restoring:()=>boolean;save:()=>Promise<void>;submitted:(session:unknown)=>Promise<void>;suspend:()=>void;resume:()=>void;dispose:()=>void}
const viewInputIds=new Set(['part-search','part-solo','camera-sync','appearance','layer-images','layer-mesh','layer-bones','animation-select','reference-select','person-select','axis-select','axis-value','scrub','frame-number','frame-scrub','time-input','frame-input','part-set']);
/** Restore once after normal startup; snapshots never perform a server mutation. */
export async function connectInspectionPersistence<T>(adapter:PersistenceAdapter<T>):Promise<PersistenceConnection> {
 let restoring=true,closed=false,conflict=false,timer:ReturnType<typeof setTimeout>|undefined;
 const {root,url:targetUrl,signal}=adapter,inputRoot=root??document,holdRoot=root??document.body;
 const locationUrl=()=>targetUrl??new URL(location.href),active=()=>!closed&&!signal?.aborted&&(adapter.active?.()??true);
 let navigationGeneration=0,navigationAbort:AbortController|null=null,navigationQueue=Promise.resolve(),lastNavigationHash=locationUrl().hash;
 let previousInert:boolean|null=null;
 const holdRestore=(value:boolean)=>{restoring=value;if(value){if(holdRoot&&previousInert===null){previousInert=holdRoot.inert;holdRoot.inert=true;}}else if(holdRoot&&previousInert!==null){holdRoot.inert=previousInert;previousInert=null;}};
 let baseline=await sessionFingerprint(adapter.baseline);signal?.throwIfAborted();
 const status=(value:string)=>{if(!closed&&!signal?.aborted)adapter.onStatus(value);},initialInputs=captureInputs(inputRoot);
 const store=new InspectionDraftStore(adapter.scope,adapter.binding,status,undefined,Date.now,undefined,adapter.legacyScopes);
 const recover=adapter.recover??((value:unknown,baseline:T)=>recoverSession(value,baseline as T & PersistenceSession) as T|null);
 let draft=await store.read(session=>recover(session,adapter.baseline)!==null);
 if(adapter.whenActive)await adapter.whenActive();
 signal?.throwIfAborted();
 const notices=[...inputRoot.querySelectorAll<HTMLElement>('#draft-recovery,#review-draft-recovery')];
 const clearNotices=()=>{for(const node of notices)node.replaceChildren();};
 const appendAction=(label:string,onclick:()=>void)=>{for(const node of notices){const button=actionButton(label,onclick);node.append(button);}};
 clearNotices();
 const download=(raw:string)=>{const url=URL.createObjectURL(new Blob([raw],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='review-local-draft.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
 let explicit:InspectionBookmark|null=null;
 try{explicit=decodeBookmark(locationUrl().hash,adapter.binding);}catch(error){status(error instanceof Error?error.message:String(error));}
 let recovered:T|null=null,sameBaseline=false;
 if(draft){
  recovered=recover(draft.session,adapter.baseline);
  const prior=recovered?recover(adapter.baseline,draft.session as T):null;
  sameBaseline=draft.baseline===baseline||(prior!==null&&draft.baseline===await sessionFingerprint(prior));
  signal?.throwIfAborted();
  if(!draft.reviewDirty&&(!sameBaseline||!recovered||draft.baseline!==baseline)){await store.clear();draft=null;recovered=null;}
 }
 if(adapter.whenActive)await adapter.whenActive();
 signal?.throwIfAborted();
 const raw=store.recovery();
 const restoreFailed=!!raw&&!draft;
 if(restoreFailed){conflict=true;adapter.onConflict(true);status('Saved draft could not be restored. Your draft has not been deleted. Download or discard it before submitting.');}
 if(draft){
  conflict=!sameBaseline||!recovered;
  if(!conflict&&recovered&&draft.reviewDirty){try{adapter.restoreSession(recovered,true);status('Restored local draft · not submitted');}catch(error){conflict=true;adapter.onConflict(true);status(`Local draft needs explicit recovery: ${error instanceof Error?error.message:String(error)}`);}}
  else if(conflict){
   status(recovered?'Saved local draft conflicts with the current submitted review. Server status is unchanged; download it or explicitly recover as pending.':'Saved local draft conflicts with the current submitted review. Server status is unchanged; download or discard it.');
   adapter.onConflict(true);
  }
  try{adapter.restoreUI(draft.ui);}catch(error){status(`Saved panel selection unavailable: ${error instanceof Error?error.message:String(error)}`);}
 }
 if(raw&&(conflict||!draft))appendAction('Download saved local draft',()=>{download(raw);if(restoreFailed){conflict=false;adapter.onConflict(false);clearNotices();status('Saved draft downloaded · not submitted');}});
 if(conflict&&recovered)appendAction('Recover local draft as pending',()=>{try{adapter.restoreSession(('status'in(adapter.baseline as object)?{...recovered,status:'pending'}:recovered) as T,true);conflict=false;adapter.onConflict(false);clearNotices();status('Recovered local draft as pending · not submitted');save();}catch(error){status(`Local draft recovery refused: ${error instanceof Error?error.message:String(error)}`);}});
 if(conflict&&!restoreFailed)appendAction('Discard conflicting local draft',async()=>{adapter.restoreSession(structuredClone(adapter.baseline),false);restoreInputs(initialInputs,viewInputIds,inputRoot);adapter.afterInputs();await store.clear();if(closed||signal?.aborted)return;conflict=false;adapter.onConflict(false);clearNotices();status('Local draft discarded · current submitted review retained.');save();});
 const linked=locationUrl().hash.startsWith('#review=');
 const selected=linked?explicit:draft?.bookmark;
 let restored=linked||!!draft;
 if(selected){try{await adapter.restoreBookmark(selected,signal??new AbortController().signal);restored=true;}catch(error){status(`Inspection was not restored: ${error instanceof Error?error.message:String(error)}`);}}
 if(adapter.whenActive)await adapter.whenActive();
 signal?.throwIfAborted();
 if(draft){
  const excluded=new Set([...viewInputIds,'review-status','status']);if(conflict||!draft.reviewDirty){excluded.add('checkpoint-note');for(const key of Object.keys(draft.inputs))if(key.startsWith('radio:outcome:'))excluded.add(key);}
  restoreInputs(draft.inputs,excluded,inputRoot);adapter.afterInputs({ui:draft.ui});
 }
 if(raw&&!draft)appendAction('Discard unusable local draft',async()=>{await store.clear();conflict=false;adapter.onConflict(false);clearNotices();status('Unusable local draft discarded for this review only.');save();});
 let writes=Promise.resolve();
 let held:Pick<LocalInspectionDraft,'bookmark'|'ui'>|null=null;
 restoring=false;
 if(draft&&!conflict&&store.migrated())await save();
 else if(draft&&!conflict&&draft.baseline!==baseline)save();
 function snapshot():LocalInspectionDraft {
  return structuredClone<LocalInspectionDraft>({schema:'rig-review-local-draft/1',sourceHash:adapter.binding.sourceHash,baseline,savedAt:new Date().toISOString(),reviewDirty:adapter.reviewDirty(),bookmark:held?.bookmark??parseBookmark(adapter.bookmark(),adapter.binding),inputs:captureInputs(inputRoot),session:adapter.session(),ui:held?.ui??adapter.ui()});
 }
 async function persist(value:LocalInspectionDraft,navigation:number):Promise<void> {
  value.baseline=baseline;
  if(await store.write(value)&&active()&&!restoring&&navigation===navigationGeneration){const url=locationUrl();url.hash=encodeBookmark(value.bookmark);if(!targetUrl)history.replaceState(null,'',url);lastNavigationHash=url.hash;}
 }
 function save():Promise<void> {
  if(closed||signal?.aborted||restoring||conflict)return Promise.resolve();
  try{const value=snapshot(),navigation=navigationGeneration;writes=writes.then(()=>persist(value,navigation)).catch(error=>{status(`Local view was not saved: ${error instanceof Error?error.message:String(error)}`);});
  }catch(error){status(`Local view was not saved: ${error instanceof Error?error.message:String(error)}`);}
  return writes;
 }
 function navigateView():void {
  if(!active()||location.hash===lastNavigationHash)return;
  lastNavigationHash=location.hash;const generation=++navigationGeneration;
  navigationAbort?.abort();navigationAbort=null;if(timer)clearTimeout(timer);
  let bookmark:InspectionBookmark|null=null;
  try{bookmark=decodeBookmark(location.hash,adapter.binding);}catch(error){status(`View link refused: ${error instanceof Error?error.message:String(error)}`);}
  // A cleared or invalid fragment cancels pending restoration, but never
  // applies a local draft or changes the submitted review/session.
  if(!bookmark){void navigationQueue.finally(()=>{if(!closed&&generation===navigationGeneration)holdRestore(false);});return;}
  const requested=bookmark,controller=new AbortController();navigationAbort=controller;
  holdRestore(true);status('Restoring source-bound view · inspection controls temporarily paused.');
  navigationQueue=navigationQueue.then(async()=>{
   if(closed||generation!==navigationGeneration||controller.signal.aborted)return;
   try{await adapter.restoreBookmark(requested,controller.signal);if(!closed&&generation===navigationGeneration&&!controller.signal.aborted)status(adapter.reviewDirty()?'View link restored · paused inspection; local draft not submitted.':'View link restored · paused inspection; submitted review unchanged.');}
   catch(error){if(!closed&&generation===navigationGeneration&&!controller.signal.aborted)status(`View link was not restored: ${error instanceof Error?error.message:String(error)}`);}
   finally{if(!closed&&generation===navigationGeneration){navigationAbort=null;holdRestore(false);save();}}
  });
 }
 if(!targetUrl){window.addEventListener('hashchange',navigateView);window.addEventListener('popstate',navigateView);}
 function schedule():void {if(!active())return;if(timer)clearTimeout(timer);timer=setTimeout(()=>{if(active())void save();},120);}
 const eventRoot=root??window,events=['input','change','click','pointerup','wheel'] as const;
 for(const event of events)eventRoot.addEventListener(event,schedule,{passive:true});
 let interval:ReturnType<typeof setInterval>|undefined;
 function resume():void {held=null;if(interval===undefined)interval=setInterval(()=>{if(active()&&!document.hidden)void save();},1000);}
 function suspend():void {
  if(timer!==undefined)clearTimeout(timer);timer=undefined;
  if(interval!==undefined)clearInterval(interval);interval=undefined;
  try{held={bookmark:parseBookmark(adapter.bookmark(),adapter.binding),ui:adapter.ui()};}catch{/* Keep the previous view if it cannot be measured. */}
  void save();++navigationGeneration;
 }
 resume();
 const copy=inputRoot.querySelector<HTMLButtonElement>('#copy-view');
 const copyView=async()=>{if(!active())return;const generation=navigationGeneration;try{const url=inspectionLink(locationUrl().href,adapter.bookmark());await navigator.clipboard.writeText(url.href);if(!active()||generation!==navigationGeneration)return;if(targetUrl)targetUrl.hash=url.hash;else history.replaceState(null,'',url);lastNavigationHash=url.hash;status('View link copied · source-bound numeric region, no review decisions.');}catch(error){if(active())status(`View link was not copied: ${error instanceof Error?error.message:String(error)}`);}};
 if(copy)copy.onclick=copyView;
 return {restored,restoring:()=>restoring,save,submitted:session=>{
  if(closed||signal?.aborted)return Promise.resolve();
  const submitted=structuredClone(session),value=snapshot(),navigation=navigationGeneration;
  writes=writes.then(async()=>{baseline=await sessionFingerprint(submitted);await store.clear();await persist(value,navigation);});return writes;
 },suspend,resume,dispose:()=>{if(closed)return;if(!held)save();closed=true;++navigationGeneration;navigationAbort?.abort();holdRestore(false);window.removeEventListener('hashchange',navigateView);window.removeEventListener('popstate',navigateView);if(copy?.onclick===copyView)copy.onclick=null;if(timer)clearTimeout(timer);clearInterval(interval);for(const event of events)eventRoot.removeEventListener(event,schedule);}};
}
