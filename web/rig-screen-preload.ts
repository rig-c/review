import type {RigHost} from './rig-host.ts';
import type {RigScreenPorts} from './rig-screen-ports.ts';
import {setSourceText,sourceTextContent} from './i18n.ts';

/** Keep the waiting shell intact until the live job supplies its first publication. */
export function showWaitingRig({stage:{screenRoot},el,text}:Pick<RigScreenPorts,'stage'|'el'|'text'>):()=>void {
  el('rig-pane').hidden=false;el('reference-pane').hidden=false;
  const partStatus=screenRoot.querySelector<HTMLElement>('[data-part-status]')!;
  const loadingCopy=[['message',sourceTextContent(el('message'))],['layout-state',sourceTextContent(el('layout-state'))]] as const,partStatusCopy=sourceTextContent(partStatus);
  for(const id of ['package-title','revision','rig-empty','reference-empty','dirty','message','layout-state'])text(id,'');
  setSourceText(partStatus,'');
  const controls=[...screenRoot.querySelectorAll<HTMLInputElement|HTMLSelectElement|HTMLButtonElement>('input,select,textarea,button')]
    .filter(control=>control.id!=='settings-language').map(control=>({control,disabled:control.disabled}));
  for(const {control}of controls)control.disabled=true;
  return ()=>{
    for(const [id,value]of loadingCopy)text(id,value);
    setSourceText(partStatus,partStatusCopy);
    for(const {control,disabled}of controls)control.disabled=disabled;
  };
}

/** The publication or the screen's cancellation ends this wait. Neither keeps a listener on the other. */
export async function waitForRigPublication(signal:AbortSignal,attach:(publish:(host:RigHost)=>void)=>void):Promise<RigHost> {
  let cancel:()=>void;
  try {
    return await new Promise<RigHost>((resolve,reject)=>{
      cancel=()=>reject(new Error('JOB_PRELOAD_CANCELLED'));
      if(signal.aborted){cancel();return;}
      signal.addEventListener('abort',cancel,{once:true});
      attach(resolve);
    });
  } finally {
    signal.removeEventListener('abort',cancel!);
  }
}
