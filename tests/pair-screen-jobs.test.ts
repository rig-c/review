import {expect,test} from 'bun:test';
import {bindPairScreen} from '../web/pair-screen.ts';
import {bindSideBuilds,type PairContext} from '../web/pair-side-builds.ts';

function comparison(api:(path:string)=>Promise<unknown>=async()=>null){
 const log:string[]=[];
 let inspector='playback';
 const live={
  stage:{screenDom:{querySelector:()=>{log.push('inspect');return {dataset:{inspector}};}},errorText:String},
  editSide:'a',disposed:false,api,pairSidePrefix:(side:string)=>'/compare/'+side,
  pairSinks:{a:{},b:{}},handoffRefresh:{bind:()=>null},pairThumbnails:{},
  rigStageJobState:{stageModelHash:'a',appliedHistory:null},rebuildStatus:null,
  showRebuildStatus:()=>log.push('status'),renderApplied:()=>log.push('history'),
  chestEditor:{notify:()=>log.push('error')},
 };
 const context=live as unknown as PairContext;
 const screen=bindPairScreen(context);
 return {live,screen,log,select:(name:string)=>{inspector=name;},capture:bindSideBuilds(context).captureSideBuild};
}

test('each pair mode reads the live selected inspector once',()=>{
 const {log,screen,select}=comparison();
 for(const [tab,mode] of [['playback','animate'],['rig','setup'],['view','compare']] as const){
  select(tab);
  expect(screen.pairMode()).toBe(mode);
 }
 expect(log).toEqual(['inspect','inspect','inspect']);
});

test('side queries never resolve inherited builds or route unknown sides',async()=>{
 const paths:string[]=[];
 const {screen,live,capture}=comparison(async path=>{paths.push(path);return null;});
 expect(screen.readSideJobState('b')).toBeUndefined();
 for(const side of ['constructor','__proto__','toString']){
  expect(Reflect.apply(screen.readSideJobState,null,[side])).toBeUndefined();
  expect(Reflect.apply(screen.releasePairThumbnails,null,[side])).toBeUndefined();
  Object.defineProperty(screen.sideBuilds,side,{value:capture()});
  Object.defineProperty(live.pairThumbnails,side,{value:{dispose:()=>paths.push('disposed')}});
  expect(Reflect.apply(screen.readSideJobState,null,[side])).toBeUndefined();
  expect(Reflect.apply(screen.releasePairThumbnails,null,[side])).toBeUndefined();
  expect(await Reflect.apply(screen.loadPairRebuildStatus,null,[side])).toBeNull();
  await Reflect.apply(screen.refreshPairApplied,null,[side]);
 }
 expect(paths).toEqual([]);
});

test('side job state forwards own fields across focus changes without inheriting object properties',()=>{
 const {live,screen,capture}=comparison();
 const state=screen.pairStageJobs.a.state;
 expect(state.stageModelHash).toBe('a');
 screen.sideBuilds.a=capture();
 live.editSide='b';
 state.stageModelHash='scratch';
 expect(screen.sideBuilds.a.stageModelHash).toBe('scratch');
 expect(live.rigStageJobState.stageModelHash).toBe('a');
 expect(Reflect.get(state,'constructor')).toBeUndefined();
 expect(Reflect.set(state,'__proto__',{})).toBe(false);
 expect(Object.getPrototypeOf(screen.sideBuilds.a)).toBe(Object.prototype);
});

test('completed comparison requests stop publishing after disposal',async()=>{
 const response={depth:0,records:[]};
 const {live,screen,log}=comparison(async()=>response);
 const status=screen.loadPairRebuildStatus('a'),history=screen.refreshPairApplied('a');
 live.disposed=true;
 await Promise.all([status,history]);
 expect(log).toEqual([]);
 expect(live.rigStageJobState.appliedHistory).toBeNull();
 expect(live.rebuildStatus).toBeNull();
});

test('unmount cancellation does not paint a rebuild refusal',async()=>{
 const {live,screen,log}=comparison(async()=>{throw new DOMException('','AbortError');});
 await screen.loadPairRebuildStatus('a');
 expect(log).toEqual(['error']);
 const pending=screen.loadPairRebuildStatus('a');
 live.disposed=true;
 expect(await pending).toBeNull();
 expect(log).toEqual(['error']);
});

test('repeat control detaches on disposal and leaves a replacement handler alone',async()=>{
 const source=await Bun.file(new URL('../web/pair-screen.ts',import.meta.url)).text();
 const start=source.indexOf('  bindPairComments();'),end=source.indexOf('  if(!restored&&canRepeatIdle())',start);
 expect(start).toBeGreaterThan(0);
 expect(end).toBeGreaterThan(start);
 const bind=new Function('input','viewDisposers','renderIdle','playPreview',
  'const bindPairComments=()=>{},canRepeatIdle=()=>true;'+source.slice(start,end));
 const control={onchange:null as (()=>void)|null},disposers:(()=>void)[]=[],calls:string[]=[];
 const mount=()=>bind(()=>control,disposers,()=>calls.push('draw'),()=>calls.push('play'));
 mount();control.onchange?.();
 expect(calls).toEqual(['draw','draw','play']);
 for(const dispose of disposers)dispose();
 expect(control.onchange).toBeNull();
 mount();
 const next=()=>{};
 control.onchange=next;
 for(const dispose of disposers)dispose();
 expect(control.onchange).toBe(next);
});

async function prepareFixture(animations:{name:string;duration:number}[],fail?:'create'|'draw'){
 const source=await Bun.file(new URL('../web/pair-screen.ts',import.meta.url)).text();
 const start=source.indexOf('async function prepareOrderedRig('),end=source.indexOf('async function swapOrderedRig(',start);
 expect(start).toBeGreaterThan(0);
 expect(end).toBeGreaterThan(start);
 const code=new Bun.Transpiler({loader:'ts'}).transformSync(source.slice(start,end));
 const calls:string[]=[];
 const prepare=new Function('scope','with(scope){'+code+';return prepareOrderedRig;}')({
  lifecycle:new AbortController(),live:{pairData:{animation:'idle'}},stageLoadInputs:()=>({}),panelMake:()=>({}),
  loadModel:async()=>({animations,dispose:()=>calls.push('assets')}),
  createInspectionPlayer:()=>{
   if(fail==='create')throw Error(fail);
   return {environment(){},pause(){},play:(name:string)=>calls.push(name),clear:()=>calls.push('clear'),
    draw(){if(fail==='draw')throw Error(fail);},dispose:()=>calls.push('player')};
  },
 });
 return {calls,open:(scratch=false)=>prepare('a','','','','idle',0,scratch) as Promise<{duration:number}>};
}

test('preparation releases the loaded comparison assets even if player creation fails',async()=>{
 for(const failure of ['create','draw'] as const){
  const {open,calls}=await prepareFixture([{name:'idle',duration:1}],failure);
  await expect(open()).rejects.toThrow(failure);
  expect(calls).toEqual(failure==='create'?['assets']:['idle','player','assets']);
 }
});

test('pair clip selection skips holes and distinguishes absent source from empty scratch',async()=>{
 const clips:{name:string;duration:number}[]=[];
 clips[1]={name:'idle',duration:2};
 const selected=await prepareFixture(clips);
 expect((await selected.open()).duration).toBe(2);
 expect(selected.calls).toEqual(['idle']);
 const missing=await prepareFixture([]);
 await expect(missing.open()).rejects.toThrow('animation "idle" Not supplied');
 expect(missing.calls).toEqual(['assets']);
 const empty=await prepareFixture([]);
 expect((await empty.open(true)).duration).toBe(0);
 expect(empty.calls).toEqual(['clear']);
});
