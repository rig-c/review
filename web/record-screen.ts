import {clampZoom} from './camera-view.ts';
import type {InterviewSubjectEntry} from '../src/joined-project.ts';
import {type PartsSubjectEntry} from './parts-viewport-provider.ts';
import {parseStageComment, timeOnlyBasis, type StageComment} from '../src/stage-comment.ts';
import {bindStageComments, hideProposalFields, rigStageCommentRefusal, setStageCommentCount, showRecordCommentPanel, stageCommentElements, stageCommentGeneral, stageCommentPicture, type CommentRow, type CommentPose} from './stage-comments.ts';
import {PartExplorer} from './part-selection.ts';
import {CanvasRenderer} from '@rig-c/play';
import {ComposedTakeError} from '@rig-c/play/composed-take';
import {inspectionViewSwitch} from './view-controls.ts';
import {setSourceAttribute, sourceTextContent, t, tr} from './i18n.ts';
import {readOnlyReason} from './instance-access.ts';
import {parseBookmark, type InspectionBookmark} from './inspection-persistence.ts';
import type {Feedback} from '../src/session.ts';
import {frameAtTime} from '../src/frame-clock.ts';
import {feedbackLastFrame, feedbackTargetNames} from '../src/feedback-validation.ts';
import {checkpointPairLabels} from './reference-pane.ts';
import type {RigScreenPorts} from './rig-screen-ports.ts';
import {bindRecordCommentDrafts} from './record-comment-drafts.ts';
import {bindRecordParts} from './record-parts.ts';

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
 inputRoot,toolSide,lifecycle,isActive,markScreenReady,screenDom,
 el,select,button,text,controls,
 rigInspector,rigAsk,selectedSceneCamera,heldSceneCamera,viewport,
 fitCamera,recordComments,localCommentNotes,viewDisposers,renderPendingSubjects,syncJobActRow,
 setJobProgress,renderAnswerControls,layers,physicsPreview,message,clearCommentRefusal,
 api,markDirty,updateSavedState,isSentAlone,hasUnsentComments,
 renderDraftState,chooseInspectionView,renderLayout,activeFrameClock,pause,sceneCameraError,
 isSubmittedFeedback,renderProposals,renderCommentDetails,bindWorkspace,syncQuestionImage,suspendScreen,
 resumeScreen,disposeScreen,bindInspector,openReview,currentAuthoredProjection
 }=live;
 const {restoreRecordComments,validateSealedPictureMark,manifestReferenceMatches,recordPictures,checkpointPairTile,shownPlanPicture,persistRecordComments,recordCommentsChanged}=bindRecordCommentDrafts(live);
 const startParts=bindRecordParts(live,{restoreRecordComments,recordCommentsChanged,persistRecordComments,restorePublicationNavigation,renderRecordForms});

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
