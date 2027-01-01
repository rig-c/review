import type {JobProgressV3} from '../src/job-contract.ts';
import type {JobRigMeshHost} from './job-rig-screen.ts';
import {panelMake} from './view-controls.ts';
import {t,setSourceText,setSourceAttribute} from './i18n.ts';
import type {mountRigInspector} from './inspector-panel.ts';

export function mountRigActControls(act:HTMLElement,recovery:HTMLElement) {
 const rigAsk=panelMake('button',{className:'workspace-act-ask',id:'workspace-pending-ask',hidden:true});rigAsk.type='button';
 const askHeadline=panelMake('span',{id:'workspace-ask-headline',className:'workspace-act-ask',hidden:true});
 act.prepend(askHeadline,rigAsk);
 // #1226: Send comments sends a comment-only act that answers no ask.
 const sendComments=panelMake('button',{id:'send-comments',type:'button',hidden:true});
 setSourceText(sendComments,'Send comments');recovery.after(sendComments);
 return {rigAsk,askHeadline,sendComments};
}

type ActSubjects=readonly {kind:string;stage?:string}[];
export interface RigActState {
 pendingAnswers:ActSubjects;
 firstPublicationPrompt:boolean;
 recordSaveStateShown:boolean;
 jobProgress:JobProgressV3|null;
 askSentence:string;
}
type ActHost=Pick<JobRigMeshHost,'unavailable'|'jobClosed'|'record'|'recordSubmission'|'verdictComments'|'checkpointPair'|'commentReceiptReady'>;
interface RigActOptions {
 paired:boolean;
 state:RigActState;
 host:()=>ActHost|null;
 notice:HTMLElement;
 suspended:()=>boolean;
 disposed:()=>boolean;
 commentHost:()=>boolean;
 hasUnsentContent:()=>boolean;
 hasSentComments:()=>boolean;
 readDraft:()=>{saving:boolean;draftConflict:boolean;actReadOnly:string|null;draftStatus:string|null;
  dirty:boolean;commentSending:boolean;commentSendState:'idle'|'sent';updatedAt?:string|null};
 readSend:()=>{readOnly:string|null;pendingComment:boolean;partsLoading:boolean};
 restoring:()=>boolean;
 refreshDraftState:()=>void;
 syncCheckpointPair:()=>void;
 refreshVerdictComments:()=>void;
}

/** Present the rig act using the source-bound screen's current state and intents. */
export function bindRigAct(
 rigInspector:Pick<ReturnType<typeof mountRigInspector>,'act'|'actBar'|'answersRendered'|'syncActRow'|'comments'>,
 {rigAsk,askHeadline,sendComments}:ReturnType<typeof mountRigActControls>,
 options:RigActOptions,
) {
 const {state,commentHost,hasUnsentContent}=options;
 let progressTimer:ReturnType<typeof setInterval>|undefined;

 /** The ask heading reads only already-pending subjects. It never synthesizes an agent request. */
 function renderPendingSubjects(subjects:ActSubjects):void {
  subjects=subjects.filter(subject=>subject.kind!=='parts-verdict'&&subject.kind!=='review-verdict');
  const host=options.host();
  const refreshVerdictComments=host?.verdictComments&&(!state.pendingAnswers.length!==!subjects.length);
  state.pendingAnswers=subjects;
  // #1226: the comments hint names the button that actually sends them.
  const commentsHint=commentHost()?rigInspector.comments.panel.querySelector('.review-dialog-header .hint'):null;
  if(commentsHint)setSourceText(commentsHint,'Drafts save locally as you type · nothing is sent until you press Send comments');
  if(host?.record&&host.checkpointPair)options.syncCheckpointPair();
  if(refreshVerdictComments)options.refreshVerdictComments();
  if(host?.recordSubmission?.()==='submitted')state.firstPublicationPrompt=false;
  // #1228: a displayed record publication takes the comment line where the first-publication waiting line stood;
  // answered and submitted states keep their own line, and progress still takes over the headline.
  const recordCommentMode=!!host?.record&&state.firstPublicationPrompt;
  renderAskHeadline(commentHost()||recordCommentMode?"We're looking at the work together. Leave your thoughts as comments.":state.firstPublicationPrompt?t('job.waiting',undefined,'en'):'Nothing is waiting for your answer.');
  if(subjects.length)state.firstPublicationPrompt=false;
  options.refreshDraftState();
 }
 function syncJobActRow(subjects=state.pendingAnswers):void {
  const {notice}=options;
  const refusal=notice.classList.contains('error')&&!!notice.textContent?.trim();
  rigInspector.act.hidden=!subjects.length&&!state.firstPublicationPrompt&&!state.jobProgress&&!refusal&&!options.host()?.recordSubmission?.()&&!commentHost();
  rigInspector.syncActRow();
 }
 function setJobProgress(value:JobProgressV3|null):void {
  if(options.disposed()||state.jobProgress===value)return;
  state.jobProgress=value;
  if(state.pendingAnswers.length)return;
  renderAskHeadline();
  syncJobActRow();
 }
 function stopProgressTimer():void {
  clearInterval(progressTimer);
  progressTimer=undefined;
 }
 /** Render the existing sentence. The timer writes only its age node until the quiet threshold. */
 function renderAskHeadline(sentence=state.askSentence):void {
  state.askSentence=sentence;
  stopProgressTimer();
  askHeadline.hidden=false;
  const progress=state.pendingAnswers.length||options.host()?.recordSubmission?.()==='submitted' ? null : state.jobProgress;
  if(!progress){
   askHeadline.removeAttribute('translate');
   askHeadline.style?.removeProperty('white-space');
   setSourceText(askHeadline,sentence);
   // In a refusal the headline ellipsizes to one line (#1041); its title keeps the whole sentence.
   setSourceAttribute(askHeadline,'title',sentence);
   return;
  }
  const at=Date.parse(progress.at),age=()=>Math.max(0,Math.floor((Date.now()-at)/1000));
  const initialAge=age(),quiet=initialAge>=60;
  const phase=t('job.progress.phase.'+progress.phase);
  const phaseAndStep=progress.step ? phase+' · '+t('job.progress.step',[progress.step.i,progress.step.n]) : phase;
  const ageValue=(seconds:number)=>quiet ? String(Math.floor(seconds/60)) : seconds ? t('job.progress.seconds',[seconds]) : t('job.progress.now');
  const ageText=document.createTextNode(ageValue(initialAge));
  // Catalog fragments are already localized. Keep the agent's text as a literal across locale changes.
  askHeadline.setAttribute('translate','no');
  askHeadline.style?.setProperty('white-space','pre-wrap');
  const [before,after]=quiet?t('job.progress.quiet',['{0}',phaseAndStep]).split('{0}'):[(progress.text?phaseAndStep+' · '+progress.text:phaseAndStep)+' · ',''];
  askHeadline.replaceChildren(...[before!,ageText,after!].filter(part=>part!==''));
  // In a refusal the headline ellipsizes to one line (#1041); its title keeps the whole sentence.
  const titleNow=()=>setSourceAttribute(askHeadline,'title',before!+ageText.data+after!);titleNow();
  const tickAge=()=>{
   const seconds=age();
   if((seconds>=60)!==quiet){renderAskHeadline();return;}
   const value=ageValue(seconds);
   if(ageText.data!==value){ageText.data=value;titleNow();}
  };
  if(!options.suspended()&&!options.disposed())progressTimer=setInterval(tickAge,1000);
 }
 /** Keep the retired ask opener hidden and update Send comments. */
 function renderAnswerControls():void {
  if(options.paired)return;
  const subjects=state.pendingAnswers,host=options.host();
  const {saving,draftConflict,actReadOnly}=options.readDraft();
  const blocked=saving||draftConflict||!!actReadOnly||!!host?.unavailable||options.restoring();
  rigAsk.hidden=true;
  const {pendingComment,partsLoading,readOnly}=options.readSend();
  sendComments.hidden=!commentHost()||!!host?.jobClosed?.();
  sendComments.disabled=blocked||host?.commentReceiptReady?.()===false||!!(host?.record?actReadOnly:readOnly)||partsLoading||!hasUnsentContent()&&!pendingComment;
  sendComments.classList.toggle('primary',!subjects.length);
  rigInspector.answersRendered=true;syncJobActRow(subjects);
 }
 function renderDraftState(recordSubmission:ReturnType<NonNullable<ActHost['recordSubmission']>>|undefined):void {
  const host=options.host();
  const {actBar}=rigInspector;
  // #1242: on a record screen a comment written after the answer falls to Send comments' own state.
  if(recordSubmission&&!(host?.record&&recordSubmission==='submitted'&&commentHost()&&hasUnsentContent())){
   actBar.setSaveState(recordSubmission==='sending'?{kind:'saving',text:'Sending'}:{kind:'saved',text:'Submitted'});
   state.recordSaveStateShown=true;
   renderAnswerControls();return;
  }
  if(host?.recordSubmission&&state.recordSaveStateShown){
   state.recordSaveStateShown=false;
   actBar.setSaveState({kind:'unsaved',text:'Not submitted'});
  }
  renderAnswerControls();
  const {draftStatus,dirty,saving,draftConflict,actReadOnly,updatedAt,commentSending,commentSendState}=options.readDraft();
  const draftStorageProblem=draftStatus&&/^(The source changed, so |Local draft could not be saved|Local draft storage unavailable|Local draft needs explicit recovery)/.test(draftStatus)?draftStatus:null;
  const standaloneRestoreRefusal=!host&&draftStatus&&/^(Inspection was not restored|View link refused|View link was not restored): /.test(draftStatus);
  // Standalone inspection refusals keep their place in the draft state beside Send comments.
  if(commentHost()&&!(saving&&!commentSending)&&!draftConflict&&!actReadOnly&&!draftStorageProblem&&!standaloneRestoreRefusal){
   const unsent=hasUnsentContent();
   actBar.setSaveState(saving?{kind:'saving',text:'Sending'}:
    !unsent&&(commentSendState==='sent'||!!updatedAt||options.hasSentComments())?{kind:'saved',text:'Submitted'}:{kind:'unsaved',text:'Not submitted'});
   return;
  }
  if(draftStatus===null&&!dirty&&!saving&&!draftConflict&&!actReadOnly&&!updatedAt)return;
  actBar.setSaveState({kind:actReadOnly?'read-only':saving?'saving':draftConflict?'failed':dirty?'unsaved':'saved',text:draftConflict?'Saved draft could not be restored. Your draft has not been deleted. Download or discard it before submitting.':saving?'Saving…':draftStorageProblem??actReadOnly??draftStatus??(dirty?'Unsubmitted changes':updatedAt?'Submitted':'Not submitted')});
 }

 return {renderPendingSubjects,syncJobActRow,setJobProgress,stopProgressTimer,renderAskHeadline,renderAnswerControls,renderDraftState};
}
