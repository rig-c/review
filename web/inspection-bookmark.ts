import {parseTurnSnapshot,type TurnSnapshot} from '../src/turn-pad.ts';
import {parseControlPart,parseControlView,type ControlPart,type ControlView} from '../src/control.ts';
import {record} from '../src/report.ts';

export interface InspectionBinding {mode:'single'|'compare';sourceHash:string;rigs:(string|null)[]}
export interface InspectionSelection {turn?:TurnSnapshot;part?:ControlPart|null;workspace?:'modeling'|'motion';view?:'compare'|'reference'|'rig';checkpoint?:string|null;reference?:string|null;person?:string|null;inspector?:string;partSet?:string|null;axis?:{id:string;value:number}|null;mode?:'setup'|'animate'|'compare';side?:'a'|'b'}
export interface InspectionBookmark {
 schema:'rig-review-inspection/1';binding:InspectionBinding;animation:string|null;time:number|null;
 theme:'system'|'dark'|'light';layers:{images:boolean;meshes:boolean;bones:boolean};view:ControlView;selection:InspectionSelection;
}
export const maximumLinkBytes=16384;
export const keys=(o:Record<string,unknown>,allowed:string[],name:string)=>{for(const key of Object.keys(o))if(!allowed.includes(key))throw new Error(`${name}.${key}: unknown field`);};
export const text=(value:unknown,name:string,max=256):string=>{if(typeof value!=='string'||value.length>max||/[\x00-\x1f]/.test(value))throw new Error(`${name}: invalid text`);return value;};
export const hash=(value:unknown):string=>{const s=text(value,'source hash',64);if(!/^[a-f0-9]{64}$/.test(s))throw new Error('View source hash: expected SHA-256');return s;};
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
 if(!['system','dark','light'].some(choice=>choice===o.theme))throw new Error('View appearance invalid');
 const layers=record(o.layers,'layers');keys(layers,['images','meshes','bones'],'layers');for(const k of ['images','meshes','bones'])if(typeof layers[k]!=='boolean')throw new Error('View layers must be boolean');
 const selection=record(o.selection,'selection');keys(selection,['workspace','view','checkpoint','reference','person','inspector','partSet','axis','part','turn','mode','side'],'selection');
 if(selection.workspace!==undefined&&!['modeling','motion'].some(choice=>choice===selection.workspace))throw new Error('View workspace invalid');
 if(selection.view!==undefined&&!['compare','reference','rig'].some(choice=>choice===selection.view))throw new Error('View selection invalid');
 if(selection.mode!==undefined&&!['setup','animate','compare'].some(choice=>choice===selection.mode))throw new Error('View workspace mode invalid');
 if(selection.mode==='compare'&&binding.mode==='single')throw new Error('Compare mode is unavailable without a second build');
 if(selection.side!==undefined&&!['a','b'].some(choice=>choice===selection.side))throw new Error('View build side invalid');
 if(selection.side!==undefined&&binding.mode==='single')throw new Error('Build side is unavailable in single review mode');
 for(const k of ['checkpoint','reference','person','inspector','partSet'])if(selection[k]!==undefined&&selection[k]!==null)text(selection[k],k);
 if(selection.axis!==undefined&&selection.axis!==null){const axis=record(selection.axis,'axis');keys(axis,['id','value'],'axis');text(axis.id,'axis id');if(typeof axis.value!=='number'||!Number.isFinite(axis.value))throw new Error('View axis value invalid');}
 if(selection.inspector!==undefined&&!['view','rig','playback','feedback'].some(choice=>choice===selection.inspector))throw new Error('Inspector selection invalid');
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
/** CSS camera rectangles are measured in source units; world y is up, image y is down. */
export function numericCamera(space:'world'|'image',center:{x:number;y:number},zoom:number,scale:number,width:number,height:number) {
 if(![center.x,center.y,zoom,scale,width,height].every(Number.isFinite)||scale<=0||width<=0||height<=0)return null;
 const w=width/scale,h=height/scale;
 const visible={x:center.x-w/2,y:center.y-h/2,width:w,height:h};
 if(w<=0||h<=0||!Object.values(visible).every(Number.isFinite))return null;
 return {space,center:{...center},zoom,viewport:{width,height},visible};
}
/** Restore saved source-region coverage under a different viewport aspect, without pixel-pan guesses. */
export function restoredZoom(camera:NonNullable<ControlView['cameras']['rig']>,baseScale:number,width:number,height:number):number {
 // Reuse the captured value when the same pane/fit reproduces its exact region.
 // Inverting visible extent can otherwise lose one ULP on each bookmark jump.
 if(camera.viewport.width===width&&camera.viewport.height===height&&camera.zoom>=.25&&camera.zoom<=8){const current=numericCamera(camera.space,camera.center,camera.zoom,baseScale*camera.zoom,width,height);if(current&&JSON.stringify(current.visible)===JSON.stringify(camera.visible))return camera.zoom;}
 const scale=Math.min(width/camera.visible.width,height/camera.visible.height),zoom=scale/baseScale;
 if(!Number.isFinite(zoom)||zoom<.25||zoom>8)throw new Error('VIEW_CAMERA_RANGE: saved region cannot fit within zoom 0.25..8');return zoom;
}
