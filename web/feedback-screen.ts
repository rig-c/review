import {jobSubmissionRefusal} from './job-session-refusals.ts';
import {partsIssueComments,parsePartsIssue,type PartsIssue} from '../src/parts-comment.ts';
import {feedbackContextComments} from '../src/stage-comment.ts';
import {renderCheckpointCommentDetail,renderCommentProposals,renderCommentProvenance,renderFeedbackDetails,setStageCommentCount,syncCommentCorrectionStage,type CommentRow} from './stage-comments.ts';
import {sourceTextContent,t,tr} from './i18n.ts';
import {bindRigAct} from './inspector-blocks.ts';
import type {Checkpoint,Json} from '../src/manifest.ts';
import type {Feedback} from '../src/session.ts';
import type {RigScreenPorts} from './rig-screen-ports.ts';

type Ports=Pick<RigScreenPorts,
 'rigInspector'|'rigActControls'|'paired'|'rigActState'|'el'|'syncCheckpointPair'|'viewDisposers'|
 'onScreenLanguage'|'renderLayout'|'text'|'recordComments'|'localCommentNotes'|'sendComments'|'managed'|
 'isActive'|'mayRender'|'message'|'screenUrl'|'select'|'showReference'|'viewport'|'input'|
 'alignCameras'|'fitCamera'|'errorText'|'host'|'suspended'|'disposed'|'saving'|'draftConflict'|
 'actReadOnly'|'draftStatus'|'dirty'|'session'|'readOnly'|'partsOnly'|'partsSubject'|'comments'|
 'rigInput'|'persistence'|'checkpointPair'|'localCommentSource'|'partsSubmittedIssues'|'access'|'data'|
 'checkpoint'|'pause'|'axisInspection'|'chooseAnimation'|'time'|'player'|'seek'|'chooseAxis'|
 'applyAxis'|'submittedBaseline'|'appliedOnStage'|'rebuildBusy'|'feedbackEnvironment'|
 'feedbackSchedule'|'readingsContext'|'requirementsPanel'>;

/** Bind the act bar, submitted comment history, corrections and checkpoint selection for this publication. */
export function bindFeedbackScreen(live:Ports){
 const {
 rigInspector,rigActControls,paired,rigActState,el,syncCheckpointPair,viewDisposers,onScreenLanguage,
 renderLayout,text,recordComments,localCommentNotes,sendComments,managed,isActive,mayRender,message,
 screenUrl,select,showReference,viewport,input,alignCameras,fitCamera,errorText
 }=live;

let commentSendState:'idle'|'sent'='idle';let commentSending=false;
const rowStoreCache=new Map<string,{key:string;rows:Record<string,string>}>();

/** #1242: record rows as an answered record act carried them, by id; a row written or edited after it is unsent. */
let answerInFlightRows:readonly CommentRow[]=[];let recordAnswered=false;

let localCommentAttempt:{key:string;sendId:string}|null=null;

const rigAct=bindRigAct(rigInspector,rigActControls,{
 paired,state:rigActState,host:()=>live.host,notice:el('review-message'),suspended:()=>live.suspended,disposed:()=>live.disposed,
 commentHost,hasUnsentContent:()=>hasUnsentContent(),hasSentComments:()=>Object.keys(sentAloneRows()).length>0,
 readDraft:()=>({saving:live.saving,draftConflict:live.draftConflict,actReadOnly:live.actReadOnly,draftStatus:live.draftStatus,dirty:live.dirty,commentSending,commentSendState,updatedAt:live.session?.updatedAt}),
 readSend:()=>({readOnly:live.readOnly,pendingComment:!!(live.partsOnly?live.partsSubject:live.comments)?.hasPendingComment?.(),partsLoading:live.partsOnly&&live.rigInput.state!=='loaded'}),
 restoring:()=>!!live.persistence?.restoring(),refreshDraftState:renderDraftState,
 syncCheckpointPair:()=>{void syncCheckpointPair();},refreshVerdictComments:()=>{live.comments?.refresh();live.partsSubject?.refreshComments();},
});
const {renderPendingSubjects,syncJobActRow,setJobProgress,stopProgressTimer,renderAskHeadline,renderAnswerControls}=rigAct;
if(live.host)viewDisposers.push(onScreenLanguage(()=>{if(live.host?.checkpointPairs&&live.checkpointPair)renderLayout();if(rigActState.jobProgress&&!rigActState.pendingAnswers.length)renderAskHeadline();}));

function markDirty(): void {
  live.dirty = true;
  updateSavedState();
}

function updateSavedState(): void {
  if (live.saving) { text('review-message', ''); el('review-message').classList?.toggle('error', false); }
  text('dirty', live.dirty ? 'Unsubmitted changes' : live.session.updatedAt ? 'Submitted' : 'Not submitted');
  el('dirty').classList.toggle('dirty', live.dirty);
  renderDraftState();
  renderAnswerControls();
}

/** #1226: the publication the screen's comments are bound to; #1242: rig and parts verdict comments, direction or record. */
const commentBinding=()=>live.host?.verdictComments??live.host?.direction??live.host?.record??(typeof live.localCommentSource!=='undefined'?live.localCommentSource:null);
/** #1226/#1242: a live rig, direction, parts or record screen can send its comments without an ask. */
function commentHost():boolean {return !!commentBinding()&&(!!live.host?.submitComments||typeof live.localCommentSource!=='undefined'&&!!live.localCommentSource);}
/** #1226: rows sent on their own as act@10, by id with the exact content sent. Such a row is shown Submitted and
 * is never sent again inside a later act (CONTRACT §1). Bound to the displayed publication and source. */
function sentAloneRows(store='rig-review-sent-alone/1'):Record<string,string> {
  const binding=commentBinding(),key=binding?`${store}:${binding.publicationId}:${binding.sourceHash}`:'';
  let cached=rowStoreCache.get(store);
  if(cached?.key!==key){
    const rows:Record<string,string>={};
    try{const stored=key?JSON.parse(localStorage.getItem(key)??'{}'):{};
      if(stored&&typeof stored==='object'&&!Array.isArray(stored))for(const [id,json] of Object.entries(stored))if(typeof json==='string')rows[id]=json;}catch{/* in memory only */}
    cached={key,rows};rowStoreCache.set(store,cached);
  }
  return cached.rows;
}
function isSentAlone(row:{id:string}):boolean {
  const sent=sentAloneRows();
  return typeof live.localCommentSource!=='undefined'&&live.localCommentSource
    ? Object.hasOwn(sent,row.id) : sent[row.id]===JSON.stringify(row);
}
function markSentAlone(rows:readonly {id:string}[],store='rig-review-sent-alone/1'):void {
  const sent=sentAloneRows(store);for(const row of rows)sent[row.id]=JSON.stringify(row);
  const key=rowStoreCache.get(store)?.key;
  try{if(key)localStorage.setItem(key,JSON.stringify(sent));}catch{/* in memory only */}
}
/** #1242: rows a successful record answer carried, by id with the exact content, kept across reloads. Rows the
 * answer did not carry (written later, or while it was in flight) stay for Send comments. */
const answerCarriedStore='rig-review-answer-carried/1';
const isAnswerCarried=(row:{id:string})=>sentAloneRows(answerCarriedStore)[row.id]===JSON.stringify(row);
/** The rows the record answer being submitted carries; committed only when that answer is saved. Draft saves read
 * the same words, so the snapshot holds still while an answer is in flight. */
function carryRecordRows(rows:readonly CommentRow[]):readonly CommentRow[] {
  if(live.host?.record&&live.host.recordSubmission?.()!=='sending')answerInFlightRows=rows.map(row=>structuredClone(row));
  return rows;
}
function commitAnswerCarried():void {
  if(answerInFlightRows.length)markSentAlone(answerInFlightRows,answerCarriedStore);
  answerInFlightRows=[];
}
const unsentFeedback=()=>(live.session?.feedback??[]).filter(row=>!isSubmittedFeedback(row.id));
/** #1242: what Send comments carries on this screen: rows neither sent on their own nor carried by an answered act. */
function unsentComments():{feedback:Feedback[];general:{id:string;summary:string}[];issues:PartsIssue[]} {
  const fresh=(row:{id:string})=>!isSentAlone(row);
  if((live.host?.direction||live.host?.record)&&typeof recordComments!=='undefined'){
    const rows=recordComments.filter(row=>fresh(row)&&!isAnswerCarried(row));
    return {feedback:rows.filter(row=>'target' in row) as Feedback[],issues:rows.filter(row=>'schema' in row) as unknown as PartsIssue[],
      general:rows.filter(row=>!('target' in row)&&!('schema' in row))};
  }
  const general=(live.host?.verdictComments?.rows??(typeof localCommentNotes!=='undefined'?localCommentNotes.rows:[])).filter(fresh);
  if(typeof live.partsOnly!=='undefined'&&live.partsOnly)return {feedback:[],general,issues:(live.partsSubject?.issues()??[]).filter(issue=>fresh(issue)&&!live.partsSubmittedIssues.has(issue.id))};
  return {feedback:unsentFeedback(),general,issues:[]};
}
const hasUnsentComments=()=>{const unsent=unsentComments();return unsent.feedback.length+unsent.general.length+unsent.issues.length>0;};
/** #1231: a pending Edit Mesh or chest edit is content Send comments carries, as an unsent comment is. */
const hasUnsentContent=()=>hasUnsentComments()||!!live.host?.canSubmitMeshEdits?.();
/** An edit draft changes the answer controls and, beside Send comments, the save state (#1231). */
const renderEditDraftState=()=>commentHost()?renderDraftState():renderAnswerControls();
/** #1226: Send comments sends the screen's unsent comments as one act@10. #1242: bound once for every screen that
 * holds the act bar (rig, direction, parts and record), not by the rig workspace alone. */
sendComments.onclick=async()=>{
  if(managed&&!isActive()||!commentHost()||sendComments.disabled||live.saving)return;
  // The rig workspace's saved-state renderer reads its session; parts and a record without a picture have none.
  const savedState=()=>live.session?updateSavedState():renderDraftState();
  const composer=typeof live.partsOnly!=='undefined'&&live.partsOnly?live.partsSubject:live.comments;
  if(composer?.hasPendingComment?.()&&!await composer.commitDraft())return;
  if(managed&&!mayRender())return;
  const {feedback,general:generalRows,issues}=unsentComments(),general=generalRows.map(row=>row.summary);
  if(!feedback.length&&!general.length&&!issues.length&&!live.host?.canSubmitMeshEdits?.())return;
  // A new attempt replaces the previous refusal in the shared act row.
  if(typeof el==='function'&&el('review-message').classList.contains('error'))message(sourceTextContent(el('message')));
  live.saving=true;commentSending=true;savedState();
  let failure:ReturnType<typeof jobSubmissionRefusal>|null=null;
  try{
    const local=typeof live.localCommentSource!=='undefined'?live.localCommentSource:null;
    const sent=local
      ? await saveLocalComments(local.sourceHash,feedback,general,issues)
      : await live.host!.submitComments!(structuredClone(feedback),general,structuredClone(issues));
    // Sent rows stay in the list and show Submitted, pinned and general alike.
    markSentAlone([...feedback,...generalRows,...issues]);
    commentSendState='sent';live.dirty=hasUnsentContent();
    if(live.disposed)return;
    live.comments?.refresh();if(typeof live.partsSubject!=='undefined')live.partsSubject?.refreshComments();if(live.session)renderProposals();if(sent)message(sent);
    if(managed)void live.persistence?.save();
  }catch(error){
    if(live.disposed)return;
    failure=jobSubmissionRefusal(error);
    if(typeof live.localCommentSource!=='undefined'&&live.localCommentSource&&error instanceof Error)failure.title=error.message;
    message(failure.text,true);
  }
  finally{
    live.saving=false;commentSending=false;
    if(!live.disposed){savedState();if(failure)rigInspector.actBar.setSaveState({kind:'failed',text:failure.text,title:failure.title});}
  }
};
async function saveLocalComments(sourceHash:string,feedback:readonly Feedback[],general:readonly string[],issues:readonly PartsIssue[]):Promise<string> {
  const comments=[...feedbackContextComments(feedback),...partsIssueComments(issues),...general.map(text=>({text}))];
  const value={comments},key=JSON.stringify({sourceHash,value});
  if(localCommentAttempt?.key!==key)localCommentAttempt={key,sendId:crypto.randomUUID()};
  const {sendId}=localCommentAttempt;
  const response=await fetch(live.access.route('/api/local-comments'),{
    method:'POST',headers:live.access.headers({'Content-Type':'application/json'}),
    body:JSON.stringify({sourceHash,sendId,value}),
  });
  const result=await response.json() as {error?:string;sendId?:string};
  if(!response.ok){
    if(response.status<500)localCommentAttempt=null;
    throw new Error(result.error??'JOB_ACT_INVALID');
  }
  if(result.sendId!==sendId)throw new Error('JOB_ACT_INVALID');
  localCommentAttempt=null;
  return '';
}
/** Rehydrate the shared sent-row cache for a local screen after navigation in the same browser. */
function restoreLocalSentRows<Row extends Feedback|PartsIssue>(rows:Row[],type:'target'|'schema'):void {
  for(const [id,raw] of Object.entries(sentAloneRows())){
    if(rows.some(row=>row.id===id))continue;
    try{
      const row=JSON.parse(raw);
      if(row&&row.id===id&&type in row)rows.push(type==='schema'?parsePartsIssue(row,false,true,false) as Row:row);
    }catch{/* Invalid browser cache has no authority. */}
  }
}
function renderDraftState(): void {
  if(paired)return;
  const recordSubmission=live.host?.recordSubmission?.();
  // #1242: the rows an answered record act carried are not sent again by Send comments.
  if(live.host?.record){
    if(recordSubmission==='submitted'&&!recordAnswered)commitAnswerCarried();
    recordAnswered=recordSubmission==='submitted';
  }
  rigAct.renderDraftState(recordSubmission);
}

function renderProvenance(): void {
  renderCommentProvenance({el,text},live.session);
}
viewDisposers.push(onScreenLanguage(()=>{if(live.session)renderProvenance();}));

function renderCheckpoints(): void {
  const list = el('checkpoints'); list.replaceChildren();
  for (const point of live.data.manifest.checkpoints) {
    const item = document.createElement('button'); item.type = 'button'; item.className = 'checkpoint';
    item.setAttribute('aria-current', String(point.id === live.checkpoint?.id));
    const label = document.createElement('span'); label.textContent = point.title;
    item.append(label); item.onclick = () => { void chooseCheckpoint(point); }; list.append(item);
  }
  if (!live.data.manifest.checkpoints.length) list.textContent = 'No checkpoints supplied.';
}

async function chooseCheckpoint(point: Checkpoint,initial?:{referenceId?:string;updateUrl:boolean}): Promise<void> {
  live.pause(); live.checkpoint = point; live.axisInspection = false;
  if(!live.host&&initial?.updateUrl!==false){
   const url=managed?screenUrl:new URL(location.href);url.searchParams.set('checkpoint',point.id);
   if(!managed)history.replaceState(null,'',url);
  }
  if (point.animation) live.chooseAnimation(point.animation);
  live.time = point.time ?? 0;
  const referenceId=initial?.referenceId??point.reference;
  if (referenceId && select('reference-select').value !== referenceId) {
    select('reference-select').value = referenceId; await showReference(referenceId);
  }
  viewport.state.zoom = Math.min(8, Math.max(.25, point.camera?.zoom ?? 1));
  if(viewport.state.cameraSync)viewport.state.activeCamera=live.player?'rig':'reference';
  viewport.state.cameraCenter = point.camera ? { x: point.camera.x, y: point.camera.y } : null;
  // A checkpoint without its own camera opens at Fit, held until the panes are measured and until someone moves it.
  if(point.camera)viewport.cancelFit();else viewport.requestFit();
  live.seek(live.time);
  if (point.axis && live.player && !input('axis-value').disabled) {
    select('axis-select').value = point.axis.id; live.chooseAxis(); input('axis-value').value = String(point.axis.value); live.applyAxis();
  }
  if(viewport.state.cameraSync)alignCameras();fitCamera(); renderCheckpoint(); renderCheckpoints();
}

function renderCheckpoint(): void {
  renderCheckpointCommentDetail({el,text},live.checkpoint,id=>live.session.checkpoints[id]?.note);
}

/** A changed draft with the same id is still editable; only the exact submitted row is locked. */
function isSubmittedFeedback(id:string):boolean {
  const row=live.session.feedback.find(item=>item.id===id);
  if(typeof isSentAlone==='function'){const sent=row??live.host?.verdictComments?.rows.find(item=>item.id===id)??(typeof localCommentNotes!=='undefined'?localCommentNotes.rows.find(item=>item.id===id):undefined);if(sent&&isSentAlone(sent))return true;}
  return !!row&&!!live.submittedBaseline?.updatedAt&&live.submittedBaseline.feedback.some(item=>item.id===id&&JSON.stringify(item)===JSON.stringify(row));
}

function renderProposals(): void {
  live.comments?.refresh();
  if(live.host?.direction){setStageCommentCount(rigInspector.comments.button,recordComments.length);return;}
  const count=live.session.feedback.length+(live.host?.verdictComments?.rows.length??(typeof localCommentNotes!=='undefined'?localCommentNotes.rows.length:0));
  setStageCommentCount(rigInspector.comments.button,count);
  renderCommentProposals({el,text},live.session,!!live.comments,renderCommentDetails);
  updateSavedState();
}

function renderCommentDetails(feedback:Feedback,row:HTMLElement):void {
  renderFeedbackDetails(feedback,row,{
    direction:()=>!!live.data.direction,
    canCorrect:id=>!live.readOnly&&!isSubmittedFeedback(id),
    canRecordMade:()=>!!live.appliedOnStage&&!live.rebuildBusy,
    correct:recordCommentCorrection,
    warnings:()=>live.session.feedbackWarnings,
    remove:id=>{
      live.session.feedback=live.session.feedback.filter(item=>item.id!==id);
      live.session.feedbackWarnings=live.session.feedbackWarnings.filter(warning=>warning.id!==id);
      markDirty();renderProposals();
    },
  });
}

function recordCommentCorrection(feedback:Feedback,path:'described'|'made'):void {
  try {
    if (live.saving || live.readOnly || isSubmittedFeedback(feedback.id) || !live.session.feedback.includes(feedback)) return;
    if (!feedback.summary.trim() || feedback.summary.length>1000) throw new Error(tr('Correction text must be valid UTF-8 and at most 1,000 characters.'));
    const correction=correctionSelection(path),applied=live.appliedOnStage,context=feedback.context as Record<string,Json>|undefined;
    if (path==='made' && (!applied || live.rebuildBusy)) throw new Error(tr('CORRECTION_APPLY_PENDING: Apply and check the correction first.'));
    feedback.context={...context,correction,...(path==='made'?{
      applied:structuredClone(applied) as unknown as Json,
      environment: live.feedbackEnvironment(),
      environmentSchedule: live.feedbackSchedule() as unknown as Json,
      readings: live.readingsContext() as unknown as Json,
      requirements:(live.requirementsPanel?.context()??null) as unknown as Json,
    }:context?.correction ? {applied:null} : {})};
    markDirty();renderProposals();void live.persistence?.save();
  } catch (error) { message(errorText(error),true); }
}

function syncCorrectionStage():void {syncCommentCorrectionStage(el);}

function correctionSelection(path: 'described' | 'made'): Json {
  const stage = select('correction-stage').value, identity = input('correction-selector').value;
  const joined = live.data.direction?.joined;
  if (stage === 'direction-review' && joined) {
    if (path === 'made') throw new Error(t('direction.cameraApplyUnavailable'));
    if (identity !== String(joined.postVersion)) throw new Error(tr('Choose the joined Create post version.'));
  }
  if (stage === 'parts-review' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(identity)) {
    return { path, selector: { stage, kind: 'draft', id: identity } };
  }
  const version = Number(identity);
  if (/^[1-9][0-9]*$/.test(identity) && Number.isSafeInteger(version)) {
    if (stage === 'rig-review') return { path, selector: { stage, kind: 'rig', version } };
    const modelFile = input('correction-model').value;
    if (stage === 'direction-review') {
      if (path === 'described' && live.data.direction && modelFile !== live.data.reviewedSource.rig?.path) {
        throw new Error(tr('Use the inspected compiled model path for an authored direction request.'));
      }
      if (modelFile) return { path, selector: { stage, kind: 'post', version, modelFile } };
    }
  }
  throw new Error(tr('Choose the explicit Create source identity.'));
}

function download(name: string, content: string, mime: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: mime })); const anchor = document.createElement('a'); anchor.href = url; anchor.download = name; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}

 return {
 renderPendingSubjects,syncJobActRow,setJobProgress,stopProgressTimer,renderAskHeadline,
 renderAnswerControls,markDirty,updateSavedState,isSentAlone,carryRecordRows,hasUnsentComments,
 renderEditDraftState,restoreLocalSentRows,renderDraftState,renderProvenance,renderCheckpoints,
 chooseCheckpoint,renderCheckpoint,isSubmittedFeedback,renderProposals,renderCommentDetails,
 syncCorrectionStage,download
 };
}
