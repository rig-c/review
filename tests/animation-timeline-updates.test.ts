import {expect,test} from 'bun:test';
import {AnimationInspectionPanel} from '../web/animation-inspection.ts';
import {selectedTilt} from './animation-selected-tilt.ts';
import type {StubElement} from './helpers/animation-ops-fixture.ts';

function send(node:StubElement,type:string,clientX:number){
 node.dispatchEvent(Object.assign(new Event(type,{cancelable:true}),{isPrimary:true,button:0,pointerId:5,clientX}));
}

test('#1487 a stable selection retains ticks and avoids repeated key attributes, retiming updates both',()=>{
 using f=selectedTilt(AnimationInspectionPanel);
 const firstTick=()=>f.host.querySelector('.animation-ruler-tick');
 const before=firstTick()!;
 expect(before).toBeDefined();
 const mark=f.host.querySelectorAll('.animation-key')[1]!;
 const set=mark.setAttribute.bind(mark);
 const writes:string[]=[];
 mark.setAttribute=(key,value)=>{writes.push(key);set(key,value);};
 expect(f.panel.selectKey(0,1)).toBe(true);
 expect(firstTick()).toBe(before);
 expect(writes).toEqual([]);
 expect(f.panel.selectKey(0,2)).toBe(true);
 expect(firstTick()).toBe(before);
 expect(writes).toEqual(['aria-pressed']);
 expect(f.panel.setKeyTime(0,1,0.5).ok).toBe(true);
 expect(mark.getAttribute('aria-label')).toContain('0.5 s');
 expect(f.panel.setKeyTime(0,4,3.2).ok).toBe(true);
 expect(f.host.querySelector('.animation-axis')?.textContent).toBe('0 s → 3.2 s');
 expect(firstTick()).not.toBe(before);
});

test('#1487 malformed pointer samples cannot select or retime a key, a valid drag still commits',()=>{
 using f=selectedTilt(AnimationInspectionPanel);
 const marks=f.host.querySelectorAll('.animation-key');
 for(const x of [NaN,Infinity,-Infinity])send(marks[0]!,'pointerdown',x);
 expect(f.panel.selectedKeyInfo()?.keyIndex).toBe(1);
 const mark=marks[1]!;
 send(mark,'pointerdown',175);
 for(const x of [NaN,Infinity,-Infinity,1e50])send(mark,'pointermove',x);
 expect(f.panel.ops()).toEqual([]);
 expect(f.panel.exportSideState().editorStatus.error).toBe(false);
 send(mark,'pointermove',250);
 send(mark,'pointerup',250);
 expect(f.panel.selectedKeyInfo()?.time).toBe(0.5);
});

test('#1487 scrub ignores invalid samples and a cancelled or replaced ruler no longer drives the playhead',()=>{
 using f=selectedTilt(AnimationInspectionPanel);
 const ruler=()=>f.host.querySelector('[data-animation-ruler-track]')!;
 const position=()=>ruler().querySelector('[data-playhead]')!.style.translate;
 const old=ruler(),initial=position();
 for(const x of [NaN,Infinity,-Infinity])send(old,'pointerdown',x);
 expect(position()).toBe(initial);
 send(old,'pointerdown',400);
 const halfway=position();
 expect(halfway).not.toBe(initial);
 for(const x of [NaN,Infinity,-Infinity])send(old,'pointermove',x);
 expect(position()).toBe(halfway);
 f.panel.selectKey(0,2);
 send(old,'pointermove',50);
 expect(position()).toBe(halfway);
 f.panel.setZoom(2);
 send(ruler(),'pointerdown',300);
 const changed=position();
 expect(changed).not.toBe(halfway);
 send(old,'pointerdown',60);
 send(old,'pointermove',100);
 expect(position()).toBe(changed);
 send(ruler(),'pointermove',400);
 expect(position()).toBe(halfway);
 send(ruler(),'pointerup',400);
});
