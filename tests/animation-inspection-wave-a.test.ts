import {expect,test} from 'bun:test';
import {AnimationInspectionPanel} from '../web/animation-inspection.ts';
import {selectedTilt} from './animation-selected-tilt.ts';
import {sha256,StubElement} from './helpers/animation-ops-fixture.ts';

function trackPointerRelease(node:StubElement){
 let released=false;
 Object.assign(node,{
  hasPointerCapture:()=>true,
  releasePointerCapture:()=>{released=true;},
 });
 return ()=>released;
}

function dispatchPointer(node:StubElement,type:string,pointerId:number,clientX:number,clientY=0){
 const event=new Event(type,{cancelable:true});
 Object.assign(event,{pointerId,isPrimary:true,button:0,clientX,clientY});
 node.dispatchEvent(event);
}

function createPreviewPanel(){
 const calls:Array<{active:boolean;hasAdjust:boolean}>=[];
 const panel=new AnimationInspectionPanel({
  host:new StubElement('section') as unknown as HTMLElement,
  stage:new StubElement('div') as unknown as HTMLElement,
  select:()=>{},
  seek:()=>{},
  project:(x,y)=>({x,y}),
  enabled:()=>true,
  preview:(adjust,active)=>{calls.push({active,hasAdjust:adjust!==null});},
  apply:async()=>{},
 });
 return {panel,calls};
}

test('model parse failure clears an active stage preview',()=>{
 using f=selectedTilt(AnimationInspectionPanel);
 const {panel,calls}=createPreviewPanel();
 try{
  panel.loadSource(f.source);
  panel.model(f.model,'tilt');
  expect(panel.setKeyValue(0,1,0,22).ok).toBe(true);
  expect(calls.at(-1)).toEqual({active:true,hasAdjust:true});

  panel.model({...f.model,bones:[{name:'head',parent:'missing'}]},'tilt');
  expect(panel.overlaidInspection()).toBeNull();
  expect(calls.at(-1)).toEqual({active:false,hasAdjust:false});
 }finally{
  panel.dispose();
 }
});

test('setSourceLoading and unavailable loadSource clear an active preview only when a builder existed',()=>{
 using f=selectedTilt(AnimationInspectionPanel);
 const {panel,calls}=createPreviewPanel();
 try{
  panel.setSourceLoading();
  expect(calls).toEqual([]);

  panel.loadSource(f.source);
  panel.model(f.model,'tilt');
  expect(panel.setKeyValue(0,1,0,18).ok).toBe(true);
  expect(calls.at(-1)).toEqual({active:true,hasAdjust:true});

  panel.setSourceLoading();
  expect(calls.at(-1)).toEqual({active:false,hasAdjust:false});

  panel.loadSource(f.source);
  expect(panel.setKeyValue(0,1,0,19).ok).toBe(true);
  expect(calls.at(-1)).toEqual({active:true,hasAdjust:true});

  panel.loadSource({available:false,reason:'missing',path:null,sha256:null,text:null,easings:null});
  expect(panel.ops()).toEqual([]);
  expect(calls.at(-1)).toEqual({active:false,hasAdjust:false});
 }finally{
  panel.dispose();
 }
});

test('loadSource replays the builder and cancels drags when only easings change',()=>{
 using f=selectedTilt(AnimationInspectionPanel);
 const mark=f.host.querySelectorAll('.animation-key')[1]!;
 const wasReleased=trackPointerRelease(mark);
 dispatchPointer(mark,'pointerdown',9,120);

 f.panel.loadSource({
  ...f.source,
  easings:{customEase:[0.2,0.0,0.4,1.0]},
 });
 expect(wasReleased()).toBe(true);
 const curveSelect=f.host.querySelector('[data-curve-ease]')!;
 expect(curveSelect.options.some(o=>o.value==='ease:customEase')).toBe(true);
 expect(f.panel.setKeyEase(0,0,'customEase').ok).toBe(true);
});

test('importSideState(null) clears animation, track, curve options, and stage picks',()=>{
 using f=selectedTilt(AnimationInspectionPanel);
 expect(f.panel.gateInfo().code).toBe('OK');
 expect(f.host.querySelector('[data-curve-channel]')!.options.length).toBeGreaterThan(0);

 f.panel.importSideState(null);
 expect(f.panel.gateInfo().reason).toBe('No animation selected.');
 expect(f.host.querySelector('[data-curve-channel]')!.options).toHaveLength(0);
 expect(f.panel.overlaidInspection()).toBeNull();
});

test('importSideState sanitizes sparse and inherited selectedKeys and clears stale view on clip change',()=>{
 using f=selectedTilt(AnimationInspectionPanel);
 const saved=f.panel.exportSideState();
 const sparse=new Array<typeof saved.selectedKeys[number]>(2);
 Object.setPrototypeOf(
  sparse,
  Object.assign(Object.create(Array.prototype),{0:{animation:'tilt',trackIndex:0,keyIndex:0,pointer:'/inherited'}}),
 );
 sparse.push({animation:'tilt',trackIndex:0,keyIndex:2,pointer:'/valid'});
 sparse.push({animation:'tilt',trackIndex:0,keyIndex:-1,pointer:'/negative'});

 f.panel.importSideState({
  ...saved,
  animation:'tilt',
  selectedKey:{animation:'tilt',trackIndex:0,keyIndex:NaN,pointer:'/bad'},
  selectedKeys:sparse,
  poseMode:'invalid' as 'rotate',
  zoom:99,
 });
 expect(f.panel.selectedKeysInfo().map(k=>k.keyIndex)).toEqual([2]);
 expect(f.panel.zoomLevel()).toBe(1);
 expect(f.panel.stagePoseMode()).toBe('rotate');
});

test('busy(true) cancels active timeline key drag and ruler scrub',()=>{
 using f=selectedTilt(AnimationInspectionPanel);
 const mark=f.host.querySelectorAll('.animation-key')[1]!;
 const keyReleased=trackPointerRelease(mark);
 dispatchPointer(mark,'pointerdown',3,150);
 f.panel.busy(true);
 expect(keyReleased()).toBe(true);
 dispatchPointer(mark,'pointermove',3,260);
 expect(f.panel.ops()).toEqual([]);

 f.panel.busy(false);
 const ruler=f.host.querySelector('[data-animation-ruler-track]')!;
 const rulerReleased=trackPointerRelease(ruler);
 dispatchPointer(ruler,'pointerdown',4,120);
 f.panel.busy(true);
 expect(rulerReleased()).toBe(true);
});

test('clearPending prunes discarded inserted keys while preserving surviving key selection',()=>{
 using f=selectedTilt(AnimationInspectionPanel);
 expect(f.panel.selectKey(0,1)).toBe(true);
 const surviving=f.panel.selectedKeyInfo()?.time;
 expect(f.panel.setKeyValue(0,1,0,15).ok).toBe(true);
 f.panel.clearPending();
 expect(f.panel.selectedKeyInfo()?.time).toBe(surviving);

 expect(f.panel.insertKey(0,0.6).ok).toBe(true);
 const insertedIndex=f.panel.selectedKeyInfo()?.keyIndex;
 expect(insertedIndex).toBeDefined();
 expect(f.panel.selectedKeysInfo().map(k=>k.keyIndex)).toEqual([insertedIndex!]);
 // Insert a key past the base track length (demo tilt has 5 keys, indices 0..4) to confirm pruning.
 expect(f.panel.insertKey(0,1.9).ok).toBe(true);
 expect(f.panel.selectedKeyInfo()?.keyIndex).toBe(6);
 f.panel.clearPending();
 expect(f.panel.selectedKeysInfo()).toEqual([]);
 expect(f.panel.selectedKeyInfo()).toBeNull();
});

test('unavailable syncs status title with textContent',()=>{
 using f=selectedTilt(AnimationInspectionPanel);
 f.panel.unavailable('SOURCE_UNAVAILABLE: waiting for build');
 const status=f.host.querySelector('[data-inspection-status]')!;
 expect(status.textContent).toBe('SOURCE_UNAVAILABLE: waiting for build');
 expect(status.title).toBe('SOURCE_UNAVAILABLE: waiting for build');
});

test('dispose is idempotent and releases dock action onclick handlers',()=>{
 using f=selectedTilt(AnimationInspectionPanel);
 expect(f.panel.setKeyValue(0,1,0,20).ok).toBe(true);
 const undo=f.host.querySelector('[data-animation-undo-op]')!;
 const clear=f.host.querySelector('[data-animation-clear-ops]')!;
 const apply=f.host.querySelector('[data-animation-apply]')!;
 const reset=f.host.querySelector('[data-animation-reset]')!;
 expect(undo.onclick).toBeFunction();
 expect(clear.onclick).toBeFunction();
 expect(apply.onclick).toBeFunction();
 expect(reset.onclick).toBeFunction();

 f.panel.dispose();
 f.panel.dispose();
 expect(undo.onclick).toBeNull();
 expect(clear.onclick).toBeNull();
 expect(apply.onclick).toBeNull();
 expect(reset.onclick).toBeNull();
});

test('reconcileStageApplied updates appliedOps without discarding pending builder edits',()=>{
 using f=selectedTilt(AnimationInspectionPanel);
 expect(f.panel.setKeyValue(0,1,0,20).ok).toBe(true);
 const firstOps=f.panel.ops().map(o=>structuredClone(o));
 expect(f.panel.hasUnappliedPreview()).toBe(true);

 f.panel.reconcileStageApplied({
  id:'a1',
  sha256:sha256('a1'),
  ops:firstOps,
  animationPath:'animations.json',
 } as unknown as Parameters<typeof f.panel.reconcileStageApplied>[0]);
 expect(f.panel.hasUnappliedPreview()).toBe(false);
 expect(f.panel.ops()).toEqual(firstOps);

 f.panel.reconcileStageApplied(null);
 expect(f.panel.hasUnappliedPreview()).toBe(true);
 expect(f.panel.ops()).toEqual(firstOps);
});
