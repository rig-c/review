import {parsePartsIssue, assertPartsIssueBinding} from '../src/parts-comment.ts';
import {bindPartsSubject, type PartsSubjectEntry, type PartsSubjectSession} from './parts-viewport-provider.ts';
import {disablePartsCommentDetails, renderPartsCommentProvenance, renderPartsCommentSource} from './stage-comments.ts';
import {PartExplorer} from './part-selection.ts';
import {PartThumbnails} from './part-thumbnails.ts';
import {bindPartsViewControls, bindPartsNavigation} from './view-controls.ts';
import {setSourceText, tr} from './i18n.ts';
import {disablePartsInspectorBlocks} from './inspector-blocks.ts';
import {readOnlyReason} from './instance-access.ts';
import {connectInspectionPersistence, type InspectionBinding} from './inspection-persistence.ts';
import type {RigScreenPorts} from './rig-screen-ports.ts';

type PartsPorts=Pick<RigScreenPorts,
 'managed'|'inputRoot'|'lifecycle'|'disposed'|'navigationMissing'|'isActive'|
 'waitForActive'|'markScreenReady'|'setScreenTitle'|'persistenceOptions'|'onScreenLanguage'|'screenDom'|
 'el'|'input'|'text'|'host'|'access'|'partsOnly'|
 'primaryToolbar'|'secondaryToolbar'|'rigInspector'|'partsCanvas'|'partsReference'|'partsSubject'|
 'setupPartsPersistence'|'stage'|'viewport'|'readOnly'|'actReadOnly'|'dirty'|
 'saving'|'persistence'|'draftConflict'|'draftStatus'|'recordComments'|'partsSubmittedIssues'|
 'localCommentSource'|'localCommentNotes'|'view'|'rigInput'|'referenceInput'|'parts'|
 'appearance'|'viewDisposers'|'renderPendingSubjects'|'syncJobActRow'|'setJobProgress'|'renderAnswerControls'|
 'layers'|'message'|'reportCommentRefusal'|'clearCommentRefusal'|'isSentAlone'|'restoreLocalSentRows'|
 'renderDraftState'|'renderLayout'|'bindWorkspace'|'hostAttached'|'activeInterviewImages'|'suspendScreen'|
 'resumeScreen'|'disposeScreen'|'bindInspector'|'openReview'|'numericView'>;

export function bindRecordParts(live:PartsPorts,{restoreRecordComments,recordCommentsChanged,persistRecordComments,restorePublicationNavigation,renderRecordForms}:{
 restoreRecordComments:()=>void;
 recordCommentsChanged:()=>void;
 persistRecordComments:()=>void;
 restorePublicationNavigation:()=>Promise<void>;
 renderRecordForms:(forms:readonly HTMLElement[])=>void;
}){
 const {
 managed,inputRoot,lifecycle,isActive,waitForActive,markScreenReady,
 setScreenTitle,persistenceOptions,onScreenLanguage,screenDom,el,input,
 text,primaryToolbar,secondaryToolbar,rigInspector,
 partsCanvas,partsReference,stage,viewport,recordComments,localCommentNotes,
 viewDisposers,renderPendingSubjects,syncJobActRow,setJobProgress,renderAnswerControls,layers,
 message,reportCommentRefusal,clearCommentRefusal,isSentAlone,restoreLocalSentRows,
 renderDraftState,renderLayout,bindWorkspace,suspendScreen,resumeScreen,disposeScreen,
 bindInspector,openReview
 }=live;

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
 return startParts;
}
