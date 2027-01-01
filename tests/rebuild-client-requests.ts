import {expect,test} from 'bun:test';
import {type PatchJobView,outcomeLine,patchOutcomeLine,runRebuildApply,runRebuildUndo,runReadingsRequest,type AnyJobView,type AppliedHistoryView,type PatchRequestBody,type RebuildJobView,type RebuildRefusal} from '../web/rebuild-client.ts';
import type {ReadingsJobView} from '../web/readings-panel.ts';
import {bust} from './rebuild-fixture.ts';

export function registerClientRequests(){
 test('#1285 slice 2: Undo polls, streams visible lines and fetches history only after a build',async()=>{
  const path='/api/compare/b/rebuild',from='applied',id='predecessor';
  const history:AppliedHistoryView={schema:'rig-review-applied-history/1',depth:0,records:[]};
  const built:RebuildJobView={
   status:'built',id,lines:['started',' ',' finished '],producerLine:null,reused:false,exitCode:0,
   wallMs:{remesh:10,compile:20},build:{modelUrl:'/m',modelHash:'e'.repeat(64),files:{}},
   request:{part:'topwear',regions:[bust],configHash:'f'.repeat(64),entrySha256:'0'.repeat(64)},
   producer:{package:'@rig-c/parts',version:'1.42.0'},compiler:{package:'rig-c',version:'2.64.1'},
  };
  const failed:RebuildJobView={...built,status:'refused',producerLine:'replay refused',build:null,exitCode:1};
  const events:unknown[]=[];
  let terminal:typeof built|typeof failed=built;
  let polls=0;
  const api=async<T>(url:string,init?:RequestInit):Promise<T>=>{
   events.push(init?[url,init]:url);
   if(init)return {status:'running',undone:from,job:{...built,status:'running',lines:['started'],build:null,exitCode:null}} as T;
   if(url===path+'/history')return history as T;
   return (++polls===1?{...built,status:'running',lines:['started',' '],build:null,exitCode:null}:terminal) as T;
  };
  const options={
   api,path,onLine:(line:string)=>{events.push(line);},showLines:()=>polls>1,
   sleep:async(ms:number)=>{events.push(ms);},
  };
  const post=[path+'/undo',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({from})}];
  const polled=[post,700,path+'/'+id,700,path+'/'+id,'started','…','finished'];
  expect(await runRebuildUndo(from,options)).toEqual({status:'built',undone:from,job:built,history});
  expect(events).toEqual([...polled,path+'/history']);
  events.length=0;polls=0;terminal=failed;
  expect(await runRebuildUndo(from,options)).toEqual({status:'refused',error:'replay refused',producerLine:'replay refused'});
  expect(events).toEqual(polled);
 });

 test('#1285 slice 2: Readings posts, reports running jobs and unwraps refusals',async()=>{
  const path='/api/readings';
  const body={animation:'idle',readings:[],environment:null};
  const running:ReadingsJobView={
   id:'sample',status:'running',error:null,request:body,runs:[],
   environment:{requested:false,flag:false,passed:false},compiler:{package:'rig-c',version:'2.64.1'},
  };
  const done:ReadingsJobView={...running,status:'done'};
  const events:unknown[]=[];
  let refuse=false,terminal=done;
  const api=async<T>(url:string,init?:RequestInit):Promise<T>=>{
   events.push(init?[url,init]:url);
   if(init&&refuse)throw new Error('422: {"error":"READINGS_REFUSED"}');
   return (init?running:terminal) as T;
  };
  const options={
   api,path,onProgress:(job:ReadingsJobView)=>{events.push(job);},onError:(text:string)=>{events.push(text);},
   sleep:async(ms:number)=>{events.push(ms);},
  };
  const post=[path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}];
  expect(await runReadingsRequest(body,options)).toBe(done);
  expect(events).toEqual([post,running,800,path+'/'+done.id]);
  events.length=0;refuse=true;
  expect(await runReadingsRequest(body,options)).toEqual({status:'refused',error:'READINGS_REFUSED'});
  expect(events).toEqual([post,'READINGS_REFUSED']);
  events.length=0;refuse=false;terminal={...done,status:'failed'};
  expect(await runReadingsRequest(body,options)).toBe(terminal);
  expect(events).toEqual([post,running,800,path+'/'+done.id,'READINGS_FAILED']);
 });

 test('#1285: rebuild Apply posts, polls and reports regions and patch outcomes',async()=>{
  const configHash='f'.repeat(64),regions={part:'topwear',regions:[bust],configHash};
  const patch:PatchRequestBody={patch:{
   schema:'rig-review-config-patch/1',config_sha256:configHash,ops:[{op:'replace',path:'/meshes/topwear/contour/spacing',value:20}],
   producer:{name:'@rig-c/parts',version:'1.42.0'},op:{cmd:'remesh',args:['--part','topwear']},
  }};
  const built={
   id:'d'.repeat(64),status:'built',reused:false,lines:['started','finished'],producerLine:'wrote',exitCode:0,
   producer:{package:'@rig-c/parts',version:'1.42.0'},compiler:{package:'rig-c',version:'2.64.1'},
   build:{modelUrl:'/m',modelHash:'e'.repeat(64),files:{}},
  } as const;
  const regionsJob:RebuildJobView={...built,lines:[...built.lines],wallMs:{remesh:1000,compile:2000},request:{...regions,entrySha256:'0'.repeat(64)}};
  const patchJob:PatchJobView={
   ...built,lines:[...built.lines],kind:'patch',op:'remesh',wallMs:{op:1000,compile:2000,check:3000},diff:{count:1,paths:[]},
   check:{schema:'rig-review-check-summary/1',pass:false,exitCode:1,line:'check: FAIL',bars:{},gate:false},
   request:{patch:patch.patch,patchSha256:'a'.repeat(64),configHash},
  };
  async function verify<B,J extends AnyJobView>(
   path:string,body:B,job:J,formatOutcome:(result:J|RebuildRefusal)=>{text:string;error:boolean},
   outcome:{text:string;error:boolean},
  ){
   const events:unknown[]=[];
   const refusal:RebuildRefusal={status:'refused',error:'REBUILD_CONFIG_STALE',producerLine:'FAIL: config changed'};
   const running={...job,status:'running',build:null,lines:['started']};
   let first:typeof running|RebuildRefusal=running;
   const api=async<T>(url:string,init?:RequestInit):Promise<T>=>{
    events.push(init?[url,init]:url);
    return (init?first:job) as T;
   };
   const options={
    path,api,formatOutcome,onLine:(line:string,index:number)=>{events.push([line,index]);},
    sleep:async(ms:number)=>{events.push(ms);},
   };
   const post=[path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}];
   const success=await runRebuildApply(body,options);
   expect(success.result).toBe(job);
   expect(success.outcome).toEqual(outcome);
   expect(success.next).toEqual({job,id:job.id,url:built.build.modelUrl,hash:built.build.modelHash});
   expect(events).toEqual([post,['started',0],700,`${path}/${job.id}`,['finished',1]]);

   events.length=0;
   first=refusal;
   const refused=await runRebuildApply(body,options);
   expect(refused.result).toBe(refusal);
   expect(refused.outcome).toEqual({text:'FAIL: config changed',error:true});
   expect(refused.next).toBeNull();
   expect(events).toEqual([post]);
  }
  await verify('/api/rebuild',regions,regionsJob,outcomeLine,{
   text:'Applied topwear with @rig-c/parts 1.42.0 · remesh 1.0 s + compile 2.0 s · Reset returns to the inspected build',error:false,
  });
  await verify('/api/compare/b/rebuild',patch,patchJob,patchOutcomeLine,{
   text:'Applied patch aaaaaaaaaaaa… (1 op(s)) with @rig-c/parts 1.42.0 · remesh 1.0 s + compile 2.0 s + check 3.0 s · check FAIL · rig.json differs at 1 path(s) · Reset returns to the inspected build',error:true,
  });
 });
}
