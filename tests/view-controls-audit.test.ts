import {expect, test} from 'bun:test';
import {createViewControls, type ViewSwitchConfig, type ViewSwitchGroup} from '../web/view-controls.ts';
import {makeTestDoc} from './helpers/i18n-dom.ts';

function withDocument(run: () => void): void {
 const previous=Object.getOwnPropertyDescriptor(globalThis,'document');
 const {doc}=makeTestDoc();
 Object.defineProperty(globalThis,'document',{configurable:true,value:doc});
 try {run();}
 finally {
  if(previous)Object.defineProperty(globalThis,'document',previous);
  else Reflect.deleteProperty(globalThis,'document');
 }
}

function config(id:string,onChange?:ViewSwitchConfig['onChange']):ViewSwitchConfig {
 return {currentMode:id,groups:[{modes:[{id,labelKey:'Rig',pressed:true}]}],onChange};
}

test('out-of-order release cannot resurrect a retired view switch',()=>withDocument(()=>{
 const controls=createViewControls({layout:'rigStep1',viewSwitch:config('rig')});
 const retired:string[]=[];
 const releaseFirst=controls.replaceViewSwitch(config('first',id=>retired.push(id)));
 const button=controls.viewSwitch.querySelectorAll('button')[0]!;
 const releaseSecond=controls.replaceViewSwitch(config('second'));
 releaseFirst();
 expect(controls.viewModeIds).toEqual(['second']);
 expect(button.onclick).toBeNull();
 releaseSecond();
 expect(controls.viewModeIds).toEqual(['rig']);
 expect(retired).toEqual([]);
}));

test('two overrides using the same config have separate lifetimes',()=>withDocument(()=>{
 const controls=createViewControls({layout:'rigStep1',viewSwitch:config('rig')});
 const shared=config('picture');
 const releaseFirst=controls.replaceViewSwitch(shared);
 const releaseSecond=controls.replaceViewSwitch(shared);
 const live=controls.viewSwitch.querySelectorAll('button')[0]!;
 releaseFirst();
 expect(controls.viewSwitch.querySelectorAll('button')[0]).toBe(live);
 releaseSecond();
 releaseFirst();
 expect(controls.viewModeIds).toEqual(['rig']);
}));

test('sparse groups and prototype-like mode ids stay isolated to the rendered menu',()=>withDocument(()=>{
 const groups:ViewSwitchGroup[]=new Array(2);
 const selected:string[]=[];
 groups[1]={modes:[
  {id:'__proto__',labelKey:'Rig',pressed:true},
  {id:'constructor',labelKey:'Reference',pressed:false},
 ]};
 const controls=createViewControls({layout:'rigStep1',viewSwitch:{groups,currentMode:'__proto__',onChange:id=>selected.push(id)}});
 const [rig,reference]=controls.viewSwitch.querySelectorAll('button');
 controls.setMode('toString');
 controls.setDisabled('toString','absent');
 expect(rig!.getAttribute('aria-pressed')).toBe('true');
 reference!.onclick?.call(reference!,new Event('click') as PointerEvent);
 expect(controls.viewModeIds).toEqual(['__proto__','constructor']);
 expect(selected).toEqual(['constructor']);
 expect(reference!.getAttribute('aria-pressed')).toBe('true');
}));
