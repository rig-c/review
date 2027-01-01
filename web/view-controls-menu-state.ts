import type {ViewSwitchConfig,ViewSwitchMode} from './view-controls-config.ts';

export function viewSwitchState(initial:ViewSwitchConfig,configure:(config:ViewSwitchConfig)=>void,setSummary:(mode:ViewSwitchMode)=>void) {
 const modes=new Map<string,{mode:ViewSwitchMode;button:HTMLButtonElement;group:readonly ViewSwitchMode[]}>();
 const overrides:{config:ViewSwitchConfig}[]=[];
 let menuPlacement:ResizeObserver|null=null;

 /** A null effective mode clears pressed states but may still name the requested mode. */
 const setMode=(id:string|null,summaryId:string|null=id)=>{
  const selected=id===null?undefined:modes.get(id),summary=summaryId===null?undefined:modes.get(summaryId);
  if(id!==null&&!selected)return;
  for(const item of modes.values())if(id===null||item.group===selected?.group){
   const pressed=String(item===selected);
   if(item.button.getAttribute?.('aria-pressed')!==pressed)item.button.setAttribute('aria-pressed',pressed);
  }
  if(summary)setSummary(summary.mode);
 };
 const setDisabled=(id:string,reason:string|null)=>{
  const item=modes.get(id);if(!item)return;
  const {button}=item;
  if(button.disabled!==!!reason)button.disabled=!!reason;
  if(button.title!==(reason??''))button.title=reason??'';
  if(reason){
   if(button.getAttribute?.('aria-description')!==reason)button.setAttribute('aria-description',reason);
  }else if(button.getAttribute?.('aria-description')!==null)button.removeAttribute('aria-description');
 };
 const replaceViewSwitch=(next:ViewSwitchConfig)=>{
  const entry={config:next};
  configure(next);
  overrides.push(entry);
  return ()=>{
   const index=overrides.indexOf(entry);
   if(index<0)return;
   const active=index===overrides.length-1;
   overrides.splice(index,1);
   if(active)configure(overrides.at(-1)?.config??initial);
  };
 };
 const stopMenuPlacement=()=>{menuPlacement?.disconnect();menuPlacement=null;};
 const observeMenuPlacement=(align:()=>void,nodes:readonly Element[])=>{
  align();
  menuPlacement=new ResizeObserver(align);
  for(const node of nodes)menuPlacement.observe(node);
 };
 return {modes,setMode,setDisabled,replaceViewSwitch,stopMenuPlacement,observeMenuPlacement};
}
