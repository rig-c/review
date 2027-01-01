import {expect,test} from 'bun:test';
import {commentUI,mark,registerCommentCleanup} from './helpers/stage-comment-fixture.ts';

registerCommentCleanup();

test('idle frames skip unchanged toggle and refusal writes and still repair stale state',()=>{
 const ui=commentUI();
 try{
  const note=ui.toggle.children.find(node=>node.id==='stage-comment-refusal')!;
  const writes:string[]=[];
  const set=ui.toggle.setAttribute.bind(ui.toggle);
  ui.toggle.setAttribute=(key,value)=>{writes.push(key);set(key,value);};
  let disabled=ui.toggle.disabled,hidden=note.hidden;
  Object.defineProperty(ui.toggle,'disabled',{get:()=>disabled,set:value=>{writes.push('disabled');disabled=value;}});
  Object.defineProperty(note,'hidden',{get:()=>hidden,set:value=>{writes.push('hidden');hidden=value;}});
  ui.tick();ui.tick();ui.tick();
  expect(writes).toEqual([]);
  disabled=true;hidden=false;set('aria-busy','true');
  ui.tick();
  expect([disabled,hidden,ui.toggle.getAttribute('aria-busy')]).toEqual([false,true,'false']);
  expect(writes.sort()).toEqual(['aria-busy','disabled','hidden']);
 }finally{ui.cleanup();}
});

test('capture ignores nonfinite pointers and empty panes but clips a finite drag to its edge',async()=>{
 const ui=commentUI();
 try{
  ui.toggle.onclick!();
  const pointer=(clientX:number,clientY:number)=>({clientX,clientY,pointerId:7,button:0,isPrimary:true,
   target:ui.pane,preventDefault(){},stopImmediatePropagation(){}});
  for(const value of [NaN,Infinity,-Infinity]){
   ui.pane.dispatch('pointerdown',pointer(value,10));
   expect(ui.pane.hasPointerCapture(7)).toBe(false);
   ui.pane.dispatch('pointerdown',pointer(10,value));
   expect(ui.tool.draft()).toBe(false);
  }
  ui.pane.clientHeight=0;
  ui.down();
  expect(ui.tool.draft()).toBe(false);
  ui.pane.clientHeight=100;
  ui.pose.projection={clip:{x:0,y:0,width:100,height:100},paneToWorld:(p:unknown)=>p};
  ui.down();
  ui.pane.dispatch('pointermove',pointer(NaN,10));
  ui.pane.dispatch('pointermove',pointer(-10,150));
  await ui.up();
  ui.tick();
  const region=ui.pane.children.find(node=>node.className==='stage-comment-layer')!.children[0]!;
  expect(region.style).toMatchObject({left:'0px',top:'50px',width:'50px',height:'50px'});
 }finally{ui.cleanup();}
});

test('a malformed frame index refuses a new rig comment before waiting for pixel evidence',async()=>{
 const ui=commentUI();
 try{
  for(const index of [-1,1.5,NaN,Infinity,Number.MAX_SAFE_INTEGER+1]){
   ui.pose.frame.index=index;
   ui.down();await ui.up();
   const form=ui.pane.children.find(node=>node.className.includes('stage-comment-composer'))!;
   form.children[0]!.value='test';
   expect(await ui.tool.commitDraft()).toBe(false);
   expect(ui.errors.at(-1)).toContain('COMMENT_FRAME_UNAVAILABLE');
   ui.escape();
  }
  expect(ui.changes()).toBe(0);
 }finally{ui.cleanup();}
});

test('disposing during a pending restore releases visibility immediately and never reopens a locked mark',async()=>{
 const row={id:'constructor',summary:'Saved',context:{comment:mark({sourceHash:'a'.repeat(64)})}};
 let finish=()=>{};
 const ui=commentUI([row],{inline:true,locked:()=>true,restoreImpl:()=>new Promise<void>(resolve=>{finish=resolve;})});
 try{
  ui.pane.style.visibility='visible';
  const pending=ui.list().children.find(node=>node.dataset.commentId===row.id)!.children[0]!.onclick!();
  expect(ui.pane.style.visibility).toBe('hidden');
  ui.tool.dispose();
  expect(ui.pane.style.visibility).toBe('visible');
  ui.pane.style.visibility='inherit';
  finish();await pending;
  expect(ui.pane.style.visibility).toBe('inherit');
  expect(ui.pane.children).toHaveLength(0);
 }finally{finish();ui.cleanup();}
});

test('sparse general rows retain their actual IDs, locked state and delete target',async()=>{
 const rows=Array<{id:string;summary:string}>(3);
 rows[1]={id:'__proto__',summary:'Frozen'};
 rows[2]={id:'toString',summary:'Draft'};
 const ui=commentUI([],{inline:true,general:true,generalRows:rows,locked:id=>id==='__proto__'});
 try{
  const items=ui.list().children.filter(node=>node.className==='stage-comment-item');
  expect(items.map(node=>node.dataset.commentId)).toEqual(['__proto__','toString']);
  const composer=()=>ui.list().children.find(node=>node.className.includes('stage-comment-composer'))!;
  await items[0]!.children[0]!.onclick!();
  expect(composer().children[0]!.readOnly).toBe(true);
  ui.escape();
  await items[1]!.children[0]!.onclick!();
  composer().children.find(node=>node.className==='stage-comment-delete')!.onclick!();
  expect(rows).toHaveLength(2);
  expect(rows[1]!.summary).toBe('Frozen');
  expect(ui.changes()).toBe(1);
 }finally{ui.cleanup();}
});

test('one list pass and one pin pass per mount or resume, and fresh reads on later frames',()=>{
 let reads=0;
 const ui=commentUI([{id:'a',summary:'First'}],{inline:true,codec:{
  read:()=>{reads++;return mark({sourceHash:'a'.repeat(64)});},signature:pose=>pose.camera,
  matches:()=>true,label:row=>row.summary,create:async()=>{throw Error('unexpected creation');},
 }});
 try{
  expect(reads).toBe(2);
  ui.tool.suspend();ui.tool.resume();
  expect(reads).toBe(4);
  ui.tick();
  expect(reads).toBe(5);
 }finally{ui.cleanup();}
});

test('a superseded pause cannot report a later refusal or release the newer drag',async()=>{
 let blocked=false;
 const ui=commentUI([],{blocked:()=>blocked});
 try{
  ui.down();
  const first=ui.up();
  ui.down();
  blocked=true;
  await first;
  expect(ui.errors).toEqual([]);
  expect(ui.tool.draft()).toBe(true);
  expect(ui.pane.hasPointerCapture(7)).toBe(true);
  blocked=false;
  await ui.up();
  expect(ui.tool.draft()).toBe(true);
  expect(ui.pane.hasPointerCapture(7)).toBe(false);
 }finally{ui.cleanup();}
});

test('dispose removes capture mode from a reused video pane and preserves a newer toggle binding',()=>{
 const ui=commentUI();
 try{
  ui.down();
  expect(ui.pane.className).toContain('stage-comment-mode');
  const newer=()=>{};
  ui.toggle.onclick=newer;
  ui.tool.dispose();
  expect(ui.pane.className).not.toContain('stage-comment-mode');
  expect(ui.tool.active()).toBe(false);
  expect(ui.toggle.onclick).toBe(newer);
 }finally{ui.cleanup();}
});
