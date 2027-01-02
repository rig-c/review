/** Composer sub-controls, anchor resolution, geometry editing and codec submission helpers. */
import type {Feedback} from '../src/session.ts';
import {projectMark,region,unprojectMark,type MarkRegion,type StageComment} from '../src/stage-comment.ts';
import {mountCommentAnchor,type CommentRange} from './stage-comment-anchor.ts';
import {snapCommentCorners} from './stage-comments-geometry.ts';
import type {CommentCodec,CommentPose,CommentRow,CommentUiMark,CommentUiPose,Host} from './stage-comments-model.ts';
import {t as i18nT} from './i18n.ts';

const translate=(s:string)=>typeof i18nT==='function'?i18nT(s):s;
const copy=<T>(v:T):T=>JSON.parse(JSON.stringify(v));

export function resolveComposerAnchor<Row extends CommentRow,Pose extends CommentUiPose>(params:{
 host:Host<Row,Pose>;
 view:StageComment['viewport']|null;
 screen:MarkRegion;
 existing?:Row;
 pose:Pose|null;
 previous:CommentUiMark|null;
 hint:HTMLElement;
 readOnly:boolean;
 draftChanged?:()=>void;
 buildRigGeometry:(pose:CommentPose,screen:MarkRegion)=>{world:MarkRegion;slots:StageComment['slots'];target:Feedback['target']};
}) {
 const {host,view,screen,existing,pose,previous,hint,readOnly,draftChanged,buildRigGeometry}=params;
 const rigGeometry=view==='rig'&&host.rigAnchor&&!existing&&!host.codec&&pose?.frame?.basis==='producer'
  ?buildRigGeometry(pose as unknown as CommentPose,screen):null;
 const anchorSource=existing?previous:pose;
 const existingFeedback=existing&&typeof existing==='object'&&Object.hasOwn(existing,'target')
  ?existing as unknown as Feedback:undefined;
 const rigTarget=existingFeedback?.target??rigGeometry?.target;
 const rigAnchor=view==='rig'&&host.rigAnchor&&rigTarget?{anchor:host.rigAnchor,fallback:rigTarget}:undefined;
 const pin=anchorSource?.frame,animation=anchorSource?.animation??null;
 const lastFrame=!host.codec&&pin?.basis==='producer'
  ?(rigAnchor?rigAnchor.anchor.lastFrame(animation)
   :view==='a'||view==='b'?host.compareRangeLastFrame?.(view,animation):undefined)
  :undefined;
 const invalidFrame=!!pin&&(!Number.isSafeInteger(pin.index)||pin.index<0);
 const anchorFields=pin&&!invalidFrame&&lastFrame!==undefined
  ?mountCommentAnchor(hint,pin.index,lastFrame,existingFeedback,readOnly,draftChanged,rigAnchor):null;
 return {rigGeometry,existingFeedback,rigAnchor,invalidFrame,anchorFields};
}

export function mountCommentPartChips<Row extends CommentRow,Pose extends CommentUiPose>(params:{
 form:HTMLFormElement;
 pose:Pose|null;
 codec?:CommentCodec<Row,Pose>;
 screen:MarkRegion;
 existing?:Row;
 isDisabled:()=>boolean;
 isLocked:()=>boolean;
 onSelect:()=>void;
}) {
 const {form,pose,codec,screen,existing,isDisabled,isLocked,onSelect}=params;
 const initialParts=pose?codec?.chips?.(pose,screen,existing):undefined;
 let selectedParts=initialParts?.selected.slice();
 let partsTouched=!!existing;
 const chipBox=initialParts?document.createElement('div'):null;
 const chipNames=initialParts?[...new Set([...initialParts.selected,...initialParts.candidates])]:[];
 const syncChips=()=>{
  if(!chipBox||!initialParts)return;
  chipBox.setAttribute('aria-label',translate('Issue parts'));
  chipBox.replaceChildren(...chipNames.map(name=>{
   const chip=document.createElement('button');
   chip.type='button';
   chip.textContent=name;
   chip.dataset.commentPart=name;
   chip.disabled=isDisabled();
   chip.setAttribute('aria-pressed',String(selectedParts!.includes(name)));
   chip.onclick=()=>{
    if(isLocked())return;
    partsTouched=true;
    const chosen=new Set(selectedParts);
    if(chosen.has(name))chosen.delete(name);else chosen.add(name);
    selectedParts=chipNames.filter(part=>chosen.has(part));
    syncChips();
    onSelect();
   };
   return chip;
  }));
 };
 if(chipBox){
  chipBox.className='stage-comment-parts';
  chipBox.setAttribute('role','group');
  form.append(chipBox);
  syncChips();
 }
 return {
  syncChips,
  selected:()=>selectedParts?.slice(),
  hasEmptySelection:()=>!!selectedParts&&!selectedParts.length,
  refreshFromScreen:(nextScreen:MarkRegion)=>{
   if(!partsTouched&&pose){
    selectedParts=codec?.chips?.(pose,nextScreen)?.selected.slice();
    syncChips();
   }
  },
 };
}

export function createCommentGeometryEdit<Pose extends CommentUiPose>(params:{
 view:StageComment['viewport'];
 screen:MarkRegion;
 pose:Pose;
 id?:string;
 activeHandle:()=>string|undefined;
 onUpdate:(screen:MarkRegion)=>void;
}) {
 const {view,pose,id,activeHandle,onUpdate}=params;
 const state={
  view,
  screen:{...params.screen},
  id,
  changed:false,
  camera:JSON.stringify(pose.camera),
  update(next:MarkRegion){
   const a=unprojectMark(next,pose.camera);
   const b=unprojectMark({x:next.x+next.width,y:next.y+next.height},pose.camera);
   const [start,end]=snapCommentCorners(a,b,activeHandle());
   state.screen=region(projectMark(start,pose.camera),projectMark(end,pose.camera));
   state.changed=true;
   onUpdate(state.screen);
  },
 };
 return state;
}

export async function updateCodecComment<Row extends CommentRow,Pose extends CommentUiPose>(params:{
 host:Host<Row,Pose>;
 existing:Row;
 summary:string;
 parts?:string[];
 geometry?:{pose:Pose;screen:MarkRegion;crop:Promise<StageComment['crop']|null>};
 isActive:()=>boolean;
 assertEdit:()=>void;
}):Promise<boolean> {
 const {host,existing,summary,parts,geometry,isActive,assertEdit}=params;
 const preparedGeometry=geometry?{pose:geometry.pose,screen:geometry.screen,crop:(await geometry.crop)!}:undefined;
 if(!isActive())return false;
 assertEdit();
 if(host.locked(existing.id))throw new Error(translate('COMMENT_SUBMITTED: submitted evidence is immutable'));
 if(!host.feedback().includes(existing))return false;
 const replacement=await host.codec!.update!(copy(existing),summary,parts,preparedGeometry);
 if(!isActive())return false;
 assertEdit();
 if(host.locked(existing.id))throw new Error(translate('COMMENT_SUBMITTED: submitted evidence is immutable'));
 const all=host.feedback(),index=all.indexOf(existing);
 if(index<0)return false;
 all.splice(index,1,replacement);
 return true;
}

export async function createCodecComment<Row extends CommentRow,Pose extends CommentUiPose>(params:{
 host:Host<Row,Pose>;
 pose:Pose;
 view:StageComment['viewport'];
 screen:MarkRegion;
 prepared:Promise<StageComment['crop']|null>;
 bookmark:unknown;
 summary:string;
 parts?:string[];
 placementMode:string;
 isActive:()=>boolean;
 assertCapture:()=>void;
 currentMode:()=>string|undefined;
}):Promise<boolean> {
 const {host,pose,view,screen,prepared,bookmark,summary,parts,placementMode,isActive,assertCapture,currentMode}=params;
 const pixels=await prepared;
 if(!isActive())return false;
 assertCapture();
 const row=await host.codec!.create(pose,view,screen,pixels!,bookmark,summary,parts);
 if(!isActive())return false;
 assertCapture();
 if(currentMode()!==placementMode)return false;
 host.add(row);
 return true;
}

export function applyAnchorEdit(
 feedback:Feedback,
 editedAnchor:CommentRange,
 summary:string,
):void {
 const context=feedback.context;
 Object.assign(feedback,editedAnchor,{
  summary,
  context:{
   ...(context&&typeof context==='object'&&!Array.isArray(context)?context:{}),
   interval:{frameStart:editedAnchor.frameStart,frameEnd:editedAnchor.frameEnd,inclusive:true},
  },
 });
}
