import {expect,test} from 'bun:test';
import {bindInspectionScreen} from '../web/inspection-screen.ts';

const signal=()=>new AbortController().signal;
const screen=(ports:object)=>bindInspectionScreen(ports as Parameters<typeof bindInspectionScreen>[0]);
const noop=()=>{};
const playback={activeScene:()=>null,clipMoved:noop,renderSequenceFrame:noop,renderTransport:noop,errorText:String,duration:4,message:noop};

function axisScreen(min:number,max:number){
 const video={currentTime:2,readyState:2,duration:4};
 let writes=0,value='',label='';
 const field={get value(){return value;},set value(next:string){writes++;value=next;}};
 const live={...playback,video,axisInspection:true,animation:'idle',
  data:{manifest:{axes:[{id:'dial',animation:'idle',min,max}]}},
  controlledVideoSample:{media:video,position:2,time:0},
  input:()=>field,select:()=>({value:'dial'}),text:(_:string,s:string)=>{label=s;}};
 const app=screen(live);
 return {async sample(actual:number){
  live.controlledVideoSample.time=actual;
  await app.inspectControlTime(2,signal(),true);
  return {value,label,writes};
 }};
}

test('decoded axis uses the actual sample across an overflowing finite span, including both endpoints',async()=>{
 const max=Number.MAX_VALUE,axis=axisScreen(-max,max);
 // A power of two keeps the quarter samples exact.
 const span=2**1023,quarters=axisScreen(-span,span);
 for(const [time,value] of [[0,-max],[2,0],[4,max]] as const)
  expect(await axis.sample(time)).toMatchObject({value:String(value),label:value.toFixed(3)});
 expect((await quarters.sample(1)).value).toBe(String(-span/2));
 expect((await quarters.sample(3)).value).toBe(String(span/2));
 expect((await axisScreen(-max,1).sample(4)).value).toBe('1');
});

test('repeating a decoded frame leaves the axis input alone',async()=>{
 const axis=axisScreen(-2,6);
 expect(await axis.sample(1)).toEqual({value:'0',label:'0.000',writes:1});
 expect((await axis.sample(1)).writes).toBe(1);
 expect((await axis.sample(3)).value).toBe('4');
});

test('invalid seek times cannot move the clip or replace a held time without video',async()=>{
 const moves:unknown[]=[],live={...playback,clipMoved:(move:unknown)=>moves.push(move),time:1};
 const app=screen(live);
 for(const time of [-1,NaN,Infinity])await expect(app.inspectControlTime(time,signal())).rejects.toThrow('CONTROL_TIME_OUTSIDE_DOMAIN');
 expect([moves,live.time]).toEqual([[],1]);
});

test('a synchronous seek failure and failed recovery release both decoded-frame requests and seek listeners',async()=>{
 class Video extends EventTarget {
  readyState=2;duration=4;requests=0;pending=new Set<number>();seeks=0;
  get currentTime(){return 1;}
  set currentTime(_value:number){throw Error('seek refused');}
  requestVideoFrameCallback(){this.pending.add(++this.requests);return this.requests;}
  cancelVideoFrameCallback(id:number){this.pending.delete(id);}
  override addEventListener(...args:Parameters<EventTarget['addEventListener']>){if(args[0]==='seeked')this.seeks++;super.addEventListener(...args);}
  override removeEventListener(...args:Parameters<EventTarget['removeEventListener']>){if(args[0]==='seeked')this.seeks--;super.removeEventListener(...args);}
 }
 const video=new Video(),controller=new AbortController();
 try{
  await expect(screen({...playback,video}).inspectControlTime(2,controller.signal)).rejects.toThrow('prior inspection recovery failed');
  expect([video.requests,video.pending.size,video.seeks]).toEqual([2,0,0]);
 }finally{controller.abort();}
});

test('already cancelled metadata work cannot resolve on a later event',async()=>{
 const video=Object.assign(new EventTarget(),{readyState:0});
 const pending=screen({}).waitReferenceMetadata(video as HTMLVideoElement,AbortSignal.abort());
 video.dispatchEvent(new Event('loadedmetadata'));
 await expect(pending).rejects.toThrow('Saved reference metadata unavailable');
});

test('camera control rejects invalid frame dimensions and a pan ratio that overflows before committing',async()=>{
 const writes:unknown[]=[];
 for(const width of [-1,0,Infinity,NaN,Number.MIN_VALUE]){
  const app=screen({dispatchSharedControl:()=>false,paneFrame:()=>({width,height:200}),updateCamera:(...args:unknown[])=>writes.push(args)});
  await expect(app.applyControl({type:'camera',target:'rig',zoom:1,pan:{x:-2,y:3}},signal())).rejects.toThrow('CONTROL_CAMERA_UNAVAILABLE');
 }
 expect(writes).toEqual([]);
});

test('overflow in the pan readback cannot escape into a control observation',()=>{
 const state={rigScale:4,cameraCenter:{x:0,y:0}};
 const app=screen({assets:{stage:{x:Number.MAX_VALUE,y:0,width:8,height:8}},
  viewport:{state,paneFrame:()=>null,numericView:()=>({})},el:()=>({dataset:{}}),
  canRepeatIdle:()=>false,layoutEligibility:()=>({usable:[]})});
 expect(()=>app.controlState()).toThrow('CONTROL_CAMERA_UNAVAILABLE');
});

test('a cancelled reference lookup never reuses the current image',async()=>{
 const app=screen({data:{manifest:{references:[{id:'still',type:'image'}]}},
  select:()=>({value:'still'}),referenceSize:{width:10,height:10}});
 await expect(app.inspectionReferenceInfo('still',AbortSignal.abort())).rejects.toThrow('Inspection restore superseded');
});

test('a throwing image URL resolver does not leave pending image callbacks',async()=>{
 const saved=Object.getOwnPropertyDescriptor(globalThis,'Image'),controller=new AbortController();
 const images:{onload:unknown;onerror:unknown}[]=[];
 class Probe {onload=null;onerror=null;constructor(){images.push(this);}}
 Object.defineProperty(globalThis,'Image',{configurable:true,value:Probe});
 try{
  const app=screen({data:{manifest:{references:[{id:'still',type:'image'}]}},
   select:()=>({value:''}),referenceUrl:()=>{throw Error('missing image');}});
  await expect(app.inspectionReferenceInfo('still',controller.signal)).rejects.toThrow('missing image');
  expect(images.filter(image=>image.onload||image.onerror)).toHaveLength(0);
 }finally{
  controller.abort();
  if(saved)Object.defineProperty(globalThis,'Image',saved);else Reflect.deleteProperty(globalThis,'Image');
 }
});
