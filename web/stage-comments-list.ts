/** List-level optional row builders for the shared comment panel. */
import type {JobAnsweredDirectionFeedback} from '../src/job-contract.ts';
import {t as i18nT} from './i18n.ts';

const translate=(s:string)=>typeof i18nT==='function'?i18nT(s):s;

export function appendGeneralCommentButton(append:(node:HTMLElement)=>void,onAdd:()=>void):void {
 const add=document.createElement('button');
 add.type='button';
 add.textContent=translate('Add general comment');
 add.dataset.commentGeneral='';
 add.onclick=onAdd;
 append(add);
}

export function appendAnsweredDirectionRows(
 entries:readonly JobAnsweredDirectionFeedback[]|undefined,
 append:(node:HTMLElement)=>void,
):void {
 for(const feedback of entries??[]){
  for(const comment of feedback.comments){
   const row=document.createElement('div');
   row.className='stage-comment-item stage-comment-answered';
   row.setAttribute('translate','no');
   const kind=document.createElement('span');
   kind.textContent=`${translate(comment.kind==='general'?'General comment':'Stage comments')} · v${feedback.postVersion}`;
   const body=document.createElement('div');
   body.textContent=comment.text;
   const status=document.createElement('span');
   status.textContent=translate('Answered by v{0}').replace('{0}',String(feedback.answeredByPostVersion));
   row.append(kind,body,status);
   append(row);
  }
 }
}
