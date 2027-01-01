import {enCatalog} from '../web/catalog-en.ts';
import {koCatalog} from '../web/catalog-ko.ts';
import {t} from '../web/i18n.ts';
import {expect,test} from 'bun:test';
import {mountCommunicationDock} from '../web/workspace-ui.ts';
import {attachStageCommentList} from '../web/stage-comments.ts';
import {WorkspacePreferenceStore} from '../web/workspace-preferences.ts';
import type {InterviewSet} from '../src/interview-project.ts';
import {readFile} from 'node:fs/promises';
import {openHost,Host} from './workspace-ui-host.ts';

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

export function registerCommunicationDock(){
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
}
