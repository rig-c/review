import {cleanMotionNumber} from '../src/animation-ops.ts';
import type {AnimationView} from './animation-panel-view.ts';
import {intersectsKey} from './animation-timeline-math.ts';

type LaneView=Pick<AnimationView,'animation'|'at'|'isBusy'|'options'|'runtimeDuration'|'selectedKey'|'selectedKeys'|'readDraftTrackKeys'>;
type SelectedAnimationKey=LaneView['selectedKeys'][number];
interface LaneActions {
 selectedKeysInfo():SelectedAnimationKey[];
 setEditorStatus(text:string,error:boolean):void;
}

/**
 * Box-drag selection (>= 3 px) across `.animation-lanes` / `.animation-key-lane`,
 * while a plain click (< 3 px) on an empty editable `.animation-key-lane` seeks the playhead.
 * Playhead scrub remains on `.animation-ruler-track`.
 */
export function bindLaneBoxSelection(list:HTMLElement,view:LaneView,
 panel:LaneActions,sync:()=>void,effectiveEnd:()=>number,placePlayheads:()=>void){
 let activeBox:{
  pointerId:number;
  startX:number;
  startY:number;
  shiftKey:boolean;
  baseSelection:SelectedAnimationKey[];
  clickedLane:HTMLElement|null;
  clickedRow:HTMLElement|null;
  moved:boolean;
  boxEl:HTMLElement|null;
 }|null=null;

 list.addEventListener('pointerdown',e=>{
  if(!e.isPrimary||e.button!==0||view.isBusy)return;
  const rawTarget=e.target as (Element&{dataset?:DOMStringMap;className?:string})|null;
  const hitInteractive=rawTarget?.closest?.('button,input,select,textarea,[data-animation-ruler],[data-lane-head]');
  if(hitInteractive)return;
  const clickedLane=rawTarget?.closest?.<HTMLElement>('.animation-key-lane')??(rawTarget?.className?.includes('animation-key-lane')?rawTarget as unknown as HTMLElement:null);
  const clickedRow=rawTarget?.closest?.<HTMLElement>('.animation-lane,.animation-readonly-lane')??(clickedLane?.parentElement as HTMLElement|null)??null;
  e.preventDefault();
  if(typeof window!=='undefined'&&typeof window.getSelection==='function'){
   window.getSelection()?.removeAllRanges?.();
  }
  activeBox={
   pointerId:e.pointerId,
   startX:e.clientX,
   startY:e.clientY,
   shiftKey:e.shiftKey,
   baseSelection:e.shiftKey?panel.selectedKeysInfo():[],
   clickedLane,
   clickedRow,
   moved:false,
   boxEl:null,
  };
  list.setPointerCapture?.(e.pointerId);
 });

 list.addEventListener('pointermove',e=>{
  if(!activeBox||activeBox.pointerId!==e.pointerId)return;
  const dist=Math.hypot(e.clientX-activeBox.startX,e.clientY-activeBox.startY);
  if(!activeBox.moved&&dist<3)return;
  activeBox.moved=true;
  e.preventDefault();
  if(typeof window!=='undefined'&&typeof window.getSelection==='function'){
   window.getSelection()?.removeAllRanges?.();
  }
  const listRect=list.getBoundingClientRect();
  const minX=Math.min(activeBox.startX,e.clientX);
  const maxX=Math.max(activeBox.startX,e.clientX);
  const minY=Math.min(activeBox.startY,e.clientY);
  const maxY=Math.max(activeBox.startY,e.clientY);

  if(!activeBox.boxEl){
   const boxEl=document.createElement('div');
   boxEl.className='animation-selection-box';
   boxEl.dataset.selectionBox='';
   list.append(boxEl);
   activeBox.boxEl=boxEl;
  }
  activeBox.boxEl.style.left=`${minX-listRect.left+(list.scrollLeft||0)}px`;
  activeBox.boxEl.style.top=`${minY-listRect.top+(list.scrollTop||0)}px`;
  activeBox.boxEl.style.width=`${maxX-minX}px`;
  activeBox.boxEl.style.height=`${maxY-minY}px`;

  const merged=new Map<string,SelectedAnimationKey>();
  for(const s of activeBox.baseSelection){
   merged.set(`${s.trackIndex}:${s.keyIndex}`,s);
  }
  const skippedReadonly=new Set<string>();
  const allMarks=list.querySelectorAll<HTMLButtonElement>('.animation-key');
  for(const mark of allMarks){
   const r=mark.getBoundingClientRect();
   if(!intersectsKey(r,minX,maxX,minY,maxY))continue;
   if(mark.dataset.editable==='true'&&mark.dataset.sourceTrack!==undefined){
    const tr=Number(mark.dataset.sourceTrack);
    const kIdx=Number(mark.dataset.keyIndex);
    if(!Number.isInteger(tr)||!Number.isInteger(kIdx)||
     String(tr)!==mark.dataset.sourceTrack||String(kIdx)!==mark.dataset.keyIndex||
     !view.readDraftTrackKeys(tr)[kIdx])continue;
    merged.set(`${tr}:${kIdx}`,{
     animation:view.animation,
     trackIndex:tr,
     keyIndex:kIdx,
     pointer:mark.dataset.track??'',
    });
   }else{
    skippedReadonly.add(`${mark.dataset.target??''}.${mark.dataset.timeline??''}`);
   }
  }
  view.selectedKeys=[...merged.values()];
  view.selectedKey=view.selectedKeys.at(-1)??null;
  sync();
  if(skippedReadonly.size>0){
   panel.setEditorStatus(
    `Selected ${view.selectedKeys.length} editable key(s); skipped read-only track(s): ${[...skippedReadonly].join(', ')} (ANIMATION_TRACK_READ_ONLY).`,
    false,
   );
  }else{
   panel.setEditorStatus(
    `Selected ${view.selectedKeys.length} key(s) across ${new Set(view.selectedKeys.map(s=>s.trackIndex)).size} track(s).`,
    false,
   );
  }
 });

 const endBox=(e:PointerEvent)=>{
  if(!activeBox||activeBox.pointerId!==e.pointerId)return;
  const box=activeBox;
  activeBox=null;
  if(list.hasPointerCapture?.(e.pointerId))list.releasePointerCapture(e.pointerId);
  if(box.boxEl)box.boxEl.remove();
  if(!box.moved&&box.clickedLane){
   const rowEditable=box.clickedRow?.dataset.editable==='true';
   const roReason=box.clickedRow?.dataset.readonlyReason;
   if(!rowEditable&&roReason){
    panel.setEditorStatus(roReason,true);
    return;
   }
   if(rowEditable){
    if(!box.shiftKey){
     view.selectedKey=null;
     view.selectedKeys=[];
     sync();
    }
    const rect=box.clickedLane.getBoundingClientRect();
    if(rect.width>0){
     const end=effectiveEnd();
     const ratio=Math.max(0,Math.min(1,(e.clientX-rect.left)/rect.width));
     const rawTime=cleanMotionNumber(ratio*end);
     view.at=rawTime;
     placePlayheads();
     const maxSeek=view.runtimeDuration>0?Math.min(end,view.runtimeDuration):end;
     view.options.seek(cleanMotionNumber(Math.min(maxSeek,rawTime)));
    }
   }
  }
 };
 list.addEventListener('pointerup',endBox);
 list.addEventListener('pointercancel',endBox);
}
