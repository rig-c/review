import {getLanguage,getLanguagePreference,getLinkLanguage,setLanguagePreference,setLinkLanguage} from '../web/i18n.ts';
import {expect,test} from 'bun:test';
import {workspaceResizeRange,workspaceResizeTarget} from '../web/workspace-ui.ts';
import {allocateWorkspaceLayout} from '../web/workspace-layout.ts';
import {workspacePreferenceKey,WorkspacePreferenceStore} from '../web/workspace-preferences.ts';
import {readFile} from 'node:fs/promises';
import {openHost,mainSource,Host,registerActBar} from './workspace-ui-host.ts';
import {registerWorkspaceShell} from './workspace-ui-shell.ts';
import {registerCommunicationDock} from './workspace-ui-communication.ts';

test('compressed sidebar handles advertise reachable sizes and invert allocator without drift',()=>{
 const available={width:700,height:500},desired={leftWidth:420,rightWidth:550,inspectorHeight:500};
 for(const panel of ['leftWidth','rightWidth','inspectorHeight'] as const){
  const range=workspaceResizeRange(available,desired,panel);expect(range.min).toBeLessThanOrEqual(range.value);expect(range.max).toBeGreaterThanOrEqual(range.value);
  for(const fraction of [0,.1,.5,.9,1]){const target=range.min+(range.max-range.min)*fraction,changed=workspaceResizeTarget(available,desired,panel,target),actual=allocateWorkspaceLayout(available,{...desired,[panel]:changed});expect(actual[panel]).toBeCloseTo(target,8);}
 }
 const narrow={width:390,height:300};expect(workspaceResizeRange(narrow,desired,'rightWidth').enabled).toBe(false);expect(workspaceResizeTarget(narrow,desired,'rightWidth',0)).toBe(550);expect(desired).toEqual({leftWidth:420,rightWidth:550,inspectorHeight:500});
});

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
registerWorkspaceShell();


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
registerActBar();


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
registerCommunicationDock();
