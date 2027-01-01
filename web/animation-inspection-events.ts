interface InspectionEvents {
 host:HTMLElement;
 active?:()=>boolean;
 space:(down:boolean)=>void;
 blur:()=>void;
 remove:(event:KeyboardEvent)=>void;
 resize:()=>void;
}

/** The stage owns pointer input. The mounted dock owns the window keys and resize observer. */
export function bindAnimationInspectionEvents(events:InspectionEvents){
 const {host,active}=events;
 const target=window;
 const key=(event:KeyboardEvent)=>{
  if(active?.()===false){
   if(event.code==='Space'&&event.type==='keyup')events.space(false);
   return;
  }
  if(event.code==='Space')events.space(event.type==='keydown');
  if(event.type!=='keydown'||(event.key!=='Delete'&&event.key!=='Backspace'))return;
  const focus=document.activeElement;
  if(focus&&!focus.closest?.('input,textarea,select')&&host.contains?.(focus))events.remove(event);
 };
 target.addEventListener('keydown',key);
 target.addEventListener('keyup',key);
 target.addEventListener('blur',events.blur);

 let observer:ResizeObserver|undefined;
 if(typeof ResizeObserver!=='undefined'&&typeof host.closest==='function'){
  const playbackPanel=host.closest<HTMLElement>('[data-inspector-panel]');
  const dockPanel=host.closest<HTMLElement>('.inspector');
  observer=new ResizeObserver(events.resize);
  if(playbackPanel)observer.observe(playbackPanel);
  if(dockPanel&&dockPanel!==playbackPanel)observer.observe(dockPanel);
  observer.observe(host);
 }
 return ()=>{
  target.removeEventListener('keydown',key);
  target.removeEventListener('keyup',key);
  target.removeEventListener('blur',events.blur);
  observer?.disconnect();
 };
}
