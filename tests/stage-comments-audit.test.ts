import {expect,test} from 'bun:test';
import {createCanvas} from '@napi-rs/canvas';
import {parseStageComment} from '../src/stage-comment.ts';
import type {Feedback} from '../src/session.ts';
import {commentUI,mark,realCanvasNode,registerCommentCleanup} from './helpers/stage-comment-fixture.ts';

registerCommentCleanup();

test('an empty Canvas encoding refuses the comment and a fresh capture still saves',async()=>{
 const rows:Feedback[]=[];
 let empty=true;
 const ui=commentUI(rows,{canvasFactory:()=>{
  const output=realCanvasNode();
  if(empty)output.toDataURL=()=>'data:,';
  return output;
 }});
 try{
  const canvas=Object.assign(createCanvas(100,100),{
   getBoundingClientRect:()=>({left:0,top:0,width:100,height:100}),
  });
  Object.assign(ui.pane,{querySelectorAll:()=>[]});
  ui.pose.capture={pane:ui.pane,images:true,canvas,backend:'canvas2d'};
  const capture=async()=>{
   ui.down();
   await ui.up();
   const form=ui.pane.children.find(node=>node.className.includes('stage-comment-composer'))!;
   form.children[0]!.value='Check the cuff';
   return await form.onsubmit!({preventDefault(){}});
  };
  expect(await capture()).toBe(false);
  expect(rows).toHaveLength(0);
  expect(ui.changes()).toBe(0);
  expect(ui.errors.at(-1)).toStartWith('COMMENT_CROP_UNAVAILABLE:');
  expect(ui.tool.draft()).toBe(true);

  ui.escape();
  empty=false;
  expect(await capture()).toBe(true);
  expect(rows).toHaveLength(1);
  expect(ui.changes()).toBe(1);
  expect(parseStageComment((rows[0]!.context as {comment:unknown}).comment).crop.png)
   .toStartWith('data:image/png;base64,');
 }finally{ui.cleanup();}
});

test('nonfinite pointer coordinates never start a capture or a draft',()=>{
 const ui=commentUI();
 try{
  ui.toggle.onclick?.();
  for(const clientX of [NaN,Infinity,-Infinity]){
   ui.pane.dispatch('pointerdown',{clientX,clientY:50,pointerId:7,isPrimary:true,button:0,target:ui.pane});
   expect(ui.pane.hasPointerCapture(7)).toBe(false);
   expect(ui.tool.draft()).toBe(false);
  }
  expect(ui.changes()).toBe(0);
 }finally{ui.cleanup();}
});

test('a parsed region must have its own finite width before it can appear as a saved pin',()=>{
 const held=mark({sourceHash:'a'.repeat(64)});
 const corrupt={...held,world:Object.assign(Object.create({width:0}),{x:0,y:0,height:0})};
 const rows=[{id:'bad',summary:'Malformed region',context:{comment:corrupt}},{id:'ok',summary:'Valid region',context:{comment:held}}];
 const ui=commentUI(rows,{inline:true});
 try{
  const items=ui.list().children.filter(node=>node.className==='stage-comment-item');
  expect(items.map(node=>node.dataset.commentId)).toEqual(['ok']);
 }finally{ui.cleanup();}
});
