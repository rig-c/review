import {expect,test} from 'bun:test';
import {createCanvas} from '@napi-rs/canvas';
import {commentUI,mark,realCanvasNode,registerCommentCleanup} from './helpers/stage-comment-fixture.ts';

registerCommentCleanup();

for(const inline of [false,true])test('#614 '+(inline?'inline':'overlay')+' composer keeps chip edits atomic when codec validation fails after changing its candidate',async()=>{
 const original={id:'issue',summary:'Original owner words',parts:['body','front']};
 const rows=[structuredClone(original)];
 let rejectUpdate=true;
 const codec:import('../web/stage-comments.ts').CommentCodec<typeof original,any>={
  read:()=>({...mark({sourceHash:'a'.repeat(64)}),mode:'animate'}),signature:pose=>pose.camera,matches:()=>true,label:row=>row.summary,
  chips:(_pose,_screen,row)=>({selected:row?.parts??['body'],candidates:['body','front']}),
  create:async()=>{throw Error('Unexpected creation');},
  update:async(row,summary,parts)=>{
   row.summary=summary;row.parts=parts??[];
   await Promise.resolve();
   if(rejectUpdate)throw Error('PARTS_COMMENT_OUT_OF_BOUNDS');
   return row;
  },
 };
 const ui=commentUI(rows,{inline,codec});
 try{
  const row=ui.list().children.find(node=>node.className==='stage-comment-item')!;
  await row.children[0]!.onclick!();
  const composer=ui.pane.children.find(node=>node.className.includes('stage-comment-composer'))!;
  const group=()=>composer.children.find(node=>node.className==='stage-comment-parts')!;
  expect(group().getAttribute('aria-label')).toBe('Issue parts');
  composer.children[0]!.value='Changed owner words';
  group().children.find(node=>node.textContent==='body')!.onclick!();
  expect(group().children.filter(node=>node.getAttribute('aria-pressed')==='true').map(node=>node.textContent)).toEqual(['front']);
  await composer.onsubmit!({preventDefault(){}});
  expect(rows).toEqual([original]);expect(ui.changes()).toBe(0);
  expect(composer.children.find(node=>node.getAttribute('role')==='alert')!.textContent).toContain('PARTS_COMMENT_OUT_OF_BOUNDS');
  group().children.find(node=>node.textContent==='body')!.onclick!();rejectUpdate=false;
  await composer.onsubmit!({preventDefault(){}});
  expect(rows).toEqual([{...original,summary:'Changed owner words'}]);expect(ui.changes()).toBe(1);
  expect(ui.list().children.filter(node=>node.className==='stage-comment-item')).toHaveLength(1);
  expect(ui.workspace.children.filter(node=>node.id==='stage-comment-list')).toHaveLength(inline?0:1);
  expect(ui.side.children.filter(node=>node.id==='stage-comment-list')).toHaveLength(inline?1:0);
 }finally{ui.cleanup();}
});

test('#614 only the latest overlapping issue restore owns pane visibility and composer lifetime',async()=>{
 const first={id:'first',summary:'First',context:{comment:mark({sourceHash:'a'.repeat(64)})}};
 const second={...first,id:'second',summary:'Second'};
 const releases:(()=>void)[]=[];
 const ui=commentUI([first,second],{inline:true,restoreImpl:()=>new Promise<void>(resolve=>releases.push(resolve))});
 try{
  ui.pane.style.visibility='visible';
  const buttons=ui.list().children.filter(node=>node.className==='stage-comment-item').map(row=>row.children[0]!);
  const older=buttons[0]!.onclick!(),newer=buttons[1]!.onclick!();
  expect(releases).toHaveLength(2);expect(ui.pane.style.visibility).toBe('hidden');
  releases[0]!();await older;
  expect(ui.pane.style.visibility).toBe('hidden');
  expect(ui.pane.children.filter(node=>node.className.includes('stage-comment-composer'))).toHaveLength(0);
  releases[1]!();await newer;
  expect(ui.pane.style.visibility).toBe('visible');
  const composers=ui.pane.children.filter(node=>node.className.includes('stage-comment-composer'));
  expect(composers).toHaveLength(1);expect(composers[0]!.children[0]!.value).toBe('Second');
  const pending=buttons[0]!.onclick!();expect(releases).toHaveLength(3);ui.tool.dispose();
  releases[2]!();await pending;
  expect(ui.pane.children.filter(node=>node.className.includes('stage-comment-composer'))).toHaveLength(0);
 }finally{ui.cleanup();}
});


test('#715 native general comments use the same composer for multiple rows, editing, deleting and Escape',async()=>{
 const rows:any[]=[],ui=commentUI(rows,{inline:true,general:true});
 try{
  const add=()=>ui.list().children.find(n=>n.dataset.commentGeneral==='')!;
  const composer=()=>ui.list().children.find(n=>n.className.includes('stage-comment-composer'))!;
  for(const text of ['first record comment','둘째 코멘트']){add().onclick!();composer().children[0]!.value=text;await composer().onsubmit!({preventDefault(){}});}
  expect(rows.map(row=>row.summary)).toEqual(['first record comment','둘째 코멘트']);
  expect(rows.every(row=>Object.keys(row).sort().join(',')==='id,summary')).toBe(true);
  expect(ui.pane.children.filter(n=>n.className.includes('composer'))).toHaveLength(0);
  const row=()=>ui.list().children.find(n=>n.className==='stage-comment-item')!;
  await row().children[0]!.onclick!();composer().children[0]!.value='edited';await composer().onsubmit!({preventDefault(){}});
  expect(rows[0].summary).toBe('edited');
  await row().children[0]!.onclick!();composer().children.find(n=>n.className==='stage-comment-delete')!.onclick!();
  expect(rows.map(row=>row.summary)).toEqual(['둘째 코멘트']);
  add().onclick!();expect(ui.tool.draft()).toBe(true);ui.escape();expect(ui.tool.draft()).toBe(false);
  expect(ui.errors).toEqual([]);expect(ui.restores()).toBe(0);
 }finally{ui.cleanup();}
});

test('#831 shared comment list writes adds, edits and deletes to the general backing rows',async()=>{
 const pinned=[{id:'pin',summary:'Pinned',target:{kind:'rig',name:'probe'},context:{comment:mark({sourceHash:'a'.repeat(64)})}}];
 const generalRows=[{id:'general',summary:'General before edit'}];
 const original=structuredClone(pinned);
 const ui=commentUI(pinned,{inline:true,general:true,generalRows});
 try{
  const list=()=>ui.list().children;
  const composer=()=>list().find(node=>node.className.includes('stage-comment-composer'))!;
  const rowIds=()=>list().flatMap(node=>node.dataset.commentId?[node.dataset.commentId]:[]);
  ui.toggle.onclick?.();
  expect(rowIds()).toEqual(['pin','general']);
  const openGeneral=async()=>{await list().find(node=>node.dataset.commentId==='general')!.children[0]!.onclick!();};
  await openGeneral();
  composer().children[0]!.value='Edited general';
  await composer().onsubmit!({preventDefault(){}});
  expect(generalRows).toEqual([{id:'general',summary:'Edited general'}]);
  await openGeneral();
  composer().children.find(node=>node.className==='stage-comment-delete')!.onclick!();
  expect(generalRows).toEqual([]);
  expect(rowIds()).toEqual(['pin']);
  list().find(node=>node.dataset.commentGeneral==='')!.onclick!();
  composer().children[0]!.value='Second general';
  await composer().onsubmit!({preventDefault(){}});
  expect(generalRows.map(row=>row.summary)).toEqual(['Second general']);
  expect(pinned).toEqual(original);
  expect(ui.errors).toEqual([]);
 }finally{ui.cleanup();}
});

test('#831 restored general comments enforce locked, refusal and busy guards on edit and delete',async()=>{
 const generalRows=[{id:'restored',summary:'Restored draft'}];
 let locked=false,blocked=false,refusal:string|null='JOB_DISPLAY_MISMATCH';
 const ui=commentUI([],{inline:true,general:true,generalRows,
  generalRefusal:()=>refusal,blocked:()=>blocked,locked:()=>locked});
 try{
  const list=()=>ui.list().children;
  await list().find(node=>node.dataset.commentId==='restored')!.children[0]!.onclick!();
  const composer=list().find(node=>node.className.includes('stage-comment-composer'));
  if(!composer)throw new Error('Restored general comment did not open its composer');
  const field=composer.children[0]!;
  expect(field.readOnly).toBe(true);
  field.value='Edit while refused';
  await composer.onsubmit!({preventDefault(){}});
  expect(generalRows[0]!.summary).toBe('Restored draft');
  refusal=null;

  const remove=composer.children.find(node=>node.className==='stage-comment-delete')!;
  locked=true;remove.onclick!();
  expect(composer.children[2]!.textContent).toContain('COMMENT_SUBMITTED');
  locked=false;
  refusal='JOB_DISPLAY_MISMATCH';remove.onclick!();
  expect(composer.children[2]!.textContent).toContain('JOB_DISPLAY_MISMATCH');
  refusal=null;
  blocked=true;remove.onclick!();
  expect(composer.children[2]!.textContent).toContain('COMMENT_BUSY');
  blocked=false;
  expect(generalRows).toEqual([{id:'restored',summary:'Restored draft'}]);
  expect(ui.changes()).toBe(0);

  remove.onclick!();
  expect(generalRows).toEqual([]);
  expect(list().some(node=>node.dataset.commentId==='restored')).toBe(false);
  expect(ui.changes()).toBe(1);
 }finally{ui.cleanup();}
});

for(const noPicture of [false,true])test('#828 top entry and C reveal the existing list; image-free subjects never enter pin mode '+noPicture,()=>{
 let opens=0;const ui=commentUI([],{inline:true,general:true,noPicture,openList:()=>{opens++;}});
 try{ui.toggle.onclick?.();expect(opens).toBe(1);expect(ui.tool.active()).toBe(!noPicture);if(!noPicture){ui.key('c');expect(ui.tool.active()).toBe(false);}ui.key('c');expect(opens).toBe(2);expect(ui.tool.active()).toBe(!noPicture);expect(ui.list().children.some(node=>node.textContent==='Add general comment')).toBe(true);expect(ui.list().children[0]!.textContent).toBe('Comments');}finally{ui.cleanup();}
});

test('#848 comment save waits for the host draft transaction before closing the composer',async()=>{
 let release!:()=>void,started!:()=>void;
 const savingStarted=new Promise<void>(resolve=>{started=resolve;});
 const durable=new Promise<void>(resolve=>{release=resolve;});
 const rows:any[]=[];
 const ui=commentUI(rows,{changedImpl:()=>{started();return durable;},canvasFactory:()=>realCanvasNode(100,100)});
 const canvas=createCanvas(100,100);
 (canvas as any).getBoundingClientRect=()=>({left:0,top:0,width:100,height:100});
 ui.pose.capture={pane:ui.pane,images:true,canvas,backend:'canvas2d'};
 (ui.pane as any).querySelectorAll=()=>[];
 try{
  ui.down();await ui.up();
  const composer=ui.pane.children.find(node=>node.className.includes('stage-comment-composer'))!;
  composer.children[0]!.value='Saved before reconnect';
  const saving=composer.onsubmit!({preventDefault(){}});
  await savingStarted;
  expect(ui.errors).toEqual([]);
  expect(ui.changes()).toBe(1);
  expect(rows).toHaveLength(1);
  expect(ui.pane.children).toContain(composer);
  release();await saving;
  expect(ui.pane.children).not.toContain(composer);
 }finally{release();ui.cleanup();}
});

test('#848 general comment ignores a second submit while the draft write is pending',async()=>{
 let release!:()=>void;
 const durable=new Promise<void>(resolve=>{release=resolve;});
 const rows:any[]=[],ui=commentUI(rows,{inline:true,general:true,changedImpl:()=>durable});
 let first:Promise<void>|undefined,second:Promise<void>|undefined;
 try{
  ui.list().children.find(node=>node.dataset.commentGeneral==='')!.onclick!();
  const composer=ui.list().children.find(node=>node.className.includes('stage-comment-composer'))!;
  composer.children[0]!.value='One general comment';
  first=composer.onsubmit!({preventDefault(){}});
  second=composer.onsubmit!({preventDefault(){}});
  expect(rows.map(row=>row.summary)).toEqual(['One general comment']);
  expect(ui.changes()).toBe(1);
  release();await Promise.all([first,second]);
  expect(ui.list().children).not.toContain(composer);
  expect(ui.errors).toEqual([]);
 }finally{release();await Promise.all([first,second]);ui.cleanup();}
});
