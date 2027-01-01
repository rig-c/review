import {onLanguageChange,tr} from './i18n.ts';
import {actionButton,labelledControl,panelMake} from './view-controls.ts';

/** Header availability belongs to the shared shell, independently of the removed step chips. */
export function bindHeaderModeAvailability(options:{model:boolean;preRig?:boolean;parts?:boolean;root?:Pick<Document,'querySelectorAll'>}):()=>void {
 const root=options.root??document,reason=options.preRig?'RIG_VERSION_UNAVAILABLE: this draft has no recorded rig review package.':!options.model?'MODEL_UNAVAILABLE: no compiled model is supplied in this inspection.':null;
 if(!reason)return ()=>{};
 const modes=[...root.querySelectorAll<HTMLButtonElement>('[data-mode]')].map(button=>({button,disabled:button.disabled,title:button.getAttribute('title'),description:button.getAttribute('aria-description'),pressed:button.getAttribute('aria-pressed')}));
 const render=()=>{
  const text=tr(reason);
  for(const {button}of modes){
   if(options.parts&&button.dataset.mode==='rig')continue;
   if(!button.disabled)button.disabled=true;
   if(button.getAttribute('title')!==text)button.setAttribute('title',text);
   if(button.getAttribute('aria-description')!==text)button.setAttribute('aria-description',text);
   if(button.getAttribute('aria-pressed')!=='false')button.setAttribute('aria-pressed','false');
  }
 };
 const refuse=(event:Event)=>{event.preventDefault();event.stopImmediatePropagation();render();};
 const observer=new MutationObserver(render);for(const {button}of modes){observer.observe(button,{attributes:true,attributeFilter:['aria-pressed']});button.addEventListener('click',refuse,true);}
 const off=onLanguageChange(render);render();
 return ()=>{off();observer.disconnect();for(const {button,disabled,title,description,pressed}of modes){button.removeEventListener('click',refuse,true);button.disabled=disabled;if(title===null)button.removeAttribute('title');else button.setAttribute('title',title);if(description===null)button.removeAttribute('aria-description');else button.setAttribute('aria-description',description);if(pressed===null)button.removeAttribute('aria-pressed');else button.setAttribute('aria-pressed',pressed);}};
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
export function workspaceLanguagePicker(id:string):HTMLSelectElement {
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
