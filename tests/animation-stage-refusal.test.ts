import {expect,test} from 'bun:test';
import {stageApplyAnimation,stageResetAnimation,type StageJobScreen} from '../web/rebuild-client.ts';

for(const failure of ['producer','transport'] as const){
 test(`animation Apply retains the ${failure} error on the originating side after a switch`,async()=>{
  const original='ANIMATION_OPS_NOOP: unchanged source';
  const expected=failure==='producer'?original:'REBUILD_FAILED: connection lost';
  let selected=true,busy=false;
  const visible:string[]=[],messages:unknown[]=[],stored:unknown[]=[];
  const panelBusy:boolean[]=[];
  const screen={
   state:{rebuildStatus:{inputs:{configHash:'a'.repeat(64)},animations:{available:true,sha256:'b'.repeat(64)}}},
   selected:()=>selected,busy:()=>busy,setBusy:(value:boolean)=>{busy=value;},
   readOnly:()=>null,schedule:()=>null,world:()=>null,path:'/api/compare/a/rebuild',
   animationApplyText:()=>'pending',
   animation:()=>selected?{busy:(value:boolean)=>panelBusy.push(value),setEditorStatus:(text:string)=>visible.push(text)}:null,
   inactive:(...args:unknown[])=>stored.push(args),
   message:(...args:unknown[])=>messages.push(args),
   api:async()=>{
    await Promise.resolve();
    if(failure==='transport')throw new Error('connection lost');
    return {status:'refused',error:'generic',producerLine:original};
   },
  } as unknown as StageJobScreen;
  const result=stageApplyAnimation(screen,[{op:'set_key_time',animation:'tilt',track:0,key:1,time:.42}]);
  expect(busy).toBe(true);
  selected=false;
  expect((await result)?.status).toBe('refused');
  expect(visible).toEqual(['pending']);
  expect(stored).toEqual([[undefined,{text:expected,error:true}]]);
  expect(messages).toEqual([[expected,true]]);
  expect(busy).toBe(false);
  expect(panelBusy).toEqual([true,false]);
 });
}

test('animation Reset releases the shared panel after switching sides',async()=>{
 let selected=true;
 const busy:boolean[]=[],inactive:unknown[]=[];
 const screen={
  state:{appliedOnStage:{}},selected:()=>selected,
  animation:()=>selected?{resetEdits:()=>{},busy:(value:boolean)=>busy.push(value)}:null,
  resetForAnimation:async()=>{selected=false;},
  inactive:(...args:unknown[])=>inactive.push(args),animationResetText:'reset',
 } as unknown as StageJobScreen;
 await stageResetAnimation(screen);
 expect(busy).toEqual([true,false]);
 expect(inactive).toEqual([[[],undefined,true],[undefined,{text:'reset',error:false}]]);
});
