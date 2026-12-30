import {appliedCheckRefusal} from '../src/applied-context.ts';
import type {Checkpoint,Json} from '../src/manifest.ts';
import type {Feedback,FeedbackWarning,ReviewSession} from '../src/session.ts';
import {feedbackTimingLabel,hasStageComment,type StageComment} from '../src/stage-comment.ts';
import {setSourceAttribute,setSourceText,sourceTextContent,t as i18nT} from './i18n.ts';
import {actionButton} from './view-controls.ts';

type CommentElement=<T extends HTMLElement=HTMLElement>(id:string)=>T;
type CommentDetailDom={el:CommentElement;text:(id:string,value:string)=>void};

export function stageCommentElements(root:ParentNode,el:CommentElement,toggle:HTMLButtonElement,shortcutActive:()=>boolean,openList:()=>void) {
 return {root,shortcutActive,toggle,listHost:el('comments-list-host'),openList,toolbar:el('stage-comment').parentElement!};
}

export function attachStageCommentList(panel:HTMLElement,dock:HTMLElement,el:CommentElement):void {
 panel.hidden=false;
 // Comment rows sit above the provenance block and the review form.
 panel.querySelector('.review-dialog-header')?.after(el('comments-list-host'));
 dock.append(panel);
}

export function clearPairCommentDetails(root:Pick<Document,'getElementById'>):void {
 for(const id of ['provenance-full','feedback-warnings','feedback-applied-check'])root.getElementById(id)?.remove();
}

export function bindCommentDetailFocus(el:CommentElement,pause:()=>void):void {
 for(const id of ['proposal-panel','checkpoint-detail'])el(id).addEventListener('focusin',pause);
}

export function syncCommentCorrectionStage(el:CommentElement):void {
 el('correction-post-fields').hidden = el<HTMLSelectElement>('correction-stage').value !== 'direction-review';
}

export function hideProposalFields(panel:HTMLElement):void {
 for(const child of panel.children)if(child.id!=='comments-list-host')(child as HTMLElement).hidden=true;
}

export function disablePartsCommentDetails(root:Pick<Document,'querySelectorAll'>,el:CommentElement,unavailable:string):void {
 hideProposalFields(el('proposal-panel'));
 for(const control of root.querySelectorAll<HTMLInputElement|HTMLSelectElement|HTMLButtonElement>('#proposal-panel input,#proposal-panel select,#proposal-panel button,#strip-panel input,#strip-panel select,#strip-panel button'))if(!control.closest('#comments-list-host')){control.disabled=true;setSourceAttribute(control,'title',unavailable);}
 el('checkpoint-detail').hidden=true;
}

/** Use the existing Comments-only presentation for subjects without rig capabilities. */
export function showRecordCommentPanel(el:CommentElement,panel:HTMLElement,collapse:HTMLButtonElement,preserveInspector:boolean):void {
 hideProposalFields(el('proposal-panel'));
 if(preserveInspector){
  const angleTool=el('motion-tools').querySelector<HTMLButtonElement>('[data-proposal="angle"]')!;
  angleTool.disabled=el<HTMLInputElement>('axis-value').disabled;
  if(angleTool.disabled){
   const reason=sourceTextContent(el('axis-state'));
   setSourceAttribute(angleTool,'title',reason);setSourceAttribute(angleTool,'aria-description',reason);
  }
  return;
 }
 for(const child of panel.children)(child as HTMLElement).hidden=child!==el('proposal-panel')&&child!==el('comments-list-host')&&!child.classList.contains('review-dialog-header');
 panel.style.display='block';
 collapse.disabled=false;setSourceAttribute(collapse,'title','');
}

export function setStageCommentCount(button:HTMLButtonElement,count:number):void {
 setSourceText(button,`Comments (${count})`);
}

export function renderCommentProvenance({el,text}:CommentDetailDom,session:Pick<ReviewSession,'reviewedSource'|'sourceHash'|'referenceBinding'>):void {
 const provenance = session.reviewedSource;
 text('provenance-version', provenance.packageRevision);
 el('provenance-rig').textContent = provenance.rig ? provenance.rig.sha256.slice(0, 12) + '…' : i18nT('Not supplied');
 el('provenance-motion').hidden = !provenance.motion;
 el('provenance-motion-missing').hidden = !!provenance.motion;
 text('provenance-motion', provenance.motion ? provenance.motion.sha256.slice(0, 12) + '…' : '');
 text('provenance-full', JSON.stringify({ sourceHash: session.sourceHash, referenceBinding:session.referenceBinding, reviewedSource: provenance }, null, 2));
}

export function renderPartsCommentProvenance({el,text}:CommentDetailDom):void {
 text('provenance-version','Parts package, before rigging');
 el('provenance-rig').textContent=i18nT('Not supplied');
 el('provenance-motion').hidden=true;
 el('provenance-motion-missing').hidden=false;
 text('provenance-motion','');
}

export function renderPartsCommentSource(root:Pick<Document,'querySelector'>,text:CommentDetailDom['text'],subject:{sourceHash:string;painting:unknown;items:readonly {name:string;imageHash?:string}[]}):void {
 text('provenance-full',JSON.stringify({subject:'parts',sourceHash:subject.sourceHash,painting:subject.painting,images:subject.items.map(({name,imageHash})=>({name,imageHash}))},null,2));
 text('source-files',`source ${subject.sourceHash}`);
 const provenanceHint=root.querySelector<HTMLElement>('.provenance>.hint');
 if(provenanceHint)setSourceText(provenanceHint,'Source files remain unchanged.');
}

export function renderCheckpointCommentDetail({el,text}:CommentDetailDom,checkpoint:Checkpoint|undefined,note:(id:string)=>string|undefined):void {
 el('checkpoint-detail').hidden=!checkpoint;
 text('checkpoint-title', checkpoint?.title ?? 'Review entire package');
 text('detail-title', checkpoint?.title ?? 'No checkpoint supplied');
 const detailNote = checkpoint?.note ?? '';
 el('detail-note').hidden = !detailNote;
 text('detail-note', detailNote);
 const reviewNote = checkpoint ? note(checkpoint.id) ?? '' : '';
 const noteNode = el('checkpoint-note');
 noteNode.hidden = !reviewNote;
 if (noteNode.previousElementSibling instanceof HTMLElement) noteNode.previousElementSibling.hidden = !reviewNote;
 noteNode.textContent = reviewNote;
}

type FeedbackDetails={
 direction:()=>boolean;
 canCorrect:(id:string)=>boolean;
 canRecordMade:()=>boolean;
 correct:(feedback:Feedback,path:'described'|'made')=>void;
 warnings:()=>readonly FeedbackWarning[];
 remove:(id:string)=>void;
};

export function renderCommentProposals({el,text}:CommentDetailDom,session:Pick<ReviewSession,'feedback'|'feedbackWarnings'>,hasStageList:boolean,renderDetails:(feedback:Feedback,row:HTMLElement)=>void):void {
 const area = el('proposal-list'); area.replaceChildren();
 const warnings = el('feedback-warnings'); warnings.hidden = session.feedbackWarnings.length === 0;
 const unchecked = session.feedback.map(f => appliedCheckRefusal((f.context as Record<string, unknown> | undefined)?.applied)).find(Boolean) ?? null;
 el('feedback-applied-check').hidden = !unchecked; text('feedback-applied-check', unchecked ? `${unchecked} · Submit refuses this review; delete the entry written on that build or Apply a build that passes check.` : '');
 warnings.textContent = session.feedbackWarnings.length ? `${session.feedbackWarnings.length} validation warnings in existing feedback · original records are preserved. Review the marked entries, delete them and add valid replacements before submitting. The saved session that rig-review feedback exports keeps both the original records and warnings.` : '';
 for (const feedback of session.feedback) {
  if (!hasStageList || !hasPinnedComment(feedback)) renderDetails(feedback,area);
 }
}

function hasPinnedComment(feedback:Feedback):boolean {
 return hasStageComment((feedback.context as Record<string,Json>|undefined)?.comment);
}

export function renderFeedbackDetails(feedback:Feedback,row:HTMLElement,host:FeedbackDetails):void {
 const marked=hasPinnedComment(feedback);
 const item = document.createElement('div'); item.className = 'proposal-item';
 if(!marked){
  const heading = document.createElement('strong');
  const title = document.createElement('span'); title.className = 'feedback-heading'; title.textContent = `${feedback.category} · ${feedback.target.kind}:${feedback.target.name} · `;
  const timing = document.createElement('span'); timing.textContent = feedbackTimingLabel(feedback); heading.append(title, timing);
  const description = document.createElement('span'); description.className = 'feedback-summary'; description.textContent = feedback.summary;
  item.append(heading, description);
 }
 const context = feedback.context as Record<string, Json> | undefined;
 const correction = context?.correction as {path?: string;selector?:{kind?:string}} | undefined;
 if (correction) {
  const label = document.createElement('p');
  const schema=(context?.applied as {schema?:string}|undefined)?.schema;
  const unsupported=correction.selector?.kind==='post'||schema!=='rig-review-applied/2';
  setSourceText(label, correction.path === 'described'
    ? correction.selector?.kind === 'post' && host.direction() && !context?.applied
      ? 'Direction request · bound to inspected model and direction'
      : 'Unresolved correction request'
    :
    unsupported ? 'Unsupported correction operation' : 'Made correction evidence');
  item.append(label);
 }
 if (marked && host.canCorrect(feedback.id)) {
  const actions=document.createElement('div');actions.className='comment-correction-actions';
  actions.append(actionButton(i18nT('Use as described correction'),()=>host.correct(feedback,'described')));
  if (host.canRecordMade()) actions.append(actionButton(i18nT('Use as made correction'),()=>host.correct(feedback,'made')));
  item.append(actions);
 }
 for (const warning of host.warnings().filter(value => value.id === feedback.id)) { const note = document.createElement('p'); note.className = 'hint'; note.textContent = `Validation warning · ${warning.error}`; item.append(note); }
 const details = document.createElement('details'), summary = document.createElement('summary'), source = document.createElement('pre'); summary.textContent = 'Saved feedback and inspection context'; source.className = 'feedback-json'; source.textContent = JSON.stringify(feedback, null, 2); details.append(summary, source);
 item.append(details);
 if(!marked)item.append(actionButton('Delete', () => host.remove(feedback.id)));
 row.append(item);
}

type CommentPicture={name:string;path:string;sha256:string};

export function stageCommentPicture(mark:StageComment,isManifestReference:()=>boolean,tileName:()=>string|undefined,record:()=>{planPicture?:CommentPicture;questionPictures?:readonly CommentPicture[]}|undefined):string|{name:string}|null {
 if(mark.viewport!=='reference'||isManifestReference())return null;
 const name=tileName();
 if(name!==undefined)return {name};
 const current=record(),pictures=current?[...current.planPicture?[current.planPicture]:[],...current.questionPictures??[]]:[];
 return pictures.find(picture=>mark.referenceId===picture.path&&mark.referenceHash===picture.sha256)?.name??null;
}

export function rigStageCommentRefusal(isCheckpointPair:boolean,record:{hasPicture:boolean}|undefined,shownPicture:()=>{path:string}|null,captureRefusal:()=>string|null):string|null {
 if(isCheckpointPair)return shownPicture()!.path.length>512?'COMMENT_PICTURE_LABEL_INVALID: picture identity':null;
 return record&&(!record.hasPicture||shownPicture())?null:captureRefusal();
}
