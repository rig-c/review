import type {Feedback} from '../src/session.ts';
import {applyDomI18n,t} from './i18n.ts';

export interface RigAnchor {
 lastFrame:(animation:string|null)=>number|null;
 targetNames:(kind:Feedback['target']['kind'])=>readonly string[]|null;
 selectedTarget:()=>Feedback['target']|null;
}
export type CommentRange={frameStart:number;frameEnd:number};
type RigTargetFields=Pick<Feedback,'target'|'category'>;

// The frame, target and category fields from Structured feedback, in the composer layout.
const commentRangeMarkup=`<div class="stage-comment-anchor-row">
  <div class="label">Frame range · inclusive</div>
  <div class="frame-range">
   <label>Start<input id="feedback-start" type="number" min="0" step="1" inputmode="numeric"></label>
   <label>End<input id="feedback-end" type="number" min="0" step="1" inputmode="numeric"></label>
  </div>
 </div>
 <small id="feedback-range-hint" hidden></small>`;
const rigAnchorMarkup=`<div class="stage-comment-anchor-row">
  <label for="feedback-target-kind" class="label space-top">Target type</label>
  <select id="feedback-target-kind"><option value="rig">Entire rig</option><option value="bone">Bone</option><option value="slot">Slot</option></select>
  <label for="feedback-target-name" class="label space-top">Target name</label>
  <input id="feedback-target-name" type="text" list="feedback-target-names" autocomplete="off" placeholder="Actual bone or slot name">
  <datalist id="feedback-target-names"></datalist>
 </div>
 <div class="stage-comment-anchor-row">
  <label for="feedback-category" class="label space-top">Category</label>
  <select id="feedback-category"><option value="defect">Defect</option><option value="quality">Quality</option></select>
 </div>`;

export function mountCommentAnchor(
 hint:HTMLElement,pin:number,last:number|null,existing:Feedback|undefined,readOnly:boolean,draftChanged?:()=>void,
 rig?:{anchor:RigAnchor;fallback:Feedback['target']}
) {
 const box=document.createElement('div');
 box.className='stage-comment-anchor';
 box.innerHTML=commentRangeMarkup+(rig?rigAnchorMarkup:'');
 const start=box.querySelector<HTMLInputElement>('#feedback-start')!;
 const end=box.querySelector<HTMLInputElement>('#feedback-end')!;
 const bounds=box.querySelector<HTMLElement>('#feedback-range-hint')!;
 start.value=String(existing?.frameStart??pin);start.max=String(pin);
 end.value=String(existing?.frameEnd??pin);end.min=String(pin);
 if(last!==null)end.max=String(last);
 const targetFields=rig?bindRigTargetFields(box,rig.anchor,rig.fallback,existing,readOnly):null;
 const syncBounds=()=>{
  bounds.hidden=!(start.valueAsNumber<0||last!==null&&end.valueAsNumber>last);
  bounds.textContent=bounds.hidden?'':last===null?t('Bounds unknown · enter an inclusive integer frame range. FPS is not inferred.')
   :last<0?t('No frames overlap the explicit clock and selected clip.')
   :t('F0–F{0} for the explicit clock and current clip · inclusive').replace('{0}',String(last));
 };
 box.oninput=()=>{syncBounds();draftChanged?.();};
 const setBusy=(busy:boolean)=>{start.disabled=end.disabled=busy||readOnly;targetFields?.setBusy(busy);};
 setBusy(false);
 hint.before(box);
 const localize=()=>{applyDomI18n(box);syncBounds();};
 localize();
 return {
  localize,setBusy,
  read():CommentRange&Partial<RigTargetFields>{
   const frameStart=start.valueAsNumber,frameEnd=end.valueAsNumber;
   if(!Number.isSafeInteger(frameStart)||!Number.isSafeInteger(frameEnd)||frameStart<0||frameEnd<frameStart)
    throw new Error('Enter nonnegative integer start and end frames, with the end at or after the start.');
   if(frameStart>pin||frameEnd<pin)throw new Error('COMMENT_CONTEXT_MISMATCH: frame, time or animation differs');
   if(last!==null&&frameEnd>last)
    throw new Error(t('feedback.frameEnd: {0} beyond clip last frame {1}').replace('{0}',String(frameEnd)).replace('{1}',String(last)));
   return {frameStart,frameEnd,...targetFields?.read()};
  }
 };
}

function bindRigTargetFields(box:HTMLElement,anchor:RigAnchor,fallback:Feedback['target'],existing:Feedback|undefined,readOnly:boolean) {
 const kind=box.querySelector<HTMLSelectElement>('#feedback-target-kind')!;
 const name=box.querySelector<HTMLInputElement>('#feedback-target-name')!;
 const names=box.querySelector<HTMLDataListElement>('#feedback-target-names')!;
 const category=box.querySelector<HTMLSelectElement>('#feedback-category')!;
 const selection=existing?existing.target:anchor.selectedTarget();
 const target=selection&&(existing||anchor.targetNames(selection.kind)?.includes(selection.name))?selection:fallback;
 kind.value=target.kind;name.value=target.name;category.value=existing?.category??'defect';
 const targetNames=()=>kind.value?anchor.targetNames(kind.value as Feedback['target']['kind']):null;
 const syncTargets=()=>{
  const options=(targetNames()??[]).map(value=>{
   const option=document.createElement('option');
   option.value=value;
   return option;
  });
  names.replaceChildren(...options);
  name.readOnly=readOnly||kind.value==='rig';
 };
 kind.onchange=()=>{
  syncTargets();
  name.value=kind.value==='rig'?targetNames()?.[0]??'':'';
 };
 syncTargets();
 return {
  setBusy:(busy:boolean)=>{kind.disabled=name.disabled=category.disabled=busy||readOnly;},
  read():RigTargetFields{
   const targetKind=kind.value;
   const classification=category.value;
   if((targetKind!=='rig'&&targetKind!=='bone'&&targetKind!=='slot')||(classification!=='defect'&&classification!=='quality'))
    throw new Error('Select a target type and defect or quality category.');
   if(!name.value.trim())throw new Error('Enter the actual target name and a one-line summary of up to 1,000 characters.');
   if(!targetNames()?.includes(name.value))throw new Error('feedback.target.name: not in inspected model/package');
   return {target:{kind:targetKind,name:name.value},category:classification};
  }
 };
}
