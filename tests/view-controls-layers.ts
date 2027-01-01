import { bindLayerShortcuts, describeLayerToggles, layerShortcuts, textEntryFocused } from '../web/view-controls.ts';
import { rigWorkspaceMarkup, rigLayerControlsMarkup } from '../src/rig-workspace-markup.ts';
import { test, expect } from 'bun:test';
import { readFile } from 'node:fs/promises';

/** A focusable element whose `closest` answers like the browser for the selectors the guard asks. */
function focusTarget(kind:'text'|'search'|'number'|'textarea'|'select'|'editable'|'checkbox'|'button'|'stage'){
 const input=['text','search','number','checkbox'].includes(kind)?{type:kind}:null;
 return {isContentEditable:kind==='editable',closest(selector:string){
  if(selector==='input')return input;
  if(selector.startsWith('textarea'))return kind==='textarea'||kind==='select'||kind==='editable'?this:null;
  return null;
 }};
}
function layerHost(){
 const changes:string[]=[],root=new EventTarget(),label=(id:string)=>({title:'',id});
 const inputs=Object.fromEntries(layerShortcuts.map(item=>{const owner=label(item.id);const input={id:item.id,checked:item.id==='layer-images',disabled:false,click(){this.checked=!this.checked;changes.push(item.id+':'+this.checked);},closest:(selector:string)=>selector==='label'?owner:null,owner};return [item.id,input];}));
 const host=Object.assign(root,{getElementById:(id:string)=>inputs[id]??null});
 const press=(key:string,target:unknown=focusTarget('stage'),extra:Record<string,unknown>={})=>{const event=Object.assign(new Event('keydown',{cancelable:true}),{key,repeat:false,ctrlKey:false,metaKey:false,altKey:false,...extra});Object.defineProperty(event,'target',{value:target});root.dispatchEvent(event);return event;};
 return {host,inputs,changes,press};
}

test('I, M and B toggle their actual layer checkbox; text entry, modifiers, repeats and disabled layers keep the key',()=>{
 const {host,inputs,changes,press}=layerHost();const dispose=bindLayerShortcuts(host as unknown as Document);
 expect(layerShortcuts.map(item=>[item.key,item.id])).toEqual([['i','layer-images'],['m','layer-mesh'],['b','layer-bones']]);
 expect(press('i').defaultPrevented).toBe(true);expect(inputs['layer-images']!.checked).toBe(false);
 press('M');expect(inputs['layer-mesh']!.checked).toBe(true);press('b',focusTarget('checkbox'));expect(inputs['layer-bones']!.checked).toBe(true);press('b',focusTarget('button'));expect(inputs['layer-bones']!.checked).toBe(false);
 expect(changes).toEqual(['layer-images:false','layer-mesh:true','layer-bones:true','layer-bones:false']);
 for(const kind of ['text','search','number','textarea','select','editable'] as const){const event=press('i',focusTarget(kind));expect(event.defaultPrevented).toBe(false);expect(textEntryFocused(focusTarget(kind))).toBe(true);}
 for(const extra of [{ctrlKey:true},{metaKey:true},{altKey:true},{repeat:true}])press('m',focusTarget('stage'),extra);
 for(const key of [' ','Enter','ArrowLeft','x'])press(key);
 expect(changes.length).toBe(4);
 inputs['layer-mesh']!.disabled=true;expect(press('m').defaultPrevented).toBe(false);expect(inputs['layer-mesh']!.checked).toBe(true);
 dispose();press('i');expect(changes.length).toBe(4);
});

test('disabled layer toggles carry the footer reason as a tooltip; enabled ones name their key',()=>{
 const {host,inputs}=layerHost();inputs['layer-bones']!.disabled=true;describeLayerToggles(host,'No rig supplied');
 expect(layerShortcuts.map(item=>inputs[item.id]!.owner.title)).toEqual(['Images · key I','Mesh edges · key M','No rig supplied']);
});

test('the review page view bar holds the three layer toggles with matching shortcut attributes',async()=>{
 const html=(rigLayerControlsMarkup+rigWorkspaceMarkup),bar=rigLayerControlsMarkup;
 for(const item of layerShortcuts){const match=bar.match(new RegExp(`<label class="layer-toggle"[^>]*><input aria-keyshortcuts="([A-Z])" id="${item.id}"[^>]*><span>${item.label}</span>`));expect(match?.[1]).toBe(item.key.toUpperCase());}
 expect(html.match(/id="layer-(images|mesh|bones)"/g)?.length).toBe(3);
});

test('#279: view bar wraps without shrinking or clipping layer toggles and keeps refusal status out of flow',async()=>{
 const css=await readFile(new URL('../web/styles.css',import.meta.url),'utf8');
 const checkViewbarCss=(sheet:string)=>{
  const stripped=sheet.replace(/\/\*[\s\S]*?\*\//g,'');
  const rules=(sel:string)=>[...stripped.matchAll(/([^{}@]+)\{([^{}]*)\}/g)].filter(m=>m[1]!.split(',').map(s=>s.trim()).includes(sel)).map(m=>m[2]!);
  const viewbar=rules('.viewbar'),layerToggles=rules('.viewbar>.layer-toggles'),refusal=rules('#stage-comment-refusal');
  const lastViewbar=viewbar.at(-1)??'',lastLayers=layerToggles.at(-1)??'',lastRefusal=refusal.at(-1)??'';
  const wraps=lastViewbar.includes('flex-wrap:wrap')&&!viewbar.some(r=>r.includes('flex-wrap:nowrap'));
  const layersUnclipped=lastLayers.includes('flex:none')&&!layerToggles.some(r=>r.includes('overflow:hidden')||/flex:\s*0\s+1/.test(r));
  const refusalOutOfFlow=lastRefusal.includes('position:absolute')&&lastRefusal.includes('clip-path:inset(50%)');
  return wraps&&layersUnclipped&&refusalOutOfFlow;
 };
 expect(checkViewbarCss(css)).toBe(true);
 // Planted pre-#279 rules must fail the gate.
 expect(checkViewbarCss(css.replace('.viewbar{flex-wrap:wrap;','.viewbar{flex-wrap:nowrap;'))).toBe(false);
 expect(checkViewbarCss(css.replace('.viewbar>.layer-toggles{flex:none}','.viewbar>.layer-toggles{flex:0 1 auto;overflow:hidden}'))).toBe(false);
 expect(checkViewbarCss(css.replaceAll('#stage-comment-refusal{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}','#stage-comment-refusal{flex:0 1 180px}'))).toBe(false);
});

test('#284: comment list CSS anchors below the view bar in the shared stylesheet; planted top:55px fails',async()=>{
 const styles=await readFile(new URL('../web/styles.css',import.meta.url),'utf8');
 const checkListAnchorCss=(sheet:string)=>{
  const stripped=sheet.replace(/\/\*[\s\S]*?\*\//g,'');
  const rules=(sel:string)=>[...stripped.matchAll(/([^{}@]+)\{([^{}]*)\}/g)].filter(m=>m[1]!.split(',').map(s=>s.trim()).includes(sel)).map(m=>m[2]!);
  const viewbarAnchored=rules('.viewbar').some(r=>r.includes('anchor-name:--stage-comment-bar'))&&rules('.toolbar').some(r=>r.includes('anchor-name:--stage-comment-bar'));
  const listRules=rules('.stage-comment-list'),lastList=listRules.at(-1)??'';
  const listAnchored=lastList.includes('position-anchor:--stage-comment-bar')&&lastList.includes('top:calc(anchor(bottom,50px) + 5px)')&&!listRules.some(r=>/(?:^|;)top:\s*55px(?:;|$)/.test(r));
  return viewbarAnchored&&listAnchored;
 };
 expect(checkListAnchorCss(styles)).toBe(true);
 expect(checkListAnchorCss(styles.replace('top:calc(anchor(bottom,50px) + 5px)','top:55px'))).toBe(false);
});
