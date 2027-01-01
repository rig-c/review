import {expect,test} from 'bun:test';
import {InspectionDraftStore,maximumDrafts,numericCamera,parseBookmark,recoverSession} from '../web/inspection-persistence.ts';
import {baseline,binding,bookmark,draft,MemoryStorage} from './inspection-draft-fixture.ts';

for(const [key,value] of Object.entries({
 theme:'dark',workspace:'motion',view:'reference',mode:'setup',side:'a',inspector:'playback',
})){
 test('inspection link rejects an array in place of '+key,()=>{
  const saved=bookmark();
  if(key==='side')saved.binding={...saved.binding,mode:'compare',rigs:[null,null]};
  const field=key==='theme'?saved:saved.selection;
  Object.assign(field,{[key]:value});
  expect(()=>parseBookmark(saved)).not.toThrow();
  Object.assign(field,{[key]:[value]});
  expect(()=>parseBookmark(saved)).toThrow();
 });
}

test('camera rejects unrepresentable visible extents from finite inputs',()=>{
 const camera=(scale:number,x=0,width=10)=>numericCamera('world',{x,y:0},1,scale,width,8);
 expect(camera(2)?.visible).toEqual({x:-2.5,y:-2,width:5,height:4});
 expect([camera(Number.MIN_VALUE),camera(1,-Number.MAX_VALUE,Number.MAX_VALUE),
  camera(Number.MAX_VALUE,0,Number.MIN_VALUE)]).toEqual([null,null,null]);
});

const feedback={id:'item',summary:'note',target:{kind:'rig',name:'rig'},category:'quality',frameStart:0,frameEnd:1};
test('draft recovery admits only ordered nonnegative safe frame intervals',()=>{
 const recover=(frameStart:number,frameEnd:number)=>recoverSession({...baseline,feedback:[{...feedback,frameStart,frameEnd}]},baseline);
 expect(recover(0,1)).not.toBeNull();
 const invalid=[[-1,1],[3,2],[0,2**53],[0,Infinity],[NaN,1]];
 expect(invalid.filter(([start,end])=>recover(start,end)!==null)).toEqual([]);
});

test('draft recovery does not coerce status, target, category or checkpoint outcome',()=>{
 const base={...baseline,checkpoints:{},feedback:[feedback]};
 expect(recoverSession(base,base)).toEqual(base);
 const invalid=[
  {status:['approved']},
  {feedback:[{...feedback,target:{...feedback.target,kind:['rig']}}]},
  {feedback:[{...feedback,category:['quality']}]},
  {checkpoints:{first:{outcome:['pass'],note:''}}},
 ];
 expect(invalid.filter(fields=>recoverSession({...base,...fields},base)!==null)).toEqual([]);
});

test('malformed draft index entries cannot age recent feedback out of storage',async()=>{
 const storage=new MemoryStorage(),saved=draft(),now=Date.parse(saved.savedAt);
 const store=(n:number)=>new InspectionDraftStore('recent-'+n,binding,()=>{},storage,()=>now);
 const raw=JSON.stringify(saved);
 for(let n=0;n<maximumDrafts;n++)storage.setItem(store(n).key,raw);
 const invalid=[null,false,[],[0],'0',-1];
 storage.setItem('rig-review-draft-index/1',JSON.stringify(Object.fromEntries(invalid.map((v,n)=>[store(n).key,v]))));
 expect(await store(maximumDrafts).write(saved)).toBe(true);
 expect(invalid.filter((_,n)=>storage.getItem(store(n).key)!==raw)).toEqual([]);
});
