import type {TrackClassification} from '../src/animation-ops-gate.ts';

function timelinePlayhead(){
 const line=document.createElement('span');
 line.className='animation-playhead';
 line.dataset.playhead='';
 return line;
}

function readonlyBadge(tag:'div'|'span',className:string,reason:string){
 const badge=document.createElement(tag);
 badge.className=className;
 badge.dataset.readonlyBadge='';
 badge.textContent=reason;
 badge.title=reason;
 return badge;
}

export function createTimelineLane({
 trackPointer,rowWidth,isEditable,sourceTrack,readonlyReason,hasKeys,onReadonlyClick,
}:{
 trackPointer:string;rowWidth:string;isEditable:boolean;sourceTrack:number|undefined;
 readonlyReason:string;hasKeys:boolean;onReadonlyClick:()=>void;
}){
 const row=document.createElement('div');
 row.className='animation-lane';
 row.style.width=rowWidth;
 row.dataset.track=trackPointer;
 row.dataset.editable=String(isEditable);
 if(sourceTrack!==undefined)row.dataset.sourceTrack=String(sourceTrack);
 if(!isEditable)row.dataset.readonlyReason=readonlyReason;

 const head=document.createElement('div');
 head.className='animation-lane-head';
 head.dataset.laneHead='';

 const marks=document.createElement('div');
 marks.className='animation-key-lane';
 marks.dataset.track=trackPointer;
 if(!isEditable){
  marks.onclick=e=>{if(e.target===marks)onReadonlyClick();};
  if(!hasKeys)marks.append(readonlyBadge('span','animation-readonly-badge',readonlyReason));
 }
 row.append(head,marks);
 return {row,head,marks};
}

export function finishTimelineLane(row:HTMLElement,marks:HTMLElement,showReadonlyNote:boolean,reason:string){
 marks.append(timelinePlayhead());
 if(showReadonlyNote){
  row.classList.add('has-readonly-note');
  row.append(readonlyBadge('div','animation-readonly-badge animation-readonly-subrow',reason));
 }
}

export function createSourceOnlyTimelineLane(c:TrackClassification,reason:string,rowWidth:string){
 const row=document.createElement('div');
 row.className='animation-readonly-lane';
 row.style.width=rowWidth;
 row.dataset.sourceTrack=String(c.trackIndex);
 row.dataset.targetKind=c.targetKind;
 row.dataset.target=c.target;
 row.dataset.property=c.property;
 row.dataset.editable='false';
 row.dataset.readonlyReason=reason;

 const head=document.createElement('div');
 head.className='animation-lane-head';
 head.dataset.laneHead='';
 const lbl=document.createElement('span');
 lbl.className='animation-lane-label';
 lbl.textContent=`${c.targetKind}:${c.target} · ${c.property}`;
 lbl.title=lbl.textContent;
 head.append(lbl);

 const trackArea=document.createElement('div');
 trackArea.className='animation-key-lane readonly-lane-track';
 trackArea.append(readonlyBadge('span','animation-readonly-badge',reason),timelinePlayhead());

 row.append(head,trackArea);
 return row;
}
