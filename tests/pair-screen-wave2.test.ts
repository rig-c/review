import {expect,test} from 'bun:test';
import type {ModelAssets,RigPlayer} from '@rig-c/play';
import {createWindModel} from '../src/environment.ts';
import type {CompareResponse} from '../src/compare.ts';
import type {CompareSession} from '../src/compare-session.ts';
import {bindPairScreen} from '../web/pair-screen.ts';
import {
 PAIR_APPLIED_COMMENT_REFUSAL,applyPairModeTransition,
 isValidPairSide,resolvePairCommentRefusal,
} from '../web/pair-screen-state.ts';
import {
 attachPairReference,createOrderedRigSwapper,validatePairSession,
 type PreparedOrderedRig,
} from '../web/pair-screen-lifecycle.ts';
import type {bindSideBuilds,PairContext} from '../web/pair-side-builds.ts';
import type {PairSide} from '../web/pair-transport.ts';

type SideBuild=ReturnType<ReturnType<typeof bindSideBuilds>['captureSideBuild']>;

function deferred<T>(){
 let resolve!:(value:T)=>void;
 let reject!:(reason?:unknown)=>void;
 const promise=new Promise<T>((res,rej)=>{resolve=res;reject=rej;});
 return {promise,resolve,reject};
}

function makeRigStub(name:string,log:string[],hooks?:{draw?:()=>void;environment?:()=>void}){
 let time=0;
 return {
  name,current:'idle',get time(){return time;},adjust:null,
  environment(){hooks?.environment?.();log.push(`${name}:env`);},
  seek(to:number){time=to;log.push(`${name}:seek:${to}`);},
  draw(){hooks?.draw?.();log.push(`${name}:draw`);},
  dispose(){log.push(`${name}:dispose`);},
 } as unknown as RigPlayer;
}

function makeAssetsStub(name:string,log:string[]){
 return {pageImages:[],dispose(){log.push(`${name}:assets-dispose`);}} as unknown as ModelAssets;
}

function makeBuild(hash:string):SideBuild{
 return {
  inspectedModel:null,stageSource:null,stageModelHash:hash,rebuildStatus:null,appliedOnStage:null,
  stageCheck:null,appliedHistory:null,stripPending:null,stripView:null,readoutStage:null,
  partModel:null,inspectionSourceState:'pending',setupChestWorld:null,inspectedDocument:null,
  inspectedDocumentReason:null,stageDocumentSet:false,chestFormPart:null,readingsJob:null,stageClock:null,
 };
}

function makeSwapHarness(options?:{
 playing?:boolean;
 editSide?:PairSide;
 pauseError?:Error;
 waitForActive?:()=>Promise<void>;
 sideBuildPresent?:boolean;
 drawError?:Error;
 envError?:Error;
}){
 const log:string[]=[];
 const rootChildren:unknown[]=[];
 const existingRig=makeRigStub('old',log);
 const existingAssets=makeAssetsStub('old',log);
 const pairPlayers:Partial<Record<PairSide,RigPlayer>>={a:existingRig};
 const pairAssets:Partial<Record<PairSide,ModelAssets>>={a:existingAssets};
 const sideBuilds=Object.create(null) as Partial<Record<PairSide,ReturnType<typeof makeBuild>>>;
 if(options?.sideBuildPresent!==false)sideBuilds.a=makeBuild('old-hash');
 const transport={
  playing:options?.playing??false,
  time:0.5,
  async pause(){
   log.push('transport:pause');
   if(options?.pauseError)throw options.pauseError;
   this.playing=false;
  },
  async play(){log.push('transport:play');this.playing=true;},
 };
 const live={
  disposed:false,
  editSide:options?.editSide??'a',
  activation:1,
  player:existingRig,
  assets:existingAssets,
  idleAdjust:null,dialAdjust:null,turnAdjust:null,animAdjust:null,
  pairData:{animation:'idle',a:{feedbackCatalog:{slots:[]}},b:{feedbackCatalog:{slots:[]}}},
  pairTransport:transport,
  readSetupChest:()=>null,
  boneSetup:()=>({names:[],get:()=>undefined}),
  refreshAnimationInspection:()=>log.push('refreshAnim'),
  updateChestMapping:()=>log.push('chestMap'),
  parts:{present:(side:PairSide)=>log.push(`parts:present:${side}`)},
  stage:{
   el:()=>({replaceChildren:(node:unknown)=>{rootChildren.push(node);log.push('root:replace');}}),
   pairPlayers,pairAssets,
   waitForActive:options?.waitForActive??(async()=>{}),
   fitCamera:()=>log.push('fitCamera'),
   redrawOverlay:()=>log.push('redraw'),
   isActive:()=>true,
   message:(text:string)=>log.push(`msg:${text}`),
   errorText:String,
  },
 };
 const makePrepared=(label:string):PreparedOrderedRig=>{
  const rig=makeRigStub(label,log,{
   draw:options?.drawError?()=>{throw options.drawError;}:undefined,
   environment:options?.envError?()=>{throw options.envError;}:undefined,
  });
  const loaded=makeAssetsStub(label,log);
  const staging={label} as unknown as HTMLElement;
  return {
   rig,loaded,staging,duration:2,
   inputs:{fetch:(async()=>new Response('{}',{status:500})) as unknown as typeof fetch,setsUrl:null},
  };
 };
 const prepareQueue:Array<()=>Promise<PreparedOrderedRig>>=[];
 const swap=createOrderedRigSwapper({
  live:live as unknown as PairContext,
  sideBuilds,
  pairTurnAdjust:{},
  captureSideBuild:()=>sideBuilds.a??makeBuild('captured'),
  restoreSideBuild:state=>{sideBuilds.a=state;},
  prepare:async()=>{
   const next=prepareQueue.shift();
   if(!next)throw new Error('no queued rig');
   return next();
  },
 });
 return {live,log,rootChildren,existingRig,existingAssets,pairPlayers,pairAssets,sideBuilds,transport,makePrepared,prepareQueue,swap};
}

test('swapOrderedRig disposes prepared rig and assets when pause rejects after preparation',async()=>{
 const h=makeSwapHarness({playing:true,pauseError:new Error('pause boom')});
 let pauseCount=0;
 h.transport.pause=async function(){
  pauseCount++;
  if(pauseCount===1){this.playing=true;return;}
  throw new Error('pause boom');
 };
 h.prepareQueue.push(async()=>h.makePrepared('new'));
 await expect(h.swap('a','http://local.invalid/m','/p/','h1',null,undefined,()=>{})).rejects.toThrow('pause boom');
 expect(h.log).toContain('new:dispose');
 expect(h.log).toContain('new:assets-dispose');
 expect(h.pairPlayers.a).toBe(h.existingRig);
 expect(h.log).not.toContain('old:dispose');
 expect(h.rootChildren).toHaveLength(0);
});

test('swapOrderedRig aborts without mutating stage when disposed during async preparation',async()=>{
 const gate=deferred<void>();
 const h=makeSwapHarness({waitForActive:()=>gate.promise});
 h.prepareQueue.push(async()=>h.makePrepared('new'));
 const pending=h.swap('a','http://local.invalid/m','/p/','h1',null,undefined,()=>{});
 await Promise.resolve();
 h.live.disposed=true;
 gate.resolve();
 await expect(pending).rejects.toThrow('Reference seek aborted');
 expect(h.log).toContain('new:dispose');
 expect(h.log).toContain('new:assets-dispose');
 expect(h.pairPlayers.a).toBe(h.existingRig);
 expect(h.log).not.toContain('old:dispose');
 expect(h.log).not.toContain('root:replace');
});

test('swapOrderedRig drops stale overlapping swap and preserves newer committed rig',async()=>{
 const firstGate=deferred<PreparedOrderedRig>();
 const secondGate=deferred<PreparedOrderedRig>();
 const h=makeSwapHarness();
 h.prepareQueue.push(()=>firstGate.promise,()=>secondGate.promise);
 const applied:string[]=[];
 const first=h.swap('a','http://local.invalid/1','/p/','h1',null,undefined,rig=>applied.push((rig as unknown as {name:string}).name));
 await Promise.resolve();
 const second=h.swap('a','http://local.invalid/2','/p/','h2',null,undefined,rig=>applied.push((rig as unknown as {name:string}).name));
 await Promise.resolve();
 secondGate.resolve(h.makePrepared('second'));
 await second;
 firstGate.resolve(h.makePrepared('first'));
 await expect(first).rejects.toThrow('ORDERED_RIG_SWAP_SUPERSEDED');
 expect(applied).toEqual(['second']);
 expect((h.pairPlayers.a as unknown as {name:string}).name).toBe('second');
 expect(h.sideBuilds.a?.stageModelHash).toBe('h2');
 expect(h.log).toContain('first:dispose');
 expect(h.log).toContain('first:assets-dispose');
 expect(h.log).not.toContain('second:dispose');
});

test('swapOrderedRig refuses invalid sides, missing inactive builds, and cleans up on draw/env failure',async()=>{
 const h=makeSwapHarness({editSide:'b',sideBuildPresent:false});
 await expect(h.swap('constructor' as PairSide,'http://local.invalid/m','/p/','h1',null,undefined,()=>{})).rejects.toThrow('PAIR_SIDE_INVALID');
 h.prepareQueue.push(async()=>h.makePrepared('new'));
 await expect(h.swap('a','http://local.invalid/m','/p/','h1',null,undefined,()=>{})).rejects.toThrow('PAIR_SIDE_BUILD_UNAVAILABLE');
 expect(h.log).toContain('new:dispose');
 expect(h.log).not.toContain('old:dispose');

 const envFail=makeSwapHarness({envError:new Error('env fail')});
 envFail.prepareQueue.push(async()=>envFail.makePrepared('env-new'));
 const appliedWorld={applied:true,wind:createWindModel().state(),gravity:0};
 await expect(envFail.swap('a','http://local.invalid/m','/p/','h1',appliedWorld as unknown as Parameters<typeof envFail.swap>[4],undefined,()=>{})).rejects.toThrow('env fail');
 expect(envFail.log).toContain('env-new:dispose');
 expect(envFail.log).not.toContain('old:dispose');

 const drawFail=makeSwapHarness({drawError:new Error('draw fail')});
 drawFail.prepareQueue.push(async()=>drawFail.makePrepared('draw-new'));
 await expect(drawFail.swap('a','http://local.invalid/m','/p/','h1',null,undefined,()=>{})).rejects.toThrow('draw fail');
 expect(drawFail.log).toContain('draw-new:dispose');
 expect(drawFail.log).not.toContain('old:dispose');
});

test('validatePairSession refuses malformed or missing bindings even when both are undefined',()=>{
 const base={id:'p',revision:'1',sourceHash:'abc',binding:{a:{},b:{}}};
 expect(()=>validatePairSession(base as unknown as CompareResponse,base as unknown as CompareSession)).not.toThrow();
 const missing={id:'p',revision:'1',sourceHash:'abc'};
 expect(()=>validatePairSession(missing as unknown as CompareResponse,missing as unknown as CompareSession)).toThrow('different source identities');
 expect(()=>validatePairSession(null as unknown as CompareResponse,base as unknown as CompareSession)).toThrow('different source identities');
});

test('pair state helpers reject inherited/invalid sides and respect disposal',()=>{
 expect(isValidPairSide('a')).toBe(true);
 expect(isValidPairSide('b')).toBe(true);
 for(const bad of ['constructor','__proto__','toString','rig',null,undefined]){
  expect(isValidPairSide(bad)).toBe(false);
 }
 const events:string[]=[];
 const thumbs:Record<string,{dispose():void}>={a:{dispose:()=>events.push('dispose:a')}};
 const screen=bindPairScreen({
  stage:{screenDom:{}},editSide:'a',pairSinks:{a:{},b:{}},pairSidePrefix:()=>'',
  handoffRefresh:{bind:()=>null},pairThumbnails:thumbs,
 } as unknown as PairContext);
 screen.releasePairThumbnails('constructor' as PairSide);
 expect(events).toEqual([]);
 screen.releasePairThumbnails('a');
 expect(events).toEqual(['dispose:a']);
 expect(Object.hasOwn(thumbs,'a')).toBe(false);
 const live={
  disposed:true,editSide:'a',appliedOnStage:null,pairThumbnails:thumbs,
  commentPreviewRefusal:(v:string)=>`preview:${v}`,
  commentCaptureRefusal:()=>null,
 } as unknown as PairContext;

 const builds=Object.create(null);
 Object.defineProperty(builds,'constructor',{value:{appliedOnStage:{id:'bad'},stripPending:{id:'bad'}}});
 expect(resolvePairCommentRefusal(live,builds)).toBeNull();
 builds.b={appliedOnStage:{id:'ok'},stripPending:null};
 expect(resolvePairCommentRefusal(live,builds)).toBe(PAIR_APPLIED_COMMENT_REFUSAL);
});

test('applyPairModeTransition applies environment only outside compare mode and restores turnAdjust',()=>{
 const log:string[]=[];
 const calls:string[]=[];
 const player=makeRigStub('p',log);
 const turn=()=>{calls.push('turn');};
 const idle=()=>{calls.push('idle');};
 const playBtn={hidden:false};
 const live={
  player,editSide:'a',idleAdjust:idle,dialAdjust:null,turnAdjust:turn,animAdjust:null,
  pairData:{a:{manifest:{title:'A'}}},readOnly:null,
  pairTransport:{time:0.25,playing:false,trace:null},
  applyEnvironment:()=>log.push('applyEnv'),
  renderEnvironment:()=>log.push('renderEnv'),
  refreshAnimationInspection:()=>log.push('refreshAnim'),
  parts:{setVisibleSide:()=>{},setStatusHint:()=>{},present:()=>log.push('present')},
  persistence:{save:()=>log.push('save')},
  stage:{
   button:()=>playBtn,
   el:()=>({classList:{contains:()=>false}}),
   message:(text:string)=>log.push(`msg:${text}`),
   redrawOverlay:()=>log.push('redraw'),
  },
 } as unknown as PairContext;
 applyPairModeTransition(live,'animate',true,()=>log.push('pose'),()=>log.push('reset'));
 expect(playBtn.hidden).toBe(false);
 expect(typeof player.adjust).toBe('function');
 (player.adjust as unknown as (bone:unknown)=>void)(null);
 expect(calls).toEqual(['idle','turn']);
 expect(log).toContain('applyEnv');
 log.length=0;
 applyPairModeTransition(live,'compare',true,()=>log.push('pose'),()=>log.push('reset'));
 expect(playBtn.hidden).toBe(true);
 expect(player.adjust).toBe(turn as unknown as typeof player.adjust);
 expect(log).toContain('renderEnv');
});

test('attachPairReference aborts loadedmetadata listener on lifecycle disposal',()=>{
 const lifecycle=new AbortController();
 const target=new EventTarget();
 const ref=Object.assign(target,{tabIndex:-1,videoWidth:320,videoHeight:240}) as unknown as HTMLVideoElement;
 let fits=0;
 const live={
  referenceSize:null as {width:number;height:number}|null,
  stage:{el:()=>({before:()=>{}}),lifecycle,fitCamera:()=>{fits++;}},
 } as unknown as PairContext;
 attachPairReference(live,ref);
 target.dispatchEvent(new Event('loadedmetadata'));
 expect(live.referenceSize).toEqual({width:320,height:240});
 expect(fits).toBe(1);
 lifecycle.abort();
 (ref as unknown as {videoWidth:number}).videoWidth=640;
 target.dispatchEvent(new Event('loadedmetadata'));
 expect(live.referenceSize).toEqual({width:320,height:240});
 expect(fits).toBe(1);
});

test('bindPairScreen preserves its complete exported handle surface',()=>{
 const screen=bindPairScreen({
  stage:{screenDom:{}},editSide:'a',pairSinks:{a:{},b:{}},pairSidePrefix:()=>'',handoffRefresh:{bind:()=>null},
 } as unknown as PairContext);
 expect(Object.keys(screen).sort()).toEqual([
  'loadPairRebuildStatus','pairFolds','pairGesture','pairHandoffs','pairMode',
  'pairRequirements','pairStageJobs','readSideJobState','refreshPairApplied',
  'refreshPairMode','releasePairThumbnails','sideBuilds','startOrderedPair',
 ].concat(['setEditSide']).sort());
 expect(screen.pairGesture).toBeNull();
 screen.pairGesture=3;
 expect(screen.pairGesture).toBe(3);
});
