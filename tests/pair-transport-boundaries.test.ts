import {expect,test} from 'bun:test';
import {bindPairTransport} from '../web/pair-transport.ts';

class Media extends EventTarget {
 paused=true;
 seeking=false;
 duration=2;
 currentTime=0;
 load=()=>{};
 pause(){this.paused=true;}
 async play(){this.paused=false;}
 private serial=0;
 callbacks=new Map<number,VideoFrameRequestCallback>();
 requestVideoFrameCallback(callback:VideoFrameRequestCallback){
  this.callbacks.set(++this.serial,callback);
  return this.serial;
 }
 cancelVideoFrameCallback(id:number){this.callbacks.delete(id);}
 present(time:number){
  for(const [id,callback] of [...this.callbacks]){
   this.callbacks.delete(id);
   callback(0,{mediaTime:time} as VideoFrameCallbackMetadata);
  }
 }
}

const frameIndex=(frames:unknown=[{index:0,time:0},{index:1,time:1}])=>({
 available:true,sourceHash:'pair',referenceSha256:'ref',video:{duration:2,frames},
});
type Host=Parameters<typeof bindPairTransport>[0];
function fixture(index:unknown){
 const signal=new AbortController(),video=new Media(),writes:string[]=[];
 const makeNode=()=>({
  value:'',max:'',disabled:false,hidden:false,querySelector:()=>null,setAttribute:()=>{},
  classList:{toggle:()=>{}},
 });
 const nodes=new Map<string,ReturnType<typeof makeNode>>();
 function control(id:string){
  if(!nodes.has(id))nodes.set(id,new Proxy(makeNode(),{set(node,key,value){
   writes.push(id+'.'+String(key));
   return Reflect.set(node,key,value);
  }}));
  return nodes.get(id)!;
 }
 const player=()=>({time:0,pause(){},seek(time:number){this.time=time;},draw(){}});
 const players={a:player(),b:player()};
 const transport=bindPairTransport({
  data:{sourceHash:'pair',reference:{sha256:'ref',url:'/compare-reference'},animation:'run',a:{},b:{}},
  api:()=>Promise.resolve(index),access:{route:(path:string)=>path},url:new URL('https://review.invalid/'),
  signal:signal.signal,video,players,player:(side:'a'|'b')=>players[side],seekMode:()=>'seek',
  input:control,button:control,select:control,el:control,text:(id:string,value:string)=>writes.push(id+'='+value),
  presented:()=>{},clear:()=>{},labels:()=>{},message:()=>{},repeat:()=>false,redraw:()=>{},
 } as unknown as Host);
 const loaded={status:'fulfilled',value:2} as const;
 transport.initialize([loaded,loaded,loaded]);
 return {transport,control,signal,video,writes};
}

async function withTransport(check:(app:ReturnType<typeof fixture>)=>Promise<void>,index:unknown=frameIndex()){
 const previous=Object.getOwnPropertyDescriptor(globalThis,'document');
 Object.defineProperty(globalThis,'document',{configurable:true,value:new EventTarget()});
 try{
  const app=fixture(index);
  try{await Promise.resolve();await check(app);}finally{app.signal.abort();}
 }finally{
  if(previous)Object.defineProperty(globalThis,'document',previous);
  else Reflect.deleteProperty(globalThis,'document');
 }
}

for(const [name,value] of Object.entries({
 empty:frameIndex([]),sparse:frameIndex(new Array(1)),negative:frameIndex([{index:0,time:-1}]),
 nonfinite:frameIndex([{index:0,time:Infinity}]),wrongIndex:frameIndex([{index:Number.MAX_VALUE,time:0}]),
 duplicate:frameIndex([{index:0,time:0},{index:1,time:0}]),inherited:Object.create(frameIndex()),
 inheritedTime:frameIndex([Object.create({index:0,time:0})]),wrongFlag:{...frameIndex(),available:1},
})){
 test('invalid '+name+' index retains seconds playback without advertising exact selection',()=>withTransport(async({writes,transport})=>{
  expect(transport.ready).toBe(true);
  expect(writes.some(line=>line.startsWith('frame-index-status=Exact frame selection unavailable:'))).toBe(true);
 },value));
}

test('aborting a legacy bookmark releases its decoded callback immediately',()=>withTransport(async({transport,video})=>{
 const bookmark=new AbortController();
 const pending=transport.seekTo(.5,null,null,false,bookmark.signal);
 await Promise.resolve();
 expect(video.callbacks.size).toBe(1);
 bookmark.abort();
 expect(video.callbacks.size).toBe(0);
 await pending;
 expect(transport.seeking).toBe(false);
 expect(transport.trace).toBeNull();
}));

test('a bookmark waiting for the index cannot supersede a newer explicit seek',async()=>{
 let release!:()=>void;
 const index=new Promise<unknown>(resolve=>{release=()=>resolve(frameIndex());});
 await withTransport(async({transport,video})=>{
  const old=transport.seekTo(.25,null,null,false,new AbortController().signal);
  const current=transport.seekTo(1);
  release();
  await Promise.resolve();await Promise.resolve();
  expect(video.currentTime).toBe(1);
  video.present(1);
  await Promise.all([old,current]);
  expect(transport.trace?.reference).toBe(1);
 },index);
});

test('disposal cancels pending inspection without a final control write',()=>withTransport(async({transport,video,writes,signal})=>{
 const pending=transport.seekTo(1);
 signal.abort();
 const count=writes.length;
 await pending;
 expect(video.callbacks.size).toBe(0);
 expect(writes.length).toBe(count);
}));

test('a synchronous media load error releases listeners and observer before a late loadeddata',()=>withTransport(async({transport,video,control})=>{
 video.load=()=>{throw Error('load failed');};
 await expect(transport.loadReference()).rejects.toThrow('load failed');
 video.dispatchEvent(new Event('loadeddata'));
 expect([video.callbacks.size,control('reference-empty').hidden]).toEqual([0,false]);
}));

test('an aborted play cannot leave the video running',()=>withTransport(async({transport,video})=>{
 const command=new AbortController();
 const pending=transport.play(command.signal);
 command.abort();
 await pending;
 expect(video.paused).toBe(true);
}));

test('one accepted seek writes a single final sample and unchanged frame controls stay untouched',()=>withTransport(async({transport,video,writes,control})=>{
 const pending=transport.seekTo(1);
 writes.length=0;
 video.present(1);
 await pending;
 expect(transport.trace?.reference).toBe(1);
 expect(writes.filter(key=>key.startsWith('trace='))).toHaveLength(1);
 expect(writes.filter(key=>key==='scrub.value')).toHaveLength(1);
 expect(control('scrub').value).toBe('1');
 writes.length=0;
 transport.frameControls();
 expect(writes).toEqual([]);
}));

test('a stable frame basis does not rewrite frame inputs or look up arbitrary side keys',()=>withTransport(async({transport,control,writes})=>{
 const basis=control('frame-basis');
 for(const key of ['__proto__','constructor']){
  basis.value=key;
  transport.frameControls();
  expect(control('frame-seek').disabled).toBe(true);
  writes.length=0;
  transport.frameControls();
  expect(writes).toEqual([]);
 }
}));

test('a decoded seek updates the scrubber once',()=>withTransport(async({transport,video,writes})=>{
 const pending=transport.seekTo(1);
 video.present(1);
 await pending;
 expect(writes.filter(key=>key==='scrub.value')).toHaveLength(1);
}));

test('unavailable frame index preserves the server reason',()=>withTransport(async({writes})=>{
 expect(writes).toContain('frame-index-status=unavailable');
},{available:false,reason:'unavailable'}));

test('out-of-domain and nonfinite seeks cannot start a video callback',()=>withTransport(async({transport,video})=>{
 for(const target of [-1,NaN,Infinity,Number.MAX_VALUE])await transport.seekTo(target);
 expect(video.callbacks.size).toBe(0);
 expect(transport.ready).toBe(true);
}));

test('the indexed frame must match the decoder and a later valid seek can recover',()=>withTransport(async({transport,video})=>{
 const first=transport.seekTo(1);
 expect(video.currentTime).toBe(1.5);
 video.present(0);
 await first;
 expect(transport.trace).toBeNull();
 expect(transport.ready).toBe(true);
 const retry=transport.seekTo(1);
 video.present(1);
 await retry;
 expect(transport.decodedFrame()).toBe(1);
 expect(transport.feedbackTrace?.reference).toBe(1);
 expect(video.callbacks.size).toBe(0);
}));

test('a metadata success keeps a single observer until disposal',()=>withTransport(async({transport,video,signal,control})=>{
 const loaded=transport.loadReference();
 video.dispatchEvent(new Event('loadeddata'));
 expect(await loaded).toBe(2);
 expect(control('reference-empty').hidden).toBe(true);
 expect(video.callbacks.size).toBe(1);
 signal.abort();
 expect(video.callbacks.size).toBe(0);
}));
