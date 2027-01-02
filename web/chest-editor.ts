/**
 * The chest-region editor (Setup): a view-bar toggle, an editor bar of R / L circles and direct manipulation of the
 * circles on the rig pane. The values live in the Chest regions detail block's fields (row 0 = R, row 1 = L), so the
 * draft, export and binding are the detail block's. Review builds no mesh itself: Apply · Rebuild hands the rows to the
 * host, which sends them to the installed producer (#99); this module never reaches a process or the server.
 */
import {ChestRegionError,chestRegionsBinding,type CropWorldMapping} from '../src/chest-regions.ts';
import type {BustLandmarks,RigPoint} from '../src/chest-landmarks.ts';
import type {JobChestLandmarkValue,JobPublishedChestLandmark} from '../src/job-contract.ts';
import {bindJobChestDraft} from './chest-editor-job-draft.ts';
import {nextLandmark,readLandmarks,type LandmarkRead} from './chest-editor-landmarks.ts';
export {LANDMARK_SLIDERS,landmarkReadout,nextLandmark,readLandmarks,type LandmarkRead} from './chest-editor-landmarks.ts';
import {chestInputIds,chestRowId,type ChestEvaluation,type ChestFieldReader,type ChestFieldValue} from './chest-regions-tool.ts';
import {sha256Hex,type EditExportHost} from './mesh-editor.ts';
import {type OverlayCircle,type OverlayMarker,type OverlayProject} from './rig-overlays.ts';
import {type panelNode} from './view-controls.ts';
import {chestPartFields,type RebuildStatusView} from './rebuild-client.ts';
import {onLanguageChange} from './i18n.ts';
import {LANDMARKS,type LandmarkKey,landmarkInputId,bustLandmarkFields} from './rebuild-client-landmarks.ts';
export {LANDMARKS,type LandmarkKey,landmarkInputId,bustLandmarkFields};
import {type BustSide,type BustShape,grid,rowShape,circleFields,bustLabel} from './chest-editor-geometry.ts';
export {
 type BustSide,type BustMode,type BoneWorldReader,type BustShape,type ProjectedBust,type BustDrag,
 chestPoseOffset,posedChestMapping,rowCircle,rowShape,resizeBust,circleFields,bustLabel,hitBustHandle,dragBust,mirrorBust,canvasToCrop,hitLandmark,
} from './chest-editor-geometry.ts';
import {bindChestPointerHandlers} from './chest-editor-pointer.ts';
import {
 bindChestBarControls,bustFields,bustInputId,bustSides,chestPartForNotice,editorStatus,
 gateChestEditorControls,populateChestBones,renderChestForm,resolveChestLandmarkRead,sideRow,syncChestEditorBar,
} from './chest-editor-bar.ts';
export {bustSides,bustFields,bustInputId,chestPartForNotice,editorStatus,populateChestBones,renderChestForm};

export function chestField(id:string,root:Pick<Document,'getElementById'>=document):ChestFieldValue|undefined {
 const node=root.getElementById(id) as HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement|null;
 return node?{value:node.value,...(node instanceof HTMLInputElement&&node.type==='checkbox'?{checked:node.checked}:{})}:undefined;
}

/** The toggle is available in both Setup and Animate so the overlay can be inspected and adjusted on the posed rig (#307). */
export function chestEditVisible(inspector:string|undefined):boolean {return inspector==='rig'||inspector==='playback';}

/** Circles (#92/#99: the R / L rows) or Landmarks (#105: `contour.bust`). The mode lives in a hidden input, so the draft keeps it. */
export type ChestMode='circles'|'landmarks';
/** Circle regions, only while the toggle is on (#345): the editor's circles straight from the fields (handles and labels), or the landmarks' derivation. */
export function chestCircles(mapping:CropWorldMapping,chestEditor:Pick<ChestEditor,'active'|'mode'|'landmarks'|'flashing'>|null,read:ChestFieldReader):OverlayCircle[]{
 if(!mapping.available||!chestEditor?.active())return [];
 const style=getComputedStyle(document.documentElement),token=(name:string)=>style.getPropertyValue(name).trim();
 const colors=(row:number,overlap:boolean)=>({
  stroke:token(overlap?'--rv-bust-overlap':row?'--rv-bust-l':'--rv-bust-r'),
  fill:token(overlap?'--rv-bust-overlap-fill':row?'--rv-bust-l-fill':'--rv-bust-r-fill'),
  handle:token('--rv-bust-handle'),ink:token('--rv-bust-ink'),labelBg:token('--rv-bust-label-bg'),flash:token('--rv-bust-flash'),
 });
 if(chestEditor.mode()==='landmarks'){
  // #105: the producer's derivation drawn live; a CONFIG_BUST_CLEARANCE refusal turns both to the overlap colour.
  const result=chestEditor.landmarks();if(!('derived' in result))return [];
  const refused=!!result.derived.refusal;
  return result.derived.regions.filter(r=>Number.isFinite(r.cx)&&Number.isFinite(r.cy)&&Number.isFinite(r.r)&&Number.isFinite(r.band)&&r.r>0&&r.band>=0).map((r,row)=>({
   center:mapping.toWorld(r.cx,r.cy),r:r.r,band:r.band,label:`${r.name} r:${r.r} b:${r.band}`,labelRow:row,handles:false,colors:colors(row,refused),
  }));
 }
 const rows=bustSides.map(({side,row})=>({side,row,circle:rowShape(read,row)})),[r,l]=[rows[0]!.circle,rows[1]!.circle];
 // As in the example, overlapping cores turn both circles to the overlap colour.
 const overlap=!!r&&!!l&&r.r+l.r>Math.hypot(l.cx-r.cx,l.cy-r.cy);
 return rows.flatMap(({side,row,circle})=>circle?[{
  center:mapping.toWorld(circle.cx,circle.cy),r:circle.r,
  ...(circle.ry===undefined?{}:{ry:circle.ry}),...(circle.clip===undefined?{}:{clipX:mapping.toWorld(circle.clip,circle.cy).x}),
  band:circle.band,label:bustLabel(side,circle),labelRow:row,handles:true,flash:chestEditor.flashing(side),colors:colors(row,overlap),
 }]:[]);
}
/** Landmark markers (#105) in Landmarks mode: apexes in the R / L colours, the cleavage with guides to both apexes. */
export function chestMarkers(mapping:CropWorldMapping,chestEditor:Pick<ChestEditor,'active'|'mode'|'armed'>|null,input:(id:string)=>Pick<HTMLInputElement,'value'>):OverlayMarker[]{
 if(!mapping.available||!chestEditor?.active()||chestEditor.mode()!=='landmarks')return [];
 const style=getComputedStyle(document.documentElement),token=(name:string)=>style.getPropertyValue(name).trim(),armed=chestEditor.armed();
 const at=(key:LandmarkKey)=>{
  const x=Number(input(landmarkInputId(key,'x')).value.trim()||NaN),y=Number(input(landmarkInputId(key,'y')).value.trim()||NaN);
  return Number.isFinite(x)&&Number.isFinite(y)?mapping.toWorld(x,y):null;
 };
 const points=LANDMARKS.map(({key,tag})=>({key,tag,p:at(key)}));
 const apexes=points.flatMap(({key,p})=>key!=='cleavage'&&p?[p]:[]);
 return points.flatMap(({key,tag,p})=>{
  if(!p)return [];
  const stroke=token(key==='apex_r'?'--rv-bust-r':key==='apex_l'?'--rv-bust-l':'--rv-landmark');
  return [{at:p,tag,active:armed===key,colors:{stroke,fill:stroke,ink:token('--rv-landmark-ink'),labelBg:token('--rv-bust-label-bg')},...(key==='cleavage'?{guideTo:apexes}:{})}];
 });
}

/** The designation and its binding are a two-file client download. */
export async function exportChest(value:ChestEvaluation,host:EditExportHost&{refused:(error:string)=>void;complete:()=>void}):Promise<void> {
 if(!value.ok){host.refused(value.error);return;}
 const digest=await sha256Hex(value.text);
 const {sourceHash,reviewedSource,mapping}=host.source();
 const binding=chestRegionsBinding({
  fileSha256:digest,sourceHash,reviewedSource,exportedAt:new Date().toISOString(),mapping:mapping.available?mapping.basis:mapping.reason,
 });
 host.download('chest-regions.json',value.text,'application/json');
 host.download('chest-regions.binding.json',JSON.stringify(binding,null,2)+'\n','application/json');
 host.complete();
}
interface JobChestHost {
 hasPublishedSpec:()=>boolean;
 seeds:()=>readonly JobPublishedChestLandmark[];
 selection:()=>{slot:string;skin:string|null;attachment:string|null}|null;
 download:(edit:JobChestLandmarkValue)=>void;
}
export interface JobChestDraftSubmission {
 edits:readonly JobChestLandmarkValue[];
 clear:(accepted:readonly JobChestLandmarkValue[])=>void;
}

export interface ChestEditorHost {
 root?:Pick<Document,'getElementById'|'querySelectorAll'>;active?:()=>boolean;
 /** Receives capture-phase pointer events before the viewport's pan. */
 pane:HTMLElement;
 /** The overlay canvas: pointer coordinates are local to it, as the projection's are. */
 canvas:HTMLElement;
 project:()=>OverlayProject|null;
 mapping:()=>CropWorldMapping;
 /** Re-render the detail block and the overlay after a value changed. */
 changed:()=>void;
 download:()=>void;
 /** Apply · Rebuild: the host runs the installed producer on the current rows and reloads the stage. */
 apply:()=>void;
 /** Reset: the host reloads the inspected build. */
 reset:()=>void;
 message:(text:string,error?:boolean)=>void;
 inspector:()=>string|undefined;
 job?:'read-only'|JobChestHost;
}
export interface ChestEditor {active:()=>boolean;flashing:(side:BustSide)=>boolean;sync:()=>void;dispose:()=>void;
 /** Circles or Landmarks; Apply sends regions or `contour.bust` accordingly. */
 mode:()=>ChestMode;
 /** The landmark fields read as the producer's entry and derivation (Landmarks mode). */
 landmarks:()=>LandmarkRead;
 /** A different part has its own designation and no pointer gesture from the previous part. */
 rebind:()=>void;
 /** The point the next click places, for the overlay's highlight. */
 armed:()=>LandmarkKey|null;
 /** Hold a status line (null clears it); `log` is the producer's latest lines. */
 notify:(text:string|null,error?:boolean,log?:readonly string[])=>void;
 /** The current notice text (empty string when none). */
 noticeText:()=>string;
 /** Apply is disabled while a rebuild runs; Reset is enabled while a rebuilt build is on the stage. */
 rebuildState:(state:{busy:boolean;applied:boolean})=>void;
 /** #342: the toggle and Apply are disabled before use, naming the reason, when the rig has nothing to rebuild (null re-enables). */
 unavailable:(reason:string|null)=>void;
 jobDraftText:()=>string|null;
 restoreJobDraft:(text:string|null|undefined)=>void;
 syncJobTarget:()=>void;
 jobEdits:()=>JobChestDraftSubmission|null;
}

const jobChestKey=(seed:JobChestLandmarkValue)=>JSON.stringify([seed.skin,seed.slot,seed.attachment,seed.source.hash]);
function jobChestEdit(seed:JobPublishedChestLandmark,bust:BustLandmarks):JobChestLandmarkValue {
 const {slot,skin,attachment,basis,source:{hash,frame}}=seed;
 return {slot,skin,attachment,basis,source:{hash,frame},bust};
}

export function bindChestEditor(host:ChestEditorHost):ChestEditor {
 const root=host.root??document;
 const node=<T extends HTMLElement>(id:string)=>root.getElementById(id) as T;
 const toggle=node<HTMLButtonElement>('chest-edit'),bar=node<HTMLElement>('chest-editor-bar'),status=node<HTMLElement>('chest-editor-status');
 const field=(id:string)=>root.getElementById(id) as HTMLInputElement|null;
 const read:ChestFieldReader=id=>{const f=field(id);return f?{value:f.value}:undefined;};
 const log=node<HTMLElement>('chest-editor-log'),apply=node<HTMLButtonElement>('bust-apply'),reset=node<HTMLButtonElement>('bust-reset');
 // #345: optional, so a page without the detail block still binds.
 const markers=root.getElementById('chest-markers') as HTMLButtonElement|null,unavailableLine=root.getElementById('chest-unavailable');
 const job=typeof host.job==='object'?host.job:null;
 const jobDraft=job?bindJobChestDraft<JobChestLandmarkValue,JobPublishedChestLandmark>(field,{
  seeds:()=>job.seeds(),
  selected:()=>{
   const selection=job.selection();
   return selection?job.seeds().find(seed=>seed?.slot===selection.slot&&seed.skin===selection.skin&&seed.attachment===selection.attachment):undefined;
  },
  keyFor:jobChestKey,createEdit:jobChestEdit,
 }):null;
 const circlesButton=node<HTMLButtonElement>('bust-mode-circles'),downloadButton=node<HTMLButtonElement>('bust-download');
 if(job){circlesButton.disabled=true;apply.parentElement!.prepend(downloadButton);downloadButton.removeAttribute('title');reset.removeAttribute('title');}
 let notice:{text:string;error:boolean}|null=null,blocked:string|null=null,busy=false,active=false,armed:LandmarkKey|null=null;
 const flash=new Set<BustSide>();
 /** #342: a disabled control names its reason in its tooltip, the way an unavailable layout does. */
 const gate=()=>gateChestEditorControls({isReadOnlyJob:host.job==='read-only',hasJob:!!job,hasJobSpec:!!job?.hasPublishedSpec(),hasJobTarget:!!jobDraft?.target(),blocked,busy,toggle,apply,markers,unavailableLine});
 const modeInput=field('bust-mode'),landmarkGroups=[...bar.querySelectorAll<HTMLElement>('[data-chest-mode]')],readout=node<HTMLElement>('lm-derived');
 const mode=():ChestMode=>job||modeInput?.value==='landmarks'?'landmarks':'circles';
 const writePoint=(key:LandmarkKey,[x,y]:RigPoint)=>{for(const [axis,v] of [['x',x],['y',y]] as const){const f=field(landmarkInputId(key,axis));if(f)f.value=String(job?grid(v):Math.round(v));}};
 const write=(row:number,circle:Partial<BustShape>)=>{
  if(!Object.values(circle).every(Number.isFinite)){
   host.message(new ChestRegionError('CHEST_REGION_VALUE_INVALID','non-finite number').message,true);
   return false;
  }
  for(const [id,value] of Object.entries(circleFields(row,circle))){const f=field(id);if(f)f.value=value;}
  const nameField=field(chestRowId(row,'name'));if(nameField&&!nameField.value.trim())nameField.value=row===0?'bust_r':'bust_l';
  const boneField=field(chestRowId(row,'bone'));if(boneField&&!boneField.value.trim())boneField.value=(field(row===0?'lm-bone_r':'lm-bone_l')?.value??'').trim()||(row===0?'boob_r':'boob_l');
  const spacingField=field(chestRowId(row,'spacing'));if(spacingField&&!spacingField.value.trim())spacingField.value='14';
  return true;
 };
 const commit=(side:BustSide,next:BustShape)=>write(sideRow(side),next);
 const landmarkResult=()=>jobDraft?.read()??readLandmarks(read);
 const landmarks=(result=landmarkResult()):LandmarkRead=>resolveChestLandmarkRead(result);
 const nextPoint=(result=landmarkResult())=>nextLandmark(armed,result&&'missing' in result?result.missing:[]);
 const sync=()=>{
  if(jobDraft?.bindTarget())pointers.cancelGesture();
  if(host.job){gate();if(active&&toggle.disabled)setActive(false);}
  const visible=chestEditVisible(host.inspector());toggle.hidden=!visible;if(!visible&&active)setActive(false);
  const result=landmarkResult(),draft=job?jobDraft!.pendingTarget():undefined;
  syncChestEditorBar({
   root,bar,field,read,landmarkGroups,readout,status,circlesButton,downloadButton,reset,modeInput,mode:mode(),
   hasJob:!!job,pendingJobCount:draft?(draft.bust.cleavage?3:2):null,hasJobTarget:!!jobDraft?.target(),
   result,next:nextPoint(result),notice,mapping:host.mapping(),
  });
 };
 const setActive=(on:boolean)=>{active=on;toggle.setAttribute('aria-pressed',String(on));markers?.setAttribute('aria-pressed',String(on));bar.hidden=!on;if(!on)pointers.cancelGesture();sync();host.changed();};
 const landmarkChanged=()=>{jobDraft?.changed();sync();host.changed();};
 const pointers=bindChestPointerHandlers({
  pane:host.pane,canvas:host.canvas,read,project:host.project,mapping:host.mapping,sides:bustSides,sideRow,
  isActive:()=>active,isHostActive:()=>host.active?.()!==false,mode,nextPoint,clearArmed:()=>{armed=null;},
  writePoint,commit,landmarkChanged,sync,changed:host.changed,
 });
 const controls=new AbortController();
 bindChestBarControls({
  bar,toggle,markers,mirrorButton:node<HTMLButtonElement>('bust-mirror'),downloadButton,apply,reset,modeInput,read,signal:controls.signal,
  isJob:()=>!!job,hasJobDraft:()=>!!jobDraft,onToggle:()=>{if(!toggle.disabled)setActive(!active);},
  write,commit,landmarkChanged,toggleArmed:key=>{armed=armed===key?null:key;},clearArmed:()=>{armed=null;},
  onJobDownload:()=>{const target=jobDraft?.target(),result=jobDraft?.read();if(target&&result&&'spec' in result&&!result.derived?.refusal)job?.download(jobChestEdit(target,result.spec));},
  onHostDownload:host.download,onApply:host.apply,
  onJobReset:()=>{jobDraft?.reset();pointers.cancelGesture();sync();host.changed();},onHostReset:host.reset,
  message:host.message,sync,changed:host.changed,
 });
 // The selected section is the header switch's pressed state; follow it without touching the switch's own wiring.
 const observer=new MutationObserver(()=>sync());
 for(const selector of root.querySelectorAll('[data-inspector]'))observer.observe(selector,{attributes:true,attributeFilter:['aria-pressed','aria-selected']});
 const unsubscribeLanguage=job?onLanguageChange(sync):null;
 sync();
 return {
  active:()=>active,flashing:side=>flash.has(side),sync,mode,landmarks,armed:nextPoint,
  rebind:()=>{pointers.cancelGesture();notice=null;log.textContent='';log.hidden=true;sync();},
  notify:(text,error=false,lines)=>{notice=text===null?null:{text,error};if(lines){log.textContent=lines.join('\n');log.hidden=!lines.length;log.scrollTop=log.scrollHeight;}sync();},
  noticeText:()=>notice?.text??'',
  rebuildState:state=>{busy=state.busy;apply.setAttribute('aria-busy',String(busy));reset.disabled=busy||!state.applied;gate();},
  unavailable:reason=>{blocked=reason;if(blocked&&active)setActive(false);gate();},
  jobDraftText:()=>jobDraft?.text()??null,
  restoreJobDraft:text=>{if(jobDraft){jobDraft.restoreDraft(text);pointers.cancelGesture();sync();}},
  syncJobTarget:()=>{if(jobDraft?.bindTarget()){pointers.cancelGesture();sync();}},
  jobEdits:()=>{if(!jobDraft)return null;const draft=jobDraft.edits();return {...draft,clear:accepted=>{draft.clear(accepted);sync();host.changed();}};},
  dispose:()=>{controls.abort();unsubscribeLanguage?.();observer.disconnect();pointers.dispose();},
 };
}

export function createChestPartBinding({root,input,el,currentPart,setPart,editor}:{
 root:Pick<Document,'getElementById'>;input:(id:string)=>HTMLInputElement;el:typeof panelNode;
 currentPart:()=>string|null;setPart:(part:string)=>void;editor:()=>ChestEditor|null;
}) {
 const chestPartDrafts=new Map<string,Record<string,{value:string;checked?:boolean}>>();
 /** Rebinding is explicit: defaults and both modes belong to the new part, while reopening the same part keeps edits. */
 return function rebindChestPart(status:RebuildStatusView,part:string):void {
  const chestFormPart=currentPart(),chestEditor=editor();
  if(chestFormPart===part)return;
  const next=chestPartFields(status,part);
  const ids=[...chestInputIds,...LANDMARKS.flatMap(({key})=>['x','y'].map(axis=>`lm-${key}-${axis}`)),'lm-alpha','lm-clearance','lm-bone_r','lm-bone_l','bust-mode'];
  if(chestFormPart)chestPartDrafts.set(chestFormPart,Object.fromEntries(ids.flatMap(id=>{const node=root.getElementById(id) as HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement|null;return node?[[id,{value:node.value,...(node instanceof HTMLInputElement?{checked:node.checked}:{})}]]:[];})));
  for(const id of ids){const node=root.getElementById(id) as HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement|null;if(!node)continue;
   if(node instanceof HTMLInputElement){node.value=node.defaultValue;node.checked=node.defaultChecked;}
   else if(node instanceof HTMLTextAreaElement)node.value=node.defaultValue;
   else node.value=[...node.options].find(option=>option.defaultSelected)?.value??node.options[0]?.value??'';
  }
  for(const [id,value] of Object.entries(next.fields)){const node=root.getElementById(id) as HTMLInputElement|HTMLSelectElement|null;if(!node)continue;if(node instanceof HTMLInputElement&&node.type==='checkbox')node.checked=value==='true';else node.value=value;}
  input('bust-mode').value=next.mode;
  const saved=chestPartDrafts.get(part);if(saved)for(const [id,field] of Object.entries(saved)){const node=root.getElementById(id) as HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement|null;if(node){node.value=field.value;if(node instanceof HTMLInputElement&&field.checked!==undefined)node.checked=field.checked;}}
  setPart(part);chestEditor?.rebind();
  const refusal=next.seed.refusals.join(' · ');chestEditor?.notify(refusal||null,!!refusal,next.seed.refusals);
  el('chest-regions').dispatchEvent(new Event('input',{bubbles:true}));
 };
}

export function bindChestForm({el,button,render,exportChest,signal}:{
 el:typeof panelNode;button:(id:string)=>HTMLButtonElement;render:()=>void;exportChest:()=>Promise<void>;signal?:AbortSignal;
}):void {
 if(signal?.aborted)return;
 const download=button('chest-export'),onExport=()=>{void exportChest();};
 download.onclick=onExport;
 for(const event of ['input','change'])el('chest-regions').addEventListener(event,render,{signal});
 signal?.addEventListener('abort',()=>{if(download.onclick===onExport)download.onclick=null;},{once:true});
}
