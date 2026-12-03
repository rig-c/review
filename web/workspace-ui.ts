/** Browser workspace presentation. Source selection, player clocks and review decisions stay with the page. */
import {WorkspacePreferenceStore,panelBounds,defaultWorkspacePanels,type WorkspaceLanguage,type WorkspacePreferences,type WorkspaceTheme} from './workspace-preferences.ts';
import {allocateWorkspaceLayout,bindWorkspaceSeparator,bindWorkspaceDrawer,defaultWorkspaceColumns,InspectorScrollMemory,inspectorTabs,settleAnimationFrames,workspaceMinimums,workspaceStageStackMinimum,type InspectorTab,type WorkspaceColumns,type WorkspacePanel,type SeparatorRange,type DesiredWorkspacePanels,type WorkspaceLayoutSpace} from './workspace-layout.ts';
import {bindDomI18n,getLanguage,getLinkLanguage,resolveLanguage,setLanguagePreference,setLinkLanguage,setSourceAttribute,tr,onLanguageChange} from './i18n.ts';
import {panelMake,actionButton,labelledControl} from './view-controls.ts';
import type {InterviewSet} from '../src/interview-project.ts';

/** Header availability belongs to the shared shell, independently of the removed step chips. */
export function bindHeaderModeAvailability(options:{model:boolean;preRig?:boolean;parts?:boolean;root?:Pick<Document,'querySelectorAll'>}):()=>void {
 const root=options.root??document,reason=options.preRig?'RIG_VERSION_UNAVAILABLE: this draft has no recorded rig review package.':!options.model?'MODEL_UNAVAILABLE: no compiled model is supplied in this inspection.':null;
 if(!reason)return ()=>{};
 const modes=[...root.querySelectorAll<HTMLButtonElement>('[data-mode]')].map(button=>({button,disabled:button.disabled,title:button.getAttribute('title'),description:button.getAttribute('aria-description'),pressed:button.getAttribute('aria-pressed')}));
 const render=()=>{const text=tr(reason);for(const {button}of modes){if(options.parts&&button.dataset.mode==='rig')continue;button.disabled=true;button.title=text;button.setAttribute('title',text);button.setAttribute('aria-description',text);if(button.getAttribute('aria-pressed')!=='false')button.setAttribute('aria-pressed','false');}};
 const refuse=(event:Event)=>{event.preventDefault();event.stopImmediatePropagation();render();};
 const observer=new MutationObserver(render);for(const {button}of modes){observer.observe(button,{attributes:true,attributeFilter:['aria-pressed']});button.addEventListener('click',refuse,true);}
 const off=onLanguageChange(render);render();
 return ()=>{off();observer.disconnect();for(const {button,disabled,title,description,pressed}of modes){button.removeEventListener('click',refuse,true);button.disabled=disabled;button.title=title??'';if(title===null)button.removeAttribute('title');else button.setAttribute('title',title);if(description===null)button.removeAttribute('aria-description');else button.setAttribute('aria-description',description);if(pressed===null)button.removeAttribute('aria-pressed');else button.setAttribute('aria-pressed',pressed);}};
}

export interface WorkspaceStatusBarOptions {
 message:HTMLElement|string;readouts:readonly HTMLElement[];source?:HTMLElement;container?:'div';
}
/** One C11 DOM constructor; screens supply their existing readout and source nodes. */
export function mountStatusBar(options:{placement:'inline';message:HTMLElement|string}):{message:HTMLElement};
export function mountStatusBar(options:WorkspaceStatusBarOptions):{footer:HTMLElement;message:HTMLElement};
export function mountStatusBar(options:WorkspaceStatusBarOptions|{placement:'inline';message:HTMLElement|string}):{footer?:HTMLElement;message:HTMLElement} {
 const message=typeof options.message==='string'?panelMake('span',{id:'message',className:'status-message',textContent:options.message}):options.message;
 message.setAttribute('role','status');message.setAttribute('aria-live','polite');
 // Retained hosts already place their status in the header; preserve that node and geometry.
 if('placement' in options)return {message};
 const readouts=panelMake('div',{className:'status-readouts'},...options.readouts);readouts.setAttribute('aria-label','Status');
 const footer=panelMake(options.container??'footer',{className:'status-bar'},message,readouts);
 if(options.source)footer.append(options.source);
 return {footer,message};
}

export interface WorkspaceHeaderOptions {
 compatibility:'rigStep1'|'owner';embedded?:boolean;paired?:boolean;title?:string;revision?:string;home?:HTMLElement;
}
export interface WorkspaceHeader {
 header:HTMLElement;actRow:HTMLElement|null;title:HTMLElement;subtitle:HTMLElement|null;modeSwitch:HTMLElement|null;dirty:HTMLElement|null;
 stages:HTMLElement|null;status:HTMLParagraphElement|null;language:HTMLSelectElement|null;languageLabel:HTMLLabelElement|null;
 dispose:()=>void;
}
function workspaceLanguagePicker(id:string):HTMLSelectElement {
 const language=panelMake('select',{id});
 language.dataset.appPreference='';
 for(const [value,label] of [['en','En'],['ko','Kr']])language.append(panelMake('option',{value,textContent:label}));
 language.setAttribute('aria-label','Language');
 return language;
}
export function mountWorkspaceShell(options:WorkspaceHeaderOptions):WorkspaceHeader {
 const rig=options.compatibility==='rigStep1',paired=!!options.paired;
 const header=panelMake('header',{className:'topbar'});
 header.append(panelMake('div',{className:'brand'},panelMake('span',{className:'brand-mark'},'r'),'rig review'));
 const title=panelMake('strong',{id:'package-title',textContent:options.title??(rig?'Review package':'')});
 const subtitle=rig?panelMake('span',{id:'revision',className:'subtle',textContent:options.revision??''}):null;
 header.append(subtitle?panelMake('div',{},title,subtitle):title);
 const modeSwitch=panelMake('div',{className:'mode-switch'});
 modeSwitch.setAttribute('role','group');modeSwitch.setAttribute('aria-label','Mode');
 for(const [mode,label] of [['rig','Setup'],['playback','Animate'],['compare','Compare']] as const){
  const button=actionButton(label,null);button.dataset.mode=mode;button.setAttribute('aria-pressed',String(mode===(paired?'compare':'rig')));
  if(mode==='compare'&&!paired){button.disabled=true;button.title='No second build supplied: reopen with --compare <built> --reference <video>';}
  else if(rig){button.dataset.inspector=mode;button.setAttribute('aria-controls','inspector-'+mode);}
  modeSwitch.append(button);
 }
 header.append(modeSwitch);
 const dirty=rig?panelMake('span',{id:'dirty',className:'subtle',textContent:'Loading…'}):null;
 if(dirty)header.append(panelMake('div',{className:'top-actions'},dirty));
 const language=workspaceLanguagePicker('settings-language');
 const languageLabel=paired&&options.embedded?labelledControl('Language ',language):null;
 if(!languageLabel)header.append(language);
 if(options.embedded&&rig)header.hidden=true;
 const actRow=rig?panelMake('div',{id:'workspace-act-row',className:'workspace-act-row',hidden:!paired}):null;
 options.home?.prepend(header,...actRow?[actRow]:[]);
 return {header,actRow,title,subtitle,modeSwitch,dirty,stages:null,status:null,language,languageLabel,dispose(){header.remove();actRow?.remove();languageLabel?.remove();}};
}

/** Reachable effective bounds, accounting for the other panel's saved desired size. */
export function workspaceResizeRange(available:WorkspaceLayoutSpace,desired:DesiredWorkspacePanels,panel:WorkspacePanel,columns:WorkspaceColumns=defaultWorkspaceColumns):SeparatorRange {
 const base=allocateWorkspaceLayout(available,desired,columns),range=base.separators[panel];if(!range.enabled)return range;
 const low=allocateWorkspaceLayout(available,{...desired,[panel]:panelBounds[panel].min},columns)[panel],high=allocateWorkspaceLayout(available,{...desired,[panel]:panelBounds[panel].max},columns)[panel];
 return {min:low,max:high,value:base[panel],enabled:high>low};
}
/** Invert the allocator instead of storing an already-clamped pixel value as a desktop desire. */
export function workspaceResizeTarget(available:WorkspaceLayoutSpace,desired:DesiredWorkspacePanels,panel:WorkspacePanel,target:number,columns:WorkspaceColumns=defaultWorkspaceColumns):number {
 const range=workspaceResizeRange(available,desired,panel,columns);if(!range.enabled)return desired[panel]??defaultWorkspacePanels[panel];
 if(target<=range.min)return panelBounds[panel].min;if(target>=range.max)return panelBounds[panel].max;
 let low:number=panelBounds[panel].min,high:number=panelBounds[panel].max;
 for(let i=0;i<48;i++){const mid=(low+high)/2,value=allocateWorkspaceLayout(available,{...desired,[panel]:mid},columns)[panel];if(value<target)low=mid;else high=mid;}
 return (low+high)/2;
}
/** The selected Inspector section name, from either a selected tab or a pressed header selector. */
export function selectedInspector(root:Pick<Document,'querySelector'>=document):string|undefined {
 return root.querySelector<HTMLElement>('[data-inspector][aria-selected=true],[data-inspector][aria-pressed=true]')?.dataset.inspector;
}
export interface WorkspaceUI {
 defaults:()=>WorkspacePreferences;beforeTab:()=>void;afterTab:()=>void;scroll:()=>string;restoreScroll:(value:unknown)=>void;
 revealInspector:()=>void;refresh:()=>void;
 /** Open the communication panel (#1041) and lay the workspace out now, before the caller arms anything on the stage. */
 revealCommunication:()=>void;
 /** Undo `revealCommunication`: the panel stays only while `rightPending` holds (#1242). */
 concealCommunication:()=>void;
 /** Lay the workspace out now, so a region that just appeared above the stage never leaves it under its minimum for a frame. */
 layoutNow:()=>void;element:(id:string)=>HTMLElement|null;settle:()=>Promise<void>;dispose:()=>void;
}
/** Caller-owned shell regions. The left preference may retain a migrated screen's saved width. */
export interface WorkspaceRegions {
 layout:HTMLElement;left:HTMLElement;main:HTMLElement;stage:HTMLElement;bottom?:HTMLElement;right?:HTMLElement;
 columns?:WorkspaceColumns;
 /** With `columns.right` = `communicationWidth`, the right region is the communication panel (#1041): it is laid out
  * only while this returns true, or after `revealCommunication`, and otherwise the stage takes its width. */
 rightPending?:()=>boolean;
 /** False while no subject has mounted its blocks (a job waiting for its first publication): the frame keeps its bottom heading so it does not jump (#904). */
 bottomBound?:()=>boolean;
 /** Some modes have bottom controls without a tab strip. */
 bottomHasControls?:()=>boolean;
}

/** Published question text is source content. Only the card labels follow the interface language. */
function questionCard(set:InterviewSet,index:number):HTMLDetailsElement {
 const [first,...rest]=set.asks;
 const prompt=(value:string)=>panelMake('span',{className:'question-prompt',textContent:value,title:value,translate:false});
 const options=(ask:InterviewSet['asks'][number])=>panelMake('ul',{className:'question-options'},...ask.options.map(option=>
  panelMake('li',{className:'question-option'},
   panelMake('strong',{textContent:option.label,translate:false}),
   ...(option.recommended?[panelMake('span',{className:'question-recommended'},'Recommended')]:[]),
   panelMake('small',{className:'question-effect',textContent:option.effect,translate:false}))));
 return panelMake('details',{className:'question-card',open:index===0},
  panelMake('summary',{},'Question',...(first?[prompt(first.prompt)]:[])),
  ...(first?[options(first)]:[]),...rest.flatMap(ask=>[prompt(ask.prompt),options(ask)]));
}

/** The right region follows comment activity through the existing workspace dock. */
export function mountCommunicationDock(record:()=>boolean,toggle:()=>HTMLElement|null) {
 const panel=panelMake('aside',{id:'workspace-communication',className:'workspace-communication',hidden:true});
 setSourceAttribute(panel,'aria-label','Communication');
 let questionSets:readonly InterviewSet[]|undefined;
 let cards:HTMLElement|undefined;
 const showQuestions=(sets?:readonly InterviewSet[])=>{
  if(sets===questionSets)return;
  cards?.remove();
  cards=sets?.length?panelMake('div',{className:'workspace-question-cards'},...sets.map(questionCard)):undefined;
  if(cards)panel.prepend(cards);
  questionSets=sets;
 };
 // #1242: a saved comment or a pressed Comment button keeps the region open.
 const commenting=()=>!!panel.querySelector('.stage-comment-item[data-comment-id]')||toggle()?.getAttribute('aria-pressed')==='true';
 // #1228: a displayed record keeps its Comments and source reachable even without an ask.
 const pending=()=>record()||commenting()||!!panel.querySelector('form[data-job-ask], .stage-comment-item[data-comment-id]');
 const attach=(layout:HTMLElement,observedToggle:HTMLElement,isActive:()=>boolean,workspace:()=>Pick<WorkspaceUI,'refresh'|'concealCommunication'>|null)=>{
  layout.append(panel);
  // #1242: only a transition in commenting changes the explicit reveal.
  let wasCommenting=false;
  const watch=new MutationObserver(()=>{
   if(!isActive())return;
   const now=commenting();
   if(now===wasCommenting)return;
   wasCommenting=now;
   if(now)workspace()?.refresh();
   else workspace()?.concealCommunication();
  });
  watch.observe(panel,{childList:true,subtree:true});
  watch.observe(observedToggle,{attributes:true,attributeFilter:['aria-pressed']});
  return ()=>watch.disconnect();
 };
 return {panel,attach,pending,showQuestions};
}
const pixels=(value:string)=>parseFloat(value)||0;
const blockBorders=(style:CSSStyleDeclaration)=>pixels(style.borderTopWidth)+pixels(style.borderBottomWidth);
const boxHeight=(node:Element)=>node.getBoundingClientRect().height;
/** Use the preferred content height even after a previous layout has made this region scroll. */
function preferredChromeHeight(node:HTMLElement,style:CSSStyleDeclaration):number {
 return node.scrollHeight>node.clientHeight?Math.max(boxHeight(node),node.scrollHeight+blockBorders(style)):boxHeight(node);
}
/** Measure the live locale and controls independently of the currently docked columns. */
function measureToolbar(toolbar:HTMLElement,zoom:HTMLElement|null|undefined) {
 toolbar.setAttribute('data-measure-one-row','');
 try{
  const width=toolbar.getBoundingClientRect().width;
  return {width:Math.ceil(width),controlsWidth:Math.round(width-(zoom?.getBoundingClientRect().width??0))};
 }
 finally{toolbar.removeAttribute('data-measure-one-row');}
}
/** `currentTheme`, when given, is the appearance the Settings theme select shows; otherwise it shows the saved default. */
export function bindWorkspaceUI(options:{root?:HTMLElement;regions?:WorkspaceRegions;changed:()=>void;defaultTheme:(theme:WorkspaceTheme)=>void;currentTheme?:()=>WorkspaceTheme|undefined;language?:HTMLSelectElement;leftCollapse?:HTMLButtonElement;bottomPanel?:{kind:string;strip:HTMLElement;act:HTMLElement;actHome:HTMLElement;collapse:HTMLButtonElement}}):WorkspaceUI {
 const scope=options.root??document,dialogs={} as Record<WorkspacePanel,HTMLDialogElement>;
 // The owner swaps the connected root. Keep each drawer with the screen that created it.
 const ownerRoot=options.root?.dataset?.ownerWorkspace!==undefined?options.root:null;
 const drawerHost=ownerRoot??document.body;
 const require=<T extends HTMLElement=HTMLElement>(id:string,optional=false)=>{const selector='#'+id,node=(options.root?.id===id?options.root:scope.querySelector<HTMLElement>(selector))??Object.values(dialogs).map(dialog=>dialog.id===id?dialog:dialog.querySelector<HTMLElement>(selector)).find(Boolean)??null;if(!node&&!optional)throw new Error('Missing workspace element: '+id);return node as T;};
 const regions=options.regions,layout=regions?.layout??scope.querySelector<HTMLElement>('.layout')!,main=regions?.main??layout.querySelector<HTMLElement>('main')!,stage=regions?.stage??require('stage-layout'),inspector=regions?regions.bottom:scope.querySelector<HTMLElement>('.inspector')!,explorer=regions?regions.right:scope.querySelector<HTMLElement>('#parts-explorer');
 const leftCollapse=options.leftCollapse;
 let leftCollapsed=false;
 layout.classList.add('workspace-layout');
 let left=regions?.left??layout.querySelector<HTMLElement>('.left-panel');if(!left){left=document.createElement('aside');left.className='left-panel';left.innerHTML='<h2>INPUTS</h2><p class="hint">A and B retain their fixed source bindings. The reference video and shared animation are named above the stage.</p>';layout.prepend(left);}left.id='workspace-left';if(inspector)inspector.id='workspace-inspector';
 // A parts explorer placed inside the left column makes that column the explorer: it keeps the explorer's
 // saved width and the page has no right column. Otherwise sources stay left and the explorer stays right.
 const explorerLeft=regions?regions.columns?.left==='rightWidth'&&!regions.right:!!explorer&&left.contains(explorer),columns:WorkspaceColumns=regions?.columns??(explorerLeft?{left:'rightWidth',right:null}:explorer?defaultWorkspaceColumns:{left:'leftWidth',right:null});
 // A section is an Inspector panel only while it carries data-inspector-panel; the review page's Feedback
 // section lives in the review dialog instead and keeps its id without being a panel.
 const tabs=inspectorTabs.filter(tab=>require('inspector-'+tab,true)?.dataset.inspectorPanel===tab);if(!tabs.length&&!regions)throw new Error('Missing workspace element: inspector-'+inspectorTabs.join('|inspector-'));
 // The left column is a fixed header row (a leading `.left-header`, when the page has one) and one scrolling
 // body holding everything else, Settings included: the body is the column's only scroll container.
 const header=[...left.children].find(node=>node.className.split(' ').includes('left-header'))??null;
 const sourceList=document.createElement('div');sourceList.className='workspace-sources';sourceList.append(...[...left.childNodes].filter(node=>node!==header));left.append(sourceList);
 const settings=leftCollapse?null:document.createElement('section');
 const pairLanguage=settings&&ownerRoot?.dataset.ownerWorkspace==='compare'?workspaceLanguagePicker('settings-panel-language'):null;
 // The header holds the expand/collapse control; the body is hidden while collapsed (a workspace preference, default collapsed).
 const settingsToggle=settings&&document.createElement('button'),settingsBody=settings&&document.createElement('div');
 if(settings&&settingsToggle&&settingsBody){
 settings.className='workspace-settings';settings.setAttribute('aria-label','Settings');
 const settingsHeader=document.createElement('h2');settingsHeader.className='sticky-header settings-header';settingsToggle.type='button';settingsToggle.id='settings-toggle';settingsToggle.className='settings-toggle';settingsToggle.textContent='Settings';settingsToggle.setAttribute('aria-controls','settings-body');settingsBody.id='settings-body';settingsBody.className='settings-body';settingsHeader.append(settingsToggle);settings.append(settingsHeader,settingsBody);
 settingsBody.innerHTML='<label>Theme <select id="settings-theme" data-app-preference><option value="system">System</option><option value="dark">Dark</option><option value="light">Light</option></select></label><label><input id="settings-sync" data-app-preference type="checkbox">Sync cameras by default</label><label><input id="settings-idle" data-app-preference type="checkbox">Repeat</label><button id="settings-reset" type="button">Reset layout</button><p class="hint">Defaults apply to new inspections. Links and source drafts retain their explicit view.</p><p id="settings-state" class="hint" role="status"></p>';
 const sharedLanguage=options.language??require<HTMLSelectElement>('settings-language');
 if(!sharedLanguage.closest('header'))settingsBody.firstElementChild!.after(sharedLanguage.parentElement!);
 if(pairLanguage)settingsBody.firstElementChild!.after(labelledControl('Language ',pairLanguage));
 sourceList.append(settings);
 }
 const status=settings?require('settings-state'):null;
 const language=settings?(options.language??require<HTMLSelectElement>('settings-language')):null;
 const theme=settings?require<HTMLSelectElement>('settings-theme'):null,sync=settings?require<HTMLInputElement>('settings-sync'):null,idle=settings?require<HTMLInputElement>('settings-idle'):null;
 let languageMigrated=false;
 const store=new WorkspacePreferenceStore({onStatus:value=>{if(status)status.textContent=tr(value.detail);}});let desired={...store.get().panels};
 const stack=document.createElement('div');stack.className='workspace-stage-stack';for(const child of [...main.children])if(child!==inspector)stack.append(child);main.prepend(stack);
 const toolbar=stack.querySelector<HTMLElement>('.workspace-main-toolbar'),zoom=toolbar?.querySelector<HTMLElement>('#zoom-value');
 const rigPane=stage.querySelector<HTMLElement>('#rig-pane, #a-pane');
 const rigViewport=rigPane?.querySelector<HTMLElement>('#rig-viewport, #a-viewport');
 const referencePane=rigViewport?stage.querySelector<HTMLElement>('#reference-pane'):null;
 let rigPaneFloor:number|undefined;
 const syncStageRows=()=>{
  const stacked=referencePane&&!referencePane.hidden&&stage.dataset.orientation==='vertical';
  stage.style.gridTemplateRows=stacked&&rigPaneFloor!==undefined?`minmax(0,1fr) minmax(${rigPaneFloor}px,1fr)`:'';
 };
 const triggers=document.createElement('div');triggers.className='workspace-drawer-triggers';triggers.setAttribute('aria-label','Workspace panels');stack.prepend(triggers);
 const panels:Partial<Record<WorkspacePanel,HTMLElement>>={};if(columns.left)panels[columns.left]=left;if(columns.right&&explorer)panels[columns.right]=explorer;if(inspector)panels.inspectorHeight=inspector;
 const sides:Partial<Record<WorkspacePanel,'left'|'right'>>={};if(columns.left)sides[columns.left]='left';if(columns.right&&explorer)sides[columns.right]='right';
 const labels:Record<WorkspacePanel,string>={leftWidth:leftCollapse?'Review targets':'Sources and settings',rightWidth:explorerLeft||columns.left==='rightWidth'?'Parts and settings':'Parts explorer',inspectorHeight:'Inspector',communicationWidth:'Communication'};
 const handles={} as Record<WorkspacePanel,HTMLElement>,buttons={} as Record<WorkspacePanel,HTMLButtonElement>,disposers:(()=>void)[]=[];
 const present=Object.keys(panels) as WorkspacePanel[],node=(panel:WorkspacePanel)=>panels[panel]!;
 const bottom=options.bottomPanel,bottomBody=bottom?inspector!.querySelector<HTMLElement>('.inspector-body')!:null,bottomHeading=bottom?bottom.strip.parentElement!:null;
 // The communication panel: present while something is pending or after an explicit reveal (C, a pending ask).
 const communicationKey=columns.right==='communicationWidth'&&explorer?'communicationWidth' as const:null;let communicationRevealed=false;
 const communicationShown=()=>!!communicationKey&&(communicationRevealed||!!regions?.rightPending?.());
 const hasInterviewForm=()=>!!explorer&&!!communicationKey&&!!explorer.querySelector('[data-interview-main]');
 // A bottom panel with no view-controller block collapses to nothing; the stage takes the height.
 const controls=(node:HTMLElement):boolean=>[...node.children].some(child=>{const item=child as HTMLElement;if(item.hidden)return false;
  return item.tagName==='BUTTON'&&(item.dataset.blockTarget!==undefined||item.dataset.inspector!==undefined)&&!(item as HTMLButtonElement).disabled||controls(item);});
 const bottomEmpty=()=>!!bottom&&regions?.bottomBound?.()!==false&&!regions?.bottomHasControls?.()&&!controls(bottom.strip);
 for(const panel of present){
  const handle=document.createElement('div');handle.className='workspace-separator workspace-'+panel+(sides[panel]?' workspace-side-'+sides[panel]:'');handles[panel]=handle;
  if(sides[panel]==='left')node(panel).after(handle);else if(sides[panel]==='right')node(panel).before(handle);else inspector!.before(handle);
  const trigger=document.createElement('button');trigger.type='button';trigger.textContent=labels[panel];trigger.hidden=true;triggers.append(trigger);buttons[panel]=trigger;
  const targetPanel=leftCollapse&&panel===columns.left;
  const dialog=document.createElement('dialog');dialog.className='workspace-drawer';dialog.id='workspace-drawer-'+panel;dialog.dataset.panel=panel;const close=document.createElement('button');close.type='button';close.textContent=targetPanel?'Close':'Close '+labels[panel];close.className='workspace-drawer-close';
  // The drawer's header stays above its scrolling panel: title and the close action.
  const header=document.createElement('div');header.className='sticky-header workspace-drawer-header';const title=document.createElement('span');title.textContent=labels[panel];header.append(title,close);dialog.append(header);drawerHost.append(dialog);dialogs[panel]=dialog;
  if(leftCollapse&&targetPanel){
   const redock=(event:Event)=>{
    if(!leftCollapsed||allocateWorkspaceLayout(available,desired,columns).leftMode!=='panel')return;
    event.stopImmediatePropagation();leftCollapsed=false;layoutNow();leftCollapse.focus({preventScroll:true});
   };
   trigger.addEventListener('click',redock);
   disposers.push(()=>trigger.removeEventListener('click',redock));
  }
  const modal=()=>panel!==communicationKey||!hasInterviewForm();
  if(ownerRoot){
   const mark=()=>{if(!dialog.open)dialog.toggleAttribute('data-owner-modal',modal());};
   trigger.addEventListener('click',mark);
   disposers.push(()=>trigger.removeEventListener('click',mark));
  }
  disposers.push(bindWorkspaceDrawer({trigger,drawer:dialog,label:labels[panel],close,modal:()=>!ownerRoot&&modal()}));
 }
 if(ownerRoot){
  // The inspection is modal within its own stage. The outer target navigation remains reachable.
  const openModal=()=>ownerRoot.querySelector<HTMLDialogElement>(':scope>.workspace-drawer[data-owner-modal][open]');
  const inert=new Set<HTMLElement>();
  const unblock=()=>{for(const region of inert)region.inert=false;inert.clear();};
  const drawerChanged=new MutationObserver(()=>{
   if(!openModal()){unblock();return;}
   for(const region of ownerRoot.querySelectorAll<HTMLElement>(':scope>:is(.layout,.workspace-act-row,.status-bar)')){
    if(!region.inert){region.inert=true;inert.add(region);}
   }
  });
  for(const dialog of Object.values(dialogs))drawerChanged.observe(dialog,{attributes:true,attributeFilter:['open']});
  const closeOnEscape=(event:KeyboardEvent)=>{
   if(event.defaultPrevented||event.key!=='Escape')return;
   const drawer=openModal();if(!drawer)return;
   event.preventDefault();drawer.close();
  };
  ownerRoot.addEventListener('keydown',closeOnEscape);
  disposers.push(()=>{drawerChanged.disconnect();unblock();ownerRoot.removeEventListener('keydown',closeOnEscape);});
 }
 const bottomCollapseKey=bottom?`rig-review-bottom-collapsed/${bottom.kind}`:'';
 let collapsed=false;
 if(bottom){try{collapsed=localStorage.getItem(bottomCollapseKey)==='true';}catch{}}
 const memory=new InspectorScrollMemory();const active=():InspectorTab=>{const tab=selectedInspector(scope) as InspectorTab|undefined;return tab&&tabs.includes(tab)?tab:tabs[0]!;};
 let disposed=false,frame=0,applying=false,available:WorkspaceLayoutSpace={width:0,height:0},shownColumns:WorkspaceColumns=columns,effective=allocateWorkspaceLayout(available,desired,columns);
 let lastHeight=0,lastDesired=desired;
 let zoomFit:{before:number;after:number;controlsWidth:number;floor?:number}|undefined;
 const preferredToolbarWidth=(measurement:ReturnType<typeof measureToolbar>)=>{
  if(zoomFit&&(zoomFit.controlsWidth!==measurement.controlsWidth||measurement.width!==zoomFit.before&&measurement.width!==zoomFit.after))zoomFit=undefined;
  return Math.max(measurement.width,zoomFit?.floor??0);
 };
 const panelFor=(tab:InspectorTab)=>require('inspector-'+tab);
 const userByTab=new Map<InspectorTab,boolean>(),extentByTab=new Map<InspectorTab,string>(),extentOf=(panel:HTMLElement)=>`${panel.scrollWidth}:${panel.scrollHeight}:${panel.clientWidth}:${panel.clientHeight}`;
 const attached=()=>!ownerRoot||ownerRoot.isConnected;
 const capture=()=>{if(!tabs.length||!attached())return;const tab=active(),section=require('inspector-'+tab),panel=panelFor(tab),saved=memory.snapshot()[tab];if(!section.hidden&&(!saved||saved.x<=Math.max(0,panel.scrollWidth-panel.clientWidth)&&saved.y<=Math.max(0,panel.scrollHeight-panel.clientHeight)))memory.capture(tab,panel,false);};
 const restore=()=>{if(disposed||!tabs.length||!attached())return;const tab=active(),panel=panelFor(tab);if(panel.clientWidth>0||panel.clientHeight>0)extentByTab.set(tab,extentOf(panel));memory.restore(tab,panel);};
 const schedule=()=>{if(!disposed&&!frame&&attached())frame=requestAnimationFrame(()=>{frame=0;apply();});};
 const dock=(panel:WorkspacePanel,drawer:boolean)=>{
  const element=node(panel),dialog=dialogs[panel],trigger=buttons[panel];trigger.hidden=!drawer;handles[panel].hidden=drawer;
  if(bottom&&panel==='inspectorHeight'){
   trigger.hidden=true;handles[panel].hidden=drawer||collapsed;
   if(!drawer&&dialog.open)dialog.close();
   const target=drawer?dialog:inspector!;if(bottomBody!.parentElement!==target)target.append(bottomBody!);return;
  }
  if(drawer&&element.parentElement!==dialog){const focus=element.contains(document.activeElement);dialog.append(element);if(focus)trigger.focus({preventScroll:true});}
  if(!drawer&&element.parentElement===dialog){const focused=element.contains(document.activeElement)||document.activeElement===trigger;if(dialog.open)dialog.close();trigger.setAttribute('aria-expanded','false');if(sides[panel]==='left')layout.prepend(element);else if(sides[panel]==='right')layout.append(element);else main.append(element);if(focused){element.tabIndex=-1;element.focus({preventScroll:true});}}
 };
 const bindings=present.map(panel=>bindWorkspaceSeparator({element:handles[panel],panel,...(sides[panel]?{side:sides[panel]}:{}),controls:node(panel).id,label:leftCollapse&&panel===columns.left?labels[panel]:'Resize '+labels[panel],range:()=>workspaceResizeRange(available,desired,panel,shownColumns),resolveDesired:value=>workspaceResizeTarget(available,desired,panel,value,shownColumns),desired:()=>desired[panel],resize:value=>{desired={...desired,[panel]:value};apply();},commit:value=>store.update({panels:{[panel]:value}})}));
 function apply():void {
  if(disposed||applying||!attached())return;applying=true;
  try{
   const quiet=!!communicationKey&&!communicationShown(),shown:WorkspaceColumns={left:leftCollapsed?null:columns.left,right:quiet?null:columns.right};
   if(communicationKey){explorer!.hidden=quiet;handles[communicationKey].hidden=quiet;if(quiet){buttons[communicationKey].hidden=true;if(dialogs[communicationKey].open)dialogs[communicationKey].close();}}
   const width=Math.max(0,layout.clientWidth),height=layout.clientHeight;
   if(width!==available.width||height!==lastHeight||desired!==lastDesired||shown.right!==shownColumns.right)zoomFit=undefined;
   lastHeight=height;lastDesired=desired;shownColumns=shown;
   // Authored JSON can fill the same slot as the rig while Direction metadata stays above it.
   const chrome=[...stack.children].filter((node):node is HTMLElement=>node!==stage&&node.id!=='direction-authored-body'&&!(node as HTMLElement).hidden);
   const direction=rigPane&&!rigPane.hidden&&rigViewport&&!rigViewport.hidden&&!stage.hidden?chrome.find((node):node is HTMLDetailsElement=>node.id==='direction-panel'):undefined;
   const authored=direction?.querySelector<HTMLDetailsElement>('#direction-authored-keys');
   const rigStage=direction&&!(direction.open&&authored?.open&&!authored.hidden)?direction:undefined;
   const measurement=toolbar?measureToolbar(toolbar,zoom):null;
   available={width,height:0};
   if(measurement)available.toolbarWidth=preferredToolbarWidth(measurement);
   effective=allocateWorkspaceLayout(available,desired,shown);
   const mode=(panel:WorkspacePanel)=>effective[panel==='leftWidth'?'leftMode':panel==='rightWidth'?'rightMode':panel==='communicationWidth'?'communicationMode':'inspectorMode'];
   for(const panel of present)if(panel!=='inspectorHeight'&&!(quiet&&panel===communicationKey))dock(panel,mode(panel)!=='panel');
   if(leftCollapse){leftCollapse.hidden=mode(columns.left!)!=='panel';leftCollapse.setAttribute('aria-expanded','true');}
   const gap=workspaceMinimums.separator,side=(key:WorkspaceColumns['left'])=>key&&mode(key)==='panel'?{width:effective[key],separator:gap}:{width:0,separator:0},l=side(shown.left),r=side(shown.right);
   layout.style.setProperty('--workspace-columns',`${l.width}px ${l.separator}px minmax(0,1fr) ${r.separator}px ${r.width}px`);
   const empty=!inspector||bottomEmpty();if(inspector)inspector.hidden=empty;
   let stackMinimum=0;
   if(rigStage){
    // Measure wrapped chrome at the new width after opening or closing Comments.
    const stageStyle=getComputedStyle(stage),paneBorder=blockBorders(getComputedStyle(rigPane!));
    const stageInsets=pixels(stageStyle.paddingTop)+pixels(stageStyle.paddingBottom)+blockBorders(stageStyle)+paneBorder;
    stage.style.minHeight=`${workspaceMinimums.stageHeight+stageInsets}px`;
    stage.style.flexBasis=stage.style.minHeight;
    rigPaneFloor=workspaceMinimums.stageHeight+paneBorder;
    syncStageRows();
    const directionStyle=getComputedStyle(rigStage);
    const fixedChrome=chrome.reduce((sum,node)=>{
     if(node===rigStage)return sum;
     if(node.id!=='turn-pad-host')return sum+boxHeight(node);
     const style=getComputedStyle(node);
     return sum+Math.min(pixels(style.maxHeight),preferredChromeHeight(node,style));
    },0);
    const directionHeight=preferredChromeHeight(rigStage,directionStyle),directionMaxFraction=pixels(directionStyle.maxHeight)/100;
    stackMinimum=workspaceStageStackMinimum(fixedChrome,stageInsets,directionHeight,directionMaxFraction);
    available.height=Math.max(0,height-stackMinimum+workspaceMinimums.stageHeight);
    const inspectorRoom=height-stackMinimum-gap,nominalInspectorMin=panelBounds.inspectorHeight.min;
    if(bottomHeading&&!empty&&inspectorRoom>0&&inspectorRoom<nominalInspectorMin){
     // Test the legacy allocator from its compact row, where Direction has the most room.
     const compactHeight=boxHeight(bottomHeading);
     const legacyDirection=Math.min(directionHeight,Math.max(0,height-compactHeight)*directionMaxFraction);
     const legacyInspectorRoom=height-fixedChrome-legacyDirection-workspaceMinimums.stageHeight-gap;
     available.keepInspectorDocked=legacyInspectorRoom>=nominalInspectorMin&&inspectorRoom>compactHeight+blockBorders(getComputedStyle(inspector!));
    }
    stack.dataset.rigStageFloor='true';
   }else if(stack.dataset.rigStageFloor){
    delete stack.dataset.rigStageFloor;
    stage.style.flexBasis='';
    stage.style.minHeight='';
    rigPaneFloor=undefined;
    syncStageRows();
   }
   // The toolbar and drawer triggers can change height once the new columns are in place.
   if(!rigStage)available.height=Math.max(0,height-chrome.reduce((sum,node)=>sum+boxHeight(node),0));
   effective=allocateWorkspaceLayout(available,desired,shown);
   if(inspector)dock('inspectorHeight',effective.inspectorMode==='drawer');
   let bottomHeight=inspector?effective.inspectorHeight:0;
   if(bottom){
    const compact=collapsed||effective.inspectorMode==='drawer';bottomBody!.hidden=collapsed;
    if(bottom.act.parentElement!==bottom.actHome)bottom.actHome.append(bottom.act);
    const collapseLabel=tr(collapsed?'Expand bottom panel':'Collapse bottom panel');
    inspector!.dataset.collapsed=String(compact);bottom.collapse.setAttribute('aria-expanded',String(!collapsed));bottom.collapse.textContent=collapsed?'⌃':'⌄';bottom.collapse.setAttribute('aria-label',collapseLabel);bottom.collapse.setAttribute('title',collapseLabel);
    if(compact)bottomHeight=boxHeight(bottomHeading!);
   }
   if(empty&&inspector){handles.inspectorHeight.hidden=true;bottomHeight=0;}
   const bottomGap=effective.inspectorMode==='panel'&&!collapsed&&!empty?gap:0;
   // A compact heading still occupies a grid row. Its actual height sets the space available for scrolling chrome.
   if(rigStage)stack.dataset.stageChromeScroll=String(!bottomGap&&height-bottomHeight<stackMinimum);
   main.style.gridTemplateRows=`minmax(0,1fr) ${bottomGap}px ${bottomHeight}px`;
   let stageMinimumSatisfied=effective.stageMinimumSatisfied;
   if(rigStage){
    const viewport=rigViewport!.getBoundingClientRect(),bounds=stack.getBoundingClientRect();
    const visibleHeight=Math.min(viewport.bottom,bounds.bottom)-Math.max(viewport.top,bounds.top);
    stageMinimumSatisfied=width>=workspaceMinimums.stageWidth&&visibleHeight>=workspaceMinimums.stageHeight;
   }
   layout.dataset.stageMinimum=String(stageMinimumSatisfied);for(const binding of bindings)binding.refresh();
   const previousZoom=zoom?.textContent;
   options.changed();
   // A fitted image can cross a zoom digit boundary when the Parts drawer trigger takes height.
   // If Fit reverses its previous width change, keep the wider reading until the inputs change.
   if(toolbar&&measurement&&!zoomFit?.floor&&previousZoom!==zoom?.textContent){
    const fitted=measureToolbar(toolbar,zoom);
    if(measurement.controlsWidth===fitted.controlsWidth&&measurement.width!==fitted.width){
     const reverses=zoomFit?.before===fitted.width&&zoomFit.after===measurement.width;
     zoomFit={before:measurement.width,after:fitted.width,controlsWidth:measurement.controlsWidth};
     if(reverses)zoomFit.floor=Math.max(measurement.width,fitted.width);
    }
   }
   restore();
  }finally{applying=false;}
 }
 const renderSettings=()=>{const value=store.get();
  if(!settings||!settingsToggle||!settingsBody||!status||!language||!theme||!sync||!idle)return;
  // A stored or default 'system' becomes the browser's language once (ko → ko, else en) and is kept (#873).
  const shown=value.language==='system'?resolveLanguage('system'):value.language;
  if(value.language==='system'&&!languageMigrated){languageMigrated=true;store.update({language:shown});}
  if(!ownerRoot)setLanguagePreference(shown);
  settingsToggle.setAttribute('aria-expanded',String(!value.settingsCollapsed));settingsBody.hidden=value.settingsCollapsed;settings.dataset.collapsed=String(value.settingsCollapsed);theme.value=options.currentTheme?.()??value.theme;language.value=ownerRoot?getLanguage():getLinkLanguage()??shown;sync.checked=value.defaultCameraSync;idle.checked=value.defaultIdleRepeat;status.textContent=tr(store.status().detail);};
 const revealInspector=()=>{
  if(!inspector)return;
  if(bottom&&collapsed){collapsed=false;try{localStorage.setItem(bottomCollapseKey,'false');}catch{}apply();}
  if(effective.inspectorMode==='drawer'&&!dialogs.inspectorHeight.open){for(const dialog of Object.values(dialogs))if(dialog.open)dialog.close();buttons.inspectorHeight.click();if(bottom)apply();}
 };
 const layoutNow=()=>{if(disposed)return;if(frame){cancelAnimationFrame(frame);frame=0;}apply();};
 const concealCommunication=()=>{
  if(!communicationKey||!communicationRevealed)return;communicationRevealed=false;
  if(dialogs[communicationKey].open)dialogs[communicationKey].close();layoutNow();
 };
 const revealCommunication=()=>{
  if(!communicationKey)return;communicationRevealed=true;layoutNow();
  if(effective.communicationMode==='drawer'&&!dialogs[communicationKey].open){for(const dialog of Object.values(dialogs))if(dialog.open)dialog.close();buttons[communicationKey].click();}
 };
 if(bottom){
  const closed=()=>{if(disposed||dialogs.inspectorHeight.open)return;apply();bottom.strip.querySelector<HTMLButtonElement>('[aria-selected=true]')?.focus({preventScroll:true});};
  dialogs.inspectorHeight.addEventListener('close',closed);
  bottom.collapse.onclick=()=>{capture();collapsed=!collapsed;try{localStorage.setItem(bottomCollapseKey,String(collapsed));}catch{}if(dialogs.inspectorHeight.open)dialogs.inspectorHeight.close();apply();if(!collapsed)revealInspector();};
  disposers.push(()=>{bottom.collapse.onclick=null;dialogs.inspectorHeight.removeEventListener('close',closed);});
 }
 if(leftCollapse&&columns.left){
  const trigger=buttons[columns.left];
  leftCollapse.setAttribute('aria-controls',sourceList.id='workspace-left-body');
  leftCollapse.onclick=()=>{leftCollapsed=true;layoutNow();trigger.focus({preventScroll:true});};
  disposers.push(()=>{leftCollapse.onclick=null;});
 }
 if(theme&&language&&sync&&idle&&settingsToggle){
  theme.onchange=()=>{store.update({theme:theme.value as WorkspaceTheme});options.defaultTheme(store.get().theme);};sync.onchange=()=>{store.update({defaultCameraSync:sync.checked});};idle.onchange=()=>{store.update({defaultIdleRepeat:idle.checked});};require<HTMLButtonElement>('settings-reset').onclick=()=>store.resetLayout();settingsToggle.onclick=()=>{store.update({settingsCollapsed:!store.get().settingsCollapsed});};
  const chooseLanguage=(picker:HTMLSelectElement,save:boolean)=>{
   const value=picker.value as WorkspaceLanguage;
   setLinkLanguage(null);
   if(save)store.update({language:value});
   setLanguagePreference(save?store.get().language:value);
  };
  language.onchange=()=>chooseLanguage(language,!ownerRoot);
  if(pairLanguage)pairLanguage.onchange=()=>chooseLanguage(pairLanguage,true);
  if(ownerRoot){
   const syncLanguage=(value:string)=>{language.value=value;if(pairLanguage)pairLanguage.value=value;};
   const offLanguage=onLanguageChange(syncLanguage);syncLanguage(getLanguage());
   disposers.push(()=>{offLanguage();language.onchange=null;if(pairLanguage)pairLanguage.onchange=null;});
  }
 }
 bindDomI18n(document);const unsubscribe=store.subscribe(value=>{desired={...value.panels};renderSettings();schedule();});renderSettings();
 for(const tab of tabs){
  const panel=panelFor(tab);let timer:ReturnType<typeof setTimeout>|undefined;
  const intent=()=>{userByTab.set(tab,true);if(timer)clearTimeout(timer);timer=setTimeout(()=>{userByTab.set(tab,false);},600);};const scrolled=()=>{
   if(!userByTab.get(tab))return;const saved=memory.snapshot()[tab]??{x:0,y:0};
   const expected={x:Math.min(saved.x,Math.max(0,panel.scrollWidth-panel.clientWidth)),y:Math.min(saved.y,Math.max(0,panel.scrollHeight-panel.clientHeight))};
   // Scroll steps precede animation frames. An actual new user offset may cancel
   // a queued restore; the restore's own expected clamp must retain its desire.
   if(panel.scrollLeft!==expected.x||panel.scrollTop!==expected.y)memory.capture(tab,panel,true);
  };
  for(const type of ['wheel','pointerdown','touchstart','keydown','click'])panel.addEventListener(type,intent,{passive:true,capture:true});panel.addEventListener('scroll',scrolled,{passive:true});
  const content=new MutationObserver(()=>{if(panel.clientWidth<=0&&panel.clientHeight<=0)return;const next=extentOf(panel);if(next!==extentByTab.get(tab)){extentByTab.set(tab,next);if(tab===active())restore();}});content.observe(panel,{childList:true,subtree:true});
  disposers.push(()=>{if(timer)clearTimeout(timer);for(const type of ['wheel','pointerdown','touchstart','keydown','click'])panel.removeEventListener(type,intent,{capture:true});panel.removeEventListener('scroll',scrolled);content.disconnect();});
 }
 const observer=new ResizeObserver(schedule);observer.observe(layout);
 if(toolbar){
  const toolbarWatch=new MutationObserver(()=>{
   // A redraw can write the same readout again. Only a different intrinsic width needs new geometry.
   if(!disposed&&!frame&&preferredToolbarWidth(measureToolbar(toolbar,zoom))!==available.toolbarWidth)schedule();
  });
  toolbarWatch.observe(toolbar,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['hidden','class','style']});
  const metricsChanged=()=>{zoomFit=undefined;schedule();};
  const offLanguage=onLanguageChange(metricsChanged);
  document.fonts?.addEventListener('loadingdone',metricsChanged);
  disposers.push(()=>{toolbarWatch.disconnect();offLanguage();document.fonts?.removeEventListener('loadingdone',metricsChanged);});
 }
 if(rigPane&&bottomHeading)observer.observe(bottomHeading);
 // A region above the stage that is shown or hidden (the chest editor bar, #1035) lays the workspace out before the
 // next frame, so the stage is never drawn under its minimum with a stale allocation.
 const watchChrome=(node:Element)=>{
  if(node===stage)return;
  observer.observe(node);
  chromeWatch.observe(node,{attributes:true,attributeFilter:node.id==='direction-panel'?['hidden','open']:['hidden']});
  if(node.id==='direction-panel'||node.id==='turn-pad-host')for(const child of node.children)observer.observe(child);
  if(node.id==='direction-panel'){
   const keys=node.querySelector('#direction-authored-keys');
   if(keys)chromeWatch.observe(keys,{attributes:true,attributeFilter:['hidden','open']});
  }
 };
 const chromeWatch=new MutationObserver(records=>{
  for(const record of records)if(record.type==='childList'){
   for(const node of record.removedNodes)if(node instanceof Element){
    observer.unobserve(node);
    if(node.id==='direction-panel'||node.id==='turn-pad-host')for(const child of node.children)observer.unobserve(child);
   }
   for(const node of record.addedNodes)if(node instanceof Element)watchChrome(node);
  }
  if(!applying)layoutNow();
 });
 chromeWatch.observe(stack,{childList:true});
 for(const node of stack.children)watchChrome(node);
 if(rigPane)chromeWatch.observe(rigPane,{attributes:true,attributeFilter:['hidden']});
 if(rigViewport)chromeWatch.observe(rigViewport,{attributes:true,attributeFilter:['hidden']});
 chromeWatch.observe(stage,{attributes:true,attributeFilter:['hidden']});
 if(referencePane){
  const stageRowsWatch=new MutationObserver(()=>{if(rigPaneFloor!==undefined)syncStageRows();});
  stageRowsWatch.observe(stage,{attributes:true,attributeFilter:['data-orientation']});
  stageRowsWatch.observe(referencePane,{attributes:true,attributeFilter:['hidden']});
  disposers.push(()=>stageRowsWatch.disconnect());
 }
 for(const tab of tabs)observer.observe(panelFor(tab));
 const resumed=()=>{if(!document.hidden)store.refresh();};document.addEventListener('visibilitychange',resumed);schedule();
 return {defaults:()=>store.get(),beforeTab:capture,afterTab:restore,scroll:()=>{capture();return JSON.stringify(memory.snapshot());},restoreScroll(value){if(typeof value!=='string')return;memory.replace(JSON.parse(value));restore();},revealInspector,revealCommunication,concealCommunication,layoutNow,refresh:schedule,element:id=>require(id,true)??null,
  async settle(){layoutNow();await settleAnimationFrames();if(!disposed)apply();},
  dispose(){if(disposed)return;capture();disposed=true;if(frame)cancelAnimationFrame(frame);observer.disconnect();chromeWatch.disconnect();document.removeEventListener('visibilitychange',resumed);unsubscribe();for(const binding of bindings)binding.dispose();for(const dispose of disposers)dispose();for(const dialog of Object.values(dialogs)){if(dialog.open)dialog.close();dialog.remove();}memory.dispose();store.dispose();}
 };
}
