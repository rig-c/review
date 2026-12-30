import type {AnimationInspectionPanel} from './animation-inspection.ts';
import type {AnimationView} from './animation-panel-view.ts';
import {isMotionNumber} from '../src/animation-ops-curves.ts';
import {cleanMotionNumber} from '../src/animation-ops.ts';
import {actionButton as button} from './view-controls.ts';

type View=Pick<AnimationView,'at'|'isBusy'|'options'|'selectedKey'>;
type Actions=Pick<AnimationInspectionPanel,'setEditorStatus'|'gateInfo'|'tracksInfo'|'insertKey'|'selectedKeyInfo'|'selectedKeysInfo'|'moveSelection'|'setKeyTime'|'setKeyValue'|'deleteSelection'|'deleteKey'>;

export class AnimationKeyInspector {
 constructor(private readonly panel:Actions,private readonly view:View){}

 private readNumber(input:HTMLInputElement){
  const value=input.value.trim()?Number(input.value):NaN;
  if(isMotionNumber(value))return value;
  this.panel.setEditorStatus(`ANIMATION_NUMBER_NONFINITE: ${value}`,true);
  return null;
 }

 /**
  * Fixed-height single-row Key Bar. Both the insert controls and the selected-key fields
  * always occupy the same 26px bar so selecting or editing a key produces zero layout shift.
  */
 render(host:HTMLElement){
  const box=document.createElement('div');
  box.className='animation-key-inspector';
  box.dataset.keyInspector='';
  const gate=this.panel.gateInfo();
  const clss=this.panel.tracksInfo();
  const editableTracks=clss.filter(c=>c.editable);

  const addBar=document.createElement('div');
  addBar.className='animation-insert-bar';
  const trackLabel=document.createElement('label');
  trackLabel.className='animation-bar-field';
  trackLabel.textContent='Track ';
  const trackSel=document.createElement('select');
  trackSel.dataset.insertTrack='';
  trackSel.disabled=!gate.editable||editableTracks.length===0;
  if(editableTracks.length===0){
   const opt=document.createElement('option');
   opt.value='';
   opt.textContent='No editable tracks';
   trackSel.append(opt);
  }else{
   for(const c of editableTracks){
    const opt=document.createElement('option');
    opt.value=String(c.trackIndex);
    opt.textContent=`#${c.trackIndex} ${c.target} · ${c.property}`;
    if(this.view.selectedKey?.trackIndex===c.trackIndex)opt.selected=true;
    trackSel.append(opt);
   }
  }
  trackLabel.append(trackSel);

  const timeLabel=document.createElement('label');
  timeLabel.className='animation-bar-field';
  timeLabel.textContent='t ';
  const timeIn=document.createElement('input');
  timeIn.type='number';
  timeIn.step='any';
  timeIn.min='0';
  timeIn.dataset.insertTime='';timeIn.classList.add('animation-insert-time');
  timeIn.disabled=!gate.editable||editableTracks.length===0;
  timeIn.value=String(cleanMotionNumber(this.view.at));
  timeLabel.append(timeIn);

  const addBtn=button('+ Add key',()=>{
   const tIdx=Number(trackSel.value);
   const tVal=this.readNumber(timeIn);
   if(tVal===null)return;
   this.panel.insertKey(tIdx,tVal);
  });
  addBtn.dataset.insertKey='';
  addBtn.disabled=!gate.editable||editableTracks.length===0;
  addBar.append(trackLabel,timeLabel,addBtn);
  box.append(addBar);

  const detail=document.createElement('div');
  detail.className='animation-key-detail';
  detail.dataset.keyDetail='';
  const title=document.createElement('strong');
  title.className='animation-key-title';
  title.dataset.keyInspectorTitle='';
  detail.append(title);

  const timeWrap=document.createElement('label');
  timeWrap.className='animation-bar-field';
  timeWrap.textContent='Key t (s) ';
  const timeInput=document.createElement('input');
  timeInput.type='number';
  timeInput.step='any';
  timeInput.min='0';
  timeInput.dataset.keyTimeInput='';
  timeWrap.append(timeInput);
  detail.append(timeWrap);

  const channelsHost=document.createElement('span');
  channelsHost.className='animation-key-channels';
  channelsHost.dataset.keyChannelsHost='';
  detail.append(channelsHost);

  const delBtn=button('Delete key',()=>{});
  delBtn.dataset.deleteKey='';
  detail.append(delBtn);

  const hint=document.createElement('span');
  hint.className='hint animation-key-empty';
  hint.dataset.keyInspectorEmpty='';
  detail.append(hint);

  box.append(detail);
  host.append(box);
  this.sync();
 }

 sync(){
  const box=this.view.options.host.querySelector<HTMLElement>('[data-key-inspector]');
  if(!box)return;
  const gate=this.panel.gateInfo();
  const info=this.panel.selectedKeyInfo();
  const multi=this.panel.selectedKeysInfo();

  const trackSel=box.querySelector<HTMLSelectElement>('[data-insert-track]');
  if(trackSel&&info){
   for(const opt of trackSel.options){
    opt.selected=opt.value===String(info.trackIndex);
   }
  }

  const title=box.querySelector<HTMLElement>('[data-key-inspector-title]');
  const timeInput=box.querySelector<HTMLInputElement>('[data-key-time-input]');
  const channelsHost=box.querySelector<HTMLElement>('[data-key-channels-host]');
  const delBtn=box.querySelector<HTMLButtonElement>('[data-delete-key]');
  const emptyHint=box.querySelector<HTMLElement>('[data-key-inspector-empty]');

  if(!info){
   const hideInputs=!gate.editable;
   if(title){
    title.hidden=hideInputs;
    title.textContent='No key selected';
    title.title='';
   }
   if(timeInput){
    timeInput.disabled=true;
    if(timeInput.parentElement)timeInput.parentElement.hidden=hideInputs;
    if(document.activeElement!==timeInput)timeInput.value='';
    timeInput.onchange=null;
   }
   if(channelsHost){
    channelsHost.hidden=hideInputs;
    const existing=channelsHost.querySelectorAll<HTMLInputElement>('[data-key-channel]');
    if(existing.length!==1||!existing[0]!.disabled){
     const chWrap=document.createElement('label');
     chWrap.className='animation-bar-field';
     chWrap.textContent='val ';
     const chInput=document.createElement('input');
     chInput.type='number';
     chInput.step='any';
     chInput.dataset.keyChannel='0';
     chInput.disabled=true;
     chInput.value='';
     chWrap.append(chInput);
     channelsHost.replaceChildren(chWrap);
    }
   }
   if(delBtn){
    delBtn.hidden=hideInputs;
    delBtn.disabled=true;
    delBtn.textContent='Delete key';
    delBtn.onclick=null;
   }
   if(emptyHint){
    emptyHint.hidden=gate.editable;
    emptyHint.textContent=gate.editable
     ?''
     :`Key editing disabled (${gate.code})`;
    emptyHint.title=gate.editable?'':`${gate.code}: ${gate.reason}`;
   }
   return;
  }

  if(title){
   title.hidden=false;
   if(multi.length>1){
    const trackCount=new Set(multi.map(s=>s.trackIndex)).size;
    title.textContent=`${multi.length} keys selected (${trackCount} track${trackCount===1?'':'s'})`;
    title.title=`${multi.length} keys selected (${trackCount} track(s)) · anchor ${info.bone} · ${info.property} #${info.keyIndex}`;
   }else{
    title.textContent=`${info.bone} · ${info.property} · key #${info.keyIndex} (track #${info.trackIndex})`;
    title.title=title.textContent;
   }
  }
  if(timeInput){
   if(timeInput.parentElement)timeInput.parentElement.hidden=false;
   timeInput.disabled=this.view.isBusy;
   if(document.activeElement!==timeInput)timeInput.value=String(cleanMotionNumber(info.time));
   timeInput.onchange=()=>{
    const nextT=this.readNumber(timeInput);
    if(nextT===null)return;
    if(multi.length>1){
     const delta=cleanMotionNumber(nextT-info.time);
     this.panel.moveSelection(multi.map(s=>({track:s.trackIndex,key:s.keyIndex})),delta);
    }else{
     this.panel.setKeyTime(info.trackIndex,info.keyIndex,nextT);
    }
   };
  }
  if(channelsHost){
   channelsHost.hidden=multi.length>1;
   const existing=channelsHost.querySelectorAll<HTMLInputElement>('[data-key-channel]');
   const sameShape=
    existing.length===info.channels.length&&
    info.channels.every((ch,idx)=>existing[idx]?.dataset.channelLocal===ch.local&&existing[idx]?.dataset.channelField===ch.field);
   if(sameShape){
    info.channels.forEach((ch,idx)=>{
     const chIn=existing[idx]!;
     chIn.disabled=this.view.isBusy;
     if(document.activeElement!==chIn)chIn.value=String(ch.value);
     chIn.onchange=()=>{
      const nextV=this.readNumber(chIn);
      if(nextV===null)return;
      this.panel.setKeyValue(info.trackIndex,info.keyIndex,ch.index,nextV);
     };
    });
   }else{
    const nodes:HTMLElement[]=[];
    for(const ch of info.channels){
     const chWrap=document.createElement('label');
     chWrap.className='animation-bar-field';
     chWrap.textContent=`${ch.local} (${ch.field}) `;
     const chInput=document.createElement('input');
     chInput.type='number';
     chInput.step='any';
     chInput.disabled=this.view.isBusy;
     chInput.dataset.keyChannel=String(ch.index);
     chInput.dataset.channelLocal=ch.local;
     chInput.dataset.channelField=ch.field;
     chInput.value=String(ch.value);
     chInput.onchange=()=>{
      const nextV=this.readNumber(chInput);
      if(nextV===null)return;
      this.panel.setKeyValue(info.trackIndex,info.keyIndex,ch.index,nextV);
     };
     chWrap.append(chInput);
     nodes.push(chWrap);
    }
    channelsHost.replaceChildren(...nodes);
   }
  }
  if(delBtn){
   delBtn.hidden=false;
   delBtn.disabled=this.view.isBusy;
   delBtn.textContent=multi.length>1?`Delete ${multi.length} keys`:'Delete key';
   delBtn.onclick=()=>{
    if(multi.length>1){
     this.panel.deleteSelection();
    }else{
     this.panel.deleteKey(info.trackIndex,info.keyIndex);
    }
   };
  }
  if(emptyHint){
   emptyHint.hidden=true;
   emptyHint.textContent='';
  }
 }
}
