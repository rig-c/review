import type {AnimationInspectionPanel} from './animation-inspection.ts';
import type {AnimationView} from './animation-panel-view.ts';
import type {AnimationTimeline} from './animation-panel-timeline.ts';
import type {AnimationKeyInspector} from './animation-panel-keys.ts';
import {CHANNELS,channelSegments,evaluateBoneLocals,evaluateStoredChannel,filterTracks,type InspectionTrack} from '../src/animation-inspection.ts';
import {cleanMotionNumber,type TrackClassification} from '../src/animation-ops.ts';
import {setSourceText} from './i18n.ts';
import {formatSeconds} from './format-seconds.ts';
import {curveBounds,curvePoint,curveValue,fullSegmentCubic,mergeEasings,numeric} from './animation-timeline-math.ts';
import {isMotionNumber} from '../src/animation-ops-curves.ts';
import {CurvePlot} from './animation-panel-curves-plot.ts';

type View=Pick<AnimationView,'animation'|'at'|'builder'|'channel'|'draftDocument'|'inspection'|'isBusy'|'options'|'readDraftTrackKeys'|'runtimeDuration'|'selectedKey'|'selectedKeys'|'source'|'track'>;
type Actions=Pick<AnimationInspectionPanel,'value'|'tracksInfo'|'gateInfo'|'setEditorStatus'|'setKeyCurve'|'setKeyEase'>;

export class AnimationCurves {
 constructor(private readonly panel:Actions,private readonly view:View,
  private readonly timeline:AnimationTimeline,private readonly keys:AnimationKeyInspector) {
  const options=view.options,{host}=options;
  this.channelSelect=host.querySelector('[data-curve-channel]')!;
  this.segmentSelect=host.querySelector('[data-curve-segment]')!;
  this.easeSelect=host.querySelector('[data-curve-ease]')!;
  this.curveReadonly=host.querySelector('[data-curve-readonly]')!;
  this.curvePlot=host.querySelector('[data-curve-plot]')!;
  this.plot=new CurvePlot(this.curvePlot,e=>this.onCurveHandlePointerDown(e,e.currentTarget as SVGElement));
  this.readout=host.querySelector('[data-curve-readout]')!;
  host.querySelector<HTMLButtonElement>('[data-curve-seek]')!.onclick=()=>{const value=host.querySelector<HTMLInputElement>('[data-curve-time]')!.value.trim();options.seek(value?Number(value):NaN);};
  this.channelSelect.onchange=()=>{this.cancelDrag();this.unavailableChannel='';const [pointer,c]=JSON.parse(this.channelSelect.value) as [string,number];this.view.track=this.view.inspection?.tracks.find(t=>t.pointer===pointer)??null;this.view.channel=c;this.renderCurve();this.update(this.view.at,this.view.runtimeDuration);};
  this.segmentSelect.onchange=()=>{
   this.cancelDrag();
   this.curveSegment=Math.max(0,Number(this.segmentSelect.value)||0);
   const cls=this.resolveTrackClassification(this.view.track);
   if(this.panel.gateInfo().editable&&cls?.editable&&this.view.track){
    this.selectSegment(cls.trackIndex,this.view.track.pointer);
   }
   this.renderCurve();
  };
  this.easeSelect.onchange=()=>{this.applyCurveModeChange(this.easeSelect.value);};
  this.bindCurveHandleDrag();
 }

 private unavailableChannel='';
 private readonly plot:CurvePlot;
 private channelSelect:HTMLSelectElement;
 private segmentSelect:HTMLSelectElement;
 private easeSelect:HTMLSelectElement;
 private curveReadonly:HTMLElement;
 private curvePlot:SVGSVGElement;
 private curveSegment=0;
 private readout:HTMLOutputElement;
 /** #356: nodes update() writes every played frame, found once (the curve time input is static template). */
 private curveTimeInput:HTMLInputElement|null=null;
 private draggingCurveHandle:{
  pointerId:number;
  trackIndex:number;
  segmentIndex:number;
  handleIndex:1|2;
  channel:number;
  undoGroupId:number;
  low:number;
  high:number;
  span:number;
  end:number;
 }|null=null;

 cancelDrag(){
  const drag=this.draggingCurveHandle;
  this.draggingCurveHandle=null;
  if(drag&&this.curvePlot.hasPointerCapture?.(drag.pointerId))this.curvePlot.releasePointerCapture(drag.pointerId);
 }

 clearChannel(){
  this.unavailableChannel='';
  this.channelSelect.replaceChildren();
 }

 renderChannels(){
  const unsupported=this.view.track&&(this.view.track.kind!=='bone'||!CHANNELS[this.view.track.name])?`${this.view.track.target} · ${this.view.track.name} has no numeric curve evaluator`:'';this.unavailableChannel=unsupported;
  this.channelSelect.replaceChildren();const tracks=this.view.inspection?filterTracks(this.view.inspection,this.panel.value()):[];
  for(const t of tracks)if(t.kind==='bone')CHANNELS[t.name]?.forEach((c,i)=>{const o=document.createElement('option');o.value=JSON.stringify([t.pointer,i]);o.textContent=`${t.target} · ${t.name} · ${c.local}`;this.channelSelect.append(o);});
  const value=this.view.track?JSON.stringify([this.view.track.pointer,this.view.channel]):'';
  if(unsupported){this.view.track=null;this.channelSelect.selectedIndex=-1;}
  else if([...this.channelSelect.options].some(o=>o.value===value))this.channelSelect.value=value;
  else{const first=this.channelSelect.options[0];if(first){const [pointer,c]=JSON.parse(first.value);this.view.track=tracks.find(t=>t.pointer===pointer)??null;this.view.channel=c;}else this.view.track=null;}
  this.channelSelect.disabled=this.channelSelect.options.length===0;this.renderCurve();this.update(this.view.at,this.view.runtimeDuration);
 }

 private resolveTrackClassification(track:InspectionTrack|null):TrackClassification|undefined{
  if(!track||track.kind!=='bone')return undefined;
  return this.panel.tracksInfo().find(c=>c.targetKind==='bone'&&c.target===track.target&&c.property===track.name);
 }

 private availableEasings(){
  return mergeEasings(this.view.source?.easings,this.view.draftDocument());
 }

 private fullSegmentCubic(trackIndex:number,segmentIndex:number){
  return fullSegmentCubic(this.view.readDraftTrackKeys(trackIndex),segmentIndex,()=>this.availableEasings());
 }

 private applyCurveModeChange(mode:string){
  const gate=this.panel.gateInfo();
  const cls=this.resolveTrackClassification(this.view.track);
  if(!gate.editable||!cls?.editable){
   const reason=!gate.editable?`${gate.code}: ${gate.reason}`:cls?`ANIMATION_TRACK_READ_ONLY: ${cls.reason}`:'ANIMATION_TRACK_READ_ONLY: track is read-only';
   this.panel.setEditorStatus(reason,true);
   return;
  }
  const segIdx=this.curveSegment;
  if(mode==='linear'){
   this.panel.setKeyCurve(cls.trackIndex,segIdx,null);
  }else if(mode==='stepped'){
   this.panel.setKeyCurve(cls.trackIndex,segIdx,'stepped');
  }else if(mode==='cubic'){
   const seeded=this.fullSegmentCubic(cls.trackIndex,segIdx);
   if(seeded)this.panel.setKeyCurve(cls.trackIndex,segIdx,seeded);
  }else if(mode.startsWith('ease:')){
   this.panel.setKeyEase(cls.trackIndex,segIdx,mode.slice(5));
  }
 }

 private selectSegment(trackIndex:number,pointer:string){
  const sel={animation:this.view.animation,trackIndex,keyIndex:this.curveSegment,pointer};
  this.view.selectedKey=sel;
  this.view.selectedKeys=[sel];
  this.timeline.syncTimelineKeysInPlace();
  this.keys.sync();
 }

 private renderCurveControls(
  t:InspectionTrack|null,
  segments:ReturnType<typeof channelSegments>,
  cls:TrackClassification|undefined,
  trackEditable:boolean,
 ){
  const gate=this.panel.gateInfo();
  const {segmentSelect,easeSelect,curveReadonly}=this;
  const option=(select:HTMLSelectElement,value:string,label:string,selected=false)=>{
   const node=document.createElement('option');
   node.value=value;
   node.textContent=label;
   if(selected)node.selected=true;
   select.append(node);
  };
  segmentSelect.replaceChildren();
  easeSelect.replaceChildren();
  const empty=!t||segments.length===0;
  segmentSelect.disabled=segments.length<=1;
  easeSelect.disabled=empty||this.view.isBusy||!trackEditable;
  if(empty){
   option(segmentSelect,'0','No segments');
   option(easeSelect,'linear','Linear');
  }else{
   const key=this.view.selectedKey;
   if(cls&&key?.animation===this.view.animation&&key.trackIndex===cls.trackIndex&&key.keyIndex>=0&&key.keyIndex<segments.length){
    this.curveSegment=key.keyIndex;
   }
   this.curveSegment=Math.max(0,Math.min(this.curveSegment,segments.length-1));
   segments.forEach((s,idx)=>{
    option(segmentSelect,String(idx),`#${idx} · ${formatSeconds(s.from[0])}s → ${formatSeconds(s.to[0])}s`,idx===this.curveSegment);
   });
   option(easeSelect,'linear','Linear');
   option(easeSelect,'cubic','Cubic Bézier (handles)');
   option(easeSelect,'stepped','Stepped (hold)');
   const names=new Set(Object.keys(this.availableEasings()));
   const rawKey=cls?this.view.readDraftTrackKeys(cls.trackIndex)[this.curveSegment]:undefined;
   const curve=cls?rawKey?.curve:segments[this.curveSegment]?.curve;
   const ease=rawKey?.ease;
   let mode='linear';
   if(curve==='stepped'||ease==='stepped')mode='stepped';
   else if(Array.isArray(curve))mode='cubic';
   else if(typeof ease==='string'&&ease){
    names.add(ease);
    mode=`ease:${ease}`;
   }
   for(const name of names)option(easeSelect,`ease:${name}`,`Ease: ${name}`);
   easeSelect.value=mode;
  }

  const reason=!gate.editable
   ?`${gate.code}: ${gate.reason}`
   :cls&&!cls.editable
   ?`ANIMATION_TRACK_READ_ONLY: ${cls.reason}`
   :!t?'Select a bone channel.'
   :empty?'Track has fewer than 2 keys (no curve segments).'
   :trackEditable?''
   :`ANIMATION_TRACK_READ_ONLY: bone track "${t.target}.${t.name}" is not an editable source track in ${this.view.source?.path??'animations_from'}`;
  curveReadonly.hidden=!reason;
  curveReadonly.textContent=reason;
  curveReadonly.title=reason;
 }

 private onCurveHandlePointerDown(e:PointerEvent,target:SVGElement){
  if(!e.isPrimary||e.button!==0||this.view.isBusy||this.draggingCurveHandle)return;
  e.preventDefault();
  e.stopPropagation();
  const gate=this.panel.gateInfo();
  const cls=this.resolveTrackClassification(this.view.track);
  const trackEditable=gate.editable&&!!cls?.editable;
  if(!trackEditable||!cls||!this.view.track){
   const reason=!gate.editable
    ?`${gate.code}: ${gate.reason}`
    :cls&&!cls.editable
    ?`ANIMATION_TRACK_READ_ONLY: ${cls.reason}`
    :'ANIMATION_TRACK_READ_ONLY: curve handles are read-only on this track';
   this.panel.setEditorStatus(reason,true);
   return;
  }
  const segIdx=Number(target.dataset.segment??0);
  const handleIdx=Number(target.dataset.curveHandle)===2?2:1;
  this.curveSegment=segIdx;
  this.selectSegment(cls.trackIndex,this.view.track.pointer);
  const field=CHANNELS[this.view.track.name]?.[this.view.channel]?.field;
  if(!field||!this.view.track.keys.length)return;
  const segments=channelSegments(this.view.track,this.view.channel);
  const bounds=curveBounds(this.view.track,field,segments,this.view.runtimeDuration);
  this.draggingCurveHandle={
   pointerId:e.pointerId,
   trackIndex:cls.trackIndex,
   segmentIndex:segIdx,
   handleIndex:handleIdx,
   channel:this.view.channel,
   undoGroupId:this.view.builder?this.view.builder.beginUndoGroup():1,
   ...bounds,
  };
  this.curvePlot.setPointerCapture?.(e.pointerId);
 }

 private bindCurveHandleDrag(){
  const svgHost=this.curvePlot;
  svgHost.addEventListener('pointermove',e=>{
   const drag=this.draggingCurveHandle;
   if(!drag||drag.pointerId!==e.pointerId)return;
   const rect=svgHost.getBoundingClientRect();
   if(rect.width<=0||rect.height<=0)return;
   const toPlot=svgHost.getScreenCTM()?.inverse();
   if(!toPlot)return;
   const svgX=toPlot.a*e.clientX+toPlot.c*e.clientY+toPlot.e;
   const svgY=toPlot.b*e.clientX+toPlot.d*e.clientY+toPlot.f;
   const {rawT,rawV}=curveValue(svgX,svgY,drag);
   if(!Number.isFinite(rawT)||!isMotionNumber(rawV))return;
   const rawKeys=this.view.readDraftTrackKeys(drag.trackIndex);
   const k0=rawKeys[drag.segmentIndex],k1=rawKeys[drag.segmentIndex+1];
   if(!k0||!k1)return;
   const cx=cleanMotionNumber(Math.max(k0.t,Math.min(k1.t,rawT)));
   const cy=cleanMotionNumber(rawV);
   const offset=drag.channel*4+(drag.handleIndex===2?2:0);
   if(Array.isArray(k0.curve)&&k0.curve[offset]===cx&&k0.curve[offset+1]===cy)return;
   const baseCurve=this.fullSegmentCubic(drag.trackIndex,drag.segmentIndex);
   if(!baseCurve)return;
   const nextCurve=[...baseCurve];
   nextCurve[offset]=cx;
   nextCurve[offset+1]=cy;
   this.panel.setKeyCurve(drag.trackIndex,drag.segmentIndex,nextCurve);
  });

  const endDrag=(e:PointerEvent)=>{
   const drag=this.draggingCurveHandle;
   if(!drag||drag.pointerId!==e.pointerId)return;
   this.cancelDrag();
   this.renderCurve();
  };
  svgHost.addEventListener('pointerup',endDrag);
  svgHost.addEventListener('pointercancel',endDrag);
  svgHost.addEventListener('lostpointercapture',endDrag);
 }

 renderCurve(){
  if(this.view.isBusy)this.cancelDrag();
  this.plot.clear();
  const t=this.view.track,field=t&&CHANNELS[t.name]?.[this.view.channel]?.field;
  const cls=this.resolveTrackClassification(t);
  const trackEditable=this.panel.gateInfo().editable&&!!cls?.editable;
  if(!t||!field||!t.keys.length){
   this.renderCurveControls(null,[],cls,false);
   return;
  }
  const segments=channelSegments(t,this.view.channel);
  this.renderCurveControls(t,segments,cls,trackEditable);
  const activeDrag=this.draggingCurveHandle&&cls&&this.draggingCurveHandle.trackIndex===cls.trackIndex&&this.draggingCurveHandle.channel===this.view.channel?this.draggingCurveHandle:null;
  const bounds=activeDrag??curveBounds(t,field,segments,this.view.runtimeDuration);
  // Opposite finite values can overflow high - low. Halving both sides preserves the ratio.
  const scale=bounds.span===Infinity?0.5:1;
  const projected=scale===1?bounds:{...bounds,low:bounds.low*scale,span:bounds.high*scale-bounds.low*scale};
  this.plot.draw(t,field,segments,this.curveSegment,trackEditable,bounds,
   (time,value)=>curvePoint(time,value*scale,projected));
 }

 update(time:number,duration:number){
  const host=this.view.options.host,timeInput=this.curveTimeInput??=host.querySelector<HTMLInputElement>('[data-curve-time]')!;
  const max=formatSeconds(duration),now=formatSeconds(time);
  if(timeInput.max!==max)timeInput.max=max;
  if(document.activeElement!==timeInput&&timeInput.value!==now)timeInput.value=now;
  const insertTimeInput=typeof host.getElementsByClassName==='function'?host.getElementsByClassName('animation-insert-time')[0] as HTMLInputElement|undefined:host.querySelector<HTMLInputElement>('[data-insert-time]');
  if(insertTimeInput&&document.activeElement!==insertTimeInput){
   const next=String(cleanMotionNumber(time));
   if(insertTimeInput.value!==next)insertTimeInput.value=next;
  }
  this.timeline.placePlayheads();const t=this.view.track,c=t&&CHANNELS[t.name]?.[this.view.channel];
  // #356: the readout is written once per update, and only when its text or data changes (it was written twice
  // per call, unavailable first, and update runs twice per played frame).
  if(!t||!c||!this.view.inspection){
   for(const key of ['time','channelValue','localValue','bone','property'])if(key in this.readout.dataset)delete this.readout.dataset[key];
   setSourceText(this.readout,`Runtime evaluation unavailable: ${this.unavailableChannel||'select a numeric stored channel'}.`);return;
  }
  const value=evaluateStoredChannel(t,this.view.channel,time),local=evaluateBoneLocals(this.view.inspection,t.target,time)[c.local];
  const data:Record<string,string>={time:String(time),channelValue:value===null?'setup':numeric(value),localValue:numeric(local),bone:t.target,property:c.local};
  for(const [key,v] of Object.entries(data))if(this.readout.dataset[key]!==v)this.readout.dataset[key]=v;
  setSourceText(this.readout,`Runtime evaluation · ${formatSeconds(time)} s · ${c.local} track: ${value===null?'before first key (setup)':numeric(value)} · authored local: ${numeric(local)}`);
  this.plot.update(time,value);
 }
}
