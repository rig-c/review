/** Editor-bar constants, status text and DOM event bindings for the chest editor. */
import {CHEST_CIRCLE_LIMITS,type CropWorldMapping} from '../src/chest-regions.ts';
import type {BustDerivation,BustLandmarks} from '../src/chest-landmarks.ts';
import {chestRegionRows,chestRowId,type ChestEvaluation,type ChestFieldReader} from './chest-regions-tool.ts';
import {type LandmarkKey} from './rebuild-client-landmarks.ts';
import {landmarkReadout,readLandmarks,type LandmarkRead} from './chest-editor-landmarks.ts';
import {type BustShape,type BustSide,limit,mirrorBust,resizeBust,rowCircle,rowShape} from './chest-editor-geometry.ts';
import {chestSeed,chestStatusForPart,designatedRegions,pickBustPart,pickPart,type RebuildStatusView} from './rebuild-client.ts';
import {setSourceAttribute,setSourceText,t} from './i18n.ts';
import type {panelNode} from './view-controls.ts';

export const bustSides=[{side:'r',row:0,tag:'R'},{side:'l',row:1,tag:'L'}] as const;
export const bustFields=['x','y','r','band'] as const;
export const bustInputId=(side:BustSide,field:typeof bustFields[number])=>`bust-${side}-${field}`;
export const sideRow=(side:BustSide)=>side==='r'?0:1;

/** The toggle's and Apply's own tooltips, restored when the editor becomes available again (`web/index.html`). */
const CHEST_EDIT_TITLE='Place the two chest regions on the rig: drag a centre, the core edge or the band';
/** #345: the detail block's mirror of the toggle, so its state shows where the values are edited. */
const CHEST_MARKERS_TITLE='Draw the chest regions on the rig and edit them there; the same toggle as Chest regions in the view bar';
const BUST_APPLY_TITLE='Run the installed producer (rig-parts remesh) on these regions or landmarks into a scratch build and load it here; the package is unchanged';

/** The editor-bar status: a held rebuild notice (its latest line, or the producer's refusal verbatim) wins over the drag help. */
export function editorStatus(notice:{text:string;error:boolean}|null,mapping:CropWorldMapping,mode:'circles'|'landmarks'='circles'):{text:string;error:boolean} {
 if(notice)return notice;
 if(mapping.available&&mode==='landmarks')return {text:'Click the part to place the armed landmark · drag a marker to move it · Space-drag pans',error:false};
 return mapping.available?{text:'Drag a centre to move · the right-edge handle sets r · the dashed top handle sets band · Space-drag pans',error:false}:{text:`${mapping.reason} — the values still edit and export; nothing is drawn on the stage.`,error:true};
}

export interface ChestBarControlDeps {
 bar:HTMLElement;
 toggle:HTMLButtonElement;
 markers:HTMLButtonElement|null;
 mirrorButton:HTMLButtonElement;
 downloadButton:HTMLButtonElement;
 apply:HTMLButtonElement;
 reset:HTMLButtonElement;
 modeInput:HTMLInputElement|null;
 read:ChestFieldReader;
 signal:AbortSignal;
 isJob:()=>boolean;
 hasJobDraft:()=>boolean;
 onToggle:()=>void;
 write:(row:number,circle:Partial<BustShape>)=>boolean;
 commit:(side:BustSide,next:BustShape)=>boolean;
 landmarkChanged:()=>void;
 toggleArmed:(key:LandmarkKey)=>void;
 clearArmed:()=>void;
 onJobDownload:()=>void;
 onHostDownload:()=>void;
 onApply:()=>void;
 onJobReset:()=>void;
 onHostReset:()=>void;
 message:(text:string,error?:boolean)=>void;
 sync:()=>void;
 changed:()=>void;
}

/** Attach all abort-scoped chest-editor bar control listeners. */
export function bindChestBarControls(deps:ChestBarControlDeps):void {
 const {bar,toggle,markers,mirrorButton,downloadButton,apply,reset,modeInput,read,signal,
  isJob,hasJobDraft,onToggle,write,commit,landmarkChanged,toggleArmed,clearArmed,
  onJobDownload,onHostDownload,onApply,onJobReset,onHostReset,message,sync,changed}=deps;
 const options={signal};
 toggle.addEventListener('click',onToggle,options);
 markers?.addEventListener('click',onToggle,options);
 bar.addEventListener('input',event=>{
  const target=event.target as {id?:unknown;value?:unknown}|null;
  if(!target||typeof target.id!=='string')return;
  if(target.id.startsWith('lm-')){landmarkChanged();return;}
  if(typeof target.value!=='string')return;
  const match=/^bust-([rl])-(x|y|r|band)$/.exec(target.id);if(!match)return;
  const value=Number(target.value);if(!target.value.trim()||!Number.isFinite(value))return;
  const side=match[1] as BustSide,key=({x:'cx',y:'cy',r:'r',band:'band'} as const)[match[2] as typeof bustFields[number]];
  // #315: r on an ellipse row follows the handles' rule (ay and the clip offset scale with it).
  const shape=key==='r'?rowShape(read,sideRow(side)):null;
  if(write(sideRow(side),shape?resizeBust(shape,value):{[key]:value}))changed();
 },options);
 bar.addEventListener('change',event=>{
  const target=event.target as {id?:unknown}|null;
  if(!target||typeof target.id!=='string')return;
  const match=/^bust-([rl])-/.exec(target.id);if(!match)return;
  const side=match[1] as BustSide,mine=rowShape(read,sideRow(side));
  if(mine){const r=limit(Math.round(mine.r),CHEST_CIRCLE_LIMITS.r);if(!commit(side,{...(r===mine.r?mine:resizeBust(mine,r)),band:limit(Math.round(mine.band),CHEST_CIRCLE_LIMITS.band)}))return;}
  sync();changed();
 },options);
 for(const button of bar.querySelectorAll<HTMLButtonElement>('[data-bust-mode]'))button.addEventListener('click',()=>{
  if(isJob())return;
  const nextMode=button.dataset.bustMode==='landmarks'?'landmarks':'circles';
  if(nextMode==='circles'&&!rowShape(read,0)&&!rowShape(read,1)){
   const lm=readLandmarks(read);if('derived' in lm){const [r,l]=lm.derived.regions;write(0,{cx:r.cx,cy:r.cy,r:r.r,band:r.band});write(1,{cx:l.cx,cy:l.cy,r:l.r,band:l.band});}
  }
  if(modeInput){modeInput.value=nextMode;modeInput.dispatchEvent(new Event('input',{bubbles:true}));}
  clearArmed();sync();changed();
 },options);
 for(const button of bar.querySelectorAll<HTMLButtonElement>('[data-landmark]'))button.addEventListener('click',()=>{
  toggleArmed(button.dataset.landmark as LandmarkKey);sync();changed();
 },options);
 mirrorButton.addEventListener('click',()=>{
  const right=rowCircle(read,0),leftX=Number((read(chestRowId(1,'cx'))?.value??'').trim()||NaN);
  if(!right||!Number.isFinite(leftX)){message('Mirror needs a complete R circle and an L x.',true);return;}
  write(0,right);write(1,mirrorBust(right,{cx:leftX}));sync();changed();
 },options);
 downloadButton.addEventListener('click',()=>{
  if(!isJob()){onHostDownload();return;}
  onJobDownload();
 },options);
 apply.addEventListener('click',()=>{if(!apply.disabled)onApply();},options);
 reset.addEventListener('click',()=>{
  if(!hasJobDraft()){onHostReset();return;}
  onJobReset();
 },options);
}

/** Narrow a job landmark draft readout into the full LandmarkRead union used by the status bar. */
export function resolveChestLandmarkRead(result:LandmarkRead|{spec:BustLandmarks;derived:BustDerivation|null}|null):LandmarkRead {
 if(!result)return {missing:['apex_r','apex_l','cleavage']};
 if(!('spec' in result))return result;
 const {spec,derived}=result;
 return spec.cleavage&&derived?{spec:{...spec,cleavage:spec.cleavage},derived}:{missing:['cleavage']};
}

export interface ChestGateDeps {
 isReadOnlyJob:boolean;
 hasJob:boolean;
 hasJobSpec:boolean;
 hasJobTarget:boolean;
 blocked:string|null;
 busy:boolean;
 toggle:HTMLButtonElement;
 apply:HTMLButtonElement;
 markers:HTMLButtonElement|null;
 unavailableLine:HTMLElement|null;
}
/** #342: disable chest controls with a tooltip and aria-description naming the refusal reason. */
export function gateChestEditorControls(deps:ChestGateDeps):void {
 const {isReadOnlyJob,hasJob,hasJobSpec,hasJobTarget,blocked,busy,toggle,apply,markers,unavailableLine}=deps;
 const jobReason=isReadOnlyJob?'JOB_REVIEW_READ_ONLY':hasJob&&!hasJobTarget?t(hasJobSpec?'Find slot':'job.chest.unpublished',undefined,'en'):null;
 const refusal=blocked??jobReason,hint=hasJob?t('job.chest.sendHint',undefined,'en'):null;
 for(const [button,title] of [[toggle,hint??CHEST_EDIT_TITLE],[apply,hint??BUST_APPLY_TITLE],...(markers?[[markers,hint??CHEST_MARKERS_TITLE] as const]:[])] as const){
  if(isReadOnlyJob||hasJob)setSourceAttribute(button,'title',refusal??title);else button.title=refusal??title;
  if(refusal||button===apply&&hint)setSourceAttribute(button,'aria-description',(refusal??hint)!);else button.removeAttribute('aria-description');
 }
 toggle.disabled=!!refusal;apply.disabled=busy||!!refusal||isReadOnlyJob||hasJob;if(markers)markers.disabled=!!refusal;
 if(unavailableLine){if(isReadOnlyJob||hasJob)setSourceText(unavailableLine,refusal??'');else unavailableLine.textContent=refusal??'';unavailableLine.hidden=!refusal;}
}

export interface ChestBarSyncDeps {
 root:Pick<Document,'getElementById'>;
 bar:HTMLElement;
 field:(id:string)=>HTMLInputElement|null;
 read:ChestFieldReader;
 landmarkGroups:readonly HTMLElement[];
 readout:HTMLElement;
 status:HTMLElement;
 circlesButton:HTMLButtonElement;
 downloadButton:HTMLButtonElement;
 reset:HTMLButtonElement;
 modeInput:HTMLInputElement|null;
 mode:'circles'|'landmarks';
 hasJob:boolean;
 pendingJobCount:number|null;
 hasJobTarget:boolean;
 result:LandmarkRead|{spec:BustLandmarks;derived:BustDerivation|null}|null;
 next:LandmarkKey|null;
 notice:{text:string;error:boolean}|null;
 mapping:CropWorldMapping;
}
/** Mirror current circle/landmark values, mode toggles and status text into the editor bar DOM. */
export function syncChestEditorBar(deps:ChestBarSyncDeps):void {
 const {root,bar,field,read,landmarkGroups,readout,status,circlesButton,downloadButton,reset,
  modeInput,mode,hasJob,pendingJobCount,hasJobTarget,result,next,notice,mapping}=deps;
 for(const {side,row} of bustSides){
  const circle=rowShape(read,row),values={x:read(chestRowId(row,'cx'))?.value??'',y:read(chestRowId(row,'cy'))?.value??'',r:circle?String(circle.r):'',band:read(chestRowId(row,'band'))?.value??''};
  for(const f of bustFields){const input=field(bustInputId(side,f));if(input&&document.activeElement!==input)input.value=values[f];}
  const r=field(bustInputId(side,'r'));if(r)r.placeholder=circle||!(read(chestRowId(row,'ax'))?.value??'').trim()?'':'ellipse';
 }
 for(const group of landmarkGroups)group.hidden=group.dataset.chestMode!==mode;
 for(const button of bar.querySelectorAll<HTMLButtonElement>('[data-bust-mode]'))button.setAttribute('aria-pressed',String(button.dataset.bustMode===mode));
 const display=resolveChestLandmarkRead(result);
 const shownReadout=result&&'derived' in result&&!result.derived?{text:'',error:false}:landmarkReadout(display);
 if(hasJob){setSourceText(readout,shownReadout.text);setSourceAttribute(readout,'title',shownReadout.text);}else{readout.textContent=shownReadout.text;readout.title=shownReadout.text;}
 readout.classList.toggle('error',shownReadout.error);
 for(const button of bar.querySelectorAll<HTMLButtonElement>('[data-landmark]'))button.setAttribute('aria-pressed',String(button.dataset.landmark===next));
 for(const id of ['lm-alpha','lm-clearance']){const out=root.getElementById(`${id}-value`),f=field(id);if(out&&f)out.textContent=f.value;}
 if(hasJob){
  if(modeInput)modeInput.value='landmarks';
  const summary=pendingJobCount!==null?`${t('job.chest.sendHint')} · ${t('job.chest.placed',[pendingJobCount])}`:t('job.chest.sendHint');
  status.setAttribute('translate','no');status.textContent=summary;status.title=summary;status.classList.remove('error');
  setSourceAttribute(circlesButton,'title',t('job.chest.circlesOff',undefined,'en'));
  reset.disabled=!hasJobTarget;downloadButton.disabled=!result||!('spec' in result)||!!result.derived?.refusal;
 }else{const shown=editorStatus(notice,mapping,mode);status.textContent=shown.text;status.title=shown.text;status.classList.toggle('error',shown.error);}
}

export function populateChestBones({root,select,input,option,bones,status,part}:{
 root:Pick<Document,'getElementById'>;select:(id:string)=>HTMLSelectElement;input:(id:string)=>HTMLInputElement;
 option:(value:string,label:string)=>HTMLOptionElement;bones:readonly string[]|null|undefined;
 status:RebuildStatusView|null;part:string|null;
}):void {
 const list=root.getElementById('lm-bones');if(list){list.replaceChildren();for(const name of bones??[])list.append(option(name,name));}
 const seeded=status&&part?chestSeed(chestStatusForPart(status,part)):null;
 for(const row of chestRegionRows){
  const id=chestRowId(row,'bone'),nameId=chestRowId(row,'name'),node=select(id),current=node.value,seededRow=seeded?.rows.find(r=>r.row===row);
  const rowName=input(nameId).value.trim(),seededName=(seededRow?.fields[nameId]??'').trim();
  const keep=current||(node.disabled&&rowName&&rowName===seededName?(seededRow?.fields[id]??'').trim():'');
  node.replaceChildren(option('',bones?'Select bone':'No model bones'));
  for(const name of bones??[])node.append(option(name,name));
  if(bones&&keep&&bones.includes(keep))node.value=keep;
  node.disabled=!bones;
 }
}
export function renderChestForm({input,el,text,chestMapping,evaluate}:{
 input:(id:string)=>HTMLInputElement;el:typeof panelNode;text:(id:string,value:string)=>void;
 chestMapping:CropWorldMapping;evaluate:()=>ChestEvaluation;
}):void {
 for(const id of ['chest-crop-w','chest-crop-h']){const node=input(id);node.readOnly=chestMapping.available;if(chestMapping.available)node.value=String(id==='chest-crop-w'?chestMapping.crop.w:chestMapping.crop.h);}
 text('chest-mapping',chestMapping.available?`Crop → rig world from the model: ${chestMapping.basis}.`:`${chestMapping.reason}. No overlay is drawn; enter the crop size to export.`);
 el('chest-mapping').classList.toggle('error',!chestMapping.available);
 const value=evaluate();text('chest-status',value.ok?`${value.document.mesh.value.contour.regions.map(r=>`${r.name} → ${r.bone}`).join(' · ')} · valid for export`:value.error);
 el('chest-status').classList.toggle('error',!value.ok);
}
export function chestPartForNotice(
 rebuildStatus:RebuildStatusView|null,chestEditor:{mode:()=>'circles'|'landmarks';landmarks:()=>LandmarkRead}|null,chestField:ChestFieldReader,chestFormPart:string|null,
):string|null {
 if(!rebuildStatus)return null;
 if(chestEditor?.mode()==='landmarks'){
  const read=chestEditor.landmarks();
  return 'derived' in read?pickBustPart(rebuildStatus,read.derived.regions):pickBustPart(rebuildStatus,[]);
 }
 const designated=designatedRegions(chestField,rebuildStatus?chestSeed(chestStatusForPart(rebuildStatus,chestFormPart)):null);
 return 'regions' in designated?pickPart(rebuildStatus,designated.regions):rebuildStatus.parts.length===1?rebuildStatus.parts[0]!.name:null;
}
