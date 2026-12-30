import {panelMake,actionButton,type InspectorTabRow} from './view-controls.ts';
import {tr,onLanguageChange,setSourceText,setSourceAttribute} from './i18n.ts';
import {bindPopupMenu} from './inspector-popup.ts';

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
