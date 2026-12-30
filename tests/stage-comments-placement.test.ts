import {boxesIntersect} from '../web/label-placement.ts';
import {expect,test} from 'bun:test';
import {readFile} from 'node:fs/promises';
import {createCanvas} from '@napi-rs/canvas';
import {bindPan,panSpaceHeld} from '../web/view-controls.ts';
import {commentUI,mark,row,realCanvasNode,registerCommentCleanup} from './helpers/stage-comment-fixture.ts';

registerCommentCleanup();

test('#1363 B: pair composer constrains the saved interval by the captured side, clip and pin; target and submitted evidence stay fixed',async()=>{
 const rows:any[]=[],bounds:unknown[]=[],locked=new Set<string>();
 const ui=commentUI(rows,{canvasFactory:realCanvasNode,locked:id=>locked.has(id),
  compare:{view:'b',lastFrame:(side,animation)=>{bounds.push([side,animation]);return side==='b'?6:1;}}});
 try{
  const canvas=Object.assign(createCanvas(100,100),{getBoundingClientRect:()=>({left:0,top:0,width:100,height:100})});
  Object.assign(ui.pane,{querySelectorAll:()=>[]});
  Object.assign(ui.pose,{frame:{index:3,basis:'producer'},time:.5,posed:{order:[
   row('back',0,[-1,-1,10,-1,-1,10]),row('topmost',3,[-1,-1,10,-1,-1,10])]},
   capture:{pane:ui.pane,images:true,canvas,backend:'canvas2d'}});
  const composer=()=>ui.pane.children.find(node=>node.className.includes('stage-comment-composer'))!;
  const anchor=()=>composer().children.find(node=>node.className==='stage-comment-anchor')!;
  const endpoints=()=>[anchor().querySelector('#feedback-start')!,anchor().querySelector('#feedback-end')!] as const;
  const save=()=>composer().onsubmit!({preventDefault(){}});
  ui.down();await ui.up();
  const [start,end]=endpoints();
  expect(bounds).toEqual([['b','idle']]);
  expect([start.value,end.value,start.max,end.min,end.max]).toEqual(['3','3','3','3','6']);
  expect(anchor().children.map(node=>node.id)).toEqual(['feedback-start','feedback-end','feedback-range-hint']);
  expect(ui.tool.draft()).toBe(true);
  composer().children[0]!.value='Named bone behind the topmost slot';
  for(const [from,to,error] of [
   ['','3','Enter nonnegative integer'],['1.5','3','Enter nonnegative integer'],
   ['4','2','Enter nonnegative integer'],['0','2','COMMENT_CONTEXT_MISMATCH'],
   ['4','5','COMMENT_CONTEXT_MISMATCH'],['0','7','beyond clip last frame 6'],
  ]){
   start.value=from!;end.value=to!;
   expect(await save()).toBe(false);
   expect(ui.errors.at(-1)).toContain(error!);
   expect(rows).toHaveLength(0);
  }
  // A newly presented frame/pose must not rebind the already captured composer.
  Object.assign(ui.pose,{frame:{index:5,basis:'producer'},time:.8,posed:{order:[]}});
  start.value='1';end.value='4';
  expect(await save()).toBe(true);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({side:'b',target:{kind:'slot',name:'topmost'},category:'defect',frameStart:1,frameEnd:4,
   context:{time:.5,frame:3,interval:{frameStart:1,frameEnd:4,inclusive:true},comment:{viewport:'b',frame:{index:3,basis:'producer'}}}});
  const originalMark=structuredClone(rows[0].context.comment);
  const go=()=>ui.list().children.find(node=>node.dataset.commentId===rows[0].id)!.children[0]!.onclick!();
  await go();
  expect(endpoints().map(node=>node.value)).toEqual(['1','4']);
  endpoints()[1].value='6';
  expect(await save()).toBe(true);
  expect(rows[0].target).toEqual({kind:'slot',name:'topmost'});
  expect(rows[0].context.interval).toEqual({frameStart:1,frameEnd:6,inclusive:true});
  expect(rows[0].context.comment).toEqual(originalMark);
  locked.add(rows[0].id);
  const snapshot=structuredClone(rows[0]);
  await go();
  expect(endpoints().every(node=>node.disabled)).toBe(true);
  expect(composer().children.some(node=>node.className==='stage-comment-delete')).toBe(false);
  expect(await save()).toBe(false);
  expect(ui.errors.at(-1)).toContain('COMMENT_SUBMITTED');
  expect(rows[0]).toEqual(snapshot);
 }finally{ui.cleanup();}
});

test('#1363 B: decoded reference-basis pins keep one frame and never mount producer range inputs',async()=>{
 for(const view of ['a','b','reference'] as const){
  const rows:any[]=[],ui=commentUI(rows,{canvasFactory:realCanvasNode,
   compare:{view,lastFrame:()=>{throw Error('decoded reference frames have no producer range');}}});
  try{
   const canvas=Object.assign(createCanvas(100,100),{getBoundingClientRect:()=>({left:0,top:0,width:100,height:100})});
   Object.assign(ui.pane,{querySelectorAll:()=>[]});
   Object.assign(ui.pose,{frame:{index:30,basis:'reference'},capture:{pane:ui.pane,images:true,canvas,backend:'canvas2d'}});
   ui.down();await ui.up();
   const composer=ui.pane.children.find(node=>node.className.includes('stage-comment-composer'))!;
   expect(composer.children.some(node=>node.className==='stage-comment-anchor')).toBe(false);
   composer.children[0]!.value='Decoded frame evidence';
   expect(await composer.onsubmit!({preventDefault(){}})).toBe(true);
   expect(rows[0]).toMatchObject({frameStart:30,frameEnd:30,context:{frame:null,comment:{viewport:view,frame:{index:30,basis:'reference'}}}});
  }finally{ui.cleanup();}
 }
});

test('comment list overlay lives outside the measured workspace stage chrome',()=>{const ui=commentUI();try{expect(ui.workspace.children).toHaveLength(1);expect(ui.workspace.children[0]!.className).toContain('stage-comment-list');}finally{ui.cleanup();}});
test('#1283 pointed comments only carry a turn snapshot when the pose has an override',async()=>{
 const engaged={schema:'rig-review-turn/1',values:{yaw:7.25},held:false,smoothing:20};
 for(const turn of [null,engaged,{...engaged,held:true}]){
  const rows:any[]=[],ui=commentUI(rows,{canvasFactory:realCanvasNode});
  const canvas=Object.assign(createCanvas(100,100),{getBoundingClientRect:()=>({left:0,top:0,width:100,height:100})});
  try{
   Object.assign(ui.pane,{querySelectorAll:()=>[]});
   ui.pose.capture={pane:ui.pane,images:true,canvas,backend:'canvas2d'};
   ui.pose.turn=turn;
   ui.down();await ui.up();
   const composer=ui.pane.children.find(node=>node.className.includes('stage-comment-composer'))!;
   composer.children[0]!.value='Jaw alignment';
   await composer.onsubmit!({preventDefault(){}});
   expect(rows).toHaveLength(1);
   if(turn)expect(rows[0].context.turn).toEqual(turn);
   else expect(rows[0].context).not.toHaveProperty('turn');
  }finally{ui.cleanup();}
 }
});
test('#284: open comment list tracks wrapped view bar bottom across widths and languages; planted fixed top:55px covers wrapped rows',()=>{
 const ui=commentUI();
 try{
  let barBottom=122;
  (ui.workspace as any).getBoundingClientRect=()=>({left:264,top:72,right:900,bottom:900,width:636,height:828});
  (ui.toggle as any).closest=()=>null;
  // Rebind toolbar rect through workspace's first-pass toolbar reference in commentUI:
  const toolbarRect=()=>({left:264,top:72,right:900,bottom:barBottom,width:636,height:barBottom-72});
  // commentUI's toolbar is the node whose closest('main') is ui.workspace; patch Node.prototype.getBoundingClientRect for that toolbar via ui.list()'s sibling/owner check:
  const origRect=Object.getPrototypeOf(ui.workspace).getBoundingClientRect;
  Object.getPrototypeOf(ui.workspace).getBoundingClientRect=function(){return this===ui.workspace?{left:264,top:72,right:900,bottom:900,width:636,height:828}:toolbarRect();};
  try{
   ui.toggle.onclick?.();
   expect(ui.list().hidden).toBe(false);
   expect(ui.list().style.top).toBe('55px');
   // 900x900 English wraps to 3 rows (bottom: 184, height: 112) -> list top becomes 117px (screen y=189 > 184).
   barBottom=184;
   ui.tick();
   expect(ui.list().style.top).toBe('117px');
   expect(72+parseFloat(ui.list().style.top)).toBeGreaterThan(barBottom);
   // 900x900 Korean wraps to 2 rows (bottom: 149, height: 77) -> list top becomes 82px (screen y=154 > 149).
   barBottom=149;
   ui.tick();
   expect(ui.list().style.top).toBe('82px');
   expect(72+parseFloat(ui.list().style.top)).toBeGreaterThan(barBottom);
   // Planted pre-#284 fixed top:55px (screen y=127) fails the non-overlap gate on both 3-row en and 2-row ko wrapped bars.
   const clearsBar=(listTopPx:number,viewbarTop:number,viewbarBottom:number)=>viewbarTop+listTopPx>=viewbarBottom;
   expect(clearsBar(parseFloat('117px'),72,184)).toBe(true);
   expect(clearsBar(parseFloat('82px'),72,149)).toBe(true);
   expect(clearsBar(55,72,184)).toBe(false);
   expect(clearsBar(55,72,149)).toBe(false);
  }finally{
   Object.getPrototypeOf(ui.workspace).getBoundingClientRect=origRect;
  }
 }finally{ui.cleanup();}
});
test('actual stage comment painter hides a mark on a different animation at the same frame/time/turn',()=>{
 const c=mark({sourceHash:'a'.repeat(64)});c.animation='idle';const ui=commentUI([{id:'one',summary:'spot',context:{comment:c}}]);try{const layer=ui.pane.children[0]!;expect(layer.children).toHaveLength(2);ui.pose.animation='other';ui.tick();expect(layer.children).toHaveLength(0);ui.pose.animation='idle';ui.tick();expect(layer.children).toHaveLength(2);}finally{ui.cleanup();}
});
test('actual painter isolates setup and animate at identical animation, time, turn and camera',()=>{
 const c=mark({sourceHash:'a'.repeat(64)});c.animation='idle';const ui=commentUI([{id:'one',summary:'spot',context:{comment:c}}]);try{
 const held=JSON.stringify({...ui.pose,mode:undefined}),layer=ui.pane.children[0]!;expect(layer.children).toHaveLength(2);
 ui.pose.mode='setup';ui.tick();expect(layer.children).toHaveLength(0);expect(JSON.stringify({...ui.pose,mode:undefined})).toBe(held);
 ui.pose.mode='animate';ui.tick();expect(layer.children).toHaveLength(2);
 ui.down();expect(ui.pane.hasPointerCapture(7)).toBe(true);ui.pose.mode='setup';ui.tick();expect(ui.pane.hasPointerCapture(7)).toBe(false);expect(ui.tool.draft()).toBe(false);
 }finally{ui.cleanup();}
});
test('actual Escape, window blur and disposal release only the comment drag own pointer capture',()=>{
 for(const action of ['escape','blur','dispose'] as const){const ui=commentUI();try{ui.pane.setPointerCapture(99);ui.down();expect(ui.pane.hasPointerCapture(7)).toBe(true);if(action==='dispose')ui.tool.dispose();else ui[action]();expect(ui.pane.hasPointerCapture(7)).toBe(false);expect(ui.pane.hasPointerCapture(99)).toBe(true);}finally{ui.cleanup();}}
});

test('#897 Escape keeps comment mode and list open in all four cases, and Space-drag / right-drag pan through shared Space state',async()=>{
 const rows:any[]=[],lockedIds=new Set<string>();
 const canvas=createCanvas(100,100);(canvas as any).getBoundingClientRect=()=>({left:0,top:0,width:100,height:100});
 const ui=commentUI(rows,{locked:id=>lockedIds.has(id),canvasFactory:()=>realCanvasNode(100,100)});
 (ui.pane as any).querySelectorAll=()=>[];
 ui.pose.capture={pane:ui.pane,images:true,canvas,backend:'canvas2d'};
 const pans:[number,number][]=[];
 const disposePan=bindPan(ui.pane as any,(dx,dy)=>pans.push([dx,dy]),panOnly=>!ui.tool.active()||!!panOnly);
 try{
  ui.toggle.onclick?.();
  expect(ui.tool.active()).toBe(true);
  expect(ui.list().hidden).toBe(false);
  // 1. Escape with nothing open leaves mode on.
  ui.escape();
  expect(ui.tool.active()).toBe(true);
  expect(ui.list().hidden).toBe(false);
  // 2. Escape on a pending drag drops the drag and keeps mode on.
  ui.down();
  expect(ui.tool.draft()).toBe(true);
  ui.escape();
  expect(ui.tool.draft()).toBe(false);
  expect(ui.tool.active()).toBe(true);
  expect(ui.list().hidden).toBe(false);
  // 3. Escape on a new draft drops the draft and keeps mode on (both form and document Escape).
  ui.down();await ui.up();
  let composer=ui.pane.children.find(n=>n.className.includes('stage-comment-composer'))!;
  expect(composer).toBeDefined();
  composer.onkeydown!({key:'Escape',preventDefault(){},stopPropagation(){}});
  expect(ui.pane.children.some(n=>n.className.includes('stage-comment-composer'))).toBe(false);
  expect(ui.tool.active()).toBe(true);
  expect(ui.list().hidden).toBe(false);
  // Save one comment, then test editable and read-only Escape.
  ui.down();await ui.up();
  composer=ui.pane.children.find(n=>n.className.includes('stage-comment-composer'))!;
  composer.children[0]!.value='Original summary';
  await composer.onsubmit!({preventDefault(){}});
  expect(rows).toHaveLength(1);
  const item=ui.list().children.find(n=>n.className==='stage-comment-item')!;
  await item.children[0]!.onclick!();
  composer=ui.pane.children.find(n=>n.className.includes('stage-comment-composer'))!;
  composer.children[0]!.value='Unsaved edit';
  ui.escape();
  expect(ui.pane.children.some(n=>n.className.includes('stage-comment-composer'))).toBe(false);
  expect(rows[0].summary).toBe('Original summary');
  expect(ui.tool.active()).toBe(true);
  expect(ui.list().hidden).toBe(false);
  lockedIds.add(rows[0].id);
  await item.children[0]!.onclick!();
  composer=ui.pane.children.find(n=>n.className.includes('stage-comment-composer'))!;
  expect(composer.children[0]!.readOnly).toBe(true);
  ui.escape();
  expect(ui.pane.children.some(n=>n.className.includes('stage-comment-composer'))).toBe(false);
  expect(ui.tool.active()).toBe(true);
  expect(ui.list().hidden).toBe(false);
  // Space-drag and right-drag pan in comment mode without creating a mark, and clicking a pin after releasing Space still opens it even when pointer capture prevented a pin-targeted click on the Space-drag.
  lockedIds.clear();
  const pin=ui.pane.children.find(n=>n.className==='stage-comment-layer')!.children.find(n=>n.className.includes('stage-comment-pin'))!;
  const pinTarget={closest:(sel:string)=>sel.includes('.stage-comment-pin')||sel.includes('button')?pin:null};
  (globalThis.document as any).dispatch('keydown',{key:' ',code:'Space',target:{},preventDefault(){}});
  expect(panSpaceHeld()).toBe(true);
  ui.pane.dispatch('pointerdown',{button:0,isPrimary:true,pointerId:11,clientX:10,clientY:10,target:pinTarget,preventDefault(){},stopImmediatePropagation(){}});
  ui.pane.dispatch('pointermove',{button:-1,isPrimary:true,pointerId:11,clientX:35,clientY:25,target:pinTarget,preventDefault(){},stopImmediatePropagation(){}});
  await ui.pane.emit('pointerup',{button:0,isPrimary:true,pointerId:11,clientX:35,clientY:25,target:pinTarget,preventDefault(){},stopImmediatePropagation(){}});
  (globalThis.window as any).dispatch('keyup',{key:' ',code:'Space'});
  expect(panSpaceHeld()).toBe(false);
  expect(pans).toEqual([[25,15]]);
  expect(ui.tool.draft()).toBe(false);
  // Next ordinary click on that pin (after bindPan pointer capture swallowed the Space-drag's pin click target) is not suppressed.
  ui.pane.dispatch('pointerdown',{button:0,isPrimary:true,pointerId:13,clientX:10,clientY:10,target:pinTarget,preventDefault(){},stopImmediatePropagation(){}});
  await ui.pane.emit('pointerup',{button:0,isPrimary:true,pointerId:13,clientX:10,clientY:10,target:pinTarget,preventDefault(){},stopImmediatePropagation(){}});
  let pinClickStopped=false;
  ui.pane.dispatch('click',{isTrusted:true,detail:1,target:pinTarget,preventDefault(){pinClickStopped=true;},stopImmediatePropagation(){pinClickStopped=true;}});
  expect(pinClickStopped).toBe(false);
  // Right-drag without Space and with Space.
  for(const hold of [false,true]){
   if(hold)(globalThis.document as any).dispatch('keydown',{key:' ',code:'Space',target:{},preventDefault(){}});
   ui.pane.dispatch('pointerdown',{button:2,isPrimary:true,pointerId:12,clientX:35,clientY:25,target:pinTarget,preventDefault(){},stopImmediatePropagation(){}});
   ui.pane.dispatch('pointermove',{button:-1,isPrimary:true,pointerId:12,clientX:20,clientY:15,target:pinTarget,preventDefault(){},stopImmediatePropagation(){}});
   await ui.pane.emit('pointerup',{button:2,isPrimary:true,pointerId:12,clientX:20,clientY:15,target:pinTarget,preventDefault(){},stopImmediatePropagation(){}});
   if(hold)(globalThis.window as any).dispatch('keyup',{key:' ',code:'Space'});
  }
  expect(pans).toEqual([[25,15],[-15,-10],[-15,-10]]);
  expect(rows).toHaveLength(1);
 }finally{disposePan();ui.cleanup();}
});

test('#895 actual placement tries aligned top/bottom and never jumps when every placement covers the held pointer',async()=>{
 const source=await readFile('web/stage-comments.ts','utf8'),start=source.indexOf('  const place=()=>'),end=source.indexOf('  let removeBtn:',start);
 expect(start).toBeGreaterThan(0);expect(end).toBeGreaterThan(start);
 const handleStart=source.indexOf('const resizeHandles='),handleEnd=source.indexOf('\n',handleStart);
 const placeSource=new Bun.Transpiler({loader:'ts'}).transformSync(source.slice(handleStart,handleEnd)+'\n'+source.slice(start,end));
 const run=(screen:{x:number;y:number;width:number;height:number},pane:{clientWidth:number;clientHeight:number},geometryDrag:unknown=null,style:Record<string,string>={})=>{
  const form={style,offsetWidth:286,offsetHeight:132,getBoundingClientRect:()=>({width:286})};
  new Function('host','form','pane','screen','general','geometryDrag','workspace','boxesIntersect',placeSource+';place();')({codec:{geometry:true}},form,pane,screen,false,geometryDrag,null,boxesIntersect);
  return form.style;
 };
 const above=run({x:150,y:350,width:300,height:80},{clientWidth:600,clientHeight:500});
 expect(above.left).toBe('150px');expect(above.top).toBe('210px');
 const below=run({x:150,y:50,width:300,height:80},{clientWidth:600,clientHeight:500});
 expect(below.top).toBe('138px');
 // The rectangle fits the stage, but every permitted origin covers this held point.
 const screen={x:140,y:60,width:60,height:40},pane={clientWidth:366,clientHeight:140},style={left:'40px',top:'4px'};
 const held=run(screen,pane,{handle:'move',start:{x:170,y:80},screen:{...screen}},style);
 expect(held.left).toBe('40px');expect(held.top).toBe('4px');
 console.log('COMMENT_PLACEMENT_POINTER_IMPOSSIBLE '+JSON.stringify({pane,composer:{width:286,height:132},pointer:{x:170,y:80},action:'kept existing position'}));
});
