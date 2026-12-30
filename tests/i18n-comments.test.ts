import { applyDomI18n, getLanguagePreference, setLanguagePreference } from '../web/i18n.ts';
import { expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { feedbackItemComments, projectComments, timeOnlyBasis } from '../src/stage-comment.ts';
import { koCatalog } from '../web/catalog-ko.ts';
import { feedbackWithCommentGroups, formatFeedbackIssues } from '../src/feedback-export.ts';
import { bindStageComments } from '../web/stage-comments.ts';
import { TestElement, makeTestDoc } from './helpers/i18n-dom.ts';
import type { Feedback, ReviewSession } from '../src/session.ts';

test('stage comments (#276) switch live between en and ko including hints, refusal note, and toolbar count while preserving open draft and reviewer summary',async()=>{
 class Node {
  children:Node[]=[];parent:Node|null=null;style:Record<string,string>={};dataset:Record<string,string>={};className='';id='';textContent='';title='Comment · C';value='';placeholder='';type='';maxLength=0;hidden=false;disabled=false;readOnly=false;clientWidth=100;clientHeight=100;clientLeft=0;clientTop=0;captured=new Set<number>();attributes=new Map<string,string>();listeners=new Map<string,Function[]>();onclick:Function|null=null;onsubmit:Function|null=null;onkeydown:Function|null=null;
  classList={toggle:()=>{}};
  append(...nodes:Node[]){for(const n of nodes){n.parent=this;this.children.push(n);}}after(...nodes:Node[]){for(const n of nodes){n.parent=this.parent;this.parent?.children.push(n);}}replaceChildren(...nodes:Node[]){this.children=[];this.append(...nodes);}remove(){if(this.parent)this.parent.children=this.parent.children.filter(n=>n!==this);}setAttribute(k:string,v:string){this.attributes.set(k,v);}getAttribute(k:string){return this.attributes.get(k)??null;}closest(_selector:string):Node|null{return null;}focus(){}getBoundingClientRect(){return {left:0,top:0};}
  addEventListener(k:string,f:Function){this.listeners.set(k,[...(this.listeners.get(k)??[]),f]);}removeEventListener(k:string,f:Function){this.listeners.set(k,(this.listeners.get(k)??[]).filter(fn=>fn!==f));}dispatch(k:string,e:unknown={}){for(const f of this.listeners.get(k)??[])f(e);}async emit(k:string,e:unknown={}){await Promise.all((this.listeners.get(k)??[]).map(f=>f(e)));}setPointerCapture(id:number){this.captured.add(id);}hasPointerCapture(id:number){return this.captured.has(id);}releasePointerCapture(id:number){this.captured.delete(id);this.dispatch('lostpointercapture',{pointerId:id});}
 }
 const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAABHNCSVQICAgIfAhkiAAAAAFzUkdCAK7OHOkAAAALSURBVAiZY2AAAgAABQABYlUyiAAAAABJRU5ErkJggg==';
 const sha='a'.repeat(64);
 const camera={space:'world' as const,center:{x:0,y:0},zoom:1,viewport:{width:100,height:100},visible:{x:-50,y:-50,width:100,height:100}};
 const bookmark={schema:'rig-review-inspection/1',binding:{mode:'single',sourceHash:sha,rigs:[null]},time:0,animation:'idle',theme:'dark',layers:{images:true,meshes:false,bones:false},view:{schema:'rig-review-view/1',cameras:{rig:camera,a:null,b:null,reference:null}},selection:{inspector:'playback'}};
 const commentRecord={schema:'rig-review-comment/1',mode:'animate',viewport:'rig',frame:{index:0,basis:'producer'},time:0,animation:'idle',sourceHash:sha,modelHash:null,referenceHash:null,referenceId:null,camera,screen:{x:50,y:50,width:0,height:0},world:{x:0,y:0,width:0,height:0},slots:[],crop:{path:`comment-crops/${sha}.png`,sha256:sha,png:'data:image/png;base64,'+png,width:1,height:1},bookmark};
 // Use "Reset" as the reviewer's own summary to prove it is never translated even when matching a catalogue word.
 const feedbackRows:Feedback[]=[{id:'c-1',frameStart:0,frameEnd:0,target:{kind:'rig',name:'probe'},category:'defect',summary:'Reset',context:{animation:'idle',time:0,frame:0,comment:commentRecord}}];
 const lockedIds=new Set<string>();
 let refusalReason:string|null=null;
 const toggle=new Node(),toolbar=new Node(),workspace=new Node(),pane=new Node(),doc=Object.assign(new Node(),{createElement:()=>new Node(),getElementById:(_id:string):Node|null=>null,documentElement:new Node()}),win=new Node(),saved=new Map<string,unknown>();
 toolbar.append(toggle);
 toolbar.closest=((selector:string)=>selector==='main'?workspace:null);
 doc.createElement=()=>new Node();
 doc.getElementById=(id:string)=>id==='stage-comment'?toggle:null;
 doc.documentElement=new Node();
 for(const [k,v]of Object.entries({document:doc,window:win,requestAnimationFrame:():number=>1,cancelAnimationFrame:()=>{}})){saved.set(k,(globalThis as unknown as Record<string,unknown>)[k]);(globalThis as unknown as Record<string,unknown>)[k]=v;}
 setLanguagePreference('en');
 const tool=bindStageComments({
  toolbar:toolbar as unknown as HTMLElement,
  viewports:{rig:pane as unknown as HTMLElement},
  pose:()=>({mode:'animate',camera,frame:{index:0,basis:'producer'},time:0,animation:'idle',turn:null,sourceHash:sha,modelHash:null,referenceHash:null,referenceId:null,rig:'probe'}),
  pause:async()=>{},
  bookmark:()=>bookmark,
  restore:async()=>{},
  feedback:()=>feedbackRows,
  locked:id=>lockedIds.has(id),
  add:f=>feedbackRows.push(f),
  changed:()=>{},
  error:()=>{},
  refusal:()=>refusalReason,
  blocked:()=>false,
 });
 try{
  const list=workspace.children.find(n=>n.id==='stage-comment-list')!;
  const refusalNote=toolbar.children.find(n=>n.id==='stage-comment-refusal')!;
  expect(toggle.textContent).toBe('Comment · C (1)');
  expect(toggle.title).toBe('Comment · C');

  // Open existing comment in composer and type an in-progress draft edit.
  const rowBtn=list.children.find(n=>n.className==='stage-comment-item')!.children[0]!;
  expect(rowBtn.textContent).toContain('· Reset');
  await rowBtn.onclick!();
  const composer=pane.children.find(n=>n.className.includes('stage-comment-composer'))!;
  expect(composer.children[1]!.textContent).toBe('Enter saves · Escape cancels');
  expect(composer.children.find(n=>n.className==='stage-comment-delete')!.textContent).toBe('Delete');
  composer.children[0]!.value='In-progress draft note';

  // Switch live to Korean: composer stays open, draft text is untouched, UI chrome and pin aria-label translate, while reviewer summary "Reset" stays untouched.
  setLanguagePreference('ko');
  expect(toggle.textContent).toBe('코멘트 · C (1)');
  expect(toggle.title).toBe('코멘트 · C');
  expect(list.getAttribute('aria-label')).toBe('코멘트');
  expect(list.children[0]!.textContent).toBe('코멘트');
  expect(composer.getAttribute('aria-label')).toBe('코멘트 작성기');
  expect(composer.children[0]!.getAttribute('aria-label')).toBe('코멘트 내용');
  expect(composer.children[0]!.placeholder).toBe('이 지점에 대해 설명하세요…');
  expect(composer.children[0]!.value).toBe('In-progress draft note');
  expect(composer.children[1]!.textContent).toBe('Enter로 저장 · Escape로 취소');
  expect(composer.children.find(n=>n.className==='stage-comment-delete')!.textContent).toBe('삭제');
  const koRowBtn=list.children.find(n=>n.className==='stage-comment-item')!.children[0]!;
  expect(koRowBtn.textContent).toEndWith('· Reset');
  const pin=pane.children[0]!.children[1]!;
  expect(pin.getAttribute('aria-label')).toBe('코멘트 1: Reset');
  expect(pin.title).toBe('Reset');

  // Lock comment and trigger refusal note: verify read-only hint and refusal note translate between ko and en.
  lockedIds.add('c-1');
  refusalReason='COMMENT_APPLIED_BUILD_UNSUPPORTED: return to the inspected source before commenting on this applied scratch build';
  await koRowBtn.onclick!();
  const roComposer=pane.children.find(n=>n.className.includes('stage-comment-composer'))!;
  expect(roComposer.children[1]!.textContent).toBe('읽기 전용 · Escape로 닫기');
  expect(refusalNote.textContent).toBe('COMMENT_APPLIED_BUILD_UNSUPPORTED: 적용된 임시 빌드에 코멘트를 남기려면 먼저 점검 중인 소스로 돌아가세요');
  expect(list.children.find(n=>n.className==='stage-comment-refusal-note')!.textContent)
   .toBe('COMMENT_APPLIED_BUILD_UNSUPPORTED: 적용된 임시 빌드에 코멘트를 남기려면 먼저 점검 중인 소스로 돌아가세요');
  expect(list.children.find(n=>n.className==='stage-comment-item')!.children[1]!.textContent).toBe('제출됨');

  setLanguagePreference('en');
  expect(roComposer.children[1]!.textContent).toBe('Read only · Escape closes');
  expect(refusalNote.textContent).toBe('COMMENT_APPLIED_BUILD_UNSUPPORTED: return to the inspected source before commenting on this applied scratch build');
  expect(list.children.find(n=>n.className==='stage-comment-item')!.children[1]!.textContent).toBe('Submitted');
 }finally{
  tool.dispose();
  setLanguagePreference('system');
  for(const [k,v]of saved)(globalThis as unknown as Record<string,unknown>)[k]=v;
 }
});

test('#1026 stage comment row localizes producer and multi-digit reference frame basis labels in KO while keeping EN, reviewer summary, and act projection byte-identical',()=>{
 const preference=getLanguagePreference();
 // jscpd:ignore-start -- isolated per-test DOM/stage-comment harness setup keeps each i18n bar self-contained
 const {doc,root}=makeTestDoc();
 const main=doc.createElement('main');
 const toolbar=doc.createElement('div');
 const toggle=doc.createElement('button');toggle.id='stage-comment';toggle.title='Comment · C';
 toolbar.append(toggle);
 const pane=doc.createElement('div');pane.clientWidth=100;pane.clientHeight=100;
 main.append(toolbar,pane);
 root.append(main);
 const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAABHNCSVQICAgIfAhkiAAAAAFzUkdCAK7OHOkAAAALSURBVAiZY2AAAgAABQABYlUyiAAAAABJRU5ErkJggg==';
 const sha='c'.repeat(64);
 // jscpd:ignore-end
 const camera={space:'world' as const,center:{x:0,y:0},zoom:1,viewport:{width:100,height:100},visible:{x:-50,y:-50,width:100,height:100}};
 const singleBookmark={schema:'rig-review-inspection/1',binding:{mode:'single',sourceHash:sha,rigs:[null]},time:0.166667,animation:'idle',theme:'dark',layers:{images:true,meshes:false,bones:false},view:{schema:'rig-review-view/1',cameras:{rig:camera,a:null,b:null,reference:null}},selection:{inspector:'playback'}};
 const compareBookmark={schema:'rig-review-inspection/1',binding:{mode:'compare',sourceHash:sha,rigs:[null,null]},time:5,animation:'idle',theme:'dark',layers:{images:true,meshes:false,bones:false},view:{schema:'rig-review-view/1',cameras:{rig:null,a:camera,b:camera,reference:camera}},selection:{mode:'compare',inspector:'playback'}};
 const producerMark={schema:'rig-review-comment/1' as const,mode:'animate' as const,viewport:'rig' as const,frame:{index:4,basis:'producer' as const},time:0.166667,animation:'idle',sourceHash:sha,modelHash:null,referenceHash:null,referenceId:null,camera,screen:{x:40,y:40,width:0,height:0},world:{x:0,y:0,width:0,height:0},slots:[],crop:{path:`comment-crops/${sha}.png`,sha256:sha,png:'data:image/png;base64,'+png,width:1,height:1},bookmark:singleBookmark};
 const referenceMark={...producerMark,mode:'compare' as const,viewport:'reference' as const,frame:{index:120,basis:'reference' as const},time:5,bookmark:compareBookmark};
 const reviewerSummary='Not drawn at current pose';
 expect(koCatalog[reviewerSummary]).toBe('현재 포즈에서 그려지지 않음');
 const feedbackRows:Feedback[]=[
  {id:'sc-producer',frameStart:4,frameEnd:4,target:{kind:'rig',name:'probe'},category:'defect',summary:reviewerSummary,context:{animation:'idle',time:0.166667,frame:4,interval:{frameStart:4,frameEnd:4,inclusive:true},comment:producerMark}},
  {id:'sc-reference',frameStart:120,frameEnd:120,target:{kind:'rig',name:'probe'},category:'defect',summary:'Reset',context:{animation:'idle',time:5,frame:null,interval:{frameStart:120,frameEnd:120,inclusive:true},comment:referenceMark}},
 ];
 const expectedSnapshot=JSON.stringify(feedbackRows);
 const expectedProjection=projectComments(feedbackItemComments(feedbackRows));
 const parsedSession={schema:'rig-review-session/1',id:'probe',revision:'v1',sourceHash:sha,reviewedSource:{packageRevision:'v1',rig:null,motion:null},referenceBinding:null,status:'changes-requested',updatedAt:'2026-11-20T00:00:00.000Z',checkpoints:{},feedback:feedbackRows,feedbackWarnings:[],historyWarnings:[]} as unknown as ReviewSession;
 const expectedExportJson=JSON.stringify(feedbackWithCommentGroups(parsedSession));
 const expectedExportMd=formatFeedbackIssues(parsedSession);
 expect(expectedExportMd).toContain('- Viewport: rig · frame basis: producer');
 // jscpd:ignore-start -- isolated per-test global DOM binding and bindStageComments fixture shared with #1037 cases below
 expect(expectedExportMd).toContain('- Viewport: reference · frame basis: reference');
 const savedGlobals=new Map<string,unknown>();
 for(const [k,v]of Object.entries({document:doc,window:root,requestAnimationFrame:():number=>1,cancelAnimationFrame:()=>{}})){
  savedGlobals.set(k,(globalThis as unknown as Record<string,unknown>)[k]);
  (globalThis as unknown as Record<string,unknown>)[k]=v;
 }
 setLanguagePreference('ko');
 const tool=bindStageComments({
  toolbar:toolbar as unknown as HTMLElement,
  viewports:{rig:pane as unknown as HTMLElement},
  pose:()=>({mode:'animate',camera,frame:{index:4,basis:'producer'},time:0.166667,animation:'idle',turn:null,sourceHash:sha,modelHash:null,referenceHash:null,referenceId:null,rig:'probe'}),
  pause:async()=>{},
  // jscpd:ignore-end
  bookmark:()=>singleBookmark,
  restore:async()=>{},
  feedback:()=>feedbackRows,
  locked:()=>false,
  add:f=>feedbackRows.push(f),
  changed:()=>{},
  error:()=>{},
  refusal:()=>null,
  blocked:()=>false,
 });
 try{
  const list=main.children.find((n:TestElement)=>n.id==='stage-comment-list')!;
  const rowTexts=()=>list.children.filter((n:TestElement)=>n.className==='stage-comment-item').map((item:TestElement)=>item.children[0]!.textContent);
  applyDomI18n(doc as unknown as Document);
  expect(rowTexts()).toEqual([
   `1 · 애니메이트 · 리그 · F4 (프로듀서) · ${reviewerSummary}`,
   '2 · 비교 · 레퍼런스 · F120 (레퍼런스) · Reset',
  ]);
  expect(JSON.stringify(feedbackRows)).toBe(expectedSnapshot);
  expect(projectComments(feedbackItemComments(feedbackRows))).toBe(expectedProjection);
  expect(JSON.stringify(feedbackWithCommentGroups(parsedSession))).toBe(expectedExportJson);
  expect(formatFeedbackIssues(parsedSession)).toBe(expectedExportMd);

  setLanguagePreference('en');
  applyDomI18n(doc as unknown as Document);
  expect(rowTexts()).toEqual([
   `1 · Animate · Rig · F4 (producer) · ${reviewerSummary}`,
   '2 · Compare · Reference · F120 (reference) · Reset',
  ]);
  expect(JSON.stringify(feedbackRows)).toBe(expectedSnapshot);
  expect(projectComments(feedbackItemComments(feedbackRows))).toBe(expectedProjection);
  expect(JSON.stringify(feedbackWithCommentGroups(parsedSession))).toBe(expectedExportJson);
  expect(formatFeedbackIssues(parsedSession)).toBe(expectedExportMd);
 }finally{
  tool.dispose();
  setLanguagePreference(preference);
  for(const [k,v]of savedGlobals)(globalThis as unknown as Record<string,unknown>)[k]=v;
 }
});


test('#1037 F03: stage comment rows localize mode and viewport in sentence case in KO and EN with no uppercase prefix',async()=>{
 const stageCommentsSource=await readFile(new URL('../web/stage-comments.ts',import.meta.url),'utf8');
 const preference=getLanguagePreference();
 const {doc,root}=makeTestDoc();
 const main=doc.createElement('main'),toolbar=doc.createElement('div'),toggle=doc.createElement('button'),pane=doc.createElement('div');
 toggle.id='stage-comment';toggle.title='Comment · C';pane.clientWidth=100;pane.clientHeight=100;
 toolbar.append(toggle);main.append(toolbar,pane);root.append(main);
 const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAABHNCSVQICAgIfAhkiAAAAAFzUkdCAK7OHOkAAAALSURBVAiZY2AAAgAABQABYlUyiAAAAABJRU5ErkJggg==';
 const sha='d'.repeat(64);
 const camera={space:'world' as const,center:{x:0,y:0},zoom:1,viewport:{width:100,height:100},visible:{x:-50,y:-50,width:100,height:100}};
 const bookmarkFor=(mode:'setup'|'animate'|'compare',viewport:'rig'|'reference')=>({
  schema:'rig-review-inspection/1',
  binding:mode==='compare'?{mode:'compare',sourceHash:sha,rigs:[null,null]}:{mode:'single',sourceHash:sha,rigs:[null]},
  time:0,animation:'idle',theme:'dark',layers:{images:true,meshes:false,bones:false},
  view:{schema:'rig-review-view/1',cameras:{rig:viewport==='rig'?camera:null,a:mode==='compare'?camera:null,b:mode==='compare'?camera:null,reference:viewport==='reference'?camera:null}},
  selection:{...(mode==='compare'?{mode:'compare'}:{}),inspector:mode==='setup'?'rig':'playback'},
 });
 const makeRow=(id:string,mode:'setup'|'animate'|'compare',viewport:'rig'|'reference',summary:string):Feedback=>({
  id,frameStart:0,frameEnd:0,target:{kind:'rig',name:'probe'},category:'defect',summary,
  context:{animation:'idle',time:0,frame:0,interval:{frameStart:0,frameEnd:0,inclusive:true},comment:{
   schema:'rig-review-comment/1' as const,mode,viewport,frame:{index:0,basis:'producer' as const},time:0,animation:'idle',
   sourceHash:sha,modelHash:null,referenceHash:null,referenceId:null,camera,screen:{x:40,y:40,width:0,height:0},world:{x:0,y:0,width:0,height:0},slots:[],
   crop:{path:`comment-crops/${sha}.png`,sha256:sha,png:'data:image/png;base64,'+png,width:1,height:1},bookmark:bookmarkFor(mode,viewport),
  }},
 });
 const rows:Feedback[]=[
  makeRow('r1','setup','rig','Setup rig check'),
  makeRow('r2','setup','reference','Setup reference check'),
  makeRow('r3','animate','rig','Animate rig check'),
  makeRow('r4','compare','reference','Compare reference check'),
 ];
 const savedGlobals=new Map<string,unknown>();
 for(const [k,v]of Object.entries({document:doc,window:root,requestAnimationFrame:():number=>1,cancelAnimationFrame:()=>{}})){
  savedGlobals.set(k,(globalThis as unknown as Record<string,unknown>)[k]);(globalThis as unknown as Record<string,unknown>)[k]=v;
 }
 setLanguagePreference('ko');
 const tool=bindStageComments({
  toolbar:toolbar as unknown as HTMLElement,viewports:{rig:pane as unknown as HTMLElement},
  pose:()=>({mode:'setup',camera,frame:{index:0,basis:'producer'},time:0,animation:'idle',turn:null,sourceHash:sha,modelHash:null,referenceHash:null,referenceId:null,rig:'probe'}),
  pause:async()=>{},bookmark:()=>bookmarkFor('setup','rig'),restore:async()=>{},feedback:()=>rows,locked:()=>false,add:f=>rows.push(f),changed:()=>{},error:()=>{},refusal:()=>null,blocked:()=>false,
 });
 try{
  const list=main.children.find((n:TestElement)=>n.id==='stage-comment-list')!;
  const readTexts=()=>list.children.filter((n:TestElement)=>n.className==='stage-comment-item').map((item:TestElement)=>item.children[0]!.textContent);
  expect(readTexts()).toEqual([
   '1 · 셋업 · 리그 · F0 (프로듀서) · Setup rig check',
   '2 · 셋업 · 레퍼런스 · F0 (프로듀서) · Setup reference check',
   '3 · 애니메이트 · 리그 · F0 (프로듀서) · Animate rig check',
   '4 · 비교 · 레퍼런스 · F0 (프로듀서) · Compare reference check',
  ]);
  setLanguagePreference('en');
  expect(readTexts()).toEqual([
   '1 · Setup · Rig · F0 (producer) · Setup rig check',
   '2 · Setup · Reference · F0 (producer) · Setup reference check',
   '3 · Animate · Rig · F0 (producer) · Animate rig check',
   '4 · Compare · Reference · F0 (producer) · Compare reference check',
  ]);
  expect(stageCommentsSource).not.toContain('toUpperCase');
 }finally{
  tool.dispose();setLanguagePreference(preference);
  for(const [k,v]of savedGlobals)(globalThis as unknown as Record<string,unknown>)[k]=v;
 }
});

test('#1037 F05: time-only pinned comment row places reviewer text before short Frame unavailable reason and keeps COMMENT_FRAME_UNAVAILABLE in title only while payloads stay unchanged',()=>{
 const preference=getLanguagePreference();
 const {doc,root}=makeTestDoc();
 const main=doc.createElement('main'),toolbar=doc.createElement('div'),toggle=doc.createElement('button'),pane=doc.createElement('div');
 toggle.id='stage-comment';toggle.title='Comment · C';pane.clientWidth=100;pane.clientHeight=100;
 toolbar.append(toggle);main.append(toolbar,pane);root.append(main);
 const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAABHNCSVQICAgIfAhkiAAAAAFzUkdCAK7OHOkAAAALSURBVAiZY2AAAgAABQABYlUyiAAAAABJRU5ErkJggg==';
 const sha='e'.repeat(64);
 const camera={space:'world' as const,center:{x:0,y:0},zoom:1,viewport:{width:100,height:100},visible:{x:-50,y:-50,width:100,height:100}};
 const rawTime=0.8500000000000024;
 const bookmark={schema:'rig-review-inspection/1',binding:{mode:'single',sourceHash:sha,rigs:[null]},time:rawTime,animation:'idle',theme:'dark',layers:{images:true,meshes:false,bones:false},view:{schema:'rig-review-view/1',cameras:{rig:camera,a:null,b:null,reference:null}},selection:{inspector:'rig'}};
 const timedMark={schema:'rig-review-comment/1' as const,mode:'setup' as const,viewport:'rig' as const,frame:null,timeBasis:timeOnlyBasis,time:rawTime,animation:'idle',sourceHash:sha,modelHash:null,referenceHash:null,referenceId:null,camera,screen:{x:40,y:40,width:0,height:0},world:{x:0,y:0,width:0,height:0},slots:[],crop:{path:`comment-crops/${sha}.png`,sha256:sha,png:'data:image/png;base64,'+png,width:1,height:1},bookmark};
 const rows:Feedback[]=[{id:'sc-timed',frameStart:null,frameEnd:null,target:{kind:'rig',name:'probe'},category:'defect',summary:'Pinned cuff note',context:{animation:'idle',time:rawTime,frame:null,interval:null,comment:timedMark}}];
 const expectedPayload=JSON.stringify(rows);
 const parsedSession={schema:'rig-review-session/1',id:'probe',revision:'v1',sourceHash:sha,reviewedSource:{packageRevision:'v1',rig:null,motion:null},referenceBinding:null,status:'changes-requested',updatedAt:'2026-11-20T00:00:00.000Z',checkpoints:{},feedback:rows,feedbackWarnings:[],historyWarnings:[]} as unknown as ReviewSession;
 const expectedMd=formatFeedbackIssues(parsedSession);
 expect(expectedMd).toContain('COMMENT&#95;FRAME&#95;UNAVAILABLE');
 const savedGlobals=new Map<string,unknown>();
 for(const [k,v]of Object.entries({document:doc,window:root,requestAnimationFrame:():number=>1,cancelAnimationFrame:()=>{}})){
  savedGlobals.set(k,(globalThis as unknown as Record<string,unknown>)[k]);(globalThis as unknown as Record<string,unknown>)[k]=v;
 }
 setLanguagePreference('ko');
 const tool=bindStageComments({
  toolbar:toolbar as unknown as HTMLElement,viewports:{rig:pane as unknown as HTMLElement},
  pose:()=>({mode:'setup',camera,frame:null,timeBasis:timeOnlyBasis,time:rawTime,animation:'idle',turn:null,sourceHash:sha,modelHash:null,referenceHash:null,referenceId:null,rig:'probe'}),
  pause:async()=>{},bookmark:()=>bookmark,restore:async()=>{},feedback:()=>rows,locked:()=>false,add:f=>rows.push(f),changed:()=>{},error:()=>{},refusal:()=>null,blocked:()=>false,
 });
 try{
  const list=main.children.find((n:TestElement)=>n.id==='stage-comment-list')!;
  const rowBtn=()=>list.children.find((n:TestElement)=>n.className==='stage-comment-item')!.children[0]!;
  expect(rowBtn().textContent).toBe('1 · 셋업 · 리그 · 0.850초 (초 기준) · Pinned cuff note · 프레임을 사용할 수 없음');
  expect(rowBtn().textContent.indexOf('Pinned cuff note')).toBeLessThan(rowBtn().textContent.indexOf('프레임을 사용할 수 없음'));
  expect(rowBtn().textContent).not.toContain('COMMENT_FRAME_UNAVAILABLE');
  expect(rowBtn().title).toBe('프레임을 사용할 수 없음: 이 시간에 명시적 프로듀서 프레임 인덱스가 없어요 (COMMENT_FRAME_UNAVAILABLE)');
  expect(rowBtn().title).toContain('COMMENT_FRAME_UNAVAILABLE');

  setLanguagePreference('en');
  expect(rowBtn().textContent).toBe('1 · Setup · Rig · 0.850 s (seconds basis) · Pinned cuff note · Frame unavailable');
  expect(rowBtn().textContent.indexOf('Pinned cuff note')).toBeLessThan(rowBtn().textContent.indexOf('Frame unavailable'));
  expect(rowBtn().textContent).not.toContain('COMMENT_FRAME_UNAVAILABLE');
  expect(rowBtn().title).toBe('frame is unavailable: no explicit producer frame index at this time (COMMENT_FRAME_UNAVAILABLE)');
  expect(rowBtn().title).toContain('COMMENT_FRAME_UNAVAILABLE');

  expect(JSON.stringify(rows)).toBe(expectedPayload);
  expect(formatFeedbackIssues(parsedSession)).toBe(expectedMd);
 }finally{
  tool.dispose();setLanguagePreference(preference);
  for(const [k,v]of savedGlobals)(globalThis as unknown as Record<string,unknown>)[k]=v;
 }
});
