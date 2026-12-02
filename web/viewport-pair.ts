/** Exact existing single inspection pair; mounted before workspace binding. */
export const viewportPairMarkup="<section id=\"reference-pane\" class=\"stage-pane\" aria-label=\"Reference\"><span id=\"reference-label\" class=\"pane-label\">Reference</span><div id=\"reference-viewport\" class=\"viewport\"><div id=\"reference-content\" class=\"reference-content\"></div><div id=\"reference-empty\" class=\"empty\">No reference supplied.</div></div></section><section id=\"rig-pane\" class=\"stage-pane\" aria-label=\"Rig\"><span id=\"rig-label\" class=\"pane-label\">Generated rig · read only</span><div id=\"rig-viewport\" class=\"viewport\"><div id=\"rig-root\"></div><canvas id=\"rig-overlay\" class=\"rig-overlay\" aria-label=\"Actual rig mesh and bone overlay\"></canvas><div id=\"idle-handles\" class=\"idle-handles\" hidden aria-label=\"Chain amplitude handles\"></div><div id=\"rig-fields-stage\" class=\"rig-fields-stage\" hidden aria-label=\"Rig field handles\"></div><div id=\"rig-empty\" class=\"empty\">No compiled model supplied.</div></div></section>";
export const viewportPairPlaceholder="<!-- shared:viewport-pair -->";
export function expandViewportPair(html:string):string {return html.replace(viewportPairPlaceholder,viewportPairMarkup);}
const rigPaneIds=new Set(['rig-pane','rig-viewport','rig-root','rig-overlay','rig-label','rig-empty']);
/** Only pane-owned nodes get a side prefix. The editors move their singleton handles between panes. */
export function pairedViewportId(id:string,side:'a'|'b'):string {
 return rigPaneIds.has(id)?side+id.slice(3):id;
}
/** A caller-owned caption occupies the C5 line immediately below the main view. */
export function mountViewportPair(host:HTMLElement,options:{footer?:HTMLElement;ordered?:boolean}={}):void {host.innerHTML=viewportPairMarkup;
 if(options.ordered){
  const rig=host.querySelector<HTMLElement>('#rig-pane')!,other=rig.cloneNode(true) as HTMLElement;
  for(const id of ['idle-handles','rig-fields-stage'])other.querySelector('#'+id)?.remove();
  for(const [pane,side] of [[rig,'a'],[other,'b']] as const){
   for(const node of [pane,...pane.querySelectorAll<HTMLElement>('[id]')])node.id=pairedViewportId(node.id,side);
   pane.setAttribute('aria-labelledby',side+'-label');
   pane.querySelector('.viewport')!.setAttribute('tabindex','0');
  }
  host.append(other);host.dataset.editSide='a';
 }
 if(options.footer)host.after(options.footer);}

/** Route the shared gesture bindings to the rig that owns the tools. */
export function activeViewportElement<T extends HTMLElement>(
 side:()=> 'a'|'b',suffix:string,find:(id:string)=>T,
):T {
 const nodes={a:find('a-'+suffix),b:find('b-'+suffix)};
 const listeners=new Map<EventListenerOrEventListenerObject,Record<'a'|'b',EventListener>>();
 return new Proxy({} as T,{
  get(_target,key){
   if(key==='addEventListener')return (type:string,listener:EventListenerOrEventListenerObject,options?:boolean|AddEventListenerOptions)=>{
    const on=(owner:'a'|'b')=>(event:Event)=>{
     if(owner!==side())return;
     if(typeof listener==='function')listener.call(nodes[owner],event);
     else listener.handleEvent(event);
    };
    const pair={a:on('a'),b:on('b')};listeners.set(listener,pair);
    for(const target of ['a','b'] as const)nodes[target].addEventListener(type,pair[target],options);
   };
   if(key==='removeEventListener')return (type:string,listener:EventListenerOrEventListenerObject,options?:boolean|EventListenerOptions)=>{
    const pair=listeners.get(listener);if(!pair)return;
    for(const target of ['a','b'] as const)nodes[target].removeEventListener(type,pair[target],options);
   };
   const node=nodes[side()],value=Reflect.get(node,key,node);
   return typeof value==='function'?value.bind(node):value;
  },
  set(_target,key,value){const node=nodes[side()];return Reflect.set(node,key,value,node);},
 });
}
