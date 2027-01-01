import type {RigScreenPorts} from './rig-screen-ports.ts';

export function bindRigRecovery(el:(id:string)=>EventTarget,signal:AbortSignal,restore:()=>void):void {
  for (const id of ['draft-recovery','review-draft-recovery']) el(id).addEventListener('click',restore,{signal});
}

type EventPorts = Pick<RigScreenPorts,
  'lifecycle'|'isActive'|'paired'|'playing'|'pause'|'suspendedPreview'|'playPreview'|'viewport'|'dirty'|'pairReview'|'viewDisposers'>;

export function bindRigWindowEvents(live:EventPorts):void {
  const {lifecycle:{signal},isActive}=live;
  if(!live.paired)document.addEventListener('visibilitychange',()=>{
    if(!isActive())return;
    if(document.hidden){
      const resume=live.playing;
      live.pause();
      live.suspendedPreview=resume;
    }else if(live.suspendedPreview){
      live.suspendedPreview=false;
      void live.playPreview();
    }
  },{signal});
  const resize=live.viewport.observeResize();
  window.addEventListener('beforeunload',event=>{
    if(isActive()&&(live.dirty||live.pairReview?.dirty)){
      event.preventDefault();
      event.returnValue='';
    }
  },{signal});
  live.viewDisposers.push(()=>resize.disconnect());
}
