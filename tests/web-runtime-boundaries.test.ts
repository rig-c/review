import {expect,test} from 'bun:test';
import {readFileSync} from 'node:fs';
import {bindDomI18n,getLanguage,getLanguagePreference,getLinkLanguage,onLanguageChange,
  setLanguagePreference,setLinkLanguage,t,tr,unbindDomI18n} from '../web/i18n.ts';
import {makeTestDoc} from './helpers/i18n-dom.ts';
import {bindRigRecovery} from '../web/rig-screen-events.ts';
import {waitForRigPublication} from '../web/rig-screen-preload.ts';
import {rigAssetUrl} from '../web/rig-screen-source.ts';
import type {RigHost} from '../web/rig-host.ts';

test('#1482 package asset segments stay literal and cannot escape or supply a URL',()=>{
  const base='/instances/example/assets/';
  expect(rigAssetUrl('bones/arm 1.png',base)).toBe(base+'bones/arm%201.png');
  expect(rigAssetUrl('__proto__/constructor.png',base)).toBe(base+'__proto__/constructor.png');
  for(const path of ['', '/x', 'a//b', 'a/../b', './x', 'C:/x', 'a\\b', 'x%2Fy', 'x?q', 'x#f', 'x\0', 'https://example.test/x']){
    expect(()=>rigAssetUrl(path,base)).toThrow('Unsupported package asset path:');
  }
});

test('#1482 catalog misses stay literal and named substitutions use only own keys',()=>{
  const params:Record<string,string>=Object.assign(Object.create({constructor:'inherited',title:'inherited'}),{hasOwnProperty:'own'});
  for(const lang of ['en','ko'] as const){
    for(const key of ['__proto__','constructor','toString','hasOwnProperty']){
      expect(t(key,undefined,lang)).toBe(key);
      expect(tr(key,lang)).toBe(key);
    }
    expect(t('{hasOwnProperty}/{constructor}/{title}',params,lang)).toBe('own/{constructor}/{title}');
    expect(t('{constructor}/{__proto__}',{constructor:'own',['__proto__']:'explicit'},lang)).toBe('own/explicit');
  }
});

test('#1482 positional substitutions keep sparse and inherited slots literal while accepting own zero',()=>{
  class Sparse extends Array<string> {
    get 0(){return 'inherited';}
  }
  const params=new Sparse(2);
  expect(params[0]).toBe('inherited');
  expect(t('{0}/{1}',params,'ko')).toBe('{0}/{1}');
  expect(t('{0}/{1}',[0,''],'ko')).toBe('0/');
});

test('#1482 only an own subject selects interview or parts startup',async()=>{
  // Run the same dispatch as the mounted workspace, stopping before package setup.
  const source=readFileSync(new URL('../web/main.ts',import.meta.url),'utf8');
  const start=source.indexOf('    const opened=await api<'),end=source.indexOf('    data=opened as ReviewResponse',start);
  expect(start).toBeGreaterThan(0);
  expect(end).toBeGreaterThan(start);
  const body=new Bun.Transpiler({loader:'ts'}).transformSync('(async()=>{'+source.slice(start,end)+'})()');
  const dispatch=new Function('api','waitForActive','startRecord','startParts','managed','return '+body);
  for(const subject of ['parts','interview']){
    const calls:string[]=[];
    const run=(entry:object)=>dispatch(async()=>entry,async()=>{},()=>calls.push('interview'),()=>calls.push('parts'),false);
    await run(Object.create({subject}));
    expect(calls).toEqual([]);
    await run({subject});
    expect(calls).toEqual([subject]);
  }
});

test('#1482 both recovery targets fire once per mount and stop on abort',()=>{
  const targets=new Map([['draft-recovery',new EventTarget()],['review-draft-recovery',new EventTarget()]]);
  const clicks=()=>{for(const target of targets.values())target.dispatchEvent(new Event('click'));};
  let calls=0;
  for(let mount=1;mount<=3;mount++){
    const controller=new AbortController();
    bindRigRecovery(id=>targets.get(id)!,controller.signal,()=>{calls++;});
    clicks();
    expect(calls).toBe(2*mount);
    controller.abort();
    clicks();
    expect(calls).toBe(2*mount);
  }
});

function publicationSignal(){
  const listeners=new Set<()=>void>();
  const signal={
    aborted:false,
    addEventListener(type:string,listener:()=>void){if(type==='abort')listeners.add(listener);},
    removeEventListener(type:string,listener:()=>void){if(type==='abort')listeners.delete(listener);},
  };
  return {
    signal:signal as unknown as AbortSignal,count:()=>listeners.size,
    abort(){signal.aborted=true;for(const listener of listeners)listener();},
  };
}

test('#1482 publication wait releases its one abort listener on publish and attach failure',async()=>{
  const gate=publicationSignal();
  const host:RigHost={
    access:{key:'test',base:'/',capability:null,route:path=>path,headers:init=>new Headers(init)},
    attach(){},read:()=>undefined,displayed(){},failed(){},
  };
  const next=waitForRigPublication(gate.signal,publish=>{
    expect(gate.count()).toBe(1);
    publish(host);
  });
  expect(await next).toBe(host);
  expect(gate.count()).toBe(0);
  await expect(waitForRigPublication(gate.signal,()=>{throw Error('attach failed');})).rejects.toThrow('attach failed');
  expect(gate.count()).toBe(0);
});

test('#1482 cancellation ends a pending publication and an already aborted screen cannot attach',async()=>{
  const gate=publicationSignal();
  let attached=0;
  const wait=()=>waitForRigPublication(gate.signal,()=>{attached++;});
  const pending=wait();
  expect(gate.count()).toBe(1);
  gate.abort();
  await expect(pending).rejects.toThrow('JOB_PRELOAD_CANCELLED');
  expect(gate.count()).toBe(0);
  await expect(wait()).rejects.toThrow('JOB_PRELOAD_CANCELLED');
  expect(attached).toBe(1);
  expect(gate.count()).toBe(0);
});

test('#1482 language listeners refresh on repeated selection and stop after unsubscribe',()=>{
  const preference=getLanguagePreference(),link=getLinkLanguage(),language=getLanguage();
  const calls:string[]=[];
  const off=onLanguageChange(lang=>calls.push(lang));
  try{
    setLinkLanguage(null);
    setLanguagePreference('ko');
    setLanguagePreference('ko');
    expect(calls).toEqual(['ko','ko']);
    off();off();
    setLanguagePreference('en');
    expect(calls).toEqual(['ko','ko']);
  }finally{
    off();
    setLinkLanguage(link);
    setLanguagePreference(preference,{language});
  }
});

test('#1482 DOM observer count stays at one across rebinds and drops to zero on unbind',()=>{
  const previous=Object.getOwnPropertyDescriptor(globalThis,'MutationObserver');
  const {doc}=makeTestDoc();
  const active=new Set<object>();
  class Observer {
    observe(){active.add(this);}
    disconnect(){active.delete(this);}
  }
  try{
    Object.defineProperty(globalThis,'MutationObserver',{configurable:true,value:Observer});
    for(const tag of ['span','label','div']){
      bindDomI18n(doc.createElement(tag) as unknown as Element);
      expect(active.size).toBe(1);
    }
    unbindDomI18n();unbindDomI18n();
    expect(active.size).toBe(0);
  }finally{
    unbindDomI18n();
    if(previous)Object.defineProperty(globalThis,'MutationObserver',previous);
    else Reflect.deleteProperty(globalThis,'MutationObserver');
  }
});
