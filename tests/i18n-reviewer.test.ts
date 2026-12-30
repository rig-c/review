import {controllerSource} from './helpers/rig-controller-source.ts';
import { setSourceText, applyDomI18n, setLanguagePreference, tr } from '../web/i18n.ts';
import { expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { feedbackTimingLabel, hasStageComment, timeOnlyBasis } from '../src/stage-comment.ts';
import { bindStageComments, setStageCommentCount } from '../web/stage-comments.ts';
import { TestElement, makeTestDoc } from './helpers/i18n-dom.ts';
import type { Feedback } from '../src/session.ts';

test('Bar 6 reviewer-text surfaces: renderProposals, renderFeedback, stage-comments, checkpoint notes, and finding inputs keep catalogue-matching reviewer text byte-identical in ko while old-code controls fail',async()=>{
 const mainSource=controllerSource('feedback-screen');
 const stageSource=await readFile(new URL('../web/stage-comment-details.ts',import.meta.url),'utf8');
 const compareSource=await readFile(new URL('../web/pair-review.ts',import.meta.url),'utf8');
 const controls=(await readFile(new URL('../web/view-controls.ts',import.meta.url),'utf8')).split('export type ThemePreference')[0]!.replace(/^import .*\n/gm,'').replaceAll('export const','const');

 // Extract the real standalone proposals renderer and ordered pair feedback renderer.
 const rpStart=stageSource.indexOf('export function renderCommentProposals(');
 const rpEnd=stageSource.indexOf('\ntype CommentPicture=',rpStart);
 const mountStart=mainSource.indexOf('function renderProposals(): void {');
 const mountEnd=mainSource.indexOf('function recordCommentCorrection(',mountStart);
 expect(rpStart).toBeGreaterThan(0);
 expect(rpEnd).toBeGreaterThan(rpStart);
 expect(mountStart).toBeGreaterThan(0);
 expect(mountEnd).toBeGreaterThan(mountStart);
 const rpSource=stageSource.slice(rpStart,rpEnd).replaceAll('export function','function')+mainSource.slice(mountStart,mountEnd);

 const rfStart=compareSource.indexOf('function renderFeedback(): void {');
 const rfEnd=compareSource.indexOf('\nconst md = ',rfStart);
 expect(rfStart).toBeGreaterThan(0);
 expect(rfEnd).toBeGreaterThan(rfStart);
 const rfSource=compareSource.slice(rfStart,rfEnd).replace('function renderFeedback(): void {','function renderFeedback() {');

 // Catalogue string that translates to '현재 포즈에서 그려지지 않음' in ko when unexempted.
 const catalogSummary='Not drawn at current pose';
 expect(tr(catalogSummary,'ko')).toBe('현재 포즈에서 그려지지 않음');
 const compoundCatalogSummary='Check · Not drawn at current pose · end';
 expect(tr(compoundCatalogSummary,'ko')).toBe('검사 · 현재 포즈에서 그려지지 않음 · end');
 const catalogTargetName='Idle preview unavailable';
 expect(tr(`defect · slot:${catalogTargetName} · F0–F12`,'ko')).toBe('defect · slot:Idle preview 사용 불가 · F0–F12');

 try{
  setLanguagePreference('ko');

  // --- Surface 1: Single-package proposals through the mounted Comments renderer ---
  const runProposalSurface=(fnSource:string,timed=false,lang:'en'|'ko'='ko')=>{
   setLanguagePreference(lang);
   const {doc,root}=makeTestDoc();
   const proposalList=doc.createElement('div');proposalList.id='proposal-list';
   const warnings=doc.createElement('p');warnings.id='feedback-warnings';
   const appliedCheck=doc.createElement('p');appliedCheck.id='feedback-applied-check';
   root.append(proposalList,warnings,appliedCheck);
   const feedbackEntry={
    id:'fb-single-1',
    category:'defect',
    target:{kind:'slot',name:catalogTargetName},
    frameStart:timed?null:0,
    frameEnd:timed?null:12,
    summary:catalogSummary,
    context:{note:compoundCatalogSummary,...(timed?{comment:{frame:null,time:.25,timeBasis:timeOnlyBasis}}:{})},
   };
   const session={feedback:[feedbackEntry],feedbackWarnings:[]};
   const jsSource=new Bun.Transpiler({loader:'ts'}).transformSync(`${controls}\n${fnSource}`);
   const run=new Function('scope',`with(scope){${jsSource}; renderProposals();}`);
   run({
    host:null,
    comments:null,
    rigInspector:{comments:{button:doc.createElement('button')}},setSourceText,setStageCommentCount,
    el:(id:string)=>doc.getElementById(id),
    text:(id:string,v:string)=>{const n=doc.getElementById(id);if(n)n.textContent=v;},
    session,
    appliedCheckRefusal:()=>null,
    document:doc,
    feedbackTimingLabel,hasStageComment,
    submittedBaseline:null,
    markDirty:()=>{},
    recordCommentCorrection:()=>{},
    updateSavedState:()=>{},
   });
   applyDomI18n(doc as unknown as Document);
   const item=proposalList.children[0]!;
   const heading=item.children[0]!;
   const summarySpan=item.children[1]!;
   const details=item.children[2]!;
   const detailsSummary=details.children[0]!;
   const jsonPre=details.children[1]!;
   const deleteBtn=item.children[3]!;
   return {
    headingText:heading.textContent,
    summaryText:summarySpan.textContent,
    jsonText:jsonPre.textContent,
    expectedJson:JSON.stringify(feedbackEntry,null,2),
    detailsHeadingText:detailsSummary.textContent,
    deleteBtnText:deleteBtn.textContent,
   };
  };

  const actualSingle=runProposalSurface(rpSource);
  expect(actualSingle.summaryText).toBe(catalogSummary);
  expect(actualSingle.headingText).toBe(`defect · slot:${catalogTargetName} · F0–12`);
  expect(actualSingle.jsonText).toBe(actualSingle.expectedJson);
  expect(actualSingle.detailsHeadingText).toBe('저장된 피드백 및 점검 컨텍스트');
  expect(actualSingle.deleteBtnText).toBe('삭제');

  const timingText = {
   en: '0.250 s (seconds basis) · frame is unavailable: no explicit producer frame index at this time (COMMENT_FRAME_UNAVAILABLE)',
   ko: '0.250초 (초 기준) · 프레임을 사용할 수 없음: 현재 시간에 명시적 프로듀서 프레임 인덱스가 없어요 (COMMENT_FRAME_UNAVAILABLE)',
  };
  for(const lang of ['en','ko'] as const){
   const row=runProposalSurface(rpSource,true,lang);
   expect(row.headingText).toBe(`defect · slot:${catalogTargetName} · ${timingText[lang]}`);
   expect(row.summaryText).toBe(catalogSummary);
   expect(row.jsonText).toBe(row.expectedJson);
  }

  // Planted old-code control for Surface 1: unclassed <span> and <strong> as before the fix.
  const oldRpSource=rpSource
   .replace("title.className = 'feedback-heading'; ",'')
   .replace("description.className = 'feedback-summary'; ",'');
  expect(oldRpSource).not.toBe(rpSource);
  const oldSingle=runProposalSurface(oldRpSource);
  expect(oldSingle.summaryText).toBe('현재 포즈에서 그려지지 않음');
  expect(oldSingle.headingText).toBe('defect · slot:Idle preview 사용 불가 · F0–12');

  // --- Surface 2: ordered pair feedback ---
  const runCompareFeedbackSurface=(fnSource:string)=>{
   const {doc,root}=makeTestDoc();
   const feedbackList=doc.createElement('div');feedbackList.id='feedback-list';
   const warnings=doc.createElement('p');warnings.id='feedback-warnings';
   const appliedCheck=doc.createElement('p');appliedCheck.id='feedback-applied-check';
   root.append(feedbackList,warnings,appliedCheck);
   const feedbackEntry={
    id:'fb-compare-1',
    side:'a',
    category:'defect',
    target:{kind:'slot',name:catalogTargetName},
    frameStart:0,
    frameEnd:12,
    summary:catalogSummary,
    context:{note:compoundCatalogSummary},
   };
   const session={feedback:[feedbackEntry],feedbackWarnings:[]};
   const jsSource=new Bun.Transpiler({loader:'ts'}).transformSync(`${controls}\n${fnSource}`);
   const run=new Function('scope',`with(scope){${jsSource}; renderFeedback();}`);
   run({
    host:{refreshComments(){}},
    el:(id:string)=>doc.getElementById(id),
    session,
    appliedCheckRefusal:()=>null,
    document:doc,
    submittedBaseline:null,
    markPairDraftChanged:()=>{},
    renderPairSubmissionState:()=>{},
   });
   applyDomI18n(doc as unknown as Document);
   const row=feedbackList.children[0]!;
   const heading=row.children[0]!;
   const summarySpan=row.children[1]!;
   const details=row.children[2]!;
   const detailsHeading=details.children[0]!;
   const jsonPre=details.children[1]!;
   const deleteBtn=row.children[3]!;
   return {
    headingText:heading.textContent,
    summaryText:summarySpan.textContent,
    jsonText:jsonPre.textContent,
    expectedJson:JSON.stringify(feedbackEntry,null,2),
    detailsHeadingText:detailsHeading.textContent,
    deleteBtnText:deleteBtn.textContent,
   };
  };

  const actualCompare=runCompareFeedbackSurface(rfSource);
  expect(actualCompare.summaryText).toBe(catalogSummary);
  expect(actualCompare.headingText).toBe(`A · defect · slot:${catalogTargetName} · F0–12`);
  expect(actualCompare.jsonText).toBe(actualCompare.expectedJson);
  expect(actualCompare.detailsHeadingText).toBe('저장된 피드백 및 점검 컨텍스트');
  expect(actualCompare.deleteBtnText).toBe('삭제');

  // Planted old-code control for Surface 2: unclassed <span> and <strong> as before the fix.
  const oldRfSource=rfSource
   .replace("title.className = 'feedback-heading'; ",'')
   .replace("summary.className = 'feedback-summary'; ",'');
  expect(oldRfSource).not.toBe(rfSource);
  const oldCompare=runCompareFeedbackSurface(oldRfSource);
  expect(oldCompare.summaryText).toBe('현재 포즈에서 그려지지 않음');
  expect(oldCompare.headingText).toBe('A · defect · slot:Idle preview 사용 불가 · F0–12');

  // --- Surfaces 3, 4, 5: Stage comments drawer row button, pin title/aria-label, and composer input ---
  {
   const {doc,root}=makeTestDoc();
   const main=doc.createElement('main');
   const toolbar=doc.createElement('div');
   const toggle=doc.createElement('button');toggle.id='stage-comment';toggle.title='Comment · C';
   toolbar.append(toggle);
   const pane=doc.createElement('div');pane.clientWidth=100;pane.clientHeight=100;
   main.append(toolbar,pane);
   root.append(main);

   const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAABHNCSVQICAgIfAhkiAAAAAFzUkdCAK7OHOkAAAALSURBVAiZY2AAAgAABQABYlUyiAAAAABJRU5ErkJggg==';
   const sha='b'.repeat(64);
   const camera={space:'world' as const,center:{x:0,y:0},zoom:1,viewport:{width:100,height:100},visible:{x:-50,y:-50,width:100,height:100}};
   const bookmark={schema:'rig-review-inspection/1',binding:{mode:'single',sourceHash:sha,rigs:[null]},time:0,animation:'idle',theme:'dark',layers:{images:true,meshes:false,bones:false},view:{schema:'rig-review-view/1',cameras:{rig:camera,a:null,b:null,reference:null}},selection:{inspector:'playback'}};
   const commentRecord={schema:'rig-review-comment/1',mode:'animate' as const,viewport:'rig' as const,frame:{index:0,basis:'producer' as const},time:0,animation:'idle',sourceHash:sha,modelHash:null,referenceHash:null,referenceId:null,camera,screen:{x:40,y:40,width:0,height:0},world:{x:0,y:0,width:0,height:0},slots:[],crop:{path:`comment-crops/${sha}.png`,sha256:sha,png:'data:image/png;base64,'+png,width:1,height:1},bookmark};
   const feedbackRows:Feedback[]=[{id:'sc-1',frameStart:0,frameEnd:0,target:{kind:'rig',name:'probe'},category:'defect',summary:catalogSummary,context:{animation:'idle',time:0,frame:0,comment:commentRecord}}];

   const savedGlobals=new Map<string,unknown>();
   for(const [k,v]of Object.entries({document:doc,window:root,requestAnimationFrame:():number=>1,cancelAnimationFrame:()=>{}})){
    savedGlobals.set(k,(globalThis as unknown as Record<string,unknown>)[k]);
    (globalThis as unknown as Record<string,unknown>)[k]=v;
   }
   const tool=bindStageComments({
    toolbar:toolbar as unknown as HTMLElement,
    viewports:{rig:pane as unknown as HTMLElement},
    pose:()=>({mode:'animate',camera,frame:{index:0,basis:'producer'},time:0,animation:'idle',turn:null,sourceHash:sha,modelHash:null,referenceHash:null,referenceId:null,rig:'probe'}),
    pause:async()=>{},
    bookmark:()=>bookmark,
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
    const item=list.children.find((n:TestElement)=>n.className==='stage-comment-item')!;
    const rowBtn=item.children[0]!;
    await rowBtn.onclick!();
    applyDomI18n(doc as unknown as Document);

    // Surface 3: Stage comment drawer row button preserves catalogue-matching summary in ko while localizing the frame basis label (#1026).
    const koItem=list.children.find((n:TestElement)=>n.className==='stage-comment-item')!;
    const koRowBtn=koItem.children[0]!;
    expect(koRowBtn.className).toBe('stage-comment-summary');
    expect(koRowBtn.textContent).toBe(`1 · 애니메이트 · 리그 · F0 (프로듀서) · ${catalogSummary}`);

    // Planted old-code control for Surface 3: unexempt row button gets its trailing summary translated by ' · ' splitting.
    const unexemptRowBtn=doc.createElement('button');
    unexemptRowBtn.textContent=`1 · ANIMATE · RIG · F0 (producer) · ${catalogSummary}`;
    root.append(unexemptRowBtn);
    applyDomI18n(doc as unknown as Document);
    expect(unexemptRowBtn.textContent).toBe('1 · ANIMATE · RIG · F0 (프로듀서) · 현재 포즈에서 그려지지 않음');

    // Surface 4: Stage comment pin title and aria-label preserve catalogue-matching summary in ko.
    const layer=pane.children.find((n:TestElement)=>n.className==='stage-comment-layer')!;
    const pin=layer.children.find((n:TestElement)=>n.className.includes('stage-comment-pin'))!;
    expect(pin.title).toBe(catalogSummary);
    expect(pin.getAttribute('aria-label')).toBe(`코멘트 1: ${catalogSummary}`);

    // Planted old-code control for Surface 4: pin without 'stage-comment-pin' exemption has its title rewritten in ko.
    const unexemptPin=doc.createElement('button');
    unexemptPin.className='stage-comment-ui';
    unexemptPin.title=catalogSummary;
    root.append(unexemptPin);
    applyDomI18n(doc as unknown as Document);
    expect(unexemptPin.title).toBe('현재 포즈에서 그려지지 않음');

    // Surface 5: Stage comment composer input keeps catalogue-matching summary in .value while localizing placeholder/aria-label.
    const composer=pane.children.find((n:TestElement)=>n.className.includes('stage-comment-composer'))!;
    const composerInput=composer.children[0]!;
    expect(composerInput.value).toBe(catalogSummary);
    expect(composerInput.placeholder).toBe('이 지점에 대해 설명하세요…');
    expect(composerInput.getAttribute('aria-label')).toBe('코멘트 내용');

    // Planted old-code control for Surface 5: passing composer summary through tr() in ko rewrites reviewer words.
    expect(tr(composerInput.value,'ko')).toBe('현재 포즈에서 그려지지 않음');
   }finally{
    tool.dispose();
    for(const [k,v]of savedGlobals)(globalThis as unknown as Record<string,unknown>)[k]=v;
   }
  }

  // --- Surface 6: Checkpoint review notes (<textarea id="checkpoint-note">) ---
  {
   const {doc,root}=makeTestDoc();
   const noteArea=doc.createElement('textarea');
   noteArea.id='checkpoint-note';
   noteArea.placeholder='Describe the part, conditions and what looks wrong.';
   noteArea.value=catalogSummary;
   noteArea.textContent=catalogSummary;
   root.append(noteArea);

   applyDomI18n(doc as unknown as Document);
   expect(noteArea.value).toBe(catalogSummary);
   expect(noteArea.textContent).toBe(catalogSummary);
   expect(noteArea.placeholder).toBe('파츠, 조건 및 무엇이 잘못되었는지 설명하세요.');

   // Planted old-code control for Surface 6: an unexempt element holding the same text node is rewritten to ko.
   const unexemptNote=doc.createElement('div');
   unexemptNote.textContent=catalogSummary;
   root.append(unexemptNote);
   applyDomI18n(doc as unknown as Document);
   expect(unexemptNote.textContent).toBe('현재 포즈에서 그려지지 않음');
  }

  // --- Surface 7: Comment text and the single-rig target input ---
  {
   const {doc,root}=makeTestDoc();
   const comment=doc.createElement('input');comment.setAttribute('aria-label','Comment text');comment.placeholder='Describe this spot…';comment.value=catalogSummary;
   const singleTarget=doc.createElement('input');singleTarget.id='feedback-target-name';singleTarget.placeholder='Actual bone or slot name';singleTarget.value=catalogSummary;
   root.append(comment,singleTarget);

   applyDomI18n(doc as unknown as Document);
   expect(comment.value).toBe(catalogSummary);
   expect(singleTarget.value).toBe(catalogSummary);
   expect(comment.getAttribute('aria-label')).toBe(tr('Comment text','ko'));
   expect(comment.placeholder).toBe(tr('Describe this spot…','ko'));
   expect(singleTarget.placeholder).toBe('실제 본 또는 슬롯 이름');
  }
 }finally{
  setLanguagePreference('system');
 }
});
