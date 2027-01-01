import { sourceFunction } from './helpers/4b-source-probe.ts';
import { themePreference } from '../web/view-controls.ts';
import { test, expect } from 'bun:test';
import { readFile } from 'node:fs/promises';

test('inspection appearance applies source or Settings choices without touching browser storage',async()=>{
 const source=await readFile(new URL('../web/view-controls.ts',import.meta.url),'utf8'),a=source.indexOf('export function bindAppearance('),b=source.indexOf('export function syncStageLayout',a);
 const control=Object.assign(new EventTarget(),{value:''}),system=Object.assign(new EventTarget(),{matches:false}),document={documentElement:{dataset:{} as Record<string,string>}};
 let storageTouches=0;const storage={getItem(){storageTouches++;return 'system';},setItem(){storageTouches++;}};
 const fn=new Function('matchMedia','document','themePreference','localStorage',new Bun.Transpiler({loader:'ts'}).transformSync(source.slice(a,b).replace('export function','function'))+';return bindAppearance;')(()=>system,document,themePreference,storage);
 const binding=fn(control,'dark');expect(document.documentElement.dataset.theme).toBe('dark');binding.set('light');expect(document.documentElement.dataset.theme).toBe('light');expect(control.value).toBe('light');binding.set('system');system.matches=true;system.dispatchEvent(new Event('change'));expect(document.documentElement.dataset.theme).toBe('light');expect(binding.get()).toBe('system');expect(storageTouches).toBe(0);binding.dispose();
});

test('tab switching captures the old panel before hiding and restores after showing, by mouse and keyboard',async()=>{
 const source=await readFile(new URL('../web/view-controls.ts',import.meta.url),'utf8'),tabsSource=sourceFunction(source,'bindInspectorTabs'),panels=[{dataset:{inspectorPanel:'view'},hidden:false},{dataset:{inspectorPanel:'rig'},hidden:true}],tabs=[{dataset:{inspector:'view'},setAttribute(){},tabIndex:0,focus(){}},{dataset:{inspector:'rig'},setAttribute(){},tabIndex:-1,focus(){}}];
 const trace:string[]=[],document={querySelectorAll:(selector:string)=>selector==='[data-inspector]'?tabs:selector==='[data-mode]'?[]:panels};
 const bind=new Function('document',new Bun.Transpiler({loader:'ts'}).transformSync(tabsSource.replace('export function','function'))+';return bindInspectorTabs;')(document);
 bind(()=>trace.push('after:'+panels.map(p=>p.hidden).join(',')),()=>trace.push('before:'+panels.map(p=>p.hidden).join(',')));
 (tabs[1] as unknown as {onclick:()=>void}).onclick();expect(trace).toEqual(['before:false,true','after:true,false']);
 const key=Object.assign(new Event('keydown',{cancelable:true}),{key:'ArrowLeft'});(tabs[1] as unknown as {onkeydown:(event:Event)=>void}).onkeydown(key);expect(key.defaultPrevented).toBe(true);expect(trace.slice(2)).toEqual(['before:true,false','after:false,true']);
});

test('the header mode switch and the inspector tabs change together from one selected section',async()=>{
 const source=await readFile(new URL('../web/view-controls.ts',import.meta.url),'utf8'),tabsSource=sourceFunction(source,'bindInspectorTabs');
 const node=(data:Record<string,string>,selected?:boolean)=>{const attrs=new Map<string,string>();if(selected!==undefined)attrs.set('aria-selected',String(selected));return {dataset:data,attrs,tabIndex:-1,hidden:false,setAttribute(k:string,v:string){attrs.set(k,v);},getAttribute(k:string){return attrs.get(k)??null;},focus(){}};};
 const tabs=['rig','playback','feedback'].map((name,i)=>node({inspector:name},i===0)),panels=['rig','playback','feedback'].map(name=>node({inspectorPanel:name})),modes=['rig','playback'].map(name=>node({mode:name}));
 const document={querySelectorAll:(selector:string)=>selector==='[data-inspector]'?tabs:selector==='[data-mode]'?modes:panels};
 const bind=new Function('document',new Bun.Transpiler({loader:'ts'}).transformSync(tabsSource.replace('export function','function'))+';return bindInspectorTabs;')(document);
 let changes=0;bind(()=>changes++);
 const pressed=()=>modes.map(m=>m.attrs.get('aria-pressed')),selected=()=>tabs.map(t=>t.attrs.get('aria-selected')),click=(item:object)=>(item as {onclick:()=>void}).onclick();
 expect(pressed()).toEqual(['true','false']);
 click(modes[1]!);expect(selected()).toEqual(['false','true','false']);expect(pressed()).toEqual(['false','true']);expect(panels.map(p=>p.hidden)).toEqual([true,false,true]);
 // Feedback is chosen in the inspector only; the header then shows neither mode pressed.
 click(tabs[2]!);expect(pressed()).toEqual(['false','false']);
 click(tabs[0]!);expect(pressed()).toEqual(['true','false']);expect(selected()).toEqual(['true','false','false']);
 const key=Object.assign(new Event('keydown',{cancelable:true}),{key:'ArrowRight'});(tabs[0] as unknown as {onkeydown:(event:Event)=>void}).onkeydown(key);expect(pressed()).toEqual(['false','true']);
 expect(changes).toBe(4);
});

test('a header toggle that is itself the section selector uses aria-pressed and no tab semantics',async()=>{
 const source=await readFile(new URL('../web/view-controls.ts',import.meta.url),'utf8'),tabsSource=sourceFunction(source,'bindInspectorTabs');
 const node=(data:Record<string,string>,pressed?:boolean)=>{const attrs=new Map<string,string>();if(pressed!==undefined)attrs.set('aria-pressed',String(pressed));return {dataset:data,attrs,tabIndex:-7,hidden:false,onkeydown:undefined as unknown,setAttribute(k:string,v:string){attrs.set(k,v);},getAttribute(k:string){return attrs.get(k)??null;},focus(){}};};
 const toggles=['rig','playback'].map((name,i)=>node({mode:name,inspector:name},i===0)),panels=['rig','playback'].map(name=>node({inspectorPanel:name}));
 const document={querySelectorAll:(selector:string)=>selector==='[data-inspector]'||selector==='[data-mode]'?toggles:panels};
 const bind=new Function('document',new Bun.Transpiler({loader:'ts'}).transformSync(tabsSource.replace('export function','function'))+';return bindInspectorTabs;')(document);
 let changes=0;bind(()=>changes++);(toggles[1] as unknown as {onclick:()=>void}).onclick();
 expect(toggles.map(t=>t.attrs.get('aria-pressed'))).toEqual(['false','true']);expect(toggles.some(t=>t.attrs.has('aria-selected'))).toBe(false);
 expect(panels.map(p=>p.hidden)).toEqual([true,false]);expect(toggles.map(t=>t.tabIndex)).toEqual([-7,-7]);expect(toggles.every(t=>t.onkeydown===undefined)).toBe(true);expect(changes).toBe(1);
});
