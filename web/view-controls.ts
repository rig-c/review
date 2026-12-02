import type {RigPlayer} from '@rig-c/play';
import type {SingleLayout} from '../src/comparison-eligibility.ts';
import type {ControlView} from '../src/control.ts';
import type {partsViewJson} from '../src/parts-view.ts';
import {setSourceAttribute,tr,t,setSourceText} from './i18n.ts';
import {sharedCommentMarkup,sharedViewToolsMarkup,rigLayerControlsMarkup} from '../src/rig-workspace-markup.ts';

/** Local inspection controls; these never write source or review state. */
export const panelNode=<T extends HTMLElement>(id:string)=>{const found=document.getElementById(id);if(!found)throw new Error(`Missing UI element: ${id}`);return found as T;};
export const panelMake=<K extends keyof HTMLElementTagNameMap>(tag:K,props:Record<string,unknown>={},...children:(Node|string)[]):HTMLElementTagNameMap[K]=>{const item=document.createElement(tag);Object.assign(item,props);item.append(...children);return item;};
export const actionButton=(
 label:string,
 click:((e?:MouseEvent)=>void)|null,
 disabled?:boolean,
)=>panelMake('button',{
 type:'button',
 textContent:label,
 ...(disabled===undefined?{}:{disabled}),
 onclick:click,
});
export const labelledControl=(
 label:Node|string,
 control:HTMLElement,
 controlFirst=false,
):HTMLLabelElement=>panelMake(
 'label',
 {},
 ...(controlFirst?[control,label]:[label,control]),
);
export type ThemePreference = 'system' | 'dark' | 'light';

export interface ViewPoint { x:number; y:number }
export function stageOrientation(width:number,height:number):'horizontal'|'vertical' {return width>=height?'horizontal':'vertical';}
export function idleAvailable(names:readonly string[],selected:string):boolean {return selected==='idle'&&names.includes('idle');}
export function initialIdleAnimation(names:readonly string[],fallback:string|null,explicit:boolean):string|null {return !explicit&&names.includes('idle')?'idle':fallback;}
/** An automatic idle-at-start checkpoint is preview context, not a manual hold. */
export function automaticIdlePreview(names:readonly string[],selected:string,checkpoint:{animation?:string;time?:number;axis?:unknown}|undefined,explicitCheckpoint:boolean):boolean {
 return idleAvailable(names,selected)&&!explicitCheckpoint&&(!checkpoint||(checkpoint.animation==='idle'&&(checkpoint.time??0)===0&&!checkpoint.axis));
}
/** Whether opening the page may start the idle preview. A restored inspection keeps its paused frame in the
 * standalone review; a job rig subject (#709) keeps idle looping, because the restored frame there is only the
 * previous visit's view, not a frame the reviewer chose for this decision. */
export function idlePreviewOnOpen(restored:boolean,hosted:boolean):boolean {return hosted||!restored;}
/** Whether a restored inspection keeps its saved camera. The standalone review restores it always; a job rig subject
 * (#709) opens at Fit, because the saved camera belongs to the previous visit's window size. A view link followed after
 * opening still restores its camera in both. */
export function bookmarkCameraKept(opening:boolean,hosted:boolean):boolean {return !(opening&&hosted);}
export function themePreference(value:unknown):ThemePreference {return value==='dark'||value==='light'?value:'system';}

/** The inspection appearance is transient; workspace Settings owns the saved browser default. */
export function bindAppearance(control:HTMLSelectElement,initial:ThemePreference='system',applyToDocument:()=>boolean=()=>true):{get:()=>ThemePreference;set:(value:ThemePreference)=>void;dispose:()=>void} {
 let current=themePreference(initial);
 const system=matchMedia('(prefers-color-scheme: light)');
 const render=()=>{if(applyToDocument())document.documentElement.dataset.theme=current==='system'?(system.matches?'light':'dark'):current;control.value=current;};
 const set=(value:ThemePreference)=>{current=themePreference(value);render();};
 const change=()=>set(themePreference(control.value));control.addEventListener('change',change);system.addEventListener('change',render);render();
 return {get:()=>current,set,dispose:()=>{control.removeEventListener('change',change);system.removeEventListener('change',render);}};
}
export function syncStageLayout(area:Pick<HTMLElement,'clientWidth'|'clientHeight'|'dataset'>):boolean {const next=stageOrientation(area.clientWidth,area.clientHeight);if(area.dataset.orientation===next)return false;area.dataset.orientation=next;return true;}
export function bindStageLayout(area:HTMLElement,changed:()=>void):()=>void {
 const render=()=>{if(area.isConnected!==false&&syncStageLayout(area))changed();};
 const contextMenu=(event:Event)=>{if(!(event.target instanceof Element&&event.target.closest('.stage-comment-composer,input,textarea,select,[contenteditable]:not([contenteditable="false"])')))event.preventDefault();};
 const observer=new ResizeObserver(render);observer.observe(area);area.addEventListener?.('contextmenu',contextMenu);render();return ()=>{observer.disconnect();area.removeEventListener?.('contextmenu',contextMenu);};
}
/** Single-key layer toggles. Free of Space (pan), Enter (frame entry), arrows/Home/End (tabs, separators, part list). */
export const layerShortcuts=Object.freeze([
 Object.freeze({key:'i',id:'layer-images',label:'Images'}),
 Object.freeze({key:'m',id:'layer-mesh',label:'Mesh edges'}),
 Object.freeze({key:'b',id:'layer-bones',label:'Bone points'}),
] as const);
/** Mount the canonical rig layer markup; job hosts retain their translation and state binding. */
export function createRigLayerControls(options:{jobText?:boolean;translate?:(key:string)=>string}={}):HTMLFieldSetElement {
 const host=document.createElement('div');host.innerHTML=rigLayerControlsMarkup;
 const fieldset=host.querySelector<HTMLFieldSetElement>('#layer-controls')!;
 for(const element of fieldset.querySelectorAll<HTMLElement>('legend,span')){
  const key=element.textContent??'';
  if(options.jobText)element.dataset.jobText=key;
  if(options.translate)element.textContent=options.translate(key);
 }
 return fieldset;
}
const nonTextInputs=new Set(['checkbox','radio','button','submit','reset','range','color','file','image']);
/** A focused text field, textarea, select or contenteditable keeps its keys. */
export function textEntryFocused(target:unknown):boolean {
 const node=target as {closest?:(selector:string)=>unknown;isContentEditable?:boolean}|null;if(!node||typeof node.closest!=='function')return false;
 if(node.isContentEditable||node.closest('textarea,select,[contenteditable]:not([contenteditable="false"])'))return true;
 const input=node.closest('input') as {type?:string}|null;return !!input&&!nonTextInputs.has(String(input.type??'text').toLowerCase());
}
interface ShortcutInput {disabled:boolean;click():void}
/** `I`/`M`/`B` click the actual checkbox, so its change handler, checked state and draft input stay the only state. */
export function bindLayerShortcuts(root:Pick<Document,'addEventListener'|'removeEventListener'>&{getElementById(id:string):unknown}):()=>void {
 const keyDown=(event:Event)=>{
  const e=event as KeyboardEvent;if(e.defaultPrevented||e.repeat||e.ctrlKey||e.metaKey||e.altKey||typeof e.key!=='string'||textEntryFocused(e.target))return;
  const shortcut=layerShortcuts.find(item=>item.key===e.key.toLowerCase());if(!shortcut)return;
  const input=root.getElementById(shortcut.id) as ShortcutInput|null;if(!input||input.disabled)return;
  e.preventDefault();input.click();
 };
 root.addEventListener('keydown',keyDown);return ()=>root.removeEventListener('keydown',keyDown);
}
/** Disabled toggles name their reason as a tooltip; enabled ones name their key. */
export function describeLayerToggles(root:{getElementById(id:string):unknown},reason:string):void {
 for(const item of layerShortcuts){
  const input=root.getElementById(item.id) as (ShortcutInput&{closest(selector:string):{title:string}|null})|null;const label=input?.closest('label');
  if(input&&label)label.title=input.disabled?reason:`${item.label} · key ${item.key.toUpperCase()}`;
 }
}

/** Finite composition: target rig; compare/Parts/job compatibility expires at steps 3/2/5. */
export interface ViewSwitchMode {
 id:string;labelKey:string;pressed:boolean;hidden?:boolean;
 /** Producer text kept verbatim after the localized label. */
 labelSuffix?:string;
 /** Localized explanation shown on the disabled choice. */
 disabledReason?:string;
}
export interface ViewSwitchGroup {modes:readonly ViewSwitchMode[];hidden?:boolean;keepSummary?:boolean}
export interface ViewSwitchConfig {
 groups:readonly ViewSwitchGroup[];
 currentMode:string;
 /** Reserve the widest localized label among the modes that can name the summary. */
 reserveSummaryWidth?:boolean;
 disabled?:boolean;
 onChange?:(id:string)=>void;
}
/** The existing rig menu's single definition; layout ids and visible labels remain unchanged. */
export function inspectionViewSwitch(onChange?:((id:string)=>void),partsSetup=false,previousBuild=false):ViewSwitchConfig {
 return {currentMode:'compare',onChange,groups:[{modes:[
  {id:'compare',labelKey:'Side by side',pressed:true},
  ...(previousBuild?[{id:'previous-version',labelKey:'Previous version',pressed:false}]:[]),
  {id:'reference',labelKey:'Reference',pressed:false},
  {id:'rig',labelKey:'Rig',pressed:false},
  ...(partsSetup?[{id:'difference',labelKey:'Difference',pressed:false}]:[]),
 ]}]};
}
export type ViewControlsOptions = {layout:'rigStep1';viewSwitch:ViewSwitchConfig};
/** One creation site for each common control; hosts retain adjacent tools and camera/event binding. */
export function createViewControls(options:ViewControlsOptions) {
 const zoomIn=actionButton(t('Zoom in'),null);zoomIn.id='zoom-in';
 const zoomOut=actionButton(t('Zoom out'),null);zoomOut.id='zoom-out';
 const fit=actionButton(t('Fit'),null);fit.id='fit';
 const value=panelMake('output',{id:'zoom-value',textContent:'100%'});
 const sync=panelMake('input',{id:'camera-sync',type:'checkbox',checked:true});
 const syncLabel=labelledControl(t('Sync cameras'),sync,true);
 syncLabel.className='camera-sync';zoomIn.setAttribute('aria-label',t('Zoom in'));zoomOut.setAttribute('aria-label',t('Zoom out'));
 const zoomButtons=[zoomIn,zoomOut,fit];
 const zoomGroup=panelMake('div',{className:'zoom-controls'});
 const nativeOne=actionButton(t('1:1'),null);nativeOne.id='native-one';
 let viewSwitch:HTMLDetailsElement|null=null,viewLabel:HTMLSpanElement|null=null;
 const modes=new Map<string,{mode:ViewSwitchMode;button:HTMLButtonElement;group:readonly ViewSwitchMode[]}>();
 /** A null effective mode clears pressed states but may still name the requested mode. */
 const setMode=(id:string|null,summaryId:string|null=id)=>{
  const selected=id===null?undefined:modes.get(id),summary=summaryId===null?undefined:modes.get(summaryId);
  if(id!==null&&!selected)return;
  for(const item of modes.values())if(id===null||item.group===selected?.group)item.button.setAttribute('aria-pressed',String(item===selected));
  if(viewLabel&&summary)setSourceText(viewLabel,t(summary.mode.labelKey));
 };
 const setDisabled=(id:string,reason:string|null)=>{
  const item=modes.get(id);if(!item)return;
  item.button.disabled=!!reason;item.button.title=reason??'';
  if(reason)item.button.setAttribute('aria-description',reason);else item.button.removeAttribute('aria-description');
 };
 let config=options.viewSwitch;
 let menuPlacement:ResizeObserver|null=null;
 const stopMenuPlacement=()=>{menuPlacement?.disconnect();menuPlacement=null;};
 const configure=(next:ViewSwitchConfig)=>{
  config=next;modes.clear();stopMenuPlacement();
  for(const item of viewSwitch!.querySelectorAll?.('button')??[])(item as HTMLButtonElement).onclick=null;
  if(viewSwitch!.children.length)viewSwitch!.replaceChildren();
  viewSwitch!.open=false;
  const groups=next.groups.filter(group=>!group.hidden)
   .map(group=>({...group,modes:group.modes.filter(mode=>!mode.hidden)})).filter(group=>group.modes.length);
  const current=groups.flatMap(group=>group.modes).find(mode=>mode.id===next.currentMode);
  const label=viewLabel=panelMake('span',{id:'view-menu-label',textContent:current?t(current.labelKey):''});
  let summaryLabel=label;
  if(next.reserveSummaryWidth){
   summaryLabel=panelMake('span',{className:'view-menu-label-size'},label);
   for(const group of groups)if(!group.keepSummary)for(const mode of group.modes){
    const sample=panelMake('span',{textContent:t(mode.labelKey)});
    sample.setAttribute('aria-hidden','true');summaryLabel.append(sample);
   }
  }
  const summary=panelMake('summary',{},t('View switch')+' ',summaryLabel);summary.setAttribute('aria-label',t('View layout'));
  if(next.disabled){
   summary.tabIndex=-1;
   viewSwitch!.setAttribute('aria-disabled','true');summary.setAttribute('aria-disabled','true');
   summary.onclick=event=>event.preventDefault();
   summary.onkeydown=event=>{if(event.key==='Enter'||event.key===' ')event.preventDefault();};
   viewSwitch!.ontoggle=()=>{if(viewSwitch!.open)viewSwitch!.open=false;};
  }else{
   viewSwitch!.removeAttribute('aria-disabled');
   viewSwitch!.ontoggle=()=>{
    stopMenuPlacement();
    const toolbar=viewSwitch!.closest('.workspace-main-toolbar');
    if(!viewSwitch!.open||!toolbar)return;
    const align=()=>{
     if(!toolbar.isConnected||!viewSwitch!.open){stopMenuPlacement();return;}
     const {left,right}=toolbar.getBoundingClientRect(),button=summary.getBoundingClientRect();
     const width=list.getBoundingClientRect().width;
     list.classList.toggle('view-menu-list-start',button.right-width<left&&button.left+width<=right);
    };
    align();
    menuPlacement=new ResizeObserver(align);
    for(const node of [toolbar,summary,list])menuPlacement.observe(node);
   };
  }
  const list=panelMake('div',{className:'view-menu-list'});list.setAttribute('role','group');list.setAttribute('aria-label',t('View'));
  for(const [index,{modes:group,keepSummary}] of groups.entries()){
   if(index)list.append(panelMake('hr',{role:'separator'}));
   for(const mode of group){
    const button=actionButton(t(mode.labelKey),()=>{
     if(next.disabled||button.disabled)return;
     setMode(mode.id,keepSummary?null:mode.id);viewSwitch!.open=false;next.onChange?.(mode.id);
    });
    if(mode.labelSuffix!==undefined){
     const suffix=panelMake('span',{},' · '+mode.labelSuffix);suffix.setAttribute('translate','no');button.append(suffix);
    }
    button.dataset.view=mode.id;button.setAttribute('aria-pressed',String(mode.pressed));
    modes.set(mode.id,{mode,button,group});
    if(mode.disabledReason)setDisabled(mode.id,mode.disabledReason);
    list.append(button);
   }
  }
  viewSwitch!.append(summary,list);
 };
 const replaceViewSwitch=(next:ViewSwitchConfig)=>{
  if(!viewSwitch||!config)return ()=>{};
  const previous=config;configure(next);let active=true;
  return ()=>{if(!active)return;active=false;if(config===next)configure(previous);};
 };
 viewSwitch=panelMake('details',{id:'view-menu',className:'view-menu'});configure(options.viewSwitch);
 zoomGroup.append(...zoomButtons,nativeOne,viewSwitch,value);
 return {zoomButtons,zoomGroup,syncLabel,value,nativeOne,viewSwitch,get viewModeIds(){return [...modes.keys()];},setMode,setDisabled,replaceViewSwitch};
}

export function panSpaceHeld():boolean {return panSpace;}
// Nested or separately disposed pan binders must not restore another binder's override.
const panVideoOverrides=new WeakMap<HTMLVideoElement,{owners:number;value:string;priority:string}>();
let panSpace=false;
const panSpaceOwners=new Set<object>();
/**
 * A drag that also carries the rig (#331): once the press has travelled more than `threshold` px from where it went down
 * (the click/drag line, the same one a stage click reads), each move is handed to `move` as well as panned. The first
 * delivery is the whole travel since the press, so nothing panned below the threshold is lost; a press that started
 * with Space held is a pan only, and a press that never passes the threshold is a click and carries nothing.
 */
export interface PanCarry {threshold:number;move:(dx:number,dy:number)=>void}
export function bindPan(viewport:HTMLElement,move:(dx:number,dy:number)=>void,enabled:(panOnly?:boolean)=>boolean=()=>true,carry?:PanCarry,pinch?:(factor:number,at:ViewPoint,delta:ViewPoint)=>void):()=>void {
 let pointer:number|null=null,x=0,y=0,space=false,press:{x:number;y:number;far:boolean}|null=null;
 const owner={};
 const touches=new Map<number,ViewPoint>();let pinching=false;const pair=()=>{const [a,b]=[...touches.values()];return a&&b?{distance:Math.hypot(a.x-b.x,a.y-b.y),center:{x:(a.x+b.x)/2,y:(a.y+b.y)/2}}:null;};
 const videos=new Set<HTMLVideoElement>();
 const releaseVideo=(video:HTMLVideoElement)=>{
  const previous=panVideoOverrides.get(video);if(!previous)return;
  if(--previous.owners===0){if(previous.value)video.style.setProperty('pointer-events',previous.value,previous.priority);else video.style.removeProperty('pointer-events');panVideoOverrides.delete(video);}
 };
 const syncVideos=()=>{
  const current=new Set(viewport.querySelectorAll<HTMLVideoElement>('video[controls]'));
  for(const video of videos)if(!current.has(video)){releaseVideo(video);videos.delete(video);}
  for(const video of current)if(!videos.has(video)){
   const previous=panVideoOverrides.get(video);
   if(previous)previous.owners++;else{panVideoOverrides.set(video,{owners:1,value:video.style.getPropertyValue('pointer-events'),priority:video.style.getPropertyPriority('pointer-events')});video.style.setProperty('pointer-events','none','important');}
   videos.add(video);
  }
 };
 const observer=new MutationObserver(()=>{if(space)syncVideos();});
 const releaseSpace=()=>{space=false;panSpaceOwners.delete(owner);panSpace=panSpaceOwners.size>0;observer.disconnect();for(const video of videos)releaseVideo(video);videos.clear();};
 const releasePointer=()=>{const id=pointer;pointer=null;press=null;delete viewport.dataset.panning;if(id!==null&&viewport.hasPointerCapture(id))viewport.releasePointerCapture(id);};
 const keyDown=(event:KeyboardEvent)=>{if(event.code==='Space'&&enabled(true)&&!(event.target instanceof Element&&event.target.closest('input,textarea,select,button'))){
  if(!space){space=true;panSpaceOwners.add(owner);panSpace=true;syncVideos();observer.observe(viewport,{childList:true,subtree:true,attributes:true,attributeFilter:['controls']});}event.preventDefault();
 }};
 const keyUp=(event:KeyboardEvent)=>{if(event.code==='Space')releaseSpace();};const blur=()=>{for(const id of touches.keys())if(viewport.hasPointerCapture(id))viewport.releasePointerCapture(id);touches.clear();pinching=false;releaseSpace();releasePointer();};
 const start=(event:PointerEvent)=>{if(enabled(false)&&pinch&&event.pointerType==='touch'&&!(event.target as Element)?.closest?.('button,input,select,textarea,a,[data-viewport-action]')){touches.set(event.pointerId,{x:event.clientX,y:event.clientY});if(touches.size===2){pointer=null;press=null;delete viewport.dataset.panning;pinching=true;viewport.setPointerCapture(event.pointerId);event.preventDefault();return;}}const right=event.button===2,panOnly=space||panSpace||right;if(!enabled(panOnly)||!event.isPrimary||event.button!==0&&!right)return;const target=event.target,onPin=panOnly&&target instanceof Element&&!!target.closest('.stage-comment-pin,[data-comment-handle]');if(target instanceof Element&&(!onPin&&target.closest('button,input,select,textarea,a,[data-viewport-action],.stage-comment-composer')||target.closest('video[controls]')&&!panOnly))return;pointer=event.pointerId;x=event.clientX;y=event.clientY;press=carry&&!panOnly?{x,y,far:false}:null;viewport.setPointerCapture(pointer);viewport.dataset.panning='true';event.preventDefault();};
 const drag=(event:PointerEvent)=>{
  if(touches.has(event.pointerId)){const before=pair();touches.set(event.pointerId,{x:event.clientX,y:event.clientY});const after=pair();if(pinching){if(enabled(false)&&before&&after&&before.distance>0&&after.distance>0){const r=viewport.getBoundingClientRect();pinch?.(after.distance/before.distance,{x:before.center.x-r.left,y:before.center.y-r.top},{x:after.center.x-before.center.x,y:after.center.y-before.center.y});}event.preventDefault();return;}}
  if(event.pointerId!==pointer)return;const dx=event.clientX-x,dy=event.clientY-y;x=event.clientX;y=event.clientY;move(dx,dy);event.preventDefault();
  if(!press||!carry)return;
  if(press.far)carry.move(dx,dy);
  else if(Math.hypot(x-press.x,y-press.y)>carry.threshold){press.far=true;carry.move(x-press.x,y-press.y);}
 };
 const end=(event:PointerEvent)=>{touches.delete(event.pointerId);if(event.pointerType==='touch'&&viewport.hasPointerCapture(event.pointerId))viewport.releasePointerCapture(event.pointerId);if(touches.size===0)pinching=false;if(event.pointerId===pointer)releasePointer();};
 const native=(event:DragEvent)=>event.preventDefault();
 const contextMenu=(event:Event)=>{if(!(event.target instanceof Element&&event.target.closest('.stage-comment-composer,input,textarea,select,[contenteditable]:not([contenteditable="false"])')))event.preventDefault();};
 window.addEventListener('blur',blur);document.addEventListener('keydown',keyDown,true);window.addEventListener('keyup',keyUp,true);viewport.addEventListener('pointerdown',start);viewport.addEventListener('pointermove',drag);viewport.addEventListener('pointerup',end);viewport.addEventListener('pointercancel',end);viewport.addEventListener('lostpointercapture',end);viewport.addEventListener('dragstart',native);viewport.addEventListener('contextmenu',contextMenu);
 return ()=>{blur();window.removeEventListener('blur',blur);document.removeEventListener('keydown',keyDown,true);window.removeEventListener('keyup',keyUp,true);viewport.removeEventListener('pointerdown',start);viewport.removeEventListener('pointermove',drag);viewport.removeEventListener('pointerup',end);viewport.removeEventListener('pointercancel',end);viewport.removeEventListener('lostpointercapture',end);viewport.removeEventListener('dragstart',native);viewport.removeEventListener('contextmenu',contextMenu);};
}

/** A discovered row; the block adapter supplies nodes, never another activation implementation. */
export interface InspectorTabItem {
 id:string;button:HTMLButtonElement;panels:HTMLElement[];attribute:'aria-selected'|'aria-pressed';included?:HTMLElement[];
}
export interface InspectorTabRow {
 tabs:InspectorTabItem[];panels:HTMLElement[];modes?:{button:HTMLButtonElement;id:string}[];
 /** Inner rows delegate bubbling events and keep per-block offsets; outer selectors retain onclick timing. */
 root?:HTMLElement;scrollRoot?:HTMLElement;initialize?:boolean;
 /** Explicit activation reveals an existing host panel, including an already-selected tab; restore never calls it. */
 reveal?:(id:string)=>void;
 /** Asynchronous hosts commit selection themselves. Arrow keys move focus only. */
 activateRequest?:(id:string)=>void;
}
export interface InspectorTabs {select(id:string):void;restore(id:string):void;state():string|undefined;dispose():void}
/** beforeChange runs while the old panel is visible; changed runs after the new one is shown.
 * Omitted row discovers the existing outer selectors. Restore changes selection without user hooks or scrolling. */
export function bindInspectorTabs(changed:()=>void,beforeChange:()=>void=()=>{},row?:InspectorTabRow):InspectorTabs {
 const scoped=!!row;
 if(!row){
  const buttons=[...document.querySelectorAll<HTMLButtonElement>('[data-inspector]')],panels=[...document.querySelectorAll<HTMLElement>('[data-inspector-panel]')];
  row={tabs:buttons.map(button=>({id:button.dataset.inspector!,button,panels:panels.filter(panel=>panel.dataset.inspectorPanel===button.dataset.inspector),attribute:button.dataset.mode!==undefined?'aria-pressed':'aria-selected'})),panels,
   modes:[...document.querySelectorAll<HTMLButtonElement>('[data-mode]')].filter(button=>!buttons.includes(button)).map(button=>({button,id:button.dataset.mode!}))};
 }
 const {tabs,panels,modes=[],root,scrollRoot}=row,disposers:(()=>void)[]=[],scrolls=new Map<string,number>();
 let active=tabs.find(tab=>tab.button.getAttribute?.(tab.attribute)==='true'),disposed=false;
 const reflect=()=>{const selected=tabs.find(tab=>tab.button.getAttribute?.(tab.attribute)==='true')?.id;for(const mode of modes)mode.button.setAttribute('aria-pressed',String(mode.id===selected));};
 const render=(target:InspectorTabItem)=>{
  for(const tab of tabs){
   const on=tab===target,value=String(on);
   if(!scoped||tab.button.getAttribute(tab.attribute)!==value)tab.button.setAttribute(tab.attribute,value);
   if(tab.attribute==='aria-selected'&&(!scoped||tab.button.tabIndex!==(on?0:-1)))tab.button.tabIndex=on?0:-1;
   if(scoped)for(const panel of tab.panels)if(panel.hidden===on)panel.hidden=!on;
   for(const node of tab.included??[])if(node.hasAttribute('data-block-hidden')===on)node.toggleAttribute('data-block-hidden',!on);
  }
  if(!scoped)for(const panel of panels)panel.hidden=!target.panels.includes(panel);
  reflect();
 };
 const activate=(id:string,user:boolean)=>{
  if(disposed)return;const target=tabs.find(tab=>tab.id===id);if(!target)return;
  if(scoped&&active===target){if(user)row.reveal?.(id);return;}
  const previous=active;
  if(user){beforeChange();if(scrollRoot&&previous)scrolls.set(previous.id,scrollRoot.scrollTop);}
  render(target);
  if(user&&scrollRoot&&previous){const next=scrolls.get(id)??0;if(scrollRoot.scrollTop!==next)scrollRoot.scrollTop=next;}
  active=target;
  // Inner restoration has always notified draft persistence, but never swaps scroll offsets.
  if(user||scoped&&previous)changed();
  if(user)row.reveal?.(id);
 };
 const key=(tab:InspectorTabItem,event:KeyboardEvent)=>{
  if(tab.attribute==='aria-pressed')return;const visible=tabs.filter(item=>!item.button.hidden),index=visible.indexOf(tab);if(index<0)return;
  const next=event.key==='ArrowRight'?(index+1)%visible.length:event.key==='ArrowLeft'?(index+visible.length-1)%visible.length:event.key==='Home'?0:event.key==='End'?visible.length-1:null;
  if(next===null)return;event.preventDefault();const target=visible[next];if(!target)return;
  if(row.activateRequest){target.button.focus({preventScroll:true});return;}
  if(row.reveal)target.button.focus();activate(target.id,true);if(!row.reveal)target.button.focus();
 };
 const request=(tab:InspectorTabItem)=>{if(row.activateRequest){tab.button.focus({preventScroll:true});row.activateRequest(tab.id);}else activate(tab.id,true);};
 if(root){
  const selector=row.activateRequest?'button':'button[data-block-target]';
  const tabOf=(event:Event)=>{const button=(event.target as Element|null)?.closest?.(selector);return tabs.find(tab=>tab.button===button);};
  const click=(event:Event)=>{const tab=tabOf(event);if(tab)request(tab);};
  const keydown=(event:KeyboardEvent)=>{const tab=tabOf(event);if(tab)key(tab,event);};
  root.addEventListener('click',click);root.addEventListener('keydown',keydown);
  disposers.push(()=>{root.removeEventListener('click',click);root.removeEventListener('keydown',keydown);});
 }else{
  for(const tab of tabs){
   const click=()=>request(tab),keydown=(event:KeyboardEvent)=>key(tab,event);
   tab.button.onclick=click;if(tab.attribute==='aria-selected')tab.button.onkeydown=keydown;
   disposers.push(()=>{if(tab.button.onclick===click)tab.button.onclick=null;if(tab.button.onkeydown===keydown)tab.button.onkeydown=null;});
  }
 }
 for(const mode of modes){const click=()=>activate(mode.id,true);mode.button.onclick=click;disposers.push(()=>{if(mode.button.onclick===click)mode.button.onclick=null;});}
 if(row.initialize){active??=tabs[0];if(active)render(active);}else reflect();
 return {select:id=>activate(id,true),restore:id=>activate(id,false),state:()=>active?.id,dispose(){disposed=true;for(const dispose of disposers)dispose();scrolls.clear();}};
}

type CameraTarget=NonNullable<ControlView['activeCamera']>;
type PartsControlSubject=Pick<ReturnType<typeof partsViewJson>,'items'|'painting'|'previousDraft'>;

/** The capabilities used by the view controls, independent of the mounted screen. */
export interface StageControlContext {
 readonly applyAxis:() => void;
 readonly chooseAxis:() => void;
 readonly controls:Pick<ReturnType<typeof createViewControls>,'setDisabled'>;
 readonly drawPlayer:(player:RigPlayer) => void;
 readonly drawRig:(draw:() => void) => void;
 readonly el:<T extends HTMLElement = HTMLElement>(id:string) => T;
 readonly errorText:(error:unknown) => string;
 readonly fitCamera:() => void;
 readonly input:(id:string) => HTMLInputElement;
 readonly isActive:() => boolean;
 lastPoseFrame:number;
 readonly layers:{images:boolean;mesh:boolean};
 readonly message:(value:string,error?:boolean) => void;
 readonly onScreenLanguage:(refresh:() => void) => () => void;
 readonly option:(value:string,label:string) => HTMLOptionElement;
 readonly partsOnly:boolean;
 readonly partsSubject:{
  redraw():void;
  paintingDifferenceAvailable():boolean;
  setComparison(mode:'difference'|'overlay'|'part',operand?:'previous-draft'|'painting'):Promise<boolean>;
  opacity(value:number):void;
  differenceAvailable():boolean;
 }|null;
 readonly player:RigPlayer|null;
 readonly renderLayout:() => void;
 readonly renderSequenceFrame:() => void;
 readonly screenDom:Pick<Document,'getElementById'|'querySelectorAll'>;
 readonly select:(id:string) => HTMLSelectElement;
 selectedPerson:string;
 readonly selectedSceneCamera:() => object|null;
 readonly shortcutDom:Pick<Document,'getElementById'|'addEventListener'|'removeEventListener'>;
 readonly showInspector:(name:string) => void;
 readonly showReference:(id:string) => Promise<void>;
 readonly text:(id:string,value:string) => void;
 readonly unitScaleMessage:(target:CameraTarget) => void;
 view:SingleLayout;
 readonly viewDisposers:(() => void)[];
 readonly viewport:{
  bindControls(onUnitScale:(target:CameraTarget) => void):() => void;
  bindNavigation(carryRig:undefined,enabled:() => boolean):() => void;
  observeResize():Pick<ResizeObserver,'disconnect'>;
 };
}

export function bindRigReferenceControls(stage:StageControlContext):void {
  const angleTool = stage.el<HTMLButtonElement>('motion-tools').querySelector<HTMLButtonElement>('[data-proposal="angle"]')!;
  angleTool.onclick = () => { if (!stage.input('axis-value').disabled) { stage.showInspector('playback'); stage.chooseAxis(); } };
  stage.select('reference-select').onchange = () => { void stage.showReference(stage.select('reference-select').value); };
  stage.select('person-select').onchange = () => { stage.selectedPerson = stage.select('person-select').value; stage.lastPoseFrame = -1; stage.renderSequenceFrame(); };
}

export function bindRigSubjectControls(stage:StageControlContext,failedRendererLabel:() => string):void {
  stage.select('part-set').onchange = () => { try { if(!stage.player)return;stage.player.setSet(stage.select('part-set').value || null);stage.drawRig(()=>stage.drawPlayer(stage.player!));stage.fitCamera(); } catch (error) {stage.text('renderer-state',failedRendererLabel()); stage.message(stage.errorText(error), true); } };
  stage.select('axis-select').onchange = stage.chooseAxis; stage.input('axis-value').oninput = stage.applyAxis;
  stage.viewDisposers.push(stage.viewport.bindControls(stage.unitScaleMessage));
}

export function bindPartsViewControls(stage:StageControlContext, subject:PartsControlSubject, unavailable:string, secondaryToolbar:HTMLElement) {
 for(const tool of stage.screenDom.querySelectorAll<HTMLButtonElement>('[data-workspace-view-tools] button')){tool.hidden=false;tool.disabled=true;setSourceAttribute(tool,'title',unavailable);}
 stage.input('layer-images').disabled=false;stage.input('layer-mesh').disabled=!subject.items.some(item=>item.mesh);stage.input('layer-bones').disabled=true;
 describeLayerToggles(stage.screenDom,unavailable);
 for(const [id,key]of [['layer-images','images'],['layer-mesh','mesh']]as const)stage.input(id).onchange=()=>{stage.layers[key]=stage.input(id).checked;stage.partsSubject?.redraw();};
 const overlay=panelMake('input',{id:'parts-overlay',type:'checkbox',disabled:!subject.painting}),opacity=panelMake('input',{id:'parts-opacity',type:'range',min:'0',max:'1',step:'0.001',value:'0.5',disabled:!subject.painting});
 const overlayLabel=panelMake('label',{},overlay,tr('Overlay')),opacityLabel=panelMake('label',{},tr('Part opacity'),opacity);
 if(!subject.painting)for(const node of [overlayLabel,opacityLabel])setSourceAttribute(node,'title','PARTS_REFERENCE_UNAVAILABLE: supply --painting to compare the original painting');
 secondaryToolbar.append(overlayLabel,opacityLabel);
 const previousDraft=subject.previousDraft;
 if(previousDraft){
  const paintingOption=stage.option('painting',''),previousOption=stage.option('previous-draft','');
  paintingOption.disabled=!stage.partsSubject!.paintingDifferenceAvailable();
  previousOption.title=`${previousDraft.id} · ${previousDraft.revision}`;
  const operand=panelMake('select',{id:'parts-difference-operand',translate:false},paintingOption,previousOption);
  const label=panelMake('label',{id:'parts-difference-operand-label',hidden:true},tr('Compare with'),operand);
  const localizeOptions=()=>{
   paintingOption.textContent=t('Original painting');
   previousOption.textContent=t('Previous draft · {0}',[previousDraft.id]);
  };
  localizeOptions();stage.viewDisposers.push(stage.onScreenLanguage(localizeOptions));
  operand.onchange=()=>{
   const bound=stage.partsSubject;
   if(!bound||label.hidden)return;
   void bound.setComparison('difference',operand.value==='previous-draft'?'previous-draft':'painting')
    .then(drawn=>{if(!drawn&&stage.partsSubject===bound)stage.renderLayout();});
  };
  secondaryToolbar.append(label);
 }
 overlay.onchange=()=>{stage.partsSubject?.setComparison(overlay.checked?'overlay':'part');if(overlay.checked){stage.view='rig';stage.renderLayout();}};
 opacity.oninput=()=>stage.partsSubject?.opacity(Number(opacity.value));
 stage.controls.setDisabled('difference',stage.partsSubject!.differenceAvailable()?null:tr('PARTS_DIFFERENCE_UNAVAILABLE: missing painting_in_rig declaration or painting_in_rig.json sidecar and its bound operand.'));
 const reference=stage.select('reference-select');reference.replaceChildren(stage.option('',subject.painting?'Original painting':'No references supplied'));reference.disabled=true;
 stage.el('package-context').removeAttribute('open');stage.el('reference-empty').hidden=!!subject.painting;stage.el('rig-overlay').hidden=true;
 return {overlay,opacity};
}

export function bindPartsNavigation(stage:StageControlContext):void {
 stage.viewDisposers.push(stage.viewport.bindControls(stage.unitScaleMessage),stage.viewport.bindNavigation(undefined,()=>stage.isActive()&&!stage.el('stage-layout').getAttribute('aria-busy')?.includes('true')),bindLayerShortcuts(stage.shortcutDom));
 const resize=stage.viewport.observeResize();stage.viewDisposers.push(()=>resize.disconnect());
}

export function unitScaleMessage(stage:StageControlContext, target:CameraTarget):void {stage.message(stage.partsOnly||target==='rig'&&stage.selectedSceneCamera()?'1:1':target!=='reference'?'1:1 · one CSS pixel per model coordinate unit.':'1:1 · one CSS pixel per reference grid unit.');}

export function mountRigViewControls(app:HTMLElement, paired:boolean, button:(id:string)=>HTMLButtonElement,
 chooseInspectionView:(id:string)=>Promise<void>, beforeSubjectAction:()=>void) {
 app.querySelector<HTMLElement>('[data-workspace-comment]')!.innerHTML=sharedCommentMarkup;
 app.querySelector<HTMLElement>('[data-workspace-layers]')!.append(createRigLayerControls());
 app.querySelector<HTMLElement>('[data-workspace-view-tools]')!.innerHTML=sharedViewToolsMarkup;
 const controls=createViewControls({layout:'rigStep1',viewSwitch:paired
  ?{currentMode:'compare',groups:[{modes:[{id:'compare',labelKey:'Side by side',pressed:true}]}]}
  :inspectionViewSwitch(chooseInspectionView,true)});
 const cameraControls=app.querySelector<HTMLElement>('[data-workspace-camera]')!;
 cameraControls.append(controls.syncLabel,controls.zoomGroup!);
 const play=button('play');
 cameraControls.insertBefore(play,controls.zoomGroup!);play.hidden=true;
 const primaryToolbar=app.querySelector<HTMLElement>('.viewbar')!;
 primaryToolbar.classList.add('workspace-main-toolbar');
 const secondaryToolbar=document.createElement('div');
 secondaryToolbar.className='workspace-secondary-toolbar';
 secondaryToolbar.append(app.querySelector<HTMLElement>('[data-workspace-layers]')!,app.querySelector<HTMLElement>('[data-workspace-view-tools]')!);
 primaryToolbar.after(secondaryToolbar);
 for(const event of ['click','change'])secondaryToolbar.addEventListener(event,beforeSubjectAction,true);
 return {controls,primaryToolbar,secondaryToolbar};
}

export function describeNativeScale(button:HTMLButtonElement):void {
 button.title=tr('One CSS pixel per current pane coordinate unit; synchronized panes retain relative zoom.');
}
