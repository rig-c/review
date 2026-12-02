import {frameAtTime,lastFrame as lastProducerFrame,rigPaneLabel,type transportClock} from '../src/frame-clock.ts';
import type {ReviewManifest} from '../src/manifest.ts';
import type {ReportSeeds} from '../src/report.ts';
import {formatSeconds} from './format-seconds.ts';
import {bindChestEditor} from './chest-editor.ts';
import {bindMeshEditor} from './mesh-editor.ts';
import {bindWeightsView} from './weights-view.ts';
import {bindBonesPanel} from './bones-panel.ts';
import {bindCutsPanel} from './cuts-panel.ts';
import {bindClothPanel} from './cloth-panel.ts';
import {bindPhysicsPanel} from './physics-panel.ts';
import {bindMeshPanel} from './mesh-panel.ts';
import {bindDensityStrip} from './density-strip-panel.ts';
import {bindIdlePanel} from './idle-panel.ts';
import {bindRigFieldsPanel} from './rig-fields-panel.ts';
import {bindReadingsPanel} from './readings-panel.ts';
import {bindRetargetPanel} from './retarget-panel.ts';
import {bindRequirementsPanel} from './requirements-panel.ts';
import {dropNoticeForPanel,type RebuildPanelKind} from '../src/applied-blocks.ts';
import type {RebuildStatusView} from './rebuild-client.ts';
import {bindInspectorTabs,panelMake,actionButton,type panelNode,type InspectorTabs,type InspectorTabRow} from './view-controls.ts';
import {t,tr,onLanguageChange,setSourceText,setSourceAttribute} from './i18n.ts';
import type {JobProgressV3} from '../src/job-contract.ts';
import type {JobRigMeshHost} from './job-rig-screen.ts';
/** Inspector block row: the sticky row at the top of each Inspector section (index.html `.block-row`) is a WAI-ARIA
 * tablist. Each `role=tab` button owns the `role=tabpanel` block its `aria-controls` names; selecting it shows that
 * block alone and hides the others with `hidden`, so one block is on screen at a time and nothing scrolls between them.
 * A tab may carry blocks that belong to its group (`data-block-includes`, e.g. Transport's Angle block): those keep
 * their own `hidden` for their own reasons and are hidden with the group by `data-block-hidden` instead. Arrow keys,
 * Home and End move between tabs and select as they go (the pattern Compare's Inspector tabs follow).
 * Hiding writes nothing inside a block, so a hidden block keeps whatever it held. Each block keeps its own scroll
 * offset for the session; the section's saved offset stays with the Inspector scroll memory. The active tab per
 * section is the only thing this adds to the inspection draft (its `ui` record, key `inspectorBlocks`). */
export const inspectorBlocksKey='inspectorBlocks';
export type ActiveBlocks=Record<string,string>;
type DraftUI=Record<string,string|number|null>;
const sectionName=/^[a-z][a-z0-9-]{0,31}$/,blockId=/^[a-z][a-z0-9-]{0,63}$/;
/** Parse a saved value; anything malformed restores as no selection rather than refusing the draft. */
export function parseActiveBlocks(value:unknown):ActiveBlocks {
 if(typeof value!=='string')return {};let raw:unknown;try{raw=JSON.parse(value);}catch{return {};}
 if(!raw||typeof raw!=='object'||Array.isArray(raw))return {};const result:ActiveBlocks={};
 for(const [section,id]of Object.entries(raw as Record<string,unknown>))if(sectionName.test(section)&&typeof id==='string'&&blockId.test(id))result[section]=id;
 return result;
}
/** The draft `ui` entry for the active blocks. */
export function activeBlocksUI(state:ActiveBlocks):DraftUI {return {[inspectorBlocksKey]:JSON.stringify(state)};}
/** The active blocks read back from a draft `ui` record. */
export function restoreActiveBlocksUI(ui:DraftUI):ActiveBlocks {return parseActiveBlocks(ui[inspectorBlocksKey]);}

export interface InspectorBlocksOptions {
 root?:Pick<Document,'getElementById'>;
 /** Sections carrying `data-inspector-panel`, each with a `.block-row` first child (or a child panel that has one). */
 sections:HTMLElement[];
 /** Subject capabilities hide inapplicable existing tabs before binding keyboard navigation. */
 available?:readonly string[];
 /** Called when a click or a key changes a section's active tab. */
 changed?:()=>void;
 /** The rig reuses its block rows in the heading. A `comment` button and `panel` add one programmatic Comments
  * selection; the single review page omits them because Comments live in its right communication panel (#1041). */
 bottom?:{strip:HTMLElement;comment?:HTMLButtonElement;panel?:HTMLElement};
}
export interface InspectorBlocks {state():ActiveBlocks;restore(state:ActiveBlocks):void;select(section:string,id:string):void;activate(section:string):void;register(tab:{id:string;panel:HTMLElement;label:string;position?:'first'|'last'}):()=>void;dispose():void}

interface Tab {button:HTMLButtonElement;id:string;panel:HTMLElement;included:HTMLElement[]}
const isRow=(node:Element)=>node.classList.contains('block-row');
function bindPopupMenu(id:string,items:()=>HTMLButtonElement[],cleanups:(()=>void)[],place?:(menu:HTMLElement)=>void):{button:HTMLButtonElement;menu:HTMLElement;close:(focus?:boolean)=>void} {
 const button=actionButton('⋯',null),menu=panelMake('div',{id,hidden:true}),listen=(node:HTMLElement,type:string,fn:(event:Event)=>void)=>{node.addEventListener(type,fn);cleanups.push(()=>node.removeEventListener(type,fn));};
 button.setAttribute('aria-haspopup','menu');button.setAttribute('aria-controls',id);button.setAttribute('aria-expanded','false');menu.setAttribute('role','menu');
 const close=(focus=true)=>{menu.hidden=true;button.setAttribute('aria-expanded','false');if(focus)button.focus();};
 const open=(last=false)=>{const visible=items();if(!visible.length)return;const list=visible.filter(item=>!item.disabled);menu.hidden=false;place?.(menu);button.setAttribute('aria-expanded','true');if(list.length)list[last?list.length-1:0]!.focus();else{menu.tabIndex=-1;menu.focus();}};
 listen(button,'click',()=>menu.hidden?open():close());
 listen(button,'keydown',event=>{const key=(event as KeyboardEvent).key;if(['ArrowDown','ArrowUp','Enter',' '].includes(key)){event.preventDefault();open(key==='ArrowUp');}else if(key==='Escape'){event.preventDefault();close();}});
 listen(menu,'keydown',event=>{const key=(event as KeyboardEvent).key,list=items().filter(item=>!item.disabled);if(key==='Escape'){event.preventDefault();close();}else if(['ArrowDown','ArrowUp','Home','End'].includes(key)&&list.length){event.preventDefault();const index=list.indexOf(event.target as HTMLButtonElement);list[key==='Home'?0:key==='End'?list.length-1:(index+(key==='ArrowDown'?1:list.length-1))%list.length]!.focus();}});
 listen(menu,'focusout',event=>{const target=(event as FocusEvent).relatedTarget;if(target!==button&&!menu.contains(target as Node|null))close(false);});
 return {button,menu,close};
}

export function bindInspectorBlocks(options:InspectorBlocksOptions):InspectorBlocks {
 const rows=new Map<string,InspectorTabs>(),ids=new Map<string,Set<string>>(),cleanups:(()=>void)[]=[];
 const definitions=new Map<string,{section:HTMLElement;row:HTMLElement;scrollRoot:HTMLElement;tabs:Tab[];syncOverflow:()=>void}>(),saved:ActiveBlocks={};
 const external=new Set<string>();
 let active:string|undefined;
 let disposedState:ActiveBlocks|undefined;
 const state=()=>disposedState??Object.fromEntries([...rows].map(([name,row])=>[name,row.state()!]));
 // A saved id from before #258 named the Transport block by its old id.
 const resolve=(name:string,id:string)=>id==='transport'&&!ids.get(name)?.has(id)?'motion-tools':id;
 for(const section of options.sections){
  const name=section.dataset.inspectorPanel??'';if(!name)continue;
  // In Animate the row heads the section directly and switches the whole panel body.
  const children=[...section.children],directRow=children.find(isRow) as HTMLElement|undefined;
  const scrollRoot=directRow?section:children.find(node=>[...node.children].some(isRow)) as HTMLElement|undefined;if(!scrollRoot)continue;
  const row=directRow??[...scrollRoot.children].find(isRow) as HTMLElement;
  const doc=section.ownerDocument,inside=(id:string)=>{const node=id?(options.root??doc).getElementById(id):null;return node&&scrollRoot.contains(node)?node:null;};
  const tabs:Tab[]=[];
  for(const button of row.querySelectorAll<HTMLButtonElement>('button[data-block-target]')){
   const id=button.dataset.blockTarget??'',panel=inside(id);if(!panel)continue;
   const included=(button.dataset.blockIncludes??'').split(' ').map(inside).filter((node):node is HTMLElement=>!!node);
   if(options.available&&!options.available.includes(id)){button.hidden=true;button.disabled=true;panel.hidden=true;for(const node of included)node.toggleAttribute('data-block-hidden',true);continue;}
   tabs.push({button,id,panel,included});
  }
  if(!tabs.length&&!options.bottom)continue;
  if(options.bottom){
   let syncOverflow=()=>{};
   if(typeof (doc as Document).createElement==='function'&&tabs.length){
    const placeOverflow=(menu:HTMLElement)=>{
     if(typeof row.getBoundingClientRect!=='function')return;
     const rect=row.getBoundingClientRect(),inspector=row.closest('.inspector'),main=section.closest('main')?.getBoundingClientRect(),bounds=inspector?.getBoundingClientRect();
     // A collapsed inspector retains its heading, not a clipping body.
     const clip=inspector?.getAttribute('data-collapsed')==='true'||!bounds?.height?main:bounds,above=Math.max(0,rect.top-Math.max(clip?.top??0,main?.top??0)-8),below=Math.max(0,Math.min(innerHeight,clip?.bottom??innerHeight,main?.bottom??innerHeight)-rect.bottom-8);
     const up=below<Math.min(menu.scrollHeight,220)&&above>below,height=Math.min(220,up?above:below);menu.dataset.side=up?'above':'below';menu.style.maxHeight=height+'px';
     // Keep the popup in viewport coordinates when native focus scrolls its items.
     menu.style.position='fixed';menu.style.right=Math.max(0,innerWidth-rect.right)+'px';menu.style.top=(up?rect.top-4-Math.min(menu.scrollHeight,height):rect.bottom+4)+'px';menu.style.bottom='auto';
    };
    const items:HTMLButtonElement[]=[],more=bindPopupMenu('workspace-tabs-more-'+name,()=>{syncOverflow();return items.filter(item=>!item.hidden);},cleanups,placeOverflow);
    more.button.className='workspace-tabs-more';more.button.hidden=true;more.menu.className='workspace-tabs-menu';
    const updateItems=()=>{
    for(const item of items.splice(0))item.remove();
    for(const tab of tabs){
     const item=actionButton(tab.button.textContent??'',()=>{more.close(false);rows.get(name)?.select(tab.id);syncOverflow();tab.button.focus();});
     item.setAttribute('role','menuitem');item.dataset.blockMoreTarget=tab.id;item.tabIndex=-1;item.hidden=true;items.push(item);more.menu.append(item);
    }
    };updateItems();
    row.append(more.button,more.menu);
    syncOverflow=()=>{
     if(items.length!==tabs.length)updateItems();
     const label=tr('More tabs');more.button.setAttribute('aria-label',label);more.button.setAttribute('title',label);
     for(const tab of tabs)tab.button.removeAttribute('data-tab-overflow');
     if(row.hidden||!(row.clientWidth>0)){more.button.hidden=true;more.close(false);return;}
     more.button.hidden=false;
     const availableWidth=row.getBoundingClientRect?.().width??row.clientWidth,gap=4,moreWidth=(more.button.getBoundingClientRect?.().width??more.button.offsetWidth??28)+gap,widths=tabs.map(tab=>tab.button.getBoundingClientRect?.().width??tab.button.offsetWidth);
     if(widths.reduce((sum,w,i)=>sum+w+(i>0?gap:0),0)<=availableWidth){more.button.hidden=true;more.close(false);return;}
     const selectedIndex=tabs.findIndex(tab=>tab.button.getAttribute('aria-selected')==='true'),visible=new Set<number>();
     let used=moreWidth+(selectedIndex>=0?widths[selectedIndex]!+gap:0);if(selectedIndex>=0)visible.add(selectedIndex);
     for(let i=0;i<tabs.length;i++)if(i!==selectedIndex){if(used+widths[i]!+gap<=availableWidth){visible.add(i);used+=widths[i]!+gap;}}
     for(const [i,tab]of tabs.entries()){const over=!visible.has(i);if(over)tab.button.setAttribute('data-tab-overflow','true');items[i]!.hidden=!over;items[i]!.disabled=tab.button.disabled;items[i]!.textContent=tab.button.textContent;const title=tab.button.getAttribute('title');if(title)items[i]!.setAttribute('title',title);else items[i]!.removeAttribute('title');}
     if(!more.menu.hidden)placeOverflow(more.menu);
    };
   }
   definitions.set(name,{section,row,scrollRoot,tabs,syncOverflow});const first=tabs.find(tab=>tab.button.getAttribute('aria-selected')==='true')?.id??tabs[0]?.id??(options.bottom.comment?'feedback':undefined);if(first)saved[name]=first;
   row.hidden=true;options.bottom.strip.append(row);continue;
  }
  ids.set(name,new Set(tabs.map(tab=>tab.id)));
  rows.set(name,bindInspectorTabs(()=>options.changed?.(),()=>{},{
   tabs:tabs.map(tab=>({id:tab.id,button:tab.button,panels:[tab.panel],included:tab.included,attribute:'aria-selected'})),
   panels:tabs.map(tab=>tab.panel),root:row,scrollRoot,initialize:true,
  }));
 }
 const syncActiveOverflow=()=>{if(active)definitions.get(active)?.syncOverflow();};
 if(options.bottom&& [...definitions.values()].some(d=>typeof (d.section.ownerDocument as Document).createElement==='function')){
  cleanups.push(onLanguageChange(syncActiveOverflow));
  if(typeof ResizeObserver==='function'){const ro=new ResizeObserver(syncActiveOverflow);ro.observe(options.bottom.strip);cleanups.push(()=>ro.disconnect());}
 }
 // Rebind the existing tab controller when the header mode changes. The shared Comments
 // button/panel retain identity; each mode retains its own last selected block.
 const activate=(name:string,force=false)=>{
  if(!options.bottom||!definitions.has(name))return;
  if(active===name&&!force)return;
  if(active){saved[active]=rows.get(active)?.state()??saved[active]!;rows.get(active)?.dispose();rows.delete(active);definitions.get(active)!.row.hidden=true;}
  active=name;const {section,row,scrollRoot,tabs,syncOverflow}=definitions.get(name)!,bottom=options.bottom;
  const comments=bottom.comment&&bottom.panel?{button:bottom.comment,id:'feedback',panel:bottom.panel,included:[]}:null;
  if(comments){comments.button.dataset.blockTarget='feedback';comments.button.hidden=true;comments.button.remove();}
  const all=comments?[...tabs,comments]:tabs;row.hidden=!all.length;
  ids.set(name,new Set(all.map(tab=>tab.id)));if(!all.length){syncOverflow();options.changed?.();return;}
  const sync=()=>{section.dataset.comments=String(rows.get(name)?.state()==='feedback'||external.has(rows.get(name)?.state()??''));syncOverflow();options.changed?.();};
  for(const tab of all)tab.button.setAttribute('aria-selected',String(tab.id===saved[name]));
  rows.set(name,bindInspectorTabs(sync,()=>{},{tabs:all.map(tab=>({id:tab.id,button:tab.button,panels:[tab.panel],included:tab.included,attribute:'aria-selected'})),panels:all.map(tab=>tab.panel),root:row,scrollRoot,initialize:true}));
  section.dataset.comments=String(saved[name]==='feedback'||external.has(saved[name]!));
  for(const tab of tabs)if(external.has(tab.id))tab.panel.setAttribute('aria-labelledby',tab.button.id);syncOverflow();
 };
 if(options.bottom)activate(options.sections[0]?.dataset.inspectorPanel??'');
 return {
  state:()=>({...saved,...state()}),activate,
  register(tab){
   if(!options.bottom||external.has(tab.id))return ()=>{};
   external.add(tab.id);tab.panel.hidden=true;tab.panel.setAttribute('role','tabpanel');
   const buttons:HTMLButtonElement[]=[];
   for(const [name,definition]of definitions){
    const button=actionButton(tr(tab.label),null);button.id='inspector-tab-'+name+'-'+tab.id;
    button.dataset.blockTarget=tab.id;button.setAttribute('role','tab');button.setAttribute('aria-controls',tab.panel.id);button.setAttribute('aria-selected','false');button.tabIndex=-1;
    definition.row.insertBefore(button,tab.position==='first'?definition.tabs[0]?.button??null:definition.row.querySelector('.workspace-tabs-more'));buttons.push(button);
    const entry={button,id:tab.id,panel:tab.panel,included:[]};
    if(tab.position==='first')definition.tabs.unshift(entry);else definition.tabs.push(entry);
   }
   const localize=onLanguageChange(()=>{for(const button of buttons)setSourceText(button,tab.label);syncActiveOverflow();});
   if(active)activate(active,true);
   let removed=false;
   const remove=()=>{if(removed)return;removed=true;localize();external.delete(tab.id);
    for(const [name,definition]of definitions){definition.tabs.splice(definition.tabs.findIndex(item=>item.id===tab.id),1);if(rows.get(name)?.state()===tab.id)rows.get(name)?.select(definition.tabs[0]?.id??'feedback');if(saved[name]===tab.id)saved[name]=definition.tabs[0]?.id??'feedback';}
    for(const button of buttons)button.remove();tab.panel.hidden=true;if(active)activate(active,true);
   };
   cleanups.push(remove);return remove;
  },
  select:(name,id)=>{rows.get(name)?.select(resolve(name,id));definitions.get(name)?.syncOverflow();},
  /** Restore saved tabs without touching the workspace's section scroll offset. */
  restore(value){for(const [name,id]of Object.entries(value)){if(options.bottom){const definition=definitions.get(name);if(id==='feedback'&&!!options.bottom.comment||definition?.tabs.some(tab=>tab.id===resolve(name,id)))saved[name]=resolve(name,id);}rows.get(name)?.restore(resolve(name,id));definitions.get(name)?.syncOverflow();}},
  dispose(){disposedState=state();for(const cleanup of cleanups)cleanup();for(const row of rows.values())row.dispose();rows.clear();ids.clear();},
 };
}

/** Compose the real rig acts into C6; all fields, action nodes and their listeners retain identity. */
export function mountRigInspector(root:Pick<Document,'getElementById'|'querySelectorAll'|'querySelector'>=document,actHome?:HTMLElement,paired?:boolean):BottomPanel&{body:HTMLElement;actBar:ActBar;answersRendered:boolean;syncActRow:()=>void;comments:{button:HTMLButtonElement;panel:HTMLElement}} {
 const inspector=root.querySelector<HTMLElement>('.inspector')!,body=inspector.querySelector<HTMLElement>('.inspector-body')!,heading=inspector.querySelector<HTMLElement>('.inspector-heading')!;
 const feedback=root.getElementById('inspector-feedback')!,dialog=root.getElementById('review-dialog')!;
 const actions=dialog.querySelector<HTMLElement>('.review-dialog-actions')!;
 const actBar=mountActBar({id:'workspace-review-act',actions,saveState:root.getElementById('review-draft-state')!,saveStateCopies:[root.getElementById(actHome?'dirty':'draft-state')].flatMap(node=>node?[{node,title:true}]:[])}),act=actBar.element;
 if(actHome)for(const id of ['draft-state','draft-recovery'])root.getElementById(id)!.hidden=true;
 const title=dialog.querySelector<HTMLElement>('.review-dialog-header')!;title.querySelector('#review-dialog-close')?.remove();
 feedback.className='workspace-review-panel';feedback.hidden=true;feedback.prepend(title);body.append(feedback);dialog.remove();
 feedback.removeAttribute('data-inspector-panel');
 root.getElementById('proposal-panel')!.prepend(root.getElementById('comments-list-host')!);
 const bottom=mountBottomPanel({kind:'rig',heading,act,actHome:actHome??heading,tabs:[]}),comment=actionButton(tr('Comments'),null);
 comment.hidden=true;feedback.setAttribute('role','region');feedback.setAttribute('aria-labelledby','stage-comment');
 delete comment.dataset.inspector;bottom.strip.removeAttribute('role');
 for(const button of root.querySelectorAll<HTMLButtonElement>('[data-mode][data-inspector]')){button.id||='mode-'+button.dataset.mode;const panel=root.getElementById('inspector-'+button.dataset.mode)!;panel.setAttribute('role','region');panel.setAttribute('aria-labelledby',button.id);}
 const tabs=[...root.querySelectorAll<HTMLButtonElement>('[data-mode][data-inspector]')].map(button=>({id:button.dataset.mode!,button,attribute:'aria-pressed' as const,panels:[root.getElementById('inspector-'+button.dataset.mode)!]}));
 bottom.row={tabs,panels:tabs.flatMap(tab=>tab.panels),initialize:true};
 bottom.actHome.append(act);
 if(paired!==undefined)act.hidden=!paired;
 if(paired)for(const child of actions.children)if(!['review-message','review-draft-recovery','review-draft-state'].includes(child.id))(child as HTMLElement).hidden=true;
 const syncActRow=()=>{
  if(!actHome)return;
  const headline=root.getElementById('workspace-ask-headline'),error=root.getElementById('review-message');
  const question=!!headline&&!headline.hidden&&!!headline.textContent?.trim();
  const refusal=!!error&&!error.hidden&&error.classList.contains('error')&&!!error.textContent?.trim()&&['request-changes','workspace-pending-ask'].every(id=>root.getElementById(id)?.hidden!==false);
  // Loading may render answers before the question; an early read refusal can
  // still use this row once its caller has hidden every answer control.
  actHome.hidden=act.hidden||(!question&&!refusal);root.getElementById('dirty')!.hidden=!actHome.hidden;
 };
 return {...bottom,body,actBar,answersRendered:false,syncActRow,comments:{button:comment,panel:feedback}};
}

export interface BottomPanel {
 row:InspectorTabRow;strip:HTMLElement;act:HTMLElement;actHome:HTMLElement;collapse:HTMLButtonElement;kind:string;
}
export interface BottomPanelOptions {
 kind:string;
 tabs:{id:string;label:string;panel:HTMLElement}[];
 /** Only the supplied heading is replaced; sibling columns and panel layout remain screen-owned. */
 heading:HTMLElement;
 act:HTMLElement;
 actHome:HTMLElement;
}
/** Build C6 once from screen-owned tabs and act nodes, independently of the rig dialog. */
export function mountBottomPanel(options:BottomPanelOptions):BottomPanel {
 const strip=panelMake('nav',{className:'workspace-bottom-tabs'});strip.setAttribute('role','tablist');strip.setAttribute('aria-label',tr('Inspection controls'));
 const tabs=options.tabs.map(({id,label,panel},index)=>{
  const button=actionButton(tr(label),null);button.id='workspace-tab-'+id;button.dataset.inspector=id;button.setAttribute('role','tab');button.setAttribute('aria-controls',panel.id);button.setAttribute('aria-selected',String(index===0));button.tabIndex=index===0?0:-1;
  panel.setAttribute('role','tabpanel');panel.setAttribute('aria-labelledby',button.id);
  strip.append(button);return {id,button,panels:[panel],attribute:'aria-selected' as const};
 });
 const collapseLabel=tr('Collapse bottom panel'),collapse=actionButton('⌄',null);collapse.id='workspace-bottom-collapse';collapse.setAttribute('aria-expanded','true');collapse.setAttribute('aria-controls','workspace-inspector');collapse.setAttribute('aria-label',collapseLabel);collapse.setAttribute('title',collapseLabel);
 options.heading.replaceChildren(strip,collapse);
 return {row:{tabs,panels:tabs.flatMap(tab=>tab.panels),initialize:true},strip,act:options.act,actHome:options.actHome,collapse,kind:options.kind};
}


export interface ActBarOptions {
 id:string;
 /** Reuse a screen's action group without replacing any of its nodes. */
 actions?:HTMLElement;
 saveState:HTMLElement;
 /** Other nodes that show the same save state (the C11 footer copy); `title` repeats the text as a tooltip. */
 saveStateCopies?:{node:HTMLElement;title?:boolean}[];
 overflow?:{label:string;handler:()=>void}[];
}
/** C10 save state: one model for every screen. `text` and the retry label are English source text the caller owns. */
export type ActSaveKind='saved'|'unsaved'|'saving'|'failed'|'read-only';
export interface ActSaveState {kind:ActSaveKind;text:string;retry?:{label:string;run:()=>void};/** Diagnostic hover (a refusal code and its origin), untranslated. */title?:string}
export interface ActBar {element:HTMLElement;refresh():void;dispose():void;setSaveState(state:ActSaveState):void;saveState():ActSaveState|null}
/** C10: screen-owned action group and save state, with an optional shared action menu. */
export function mountActBar(options:ActBarOptions):ActBar {
 const actions=options.actions??panelMake('div',{className:'review-dialog-actions'},options.saveState);
 const element=panelMake('div',{className:'workspace-act-bar',id:options.id},actions);
 const cleanups:(()=>void)[]=[],labels:{button:HTMLButtonElement;label:string}[]=[];
 const listen=(node:HTMLElement,type:string,fn:(event:Event)=>void)=>{node.addEventListener(type,fn);cleanups.push(()=>node.removeEventListener(type,fn));};
 if(options.overflow?.length){
  const items:HTMLButtonElement[]=[],more=bindPopupMenu(options.id+'-menu',()=>items,cleanups);
  for(const action of options.overflow){
   const item=actionButton(tr(action.label),null);item.setAttribute('role','menuitem');item.tabIndex=-1;
   listen(item,'click',()=>{more.close();action.handler();});labels.push({button:item,label:action.label});more.menu.append(item);items.push(item);
  }
  // Item listeners own activation; events from the sibling popup never trigger submit.
  actions.append(more.button,more.menu);labels.push({button:more.button,label:'More act actions'});
 }
 const refresh=()=>{
  for(const {button,label}of labels)if(label==='More act actions')button.setAttribute('aria-label',tr(label));else button.textContent=tr(label);
 };
 refresh();const off=labels.length?onLanguageChange(refresh):()=>{};
 let current:ActSaveState|null=null,retry:HTMLButtonElement|null=null;
 /** The one renderer: kind as data, the same text in the act node and its copies, a retry action only when failed. */
 const setSaveState=(state:ActSaveState)=>{
  const titled=current?.title;current={...state};options.saveState.dataset.saveState=state.kind;setSourceText(options.saveState,state.text);
  if(state.title)options.saveState.setAttribute('title',state.title);else if(titled)options.saveState.removeAttribute('title');
  for(const copy of options.saveStateCopies??[]){copy.node.dataset.saveState=state.kind;setSourceText(copy.node,state.text);if(copy.title)setSourceAttribute(copy.node,'title',state.text);}
  const action=state.kind==='failed'?state.retry:undefined;
  if(action&&!retry){retry=actionButton('',()=>{const run=current?.kind==='failed'?current.retry?.run:undefined;run?.();});retry.className='act-save-retry';options.saveState.after(retry);}
  if(retry){retry.hidden=!action;if(action)setSourceText(retry,action.label);}
 };
 return {element,refresh,setSaveState,saveState:()=>current&&{...current},dispose(){off();for(const cleanup of cleanups)cleanup();retry?.remove();retry=null;}};
}

export function mountRigActControls(act:HTMLElement,recovery:HTMLElement) {
 const rigAsk=panelMake('button',{className:'workspace-act-ask',id:'workspace-pending-ask',hidden:true});rigAsk.type='button';
 const askHeadline=panelMake('span',{id:'workspace-ask-headline',className:'workspace-act-ask',hidden:true});
 act.prepend(askHeadline,rigAsk);
 // #1226: Send comments sends a comment-only act that answers no ask.
 const sendComments=panelMake('button',{id:'send-comments',type:'button',hidden:true});
 setSourceText(sendComments,'Send comments');recovery.after(sendComments);
 return {rigAsk,askHeadline,sendComments};
}

type ActSubjects=readonly {kind:string;stage?:string}[];
export interface RigActState {
 pendingAnswers:ActSubjects;
 firstPublicationPrompt:boolean;
 recordSaveStateShown:boolean;
 jobProgress:JobProgressV3|null;
 askSentence:string;
}
type ActHost=Pick<JobRigMeshHost,'unavailable'|'jobClosed'|'record'|'recordSubmission'|'verdictComments'|'checkpointPair'>;
interface RigActOptions {
 paired:boolean;
 state:RigActState;
 host:()=>ActHost|null;
 notice:HTMLElement;
 suspended:()=>boolean;
 disposed:()=>boolean;
 commentHost:()=>boolean;
 hasUnsentContent:()=>boolean;
 hasSentComments:()=>boolean;
 readDraft:()=>{saving:boolean;draftConflict:boolean;actReadOnly:string|null;draftStatus:string|null;
  dirty:boolean;commentSending:boolean;commentSendState:'idle'|'sent';updatedAt?:string|null};
 readSend:()=>{readOnly:string|null;pendingComment:boolean;partsLoading:boolean};
 restoring:()=>boolean;
 refreshDraftState:()=>void;
 syncCheckpointPair:()=>void;
 refreshVerdictComments:()=>void;
}

/** Present the rig act using the source-bound screen's current state and intents. */
export function bindRigAct(
 rigInspector:Pick<ReturnType<typeof mountRigInspector>,'act'|'actBar'|'answersRendered'|'syncActRow'|'comments'>,
 {rigAsk,askHeadline,sendComments}:ReturnType<typeof mountRigActControls>,
 options:RigActOptions,
) {
 const {state,commentHost,hasUnsentContent}=options;
 let progressTimer:ReturnType<typeof setInterval>|undefined;

 /** The ask heading reads only already-pending subjects. It never synthesizes an agent request. */
 function renderPendingSubjects(subjects:ActSubjects):void {
  subjects=subjects.filter(subject=>subject.kind!=='parts-verdict'&&subject.kind!=='review-verdict');
  const host=options.host();
  const refreshVerdictComments=host?.verdictComments&&(!state.pendingAnswers.length!==!subjects.length);
  state.pendingAnswers=subjects;
  // #1226: the comments hint names the button that actually sends them.
  const commentsHint=commentHost()?rigInspector.comments.panel.querySelector('.review-dialog-header .hint'):null;
  if(commentsHint)setSourceText(commentsHint,'Drafts save locally as you type · nothing is sent until you press Send comments');
  if(host?.record&&host.checkpointPair)options.syncCheckpointPair();
  if(refreshVerdictComments)options.refreshVerdictComments();
  if(host?.recordSubmission?.()==='submitted')state.firstPublicationPrompt=false;
  // #1228: a displayed record publication takes the comment line where the first-publication waiting line stood;
  // answered and submitted states keep their own line, and progress still takes over the headline.
  const recordCommentMode=!!host?.record&&state.firstPublicationPrompt;
  renderAskHeadline(commentHost()||recordCommentMode?"We're looking at the work together. Leave your thoughts as comments.":state.firstPublicationPrompt?t('job.waiting',undefined,'en'):'Nothing is waiting for your answer.');
  if(subjects.length)state.firstPublicationPrompt=false;
  options.refreshDraftState();
 }
 function syncJobActRow(subjects=state.pendingAnswers):void {
  const {notice}=options;
  const refusal=notice.classList.contains('error')&&!!notice.textContent?.trim();
  rigInspector.act.hidden=!subjects.length&&!state.firstPublicationPrompt&&!state.jobProgress&&!refusal&&!options.host()?.recordSubmission?.()&&!commentHost();
  rigInspector.syncActRow();
 }
 function setJobProgress(value:JobProgressV3|null):void {
  if(options.disposed()||state.jobProgress===value)return;
  state.jobProgress=value;
  if(state.pendingAnswers.length)return;
  renderAskHeadline();
  syncJobActRow();
 }
 function stopProgressTimer():void {
  clearInterval(progressTimer);
  progressTimer=undefined;
 }
 /** Render the existing sentence. The timer writes only its age node until the quiet threshold. */
 function renderAskHeadline(sentence=state.askSentence):void {
  state.askSentence=sentence;
  stopProgressTimer();
  askHeadline.hidden=false;
  const progress=state.pendingAnswers.length||options.host()?.recordSubmission?.()==='submitted' ? null : state.jobProgress;
  if(!progress){
   askHeadline.removeAttribute('translate');
   askHeadline.style?.removeProperty('white-space');
   setSourceText(askHeadline,sentence);
   // In a refusal the headline ellipsizes to one line (#1041); its title keeps the whole sentence.
   setSourceAttribute(askHeadline,'title',sentence);
   return;
  }
  const at=Date.parse(progress.at),age=()=>Math.max(0,Math.floor((Date.now()-at)/1000));
  const initialAge=age(),quiet=initialAge>=60;
  const phase=t('job.progress.phase.'+progress.phase);
  const phaseAndStep=progress.step ? phase+' · '+t('job.progress.step',[progress.step.i,progress.step.n]) : phase;
  const ageValue=(seconds:number)=>quiet ? String(Math.floor(seconds/60)) : seconds ? t('job.progress.seconds',[seconds]) : t('job.progress.now');
  const ageText=document.createTextNode(ageValue(initialAge));
  // Catalog fragments are already localized. Keep the agent's text as a literal across locale changes.
  askHeadline.setAttribute('translate','no');
  askHeadline.style?.setProperty('white-space','pre-wrap');
  const [before,after]=quiet?t('job.progress.quiet',['{0}',phaseAndStep]).split('{0}'):[(progress.text?phaseAndStep+' · '+progress.text:phaseAndStep)+' · ',''];
  askHeadline.replaceChildren(...[before!,ageText,after!].filter(part=>part!==''));
  // In a refusal the headline ellipsizes to one line (#1041); its title keeps the whole sentence.
  const titleNow=()=>setSourceAttribute(askHeadline,'title',before!+ageText.data+after!);titleNow();
  const tickAge=()=>{
   const seconds=age();
   if((seconds>=60)!==quiet){renderAskHeadline();return;}
   const value=ageValue(seconds);
   if(ageText.data!==value){ageText.data=value;titleNow();}
  };
  if(!options.suspended()&&!options.disposed())progressTimer=setInterval(tickAge,1000);
 }
 /** Keep the retired ask opener hidden and update Send comments. */
 function renderAnswerControls():void {
  if(options.paired)return;
  const subjects=state.pendingAnswers,host=options.host();
  const {saving,draftConflict,actReadOnly}=options.readDraft();
  const blocked=saving||draftConflict||!!actReadOnly||!!host?.unavailable||options.restoring();
  rigAsk.hidden=true;
  const {pendingComment,partsLoading,readOnly}=options.readSend();
  sendComments.hidden=!commentHost()||!!host?.jobClosed?.();
  sendComments.disabled=blocked||!!(host?.record?actReadOnly:readOnly)||partsLoading||!hasUnsentContent()&&!pendingComment;
  sendComments.classList.toggle('primary',!subjects.length);
  rigInspector.answersRendered=true;syncJobActRow(subjects);
 }
 function renderDraftState(recordSubmission:ReturnType<NonNullable<ActHost['recordSubmission']>>|undefined):void {
  const host=options.host();
  const {actBar}=rigInspector;
  // #1242: on a record screen a comment written after the answer falls to Send comments' own state.
  if(recordSubmission&&!(host?.record&&recordSubmission==='submitted'&&commentHost()&&hasUnsentContent())){
   actBar.setSaveState(recordSubmission==='sending'?{kind:'saving',text:'Sending'}:{kind:'saved',text:'Submitted'});
   state.recordSaveStateShown=true;
   renderAnswerControls();return;
  }
  if(host?.recordSubmission&&state.recordSaveStateShown){
   state.recordSaveStateShown=false;
   actBar.setSaveState({kind:'unsaved',text:'Not submitted'});
  }
  renderAnswerControls();
  const {draftStatus,dirty,saving,draftConflict,actReadOnly,updatedAt,commentSending,commentSendState}=options.readDraft();
  const draftStorageProblem=draftStatus&&/^(The source changed, so |Local draft could not be saved|Local draft storage unavailable|Local draft needs explicit recovery)/.test(draftStatus)?draftStatus:null;
  const standaloneRestoreRefusal=!host&&draftStatus&&/^(Inspection was not restored|View link refused|View link was not restored): /.test(draftStatus);
  // Standalone inspection refusals keep their place in the draft state beside Send comments.
  if(commentHost()&&!(saving&&!commentSending)&&!draftConflict&&!actReadOnly&&!draftStorageProblem&&!standaloneRestoreRefusal){
   const unsent=hasUnsentContent();
   actBar.setSaveState(saving?{kind:'saving',text:'Sending'}:
    !unsent&&(commentSendState==='sent'||!!updatedAt||options.hasSentComments())?{kind:'saved',text:'Submitted'}:{kind:'unsaved',text:'Not submitted'});
   return;
  }
  if(draftStatus===null&&!dirty&&!saving&&!draftConflict&&!actReadOnly&&!updatedAt)return;
  actBar.setSaveState({kind:actReadOnly?'read-only':saving?'saving':draftConflict?'failed':dirty?'unsaved':'saved',text:draftConflict?'Saved draft could not be restored. Your draft has not been deleted. Download or discard it before submitting.':saving?'Saving…':draftStorageProblem??actReadOnly??draftStatus??(dirty?'Unsubmitted changes':updatedAt?'Submitted':'Not submitted')});
 }

 return {renderPendingSubjects,syncJobActRow,setJobProgress,stopProgressTimer,renderAskHeadline,renderAnswerControls,renderDraftState};
}

export function mountCompareInspector(app:HTMLElement):void {
 const panel=panelMake('section',{id:'inspector-compare',hidden:true},panelMake('div',{className:'block-row',hidden:true}));panel.dataset.inspectorPanel='compare';
 app.querySelector('#inspector-playback')!.after(panel);
}

export function bindRigInspectorBlocks({
 root,el,paired,recordHasPicture,hasModel,partsOnly,strip,changed,
}:{
 root:Pick<Document,'getElementById'>;el:typeof panelNode;paired:boolean;
 recordHasPicture?:boolean;hasModel:boolean;partsOnly:boolean;strip:HTMLElement;changed:()=>void;
}):InspectorBlocks {
 const available=recordHasPicture!==undefined&&(!recordHasPicture||!hasModel&&!partsOnly)?['feedback']:undefined;
 return bindInspectorBlocks({root,sections:[el('inspector-rig'),el('inspector-playback')].concat(paired?[el('inspector-compare')]:[]),available,bottom:{strip},changed});
}

export function disablePartsInspectorBlocks(root:Pick<Document,'querySelectorAll'>,unavailable:string):void {
 for(const tab of root.querySelectorAll<HTMLButtonElement>('[data-block-target]'))if(!['selected-part','feedback'].includes(tab.dataset.blockTarget??'')){tab.disabled=true;setSourceAttribute(tab,'title',unavailable);}
}

export function renderRigTransport({
 input,play,text,time,duration,sourceStart,hasPlayback,
}:{
 input:(id:string)=>HTMLInputElement;play:HTMLButtonElement;text:(id:string,value:string)=>void;
 time:number;duration:number;sourceStart:number|undefined;hasPlayback:boolean;
}):void {
  const end = duration > 0 ? ` / ${duration.toFixed(4)}` : '';
  text('time-label', sourceStart !== undefined ? `Source ${(time + sourceStart).toFixed(4)} ↔ ${time.toFixed(4)}${end} s` : `${time.toFixed(4)}${end} s`);
  input('scrub').max = String(Math.max(duration, .001)); input('scrub').value = String(time); input('scrub').disabled = duration <= 0;
  play.disabled = !hasPlayback || duration <= 0;
}

export function renderRigFrameTransport({
 el,input,text,active,time,hasPlayer,animation,takeDuration,report,
}:{
 el:typeof panelNode;input:(id:string)=>HTMLInputElement;text:(id:string,value:string)=>void;
 active:(ReturnType<typeof transportClock>&{time:number})|null;time:number;hasPlayer:boolean;animation:string;
 takeDuration:number|undefined;report:Pick<ReportSeeds,'clock'|'animation'>|null;
}):void {
  const clock = active?.clock ?? null;
  const last = lastProducerFrame(clock), frame = frameAtTime(clock, active?.time??time);
  text('rig-label', takeDuration !== undefined ? `Take · ${formatSeconds(takeDuration)} s` : rigPaneLabel({ hasPlayer, animation, time, frame }));
  el('frame-controls').hidden = last === null;
  if (!clock) { text('frame-label', report?.clock ? report.animation ? 'Frame unknown · report and current clip do not match' : 'Frame unknown · report animation not supplied' : 'rate unknown'); return; }
  if (last === null) { text('frame-label', 'F? / ? · frame range unknown'); return; }
  text('frame-label', `F${frame === null ? '?' : frame} / ${last}${frame === null ? ' · Out of range' : ''}`);
  text('frame-clock-label', (clock.kind === 'uniform' ? `${clock.fps} fps · frame0 ${formatSeconds(clock.frame0)} s` : `frameTimes · ${clock.frameTimes.length} explicit times`) + (active?.source === 'stage' ? " · this build's report" : ''));
  input('frame-number').max = String(last);
  if (document.activeElement !== input('frame-number')) input('frame-number').value = frame === null ? '' : String(frame);
  input('frame-scrub').max = String(last); input('frame-scrub').hidden = frame === null;
  if (frame !== null) input('frame-scrub').value = String(frame);
  input('frame-scrub').disabled = last === 0;
  el('frame-outside').hidden = frame !== null;
}


export function createRigSound({
 audio,animation,assetUrl,el,input,audioPlaying,message,pause,seek,errorText,
}:{
 audio:()=>ReviewManifest['audio'];animation:()=>string;assetUrl:(path:string)=>string;
 el:typeof panelNode;input:(id:string)=>HTMLInputElement;audioPlaying:Set<HTMLAudioElement>;
 message:(value:string,error?:boolean)=>void;pause:()=>void;seek:(value:number)=>void;errorText:(error:unknown)=>string;
}) {
 async function audition(clipId: string): Promise<void> {
   const clip = audio().clips.find(item => item.id === clipId); if (!clip) return;
   const media = new Audio(assetUrl(clip.path)); media.volume = Number(input('audio-volume').value); audioPlaying.add(media);
   media.onended = () => audioPlaying.delete(media); media.onerror = () => { audioPlaying.delete(media); message(`Could not open audio: ${clip.label ?? clip.id}`, true); };
   try { await media.play(); } catch (error) { audioPlaying.delete(media); message(`Audio playback was refused: ${errorText(error)}`, true); }
 }

 function activeCues() { return audio().cues.filter(cue => !cue.animation || cue.animation === animation()); }
 function renderCues(): void {
   const area = el('cues'); area.replaceChildren();
   for (const cue of activeCues()) {
     const clip = audio().clips.find(item => item.id === cue.clip);
     const row = document.createElement('div'); row.className = 'cue';
     const label = document.createElement('span'); label.textContent = `◇ ${cue.id} · ${cue.time.toFixed(2)} s → ${clip?.label ?? cue.clip}`;
     const jump = actionButton('Go to cue', () => { pause(); seek(cue.time); });
     const play = actionButton('Audition', () => { void audition(cue.clip); }, !clip);
     row.append(label, jump, play); area.append(row);
   }
   if (!activeCues().length) area.textContent = 'No linked sound cues.';
   input('sync-audio').disabled = !audio().clips.length;
 }

 return {audition,activeCues,renderCues};
}

export function rigTransportControls({
 input,select,button,play,text,playing,animation,chooseAnimation,playPreview,pause,seek,seekFrame,audioPlaying,stopAudio,
 syncPlayerLoop,renderIdle,canRepeatIdle,
}:{
 input:(id:string)=>HTMLInputElement;select:(id:string)=>HTMLSelectElement;button:(id:string)=>HTMLButtonElement;
 play:HTMLButtonElement;text:(id:string,value:string)=>void;playing:()=>boolean;animation:()=>string;
 chooseAnimation:(value:string)=>void;playPreview:()=>Promise<void>;pause:()=>void;seek:(value:number)=>void;
 seekFrame:(frame:number)=>void;audioPlaying:Set<HTMLAudioElement>;stopAudio:()=>void;
 syncPlayerLoop:()=>void;renderIdle:()=>void;canRepeatIdle:()=>boolean;
}) {
 function bindAnimation():void {
   select('animation-select').onchange = () => {
     const wasPlaying = playing();
     chooseAnimation(select('animation-select').value);
     if (wasPlaying) void playPreview();
   };
 }
 function bindRepeat():void {
   input('idle-repeat').onchange=()=>{syncPlayerLoop();renderIdle();if(animation()==='idle'&&canRepeatIdle())void playPreview();};
 }
 function bindTime():void {
  input('scrub').oninput = () => { pause(); seek(Number(input('scrub').value)); };
  input('frame-number').onfocus = pause;
  input('frame-number').onkeydown = event => { if (event.key === 'Enter') { event.preventDefault(); const value = input('frame-number').value.trim(); seekFrame(value ? Number(value) : NaN); } };
  button('frame-jump').onclick = () => { const value = input('frame-number').value.trim(); seekFrame(value ? Number(value) : NaN); };
  input('frame-scrub').oninput = () => seekFrame(Number(input('frame-scrub').value));
  play.onclick = () => {
    if (playing()) { pause(); return; }
    void playPreview();
  };
  input('audio-volume').oninput = () => { text('audio-volume-label', `${Math.round(Number(input('audio-volume').value) * 100)}%`); for (const audio of audioPlaying) audio.volume = Number(input('audio-volume').value); };
  input('sync-audio').onchange = () => { if (!input('sync-audio').checked) stopAudio(); };
 }
 return {bindAnimation,bindTime,bindRepeat};
}

type RigInspectorToolPort = {
 el:typeof panelNode;
 disposeWithScreen:(dispose:()=>void)=>void;
 unavailable:()=>string|null;
 renderReadingTicks:()=>void;
 chestEditor:(bind:(options:Parameters<typeof bindChestEditor>[0])=>ReturnType<typeof bindChestEditor>)=>ReturnType<typeof bindChestEditor>;
 meshEditor:(bind:typeof bindMeshEditor,refusal:string|null)=>ReturnType<typeof bindMeshEditor>;
 weightsView:(bind:(options:Parameters<typeof bindWeightsView>[0])=>ReturnType<typeof bindWeightsView>)=>ReturnType<typeof bindWeightsView>;
 bonesPanel:(bind:(options:Parameters<typeof bindBonesPanel>[0])=>ReturnType<typeof bindBonesPanel>)=>ReturnType<typeof bindBonesPanel>;
 cutsPanel:(bind:(options:Parameters<typeof bindCutsPanel>[0])=>ReturnType<typeof bindCutsPanel>)=>ReturnType<typeof bindCutsPanel>;
 clothPanel:(bind:(options:Parameters<typeof bindClothPanel>[0])=>ReturnType<typeof bindClothPanel>)=>ReturnType<typeof bindClothPanel>;
 physicsPanel:(bind:(options:Parameters<typeof bindPhysicsPanel>[0])=>ReturnType<typeof bindPhysicsPanel>)=>ReturnType<typeof bindPhysicsPanel>;
 meshPanel:(bind:(options:Parameters<typeof bindMeshPanel>[0])=>ReturnType<typeof bindMeshPanel>)=>ReturnType<typeof bindMeshPanel>;
 densityStrip:(bind:(options:Parameters<typeof bindDensityStrip>[0])=>ReturnType<typeof bindDensityStrip>)=>ReturnType<typeof bindDensityStrip>;
 idlePanel:(bind:(options:Parameters<typeof bindIdlePanel>[0])=>ReturnType<typeof bindIdlePanel>)=>ReturnType<typeof bindIdlePanel>;
 rigFieldsPanel:(bind:(options:Parameters<typeof bindRigFieldsPanel>[0])=>ReturnType<typeof bindRigFieldsPanel>)=>ReturnType<typeof bindRigFieldsPanel>;
 readingsPanel:(bind:(options:Parameters<typeof bindReadingsPanel>[0])=>ReturnType<typeof bindReadingsPanel>)=>ReturnType<typeof bindReadingsPanel>;
 retargetPanel:(bind:(options:Parameters<typeof bindRetargetPanel>[0])=>ReturnType<typeof bindRetargetPanel>)=>ReturnType<typeof bindRetargetPanel>;
 requirementsPanel:(bind:(options:Parameters<typeof bindRequirementsPanel>[0])=>ReturnType<typeof bindRequirementsPanel>)=>ReturnType<typeof bindRequirementsPanel>;
};

/** Attach the existing instruments in screen order, publishing each handle before the next binder runs. */
export function bindRigInspectorTools(tools:RigInspectorToolPort):void {
 const chest=tools.chestEditor(bindChestEditor);tools.disposeWithScreen(()=>chest.dispose());
 const refusal=tools.unavailable();if(refusal)chest.unavailable(refusal);
 const meshEdit=tools.meshEditor(bindMeshEditor,refusal);tools.disposeWithScreen(()=>meshEdit.dispose());
 const weights=tools.weightsView(bindWeightsView);tools.disposeWithScreen(()=>weights.dispose());weights.refresh();
 const bones=tools.bonesPanel(bindBonesPanel);tools.disposeWithScreen(()=>bones.dispose());
 const cuts=tools.cutsPanel(bindCutsPanel);tools.disposeWithScreen(()=>cuts.dispose());
 const cloth=tools.clothPanel(bindClothPanel);tools.disposeWithScreen(()=>cloth.dispose());
 const physics=tools.physicsPanel(bindPhysicsPanel);tools.disposeWithScreen(()=>physics.dispose());
 const mesh=tools.meshPanel(bindMeshPanel);tools.disposeWithScreen(()=>mesh.dispose());
 tools.densityStrip(bindDensityStrip);
 const idle=tools.idlePanel(bindIdlePanel);tools.disposeWithScreen(()=>idle.dispose());
 const fields=tools.rigFieldsPanel(bindRigFieldsPanel);tools.disposeWithScreen(()=>fields.dispose());
 tools.readingsPanel(bindReadingsPanel);
 tools.retargetPanel(bindRetargetPanel);
 tools.requirementsPanel(bindRequirementsPanel);
 const tickResize=new ResizeObserver(tools.renderReadingTicks);tickResize.observe(tools.el('transport'));tools.disposeWithScreen(()=>tickResize.disconnect());
}

export function renderInspectorDropNotices({root,slot,meshPart,chestPart,appliedOnStage,rebuildStatus,errorText}:{
 root:Pick<Document,'querySelectorAll'>;slot:string|null;meshPart:string|null;chestPart:string|null;
 appliedOnStage:Parameters<typeof dropNoticeForPanel>[0];rebuildStatus:RebuildStatusView|null;errorText:(error:unknown)=>string;
}):void {
 for(const node of root.querySelectorAll<HTMLElement>('[data-rebuild-drop]')){
  const panel=node.dataset.rebuildDrop as RebuildPanelKind;
  const part=panel==='mesh'?meshPart:panel==='mesh-edit'?slot:panel==='chest'?chestPart:null;
  let notice='';let isError=false;
  try{notice=dropNoticeForPanel(appliedOnStage,panel,{part,handoff:rebuildStatus});}
  catch(error){notice=errorText(error);isError=true;}
  node.textContent=notice;node.hidden=!notice;node.classList.toggle('error',isError);
 }
}
