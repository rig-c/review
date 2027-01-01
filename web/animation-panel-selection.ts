import {CHANNELS,evaluateStoredChannel,type InspectionTrack} from '../src/animation-inspection.ts';
import {cleanMotionNumber,type TrackClassification} from '../src/animation-ops.ts';
import type {AnimationInspectionPanel,SelectedAnimationKey} from './animation-inspection.ts';
import type {AnimationView} from './animation-panel-view.ts';

type Actions=Pick<AnimationInspectionPanel,'gateInfo'|'tracksInfo'|'applyOp'|'setEditorStatus'|'value'|'select'>;
type View=Pick<AnimationView,'animation'|'inspection'|'selectedKey'|'selectedKeys'|'readDraftTrackKeys'|
 'options'|'autoSyncPoseModeFromProperty'|'track'|'channel'|'renderChannels'|'runtimeDuration'>;

function ownIndex<T>(items:readonly T[],index:number):T|undefined{
 if(!Number.isInteger(index)||index<0||index>=items.length||!Object.hasOwn(items,index))return undefined;
 return items[index];
}

function sampleChannels(track:InspectionTrack|undefined,time:number,count:number,fallback?:readonly number[]){
 return Array.from({length:count},(_,channel)=>{
  const value=track?evaluateStoredChannel(track,channel,time):null;
  return cleanMotionNumber(value!==null&&Number.isFinite(value)?value:fallback?.[channel]??0);
 });
}

function describeKey(view:View,tracks:readonly TrackClassification[]){
 const key=view.selectedKey;
 if(!key||key.animation!==view.animation)return null;
 const {animation,trackIndex,keyIndex}=key;
 const cls=ownIndex(tracks,trackIndex);
 if(!cls?.editable)return null;
 const k=ownIndex(view.readDraftTrackKeys(trackIndex),keyIndex);
 if(!k)return null;
 const spec=CHANNELS[cls.property]??[];
 return {
  animation,trackIndex,keyIndex,bone:cls.target,property:cls.property,time:k.t,
  values:[...k.v],
  channels:spec.map((ch,idx)=>({index:idx,field:ch.field,local:ch.local,value:k.v[idx]!})),
 };
}

/** Resolve against the live draft. The timeline and curves also write the shared anchor. */
export class AnimationKeySelection {
 constructor(private readonly panel:Actions,private readonly view:View,
  private readonly cancelDrags:()=>void,private readonly sync:()=>void){}

 isKeySelected(trackIndex:number,keyIndex:number):boolean{
  const matches=(key:SelectedAnimationKey)=>key.animation===this.view.animation&&key.trackIndex===trackIndex&&key.keyIndex===keyIndex;
  return this.view.selectedKeys.some(matches)||!!this.view.selectedKey&&matches(this.view.selectedKey);
 }

 selectedKeysInfo():SelectedAnimationKey[]{
  const {animation,selectedKeys,selectedKey}=this.view;
  const list=selectedKeys.filter(s=>s.animation===animation);
  if(!list.length&&selectedKey?.animation===animation)list.push(selectedKey);
  return list.map(key=>({...key}));
 }

 selectedKeyInfo(){
  return this.view.selectedKey?describeKey(this.view,this.panel.tracksInfo()):null;
 }

 private trackFor(cls:TrackClassification){
  return this.view.inspection?.tracks.find(t=>t.kind==='bone'&&t.target===cls.target&&t.name===cls.property);
 }

 private refuse(error:string){
  this.panel.setEditorStatus(error,true);
  return {ok:false as const,error};
 }

 private resolveEditableKey(trackIndex:number,keyIndex:number){
  const gate=this.panel.gateInfo();
  if(!gate.editable)return this.refuse(`${gate.code}: ${gate.reason}`);
  const cls=ownIndex(this.panel.tracksInfo(),trackIndex);
  if(!cls)return this.refuse(`ANIMATION_TRACK_OUT_OF_RANGE: track ${trackIndex}`);
  if(!cls.editable)return this.refuse(`ANIMATION_TRACK_READ_ONLY: ${cls.reason}`);
  const k=ownIndex(this.view.readDraftTrackKeys(trackIndex),keyIndex);
  if(!k)return this.refuse(`ANIMATION_KEY_OUT_OF_RANGE: key ${keyIndex} on track ${trackIndex}`);
  const track=this.trackFor(cls);
  const key={animation:this.view.animation,trackIndex,keyIndex,pointer:track?.pointer??''};
  return {ok:true as const,cls,track,key,time:k.t};
 }

 private replace(keys:SelectedAnimationKey[],property?:string){
  this.view.selectedKeys=keys;
  this.view.selectedKey=keys.at(-1)??null;
  if(property)this.view.autoSyncPoseModeFromProperty(property);
 }

 private report(keys:SelectedAnimationKey[]){
  this.panel.setEditorStatus(`Selected ${keys.length} key(s) across ${new Set(keys.map(s=>s.trackIndex)).size} track(s).`,false);
 }

 toggleKeySelection(trackIndex:number,keyIndex:number,pointerHint?:string):boolean{
  const resolved=this.resolveEditableKey(trackIndex,keyIndex);
  if(!resolved.ok)return false;
  // Shift-pointerdown owns the following click suppression in the timeline.
  if(pointerHint===undefined)this.cancelDrags();
  const current=this.selectedKeysInfo();
  const index=current.findIndex(s=>s.trackIndex===trackIndex&&s.keyIndex===keyIndex);
  if(index>=0){
   current.splice(index,1);
   this.replace(current);
  }else{
   current.push({...resolved.key,pointer:pointerHint??resolved.key.pointer});
   this.replace(current,resolved.cls.property);
  }
  this.sync();
  this.report(current);
  return true;
 }

 selectKeys(selections:ReadonlyArray<{track:number;key:number}>):boolean{
  const gate=this.panel.gateInfo();
  if(!gate.editable)return this.refuse(`${gate.code}: ${gate.reason}`).ok;
  const tracks=this.panel.tracksInfo();
  const next:SelectedAnimationKey[]=[];
  const seen=new Set<string>();
  const skippedReadonly=new Set<string>();
  for(let i=0;i<selections.length;i++){
   const selection=ownIndex(selections,i);
   if(!selection||!Object.hasOwn(selection,'track')||!Object.hasOwn(selection,'key'))continue;
   const {track,key}=selection;
   const cls=ownIndex(tracks,track);
   if(!cls)continue;
   if(!cls.editable){
    skippedReadonly.add(`${cls.target}.${cls.property}`);
    continue;
   }
   if(!ownIndex(this.view.readDraftTrackKeys(track),key))continue;
   const id=`${track}:${key}`;
   if(seen.has(id))continue;
   seen.add(id);
   next.push({animation:this.view.animation,trackIndex:track,keyIndex:key,pointer:this.trackFor(cls)?.pointer??''});
  }
  this.cancelDrags();
  this.replace(next,next.length?tracks[next.at(-1)!.trackIndex]?.property:undefined);
  this.sync();
  if(skippedReadonly.size>0){
   this.panel.setEditorStatus(
    `Selected ${next.length} editable key(s); skipped read-only track(s): ${[...skippedReadonly].join(', ')} (ANIMATION_TRACK_READ_ONLY).`,
    false,
   );
  }else this.report(next);
  return next.length>0;
 }

 selectKey(trackIndex:number,keyIndex:number):boolean{
  const resolved=this.resolveEditableKey(trackIndex,keyIndex);
  if(!resolved.ok)return false;
  this.cancelDrags();
  const {cls,track,key,time}=resolved;
  const target=this.panel.value();
  if(target&&(target.kind!==cls.targetKind||target.name!==cls.target))this.panel.select(null);
  this.replace([key],cls.property);
  if(track){
   this.view.track=track;
   this.view.channel=0;
   this.view.renderChannels();
  }
  if(time>=0&&time<=this.view.runtimeDuration)this.view.options.seek(time);
  this.sync();
  return true;
 }

 insertKey(trackIndex:number,time:number,value?:readonly number[]){
  const gate=this.panel.gateInfo();
  if(!gate.editable)return this.refuse(`${gate.code}: ${gate.reason??'animation is read-only'}`);
  const cls=this.panel.tracksInfo()[trackIndex];
  if(!cls?.editable)return this.refuse(cls?`ANIMATION_TRACK_READ_ONLY: ${cls.reason}`:`ANIMATION_TRACK_OUT_OF_RANGE: track ${trackIndex}`);
  const {animation}=this.view;
  const result=this.panel.applyOp({
   op:'insert_key',animation,track:trackIndex,time,
   value:value??sampleChannels(this.trackFor(cls),time,cls.channels,this.view.readDraftTrackKeys(trackIndex)[0]?.v),
  });
  if(result.ok){
   const keyIndex=this.view.readDraftTrackKeys(trackIndex).findIndex(k=>k.t===cleanMotionNumber(time));
   if(keyIndex>=0){
    this.replace([{animation,trackIndex,keyIndex,pointer:this.trackFor(cls)?.pointer??''}],cls.property);
    this.sync();
   }
  }
  return result;
 }

 deleteKey(trackIndex:number,keyIndex:number){
  const result=this.panel.applyOp({op:'delete_key',animation:this.view.animation,track:trackIndex,key:keyIndex});
  const selected=this.view.selectedKey;
  if(result.ok&&selected?.trackIndex===trackIndex){
   const count=this.view.readDraftTrackKeys(trackIndex).length;
   this.replace(count?[{...selected,keyIndex:Math.min(keyIndex,count-1)}]:[]);
   this.sync();
  }
  return result;
 }
}
