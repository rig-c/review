import {expect,test} from 'bun:test';
import type {RigPlayer} from '@rig-c/play';
import {bindStageInspection,overlayTriangles} from '../web/stage-inspection.ts';
import {bindSideBuilds,type PairContext} from '../web/pair-side-builds.ts';
import {parseStageComment,region} from '../src/stage-comment.ts';
import {mark} from './helpers/stage-comment-fixture.ts';

function inspection(){
 const calls:unknown[]=[];
 const player={
  current:'idle',time:0,adjust:null,
  environment:(value:unknown)=>calls.push(value),
  seek(t:number){this.time=t;},frame(dt:number){this.time+=dt;},
  hold(){},pause(){},resume(){},repose(){},
 };
 const live={player:player as unknown as RigPlayer,time:0};
 const controls=bindStageInspection(live,()=>calls.push('pause'),()=>calls.push('draw'),()=>calls.push('transport'),()=>null);
 return {...controls,calls,live};
}

const invalid=[NaN,Infinity,-Infinity,-1,Number.MAX_SAFE_INTEGER+1];
test('replay rejects unsafe schedules before pause and rounds finite steps',()=>{
 const {replay,calls}=inspection();
 for(const t of invalid)expect(replay(t,1)).toBeNull();
 for(const dt of [NaN,Infinity,-Infinity,0,-1,Number.MIN_VALUE])expect(replay(1,dt)).toBeNull();
 expect(calls).toEqual([]);
 expect(replay(.49,.25,[])).toBe(.5);
 expect(calls).toEqual(['pause','draw','transport']);
});

test('sampling rejects unsafe counts and infinite deltas but accepts zero steps',()=>{
 const {sampleLocals,calls}=inspection();
 for(const n of [...invalid,.5])expect(sampleLocals('root',1,n)).toBeNull();
 for(const dt of [NaN,Infinity,-Infinity,0,-1])expect(sampleLocals('root',dt,0)).toBeNull();
 expect(calls).toEqual([]);
 expect(sampleLocals('root',1,0)).toEqual([]);
 expect(calls).toEqual(['pause','draw','transport']);
});

test('sparse or nonfinite steps leave playback untouched and a dense step restores the world',()=>{
 const {replay,calls}=inspection();
 expect(replay(1,1,new Array<{t:number}>(2))).toBeNull();
 for(const t of [NaN,Infinity,-Infinity])expect(replay(1,1,[{t}])).toBeNull();
 expect(calls).toEqual([]);
 expect(replay(1,1,[{t:.1,wind:[1,2]}])).toBe(1);
 expect(calls).toEqual(['pause',null,{wind:[1,2]},'draw','transport',null]);
});

for(const key of ['__proto__','constructor']){
 test('overlay counts require an own slot '+key,()=>{
  expect(overlayTriangles({},key)).toBeNull();
  expect(overlayTriangles({[key]:0},key)).toBe(0);
  expect(overlayTriangles({[key]:9},key)).toBe(9);
 });
}

test('pair snapshots restore build fields without switching focus or copying shadow keys',()=>{
 const live={editSide:'a',stageModelHash:'first',time:1} as PairContext;
 const {captureSideBuild,restoreSideBuild}=bindSideBuilds(live);
 const saved=captureSideBuild();
 live.editSide='b';live.stageModelHash='second';live.time=2;
 const other=captureSideBuild();
 restoreSideBuild({...saved,...{['__proto__']:null,constructor:0}});
 expect([live.stageModelHash,live.editSide,live.time]).toEqual(['first','b',2]);
 expect(Object.getPrototypeOf(live)).toBe(Object.prototype);
 expect(Object.hasOwn(live,'constructor')).toBe(false);
 restoreSideBuild(other);
 expect(live.stageModelHash).toBe('second');
});

const comment=mark({sourceHash:'a'.repeat(64)});
test('comment frame accepts zero and refuses malformed indices exactly',()=>{
 expect(parseStageComment(comment).frame?.index).toBe(0);
 for(const index of [...invalid,.25]){
  expect(()=>parseStageComment({...comment,frame:{index,basis:'producer'}})).toThrow(/^COMMENT_INVALID: frame$/);
 }
});

test('comment region clamps outside points and refuses nonfinite coordinates exactly',()=>{
 expect(region({x:-1,y:110},{x:120,y:-10},{x:0,y:0,width:100,height:100})).toEqual({x:0,y:0,width:100,height:100});
 for(const x of [NaN,Infinity,-Infinity]){
  expect(()=>parseStageComment({...comment,screen:{...comment.screen,x}})).toThrow(/^COMMENT_INVALID: region$/);
 }
});

test('pair focus refuses prototype keys even when present and reads the selected build',async()=>{
 const {bindPairScreen}=await import('../web/pair-screen.ts');
 const live={stage:{screenDom:{}},editSide:'a',pairSinks:{a:{},b:{}},pairSidePrefix:()=>'',handoffRefresh:{bind:()=>null}} as unknown as PairContext;
 const screen=bindPairScreen(live);
 const build=bindSideBuilds(live).captureSideBuild();
 screen.sideBuilds.b=build;
 expect(screen.readSideJobState('b')).toBe(build);
 for(const key of ['constructor','__proto__']){
  Object.defineProperty(screen.sideBuilds,key,{value:build});
  Reflect.apply(screen.setEditSide,null,[key]);
  expect(live.editSide).toBe('a');
 }
});
