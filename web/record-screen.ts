import {type CheckpointPairView} from './rig-host.ts';
import {clampZoom} from './camera-view.ts';
import type {InterviewSubjectEntry} from '../src/joined-project.ts';
import {partsIssueComments,parsePartsIssue,assertPartsIssueBinding} from '../src/parts-comment.ts';
import {bindPartsSubject,type PartsSubjectEntry,type PartsSubjectSession} from './parts-viewport-provider.ts';
import {parseStageComment,parsePictureCommentLabel,feedbackItemComments,projectComments,projectCommentLabels,timeOnlyBasis,type StageComment} from '../src/stage-comment.ts';
import {bindStageComments,disablePartsCommentDetails,hideProposalFields,renderPartsCommentProvenance,renderPartsCommentSource,rigStageCommentRefusal,setStageCommentCount,showRecordCommentPanel,stageCommentElements,stageCommentGeneral,stageCommentPicture,type CommentRow,type CommentPose} from './stage-comments.ts';
import {PartExplorer} from './part-selection.ts';
import {PartThumbnails} from './part-thumbnails.ts';
import {CanvasRenderer} from '@rig-c/play';
import {ComposedTakeError} from '@rig-c/play/composed-take';
import {inspectionViewSwitch,bindPartsViewControls,bindPartsNavigation} from './view-controls.ts';
import {setSourceAttribute,setSourceText,sourceTextContent,t,tr} from './i18n.ts';
import {disablePartsInspectorBlocks} from './inspector-blocks.ts';
import {readOnlyReason} from './instance-access.ts';
import {parseBookmark,connectInspectionPersistence,type InspectionBookmark,type InspectionBinding} from './inspection-persistence.ts';
import type {Feedback} from '../src/session.ts';
import {frameAtTime} from '../src/frame-clock.ts';
import {feedbackLastFrame,feedbackTargetNames} from '../src/feedback-validation.ts';
import {checkpointPairLabels} from './reference-pane.ts';
import type {RigScreenPorts} from './rig-screen-ports.ts';

type Ports=Pick<RigScreenPorts,
 'managed'|'inputRoot'|'toolSide'|'lifecycle'|'disposed'|'navigationMissing'|'isActive'|'waitForActive'|
 'markScreenReady'|'setScreenTitle'|'persistenceOptions'|'onScreenLanguage'|'workspace'|'screenDom'|'el'|
 'input'|'select'|'button'|'text'|'host'|'access'|'partsOnly'|'controls'|'primaryToolbar'|
 'secondaryToolbar'|'rigInspector'|'rigAsk'|'partsCanvas'|'partsReference'|'video'|'previousBuildView'|
 'partsSubject'|'setupPartsPersistence'|'rigDifference'|'checkpointPair'|'sceneCameraRefusal'|
 'selectedSceneCamera'|'heldSceneCamera'|'stage'|'viewport'|'fitCamera'|'readOnly'|'actReadOnly'|'data'|
 'session'|'dirty'|'saving'|'persistence'|'submittedBaseline'|'draftConflict'|'draftStatus'|'assets'|
 'player'|'animation'|'playing'|'time'|'comments'|'recordComments'|'recordCommentKey'|
 'partsSubmittedIssues'|'localCommentSource'|'localCommentNotes'|'view'|'rigInput'|'referenceInput'|
 'seekingControl'|'parts'|'animationPanel'|'meshEditor'|'bonesPanel'|'cutsPanel'|'clothPanel'|
 'appliedOnStage'|'rebuildBusy'|'stageModelHash'|'appearance'|'viewDisposers'|'renderPendingSubjects'|
 'syncJobActRow'|'setJobProgress'|'renderAnswerControls'|'layers'|'rigFieldsPanel'|'idleAdjust'|
 'dialAdjust'|'turnPad'|'animAdjust'|'meshPanel'|'physicsPreview'|'commentRefusal'|'message'|
 'reportCommentRefusal'|'clearCommentRefusal'|'api'|'markDirty'|'updateSavedState'|'isSentAlone'|
 'carryRecordRows'|'hasUnsentComments'|'restoreLocalSentRows'|'renderDraftState'|'chooseInspectionView'|
 'renderLayout'|'activeFrameClock'|'pause'|'sceneCameraError'|'isSubmittedFeedback'|'renderProposals'|
 'renderCommentDetails'|'bindWorkspace'|'hostAttached'|'activeInterviewImages'|'activeInterviewImage'|
 'syncQuestionImage'|'suspendScreen'|'resumeScreen'|'disposeScreen'|'bindInspector'|'openReview'|
 'currentAuthoredProjection'|'inspectControlTime'|'numericView'|'inspectionBinding'|'inspectionBookmark'|
 'restoreInspection'|'navigationBookmark'|'inspectionReferenceInfo'|'inspectionTimeLimit'|'chestRegions'|
 'chestCircles'|'chestMarkers'|'stripPending'>;

/** Open parts and record publications and bind their comments to the current source. */
export function bindRecordScreen(live:Ports){
 const {
 managed,inputRoot,toolSide,lifecycle,isActive,waitForActive,markScreenReady,setScreenTitle,
 persistenceOptions,onScreenLanguage,screenDom,el,input,select,button,text,controls,primaryToolbar,
 secondaryToolbar,rigInspector,rigAsk,partsCanvas,partsReference,selectedSceneCamera,heldSceneCamera,
 stage,viewport,fitCamera,recordComments,localCommentNotes,viewDisposers,renderPendingSubjects,
 syncJobActRow,setJobProgress,renderAnswerControls,layers,physicsPreview,message,reportCommentRefusal,
 clearCommentRefusal,api,markDirty,updateSavedState,isSentAlone,carryRecordRows,hasUnsentComments,
 restoreLocalSentRows,renderDraftState,chooseInspectionView,renderLayout,activeFrameClock,pause,
 sceneCameraError,isSubmittedFeedback,renderProposals,renderCommentDetails,bindWorkspace,
 syncQuestionImage,suspendScreen,resumeScreen,disposeScreen,bindInspector,openReview,
 currentAuthoredProjection
 }=live;

type CheckpointPairTile={pair:CheckpointPairView;side:'before'|'after'};
/** Parts have a verdict and image-space pixels, never fabricated model/session fields. */
async function startParts(opened:PartsSubjectEntry,saved:PartsSubjectSession,writes:{capabilityRequired:boolean}):Promise<void>{
 const subject=opened.parts,issues=saved.issues;const partsBaseline=structuredClone(saved);const submittedIssues=new Set(live.host? saved.issues.map(issue=>issue.id):[]);
 if(!live.host){
  live.localCommentSource={publicationId:'local-parts:'+live.access.key,sourceHash:subject.sourceHash};
  for(const issue of saved.issues)submittedIssues.add(issue.id);
 }
 const notes=live.host?.verdictComments??(live.localCommentSource?localCommentNotes:null);
 const generalRows=notes?.rows;live.partsSubmittedIssues=submittedIssues;
 if(!live.partsOnly)throw new Error('PARTS_SUBJECT_ENTRY_REQUIRED');
 live.readOnly=live.host?.record?tr('JOB_REVIEW_READ_ONLY'):readOnlyReason(live.access,writes.capabilityRequired);
 live.actReadOnly=readOnlyReason(live.access,writes.capabilityRequired,live.host?.ownerActAccess);
 text('package-title',subject.title);text('revision','Parts package, before rigging');text('source-hash',`source ${subject.sourceHash.slice(0,12)}`);setScreenTitle(subject.title);
 bindWorkspace();bindInspector(true);
 const base=live.host?'/api/stage-parts':'/api/parts';
 const request=async(path:string,init?:RequestInit)=>{
  const signal=managed?(init?.signal?AbortSignal.any([init.signal,lifecycle.signal]):lifecycle.signal):init?.signal;
  const response=await fetch(live.access.route(path),{...init,headers:live.access.headers(init?.headers),signal});
  if(managed)await waitForActive();
  if(!response.ok){const body=await response.json();throw new Error(typeof body.error==='string'?body.error:body.error?.code??'PARTS_PAINT_FAILED');}return response;
 };
 const showCommentCount=()=>setSourceText(rigInspector.comments.button,`Comments (${issues.length+(generalRows?.length??0)})`);
 const changed=()=>{if(/^The source changed, so /.test(live.draftStatus??''))live.draftStatus=null;live.dirty=true;text('dirty','Unsubmitted changes');el('dirty').classList.add('dirty');live.parts?.refreshImages();rigInspector.actBar.setSaveState({kind:'unsaved',text:'Unsubmitted changes'});renderDraftState();showCommentCount();return live.persistence?.save();};
 text('rig-empty','Loading package…');
 if(generalRows||live.host?.record)restoreRecordComments();
 live.partsSubject=bindPartsSubject({root:inputRoot,active:isActive,data:subject,canvas:partsCanvas,referenceCanvas:partsReference,viewport,el,toolbar:primaryToolbar,commentsHost:el('comments-list-host'),openComments:openReview,hasPicture:()=>!live.activeInterviewImages,issues,
  ...(live.host?.record?{recordComments}:notes?{generalComments:notes,submitting:()=>live.saving}:{}),
  request,base,paintingPath:live.host?'/review-painting':'/api/parts/painting',mesh:()=>layers.mesh,restoreMesh:on=>{layers.mesh=on;input('layer-mesh').checked=on;},images:()=>layers.images,
  changed:()=>{clearCommentRefusal();if(live.host?.record){recordCommentsChanged();return;}if(generalRows)persistRecordComments();return changed();},
  selectionChanged:()=>{live.parts?.refreshImages();renderAnswerControls();},locked:id=>submittedIssues.has(id)||[...issues,...generalRows??[],...live.host?.record?recordComments:[]].some(row=>row.id===id&&isSentAlone(row)),refusal:()=>live.readOnly,drawn:state=>{live.rigInput=state;renderAnswerControls();if(state.state==='failed')text('rig-empty',state.reason);text('renderer-state',state.state==='loaded'?'Parts raster drawn · Canvas2D':'Rendering failed');text('player-state',state.state==='loaded'?'Parts images · no compiled rig loaded':'Rig load failed');renderLayout();},message,commentError:reportCommentRefusal});
 live.parts=new PartExplorer(el('workspace-left'),el('selected-part'),()=>{});
 const thumbnails=new PartThumbnails();viewDisposers.push(()=>thumbnails.dispose());
 live.parts.registerImages({thumbnail:(icon,item,glyph)=>thumbnails.showOriginal(icon,item,()=>live.partsSubject!.image(item.index),glyph),items:subject.items,selected:live.partsSubject.selected,solo:live.partsSubject.solo,visible:live.partsSubject.visible,select:live.partsSubject.select,isolate:live.partsSubject.isolate,show:live.partsSubject.show});
 const unavailable='PARTS_RIG_UNAVAILABLE: this parts subject has no compiled rig.';
 disablePartsCommentDetails(screenDom,el,unavailable);
 el('strip-panel').hidden=true;
 const renderPartsProvenance=()=>renderPartsCommentProvenance({el,text});
 renderPartsProvenance();viewDisposers.push(onScreenLanguage(renderPartsProvenance));
 renderPartsCommentSource(screenDom,text,subject);
 disablePartsInspectorBlocks(screenDom,unavailable);
 const {overlay,opacity}=bindPartsViewControls(stage,subject,unavailable,secondaryToolbar);
 const state=rigInspector.actBar;state.setSaveState({kind:live.actReadOnly?'read-only':'unsaved',text:live.actReadOnly??'Not submitted'});
 bindPartsNavigation(stage);
 if(!live.host)renderPendingSubjects([]);
 viewport.requestFit();await live.partsSubject.ready();await waitForActive();text('dirty','Not submitted');message(live.actReadOnly??(live.host?.ownerActAccess?'Not submitted':'Parts ready. Source files remain unchanged.'),false,!!live.host?.ownerActAccess&&!live.actReadOnly);live.referenceInput=subject.painting?{state:'loaded'}:{state:'absent'};renderLayout();
 live.setupPartsPersistence=async()=>{
  if(live.host?.record)return;
  const binding:InspectionBinding={mode:'single',sourceHash:subject.sourceHash,rigs:[null]};
  const legacyPartsScope='parts:'+live.access.key+':'+live.access.base+':'+subject.sourceHash;
  const partsDraftScope=live.host?.verdictComments?.jobId&&live.host?.verdictComments?.draftId?live.host.verdictComments.jobId+':'+live.host.verdictComments.draftId:live.access.key+':'+live.access.base;
  const partsScope='parts:'+partsDraftScope+':'+subject.sourceHash;
  const connection=await connectInspectionPersistence({...persistenceOptions,scope:partsScope,legacyScopes:partsScope!==legacyPartsScope?[legacyPartsScope]:[],binding,baseline:partsBaseline,session:()=>({subject:'parts' as const,issues}),reviewDirty:()=>live.dirty,
   recover:value=>{try{if(!value||typeof value!=='object')return null;const row=value as PartsSubjectSession;if(row.subject!=='parts'||!Array.isArray(row.issues)||row.issues.length>1000||Object.keys(row).some(key=>!['subject','issues'].includes(key)))return null;const items=new Map(subject.items.map(item=>[item.name,{...item,imageHash:item.imageHash!}]));const restored=row.issues.map(issue=>{const parsed=parsePartsIssue(issue,false,true,false);assertPartsIssueBinding(parsed,items,subject.sourceHash);return parsed;});if(new Set(restored.map(issue=>issue.id)).size!==restored.length)return null;return {subject:'parts' as const,issues:restored};}catch{return null;}},
   restoreSession:(value,isDirty)=>{issues.splice(0,issues.length,...value.issues);live.dirty=isDirty;live.partsSubject?.refreshComments();showCommentCount();text('dirty',isDirty?'Unsubmitted changes':'Submitted');el('dirty').classList.toggle('dirty',isDirty);state.setSaveState({kind:isDirty?'unsaved':'saved',text:isDirty?'Unsubmitted changes':'Submitted'});},
   bookmark:()=>({schema:'rig-review-inspection/1',binding,animation:null,time:null,theme:live.appearance?.get()??'system',layers:{images:layers.images,meshes:layers.mesh,bones:false},view:{schema:'rig-review-view/1',cameras:{rig:null,a:null,b:null,reference:null}},selection:{}}),
   // Parts comments carry their own explicit view restore. Opening never replays a selection or camera.
   restoreBookmark:async()=>{},
   ui:()=>({}),restoreUI:()=>{},afterInputs:()=>{if(!live.dirty||issues.length===0){const current=live.partsSubject!.comparison();overlay.checked=current.mode==='overlay';opacity.value=String(current.opacity);return;}live.partsSubject!.setComparison(overlay.checked?'overlay':'part');live.partsSubject!.opacity(Number(opacity.value));},onConflict:value=>{live.draftConflict=value;renderAnswerControls();},onStatus:value=>{live.draftStatus=value;renderDraftState();}});
  if(live.disposed){connection.dispose();return;}live.persistence=connection;
 };
 await live.setupPartsPersistence();if(live.disposed)return;
 if(live.localCommentSource){restoreLocalSentRows(issues,'schema');live.partsSubject.refreshComments();showCommentCount();}
 if(generalRows?.length)changed();
 renderPendingSubjects(live.host?.pendingSubjects?.()??[]);
 if(live.host){await restorePublicationNavigation();live.hostAttached=true;live.host.attach({recordForms:renderRecordForms,message:(value,error,diagnostic)=>message(value,error,false,diagnostic),syncActRow:syncJobActRow,pendingSubjects:renderPendingSubjects,progress:setJobProgress,...live.host.record?{}:{incompatible:()=>live.navigationMissing,navigation:()=>({subject:'parts' as const,part:live.partsSubject!.selected(),solo:live.partsSubject!.solo(),view:live.view,camera:live.numericView()})},suspend:suspendScreen,resume:resumeScreen,dispose:disposeScreen});live.host.displayed();}

 markScreenReady();
}
function showRecordComments(preserveInspector=false):void {
 showRecordCommentPanel(el,rigInspector.comments.panel,rigInspector.collapse,preserveInspector);
}
/** Publications without a picture reuse the empty main view; no model is manufactured. */
async function startRecord(interview?:InterviewSubjectEntry):Promise<void> {
 if(!live.host?.record&&!interview)throw new Error('JOB_DISPLAY_MISMATCH');
 const missingPicture=live.host?.record?.missingPicture;
 const unavailable=interview?'MODEL_UNAVAILABLE: no compiled model is supplied in this inspection.':
  missingPicture==='rig'?'This question refers to a rig version that this publication does not include.':
  missingPicture==='scene'?'This question refers to a scene that this publication does not include.':
  'This request has no picture.';
 live.readOnly=tr(interview?'MODEL_UNAVAILABLE':'JOB_REVIEW_READ_ONLY');
 if(!interview)live.actReadOnly=readOnlyReason(live.access,true,live.host?.ownerActAccess);
 // Image and pair mounts temporarily replace this baseline and release it before viewDisposers run.
 for(const control of controls.zoomButtons.concat(controls.nativeOne!))control.disabled=true;
 viewDisposers.push(controls.replaceViewSwitch({...inspectionViewSwitch(chooseInspectionView,true),disabled:true}));
 bindWorkspace();bindInspector(true);live.rigInput={state:'absent'};live.referenceInput={state:'absent'};renderLayout();
 live.parts=new PartExplorer(el('workspace-left'),el('selected-part'),()=>{},()=>{});text('checkpoints','No checkpoints supplied.');text('dirty','Not submitted');if(interview)message(unavailable);else message(live.actReadOnly??(live.host?.record?.questionPicture||live.host?.record?.planPicture?'':unavailable));
 text('package-title',interview?.label??live.host!.record!.label);text('revision','');text('source-hash',`source ${(interview?.sourceHash??live.host!.record!.sourceHash).slice(0,12)}`);
 el('rig-pane').hidden=false;el('rig-empty').hidden=false;text('rig-empty',unavailable);
 for(const region of screenDom.querySelectorAll('.inspector,.workspace-secondary-toolbar'))for(const control of region.querySelectorAll<HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement|HTMLButtonElement>('input,select,textarea,button')){
  if(control===rigInspector.collapse||(!interview&&control===rigInspector.comments.button))continue;
  control.disabled=true;control.removeAttribute('title');
  const toggleLabel=control.closest('label.layer-toggle');if(toggleLabel)toggleLabel.removeAttribute('title');
  if(!control.hasAttribute('aria-label')&&!control.hasAttribute('aria-labelledby')&&control.getAttribute('aria-hidden')!=='true'){
   const wrappingLabel=control.closest('label'),explicitLabel=control.id?screenDom.querySelector<HTMLLabelElement>(`label[for="${control.id}"]`):null;
   const labelNode=control instanceof HTMLButtonElement?(control.childElementCount?control.childNodes[0]??null:control):wrappingLabel?(wrappingLabel.querySelector('span')??[...wrappingLabel.childNodes].find(node=>node.nodeType===3&&node.nodeValue?.trim())??null):explicitLabel;
   const labelText=sourceTextContent(labelNode).trim();
   if(labelText)setSourceAttribute(control,'aria-label',labelText);
  }
  setSourceAttribute(control,'aria-description',unavailable);
 }
 if(interview){
  const interviewRefusal='INTERVIEW_PICKS_DISABLED: the interview answer form has been removed; discuss options through live job comments.';
  button('stage-comment').hidden=true;
  text('provenance-rig',unavailable);text('provenance-motion',unavailable);text('source-files','project.json');
  text('rig-empty',interviewRefusal);message(interviewRefusal);message(interviewRefusal,true,false,'INTERVIEW_PICKS_DISABLED');
 }else{restoreRecordComments();setupComments();showRecordComments();rigInspector.comments.button.disabled=false;button('stage-comment').disabled=false;}
 const resize=viewport.observeResize();viewDisposers.push(()=>resize.disconnect());
 await live.workspace?.settle();if(live.disposed)return;
 if(live.host?.unavailable){message(t('job.refusal.'+live.host.unavailable),true,false,live.host.unavailable);}
 markScreenReady();
 if(!interview){live.host!.attach({recordForms:renderRecordForms,pendingSubjects:renderPendingSubjects,progress:setJobProgress,message:(value,error,diagnostic)=>message(value,error,false,diagnostic),syncActRow:syncJobActRow,suspend:suspendScreen,resume:resumeScreen,dispose:disposeScreen});live.host!.displayed();}
}
/** #1041 B: checkpoint, signoff and plan-approval forms are retired (#1227, #1229, #1230); record comments stay in Comments. */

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
   if(primaryRaw===null&&typeof localStorage.removeItem==='function'){
    persistRecordComments();
    if(fallbackKey&&fallbackKey!==live.recordCommentKey)localStorage.removeItem(fallbackKey);
    if(previousKey&&previousKey!==live.recordCommentKey)localStorage.removeItem(previousKey);
   }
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
function persistRecordComments():void {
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
  knownIds.clear();for(const row of comments)knownIds.add(row.id);
  const activePub=binding.publicationId;
  const prefix=notes?'rig-review-verdict-comments/1:':'rig-review-record-comments/1:';
  if(typeof localStorage.removeItem==='function'){
   if(activePub&&`${prefix}${activePub}:${binding.sourceHash}`!==live.recordCommentKey)localStorage.removeItem(`${prefix}${activePub}:${binding.sourceHash}`);
   if(binding.previousPublicationId&&`${prefix}${binding.previousPublicationId}:${binding.sourceHash}`!==live.recordCommentKey)localStorage.removeItem(`${prefix}${binding.previousPublicationId}:${binding.sourceHash}`);
  }
  if(notes&&!comments.length)localStorage.removeItem(live.recordCommentKey);
  else localStorage.setItem(live.recordCommentKey,JSON.stringify({publicationId:activePub,sourceHash:binding.sourceHash,comments}));
 }catch{/* In-memory comments remain bound to this host. */}
}
function recordCommentsChanged():void {
 if(!live.host?.record&&!live.host?.direction)return;
 if(/^The source changed, so /.test(live.draftStatus??''))live.draftStatus=null;
 persistRecordComments();
 setSourceText(rigInspector.comments.button,`Comments (${recordComments.length})`);
 renderDraftState();
}
/** Comments remain native rows (#992); checkpoint pairs take the reference viewport (#1229). */

function renderRecordForms(_forms:readonly HTMLElement[]):void {
 if((typeof live.checkpointPair==='undefined'||!live.checkpointPair)&&typeof syncQuestionImage==='function')syncQuestionImage();
 if(live.host?.record){
  hideProposalFields(el('proposal-panel'));
  setStageCommentCount(rigInspector.comments.button,recordComments.length);live.comments?.refresh();live.partsSubject?.refreshComments();
 }
 rigAsk.onclick=null;
 renderDraftState();
}
/** Navigation alone crosses publication identity. The source's draft and submitted baseline were loaded normally above. */
async function restorePublicationNavigation():Promise<void> {
 const navigation=live.host?.navigation;if(!navigation)return;
 if(navigation.subject==='parts'){
  if(!live.partsSubject)return;
  const opened=await api<PartsSubjectEntry>('/api/review');
  const exists=navigation.part===null||opened.parts.items.some(item=>item.name===navigation.part);
  live.partsSubject.select(exists?navigation.part:null);live.partsSubject.isolate(exists&&navigation.solo);live.parts?.refreshImages();
  await live.partsSubject.paint();
  live.view=navigation.view==='reference'?'reference':navigation.view==='compare'?'compare':'rig';renderLayout();
  viewport.cancelFit();
  for(const target of ['rig','reference']as const){const camera=navigation.camera.cameras[target];if(camera)viewport.writeCamera(target,camera);}
  viewport.state.cameraSync=navigation.camera.cameraSync??false;fitCamera();
  live.navigationMissing=!exists;if(!exists)message(tr('job.incompatible'));return;
 }
 if(live.partsOnly)return;
 const bookmark=structuredClone(navigation.bookmark);bookmark.binding=live.inspectionBinding();
 let missing=false;
 if(bookmark.selection.part){
  const {side,slot,mode}=bookmark.selection.part;bookmark.selection.part={side,slot,mode};
  try{live.parts?.validate(bookmark.selection.part);}catch{bookmark.selection.part=null;missing=true;}
 }
 if(bookmark.selection.checkpoint&&!live.data.manifest.checkpoints.some(item=>item.id===bookmark.selection.checkpoint))bookmark.selection.checkpoint=null;
 if(bookmark.selection.reference&&!live.data.manifest.references.some(item=>item.id===bookmark.selection.reference)){bookmark.selection.reference=null;bookmark.view.cameras.reference=null;missing=true;}
 if(bookmark.animation&&!live.assets?.animations.some(item=>item.name===bookmark.animation)){bookmark.animation=null;bookmark.time=0;bookmark.selection.axis=null;missing=true;}
 if(bookmark.selection.turn){try{if(!live.turnPad)throw new Error('TURN_UNAVAILABLE');live.turnPad.state.validate(bookmark.selection.turn);}catch{delete bookmark.selection.turn;missing=true;}}
 if(bookmark.selection.partSet&&!live.player?.sets().some(item=>item.name===bookmark.selection.partSet)){bookmark.selection.partSet=null;missing=true;}
 if(bookmark.selection.axis){const saved=bookmark.selection.axis,axis=live.data.manifest.axes.find(item=>item.id===saved.id);if(!axis||axis.animation!==bookmark.animation||saved.value<axis.min||saved.value>axis.max){bookmark.selection.axis=null;missing=true;}}
 const info=await live.inspectionReferenceInfo(bookmark.selection.reference===undefined?select('reference-select').value:bookmark.selection.reference,new AbortController().signal);
 const limit=live.inspectionTimeLimit(bookmark,info);
 if(bookmark.time!==null&&(bookmark.time<0||bookmark.time>limit&&limit>=0)){bookmark.time=0;missing=true;}
 if(bookmark.selection.person&&!info.people.includes(bookmark.selection.person)){bookmark.selection.person=null;missing=true;}
 await live.restoreInspection(bookmark,new AbortController().signal,true,'fit-on-range');
 live.persistence?.save();
 live.navigationMissing=missing;if(missing)message(tr('job.incompatible'));
}
/** Only live, unrecorded authoring effects block capture; unsent form ops alone do not. */
function commentPreviewRefusal(preview:string):string {
 return `COMMENT_UNAPPLIED_PREVIEW: ${preview} is active; leave or disable that preview before commenting (nothing is cleared or applied automatically)`;
}
function commentCaptureRefusal():string|null {
 if(live.player?.renderer){
  if(live.sceneCameraRefusal)return live.sceneCameraRefusal;
  const authored=currentAuthoredProjection();
  if(authored?.violation&&el('rig-viewport').clientWidth>0&&el('rig-viewport').clientHeight>0){
   const {field,value,min,max,exclusiveMin}=authored.violation;
   const required=max===undefined?t('camera.limit.positive',[min]):
    t(exclusiveMin?'camera.limit.positiveRange':'camera.limit.range',[min,max]);
   const detail=t('camera.commentRange',[t(field),String(value),required]);
   return sceneCameraError(new ComposedTakeError('SCENE_CAMERA_VIEW_INVALID',detail));
  }
 }
 if(live.rigDifference)return 'RIG_DIFFERENCE_COMMENT_UNAVAILABLE: return to Rig or Reference before adding a comment.';
 if(live.appliedOnStage)return 'COMMENT_APPLIED_BUILD_UNSUPPORTED: return to the inspected source before commenting on this applied scratch build';
 if(live.rebuildBusy)return 'COMMENT_SOURCE_BUSY: wait for the rebuild or candidate model replacement before commenting';
 const preview=live.idleAdjust?'Idle tracks':typeof live.animAdjust!=='undefined'&&live.animAdjust?'Keyed animation preview':live.dialAdjust?'Rig fields turn dial':physicsPreview.read().length?'Physics live overrides':live.stripPending?'Density strip candidate':
  live.meshEditor?.overlay()?'Edit Mesh':live.bonesPanel?.overlay()?'Bones anchors':live.cutsPanel&&(live.cutsPanel.overlayRegions().length||live.cutsPanel.overlayMarkers().length)?'Cuts/patches/joints':
  live.clothPanel?.overlayRegions().length?'Cloth links':live.meshPanel&&(live.meshPanel.overlayRegions().length||live.meshPanel.overlayCircles().length)?'Mesh regions':
  live.chestRegions().length||live.chestCircles().length||live.chestMarkers().length?'Chest regions/landmarks':live.rigFieldsPanel?.handles().length?'Rig fields stage handles':
  (()=>{const handles=screenDom.getElementById('idle-handles');return handles&&!handles.hidden&&handles.childElementCount>0;})()?'Idle tracks stage handles':null;
 return preview?commentPreviewRefusal(preview):null;
}
/** #1048: the shown plan picture or sealed question image takes reference-view pins. The camera is the shared reference viewport's image space,
 * so `world` is the picture's natural pixels; the identity is the sealed `files` entry. */
function sealedReferenceCamera(){
 const camera=live.numericView().cameras.reference;
 return camera?{...camera,zoom:clampZoom(camera.zoom)}:camera;
}
function planPicturePose(view:StageComment['viewport']):CommentPose|null {
 const picture=shownPlanPicture(),pane=el('reference-viewport'),camera=sealedReferenceCamera();
 const content=el('reference-content'),media=content.querySelector('img');
 const canvas=live.checkpointPair?.mode==='difference'?content.querySelector('canvas')??undefined:undefined;
 if(!picture||view!=='reference'||!camera||(!media&&!canvas)||pane.clientWidth<=0||pane.clientHeight<=0)return null;
 return {mode:'setup',capture:{pane,root:content,images:true,backend:'canvas2d',canvas},camera,frame:null,timeBasis:timeOnlyBasis,time:0,animation:null,turn:null,
  sourceHash:live.host?.record?.sourceHash??live.data.sourceHash,modelHash:null,referenceHash:picture.sha256,referenceId:picture.path,
  rig:live.checkpointPair&&live.data?live.data.feedbackCatalog.rig:picture.name,media:media??undefined};
}
function planPictureBookmark():InspectionBookmark {
 const bookmark=live.navigationBookmark();
 if(live.checkpointPair){
  const reference=sealedReferenceCamera();
  return {...bookmark,animation:null,time:0,view:{schema:'rig-review-view/1',cameras:{rig:null,reference,a:null,b:null},cameraSync:false,activeCamera:'reference'},selection:{
  view:'reference',part:null,checkpoint:live.data?.manifest.checkpoints.some(item=>item.id===live.checkpointPair!.pair.checkpointId)?live.checkpointPair.pair.checkpointId:null,
  reference:shownPlanPicture()!.path,inspector:'rig'}};
 }
 return {...bookmark,time:0,selection:{...bookmark.selection,view:'reference',reference:shownPlanPicture()!.path,inspector:'rig'}};
}
function restoreCommentInspection(value:unknown,timeOnly?:boolean,row?:CommentRow):Promise<void> {
 const feedback=row as Feedback|undefined;
 const mark=live.host?.record&&live.host.checkpointPairs&&feedback?
  parseStageComment((feedback.context as {comment?:unknown}|undefined)?.comment):null;
 // The record can reopen with a different backdrop. The tile path, hash and record source bind this replay.
 if(mark?.viewport==='reference'&&mark.sourceHash===live.host?.record?.sourceHash&&checkpointPairTile(mark.referenceId,mark.referenceHash)){
  const bookmark=parseBookmark(value);
  if(!manifestReferenceMatches(mark,bookmark.selection.reference))
   return live.restoreInspection(bookmark,lifecycle.signal,!!timeOnly,true,feedback);
 }
 return live.restoreInspection(parseBookmark(value,live.inspectionBinding()),lifecycle.signal,!!timeOnly,true,feedback);
}
function setupComments():void {
 if(live.host?.direction||live.host?.record){restoreRecordComments();if(live.host?.direction)live.dirty=live.dirty||recordComments.length>0;}
 const notes=live.host?.verdictComments??(typeof live.localCommentSource!=='undefined'&&live.localCommentSource?localCommentNotes:null);
 if(notes){
  restoreRecordComments();
  if(live.localCommentSource){
   // The persisted draft can predate a successful send. Recheck its comments against the sent-row cache.
   const recoveredReviewChanges=live.dirty&&live.submittedBaseline!==null&&
    JSON.stringify(live.session.checkpoints)!==JSON.stringify(live.submittedBaseline.checkpoints);
   live.dirty=hasUnsentComments()||recoveredReviewChanges;
   updateSavedState();
  }else if(notes.rows.length)markDirty();
 }
 live.comments=bindStageComments<CommentRow,CommentPose>({
  ...stageCommentElements(inputRoot,el,button('stage-comment'),isActive,openReview),
  answeredDirectionFeedback:live.host?.direction?.answeredDirectionFeedback,
  general:live.host?.record||live.host?.direction||notes?stageCommentGeneral(notes,()=>live.readOnly):undefined,
  hasPicture:()=>live.checkpointPair?.replayFor===undefined&&(!live.activeInterviewImages||!!shownPlanPicture()),
  viewports:live.host?.record&&!live.host.record.hasPicture?(recordPictures()?{reference:el('reference-viewport')}:{}):{rig:el('rig-viewport'),reference:el('reference-viewport')},
  viewportAvailable:view=>view!=='reference'||!live.previousBuildView?.active(),
  rigAnchor:live.host?.direction||live.host?.record?undefined:{
   lastFrame:selected=>feedbackLastFrame(live.data.feedbackCatalog,selected),
   targetNames:kind=>feedbackTargetNames(live.data.feedbackCatalog,kind),
   selectedTarget:()=>{
    const selected=live.animationPanel?.value(),slot=live.parts?.value()?.slot;
    return selected?.kind==='bone'?selected:slot?{kind:'slot',name:slot}:null;
   },
  },
  renderRow:live.host?.direction||live.host?.record?undefined:(row,element)=>{
   if('target' in row)renderCommentDetails(row as Feedback,element);
  },
  pose:view=>{
   if(live.host?.checkpointPairs&&live.checkpointPair||live.host?.record&&(!live.host.record.hasPicture||shownPlanPicture()))return planPicturePose(view);
   if(live.activeInterviewImages)return null;
   if(view!=='rig'&&view!=='reference')return null;
   const workspaceMode=screenDom.querySelector<HTMLElement>('[data-mode][aria-pressed="true"]')?.dataset.mode;
   if(workspaceMode!=='rig'&&workspaceMode!=='playback')return null;
   const drawn=heldSceneCamera(),authored=view==='rig'?currentAuthoredProjection():null;
   if(view==='rig'&&selectedSceneCamera()&&!authored)return null;
   const camera=authored?authored.camera:live.numericView().cameras[view],pane=el(view+'-viewport');
   if(!camera||pane.clientWidth<=0||pane.clientHeight<=0)return null;
   const renderer=live.player?.renderer;
   const current=drawn?.frame.authoredSeconds??live.time;
   const index=frameAtTime(activeFrameClock(),view==='rig'?drawn?.frame.compiledSeconds??current:current);
   const referenceId=view==='reference'?select('reference-select').value||null:null;
   const referenceHash=referenceId?live.data.referenceHashes?.[referenceId]??(live.data.explicitReference?.id===referenceId?live.data.explicitReference.sha256:null):null;
   return {mode:workspaceMode==='playback'?'animate':'setup',
    capture:{pane,root:view==='rig'?el('rig-root'):undefined,images:view==='reference'||layers.images,
     canvas:view==='rig'&&renderer instanceof CanvasRenderer?renderer.canvas:undefined,
     backend:renderer instanceof CanvasRenderer?renderer.backendActive:renderer?.meshBackendActive??'canvas2d',authoredClip:authored?.clip},
    projection:authored??undefined,camera,frame:index===null?null:{index,basis:'producer'},...(index===null?{timeBasis:timeOnlyBasis}:{}),
    time:current,animation:live.animation||null,turn:live.turnPad?.snapshot()??null,sourceHash:live.data.sourceHash,modelHash:view==='reference'?null:live.stageModelHash,
    referenceHash,referenceId,rig:live.data.manifest.id,...(view==='reference'?{media:live.video??el('reference-content').querySelector('img')??undefined}:
     {posed:drawn?.pose??live.parts?.frame(toolSide()),assets:live.assets??undefined})};
  },
  pause:async()=>{const running=live.playing||!!live.video&&!live.video.paused;pause();if(running&&live.video&&live.video.readyState>=1&&!heldSceneCamera()&&!live.video.closest?.('[data-previous-build-active]')){live.seekingControl=true;try{await live.inspectControlTime(live.time,new AbortController().signal);}finally{live.seekingControl=false;}}const turn=live.turnPad?.snapshot();if(turn)live.turnPad?.restore({...turn,held:true},false);else if(live.turnPad?.state?.releasing)live.turnPad.restore(undefined);},bookmark:()=>shownPlanPicture()?planPictureBookmark():live.inspectionBookmark(),restore:restoreCommentInspection,feedback:()=>live.host?.record||live.host?.direction?recordComments:live.session.feedback,
  locked:live.host?.record||live.host?.direction?id=>recordComments.some(row=>row.id===id&&isSentAlone(row)):isSubmittedFeedback,add:f=>{if(live.host?.record||live.host?.direction)recordComments.push(f);else live.session.feedback.push(f as Feedback);},changed:()=>{if(typeof clearCommentRefusal==='function')clearCommentRefusal();if(/^The source changed, so /.test(live.draftStatus??''))live.draftStatus=null;if(live.host?.record||live.host?.direction){recordCommentsChanged();if(live.host?.direction){markDirty();live.comments?.refresh();}return;}if(notes)persistRecordComments();live.session.feedbackWarnings=live.session.feedbackWarnings.filter(warning=>live.session.feedback.some(row=>row.id===warning.id));markDirty();renderProposals();return live.persistence?.save();},draftChanged:()=>{if(typeof renderAnswerControls==='function')renderAnswerControls();},error:value=>{message(value,true);if(typeof live.commentRefusal!=='undefined')live.commentRefusal=true;},
  picture:mark=>stageCommentPicture(mark,()=>manifestReferenceMatches(mark,(mark.bookmark as InspectionBookmark).selection.reference),()=>{
   const tile=checkpointPairTile(mark.referenceId,mark.referenceHash);
   return tile?t(checkpointPairLabels[tile.side]):undefined;
  },()=>live.host?.record),
  refusal:()=>rigStageCommentRefusal(!!(live.host?.checkpointPairs&&live.checkpointPair),live.host?.record,()=>shownPlanPicture(),commentCaptureRefusal),
  blocked:()=>live.saving||!!live.persistence?.restoring()||live.seekingControl||!!live.video?.seeking||!!live.rebuildBusy||!!live.appliedOnStage,shortcutBlocked:()=>!!live.meshEditor?.active()
 });
 if(!live.host?.direction&&!live.host?.record)renderProposals();
}

 return {
 startParts,showRecordComments,startRecord,validateSealedPictureMark,manifestReferenceMatches,
 recordPictures,checkpointPairTile,renderRecordForms,restorePublicationNavigation,commentPreviewRefusal,
 commentCaptureRefusal,setupComments
 };
}
