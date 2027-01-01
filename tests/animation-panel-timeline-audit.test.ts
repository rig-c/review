import {expect,test} from 'bun:test';
import {AnimationInspectionPanel} from '../web/animation-inspection.ts';
import {selectedTilt} from './animation-selected-tilt.ts';
import type {StubElement} from './helpers/animation-ops-fixture.ts';

const pointer=(mark:StubElement,type:string,clientX:number,pointerId=17)=>mark.dispatchEvent(
 Object.assign(new Event(type,{cancelable:true}),{pointerId,isPrimary:true,button:0,clientX}),
);

test('a timeline redraw releases the old key and retires its drag',()=>{
 using fixture=selectedTilt(AnimationInspectionPanel);
 const {panel,host}=fixture;
 const oldMark=host.querySelectorAll('.animation-key')[1]!;
 let captured:number|null=null;
 Object.assign(oldMark,{
  setPointerCapture(id:number){captured=id;},
  hasPointerCapture(id:number){return captured===id;},
  releasePointerCapture(id:number){if(captured===id)captured=null;},
 });
 pointer(oldMark,'pointerdown',175);
 expect<number|null>(captured).toBe(17);
 panel.setZoom(2);
 const currentMark=host.querySelectorAll('.animation-key')[1]!;
 expect(currentMark).not.toBe(oldMark);

 pointer(oldMark,'pointermove',250);
 expect(panel.ops()).toEqual([]);
 expect(captured).toBeNull();

 pointer(oldMark,'pointerdown',250);
 pointer(oldMark,'pointermove',300);
 expect(panel.ops()).toEqual([]);

 pointer(currentMark,'pointerdown',175);
 pointer(oldMark,'pointermove',300);
 pointer(oldMark,'pointercancel',300);
 expect(panel.ops()).toEqual([]);
 pointer(currentMark,'pointermove',250);
 pointer(currentMark,'pointerup',250);
 expect(panel.selectedKeyInfo()?.time).toBe(0.5);
 expect(panel.ops()).toEqual([{op:'set_key_time',animation:'tilt',track:0,key:1,time:0.5}]);
});

test('malformed indices, nonfinite coordinates and overflow do not submit a retime',()=>{
 using fixture=selectedTilt(AnimationInspectionPanel);
 const {panel,host}=fixture;
 const mark=host.querySelectorAll('.animation-key')[1]!;
 mark.dataset.keyIndex='1e999';
 pointer(mark,'pointerdown',175);
 pointer(mark,'pointermove',250);
 expect(panel.ops()).toEqual([]);

 mark.dataset.keyIndex='1';
 pointer(mark,'pointerdown',175);
 for(const x of [NaN,Infinity,-Infinity,Number.MAX_VALUE])pointer(mark,'pointermove',x);
 pointer(mark,'pointermove',250,23);
 expect(panel.ops()).toEqual([]);
 expect(panel.selectedKeyInfo()?.time).toBe(0.35);
 pointer(mark,'pointermove',250);
 pointer(mark,'pointerup',250);
 expect(panel.selectedKeyInfo()?.time).toBe(0.5);
});
