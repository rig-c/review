import {InspectorScrollMemory,type InspectorTab} from './workspace-layout.ts';

const intentEvents=['wheel','pointerdown','touchstart','keydown','click'] as const;
const extentOf=(panel:HTMLElement)=>`${panel.scrollWidth}:${panel.scrollHeight}:${panel.clientWidth}:${panel.clientHeight}`;

/** Bind scroll memory to the active workspace tab and its live layout. */
export function workspaceInspectorScroll(
 tabs:readonly InspectorTab[],
 panelFor:(tab:InspectorTab)=>HTMLElement,
 selected:()=>string|undefined,
 isAttached:()=>boolean,
){
 const memory=new InspectorScrollMemory();
 const extentByTab=new Map<InspectorTab,string>();
 const active=()=>{
  const tab=selected() as InspectorTab|undefined;
  return tab&&tabs.includes(tab)?tab:tabs[0];
 };

 function capture(){
  if(!tabs.length||!isAttached())return;
  const tab=active();
  if(!tab)return;
  const panel=panelFor(tab),saved=memory.snapshot()[tab];
  if(!panel.hidden&&(!saved||saved.x<=Math.max(0,panel.scrollWidth-panel.clientWidth)&&saved.y<=Math.max(0,panel.scrollHeight-panel.clientHeight))){
   memory.capture(tab,panel,false);
  }
 }

 function restore(){
  if(!tabs.length||!isAttached())return;
  const tab=active();
  if(!tab)return;
  const panel=panelFor(tab);
  if(panel.clientWidth>0||panel.clientHeight>0)extentByTab.set(tab,extentOf(panel));
  memory.restore(tab,panel);
 }

 function watch(){
  const disconnect=tabs.map(tab=>{
   const panel=panelFor(tab);
   let userIntent=false,timer:ReturnType<typeof setTimeout>|undefined;
   const intent=()=>{
    userIntent=true;
    if(timer)clearTimeout(timer);
    timer=setTimeout(()=>{userIntent=false;},600);
   };
   const scrolled=()=>{
    if(!userIntent)return;
    const saved=memory.snapshot()[tab]??{x:0,y:0};
    const expectedX=Math.min(saved.x,Math.max(0,panel.scrollWidth-panel.clientWidth));
    const expectedY=Math.min(saved.y,Math.max(0,panel.scrollHeight-panel.clientHeight));
    // A user scroll can cancel a queued restore. A programmatic clamp retains the desired offset.
    if(panel.scrollLeft!==expectedX||panel.scrollTop!==expectedY)memory.capture(tab,panel,true);
   };
   for(const type of intentEvents)panel.addEventListener(type,intent,{passive:true,capture:true});
   panel.addEventListener('scroll',scrolled,{passive:true});
   const content=new MutationObserver(()=>{
    if(panel.clientWidth<=0&&panel.clientHeight<=0)return;
    const next=extentOf(panel);
    if(next===extentByTab.get(tab))return;
    extentByTab.set(tab,next);
    if(tab===active())restore();
   });
   content.observe(panel,{childList:true,subtree:true});
   return ()=>{
    if(timer)clearTimeout(timer);
    for(const type of intentEvents)panel.removeEventListener(type,intent,{capture:true});
    panel.removeEventListener('scroll',scrolled);
    content.disconnect();
   };
  });
  return ()=>{for(const dispose of disconnect)dispose();};
 }

 return {
  capture,restore,watch,
  serialize(){capture();return JSON.stringify(memory.snapshot());},
  replace(value:unknown){if(typeof value!=='string')return;memory.replace(JSON.parse(value));restore();},
  dispose(){memory.dispose();},
 };
}
