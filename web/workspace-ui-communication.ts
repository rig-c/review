import type {InterviewSet} from '../src/interview-project.ts';
import {setSourceAttribute} from './i18n.ts';
import {panelMake} from './view-controls.ts';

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
 const attach=(layout:HTMLElement,observedToggle:HTMLElement,isActive:()=>boolean,workspace:()=>{refresh:()=>void;concealCommunication:()=>void}|null)=>{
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
