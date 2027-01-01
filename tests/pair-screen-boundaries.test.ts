import {expect,test} from 'bun:test';
import type {RigPlayer} from '@rig-c/play';
import {bindPairScreen} from '../web/pair-screen.ts';
import {bindPairScreenPlayback} from '../web/pair-screen-playback.ts';

const mismatch='Comparison and submission session refer to different source identities. Reopen the review.';

function startPair(session:{revision?:string;binding?:object}={}){
 const binding={a:{sourceHash:'a'},b:{sourceHash:'b'},reference:{sha256:'reference'},animation:'idle'};
 const source={id:'pair',sourceHash:'pair-hash',revision:'compare/1',binding,a:{}};
 const rows:Record<string,unknown>={
  '/api/compare':source,'/api/compare/session':{...source,...session},'/api/access':{},
 };
 const events:string[]=[];
 const stop=new Error('test stops at the first stage write');
 const live={
  pairData:null as typeof source|null,stage:{screenDom:{},waitForActive:async()=>{events.push('active');}},
  pairSidePrefix:(side:string)=>'/api/compare/'+side,pairSinks:{a:{},b:{}},handoffRefresh:{bind:()=>null},
  api:async(path:string)=>rows[path],setData:()=>{events.push('stage');throw stop;},
 };
 const {startOrderedPair}=bindPairScreen(live as unknown as Parameters<typeof bindPairScreen>[0]);
 return {startOrderedPair,live,events,source,stop};
}

test('a stale submission revision cannot attach even when source hash and binding match',async()=>{
 for(const revision of ['compare/0','compare/2']){
  const pair=startPair({revision});
  await expect(pair.startOrderedPair()).rejects.toThrow(mismatch);
  expect(pair.live.pairData).toBeNull();
  expect(pair.events).toEqual(['active']);
 }
});

test('different ordered bindings refuse and matching identities reach stage setup',async()=>{
 const changed=startPair({binding:{a:{sourceHash:'b'},b:{sourceHash:'a'},reference:{sha256:'reference'},animation:'idle'}});
 await expect(changed.startOrderedPair()).rejects.toThrow(mismatch);
 expect(changed.events).toEqual(['active']);
 const matched=startPair();
 await expect(matched.startOrderedPair()).rejects.toThrow(matched.stop.message);
 expect(matched.live.pairData).toBe(matched.source);
 expect(matched.events).toEqual(['active','stage']);
});

test('settling a presented pose advances only the selected editor world',()=>{
 const worldSteps:number[]=[],clipMoves:unknown[]=[],otherActions:unknown[]=[];
 const player={time:0,resume(){},pause(){},advance(step:number){this.time+=step;}};
 const other={environment:(value:unknown)=>otherActions.push(value),seek:(value:number)=>otherActions.push(value)};
 const live={stage:{},editSide:'a',player,environmentApplied:()=>true,joltQueue:[],
  stepEnvironment:(step:number)=>worldSteps.push(step),clipMoved:(move:unknown)=>clipMoves.push(move)};
 let stepped=false;
 const playback=bindPairScreenPlayback(live as unknown as Parameters<typeof bindPairScreenPlayback>[0],()=> 'animate',{},
  {get:()=>stepped,set:value=>{stepped=value;}});
 playback.stepOrderedRig('b',other as unknown as RigPlayer,'present',.03);
 expect(otherActions).toEqual([null,.03]);
 expect(worldSteps).toEqual([]);
 expect(stepped).toBe(false);

 const rig=player as unknown as RigPlayer;
 playback.stepOrderedRig('a',rig,'present',.03);
 expect(stepped).toBe(true);
 expect(playback.seekMode(.07,false)).toBe('settle');
 playback.stepOrderedRig('a',rig,'settle',.07);
 expect(player.time).toBeCloseTo(.07,12);
 expect(worldSteps.reduce((sum,step)=>sum+step,0)).toBeCloseTo(.07,12);
 expect(clipMoves).toEqual([]);
 expect(playback.seekMode(0,true)).toBe('seek');
 expect(clipMoves).toEqual([{kind:'replay'}]);
});
