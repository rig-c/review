import type {AnimationInspectionPanel,SelectedAnimationKey} from './animation-inspection.ts';
import type {AnimationView} from './animation-panel-view.ts';
import type {AnimationKeyInspector} from './animation-panel-keys.ts';
import {filterTracks} from '../src/animation-inspection.ts';
import {cleanMotionNumber,type TrackClassification} from '../src/animation-ops.ts';
import {actionButton as button} from './view-controls.ts';
import {formatSeconds} from './format-seconds.ts';
import {buildRulerTicks,intersectsKey,timelinePercent} from './animation-timeline-math.ts';

type View=Pick<AnimationView,'animation'|'at'|'autoSyncPoseModeFromProperty'|'builder'|'channel'|'inspection'|'isBusy'|'options'|'readDraftTrackKeys'|'renderChannels'|'runtimeDuration'|'selectedKey'|'selectedKeys'|'source'|'track'|'zoom'>;
type Actions=Pick<AnimationInspectionPanel,'value'|'gateInfo'|'tracksInfo'|'isKeySelected'|'show'|'insertKey'|'toggleKeySelection'|'setEditorStatus'|'selectedKeysInfo'|'moveSelection'|'applyOp'>;

export class AnimationTimeline {
 constructor(private readonly panel:Actions,private readonly view:View,
  private readonly pane:HTMLElement,private readonly keys:AnimationKeyInspector){}

 private playheadNodes:ArrayLike<HTMLElement>|null=null; private readonly playheadTranslate=new WeakMap<HTMLElement,string>();
 private suppressNextKeyClick=false;
 private lastDockClientHeight=0;
 private lastLanesHeight=186;
 private draggingKey:{
  pointerId:number;
  trackIndex:number;
  keyIndex:number;
  startX:number;
  moved:boolean;
  wasAlreadyInMulti:boolean;
  undoGroupId:number;
  laneEl:HTMLElement;
  markEl:HTMLButtonElement;
  end:number;
 }|null=null;

 cancelDrag(){
  this.draggingKey=null;
  this.suppressNextKeyClick=false;
 }

 syncDockHeight(fromResize=false){
  const lanes=this.view.options.host.querySelector<HTMLElement>('.animation-lanes');
  if(!lanes)return;
  if(typeof this.view.options.host.closest!=='function'){
   lanes.style.height=`${this.lastLanesHeight}px`;
   lanes.style.maxHeight=`${this.lastLanesHeight}px`;
   return;
  }
  const panel=this.view.options.host.closest<HTMLElement>('[data-inspector-panel]')??this.view.options.host.closest<HTMLElement>('.inspector');
  if(!panel||panel.clientHeight<=0){
   lanes.style.height=`${this.lastLanesHeight}px`;
   lanes.style.maxHeight=`${this.lastLanesHeight}px`;
   return;
  }
  if(fromResize||panel.clientHeight!==this.lastDockClientHeight){
   this.lastDockClientHeight=panel.clientHeight;
   const overhead=panel.hasAttribute('data-inspector-panel')?129:159;
   this.lastLanesHeight=Math.max(104,Math.floor(panel.clientHeight-overhead));
  }
  lanes.style.height=`${this.lastLanesHeight}px`;
  lanes.style.maxHeight=`${this.lastLanesHeight}px`;
 }

 private effectiveEnd():number{
  return Math.max(
   this.view.runtimeDuration,
   ...(this.view.inspection?.tracks??[]).map(t=>t.keys.at(-1)?.time??0),
   Number.MIN_VALUE,
  );
 }

 private syncRulerInPlace(end:number){
  const cleanEnd=formatSeconds(end);
  const axis=this.view.options.host.querySelector<HTMLElement>('.animation-axis');
  if(axis)axis.textContent=`0 s → ${cleanEnd} s`;
  const rulerTrack=this.view.options.host.querySelector<HTMLElement>('[data-animation-ruler-track]');
  if(!rulerTrack)return;
  for(const oldTick of [...rulerTrack.querySelectorAll('.animation-ruler-tick')])oldTick.remove();
  const playhead=rulerTrack.querySelector('[data-playhead]');
  for(const tickTime of buildRulerTicks(end,this.view.zoom)){
   const tick=document.createElement('span');
   tick.className='animation-ruler-tick';
   tick.dataset.rulerTick=formatSeconds(tickTime);
   tick.style.left=`${timelinePercent(tickTime,end)}%`;
   tick.textContent=`${formatSeconds(tickTime)} s`;
   rulerTrack.append(tick);
  }
  if(playhead)rulerTrack.append(playhead);
 }

 syncTimelineKeysInPlace(){
  if(!this.view.inspection)return;
  const end=this.effectiveEnd();
  this.syncRulerInPlace(end);
  const marks=this.view.options.host.querySelectorAll<HTMLButtonElement>('.animation-key');
  for(const mark of marks){
   const ptr=mark.dataset.track;
   const track=ptr?this.view.inspection.tracks.find(t=>t.pointer===ptr):undefined;
   const kIdx=Number(mark.dataset.keyIndex);
   const srcTrack=mark.dataset.sourceTrack!==undefined?Number(mark.dataset.sourceTrack):undefined;
   const isEditable=mark.dataset.editable==='true';
   const isSelected=isEditable&&srcTrack!==undefined&&this.panel.isKeySelected(srcTrack,kIdx);
   mark.classList.toggle('selected',isSelected);
   mark.setAttribute('aria-pressed',String(isSelected));
   if(track&&track.keys[kIdx]){
    const key=track.keys[kIdx]!;
    const cleanT=formatSeconds(key.time);
    mark.dataset.keyTime=cleanT;
    mark.style.left=`${timelinePercent(key.time,end)}%`;
    mark.title=`${track.target} · ${track.name} · key ${kIdx} · ${cleanT} s${isEditable?' (drag to retime)':' (read-only)'}`;
    mark.setAttribute('aria-label',mark.title);
   }
  }
  this.placePlayheads();
 }

 renderTimeline(){
  const pane=this.pane;
  const prevLanes=pane.querySelector<HTMLElement>('.animation-lanes');
  const prevScrollTop=prevLanes?.scrollTop??0;
  const prevScrollLeft=prevLanes?.scrollLeft??0;
  pane.replaceChildren();
  if(!this.view.inspection)return;
  this.keys.render(pane);

  const gate=this.panel.gateInfo();
  const clss=this.panel.tracksInfo();
  const clsByBoneProp=new Map<string,TrackClassification>();
  for(const c of clss){
   if(c.targetKind==='bone')clsByBoneProp.set(`${c.target}\0${c.property}`,c);
  }

  const tracks=filterTracks(this.view.inspection,this.panel.value());
  const end=this.effectiveEnd();
  const cleanEnd=formatSeconds(end);
  const rowWidth=this.view.zoom>1?`calc(190px + (100% - 190px) * ${this.view.zoom})`:'100%';

  const list=document.createElement('div');
  list.className='animation-lanes';
  list.dataset.animationLanes='';
  pane.append(list);
  this.bindLaneBoxSelection(list);

  // Sticky top time ruler with ticks and scrub support
  const ruler=document.createElement('div');
  ruler.className='animation-ruler';
  ruler.dataset.animationRuler='';
  ruler.style.width=rowWidth;
  const rulerCorner=document.createElement('div');
  rulerCorner.className='animation-ruler-corner';
  const axis=document.createElement('div');
  axis.className='animation-axis';
  axis.textContent=`0 s → ${cleanEnd} s`;
  rulerCorner.append(axis);

  const rulerTrack=document.createElement('div');
  rulerTrack.className='animation-ruler-track';
  rulerTrack.dataset.animationRulerTrack='';
  for(const tickTime of buildRulerTicks(end,this.view.zoom)){
   const tick=document.createElement('span');
   tick.className='animation-ruler-tick';
   tick.dataset.rulerTick=formatSeconds(tickTime);
   tick.style.left=`${timelinePercent(tickTime,end)}%`;
   tick.textContent=`${formatSeconds(tickTime)} s`;
   rulerTrack.append(tick);
  }
  const rulerPlayhead=document.createElement('span');
  rulerPlayhead.className='animation-playhead';
  rulerPlayhead.dataset.playhead='';
  rulerTrack.append(rulerPlayhead);
  this.bindRulerScrub(rulerTrack);
  ruler.append(rulerCorner,rulerTrack);
  list.append(ruler);

  const matchedSourceIndices=new Set<number>();

  for(const kind of ['bone','slot'] as const){
   for(const track of tracks.filter(t=>t.kind===kind)){
    const trackPointer=track.pointer;
    const cls=kind==='bone'?clsByBoneProp.get(`${track.target}\0${track.name}`):clss.find(c=>c.targetKind==='slot'&&c.target===track.target&&c.property===track.name);
    if(cls)matchedSourceIndices.add(cls.trackIndex);
    const isEditable=gate.editable&&!!cls?.editable;
    const readonlyReason=!gate.editable
     ?`${gate.code}: ${gate.reason}`
     :cls&&!cls.editable
     ?`ANIMATION_TRACK_READ_ONLY: ${cls.reason}`
     :kind==='slot'
     ?`ANIMATION_TRACK_READ_ONLY: slot track "${track.target}.${track.name}" is read-only in v1`
     :`ANIMATION_TRACK_READ_ONLY: bone track "${track.target}.${track.name}" is not an editable source track in ${this.view.source?.path??'animations_from'}`;

    const row=document.createElement('div');
    row.className='animation-lane';
    row.style.width=rowWidth;
    row.dataset.track=trackPointer;
    row.dataset.editable=String(isEditable);
    if(cls!==undefined)row.dataset.sourceTrack=String(cls.trackIndex);
    if(!isEditable)row.dataset.readonlyReason=readonlyReason;

    const head=document.createElement('div');
    head.className='animation-lane-head';
    head.dataset.laneHead='';

    const label=button(`${track.target} · ${track.name}`,()=>{
     const liveTrack=this.view.inspection?.tracks.find(t=>t.pointer===trackPointer)??track;
     this.view.track=liveTrack;this.view.channel=0;this.view.autoSyncPoseModeFromProperty(track.name);this.view.renderChannels();this.panel.show('curve');
    });
    label.className='animation-lane-label';
    label.title=`${track.target} · ${track.name}`;
    head.append(label);

    if(isEditable&&cls){
     const addKeyBtn=button('+ Key',()=>{
      this.panel.insertKey(cls.trackIndex,this.view.at);
     });
     addKeyBtn.className='animation-lane-add';
     addKeyBtn.dataset.addKeyTrack=String(cls.trackIndex);
     addKeyBtn.title=`Insert key on ${track.target} · ${track.name} at playhead (${formatSeconds(this.view.at)} s)`;
     head.append(addKeyBtn);
    }
    row.append(head);

    const marks=document.createElement('div');
    marks.className='animation-key-lane';
    marks.dataset.track=trackPointer;
    if(!isEditable){
     marks.onclick=e=>{if(e.target===marks)this.panel.setEditorStatus(readonlyReason,true);};
    }
    if(!isEditable&&track.keys.length===0){
     const badge=document.createElement('span');
     badge.className='animation-readonly-badge';
     badge.dataset.readonlyBadge='';
     badge.textContent=readonlyReason;
     badge.title=readonlyReason;
     marks.append(badge);
    }
    row.append(marks);

    track.keys.forEach((key,index)=>{
     const cleanT=formatSeconds(key.time);
     const mark=button('◆',e=>{
      if(this.suppressNextKeyClick||(isEditable&&cls&&(e?.detail??0)>0)){
       this.suppressNextKeyClick=false;
       return;
      }
      const liveTrack=this.view.inspection?.tracks.find(t=>t.pointer===trackPointer)??track;
      const liveIdx=Number(mark.dataset.keyIndex??index);
      const liveKey=liveTrack.keys[liveIdx]??key;
      this.view.track=liveTrack;this.view.channel=0;this.view.renderChannels();
      if(isEditable&&cls){
       if(e?.shiftKey){
        this.panel.toggleKeySelection(cls.trackIndex,liveIdx,trackPointer);
       }else{
        const sel={animation:this.view.animation,trackIndex:cls.trackIndex,keyIndex:liveIdx,pointer:trackPointer};
        this.view.selectedKey=sel;
        this.view.selectedKeys=[sel];
        this.view.autoSyncPoseModeFromProperty(cls.property);
        this.syncTimelineKeysInPlace();
        this.keys.sync();
       }
      }else{
       this.panel.setEditorStatus(readonlyReason,true);
      }
      if(liveKey.time>=0&&liveKey.time<=this.view.runtimeDuration){
       this.view.options.seek(liveKey.time);
      }
     });
     mark.className='animation-key';
     const isSelected=isEditable&&cls!==undefined&&this.panel.isKeySelected(cls.trackIndex,index);
     if(isSelected)mark.classList.add('selected');
     mark.setAttribute('aria-pressed',String(isSelected));
     Object.assign(mark.dataset,{
      track:trackPointer,
      targetKind:kind,
      target:track.target,
      timeline:track.name,
      keyIndex:String(index),
      keyTime:cleanT,
      editable:String(isEditable),
      ...(cls!==undefined?{sourceTrack:String(cls.trackIndex)}:{}),
     });
     mark.style.left=`${timelinePercent(key.time,end)}%`;
     mark.title=`${track.target} · ${track.name} · key ${index} · ${cleanT} s${isEditable?' (drag to retime)':' (read-only)'}`;
     mark.setAttribute('aria-label',mark.title);

     if(isEditable&&cls){
      this.bindKeyDrag(mark,marks,cls.trackIndex,index,trackPointer);
     }
     marks.append(mark);
    });

    const line=document.createElement('span');
    line.className='animation-playhead';
    line.dataset.playhead='';
    marks.append(line);
    if(gate.editable&&!isEditable&&track.keys.length>0){
     row.classList.add('has-readonly-note');
     const badge=document.createElement('div');
     badge.className='animation-readonly-badge animation-readonly-subrow';
     badge.dataset.readonlyBadge='';
     badge.textContent=readonlyReason;
     badge.title=readonlyReason;
     row.append(badge);
    }
    list.append(row);
   }
  }

  // Render any additional read-only source tracks from animations_from (e.g. physics, group, path, slider, bone.inherit)
  const selectedTarget=this.panel.value();
  const extraReadonly=clss.filter(c=>{
   if(matchedSourceIndices.has(c.trackIndex))return false;
   if(!selectedTarget)return true;
   if(selectedTarget.kind==='bone'&&c.targetKind==='bone'&&c.target===selectedTarget.name)return true;
   if(selectedTarget.kind==='slot'&&c.targetKind==='slot'&&c.target===selectedTarget.name)return true;
   return false;
  });
  for(const c of extraReadonly){
   const reason=gate.editable?`ANIMATION_TRACK_READ_ONLY: ${c.reason}`:`${gate.code}: ${gate.reason}`;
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
   const badge=document.createElement('span');
   badge.className='animation-readonly-badge';
   badge.dataset.readonlyBadge='';
   badge.textContent=reason;
   badge.title=reason;
   const line=document.createElement('span');
   line.className='animation-playhead';
   line.dataset.playhead='';
   trackArea.append(badge,line);

   row.append(head,trackArea);
   list.append(row);
  }

  if(!tracks.length&&!extraReadonly.length){
   const empty=document.createElement('p');
   empty.textContent='No stored tracks for this selection.';
   list.append(empty);
  }
  this.syncDockHeight(false);
  this.placePlayheads();
  if(prevScrollTop>0)list.scrollTop=prevScrollTop;
  if(prevScrollLeft>0)list.scrollLeft=prevScrollLeft;
 }

 /**
  * Box-drag selection (>= 3 px) across `.animation-lanes` / `.animation-key-lane`,
  * while a plain click (< 3 px) on an empty editable `.animation-key-lane` seeks the playhead.
  * Playhead scrub remains on `.animation-ruler-track`.
  */
 private bindLaneBoxSelection(list:HTMLElement){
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
   if(!e.isPrimary||e.button!==0||this.view.isBusy)return;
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
    baseSelection:e.shiftKey?this.panel.selectedKeysInfo():[],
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
     merged.set(`${tr}:${kIdx}`,{
      animation:this.view.animation,
      trackIndex:tr,
      keyIndex:kIdx,
      pointer:mark.dataset.track??'',
     });
    }else{
     skippedReadonly.add(`${mark.dataset.target??''}.${mark.dataset.timeline??''}`);
    }
   }
   this.view.selectedKeys=[...merged.values()];
   this.view.selectedKey=this.view.selectedKeys.at(-1)??null;
   this.syncTimelineKeysInPlace();
   this.keys.sync();
   if(skippedReadonly.size>0){
    this.panel.setEditorStatus(
     `Selected ${this.view.selectedKeys.length} editable key(s); skipped read-only track(s): ${[...skippedReadonly].join(', ')} (ANIMATION_TRACK_READ_ONLY).`,
     false,
    );
   }else{
    this.panel.setEditorStatus(
     `Selected ${this.view.selectedKeys.length} key(s) across ${new Set(this.view.selectedKeys.map(s=>s.trackIndex)).size} track(s).`,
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
     this.panel.setEditorStatus(roReason,true);
     return;
    }
    if(rowEditable){
     if(!box.shiftKey){
      this.view.selectedKey=null;
      this.view.selectedKeys=[];
      this.syncTimelineKeysInPlace();
      this.keys.sync();
     }
     const rect=box.clickedLane.getBoundingClientRect();
     if(rect.width>0){
      const end=this.effectiveEnd();
      const ratio=Math.max(0,Math.min(1,(e.clientX-rect.left)/rect.width));
      const rawTime=cleanMotionNumber(ratio*end);
      this.view.at=rawTime;
      this.placePlayheads();
      const maxSeek=this.view.runtimeDuration>0?Math.min(end,this.view.runtimeDuration):end;
      this.view.options.seek(cleanMotionNumber(Math.min(maxSeek,rawTime)));
     }
    }
   }
  };
  list.addEventListener('pointerup',endBox);
  list.addEventListener('pointercancel',endBox);
 }

 private bindRulerScrub(rulerTrack:HTMLElement){
  let scrubbingId:number|null=null;
  const scrubAt=(clientX:number)=>{
   const rect=rulerTrack.getBoundingClientRect();
   if(rect.width<=0)return;
   const end=this.effectiveEnd();
   const ratio=Math.max(0,Math.min(1,(clientX-rect.left)/rect.width));
   const rawTime=cleanMotionNumber(ratio*end);
   this.view.at=rawTime;
   this.placePlayheads();
   const maxSeek=this.view.runtimeDuration>0?Math.min(end,this.view.runtimeDuration):end;
   const target=cleanMotionNumber(Math.min(maxSeek,rawTime));
   this.view.options.seek(target);
  };
  rulerTrack.addEventListener('pointerdown',e=>{
   if(!e.isPrimary||e.button!==0)return;
   e.preventDefault();
   e.stopPropagation();
   scrubbingId=e.pointerId;
   rulerTrack.setPointerCapture?.(e.pointerId);
   scrubAt(e.clientX);
  });
  rulerTrack.addEventListener('pointermove',e=>{
   if(scrubbingId!==e.pointerId)return;
   scrubAt(e.clientX);
  });
  const endScrub=(e:PointerEvent)=>{
   if(scrubbingId!==e.pointerId)return;
   scrubbingId=null;
   if(rulerTrack.hasPointerCapture?.(e.pointerId))rulerTrack.releasePointerCapture(e.pointerId);
  };
  rulerTrack.addEventListener('pointerup',endScrub);
  rulerTrack.addEventListener('pointercancel',endScrub);
 }

 private bindKeyDrag(
  mark:HTMLButtonElement,
  laneEl:HTMLElement,
  trackIndex:number,
  keyIndex:number,
  trackPointer:string,
 ){
  mark.addEventListener('pointerdown',e=>{
   if(!e.isPrimary||e.button!==0||this.view.isBusy)return;
   e.preventDefault();
   e.stopPropagation();
   this.suppressNextKeyClick=true;
   // Immediately select the key in place on pointerdown without rebuilding the DOM,
   // so pressing and dragging an unselected key works in a single gesture with zero layout shift.
   const liveTrack=this.view.inspection?.tracks.find(t=>t.pointer===trackPointer)??null;
   const liveIdx=Number(mark.dataset.keyIndex??keyIndex);
   if(liveTrack)this.view.track=liveTrack;
   this.view.channel=0;
   if(e.shiftKey){
    this.panel.toggleKeySelection(trackIndex,liveIdx,trackPointer);
    this.view.renderChannels();
    return;
   }
   const alreadyInMulti=this.view.selectedKeys.length>1&&this.panel.isKeySelected(trackIndex,liveIdx);
   const sel={animation:this.view.animation,trackIndex,keyIndex:liveIdx,pointer:trackPointer};
   this.view.selectedKey=sel;
   if(!alreadyInMulti){
    this.view.selectedKeys=[sel];
   }
   this.view.autoSyncPoseModeFromProperty(liveTrack?.name);
   this.syncTimelineKeysInPlace();
   this.keys.sync();
   this.view.renderChannels();
   const k=liveTrack?.keys[liveIdx];
   if(k&&k.time>=0&&k.time<=this.view.runtimeDuration){
    this.view.options.seek(k.time);
   }
   this.draggingKey={
    pointerId:e.pointerId,
    trackIndex,
    keyIndex:liveIdx,
    startX:e.clientX,
    moved:false,
    wasAlreadyInMulti:alreadyInMulti,
    undoGroupId:this.view.builder?this.view.builder.beginUndoGroup():1,
    laneEl,
    markEl:mark,
    end:this.effectiveEnd(),
   };
   mark.setPointerCapture?.(e.pointerId);
  });

  mark.addEventListener('pointermove',e=>{
   const drag=this.draggingKey;
   if(!drag||drag.pointerId!==e.pointerId)return;
   if(!drag.moved&&Math.abs(e.clientX-drag.startX)<1)return;
   drag.moved=true;
   this.view.selectedKey={animation:this.view.animation,trackIndex:drag.trackIndex,keyIndex:drag.keyIndex,pointer:trackPointer};
   const rect=drag.laneEl.getBoundingClientRect();
   if(rect.width<=0)return;
   const ratio=Math.max(0,(e.clientX-rect.left)/rect.width);
   const rawTime=Math.round(ratio*drag.end*10000)/10000;
   if(this.view.selectedKeys.length>1&&this.panel.isKeySelected(drag.trackIndex,drag.keyIndex)){
    const anchorKey=this.view.readDraftTrackKeys(drag.trackIndex)[drag.keyIndex];
    if(!anchorKey)return;
    const delta=cleanMotionNumber(rawTime-anchorKey.t);
    if(Math.abs(delta)<1e-6)return;
    const runMove=()=>
     this.panel.moveSelection(
      this.view.selectedKeys.map(s=>({track:s.trackIndex,key:s.keyIndex})),
      delta,
     );
    const res=this.view.builder?this.view.builder.withUndoGroup(drag.undoGroupId,runMove):runMove();
    if(res.ok&&rawTime>=0&&rawTime<=this.view.runtimeDuration){
     this.view.options.seek(rawTime);
    }
    return;
   }
   const res=this.panel.applyOp(
    {op:'set_key_time',animation:this.view.animation,track:drag.trackIndex,key:drag.keyIndex,time:rawTime},
    {skipTimelineDomRebuild:true},
   );
   if(res.ok&&rawTime>=0&&rawTime<=this.view.runtimeDuration){
    this.view.options.seek(rawTime);
   }
  });

  const finishDrag=(e:PointerEvent)=>{
   const drag=this.draggingKey;
   if(!drag||drag.pointerId!==e.pointerId){
    if(mark.hasPointerCapture?.(e.pointerId))mark.releasePointerCapture(e.pointerId);
    if(e.type==="pointercancel")this.suppressNextKeyClick=false;
    return;
   }
   this.draggingKey=null;
   if(mark.hasPointerCapture?.(e.pointerId))mark.releasePointerCapture(e.pointerId);
   if(!drag.moved&&drag.wasAlreadyInMulti&&this.view.selectedKey){
    this.view.selectedKeys=[this.view.selectedKey];
    this.syncTimelineKeysInPlace();
    this.keys.sync();
   }
   e.preventDefault();
   if(e.type==="pointercancel")this.suppressNextKeyClick=false;
  };
  mark.addEventListener('pointerup',finishDrag);
  mark.addEventListener('pointercancel',finishDrag);
 }

 placePlayheads(){
  // #356: a translate in the lane's container units (each playhead parent is an inline-size container), snapped to
  // the device pixel the way a left offset is: moving it needs no layout, where a left change relaid every lane.
  const end=this.effectiveEnd(),at=timelinePercent(this.view.at,end),step=1/(globalThis.devicePixelRatio||1),host=this.view.options.host;
  const translate=`round(${at}cqw,${step}px)`;
  // #356: a live collection of the playheads (one query for the panel's life) instead of a subtree query per call.
  const nodes=typeof host.getElementsByClassName==='function'?(this.playheadNodes??=host.getElementsByClassName('animation-playhead') as unknown as ArrayLike<HTMLElement>):host.querySelectorAll<HTMLElement>('[data-playhead]');
  for(let i=0;i<nodes.length;i++){const n=nodes[i]!;if(this.playheadTranslate.get(n)!==translate){this.playheadTranslate.set(n,translate);n.style.translate=translate;}}
 }
}
