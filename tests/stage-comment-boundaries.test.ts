import {expect,test} from 'bun:test';
import {parseDesignation} from '../src/open-workspace-state.ts';
import {parseStageComment} from '../src/stage-comment.ts';
import type {Feedback} from '../src/session.ts';
import {renderCommentProposals,renderPartsCommentSource,rigStageCommentRefusal,stageCommentGeneral} from '../web/stage-comments.ts';
import {commentUI,mark,registerCommentCleanup} from './helpers/stage-comment-fixture.ts';
import {TestElement} from './helpers/i18n-dom.ts';

registerCommentCleanup();

const hash='a'.repeat(64);
const designation={key:hash,contentHash:hash,cwd:'/work',viewOnly:true,inputs:{input:'/work/input'}};
const reserved=['constructor','__proto__','toString'];

for(const field of ['key','contentHash']){
 test('workspace requires a primitive digest for '+field,()=>{
  expect(parseDesignation(designation)).toEqual(designation);
  expect(()=>parseDesignation({...designation,[field]:[hash]})).toThrow('WORKSPACE_REQUEST_INVALID');
 });
}

test('workspace accepts the maximum input length and rejects longer paths',()=>{
 const parse=(length:number)=>parseDesignation({...designation,inputs:{input:'/'.padEnd(length,'a')}});
 expect(parse(4096).inputs.input).toHaveLength(4096);
 expect(()=>parse(4097)).toThrow('WORKSPACE_REQUEST_INVALID');
});

test('workspace rejects own inherited-name fields at each input level',()=>{
 const project={root:'/work',version:1};
 const inputs={...designation.inputs,project};
 expect(parseDesignation({...designation,inputs}).inputs).toEqual(inputs);
 for(const key of reserved){
  for(const value of [{...designation,[key]:true},{...designation,inputs:{...inputs,[key]:true}},
   {...designation,inputs:{...inputs,project:{...project,[key]:true}}}]){
   expect(()=>parseDesignation(value)).toThrow('WORKSPACE_REQUEST_INVALID');
  }
 }
});

test('stage mark JSON round trip distinguishes reserved values from own metadata keys',()=>{
 for(const key of reserved){
  const valid=mark({sourceHash:hash});
  const extra=JSON.stringify({...valid,[key]:'metadata'});
  expect(()=>parseStageComment(JSON.parse(extra))).toThrow('COMMENT_INVALID: unknown or missing fields');
  const decode=(mode:string)=>parseStageComment(JSON.parse(JSON.stringify({...valid,mode})));
  expect(decode('animate').sourceHash).toBe(hash);
  expect(()=>decode(key)).toThrow('COMMENT_MODE_UNKNOWN');
 }
});

test('checkpoint picture identity has an inclusive 512 character limit',()=>{
 const check=(length:number)=>rigStageCommentRefusal(true,undefined,()=>({path:'x'.repeat(length)}),()=>null);
 expect(check(512)).toBeNull();
 expect(check(513)).toBe('COMMENT_PICTURE_LABEL_INVALID: picture identity');
});

test('parts provenance preserves hostile strings and own names as JSON text',()=>{
 for(const name of ['ordinary',...reserved]){
  const painting={[name]:'<img src=x>&"'};
  const fields=new Map<string,string>();
  renderPartsCommentSource({querySelector:()=>null},(id,text)=>fields.set(id,text),{sourceHash:hash,painting,items:[{name}]});
  const parsed=JSON.parse(fields.get('provenance-full')!);
  expect(Object.hasOwn(parsed.painting,name)).toBe(true);
  expect(parsed.painting[name]).toBe(painting[name]);
  expect(parsed.images).toEqual([{name}]);
 }
});

test('proposal list filters only pinned comments and clears stale warning text safely',()=>{
 const nodes=new Map<string,TestElement>();
 function el<T extends HTMLElement=HTMLElement>(id:string):T{
  if(!nodes.has(id))nodes.set(id,new TestElement('div'));
  return nodes.get(id) as unknown as T;
 }
 const dom={el,text:(id:string,value:string)=>{el(id).textContent=value;}};
 const summary='<b>review</b>&"';
 const ordinary:Feedback={id:'constructor',target:{kind:'rig',name:'probe'},frameStart:0,frameEnd:0,category:'quality',summary};
 const feedback=[ordinary,{...ordinary,id:'__proto__',context:{comment:mark({sourceHash:hash})}}];
 for(const hasList of [true,false]){
  const shown:string[]=[];
  renderCommentProposals(dom,{feedback,feedbackWarnings:hasList?[{id:ordinary.id,error:summary}]:[]},hasList,
   (row,area)=>{shown.push(row.id);area.textContent=row.summary;});
  expect(shown).toEqual(hasList?['constructor']:['constructor','__proto__']);
  expect(el('proposal-list').textContent).toBe(summary);
  expect(el('feedback-warnings').hidden).toBe(!hasList);
  expect(el('feedback-warnings').textContent).not.toContain(summary);
 }
});

test('general comment list preserves reserved IDs and excludes targeted rows',()=>{
 const rows=reserved.map(id=>({id,summary:'<b>&</b>'}));
 const general=stageCommentGeneral({rows},()=>null)!;
 for(const row of rows){
  expect(general.matches(row)).toBe(true);
  expect(general.matches({...row,...{target:'rig'}})).toBe(false);
 }
 expect(general.rows).toEqual(rows);
});

test('comment list renders plain and markup-like summaries as literal text',()=>{
 const generalRows=reserved.map((id,index)=>({id,summary:index?'<span id="bad">&"</span>':'Plain'}));
 const ui=commentUI([],{inline:true,general:true,generalRows});
 try{
  ui.toggle.onclick?.();
  for(const {id,summary} of generalRows){
   const button=ui.list().children.find(node=>node.dataset.commentId===id)!.children[0]!;
   expect(button.textContent.endsWith(summary)).toBe(true);
   expect(button.children).toHaveLength(0);
  }
 }finally{ui.cleanup();}
});
