import { controllerSource } from './helpers/rig-controller-source.ts';
import {createViewportController,createViewportState} from '../web/viewport-controller.ts';
import {createRigViewportProvider} from '../web/rig-viewport-provider.ts';
import {createPartsViewportProvider} from '../web/parts-viewport-provider.ts';
import {createViewControls,inspectionViewSwitch} from '../web/view-controls.ts';
import { setSourceText, applyDomI18n, getLanguagePreference, getLinkLanguage, setLanguagePreference, setSourceAttribute, setLinkLanguage, sourceTextContent, t, tr } from '../web/i18n.ts';
import { expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { enCatalog } from '../web/catalog-en.ts';
import { koCatalog } from '../web/catalog-ko.ts';
import { renderCommentProvenance, renderPartsCommentProvenance } from '../web/stage-comments.ts';
import { TestElement, makeTestDoc } from './helpers/i18n-dom.ts';

test('#743 live host notices and act status retain English source and render in EN/KO', async () => {
 const sessionSource = await readFile(new URL('../web/job-session-mount.ts', import.meta.url), 'utf8');
 const main = await readFile(new URL('../web/main.ts', import.meta.url), 'utf8');
 const inspector = await readFile(new URL('../web/inspector-blocks.ts', import.meta.url), 'utf8');
 const transpiler = new Bun.Transpiler({loader: 'ts'});
 const live = sessionSource.indexOf('export async function mountJobScreen(');
 const start = sessionSource.indexOf('    const rigScreen=createJobRigScreen(', live);
 const end = sessionSource.indexOf('    let bootstrapNotice:', start);
 expect(start).toBeGreaterThan(live);
 expect(end).toBeLessThan(sessionSource.length);
 // Execute the actual host wiring, rather than supplying an already corrected translator.
 const translate = new Function('createJobRigScreen', 'host', 'pageId', 'access', 'i18n', 't', 'jobWindowRefusal', 'dependencies',
  transpiler.transformSync(sessionSource.slice(start, end)) + ';return rigScreen.translate;')(
   (options: {translate: typeof t}) => options, {}, 'page', {}, {t}, t, String, {});
 const text = main.slice(main.indexOf('const text = '), main.indexOf('const option = '));
 const message = main.slice(main.indexOf('function message('), main.indexOf('async function api<'));
 const saveState = inspector.slice(inspector.indexOf(' const setSaveState='), inspector.indexOf(' return {element,refresh,setSaveState'));
 const cases: {key: string; values?: (string | number)[]; missing?: boolean; status?: 'unsaved' | 'saving' | 'saved'}[] = [
  {key: 'job.updated', values: ['A', 'B']}, {key: 'job.updated', values: ['B', 'C'], missing: true},
  {key: 'job.failed'}, {key: 'job.closed'}, {key: 'job.saved'},
  {key: 'Not submitted', status: 'unsaved'}, {key: 'Sending', status: 'saving'}, {key: 'Submitted', status: 'saved'}
 ];
 const preference = getLanguagePreference(), link = getLinkLanguage();
 try {
  setLinkLanguage(null);
  for (const lang of ['en', 'ko'] as const) {
   setLanguagePreference(lang);
   const {doc, root} = makeTestDoc() as unknown as {doc:Document;root:HTMLElement};
   for (const id of ['message', 'review-message', 'review-draft-state', 'status-copy']) {
    const node = doc.createElement('span'); node.id = id; root.append(node);
   }
   const render = new Function('el', 'setSourceText', 'setSourceAttribute', 'titledIds', 'host', 'paired', 'disposed',
    transpiler.transformSync(text + message) + ';return message;')(
     (id: string) => doc.getElementById(id), setSourceText, setSourceAttribute, new Set(['message']), {}, false, false);
   // Use the existing act bar renderer and its copies, through the same source-text writer.
   const renderStatus = new Function('options', 'setSourceText', 'setSourceAttribute',
    transpiler.transformSync('let current=null,retry=null;'+saveState) + ';return setSaveState;')({
     saveState: doc.getElementById('review-draft-state'), saveStateCopies: [{node: doc.getElementById('status-copy'), title: true}]
    }, setSourceText, setSourceAttribute);
   for (const entry of cases) {
    const english = t(entry.key, entry.values, 'en') + (entry.missing ? ' · '+t('job.incompatible', undefined, 'en') : '');
    const expected = t(entry.key, entry.values, lang) + (entry.missing ? ' · '+t('job.incompatible', undefined, lang) : '');
    const value = translate(entry.key, entry.values) + (entry.missing ? ' · '+translate('job.incompatible') : '');
    render(value);
    if (entry.status) renderStatus({kind: entry.status, text: value});
    // Repeated observer sweeps must not reverse a rendered Korean template into a raw key.
    applyDomI18n(doc as unknown as Document); applyDomI18n(doc as unknown as Document);
    for (const id of ['message', 'review-message', ...(entry.status ? ['review-draft-state', 'status-copy'] : [])]) {
     expect(doc.getElementById(id)!.textContent).toBe(expected);
     expect(sourceTextContent(doc.getElementById(id))).toBe(english);
    }
   }
  }
 } finally { setLinkLanguage(link); setLanguagePreference(preference); }
});

test('#739 rig Difference pixel count translates and round-trips in the existing dynamic DOM path',()=>{
 const key='Difference: {0} of {1} pixels differ, compared where the rig draws · rest still vs original painting.';
 const english=t(key,[64,100],'en'),korean=t(key,[64,100],'ko');
 expect(english).toBe('Difference: 64 of 100 pixels differ, compared where the rig draws · rest still vs original painting.');
 expect(korean).toBe('차이: 리그가 그리는 100픽셀 중 64픽셀 다름 · 정지 셋업과 원본 그림.');
 expect(tr(english,'ko')).toBe(korean);expect(tr(korean,'en')).toBe(english);
});

test('#756 translate=no ancestors preserve producer prose, table values and identities while chrome translates',()=>{
 const preference=getLanguagePreference();const {doc,root}=makeTestDoc();
 const raw=new TestElement('section',doc);raw.setAttribute('translate','no');
 const heading=new TestElement('summary',doc);heading.textContent='Frame';heading.title='Zoom out';
 const table=new TestElement('table',doc),head=new TestElement('thead',doc),column=new TestElement('th',doc),body=new TestElement('tbody',doc),cell=new TestElement('td',doc);
 column.textContent='Frame';cell.textContent='Pass';head.append(column);body.append(cell);table.append(head,body);raw.append(heading,table);
 const chrome=new TestElement('button',doc);chrome.textContent='Close';chrome.title='Zoom out';root.append(raw,chrome);
 try{
  for(const language of ['ko','en'] as const){setLanguagePreference(language);applyDomI18n(doc as unknown as Document);expect(heading.textContent).toBe('Frame');expect(heading.title).toBe('Zoom out');expect(column.textContent).toBe('Frame');expect(cell.textContent).toBe('Pass');expect(chrome.textContent).toBe(t('Close'));expect(chrome.title).toBe(t('Zoom out'));}
  raw.removeAttribute('translate');setLanguagePreference('ko');applyDomI18n(doc as unknown as Document);expect(column.textContent).toBe(t('Frame'));expect(heading.title).toBe(t('Zoom out'));
 }finally{setLanguagePreference(preference);}
});


test('#756 rendered semantic refusals remain idempotent across repeated translation and DOM refresh',()=>{
 const preference=getLanguagePreference();const {doc,root}=makeTestDoc();
 const note=doc.createElement('small');root.append(note);
 try{
  for(const key of ['JOB_REVIEW_READ_ONLY','JOB_STILL_UNAVAILABLE']){
   const english=enCatalog[key]!,korean=koCatalog[key]!;
   expect(tr(english,'ko')).toBe(korean);expect(tr(korean,'en')).toBe(english);
   for(const language of ['ko','en','ko','en'] as const){
    const expected=language==='ko'?korean:english;setLanguagePreference(language);
    note.textContent=t(key);note.title=t(key);
    for(let n=0;n<3;n++){expect(t(note.textContent)).toBe(expected);applyDomI18n(doc as unknown as Document);expect(note.textContent).toBe(expected);expect(note.title).toBe(expected);}
   }
  }
 }finally{setLanguagePreference(preference);}
});

test('#1009 provenance rig and motion SHA rows localize Not supplied in KO/EN while keeping supplied hex prefixes untranslated in code',async()=>{
 const mainSource=await readFile(new URL('../web/main.ts',import.meta.url),'utf8')+controllerSource('feedback-screen','record-screen');
 const compareSource=await readFile(new URL('../web/pair-review.ts',import.meta.url),'utf8');
 const transpiler=new Bun.Transpiler({loader:'ts'});
 const rpStart=mainSource.indexOf('function renderProvenance(): void {'),rpEnd=mainSource.indexOf('\nfunction renderCheckpoints(',rpStart);
 const partsStart=mainSource.indexOf(' const renderPartsProvenance='),partsEnd=mainSource.indexOf('\n renderPartsCommentSource(',partsStart);
 const reportSource=await readFile(new URL('../web/report-view.ts',import.meta.url),'utf8');
 const reportStart=reportSource.indexOf('function initReport(): void {'),reportEnd=reportSource.indexOf('\n function renderReportEvents(',reportStart);
 const cmpStart=compareSource.indexOf('function provenance(): void {'),cmpEnd=compareSource.indexOf('\nfunction renderFeedback(',cmpStart);
 expect(rpStart).toBeGreaterThan(0);expect(partsStart).toBeGreaterThan(0);expect(reportStart).toBeGreaterThan(0);expect(cmpStart).toBeGreaterThan(0);
 const preference=getLanguagePreference();
 try{
  const makeProvenanceDom=()=>{
   const {doc,root}=makeTestDoc();
   const version=doc.createElement('strong');version.id='provenance-version';
   const rig=doc.createElement('code');rig.id='provenance-rig';
   const motion=doc.createElement('code');motion.id='provenance-motion';
   const missing=doc.createElement('span');missing.id='provenance-motion-missing';missing.textContent='Not supplied';missing.hidden=true;
   const full=doc.createElement('pre');full.id='provenance-full';
   const summary=doc.createElement('span');summary.id='report-summary';
   const browser=doc.createElement('div');browser.id='report-browser';
   const unavail=doc.createElement('p');unavail.id='report-unavailable';
   const brief=doc.createElement('div');brief.id='provenance-brief';
   root.append(version,rig,motion,missing,full,summary,browser,unavail,brief);
   return {doc,version,rig,motion,missing,summary,brief};
  };
  // 1. Parts-verdict job (no rig, no motion): KO shows 제공되지 않음 in both rows, EN shows Not supplied.
  {
   const {doc,version,rig,motion,missing}=makeProvenanceDom();
   const viewDisposers:(()=>void)[]=[];
   const el=(id:string)=>doc.getElementById(id)!;
   const text=(id:string,v:string)=>setSourceText(el(id) as unknown as HTMLElement,v);
   const runParts=new Function('text','el','viewDisposers','onScreenLanguage','renderPartsCommentProvenance',transpiler.transformSync(mainSource.slice(partsStart,partsEnd)));
   setLanguagePreference('ko');
   runParts(text,el,viewDisposers,()=>{},renderPartsCommentProvenance);
   applyDomI18n(doc as unknown as Document);
   expect(version.textContent).toBe('파츠 패키지, 리깅 전');
   expect(rig.textContent).toBe('제공되지 않음');
   expect(motion.hidden).toBe(true);
   expect(missing.hidden).toBe(false);
   expect(missing.textContent).toBe('제공되지 않음');
   setLanguagePreference('en');
   runParts(text,el,viewDisposers,()=>{},renderPartsCommentProvenance);
   applyDomI18n(doc as unknown as Document);
   expect(version.textContent).toBe('Parts package, before rigging');
   expect(rig.textContent).toBe('Not supplied');
   expect(missing.textContent).toBe('Not supplied');
  }
  expect(mainSource).toContain('renderCues(); reportView.init();');
  // 2. Single-package renderProvenance: missing vs supplied rig/motion SHA, report-summary, and compare provenance-brief.
  {
   const {doc,rig,motion,missing,summary,brief}=makeProvenanceDom();
   const viewDisposers:(()=>void)[]=[];
   const el=(id:string)=>doc.getElementById(id)!;
   const text=(id:string,v:string)=>setSourceText(el(id) as unknown as HTMLElement,v);
   const session={sourceHash:'s'.repeat(64),reviewedSource:{packageRevision:'v1',rig:null as {sha256:string}|null,motion:null as {sha256:string}|null}};
   const data={report:null,a:{reviewedSource:{packageRevision:'v1',rig:{sha256:'abcdef0123456789'.padEnd(64,'0')},motion:null}},b:{reviewedSource:{packageRevision:'v2',rig:null,motion:null}},reference:{sha256:'fedcba9876543210'.padEnd(64,'0')}};
   const renderProv=new Function('session','text','el','renderCommentProvenance','viewDisposers','onScreenLanguage',transpiler.transformSync(mainSource.slice(rpStart,rpEnd))+';return renderProvenance;')(session,text,el,renderCommentProvenance,viewDisposers,()=>{});
   const initRep=new Function('reportSource','el','text',transpiler.transformSync(reportSource.slice(reportStart,reportEnd))+';return initReport;')(()=>data.report,el,text);
   const runCmp=new Function('el','data','session','document','text',transpiler.transformSync(compareSource.slice(cmpStart,cmpEnd))+';return provenance;')(el,data,{binding:{}},doc,(id:string,v:string)=>{el(id).textContent=v;});
   setLanguagePreference('ko');
   renderProv();initRep();runCmp();
   applyDomI18n(doc as unknown as Document);
   expect(rig.textContent).toBe('제공되지 않음');
   expect(motion.hidden).toBe(true);expect(missing.hidden).toBe(false);expect(missing.textContent).toBe('제공되지 않음');
   expect(summary.textContent).toBe('제공되지 않음');
   expect(brief.children[0]!.textContent).toBe('A · v1 / 리그 abcdef012345 / 모션 제공되지 않음');
   expect(brief.children[1]!.textContent).toBe('B · v2 / 리그 제공되지 않음 / 모션 제공되지 않음');

   // Supplied SHA stays untranslated in <code>
   session.reviewedSource={packageRevision:'v1',rig:{sha256:'abcdef0123456789'.padEnd(64,'0')},motion:{sha256:'1234567890abcdef'.padEnd(64,'0')}};
   renderProv();applyDomI18n(doc as unknown as Document);
   expect(rig.textContent).toBe('abcdef012345…');
   expect(motion.hidden).toBe(false);expect(missing.hidden).toBe(true);expect(motion.textContent).toBe('1234567890ab…');
  }
  // 3. Control that fails on 93280e2: writing raw 'Not supplied' into <code id="provenance-rig"> and <code id="provenance-motion"> leaves English in KO because isExemptElement skips <code> outside p.hint.
  {
   const {doc,rig,motion}=makeProvenanceDom();
   const el=(id:string)=>doc.getElementById(id)!;
   const text=(id:string,v:string)=>setSourceText(el(id) as unknown as HTMLElement,v);
   setLanguagePreference('ko');
   text('provenance-rig','Not supplied');text('provenance-motion','Not supplied');
   applyDomI18n(doc as unknown as Document);
   expect(rig.textContent).toBe('Not supplied');
   expect(motion.textContent).toBe('Not supplied');
  }
 }finally{setLanguagePreference(preference);}
});

test('#1037 F13 + R3a: rig and parts viewport providers share one zoom readout shape and interview View switch uses shared view names with no file name',async()=>{
 const preference=getLanguagePreference();
 try{
  const makeProviderDom=()=>{
   const nodes=new Map<string,HTMLElement>();
   const el=<T extends HTMLElement>(id:string)=>{
    if(!nodes.has(id))nodes.set(id,{id,clientWidth:640,clientHeight:480,hidden:false,checked:true,textContent:'',style:{},setAttribute(){}} as unknown as HTMLElement);
    return nodes.get(id)! as T;
   };
   return {nodes,el};
  };
  for(const lang of ['en','ko'] as const){
   setLanguagePreference(lang);
   for(const [active,zoom,targetLabel]of [['rig',1,'Rig'],['reference',16,'Reference']] as const){
    const rigDom=makeProviderDom(),partsDom=makeProviderDom();
    if(active==='reference'){rigDom.el('rig-pane').hidden=true;partsDom.el('rig-pane').hidden=true;}
    const rigState=createViewportState(),partsState=createViewportState();
    rigState.activeCamera=partsState.activeCamera=active;
    rigState.zoom=partsState.zoom=rigState.referenceZoom=partsState.referenceZoom=zoom;
    const rigCtrl=createViewportController(createRigViewportProvider({
     el:rigDom.el,player:()=>({bounds:()=>({x:0,y:0,width:100,height:100}),renderer:{syncPixelRatio(){}}} as unknown as import('@rig-c/play').RigPlayer),
     assets:()=>({stage:{x:0,y:0,width:100,height:100}} as unknown as import('@rig-c/play').ModelAssets),referenceSize:()=>({width:100,height:100}),
     view:()=>active,referenceGeneration:()=>0,parts:()=>null,
     text:(id,value)=>{rigDom.el(id).textContent=t(value,undefined,lang);},message:()=>{},redrawOverlay:()=>{},
    },rigState),rigState);
    const partsCtrl=createViewportController(createPartsViewportProvider({
     el:partsDom.el,canvas:{width:100,height:100} as HTMLCanvasElement,
     reference:()=>({width:100,height:100} as HTMLCanvasElement),
     frameSize:()=>({w:100,h:100}),message:()=>{},
    },partsState),partsState);
    rigCtrl.renderCameraControls();
    partsCtrl.renderCameraControls();
    const expected=`${Math.round(zoom*100)}% · ${t(targetLabel)}`;
    expect(rigDom.el('zoom-value').textContent).toBe(expected);
    expect(partsDom.el('zoom-value').textContent).toBe(expected);
   }
  }

  // Interview View switch uses shared view names (no file name) for 1 image and numbered Reference {0} for 2+ images, and preserves control order.
  const paneSource=await readFile(new URL('../web/reference-pane.ts',import.meta.url),'utf8');
  const declaration='export function syncQuestionImage(';
  const start=paneSource.indexOf(declaration),end=paneSource.indexOf('\n}',start);
  expect(start).toBeGreaterThan(0);expect(end).toBeGreaterThan(start);
  const syncSource=new Bun.Transpiler({loader:'ts'}).transformSync(paneSource.slice(start,end+2).replace(declaration,'function syncQuestionImage('));
  const run=new Function('stage','sourceTextContent','showReference',`${syncSource};syncQuestionImage(stage);`);
  const {doc,root}=makeTestDoc();
  const savedDoc=(globalThis as {document?:Document}).document;
  Object.defineProperty(globalThis,'document',{value:doc,configurable:true});
  try{
   for(const lang of ['en','ko'] as const){
    setLanguagePreference(lang);
    const singleExpected=t('Reference');
    const pairExpected=[t('Reference {0}',[1]),t('Reference {0}',[2])];
    expect(pairExpected[0]).not.toBe(pairExpected[1]);
    for(const [interviewImages,expectedLabels]of [
     [[{name:'reference.png',src:'/img/0'}],[singleExpected]],
     [[{name:'reference.png',src:'/img/0'},{name:'background',src:'/img/1'}],pairExpected],
    ] as const){
     const controls=createViewControls({layout:'rigStep1',viewSwitch:inspectionViewSwitch(()=>{},true)});
     const zoomGroup=controls.zoomGroup as unknown as TestElement;
     root.replaceChildren(zoomGroup);
     expect(zoomGroup.children.map((n:TestElement)=>n.id)).toEqual(['zoom-in','zoom-out','fit','native-one','view-menu','zoom-value']);
     const nodes=new Map<string,HTMLElement>();
     const el=(id:string)=>{if(!nodes.has(id)){const n=doc.createElement('div');n.id=id;nodes.set(id,n as unknown as HTMLElement);}return nodes.get(id)!;};
     const scope={
      disposed:false,releaseInterview:null,
      host:{record:{questionPictures:interviewImages.map((image,i)=>({...image,path:`inputs/${i}.png`,sha256:String(i).repeat(64)}))}},
      activeInterviewImages:null,activeInterviewImage:null,
      view:'compare',viewport:{state:createViewportState(),cancelFit(){},bindControls:()=>()=>{},bindNavigation:()=>()=>{}},
      el,button:(id:string)=>el(id),controls,chooseInspectionView(){},
      referenceInput:{state:'absent'},referenceSize:null,referenceGeneration:0,
      video:null,controlledVideoSample:null,sequence:null,sequenceSvg:null,selectedPerson:'',lastPoseFrame:-1,
      unitScaleMessage(){},sourceTextContent:()=>'',message(){},showReference:async()=>{},
      renderLayout(){},workspace:null,fitCamera(){},
     };
     // The fixture supplies picture identities and observes the View switch before image decoding.
     run(scope,scope.sourceTextContent,scope.showReference);
     const viewSwitch=controls.viewSwitch as unknown as TestElement;
     const viewLabel=viewSwitch.querySelectorAll('*').find((n:TestElement)=>n.id==='view-menu-label')!;
     const itemButtons=viewSwitch.querySelectorAll('button');
     expect(viewLabel.textContent).toBe(expectedLabels[0]);
     expect(itemButtons.map((b:TestElement)=>b.textContent)).toEqual([...expectedLabels]);
     if(itemButtons.length>1)expect(new Set(itemButtons.map((b:TestElement)=>b.textContent)).size).toBe(itemButtons.length);
     expect(itemButtons.map((b:TestElement)=>b.dataset.view)).toEqual(interviewImages.map((_,i)=>`interview-image-${i}`));
     expect(viewSwitch.textContent).not.toContain('reference.png');
     expect(viewSwitch.textContent).not.toContain('background');
    }
   }
  }finally{
   if(savedDoc)Object.defineProperty(globalThis,'document',{value:savedDoc,configurable:true});
   else delete (globalThis as {document?:Document}).document;
  }
 }finally{
  setLanguagePreference(preference);
 }
});
