import {partsIssueComments, parsePartsIssue, assertPartsIssueBinding} from '../src/parts-comment.ts';
import type {Feedback} from '../src/session.ts';
import {parseStageComment, parsePictureCommentLabel, feedbackItemComments, projectComments, projectCommentLabels, type StageComment} from '../src/stage-comment.ts';
import {setSourceText} from './i18n.ts';
import type {InspectionBookmark} from './inspection-persistence.ts';
import type {CheckpointPairView} from './rig-host.ts';
import type {RigScreenPorts} from './rig-screen-ports.ts';
import type {CommentRow} from './stage-comments.ts';

type DraftPorts=Pick<RigScreenPorts,
 'access'|'activeInterviewImage'|'checkpointPair'|'comments'|'data'|'draftStatus'|'host'|
 'localCommentSource'|'partsOnly'|'partsSubject'|'recordCommentKey'|'lifecycle'|'rigInspector'|
 'recordComments'|'localCommentNotes'|'renderAnswerControls'|'message'|'isSentAlone'|'carryRecordRows'|
 'renderDraftState'|'renderProposals'>;
type CheckpointPairTile={pair:CheckpointPairView;side:'before'|'after'};

export function bindRecordCommentDrafts(live:DraftPorts){
 const {lifecycle,rigInspector,recordComments,localCommentNotes,renderAnswerControls,message,
  isSentAlone,carryRecordRows,renderDraftState,renderProposals}=live;

/** Publication and source bind native comment drafts independently of inspection navigation. */
function restoreRecordComments(form?:HTMLFormElement):void {
 const local=typeof live.localCommentSource!=='undefined'?live.localCommentSource:null;
 const notes=live.host?.verdictComments??(local?localCommentNotes:null);
 const binding=live.host?.direction??live.host?.verdictComments??live.host?.record??local;
 if(!binding||live.recordCommentKey)return;
 const route=typeof live.access!=='undefined'?/^\/jobs\/([^/]+)\/publications\/([^/]+)\//.exec(live.access?.base??''):null;
 const publicationId=binding.publicationId??form?.dataset.jobPublication??route?.[2],sourceHash=binding.sourceHash;
 const jobId=binding.jobId??route?.[1],draftId=binding.draftId;
 if(!publicationId&&(!jobId||!draftId))throw new Error('JOB_DISPLAY_MISMATCH');
 const prefix=notes?'rig-review-verdict-comments/1:':'rig-review-record-comments/1:';
 const scopePrefix=jobId&&draftId?`${prefix}${jobId}:${draftId}:`:null;
 live.recordCommentKey=(scopePrefix??`${prefix}${publicationId}:`)+sourceHash;
 const fallbackKey=publicationId?`${prefix}${publicationId}:${sourceHash}`:'';
 const previousKey=binding.previousPublicationId?`${prefix}${binding.previousPublicationId}:${sourceHash}`:'';
 const target=(notes?.rows??recordComments) as CommentRow[]&{knownIds?:Set<string>;storageBound?:boolean};
 const knownIds=(target.knownIds??=new Set<string>());
 const parseRows=(raw:string|null,expectedPub?:string):CommentRow[]|null=>{
  const saved=JSON.parse(raw??'null');
  if(!saved||saved.sourceHash!==sourceHash||!Array.isArray(saved.comments)||saved.comments.length>1000)return null;
  if(expectedPub!==undefined?saved.publicationId!==expectedPub:(typeof saved.publicationId!=='string'||!saved.publicationId))return null;
  const ids=new Set<string>(),rows=saved.comments as CommentRow[];
  for(const row of rows){
   if(!row||typeof row.id!=='string'||!row.id||ids.has(row.id)||typeof row.summary!=='string'||!row.summary.trim()||row.summary.length>1000)throw new Error('JOB_ACT_INVALID');
   ids.add(row.id);
   if(notes&&('schema' in row||'target' in row))throw new Error('JOB_ACT_INVALID');
   if('schema' in row){const issue=parsePartsIssue(row,false,true,false),items=new Map((live.partsSubject?.items()??[]).map(item=>[item.name,{...item,imageHash:item.imageHash!}]));assertPartsIssueBinding(issue,items,live.partsSubject!.sourceHash());}
   else if('target' in row){const mark=parseStageComment((row.context as {comment?:unknown})?.comment),pictures=!live.host?.direction?recordPictures():undefined;
    const pairs=live.host?.checkpointPairs,reference=(mark.bookmark as InspectionBookmark).selection.reference;
    // A record-source reference pin stays on the sealed-picture path over a retained backdrop.
    if(pictures&&(!live.host!.record!.hasPicture||mark.viewport==='reference'&&
     !manifestReferenceMatches(mark,reference)&&
     (pairs&&mark.sourceHash===sourceHash||pictures.some(picture=>picture.path===mark.referenceId)))){
     // #1048: a plan- or question-picture pin restores only through its A1 label, parsed back against a sealed entry.
     if(mark.viewport!=='reference'||mark.sourceHash!==sourceHash)throw new Error('JOB_DISPLAY_MISMATCH');
     validateSealedPictureMark(row as Feedback,mark,pictures,pairs?'COMMENT_REFERENCE_MISMATCH':undefined);
    }else if((!live.host?.direction&&!live.host!.record!.hasPicture)||mark.sourceHash!==live.data.sourceHash)throw new Error('JOB_DISPLAY_MISMATCH');}
   else if(Object.keys(row).some(key=>key!=='id'&&key!=='summary'))throw new Error('JOB_ACT_INVALID');
  }
  if(!notes)projectRecordComments(rows);
  return rows;
 };
 if(!target.storageBound&&typeof window!=='undefined'&&typeof window.addEventListener==='function'){
  target.storageBound=true;
  const onStorage=(event:Pick<StorageEvent,'key'|'newValue'>)=>{
   if(!live.recordCommentKey||event.key!==live.recordCommentKey)return;
   try{
    const currentRaw=typeof localStorage.getItem==='function'?localStorage.getItem(live.recordCommentKey):event.newValue;
    const incoming=currentRaw===null?[]:parseRows(currentRaw,scopePrefix?undefined:publicationId);
    if(!incoming)return;
    const incomingIds=new Set(incoming.map(row=>row.id));
    const localUnsaved=target.filter(row=>!knownIds.has(row.id)&&!incomingIds.has(row.id));
    target.splice(0,target.length,...incoming,...localUnsaved);
    knownIds.clear();for(const row of incoming)knownIds.add(row.id);
    if(typeof rigInspector!=='undefined'&&typeof setSourceText==='function'){
     const count=notes?(typeof live.partsOnly!=='undefined'&&live.partsOnly?(live.partsSubject?.issues().length??0)+target.length:target.length):recordComments.length;
     setSourceText(rigInspector.comments.button,`Comments (${count})`);
    }
    if(typeof live.comments!=='undefined')live.comments?.refresh();
    if(typeof live.partsSubject!=='undefined')live.partsSubject?.refreshComments();
    if(typeof renderProposals==='function'&&notes&&!(typeof live.partsOnly!=='undefined'&&live.partsOnly))renderProposals();
    if(typeof renderAnswerControls==='function')renderAnswerControls();
   }catch{/* Ignore malformed cross-tab storage payloads. */}
  };
  window.addEventListener('storage',onStorage,typeof lifecycle!=='undefined'?{signal:lifecycle.signal}:undefined);
 }
 try {
  const primaryRaw=localStorage.getItem(live.recordCommentKey);
  const fallbackRaw=primaryRaw===null&&fallbackKey&&fallbackKey!==live.recordCommentKey?localStorage.getItem(fallbackKey):null;
  const previousRaw=primaryRaw===null&&fallbackRaw===null&&previousKey&&previousKey!==live.recordCommentKey?localStorage.getItem(previousKey):null;
  const rows=primaryRaw!==null?parseRows(primaryRaw,scopePrefix?undefined:publicationId):
   fallbackRaw!==null?parseRows(fallbackRaw,publicationId):
   previousRaw!==null?parseRows(previousRaw,binding.previousPublicationId??undefined):null;
  if(rows){
   for(const row of rows){knownIds.add(row.id);if(!target.some(existing=>existing.id===row.id))target.push(row);}
   if(primaryRaw===null&&typeof localStorage.removeItem==='function')persistRecordComments(publicationId);
   return;
  }
  if((scopePrefix||binding.previousPublicationId)&&typeof localStorage.length==='number'&&typeof localStorage.key==='function'){
   const partsScopePrefix=jobId&&draftId?`rig-review-draft/1:parts:${jobId}:${draftId}:`:null;
   let unsentCount=0;
   for(let i=0;i<localStorage.length;i++){
    const key=localStorage.key(i);
    if(!key||key===live.recordCommentKey)continue;
    if((scopePrefix&&key.startsWith(scopePrefix))||(binding.previousPublicationId&&key.startsWith(`${prefix}${binding.previousPublicationId}:`))){
     const prior=JSON.parse(localStorage.getItem(key)??'null');
     if(prior&&typeof prior.sourceHash==='string'&&prior.sourceHash!==sourceHash&&Array.isArray(prior.comments)&&prior.comments.length>0){
      unsentCount+=prior.comments.length;
     }
    }else if(partsScopePrefix&&key.startsWith(partsScopePrefix)&&!key.endsWith(':'+sourceHash)){
     const prior=JSON.parse(localStorage.getItem(key)??'null');
     if(prior&&typeof prior.sourceHash==='string'&&prior.sourceHash!==sourceHash&&prior.reviewDirty&&Array.isArray(prior.session?.issues)&&prior.session.issues.length>0){
      unsentCount+=prior.session.issues.length;
     }
    }
   }
   if(unsentCount>0){
    const notice=`The source changed, so ${unsentCount} unsent comment(s) could not be carried over. Please add them again.`;
    if(typeof live.draftStatus!=='undefined')live.draftStatus=notice;
    if(typeof renderDraftState==='function')renderDraftState();
   }
  }
 }catch(error){
  /* A mismatched or invalid local draft has no authority. A plan-picture pin that cannot be parsed back says so by name (#1048). */
  const reason=error instanceof Error?error.message:'';
  if(/^(COMMENT_PICTURE_LABEL_INVALID|COMMENT_REFERENCE_MISMATCH)/.test(reason)&&typeof message==='function')message(reason,true);
 }
}
function validateSealedPictureMark(row:Feedback,mark:StageComment,pictures:readonly {path:string;sha256:string}[],mismatch?:string):void {
 const exact=pictures.find(picture=>picture.path===mark.referenceId&&picture.sha256===mark.referenceHash);
 if(mismatch&&(!exact||mark.viewport!=='reference'||(mark.bookmark as InspectionBookmark).selection.reference!==mark.referenceId))
  throw new Error(mismatch);
 const label=projectComments(feedbackItemComments([row]),exact?[exact]:pictures).split('\n')[0]!.slice(1,-1),parsed=parsePictureCommentLabel(label);
 if(!pictures.some(picture=>parsed.referenceId===picture.path&&parsed.referenceHash===picture.sha256))
  throw new Error(mismatch??'COMMENT_PICTURE_LABEL_INVALID: the pin does not name a sealed picture of this record');
}
function manifestReferenceMatches(mark:StageComment,reference:string|null|undefined):boolean {
 const id=mark.referenceId;
 if(!id||reference!==id||!live.data?.manifest.references.some(item=>item.id===id))return false;
 const hash=live.data.explicitReference?.id===id?live.data.explicitReference.sha256:live.data.referenceHashes?.[id];
 return !!hash&&hash===mark.referenceHash;
}
/** The record draft keeps the sealed picture identities for the life of the publication. */
function recordPictures():{path:string;sha256:string}[]|undefined {
 const picture=live.host?.record?.planPicture,rows=[...picture?[{path:picture.path,sha256:picture.sha256}]:[],...live.host?.record?.questionPictures??[]];
 for(const pair of live.host?.checkpointPairs?.values()??[])for(const {path,sha256}of [pair.before,pair.after])rows.push({path,sha256});
 return rows.length?rows:undefined;
}
function recordJobComments(rows:readonly CommentRow[]=recordComments) {
 return rows.map(row=>'schema' in row?partsIssueComments([row as import('../src/parts-comment.ts').PartsIssue])[0]!:'target' in row?feedbackItemComments([row as Feedback])[0]!:{text:row.summary});
}
function projectRecordComments(rows:readonly CommentRow[]):string {
 const entries=recordJobComments(rows);
 const pictures=recordPictures();
 if(!pictures||(!live.host?.record?.hasPicture&&!live.host?.checkpointPairs))return projectComments(entries,pictures);
 return projectCommentLabels(entries,mark=>{
  if(manifestReferenceMatches(mark,(mark.bookmark as InspectionBookmark).selection.reference))return undefined;
  return pictures.find(picture=>picture.path===mark.referenceId&&picture.sha256===mark.referenceHash)??
   pictures.find(picture=>picture.path===mark.referenceId);
 });
}
/** Comments remain native rows in the draft and feed both act encodings. */
// @ts-expect-error Extracted from source text by tests/record-answer-comments.test.ts:23,52
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- Extracted from source text by tests/record-answer-comments.test.ts:23,52
function recordCommentWords():string {
 // #1242: a row already sent on its own is not sent again inside a record answer (CONTRACT §1).
 return projectRecordComments(carryRecordRows(recordComments.filter(row=>!isSentAlone(row))));
}
function checkpointPairTile(path:string|null,sha256:string|null):CheckpointPairTile|undefined {
 for(const pair of live.host?.checkpointPairs?.values()??[]){
  const side=(['after','before'] as const).find(side=>pair[side].path===path&&pair[side].sha256===sha256);
  if(side)return {pair,side};
 }
}
/** The sealed plan picture or question image while it is the reference view's shown image, with or without a retained
 * backdrop (#1068); null otherwise (#1048). */
function shownPlanPicture():{name:string;path:string;sha256:string}|null {
 if(live.host?.checkpointPairs&&live.checkpointPair){
  const before=live.checkpointPair.mode==='before'||live.checkpointPair.mode==='compare';
  return {...(before?live.checkpointPair.pair.before:live.checkpointPair.pair.after),name:before?'Before':'After'};
 }
 const image=live.host?.record?live.activeInterviewImage:null,path=image?.path,sha256=image?.sha256;
 return image&&path&&sha256&&recordPictures()?.some(picture=>picture.path===path&&picture.sha256===sha256)?{name:image.name,path,sha256}:null;
}
function persistRecordComments(restoredPublicationId?:string):void {
 const local=typeof live.localCommentSource!=='undefined'?live.localCommentSource:null;
 const notes=live.host?.verdictComments??(local?localCommentNotes:null);
 const binding=live.host?.direction??live.host?.verdictComments??live.host?.record??local;
 if(!binding||!live.recordCommentKey)return;
 const comments=(notes?.rows??recordComments) as CommentRow[]&{knownIds?:Set<string>};
 const knownIds=(comments.knownIds??=new Set<string>());
 try{
  const raw=typeof localStorage.getItem==='function'?localStorage.getItem(live.recordCommentKey):null;
  if(raw!==null){
   const existing=JSON.parse(raw);
   const storedRows:CommentRow[]=existing?.sourceHash===binding.sourceHash&&Array.isArray(existing.comments)
    ?existing.comments.filter((row:CommentRow)=>row&&typeof row.id==='string'&&row.id&&typeof row.summary==='string'&&row.summary.trim()&&row.summary.length<=1000):[];
   const storedIds=new Set(storedRows.map(row=>row.id));
   const survivingLocal=comments.filter(row=>!knownIds.has(row.id)||storedIds.has(row.id));
   const survivingIds=new Set(survivingLocal.map(row=>row.id));
   const addedFromOther=storedRows.filter(row=>!knownIds.has(row.id)&&!survivingIds.has(row.id));
   const kept=survivingLocal.filter(row=>knownIds.has(row.id));
   const localNew=survivingLocal.filter(row=>!knownIds.has(row.id));
   comments.splice(0,comments.length,...kept,...addedFromOther,...localNew);
  }
  const activePub=binding.publicationId??restoredPublicationId;
  const prefix=notes?'rig-review-verdict-comments/1:':'rig-review-record-comments/1:';
  // A failed write must leave the only recoverable per-publication draft intact.
  if(notes&&!comments.length)localStorage.removeItem(live.recordCommentKey);
  else localStorage.setItem(live.recordCommentKey,JSON.stringify({publicationId:activePub,sourceHash:binding.sourceHash,comments}));
  knownIds.clear();for(const row of comments)knownIds.add(row.id);
  if(typeof localStorage.removeItem==='function'){
   if(activePub&&`${prefix}${activePub}:${binding.sourceHash}`!==live.recordCommentKey)localStorage.removeItem(`${prefix}${activePub}:${binding.sourceHash}`);
   if(binding.previousPublicationId&&`${prefix}${binding.previousPublicationId}:${binding.sourceHash}`!==live.recordCommentKey)localStorage.removeItem(`${prefix}${binding.previousPublicationId}:${binding.sourceHash}`);
  }
 }catch{/* In-memory comments remain bound to this host. */}
}
function recordCommentsChanged():void {
 if(!live.host?.record&&!live.host?.direction)return;
 if(/^The source changed, so /.test(live.draftStatus??''))live.draftStatus=null;
 persistRecordComments();
 setSourceText(rigInspector.comments.button,`Comments (${recordComments.length})`);
 renderDraftState();
}

 return {restoreRecordComments,validateSealedPictureMark,manifestReferenceMatches,recordPictures,checkpointPairTile,shownPlanPicture,persistRecordComments,recordCommentsChanged};
}
