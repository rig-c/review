import {inspectorSource} from './helpers/inspector-source.ts';
import {controllerSource} from './helpers/rig-controller-source.ts';
import {enCatalog} from '../web/catalog-en.ts';
import {koCatalog} from '../web/catalog-ko.ts';
import {createRigViewControls} from './helpers/rig-view-controls.ts';
import {composedRigMarkup} from './helpers/workspace-status-dom.ts';
import {getLanguage,getLanguagePreference,getLinkLanguage,setLanguagePreference,setLinkLanguage,t} from '../web/i18n.ts';
import {mountRigInspector,mountBottomPanel,mountActBar,type ActSaveKind} from '../web/inspector-blocks.ts';
import { rigWorkspaceMarkup, rigReviewDialogMarkup, rigLayerControlsMarkup, sharedCommentMarkup } from '../src/rig-workspace-markup.ts';
import {expect,test} from 'bun:test';
import {workspaceResizeRange,workspaceResizeTarget,bindWorkspaceUI,mountCommunicationDock} from '../web/workspace-ui.ts';
import {attachStageCommentList} from '../web/stage-comments.ts';
import { bindInspectorTabs } from '../web/view-controls.ts';
import {allocateWorkspaceLayout} from '../web/workspace-layout.ts';
import {workspacePreferenceKey,WorkspacePreferenceStore} from '../web/workspace-preferences.ts';
import type {InterviewSet} from '../src/interview-project.ts';

test('compressed sidebar handles advertise reachable sizes and invert allocator without drift',()=>{
 const available={width:700,height:500},desired={leftWidth:420,rightWidth:550,inspectorHeight:500};
 for(const panel of ['leftWidth','rightWidth','inspectorHeight'] as const){
  const range=workspaceResizeRange(available,desired,panel);expect(range.min).toBeLessThanOrEqual(range.value);expect(range.max).toBeGreaterThanOrEqual(range.value);
  for(const fraction of [0,.1,.5,.9,1]){const target=range.min+(range.max-range.min)*fraction,changed=workspaceResizeTarget(available,desired,panel,target),actual=allocateWorkspaceLayout(available,{...desired,[panel]:changed});expect(actual[panel]).toBeCloseTo(target,8);}
 }
 const narrow={width:390,height:300};expect(workspaceResizeRange(narrow,desired,'rightWidth').enabled).toBe(false);expect(workspaceResizeTarget(narrow,desired,'rightWidth',0)).toBe(550);expect(desired).toEqual({leftWidth:420,rightWidth:550,inspectorHeight:500});
});

/** Minimal DOM host exercises the real UI coordinator; it does not claim browser layout/focus acceptance. */
class Host extends EventTarget {
 id='';tagName:string;parentElement:Host|null=null;children:Host[]=[];dataset:Record<string,string>={};attrs=new Map<string,string>();hidden=false;tabIndex=-1;value='';checked=false;open=false;textContent='';scrollLeft=0;scrollTop=0;scrollWidth=1200;scrollHeight=1400;clientWidth=1200;clientHeight=800;captured=new Set<number>();
 style={touchAction:'',gridTemplateRows:'',values:new Map<string,string>(),setProperty(name:string,value:string){this.values.set(name,value);}};
 classes=new Set<string>();classList={add:(name:string)=>this.classes.add(name),contains:(name:string)=>this.classes.has(name)};
 constructor(tag='div'){super();this.tagName=tag.toUpperCase();}
 get className(){return [...this.classes].join(' ');}set className(value:string){this.classes=new Set(value.split(' '));}
 get childNodes(){return this.children;}
 get firstElementChild(){return this.children[0]??null;}
 closest(selector:string):Host|null {return this.tagName.toLowerCase()===selector?this:this.parentElement?.closest(selector)??null;}
 remove(node?:Host){if(!node){this.parentElement?.remove(this);return;}this.children=this.children.filter(n=>n!==node);node.parentElement=null;}
 replaceChildren(...nodes:Host[]){for(const child of [...this.children])this.remove(child);this.append(...nodes);}
 append(...nodes:(Host|string)[]){for(const value of nodes){const node=typeof value==='string'?Object.assign(new Host('#text'),{textContent:value}):value;node.parentElement?.remove(node);node.parentElement=this;this.children.push(node);}}
 prepend(...nodes:Host[]){for(const node of [...nodes].reverse()){node.parentElement?.remove(node);node.parentElement=this;this.children.unshift(node);}}
 before(node:Host){const parent=this.parentElement!;node.parentElement?.remove(node);node.parentElement=parent;parent.children.splice(parent.children.indexOf(this),0,node);}
 after(node:Host){const parent=this.parentElement!;node.parentElement?.remove(node);node.parentElement=parent;parent.children.splice(parent.children.indexOf(this)+1,0,node);}
 contains(node:unknown):boolean{return node===this||this.children.some(n=>n.contains(node));}
 all():Host[]{return this.children.flatMap(n=>[n,...n.all()]);}
 querySelector(selector:string):Host|null {return this.all().find(n=>selector.startsWith('.')?n.classes.has(selector.slice(1)):selector.startsWith('#')?n.id===selector.slice(1):selector.startsWith('label[for=')?n.tagName==='LABEL'&&n.attrs.get('for')==='review-status':selector==='main'?n.tagName==='MAIN':selector==='[data-interview-main]'?n.dataset.interviewMain!==undefined:selector.includes('aria-selected=true')&&n.attrs.get('aria-selected')==='true'||selector.includes('aria-pressed=true')&&n.attrs.get('aria-pressed')==='true')??null;}
 set innerHTML(value:string){this.children=[];for(const match of value.matchAll(/<(select|input|button|p)[^>]*id="([^"]+)"[^>]*>/g)){const n=new Host(match[1]);n.id=match[2]!;if(match[0].includes('data-app-preference'))n.attrs.set('data-app-preference','');this.append(n);}}
 getAttribute(name:string){return this.attrs.get(name)??null;}setAttribute(name:string,value:string){this.attrs.set(name,value);}removeAttribute(name:string){this.attrs.delete(name);}
 getBoundingClientRect(){return {width:this.clientWidth,height:this.classes.has('workspace-drawer-triggers')?0:this.clientHeight};}
 focus(){hostDocument.activeElement=this;}
 click(){this.dispatchEvent(new Event('click'));const action=(this as unknown as {onclick?:()=>void}).onclick;action?.();}
 modal=false;
 showModal(){this.open=true;this.modal=true;this.focus();}show(){this.open=true;this.modal=false;}close(){this.open=false;this.dispatchEvent(new Event('close'));}
 setPointerCapture(id:number){this.captured.add(id);}hasPointerCapture(id:number){return this.captured.has(id);}releasePointerCapture(id:number){this.captured.delete(id);}
}
let hostDocument:{activeElement:Host|null};
function openHost(options:{ownedRoot?:boolean;nonRig?:boolean;explicitRegions?:boolean;explorerLeft?:boolean;tabs?:string[];currentTheme?:()=>'system'|'dark'|'light';leftHeader?:boolean;pressed?:boolean;direction?:boolean;bottomPanel?:boolean;kind?:string;stored?:Record<string,string>;communication?:{pending:()=>boolean;bound?:()=>boolean}}={}){
 const body=new Host('body'),layout=new Host(),main=new Host('main'),left=new Host('aside'),right=new Host('aside'),stage=new Host(),inspector=new Host(),heading=new Host();layout.className='layout';left.className='left-panel';right.id='parts-explorer';stage.id='stage-layout';inspector.className='inspector';heading.clientHeight=30;if(options.communication)right.id='workspace-communication';
 const language=new Host('select');language.id='settings-language';const languageLabel=new Host('label');languageLabel.append(language);body.append(languageLabel);
 const tabs=options.tabs??['view','rig','playback','feedback'],panels={} as Record<string,Host>;for(const tab of tabs){const panel=new Host('section'),button=new Host('button');panel.id='inspector-'+tab;panel.dataset.inspectorPanel=tab;panel.hidden=tab!==tabs[0];panel.clientHeight=200;panel.clientWidth=500;button.dataset.inspector=tab;button.attrs.set(options.pressed?'aria-pressed':'aria-selected',String(tab===tabs[0]));panels[tab]=panel;if(options.pressed){button.dataset.mode=tab;body.append(button);inspector.append(panel);}else inspector.append(button,panel);}
 let bottomPanel:{kind:string;strip:Host;act:Host;actHome:Host;collapse:Host}|undefined,bottomBody:Host|undefined;
 if(options.bottomPanel){
  const strip=new Host('nav'),bottomHeading=new Host(),act=new Host(),actHome=new Host(),collapse=new Host('button');bottomBody=new Host();bottomBody.className='inspector-body';bottomHeading.clientHeight=30;
  for(const child of [...inspector.children])if(child.dataset.inspector)strip.append(child);else bottomBody.append(child);
  actHome.id='workspace-act-row';act.id='workspace-review-act';actHome.append(act);bottomHeading.append(strip,collapse);inspector.append(bottomHeading,bottomBody);body.prepend(actHome);bottomPanel={kind:options.kind??'rig',strip,act,actHome,collapse};
 }
 main.append(heading,stage,inspector);
 if(options.direction){
  layout.clientWidth=1440;layout.clientHeight=969;heading.clientHeight=80;
  const direction=new Host('details'),keys=new Host('details'),body=new Host('pre');
  direction.id='direction-panel';direction.open=true;direction.clientHeight=246;
  keys.id='direction-authored-keys';direction.append(keys);body.id='direction-authored-body';stage.before(direction);stage.before(body);body.clientHeight=0;
 }
if(options.leftHeader){const header=new Host(),strip=new Host('details');header.className='left-header parts-header';strip.id='package-context';left.append(header,strip);}if(options.nonRig){stage.id='parts-stage';layout.append(left,main);}else if(options.explorerLeft){left.append(right);layout.append(left,main);}else layout.append(left,main,right);body.append(layout);
 const ownedRoot=new Host();ownedRoot.id='app';if(options.ownedRoot){ownedRoot.append(...body.children);body.append(ownedRoot);}
 const values=new Map<string,string>(Object.entries(options.stored??{})),events=new EventTarget(),frames=new Map<number,()=>void>(),mutations:(()=>void)[]=[];let handle=0;
 const document=Object.assign(new EventTarget(),{body,hidden:false,activeElement:null as Host|null,getElementById:(id:string)=>body.all().find(n=>n.id===id)??null,querySelector:(selector:string)=>body.querySelector(selector),createElement:(tag:string)=>new Host(tag)});hostDocument=document;
 const globals={document,window:events,localStorage:{getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>values.set(key,value)},requestAnimationFrame:(callback:()=>void)=>{frames.set(++handle,callback);return handle;},cancelAnimationFrame:(id:number)=>frames.delete(id),ResizeObserver:class{observe(){}disconnect(){}},MutationObserver:class{constructor(callback:()=>void){mutations.push(callback);}observe(){}disconnect(){}}};
 const old=new Map<string,PropertyDescriptor|undefined>();for(const [key,value]of Object.entries(globals)){old.set(key,Object.getOwnPropertyDescriptor(globalThis,key));Object.defineProperty(globalThis,key,{value,configurable:true,writable:true});}
 let changed=0,currentTheme='dark';const ui=bindWorkspaceUI({...(options.ownedRoot?{root:ownedRoot as unknown as HTMLElement}:{}),...(options.nonRig||options.explicitRegions||options.communication?{regions:{layout,left,main,stage,bottom:inspector,...(options.explicitRegions?{columns:{left:'rightWidth',right:null}}:{}),...(options.communication?{right,columns:{left:'rightWidth',right:'communicationWidth'},rightPending:options.communication.pending,...(options.communication.bound?{bottomBound:options.communication.bound}:{})}:{})} as unknown as NonNullable<Parameters<typeof bindWorkspaceUI>[0]['regions']>}:{}),changed:()=>changed++,defaultTheme:value=>{currentTheme=value;},...(options.currentTheme?{currentTheme:options.currentTheme}:{}),...(bottomPanel?{bottomPanel:bottomPanel as unknown as Parameters<typeof bindWorkspaceUI>[0]['bottomPanel']}:{})});
 const flush=()=>{for(let i=0;i<5;i++){const pending=[...frames.values()];frames.clear();for(const run of pending)run();}};flush();
 const tabBinding=bottomPanel?bindInspectorTabs(()=>ui.afterTab(),()=>ui.beforeTab(),{
  tabs:bottomPanel.strip.children.map(button=>({id:button.dataset.inspector!,button:button as unknown as HTMLButtonElement,panels:[panels[button.dataset.inspector!] as unknown as HTMLElement],attribute:'aria-selected' as const})),
  panels:Object.values(panels) as unknown as HTMLElement[],initialize:true,reveal:()=>ui.revealInspector(),
 }):undefined;
 const get=(id:string)=>document.getElementById(id)!;
 const choose=(id:string,value:string|boolean)=>{const node=get(id);if(typeof value==='boolean')node.checked=value;else node.value=value;(node as unknown as {onchange:()=>void}).onchange();};
 return {ui,get,choose,values,layout,main,heading,inspector,right,mutate:()=>{for(const run of mutations as ((records:unknown[])=>void)[])run([]);},ownedRoot,panels,flush,tabBinding,bottomPanel,bottomBody,dom:()=>body.all().map(node=>({tag:node.tagName,id:node.id,className:node.className,parent:node.parentElement?.id,text:node.textContent,hidden:node.hidden,attrs:[...node.attrs]})),focus:()=>document.activeElement,changed:()=>changed,theme:()=>currentTheme,events,activate(tab:string){ui.beforeTab();for(const node of [...inspector.children,...body.children])if(node.dataset.inspector)node.attrs.set(options.pressed?'aria-pressed':'aria-selected',String(node.dataset.inspector===tab));for(const [name,node]of Object.entries(panels))node.hidden=name!==tab;ui.afterTab();flush();},close(){tabBinding?.dispose();ui.dispose();for(const [key,value]of old)if(value)Object.defineProperty(globalThis,key,value);else Reflect.deleteProperty(globalThis,key);}};
}

test('Settings changes future sync/idle defaults only; transient source state and Reset remain independent',()=>{
 const app=openHost();try{
  const held={cameraSync:false,idleRepeat:false,time:.75,part:'held'},before=structuredClone(held);app.choose('settings-sync',false);app.choose('settings-idle',false);expect(held).toEqual(before);expect(app.ui.defaults()).toMatchObject({defaultCameraSync:false,defaultIdleRepeat:false});expect(app.theme()).toBe('dark');
  app.choose('settings-theme','light');expect(app.theme()).toBe('light');
  app.choose('settings-language','ko');expect(app.ui.defaults().language).toBe('ko');expect(held).toEqual(before);
  const other=new WorkspacePreferenceStore({storage:{getItem:key=>app.values.get(key)??null,setItem:(key,value)=>app.values.set(key,value)},events:null,writer:'other'});other.update({panels:{leftWidth:400,rightWidth:500}});const event=new Event('storage');Object.assign(event,{key:workspacePreferenceKey,newValue:app.values.get(workspacePreferenceKey)});app.events.dispatchEvent(event);app.flush();expect(app.ui.defaults().panels.leftWidth).toBe(400);expect(held).toEqual(before);
  app.get('settings-reset').click();expect(app.ui.defaults()).toMatchObject({theme:'light',language:'ko',defaultCameraSync:false,defaultIdleRepeat:false,panels:{leftWidth:170,rightWidth:260,inspectorHeight:240}});expect(held).toEqual(before);
  other.dispose();
 }finally{app.close();}
});

function withNavigator<T>(languages:string[],run:()=>T):T {
 const old=Object.getOwnPropertyDescriptor(globalThis,'navigator');Object.defineProperty(globalThis,'navigator',{value:{languages,language:languages[0]},configurable:true,writable:true});
 try{return run();}finally{if(old)Object.defineProperty(globalThis,'navigator',old);else Reflect.deleteProperty(globalThis,'navigator');}
}
const storedLanguage=(values:Map<string,string>)=>JSON.parse(values.get(workspacePreferenceKey)!).language;

test('#873 first visit takes the browser language once and stores it: ko → ko, anything else → en',()=>{
 for(const [languages,expected] of [[['ko-KR','en'],'ko'],[['en-US'],'en'],[['fr-FR','ko'],'en']] as const)withNavigator([...languages],()=>{
  const app=openHost();try{expect(app.ui.defaults().language).toBe(expected);expect(storedLanguage(app.values)).toBe(expected);expect(app.get('settings-language').value).toBe(expected);}finally{app.close();}
 });
 // Once stored, a later visit keeps the choice whatever the browser says.
 const values=new Map<string,string>();withNavigator(['ko'],()=>{const app=openHost();try{app.choose('settings-language','en');for(const [k,v]of app.values)values.set(k,v);}finally{app.close();}});
 withNavigator(['ko'],()=>{const app=openHost({stored:Object.fromEntries(values)});try{expect(app.ui.defaults().language).toBe('en');expect(app.get('settings-language').value).toBe('en');}finally{app.close();}});
});

test('#873 a stored "system" choice from before migrates to the browser language on load',()=>{
 const values=new Map<string,string>();const store=new WorkspacePreferenceStore({storage:{getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value)},events:null,writer:'before'});store.update({language:'ko'});store.update({language:'system'});store.dispose();
 expect(storedLanguage(values)).toBe('system');
 withNavigator(['ko-KR'],()=>{const app=openHost({stored:Object.fromEntries(values)});try{expect(app.ui.defaults().language).toBe('ko');expect(storedLanguage(app.values)).toBe('ko');expect(app.get('settings-language').value).toBe('ko');}finally{app.close();}});
});

test('#873 ?lang= still forces the page and the select without changing the stored choice',()=>{
 withNavigator(['en-US'],()=>{setLinkLanguage('ko');const app=openHost();try{expect(getLanguage()).toBe('ko');expect(app.get('settings-language').value).toBe('ko');expect(storedLanguage(app.values)).toBe('en');
  app.choose('settings-language','en');expect(getLinkLanguage()).toBeNull();expect(getLanguage()).toBe('en');}finally{app.close();setLinkLanguage(null);setLanguagePreference('en');}});
});

test('actual tab hooks retain independent x/y through resize and responsive drawer uses the same stable node',()=>{
 const app=openHost();try{
  app.panels.view!.scrollLeft=33;app.panels.view!.scrollTop=420;app.activate('rig');app.panels.rig!.scrollLeft=11;app.panels.rig!.scrollTop=80;app.activate('view');expect(app.panels.view!.scrollLeft).toBe(33);expect(app.panels.view!.scrollTop).toBe(420);app.activate('rig');expect(app.panels.rig!.scrollTop).toBe(80);expect(JSON.parse(app.ui.scroll())).toMatchObject({view:{x:33,y:420},rig:{x:11,y:80}});
  app.layout.clientWidth=390;app.layout.clientHeight=300;app.ui.refresh();app.flush();const right=app.get('parts-explorer');expect(right.parentElement?.id).toBe('workspace-drawer-rightWidth');app.ui.revealInspector();expect(app.get('workspace-drawer-inspectorHeight').open).toBe(true);
  app.layout.clientWidth=1400;app.layout.clientHeight=900;app.ui.refresh();app.flush();expect(app.get('parts-explorer')).toBe(right);expect(right.parentElement).toBe(app.layout);expect(app.get('workspace-drawer-inspectorHeight').open).toBe(false);expect(app.ui.defaults().panels).toEqual({leftWidth:170,rightWidth:260,inspectorHeight:240,communicationWidth:360});
  expect(()=>app.ui.restoreScroll('{"unknown":{"x":1,"y":1}}')).toThrow('INSPECTOR_SCROLL');
 }finally{app.close();}
});

import {readFile} from 'node:fs/promises';

test('actual user scroll cancels a queued old restore; stale intent cannot replace a programmatic short clamp',()=>{
 const app=openHost();try{
  app.ui.restoreScroll(JSON.stringify({view:{x:24,y:480}}));app.panels.view!.dispatchEvent(new Event('wheel'));app.panels.view!.scrollLeft=7;app.panels.view!.scrollTop=77;app.panels.view!.dispatchEvent(new Event('scroll'));app.flush();expect(app.panels.view!.scrollTop).toBe(77);expect(JSON.parse(app.ui.scroll()).view).toEqual({x:7,y:77});
  app.panels.view!.scrollHeight=200;app.panels.view!.scrollWidth=500;app.ui.restoreScroll(JSON.stringify({view:{x:24,y:480}}));app.panels.view!.dispatchEvent(new Event('pointerdown'));app.flush();expect(app.panels.view!.scrollTop).toBe(0);app.panels.view!.dispatchEvent(new Event('scroll'));app.activate('rig');expect(JSON.parse(app.ui.scroll()).view).toEqual({x:24,y:480});
  app.panels.view!.scrollHeight=1400;app.panels.view!.scrollWidth=1200;app.activate('view');expect(app.panels.view!.scrollTop).toBe(480);expect(app.panels.view!.scrollLeft).toBe(24);
 }finally{app.close();}
});

test('drawer sources override the legacy important narrow sidebar hide in the shared stylesheet',async()=>{
 const css=await readFile(new URL('../web/styles.css',import.meta.url),'utf8');
 const matching=[...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].flatMap((match,index)=>{
  const display=match[2]!.match(/(?:^|;)\s*display\s*:\s*([^;]+)/);if(!display)return [];
  return match[1]!.split(',').filter(selector=>['.left-panel','.workspace-drawer>.left-panel'].includes(selector.trim())).map(selector=>({selector:selector.trim(),important:display[1]!.includes('!important'),value:display[1]!.replace('!important','').trim(),index,specificity:selector.includes('workspace-drawer')?2:1}));
 });
 expect(matching.some(row=>row.value==='none'&&row.important)).toBe(true);matching.sort((a,b)=>Number(a.important)-Number(b.important)||a.specificity-b.specificity||a.index-b.index);expect(matching.at(-1)).toMatchObject({selector:'.workspace-drawer>.left-panel',value:'flex',important:true});
});

test('an explorer inside the left column makes it the parts column: no right column, explorer width, three sections',()=>{
 const app=openHost({explorerLeft:true,tabs:['rig','playback','feedback']});try{
  app.layout.clientWidth=1280;app.layout.clientHeight=800;app.ui.refresh();app.flush();
  expect(app.layout.style.values.get('--workspace-columns')).toBe('260px 4px minmax(0,1fr) 0px 0px');
  const handles=app.layout.children.filter(node=>node.classes.has('workspace-separator'));expect(handles.map(node=>node.className)).toEqual(['workspace-separator workspace-rightWidth workspace-side-left']);
  expect(handles[0]!.getAttribute('aria-controls')).toBe('workspace-left');expect(handles[0]!.getAttribute('aria-label')).toBe('Resize Parts and settings');
  const left=app.get('workspace-left'),explorer=app.get('parts-explorer');expect(left.contains(explorer)).toBe(true);
  app.panels.rig!.scrollTop=40;app.activate('playback');app.activate('rig');expect(app.panels.rig!.scrollTop).toBe(40);expect(JSON.parse(app.ui.scroll()).rig).toEqual({x:0,y:40});
  app.ui.restoreScroll(JSON.stringify({view:{x:0,y:12}}));
  app.layout.clientWidth=420;app.ui.refresh();app.flush();expect(left.parentElement?.id).toBe('workspace-drawer-rightWidth');expect(app.layout.style.values.get('--workspace-columns')).toBe('0px 0px minmax(0,1fr) 0px 0px');
  app.layout.clientWidth=1280;app.ui.refresh();app.flush();expect(left.parentElement).toBe(app.layout);expect(app.layout.children[0]).toBe(left);
 }finally{app.close();}
});

const indexHtml=composedRigMarkup;
const between=(html:string,start:string,end:string)=>{const a=html.indexOf(start),b=html.indexOf(end,a);if(a<0||b<a)throw new Error(`index.html region missing: ${start} … ${end}`);return html.slice(a,b+end.length);};
test('canonical rig content preserves both source sections and all 19 real tool tabs; C6 mounts the Review act separately',async()=>{
 const html=await indexHtml(),inspector=between(html,'<section class="inspector"','</main>');
 expect([...inspector.matchAll(/role="tab"[^>]*data-block-target="([^"]+)"/g)].map(m=>m[1])).toEqual(['selected-part','modeling-tools','chest-regions','mesh-panel','weights','bones-panel','rig-fields','cuts-panel','cloth-panel','animation-dock','motion-tools','sound-panel','environment','physics-panel','idle-tracks','readings','requirements','retarget','report-panel']);
 expect([...inspector.matchAll(/data-inspector-panel="([^"]+)"/g)].map(m=>m[1])).toEqual(['rig','playback']);
 const source=await readFile(new URL('../web/inspector-panel.ts',import.meta.url),'utf8');
 expect(source).toContain("feedback.removeAttribute('data-inspector-panel')");expect(source).toContain('body.append(feedback);dialog.remove()');expect(source).toContain("row:{tabs,panels:tabs.flatMap(tab=>tab.panels),initialize:true}");
});
/** Controls that seek or play the shared playhead. */
const seekOrPlay=['play','animation-select','scrub','frame-number','frame-jump','frame-scrub','idle-repeat','axis-select','axis-value','report-seek','report-time'];
test('Setup holds no control that seeks or plays: the angle tool and panel and every transport control are in Animate',async()=>{
 const html=await indexHtml(),setup=between(html,'<section id="inspector-rig"','<section id="inspector-playback"'),animate=between(html,'<section id="inspector-playback"','</main>');
 for(const id of seekOrPlay){expect(setup).not.toContain(`id="${id}"`);expect(animate).toContain(`id="${id}"`);}
 for(const marker of ['data-proposal="angle"','id="angle-panel"','id="axis-state"']){expect(setup).not.toContain(marker);expect(animate).toContain(marker);}
 for(const id of ['selected-part','modeling-tools','part-set'])expect(setup).toContain(`id="${id}"`);
 expect([...html.matchAll(/data-proposal="([^"]+)"/g)].map(match=>match[1])).toEqual(['angle']);
});
const mainSource=()=>readFile(new URL('../web/main.ts',import.meta.url),'utf8');
/** Static Comments controls that move with the rest of the review dialog. */
const feedbackIds=['inspector-feedback','provenance-version','provenance-rig','provenance-motion','provenance-full','source-files','checkpoint-detail','detail-title','detail-note','checkpoint-note','proposal-panel','correction-controls','correction-stage','correction-selector','correction-model','correction-post-fields','comments-list-host','proposal-boundary','feedback-warnings','feedback-applied-check','proposal-list','strip-panel','strip-scope','strip-reference','strip-format','strip-export','strip-status'];
test('review dialog actions move once to the act row alongside Send comments with no decision select or Submit button',async()=>{
 const html=await indexHtml(),dialog=between(html,'<dialog id="review-dialog"','</dialog>');
 for(const id of feedbackIds){expect(dialog).toContain(` id="${id}"`);expect(html.split(` id="${id}"`).length).toBe(2);}
 for(const id of ['review-status','save','feedback-start','feedback-end','feedback-range-hint','feedback-target-kind','feedback-target-name','feedback-target-names','feedback-target-hint','feedback-category','correction-path','correction-words','add-proposal'])expect(dialog).not.toContain(` id="${id}"`);
 expect(dialog).not.toContain('for="review-status"');
 const composition=await inspectorSource();
 expect(composition).not.toContain('review-status');expect(composition).not.toContain("getElementById('save')");expect(composition).toContain('bottom.actHome.append(act)');expect(composition).toContain('actHome:actHome??heading');expect(composition).toContain('dialog.remove()');
 const main=await mainSource()+controllerSource('inspection-screen','record-screen','stage-jobs-screen','stage-draft','feedback-screen','playback-screen','player-screen');
 expect(main).toContain("rigInspector.row.reveal=()=>");expect(main).not.toContain('dialog.showModal()');expect(main).not.toContain("button('write-review')");
 expect(main).toContain("onStatus:value=>{draftStatus=value;renderDraftState();}");expect(main).toContain('rigAct.renderDraftState(recordSubmission);');expect(composition).toContain('actBar.setSaveState(');for(const id of ['review-draft-state','draft-state'])expect(main+composition).not.toMatch(new RegExp(`text\\('${id}'|el\\('${id}'\\)\\.(title|textContent)`));expect(main).toContain("text('review-message', value);");
 for(const gone of ["button('export')","button('export-markdown')","select('review-status')","button('save')"])expect(main).not.toContain(gone);
 const answer=between(composition,'function renderAnswerControls(','function renderDraftState(');
 expect(answer).toContain('sendComments.hidden=');
 expect(main).toContain("mountRigActControls(rigInspector.act,el('review-draft-recovery'))");
 expect(composition).toContain('recovery.after(sendComments)');
});
test('Stage 1 Parts has no hidden verdict handler or verdict route',async()=>{
 const source=await mainSource()+controllerSource('record-screen','inspection-screen','stage-jobs-screen','stage-draft','feedback-screen','playback-screen','player-screen');
 const viewControls=await readFile(new URL('../web/view-controls.ts',import.meta.url),'utf8');
 const parts=between(source,'async function startParts(','bindPartsNavigation(stage)');
 const partsControls=between(viewControls,'export function bindPartsViewControls(','export function bindPartsNavigation(');
 expect(parts+partsControls).not.toMatch(/button\(['"]save['"]\)\.onclick\s*=\s*(?!\s|null\b)\S/);
 expect(source+partsControls).not.toContain('/api/stage-parts/verdict');
});
test('the left column is a fixed header row and one scrolling body: strip, parts and Settings scroll together',async()=>{
 const html=await indexHtml(),css=await stylesCss(),left=between(html,'<aside class="left-panel">','<main>');
 expect(left.startsWith('<aside class="left-panel"><div class="left-header parts-header"><h2>PARTS</h2>')).toBe(true);expect(between(left,'<div class="left-header','</div>')).toContain('id="part-search"');
 const rules=(selector:string)=>ruleBodies(css,selector).join(';');
 expect(rules('.workspace-layout>.left-panel')).toContain('overflow:hidden');expect(rules('.left-header')).toContain('flex:none');expect(rules('.workspace-sources')).toContain('overflow:auto');
 for(const selector of ['.left-header','.workspace-settings','.package-context #checkpoints','.left-panel .parts-explorer'])expect(rules(selector)).not.toMatch(/overflow\s*:\s*(auto|scroll)/);
 const app=openHost({explorerLeft:true,leftHeader:true,tabs:['rig','playback']});try{
  const column=app.get('workspace-left'),body=column.children[1]!;expect(column.children.map(node=>node.className)).toEqual(['left-header parts-header','workspace-sources']);
  expect(body.children.map(node=>node.id||node.className)).toEqual(['package-context','parts-explorer','workspace-settings']);
 }finally{app.close();}
});
test('a pressed header selector is the selected section for scroll memory',()=>{
 const app=openHost({explorerLeft:true,pressed:true,tabs:['rig','playback']});try{
  app.panels.rig!.scrollTop=40;app.activate('playback');app.panels.playback!.scrollTop=90;app.activate('rig');expect(app.panels.rig!.scrollTop).toBe(40);app.activate('playback');expect(app.panels.playback!.scrollTop).toBe(90);
  expect(JSON.parse(app.ui.scroll())).toEqual({rig:{x:0,y:40},playback:{x:0,y:90}});
 }finally{app.close();}
});
test('every footer status readout lives inside footer and the stage-meta row is gone',async()=>{
 const html=await indexHtml(),footer=between(html,'<footer','</footer>');
 for(const id of ['message','source-hash','player-state','layout-state','renderer-state','layer-state','control-state','idle-state','draft-state'])expect(footer).toContain(`id="${id}"`);
 expect(html).not.toContain('stage-meta');expect(html.match(/role="status"/g)?.length).toBe(10);
});
test('the parts explorer is the left column with checkpoints and reference folded above it',async()=>{
 const html=await indexHtml(),left=between(html,'<aside class="left-panel">','<main>');
 expect(left.indexOf('<details id="package-context"')).toBeLessThan(left.indexOf('<aside id="parts-explorer"'));for(const id of ['checkpoints','checkpoint-title','reference-select','person-select'])expect(between(left,'<details id="package-context"','</details>')).toContain(`id="${id}"`);
 expect(html.slice(html.indexOf('</main>'),html.indexOf('<footer'))).toBe('</main></div>');expect(html.match(/parts-explorer/g)?.length).toBe(2);
});

const stylesCss=()=>readFile(new URL('../web/styles.css',import.meta.url),'utf8');
/** Declarations of every rule whose selector list is exactly `selector`, in source order. */
const ruleBodies=(css:string,selector:string)=>[...css.replace(/\/\*[\s\S]*?\*\//g,'').matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(m=>m[1]!.trim()===selector).map(m=>m[2]!);

test('no id appears twice in index.html; the view-bar appearance select and Copy view link are gone',async()=>{
 const html=await indexHtml(),ids=[...html.matchAll(/\sid="([^"]+)"/g)].map(m=>m[1]!),seen=new Set<string>(),twice=ids.filter(id=>seen.has(id)||!seen.add(id));
 expect(ids.length).toBeGreaterThan(100);expect(twice).toEqual([]);
 for(const gone of ['id="appearance"','id="copy-view"','Copy view link','Appearance','class="view-options"','class="segmented"'])expect(html).not.toContain(gone);
 // The page's only theme select is the one Settings builds; the per-inspection idle toggle is in Animate's transport row.
 expect(html).not.toContain('<option value="system">');expect(html.match(/id="idle-repeat"/g)?.length).toBe(1);
 expect(between(html,'<section id="transport"','</section>')).toContain('id="idle-repeat"');
 expect(between(html,'<div class="viewbar">','<div id="stage-layout"')).not.toContain('idle-repeat');
});

test('each panel header is the first child of its panel and carries the sticky class',async()=>{
 const html=await indexHtml(),css=await stylesCss();
 const firstChild=(open:string)=>{const at=html.indexOf(open);if(at<0)throw new Error('missing '+open);const rest=html.slice(html.indexOf('>',at)+1);return rest.slice(0,rest.indexOf('>')+1);};
 expect(firstChild('<aside class="left-panel"')).toBe('<div class="left-header parts-header">');
 const parts=between(html,'<div class="left-header parts-header">','</div>');expect(parts).toContain('<h2>PARTS</h2>');expect(parts).toContain('id="part-search"');
 expect(firstChild('<section class="inspector"')).toBe('<div class="inspector-heading sticky-header">');expect(between(html,'<div class="inspector-heading sticky-header">','</div>')).not.toContain('role="tablist"');
 const ui=await readFile(new URL('../web/workspace-ui.ts',import.meta.url),'utf8');expect(ui).toContain(`settingsHeader.className='sticky-header settings-header'`);expect(ui).toContain('settings.append(settingsHeader,settingsBody)');
 const sticky=ruleBodies(css,'.sticky-header');expect(sticky.length).toBe(1);expect(sticky[0]).toContain('position:sticky');expect(sticky[0]).toContain('top:0');
 const app=openHost({explorerLeft:true,tabs:['rig','playback','feedback']});try{
  for(const panel of ['rightWidth','inspectorHeight']){const dialog=app.get('workspace-drawer-'+panel),header=dialog.children[0]!;expect(header.classes.has('sticky-header')).toBe(true);expect(header.children.some(node=>node.classes.has('workspace-drawer-close'))).toBe(true);}
  app.layout.clientWidth=420;app.layout.clientHeight=300;app.ui.refresh();app.flush();const dialog=app.get('workspace-drawer-rightWidth');expect(dialog.children[0]!.classes.has('sticky-header')).toBe(true);expect(dialog.children[1]!.id).toBe('workspace-left');
 }finally{app.close();}
});

test('rig mounts distinct primary and secondary toolbar regions using the shared control constructor',async()=>{
 const html=await indexHtml();
 for(const seam of ['data-workspace-comment','data-workspace-layers','data-workspace-view-tools','data-workspace-camera'])expect(html).toContain(seam);
 const app=openHost({explorerLeft:true,tabs:['rig','playback']});try{
  for(const partsOnly of [false,true]){
   const changes:string[]=[],controls=createRigViewControls(id=>changes.push(id),partsOnly);
   expect(controls.viewModeIds).toEqual(['compare','reference','rig','difference']);
   const root=controls.viewSwitch as unknown as Host,list=root.children[1]!;root.open=true;list.children[2]!.click();
   expect(changes).toEqual(['rig']);expect(root.open).toBe(false);
   root.open=true;list.children[3]!.click();expect(changes).toEqual(['rig','difference']);expect(root.open).toBe(false);
   expect(list.children.filter(node=>node.tagName==='BUTTON').map(node=>node.textContent)).toEqual(['Side by side','Reference','Rig','Difference'].map(label=>t(label)));
  }
 }finally{app.close();}
 for(const id of ['layer-images','layer-mesh','layer-bones'])expect(rigLayerControlsMarkup).toContain(`id="${id}"`);
 expect(sharedCommentMarkup.match(/id="stage-comment"/g)?.length).toBe(1);
 const css=await stylesCss();expect(css).toContain('.workspace-main-toolbar');expect(css).toContain('.workspace-secondary-toolbar');
});

test('one thin scrollbar rule from theme tokens covers every scrolling region',async()=>{
 const css=await stylesCss();
 expect(ruleBodies(css,'*').join(';')).toContain('scrollbar-width:thin;scrollbar-color:var(--rv-scrollbar-thumb) var(--rv-scrollbar-track)');
 expect(ruleBodies(css,'*::-webkit-scrollbar')).toEqual(['width:6px;height:6px']);
 expect(ruleBodies(css,'*::-webkit-scrollbar-thumb')[0]).toContain('background:var(--rv-scrollbar-thumb)');
 // Firefox takes the standard properties; Chromium/WebKit take the 6px pseudo-element rule, which Chromium ignores once scrollbar-width is set.
 const bare=css.replace(/\/\*[\s\S]*?\*\//g,'');expect(bare).toContain('@supports not selector(::-webkit-scrollbar){*{scrollbar-width:thin;');
 expect(bare.match(/scrollbar-width/g)?.length).toBe(1);expect(bare.match(/::-webkit-scrollbar\{/g)?.length).toBe(1);
});

test('Settings theme shows the current inspection appearance when the page supplies it',()=>{
 let current:'system'|'dark'|'light'='light';const app=openHost({currentTheme:()=>current});try{
  expect(app.ui.defaults().theme).toBe('system');expect(app.get('settings-theme').value).toBe('light');
  current='dark';app.get('settings-reset').click();app.flush();expect(app.get('settings-theme').value).toBe('dark');
 }finally{app.close();}
 const plain=openHost();try{expect(plain.get('settings-theme').value).toBe('system');}finally{plain.close();}
});

test('the parts header is one row: the title and the search are the only children of one flex row',async()=>{
 const html=await indexHtml(),css=await stylesCss(),header=between(html,'<div class="left-header parts-header">','</div>').slice('<div class="left-header parts-header">'.length);
 // Top-level elements of the header row, in order: no separate label line.
 expect([...header.matchAll(/<([a-z0-9]+)[\s>]/g)].map(m=>m[1])).toEqual(['h2','input']);
 expect(header).toContain('aria-label="Find slot"');expect(header).not.toContain('<label');
 const row=ruleBodies(css,'.parts-header').join(';');expect(row).toContain('display:flex');expect(row).toContain('flex-direction:row');expect(row).toContain('flex-wrap:nowrap');
 expect(ruleBodies(css,'.parts-header input[type=search]').join(';')).toContain('flex:1');
});
test('Settings collapses from its own header; the state is a workspace preference, collapsed by default',()=>{
 const app=openHost({explorerLeft:true,tabs:['rig','playback']});try{
  const toggle=app.get('settings-toggle'),body=app.get('settings-body');expect(toggle.parentElement!.classes.has('sticky-header')).toBe(true);expect(toggle.getAttribute('aria-controls')).toBe('settings-body');
  expect(body.hidden).toBe(true);expect(toggle.getAttribute('aria-expanded')).toBe('false');expect(app.ui.defaults().settingsCollapsed).toBe(true);expect(app.get('settings-theme')).not.toBeNull();
  toggle.click();expect(body.hidden).toBe(false);expect(toggle.getAttribute('aria-expanded')).toBe('true');expect(JSON.parse(app.values.get(workspacePreferenceKey)!).settingsCollapsed).toBe(false);
  app.get('settings-reset').click();expect(body.hidden).toBe(false);
  toggle.click();expect(body.hidden).toBe(true);expect(JSON.parse(app.values.get(workspacePreferenceKey)!).settingsCollapsed).toBe(true);
 }finally{app.close();}
});
test('the footer View region body is a fixed popover above the footer, bounded by the viewport',async()=>{
 const css=await stylesCss(),body=ruleBodies(css,'.view-region-body').join(';');
 expect(body).toContain('position:fixed');expect(body).not.toContain('position:absolute');expect(body).toContain('bottom:calc(40px + 6px)');expect(body).toContain('right:8px');
 expect(body).toMatch(/max-height:calc\(100dvh - 40px - \d+px\)/);expect(body).toMatch(/max-width:calc\(100vw - \d+px\)/);expect(body).toContain('overflow:auto');
 expect(ruleBodies(css,':is(footer,.status-bar)').join(';')).toContain('height:40px');
});

test('authored keys take the stage slot while the Inspector stays docked in at most two layout passes per transition',()=>{
 const app=openHost({direction:true});
 try{
  const direction=app.get('direction-panel'),keys=app.get('direction-authored-keys');
  const body=app.get('direction-authored-body'),inspector=app.get('workspace-inspector');
  const main=inspector.parentElement!;
  // At the captured viewport, use the allocator's largest legal desired height
  // so the measured chrome clamps the Inspector and leaves the 180px stage minimum.
  const saved=new WorkspacePreferenceStore({storage:{getItem:key=>app.values.get(key)??null,setItem:(key,value)=>app.values.set(key,value)},events:null,writer:'other'});
  saved.update({panels:{inspectorHeight:900}});
  const event=new Event('storage');Object.assign(event,{key:workspacePreferenceKey,newValue:app.values.get(workspacePreferenceKey)});app.events.dispatchEvent(event);
  app.flush();saved.dispose();
  const available={width:1440,height:969-80-direction.clientHeight};
  const desired=app.ui.defaults().panels;
  expect(desired.inspectorHeight).toBe(900);
  const base=allocateWorkspaceLayout(available,desired);
  expect(base).toMatchObject({inspectorMode:'panel',inspectorHeight:459,stageHeight:180});
  const dockedRows=`minmax(0,1fr) 4px ${base.inspectorHeight}px`;
  expect(main.style.gridTemplateRows).toBe(dockedRows);
  for(const open of [true,false]){
   keys.open=open;
   const priorPasses=app.changed();
   for(let pass=0;pass<2;pass++){
    const [separator,inspectorHeight]=main.style.gridTemplateRows.split(' ').slice(-2).map(parseFloat);
    body.clientHeight=open?available.height-separator!-inspectorHeight!:0;
    app.ui.refresh();app.flush();
    expect(inspector.parentElement).toBe(main);
    expect(main.style.gridTemplateRows).toBe(dockedRows);
   }
   expect(app.changed()-priorPasses).toBe(2);
  }
 }finally{app.close();}
});


test('#666 actual compare bookmark restores the edit side and mode through the shared workspace without explicit reveal',async()=>{
 const source=await mainSource()+await readFile(new URL('../web/pair-screen.ts',import.meta.url),'utf8');
 const a=source.indexOf('async function restorePairBookmark('),b=source.indexOf('function applyPairLayers(',a);
 if(a<0||b<a)throw Error('ordered pair bookmark adapter missing');
 const trace:string[]=[],state={cameraRestoring:false,cameraSync:false,activeCamera:'a'};
 const scope={
  viewport:{state},pairData:{animation:'inspect',reference:{sha256:'ref'}},
  pairTransport:{pause(){},restoreAudio(){}},parts:{validate(){},select(){}},turnPad:null,appearance:null,
  setEditSide:(id:string)=>trace.push('side:'+id),
  showInspector:(id:string,reveal:boolean)=>trace.push('mode:'+id+':'+reveal),
  paneFrame:()=>null,applyPairLayers(){},fitCamera(){},redrawOverlay(){},
  restoreTransaction:async(validate:()=>Promise<void>,_previous:unknown,apply:()=>Promise<void>)=>{await validate();await apply();},
 };
 const apply=new Function('scope','const live=scope;with(scope){'+new Bun.Transpiler({loader:'ts'}).transformSync(source.slice(a,b))+';return restorePairBookmark;}')(scope);
 await apply({animation:'inspect',selection:{inspector:'playback',side:'b',mode:'animate',reference:'ref'},time:null,theme:'dark',layers:{images:true,meshes:false,bones:true},view:{cameras:{}}},new AbortController().signal);
 expect(trace).toEqual(['side:b','mode:playback:false']);expect(state.cameraRestoring).toBe(false);
 const bind=source.slice(source.indexOf('function bindInspector('),source.indexOf('function openReview('));
 expect(bind.includes('workspace?.beforeTab()')).toBe(true);expect(bind.includes('workspace?.afterTab()')).toBe(true);
});



test('#671 real bottom tabs reveal selected Setup and Animate bodies in a short embedded-layout drawer without restore side effects',()=>{
 const app=openHost({explorerLeft:true,tabs:['rig','playback','feedback'],bottomPanel:true});
 try{
  const original=app.bottomBody!,strip=app.bottomPanel!.strip,act=app.bottomPanel!.act,actHome=app.bottomPanel!.actHome;
  app.layout.clientWidth=390;app.layout.clientHeight=300;app.ui.refresh();app.flush();
  const drawer=app.get('workspace-drawer-inspectorHeight');
  expect(original.parentElement).toBe(drawer);expect(drawer.open).toBe(false);
  app.tabBinding!.restore('playback');app.flush();expect(drawer.open).toBe(false);expect(app.panels.playback!.hidden).toBe(false);
  for(const name of ['playback','rig','rig','playback']){
   app.tabBinding!.select(name);app.flush();expect(drawer.open).toBe(true);expect(original.hidden).toBe(false);expect(app.panels[name]!.hidden).toBe(false);
   expect(strip.parentElement!.parentElement).toBe(app.get('workspace-inspector'));expect(drawer.contains(act)).toBe(false);expect(act.parentElement).toBe(actHome);
   drawer.close();app.flush();expect(drawer.open).toBe(false);expect(app.focus()?.dataset.inspector).toBe(name);expect(act.parentElement).toBe(actHome);
  }
  const first=strip.children[0]!,key=Object.assign(new Event('keydown',{cancelable:true}),{key:'ArrowRight'});
  (first as unknown as {onkeydown:(event:KeyboardEvent)=>void}).onkeydown(key as KeyboardEvent);app.flush();expect(key.defaultPrevented).toBe(true);expect(drawer.open).toBe(true);expect(app.focus()).toBe(drawer);
  app.layout.clientWidth=1400;app.layout.clientHeight=900;app.ui.refresh();app.flush();
  expect(drawer.open).toBe(false);expect(original.parentElement).toBe(app.get('workspace-inspector'));expect(drawer.contains(original)).toBe(false);expect(act.parentElement).toBe(actHome);
 }finally{app.close();}
});

test('#671 collapse and expand keep single act identity and explicit selected-tab activation restores the real body',()=>{
 const app=openHost({explorerLeft:true,tabs:['rig','playback','feedback'],bottomPanel:true});
 try{
  const {collapse,act,strip,actHome}=app.bottomPanel!,body=app.bottomBody!;
  collapse.click();app.flush();expect(body.hidden).toBe(true);expect(collapse.textContent).toBe('⌃');expect(collapse.getAttribute('aria-label')).toBe('Expand bottom panel');expect(collapse.getAttribute('title')).toBe('Expand bottom panel');expect(act.parentElement).toBe(actHome);expect(app.values.get('rig-review-bottom-collapsed/rig')).toBe('true');
  app.tabBinding!.restore('rig');app.flush();expect(body.hidden).toBe(true);
  app.tabBinding!.select('rig');app.flush();expect(body.hidden).toBe(false);expect(collapse.textContent).toBe('⌄');expect(collapse.getAttribute('aria-label')).toBe('Collapse bottom panel');expect(collapse.getAttribute('title')).toBe('Collapse bottom panel');expect(act.parentElement).toBe(actHome);expect(app.values.get('rig-review-bottom-collapsed/rig')).toBe('false');
  app.layout.clientWidth=390;app.layout.clientHeight=300;app.ui.refresh();app.flush();
  collapse.click();app.flush();expect(body.hidden).toBe(true);
  collapse.click();app.flush();const drawer=app.get('workspace-drawer-inspectorHeight');expect(body.hidden).toBe(false);expect(drawer.open).toBe(true);expect(drawer.contains(act)).toBe(false);expect(act.parentElement).toBe(actHome);
  expect(app.bottomPanel!.act).toBe(act);expect(app.bottomPanel!.strip).toBe(strip);
 }finally{app.close();}
});

test('#840 live act home stays outside the bottom heading through collapse and drawer layout',()=>{
 const app=openHost({explorerLeft:true,tabs:['rig','playback','feedback'],bottomPanel:true});
 try{
  const row=new Host(),bottom=app.bottomPanel!,act=bottom.act;row.id='workspace-act-row';
  app.layout.before(row);row.append(act);bottom.actHome=row;app.ui.refresh();app.flush();
  expect(act.parentElement).toBe(row);expect(bottom.strip.parentElement!.children).toEqual([bottom.strip,bottom.collapse]);
  bottom.collapse.click();app.flush();
  expect(app.bottomBody!.hidden).toBe(true);expect(act.parentElement).toBe(row);expect(app.layout.querySelector('main')!.style.gridTemplateRows.endsWith('30px')).toBe(true);
  app.layout.clientWidth=390;app.layout.clientHeight=300;app.ui.refresh();app.flush();
  bottom.collapse.click();app.flush();
  expect(app.get('workspace-drawer-inspectorHeight').open).toBe(true);
  expect(act.parentElement).toBe(row);expect(app.get('workspace-drawer-inspectorHeight').contains(act)).toBe(false);
 }finally{app.close();}
});

test('#671 actual rig selection adapter restores without explicit reveal and sends repeated user acts through the shared tab authority',async()=>{
 const source=await mainSource(),a=source.indexOf('function showInspector('),b=source.indexOf('function bindInspector(',a),trace:string[]=[];
 const inspectorTabs={select:(name:string)=>trace.push('select:'+name),restore:(name:string)=>trace.push('restore:'+name)},openReview=()=>trace.push('review');
 const show=new Function('inspectorTabs','openReview',new Bun.Transpiler({loader:'ts'}).transformSync(source.slice(a,b))+';return showInspector;')(inspectorTabs,openReview);
 show('rig',false);show('playback',false);show('feedback',false);expect(trace).toEqual(['restore:rig','restore:playback']);
 show('rig');show('rig');show('playback');show('feedback');expect(trace.slice(2)).toEqual(['select:rig','select:rig','select:playback','review']);
});


test('#735 source-only startup disables Comments without changing its preserved act or mode row',async()=>{
 const source=await mainSource(),a=source.indexOf('    let writes:',source.indexOf('async function start():')),b=source.indexOf('    submittedBaseline=',a);
 const initialize=new Function('scope','with(scope){return '+new Bun.Transpiler({loader:'ts'}).transformSync('(async()=>{'+source.slice(a,b)+'})()')+';}');
 for(const preRig of [false,true]){
  const comment=new Host('button'),act=new Host();
  const scope={data:null,session:null,readOnly:null,actReadOnly:null,host:null,waitForActive:async()=>{},rigInspector:{act,comments:{button:comment}},access:{},readOnlyReason:()=>null,
   api:async(path:string)=>path==='/api/review'?{capabilities:{preRig}}:path==='/api/session'?{status:'pending'}:{capabilityRequired:false}};
  await initialize(scope);expect((comment as any).disabled??false).toBe(preRig);expect(act.hidden).toBe(preRig);
 }
});

for(const live of [false,true])test('#840 '+(live?'live row':'standalone heading')+' preserves mounted nodes, save-state home and outer tab relationships',async()=>{
 const page=new Host('body'),stack=[page],voidTags=new Set(['input','br','img','meta','link','hr','source','col','area','base','embed','param','track','wbr']);
 for(const match of (rigWorkspaceMarkup+rigReviewDialogMarkup).matchAll(/<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:[^>"]|"[^"]*")*)>/g)){
  const [,close,raw,attrs]=match,tag=raw!.toLowerCase();if(close){if(!voidTags.has(tag))stack.pop();continue;}
  const node=new Host(tag);for(const attribute of attrs!.matchAll(/([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:="([^"]*)")?/g)){
   const key=attribute[1]!,value=attribute[2]??'';node.setAttribute(key,value);if(key==='id')node.id=value;if(key==='class')node.className=value;if(key==='hidden')node.hidden=true;
   if(key.startsWith('data-'))node.dataset[key.slice(5).replace(/-([a-z])/g,(_,c:string)=>c.toUpperCase())]=value;
  }
  stack.at(-1)!.append(node);if(!voidTags.has(tag)&&!attrs!.trimEnd().endsWith('/'))stack.push(node);
 }
 const document={getElementById:(id:string)=>page.all().find(node=>node.id===id)??null,querySelector:(selector:string)=>page.querySelector(selector),querySelectorAll:(selector:string)=>selector==='[data-mode]'||selector==='[data-mode][data-inspector]'?page.all().filter(node=>'mode' in node.dataset&&(!selector.includes('[data-inspector]')||'inspector' in node.dataset)):[],createElement:(tag:string)=>new Host(tag)};
 const header=new Host('header');for(const id of ['rig','playback']){const button=new Host('button');button.id='mode-'+id;button.dataset.mode=id;button.dataset.inspector=id;button.setAttribute('aria-pressed',String(id==='rig'));button.setAttribute('aria-controls','inspector-'+id);header.append(button);}page.prepend(header);
 const actRow=new Host(),dirtyState=new Host(),draftState=new Host(),draftRecovery=new Host();actRow.id='workspace-act-row';dirtyState.id='dirty';draftState.id='draft-state';draftRecovery.id='draft-recovery';
 page.prepend(actRow,dirtyState,draftState,draftRecovery);
 const previous=Object.getOwnPropertyDescriptor(globalThis,'document'),oldFocus=hostDocument;Object.defineProperty(globalThis,'document',{configurable:true,value:document});hostDocument={activeElement:null};
 const originals=['rig','playback','feedback'].map(id=>document.getElementById('inspector-'+id)!);
 const innerBefore=page.all().filter(node=>node.attrs.get('aria-labelledby')?.startsWith('block-tab-')).map(node=>[node.id,node.getAttribute('role'),node.getAttribute('aria-labelledby')]);
 try{
  const mounted=mountRigInspector(document as unknown as Document,live?actRow as unknown as HTMLElement:undefined),row=mounted.row,owners=row.tabs.map(tab=>tab.button.id);
  expect(mounted.act.parentElement).toBe(live?actRow as unknown as HTMLElement:mounted.strip.parentElement);
  if(live){
   const ask=new Host('button'),refusal=document.getElementById('review-message')!;ask.id='workspace-pending-ask';ask.hidden=false;mounted.act.prepend(ask as unknown as HTMLElement);
   mounted.act.hidden=false;mounted.syncActRow();expect(actRow.hidden).toBe(true);expect(dirtyState.hidden).toBe(false);
   const headline=new Host('span');headline.id='workspace-ask-headline';mounted.act.prepend(headline as unknown as HTMLElement);
   for(const text of ['', '   ']){headline.textContent=text;mounted.syncActRow();expect(actRow.hidden).toBe(true);}
   headline.textContent='Check the rig and motion.';headline.hidden=true;mounted.syncActRow();expect(actRow.hidden).toBe(true);
   // A read refusal remains readable before a question exists, but cannot be
   // used to expose the answer that was rendered early during loading.
   refusal.textContent='JOB_VISUAL_UNAVAILABLE';refusal.className='review-message error';refusal.hidden=false;
   mounted.syncActRow();expect(actRow.hidden).toBe(true);
   ask.hidden=true;mounted.syncActRow();expect(actRow.hidden).toBe(false);expect(dirtyState.hidden).toBe(true);expect(ask.hidden).toBe(true);
   refusal.className='review-message';mounted.syncActRow();expect(actRow.hidden).toBe(true);
   headline.hidden=false;ask.hidden=false;mounted.syncActRow();expect(actRow.hidden).toBe(false);expect(ask.hidden).toBe(false);
  }
  mounted.act.hidden=false;mounted.syncActRow();expect(dirtyState.hidden).toBe(live);expect(draftState.hidden).toBe(live);expect(draftRecovery.hidden).toBe(live);
  mounted.actBar.setSaveState({kind:'saved',text:'Submitted'});expect((live?dirtyState:draftState).textContent).toBe('Submitted');
  if(live){expect([...mounted.strip.parentElement!.children]).toEqual([mounted.strip,mounted.collapse]);mounted.act.hidden=true;mounted.syncActRow();expect(actRow.hidden).toBe(true);expect(dirtyState.hidden).toBe(false);mounted.act.hidden=false;mounted.syncActRow();expect(actRow.hidden).toBe(false);}
  expect(new Set(owners).size).toBe(2);expect([...mounted.strip.children]).toEqual([]);expect(mounted.comments.button.hidden).toBe(true);expect(mounted.comments.panel.getAttribute('aria-labelledby')).toBe('stage-comment');expect(document.getElementById('proposal-panel')!.children[0]!.id).toBe('comments-list-host');
  for(const [index,tab] of row.tabs.entries()){
   const panel=tab.panels[0]!;expect(panel).toBe(originals[index] as unknown as HTMLElement);expect(panel.getAttribute('role')).toBe('region');expect(panel.getAttribute('aria-labelledby')).toBe(tab.button.id);expect(tab.button.getAttribute('aria-controls')).toBe(panel.id);
   expect(document.getElementById(panel.getAttribute('aria-labelledby')!)).toBe(tab.button as unknown as Host);
  }
  const binding=bindInspectorTabs(()=>{},()=>{},row);
  for(const id of ['rig','playback']){binding.select(id);expect(originals.slice(0,2).map(panel=>panel.hidden)).toEqual(['rig','playback'].map(name=>name!==id));expect(row.tabs.filter(tab=>tab.button.getAttribute('aria-pressed')==='true').map(tab=>tab.id)).toEqual([id]);}expect(originals[2]!.hidden).toBe(true);
  binding.restore('rig');binding.dispose();
  expect(page.all().filter(node=>node.attrs.get('aria-labelledby')?.startsWith('block-tab-')).map(node=>[node.id,node.getAttribute('role'),node.getAttribute('aria-labelledby')])).toEqual(innerBefore);
  const source=await mainSource(),a=source.indexOf('    let writes:',source.indexOf('async function start():')),b=source.indexOf('    submittedBaseline=',a);
  const scope={data:null as unknown,session:null as unknown,readOnly:null as unknown,actReadOnly:null as unknown,host:null,waitForActive:async()=>{},rigInspector:mounted,access:{},readOnlyReason:()=>null,button:(id:string)=>document.getElementById(id)!,api:async(path:string)=>path==='/api/review'?{capabilities:{preRig:true}}:path==='/api/session'?{status:'pending'}:{capabilityRequired:false}};
  await new Function('scope','with(scope){return '+new Bun.Transpiler({loader:'ts'}).transformSync('(async()=>{'+source.slice(a,b)+'})()')+';}')(scope);
  const preRig=bindInspectorTabs(()=>{},()=>{},row);
  try{preRig.select('feedback');expect(preRig.state()).toBe('rig');expect(originals[2]!.hidden).toBe(true);expect((mounted.comments.button as any).disabled).toBe(true);expect(mounted.act.hidden).toBe(true);expect(row.tabs.map(tab=>tab.id)).toEqual(['rig','playback']);}
  finally{preRig.dispose();}
 }finally{hostDocument=oldFocus;if(previous)Object.defineProperty(globalThis,'document',previous);else Reflect.deleteProperty(globalThis,'document');}
});


test('#674 stored rig collapse preference survives and screen kinds keep independent preferences',()=>{
 for(const kind of ['rig','synthetic']){
  const app=openHost({explorerLeft:true,tabs:['rig','playback','feedback'],bottomPanel:true,kind,stored:{'rig-review-bottom-collapsed/rig':'true'}});
  try{
   expect(app.bottomBody!.hidden).toBe(kind==='rig');
   expect(app.bottomPanel!.collapse.getAttribute('aria-expanded')).toBe(String(kind!=='rig'));
   app.bottomPanel!.collapse.click();app.flush();
   expect(app.values.get('rig-review-bottom-collapsed/'+kind)).toBe(String(kind!=='rig'));
   if(kind!=='rig')expect(app.values.get('rig-review-bottom-collapsed/rig')).toBe('true');
  }finally{app.close();}
 }
});

test('#674 non-rig tabs reuse the C6 strip and collapse structure with a screen-owned act and sibling column',()=>{
 const previous=Object.getOwnPropertyDescriptor(globalThis,'document');
 Object.defineProperty(globalThis,'document',{configurable:true,value:{createElement:(tag:string)=>new Host(tag)}});
 try{
  const heading=new Host(),layout=new Host(),column=new Host(),act=new Host(),actHome=new Host(),panels=[new Host('section'),new Host('section')];
  panels[0]!.id='synthetic-issues';panels[1]!.id='synthetic-flags';actHome.append(act);layout.append(heading,column);
  const mounted=mountBottomPanel({kind:'synthetic',heading:heading as unknown as HTMLElement,act:act as unknown as HTMLElement,actHome:actHome as unknown as HTMLElement,tabs:panels.map((panel,index)=>({id:['issues','flags'][index]!,label:['Setup','Animate'][index]!,panel:panel as unknown as HTMLElement}))});
  expect(mounted.kind).toBe('synthetic');expect(mounted.act).toBe(act as unknown as HTMLElement);expect(mounted.actHome).toBe(actHome as unknown as HTMLElement);expect(act.parentElement).toBe(actHome);
  expect(heading.children).toEqual([mounted.strip,mounted.collapse] as unknown as Host[]);expect(layout.children).toEqual([heading,column]);
  expect(mounted.strip.className).toBe('workspace-bottom-tabs');expect(mounted.strip.getAttribute('role')).toBe('tablist');expect(mounted.strip.getAttribute('aria-label')).toBe('Inspection controls');
  expect(mounted.collapse.id).toBe('workspace-bottom-collapse');expect(mounted.collapse.getAttribute('aria-controls')).toBe('workspace-inspector');expect(mounted.collapse.getAttribute('aria-expanded')).toBe('true');expect(mounted.collapse.textContent).toBe('⌄');expect(mounted.collapse.getAttribute('aria-label')).toBe('Collapse bottom panel');expect(mounted.collapse.getAttribute('title')).toBe('Collapse bottom panel');
  expect(mounted.row.tabs.map(tab=>[tab.id,tab.button.id,tab.button.textContent,tab.button.getAttribute('role'),tab.button.getAttribute('aria-controls'),tab.button.getAttribute('aria-selected'),tab.button.tabIndex])).toEqual([
   ['issues','workspace-tab-issues','Setup','tab','synthetic-issues','true',0],['flags','workspace-tab-flags','Animate','tab','synthetic-flags','false',-1],
  ]);
  for(const [index,tab] of mounted.row.tabs.entries()){expect(tab.panels[0]).toBe(panels[index] as unknown as HTMLElement);expect(tab.panels[0]!.getAttribute('role')).toBe('tabpanel');expect(tab.panels[0]!.getAttribute('aria-labelledby')).toBe(tab.button.id);}
 }finally{if(previous)Object.defineProperty(globalThis,'document',previous);else Reflect.deleteProperty(globalThis,'document');}
});


test('#674 shared bottom strip keeps rig labels and accessibility text in EN and KO',()=>{
 const previous=Object.getOwnPropertyDescriptor(globalThis,'document'),preference=getLanguagePreference(),link=getLinkLanguage();
 Object.defineProperty(globalThis,'document',{configurable:true,value:{createElement:(tag:string)=>new Host(tag)}});
 try{
  setLinkLanguage(null);
  for(const language of ['en','ko'] as const){
   setLanguagePreference(language);
   const heading=new Host(),act=new Host(),actHome=new Host();
   const mounted=mountBottomPanel({kind:'rig',heading:heading as unknown as HTMLElement,act:act as unknown as HTMLElement,actHome:actHome as unknown as HTMLElement,tabs:['rig','playback','feedback'].map((id,index)=>{const panel=new Host('section');panel.id='inspector-'+id;return {id,label:['Setup','Animate','Write review'][index]!,panel:panel as unknown as HTMLElement};})});
   expect(mounted.row.tabs.map(tab=>tab.button.textContent)).toEqual(language==='en'?['Setup','Animate','Write review']:['셋업','애니메이트','리뷰 작성']);
   expect(mounted.strip.getAttribute('aria-label')).toBe(language==='en'?'Inspection controls':'검사 컨트롤');
   expect(mounted.collapse.textContent).toBe('⌄');
   expect(mounted.collapse.getAttribute('aria-label')).toBe(language==='en'?'Collapse bottom panel':'하단 패널 접기');
   expect(mounted.collapse.getAttribute('title')).toBe(language==='en'?'Collapse bottom panel':'하단 패널 접기');
   expect(mounted.row.tabs.map(tab=>tab.button.getAttribute('aria-controls'))).toEqual(['inspector-rig','inspector-playback','inspector-feedback']);
  }
 }finally{setLinkLanguage(link);setLanguagePreference(preference);if(previous)Object.defineProperty(globalThis,'document',previous);else Reflect.deleteProperty(globalThis,'document');}
});


test('#676 act bar shares state nodes and operates the overflow menu with localized labels and keyboard focus',()=>{
 const previous=Object.getOwnPropertyDescriptor(globalThis,'document'),oldFocus=hostDocument,preference=getLanguagePreference(),link=getLinkLanguage();
 Object.defineProperty(globalThis,'document',{configurable:true,value:{createElement:(tag:string)=>new Host(tag)}});hostDocument={activeElement:null};
 let bar:ReturnType<typeof mountActBar>|undefined;
 try{
  setLinkLanguage(null);setLanguagePreference('en');
  const saved=new Host('span');saved.textContent=t('Not submitted');let json=0,issue=0;
  bar=mountActBar({id:'parts-act',saveState:saved as unknown as HTMLElement,overflow:[{label:'Send comments',handler:()=>json++},{label:'Export issue',handler:()=>issue++}]});
  const root=bar.element as unknown as Host,actions=root.children[0]!,button=actions.children[1]!,menu=actions.children[2]!,items=menu.children;
  expect(actions.children.slice(0,1)).toEqual([saved]);expect(items[0]!.textContent).toBe('Send comments');
  setLanguagePreference('ko');expect(items[0]!.textContent).toBe('코멘트 보내기');expect(button.getAttribute('aria-label')).toBe('작업 더 보기');
  setLanguagePreference('en');expect(items[0]!.textContent).toBe('Send comments');expect(menu.hidden).toBe(true);expect(button.getAttribute('aria-haspopup')).toBe('menu');expect(menu.getAttribute('role')).toBe('menu');
  const key=(node:Host,value:string,target:Host=node)=>{const event=new Event('keydown',{cancelable:true});Object.defineProperties(event,{key:{value},target:{value:target}});node.dispatchEvent(event);return event;};
  expect(key(button,'ArrowDown').defaultPrevented).toBe(true);expect(menu.hidden).toBe(false);expect(hostDocument.activeElement).toBe(items[0]!);
  key(menu,'End',items[0]);expect(hostDocument.activeElement).toBe(items[1]!);
  key(menu,'ArrowDown',items[1]);expect(hostDocument.activeElement).toBe(items[0]!);
  key(menu,'Escape',items[0]);expect(menu.hidden).toBe(true);expect(hostDocument.activeElement).toBe(button);
  button.click();expect(menu.hidden).toBe(false);
  const toButton=new Event('focusout');Object.defineProperty(toButton,'relatedTarget',{value:button});menu.dispatchEvent(toButton);
  expect(menu.hidden).toBe(false);button.click();expect(menu.hidden).toBe(true);expect(button.getAttribute('aria-expanded')).toBe('false');
  key(button,'Enter');items[0]!.click();expect(json).toBe(1);expect(menu.hidden).toBe(true);expect(hostDocument.activeElement).toBe(button);
  key(button,' ');items[1]!.click();expect(issue).toBe(1);expect(hostDocument.activeElement).toBe(button);
  key(button,'ArrowUp');expect(hostDocument.activeElement).toBe(items[1]!);menu.dispatchEvent(new Event('focusout'));expect(menu.hidden).toBe(true);
  expect(saved.textContent).toBe('Not submitted');
  bar.dispose();button.click();expect(menu.hidden).toBe(true);setLanguagePreference('ko');expect(items[0]!.textContent).toBe('Send comments');
 }finally{bar?.dispose();setLinkLanguage(link);setLanguagePreference(preference);hostDocument=oldFocus;if(previous)Object.defineProperty(globalThis,'document',previous);else Reflect.deleteProperty(globalThis,'document');}
});

test('#695 act bar save state: one model renders saved, unsaved, saving, failed with retry and read-only into the act node and its copies',async()=>{
 const previous=Object.getOwnPropertyDescriptor(globalThis,'document'),preference=getLanguagePreference(),link=getLinkLanguage();
 Object.defineProperty(globalThis,'document',{configurable:true,value:{createElement:(tag:string)=>new Host(tag)}});
 let bar:ReturnType<typeof mountActBar>|undefined;
 try{
  setLinkLanguage(null);setLanguagePreference('en');
  const state=new Host('span'),footer=new Host('span'),plain=new Host('span');let retried=0;
  bar=mountActBar({id:'save-act',saveState:state as unknown as HTMLElement,saveStateCopies:[{node:footer as unknown as HTMLElement,title:true},{node:plain as unknown as HTMLElement}]});
  const actions=bar.element.children[0] as unknown as Host;
  expect(bar.saveState()).toBeNull();expect(state.textContent).toBe('');expect(actions.children).toEqual([state]);
  const shown=(kind:ActSaveKind,text:string)=>{for(const node of [state,footer,plain]){expect(node.dataset.saveState).toBe(kind);expect(node.textContent).toBe(text);}expect(footer.getAttribute('title')).toBe(text);expect(plain.getAttribute('title')).toBeNull();expect(bar!.saveState()?.kind).toBe(kind);};
  bar.setSaveState({kind:'unsaved',text:'Unsaved changes.'});shown('unsaved','Unsaved changes.');expect(actions.children).toEqual([state]);
  bar.setSaveState({kind:'failed',text:'Review was NOT submitted.',title:'JOB_BODY_LIMIT · POST /jobs/x/ui/acts · 9 bytes · HTTP 413'});expect(state.getAttribute('title')).toBe('JOB_BODY_LIMIT · POST /jobs/x/ui/acts · 9 bytes · HTTP 413');expect(footer.getAttribute('title')).toBe('Review was NOT submitted.');
  bar.setSaveState({kind:'unsaved',text:'Unsaved changes.'});expect(state.getAttribute('title')).toBeNull();
  bar.setSaveState({kind:'saving',text:'Restoring source-bound view · inspection controls temporarily paused.'});shown('saving','Restoring source-bound view · inspection controls temporarily paused.');
  bar.setSaveState({kind:'failed',text:'Save failed.'});shown('failed','Save failed.');expect(actions.children).toEqual([state]);
  bar.setSaveState({kind:'failed',text:'Save failed.',retry:{label:'Send comments',run:()=>retried++}});shown('failed','Save failed.');
  const retry=actions.children[1]!;expect(actions.children).toEqual([state,retry]);expect(retry.hidden).toBe(false);expect(retry.textContent).toBe('Send comments');
  retry.click();expect(retried).toBe(1);
  bar.setSaveState({kind:'saved',text:'Local draft discarded · current submitted review retained.'});shown('saved','Local draft discarded · current submitted review retained.');expect(retry.hidden).toBe(true);
  retry.click();expect(retried).toBe(1);
  bar.setSaveState({kind:'read-only',text:'Read-only view: reopen with rig-review open to edit.',retry:{label:'Send comments',run:()=>retried++}});shown('read-only','Read-only view: reopen with rig-review open to edit.');expect(retry.hidden).toBe(true);
  bar.setSaveState({kind:'failed',text:'Save failed.',retry:{label:'Send comments',run:()=>retried+=10}});expect(retry.hidden).toBe(false);expect(actions.children.filter(node=>node===retry).length).toBe(1);retry.click();expect(retried).toBe(11);
  const snapshot=bar.saveState()!;snapshot.text='changed';expect(bar.saveState()?.text).toBe('Save failed.');
  const source=controllerSource('record-screen'),start=source.indexOf(' const state=rigInspector.actBar;',source.indexOf('async function startParts(')),end=source.indexOf(' bindPartsNavigation(stage)',start);
  expect(start).toBeGreaterThan(0);expect(end).toBeGreaterThan(start);
  const initializeParts=new Function('rigInspector','actReadOnly',new Bun.Transpiler({loader:'ts'}).transformSync(source.slice(start,end)));
  for(const readOnly of [null,'Read-only view: reopen with rig-review open to edit.']){
   initializeParts({actBar:bar},readOnly);shown(readOnly?'read-only':'unsaved',readOnly??'Not submitted');
  }
  bar.dispose();expect(actions.children).toEqual([state]);
 }finally{bar?.dispose();setLinkLanguage(link);setLanguagePreference(preference);if(previous)Object.defineProperty(globalThis,'document',previous);else Reflect.deleteProperty(globalThis,'document');}
});

test('#678 caller-owned parts regions without a parts explorer or right host share separators, collapse and drawers',()=>{
 const app=openHost({nonRig:true,tabs:['parts'],bottomPanel:true,kind:'parts'});
 try{
  expect(app.get('parts-explorer')).toBeNull();expect(app.get('stage-layout')).toBeNull();
  expect(app.layout.children.filter(node=>node.className.includes('workspace-separator')).map(node=>node.className)).toEqual(['workspace-separator workspace-leftWidth workspace-side-left']);
  expect(app.get('workspace-drawer-rightWidth')).toBeNull();
  const bottom=app.get('workspace-inspector'),body=app.bottomBody!,act=app.bottomPanel!.act,actHome=app.bottomPanel!.actHome;
  expect(bottom.parentElement!.style.gridTemplateRows).toContain('4px');
  app.bottomPanel!.collapse.click();app.flush();expect(body.hidden).toBe(true);expect(app.values.get('rig-review-bottom-collapsed/parts')).toBe('true');
  app.bottomPanel!.collapse.click();app.flush();expect(body.hidden).toBe(false);
  app.layout.clientWidth=300;app.layout.clientHeight=300;app.ui.refresh();app.flush();
  expect(app.get('workspace-left').parentElement).toBe(app.get('workspace-drawer-leftWidth'));
  expect(body.parentElement).toBe(app.get('workspace-drawer-inspectorHeight'));
  app.tabBinding!.select('parts');app.flush();expect(app.get('workspace-drawer-inspectorHeight').open).toBe(true);expect(app.get('workspace-drawer-inspectorHeight').contains(act)).toBe(false);expect(act.parentElement).toBe(actHome);
  app.layout.clientWidth=1400;app.layout.clientHeight=900;app.ui.refresh();app.flush();
  expect(body.parentElement).toBe(bottom);expect(act.parentElement).toBe(actHome);expect(app.get('workspace-left').parentElement).toBe(app.layout);
 }finally{app.close();}
});


test('#678 rig caller regions preserve the legacy shell DOM, labels, drawers and bottom controls in EN and KO',()=>{
 const preference=getLanguagePreference(),link=getLinkLanguage();
 try{
  for(const language of ['en','ko']){
   const legacy=openHost({explorerLeft:true,tabs:['rig','playback','feedback'],bottomPanel:true});let snapshot:ReturnType<typeof legacy.dom>;
   try{legacy.choose('settings-language',language);legacy.flush();snapshot=legacy.dom();}finally{legacy.close();}
   const explicit=openHost({explorerLeft:true,explicitRegions:true,tabs:['rig','playback','feedback'],bottomPanel:true});
   try{explicit.choose('settings-language',language);explicit.flush();expect(explicit.dom()).toEqual(snapshot!);}finally{explicit.close();}
  }
 }finally{setLinkLanguage(link);setLanguagePreference(preference);}
});

// Execute the shared act with a controlled clock and text sink for the EN/KO headline probes.
async function bindHeadlineProbe(askHeadline:object,seams:object,options:{waiting?:boolean;commentHost?:()=>boolean;refreshDraftState?:()=>void}={}){
 const source=await readFile(new URL('../web/inspector-act.ts',import.meta.url),'utf8');
 const declaration='export function bindRigAct(',last='renderAnswerControls,renderDraftState};\n}';
 const start=source.indexOf(declaration),end=source.indexOf(last,start);
 if(start<0||end<=start)throw new Error('RIG_ACT_HEADLINE_SOURCE_ANCHOR');
 const script=new Bun.Transpiler({loader:'ts'}).transformSync(source.slice(start+'export '.length,end+last.length));
 const bind=new Function('seams',`with(seams){${script};return bindRigAct;}`)({t,setSourceAttribute(){},...seams});
 const state={firstPublicationPrompt:!!options.waiting,pendingAnswers:[],askSentence:'',jobProgress:null};
 const rigInspector={act:{hidden:true},syncActRow(){},comments:{panel:{querySelector:()=>null}}};
 const act=bind(rigInspector,{askHeadline},{
  state,host:()=>null,notice:{classList:{contains:()=>false}},suspended:()=>false,disposed:()=>false,
  commentHost:options.commentHost??(()=>false),refreshDraftState:options.refreshDraftState??(()=>{}),
 }) as {renderPendingSubjects(subjects:readonly {kind:string;stage?:string;checkpointId?:string}[]):void;setJobProgress(value:{seq:number;phase:string;at:string;text:string;generation:number;step:{i:number;n:number}}|null):void};
 return {act,state};
}

test('#1232 historical verdict subjects leave the existing comment headline in EN/KO',async()=>{
 const raw={text:'',hidden:false,removeAttribute(){}};
 let statusRefreshes=0,commenting=false;
 const {act:{renderPendingSubjects:render}}=await bindHeadlineProbe(raw,{setSourceText(_:unknown,text:string){raw.text=text;}},{commentHost:()=>commenting,refreshDraftState:()=>{statusRefreshes++;}});
 render([]);expect(raw.hidden).toBe(false);expect(t(raw.text,undefined,'en')).toBe('Nothing is waiting for your answer.');expect(t(raw.text,undefined,'ko')).toBe('답변을 기다리는 요청이 없어요.');
 commenting=true;
 const headline="We're looking at the work together. Leave your thoughts as comments.";
 render([{kind:'review-verdict',stage:'rig-review'},{kind:'parts-verdict'},{kind:'interview-picks'},{kind:'checkpoint',checkpointId:'step-one'}]);expect(raw.hidden).toBe(false);
 expect(t(raw.text,undefined,'en')).toBe(enCatalog[headline]);
 expect(t(raw.text,undefined,'ko')).toBe(koCatalog[headline]);
 render([]);expect(raw.hidden).toBe(false);expect(raw.text).toBe(headline);expect(statusRefreshes).toBe(3);
});

test('#743 workspace owns detached portal lookup, settles redocking, and disposes only its drawers',async()=>{
 const first=openHost({ownedRoot:true,bottomPanel:true,tabs:['rig','feedback']}),fieldA=new Host('select');fieldA.id='part-set';first.panels.rig!.append(fieldA);
 const second=openHost({ownedRoot:true,bottomPanel:true,tabs:['rig','feedback']}),fieldB=new Host('select');fieldB.id=fieldA.id;second.panels.rig!.append(fieldB);
 try{
  first.layout.clientWidth=0;first.layout.clientHeight=0;first.ui.refresh();second.flush();
  expect(first.ownedRoot.contains(fieldA)).toBe(false);expect(first.ui.element(fieldA.id)).toBe(fieldA as unknown as HTMLElement);expect(second.ui.element(fieldB.id)).toBe(fieldB as unknown as HTMLElement);
  const foreign=new Host('input');foreign.id='only-second-source';second.panels.rig!.append(foreign);expect(first.ui.element(foreign.id)).toBeNull();
  first.layout.clientWidth=1400;first.layout.clientHeight=900;let settled=false;const ready=first.ui.settle().then(()=>{settled=true;});expect(settled).toBe(false);second.flush();await ready;
  expect(first.ownedRoot.contains(fieldA)).toBe(true);expect(first.ui.element(fieldA.id)).toBe(fieldA as unknown as HTMLElement);
  const ownDrawer=first.ui.element('workspace-drawer-inspectorHeight')!,otherDrawer=second.ui.element('workspace-drawer-inspectorHeight')!;
  first.ui.dispose();expect(ownDrawer.parentElement).toBeNull();expect(otherDrawer.parentElement).not.toBeNull();expect(second.ui.element(fieldB.id)).toBe(fieldB as unknown as HTMLElement);
 }finally{second.close();first.close();}
});

test('#904 waiting prompt never guesses a rig subject for model-free record and interview publications',async()=>{
 for(const subject of [{kind:'interview-picks'},{kind:'checkpoint'},{kind:'signoff'}]){
  const raw={hidden:true,text:'',removeAttribute(){}};
  const {act:{renderPendingSubjects:render},state}=await bindHeadlineProbe(raw,{setSourceText(_:unknown,value:string){raw.text=value;}},{waiting:true});
  render([]);expect(t(raw.text,undefined,'en')).toBe(enCatalog['job.waiting']);expect(t(raw.text,undefined,'ko')).toBe(koCatalog['job.waiting']);
  render([subject]);expect(raw.text).not.toBe('Check the rig and motion.');expect(state.firstPublicationPrompt).toBe(false);
  render([]);expect(raw.text).toBe('Nothing is waiting for your answer.');
 }
});

for(const language of ['en','ko'] as const)test('#987 ticks the current age through a historical verdict ask and stops when progress clears ('+language+')',async()=>{
 const catalog=language==='ko'?koCatalog:enCatalog;
 const at='2026-11-20T00:00:00.000Z',text='Check the parts.';
 let now=Date.parse(at),activeTick:(()=>void)|undefined;
 const attributes=new Map<string,string>();
 type TextPart=string|{data?:string;textContent?:string};
 let parts:TextPart[]=[];
 const headline={hidden:true,
  setAttribute(key:string,value:string){attributes.set(key,value);},removeAttribute(key:string){attributes.delete(key);},
  replaceChildren(...value:TextPart[]){parts=value;}};
 const seams={
  Date:{parse:Date.parse,now:()=>now},
  document:{createTextNode:(data:string)=>({data}),createElement:()=>({style:{},textContent:''})},
  setInterval(tick:()=>void){activeTick=tick;return 1;},clearInterval(){activeTick=undefined;},
  t:(key:string,values?:readonly (string|number)[],lang=language)=>t(key,values,lang),
  setSourceText(_:unknown,value:string){parts=[t(value,undefined,language)];},setSourceAttribute(_:unknown,key:string,value:string){attributes.set(key,value);}};
 const {act:render}=await bindHeadlineProbe(headline,seams);
 const read=()=>parts.map(part=>typeof part==='string'?part:part.data??part.textContent).join('');
 render.renderPendingSubjects([]);
 render.setJobProgress({seq:1,phase:'build',at,text,generation:0,step:{i:2,n:3}});
 const phase=catalog['job.progress.phase.build']+' · '+t('job.progress.step',[2,3],language);
 expect(read()).toBe(phase+' · '+text+' · '+catalog['job.progress.now']);
 expect(attributes.get('translate')).toBe('no');
 expect(attributes.get('title'),'#1041 the ellipsized headline keeps its full sentence in its title').toBe(read());
 const initialParts=parts;
 now+=1000;activeTick?.();
 expect(parts).toBe(initialParts);
 expect(read()).toBe(phase+' · '+text+' · '+t('job.progress.seconds',[1],language));
 now+=59000;activeTick?.();
 const quietParts=parts;
 expect(read()).toBe(t('job.progress.quiet',[1,phase],language));
 now+=60000;activeTick?.();
 expect(parts).toBe(quietParts);
 expect(read()).toBe(t('job.progress.quiet',[2,phase],language));
 render.renderPendingSubjects([{kind:'review-verdict',stage:'rig-review'}]);
 expect(read()).toBe(t('job.progress.quiet',[2,phase],language));
 expect(typeof activeTick).toBe('function');
 render.setJobProgress(null);
 expect(read()).toBe(catalog['Nothing is waiting for your answer.']);
 expect(attributes.has('translate')).toBe(false);
 expect(activeTick).toBeUndefined();
});

const columnsOf=(app:{layout:Host})=>app.layout.style.values.get('--workspace-columns');
test('#1385 communication dock renders ordered, read-only question sets before Comments',()=>{
 const app=openHost();
 try{
  const dock=mountCommunicationDock(()=>true,()=>null);
  const panel=dock.panel as unknown as Host;
  const comments=new Host('section');
  panel.append(comments);
  const ask=(prompt:string):InterviewSet['asks'][number]=>({id:prompt,prompt,options:[
   {id:'first',kind:'value',label:'First option',effect:'First effect',recommended:true},
   {id:'second',kind:'value',label:'Second option',effect:'Second effect',recommended:false},
  ]});
  const set=(id:string,...asks:InterviewSet['asks']):InterviewSet=>({
   id,question:id,stage:'interview',drafted_by:'test',drafted_at:'2026-12-04',asks,assembly:{rule:'concat'},
  });
  const sets=[set('one',ask('First prompt'),ask('Another prompt')),set('two',ask('Second prompt'))];
  dock.showQuestions(sets);
  const [group,feedback]=panel.children;
  expect(feedback).toBe(comments);
  const cards=group!.children;
  expect(cards.map(card=>[card.tagName,card.open,card.querySelector('.question-prompt')?.textContent]))
   .toEqual([['DETAILS',true,'First prompt'],['DETAILS',false,'Second prompt']]);
  const first=cards[0]!;
  expect(first.all().filter(node=>node.classes.has('question-prompt')).map(node=>node.textContent))
   .toEqual(['First prompt','Another prompt']);
  const options=first.all().filter(node=>node.classes.has('question-option'));
  expect(options.slice(0,2).map(row=>[row.children[0]?.textContent,row.querySelector('.question-effect')?.textContent,
   !!row.querySelector('.question-recommended')])).toEqual([['First option','First effect',true],['Second option','Second effect',false]]);
  expect(group!.all().filter(node=>['FORM','INPUT','BUTTON','TEXTAREA','SELECT'].includes(node.tagName))).toHaveLength(0);
  first.open=false;
  dock.showQuestions(sets);
  expect(panel.firstElementChild).toBe(group!);
  expect(first.open).toBe(false);
  dock.showQuestions([]);expect(panel.children).toEqual([comments]);
 }finally{app.close();}
});

test('#1242 the anchored Comments dock follows active comment transitions and keeps the original list in order',()=>{
 const app=openHost(),toggle=new Host('button'),calls:string[]=[];
 const feedback=new Host('section'),header=new Host('header'),list=new Host(),body=new Host();
 header.className='review-dialog-header';feedback.hidden=true;feedback.append(header,body);body.append(list);
 const html=(node:Host)=>node as unknown as HTMLElement;
 let record=false,active=false,row=false,ask=false;
 const dock=mountCommunicationDock(()=>record,()=>html(toggle));
 const select=dock.panel.querySelector.bind(dock.panel);
 dock.panel.querySelector=((selector:string)=>{
  if(selector==='.stage-comment-item[data-comment-id]')return row?html(list):null;
  if(selector==='form[data-job-ask], .stage-comment-item[data-comment-id]')return ask||row?html(list):null;
  return select(selector);
 }) as typeof dock.panel.querySelector;
 const dispose=dock.attach(html(app.layout),html(toggle),()=>active,()=>({
  refresh:()=>{calls.push('refresh');},concealCommunication:()=>{calls.push('conceal');},
 }));
 try{
  expect(dock.panel.parentElement).toBe(html(app.layout));
  expect(feedback.hidden).toBe(true);expect(dock.pending()).toBe(false);
  attachStageCommentList(html(feedback),dock.panel,id=>{expect(id).toBe('comments-list-host');return html(list) as never;});
  expect(feedback.hidden).toBe(false);expect(feedback.children).toEqual([header,list,body]);
  expect(dock.panel.firstElementChild).toBe(html(feedback));
  toggle.setAttribute('aria-pressed','true');app.mutate();expect(calls).toEqual([]);
  active=true;app.mutate();app.mutate();expect(calls).toEqual(['refresh']);
  row=true;toggle.setAttribute('aria-pressed','false');app.mutate();expect(dock.pending()).toBe(true);
  row=false;app.mutate();app.mutate();expect(calls).toEqual(['refresh','conceal']);expect(dock.pending()).toBe(false);
  ask=true;expect(dock.pending()).toBe(true);ask=false;
  record=true;expect(dock.pending()).toBe(true);record=false;expect(dock.pending()).toBe(false);
 }finally{dispose();app.close();}
});
test('#1041 the communication panel has its own saved width and is laid out only while something is pending',()=>{
 let pending=false;const store=new WorkspacePreferenceStore({storage:{getItem:()=>null,setItem:()=>{}},events:null,writer:'seed'});
 const stored=new Map<string,string>();const seeded=new WorkspacePreferenceStore({storage:{getItem:key=>stored.get(key)??null,setItem:(key,value)=>{stored.set(key,value);}},events:null,writer:'seed'});seeded.update({panels:{communicationWidth:420}});store.dispose();seeded.dispose();
 const app=openHost({bottomPanel:true,communication:{pending:()=>pending},stored:Object.fromEntries(stored)});
 try{
  app.layout.clientWidth=1440;app.layout.clientHeight=900;app.ui.refresh();app.flush();
  expect(app.right.hidden).toBe(true);expect(columnsOf(app)).toEndWith(' 0px 0px');expect(app.get('workspace-drawer-communicationWidth').open).toBe(false);
  pending=true;app.ui.refresh();app.flush();
  expect(app.right.hidden).toBe(false);expect(app.right.parentElement).toBe(app.layout);expect(columnsOf(app)).toEndWith(' 4px 420px');
  expect(app.layout.children.some(node=>node.className==='workspace-separator workspace-communicationWidth workspace-side-right'&&!node.hidden)).toBe(true);
  expect(app.ui.defaults().panels.communicationWidth).toBe(420);
  pending=false;app.ui.refresh();app.flush();expect(app.right.hidden).toBe(true);expect(columnsOf(app)).toEndWith(' 0px 0px');
 }finally{app.close();}
});
test('#1041 a docked panel stays resizable while the communication panel is hidden (separator ranges use the shown columns)',()=>{
 const app=openHost({bottomPanel:true,communication:{pending:()=>false}});
 try{
  app.layout.clientWidth=600;app.layout.clientHeight=900;app.ui.refresh();app.flush();
  expect(app.right.hidden).toBe(true);expect(columnsOf(app)).toStartWith('260px 4px ');
  const separator=app.layout.children.find(node=>node.className.startsWith('workspace-separator workspace-rightWidth'))!;
  expect(separator.getAttribute('aria-disabled')).toBe('false');
  expect(Number(separator.getAttribute('aria-valuemax'))).toBeGreaterThan(Number(separator.getAttribute('aria-valuemin')));
 }finally{app.close();}
});
test('#1041 revealing the panel lays out at once and leaves the bottom panel as it was',()=>{
 const app=openHost({bottomPanel:true,communication:{pending:()=>false}});
 try{
  app.layout.clientWidth=1440;app.layout.clientHeight=900;app.ui.refresh();app.flush();app.activate('rig');
  const rows=app.main.style.gridTemplateRows,selected=app.dom().filter(node=>node.attrs.some(([key,value])=>key==='aria-selected'&&value==='true')).map(node=>node.id+node.text),collapsed=app.inspector.dataset.collapsed;
  expect(columnsOf(app)).toEndWith(' 0px 0px');
  app.ui.revealCommunication();
  // No frame has run: the stage already has its final width when the caller arms pin mode.
  expect(columnsOf(app)).toEndWith(' 4px 360px');expect(app.right.hidden).toBe(false);
  expect(app.main.style.gridTemplateRows).toBe(rows);expect(app.inspector.dataset.collapsed).toBe(collapsed);expect(app.get('workspace-drawer-inspectorHeight').open).toBe(false);
  expect(app.dom().filter(node=>node.attrs.some(([key,value])=>key==='aria-selected'&&value==='true')).map(node=>node.id+node.text)).toEqual(selected);
 }finally{app.close();}
});
test('#1041 below the stage minimum the panel is a right drawer, non-modal for a question',()=>{
 for(const question of [true,false]){
  const app=openHost({bottomPanel:true,communication:{pending:()=>true}});
  try{
   if(question){const form=new Host('form');form.dataset.interviewMain='';app.right.append(form);}
   app.layout.clientWidth=500;app.layout.clientHeight=900;app.ui.refresh();app.flush();
   expect(app.right.parentElement?.id).toBe('workspace-drawer-communicationWidth');
   app.ui.revealCommunication();const drawer=app.get('workspace-drawer-communicationWidth');
   expect(drawer.open).toBe(true);expect(drawer.modal).toBe(!question);
  }finally{app.close();}
 }
});
test('#1041 a bottom panel with no controller block collapses to nothing and the stage takes the height',()=>{
 let bound=false;const app=openHost({bottomPanel:true,communication:{pending:()=>true,bound:()=>bound}});
 try{
  // #904: a job waiting for its first publication keeps its frame, bottom heading included.
  for(const button of app.bottomPanel!.strip.children)button.hidden=true;
  app.layout.clientWidth=1280;app.layout.clientHeight=600;app.ui.refresh();app.flush();
  expect(app.inspector.hidden).toBe(false);
  for(const button of app.bottomPanel!.strip.children)button.hidden=false;bound=true;app.ui.refresh();app.flush();
  expect(app.inspector.hidden).toBe(false);expect(app.main.style.gridTemplateRows).not.toBe('minmax(0,1fr) 0px 0px');
  for(const button of app.bottomPanel!.strip.children)button.hidden=true;app.ui.refresh();app.flush();
  expect(app.inspector.hidden).toBe(true);expect(app.main.style.gridTemplateRows).toBe('minmax(0,1fr) 0px 0px');
  expect(app.layout.children.concat(app.main.children).filter(node=>node.className.includes('workspace-inspectorHeight')).every(node=>node.hidden)).toBe(true);
 }finally{app.close();}
});
test('#1035 a region shown above the stage lays the workspace out before the next frame',()=>{
 const app=openHost({bottomPanel:true});
 try{
  // 1280x720 window: 551 px between the act row and the footer; a 254 px toolbar and chest bar leave no room for a docked bottom panel.
  app.layout.clientWidth=1016;app.layout.clientHeight=551;app.heading.clientHeight=92;app.ui.refresh();app.flush();
  expect(app.inspector.dataset.collapsed).toBe('false');const docked=app.main.style.gridTemplateRows;
  app.heading.clientHeight=254;app.mutate();
  expect(app.main.style.gridTemplateRows).not.toBe(docked);expect(app.inspector.dataset.collapsed).toBe('true');
 }finally{app.close();}
});
