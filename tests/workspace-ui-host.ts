import {suiteControllerSource} from './helpers/suite-controller-source.ts';
import {getLanguagePreference,getLinkLanguage,setLanguagePreference,setLinkLanguage,t} from '../web/i18n.ts';
import {mountRigInspector,mountBottomPanel,mountActBar,type ActSaveKind} from '../web/inspector-blocks.ts';
import {rigWorkspaceMarkup,rigReviewDialogMarkup} from '../src/rig-workspace-markup.ts';
import {expect,test} from 'bun:test';
import {bindWorkspaceUI} from '../web/workspace-ui.ts';
import {bindInspectorTabs} from '../web/view-controls.ts';
import {readFile} from 'node:fs/promises';

export const controllerSource=suiteControllerSource();

/** Minimal DOM host exercises the real UI coordinator; it does not claim browser layout/focus acceptance. */
export class Host extends EventTarget {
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
export function openHost(options:{ownedRoot?:boolean;nonRig?:boolean;explicitRegions?:boolean;explorerLeft?:boolean;tabs?:string[];currentTheme?:()=>'system'|'dark'|'light';leftHeader?:boolean;pressed?:boolean;direction?:boolean;bottomPanel?:boolean;kind?:string;stored?:Record<string,string>;communication?:{pending:()=>boolean;bound?:()=>boolean}}={}){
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

let mainText:Promise<string>|undefined;
export const mainSource=()=>mainText??=readFile(new URL('../web/main.ts',import.meta.url),'utf8');

export function registerActBar(){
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
}
