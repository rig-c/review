/** Build request payloads and follow rebuild, undo and readings jobs. */
import {type PatchOp,type PatchCmd,type ConfigPatch,CONFIG_PATCH_SCHEMA} from '../src/config-patch.ts';
import type {ReadingsRequest} from '../src/readings.ts';
import type {ReadingsJobView,ReadingsRefusal} from './readings-panel.ts';
import {stageModel,refusedText} from './rebuild-client-results.ts';
import type {
 RebuildRequestBody, PatchRequestBody, AnyJobView, RebuildRefusal, RebuildStatusView, UndoView,
 AppliedHistoryView,
} from './rebuild-client-types.ts';

export interface RebuildDeps<B=RebuildRequestBody|PatchRequestBody,J extends AnyJobView=AnyJobView> {post:(body:B)=>Promise<J|RebuildRefusal>;get:(id:string)=>Promise<J>;onLine:(line:string,index:number)=>void;sleep:(ms:number)=>Promise<void>;intervalMs?:number}

/** One Apply: post, then poll until the job leaves `running`, handing every new line over once, in order. */
export async function runRebuild<B,J extends AnyJobView>(body:B,deps:RebuildDeps<B,J>):Promise<J|RebuildRefusal> {
 const job=await deps.post(body);
 return 'id' in job?followRebuild(job,deps):job;
}

async function followRebuild<J extends AnyJobView>(job:J,deps:Omit<RebuildDeps<unknown,J>,'post'>,showLines?:()=>boolean):Promise<J> {
 let seen=0;const deliver=(lines:string[])=>{for(;seen<lines.length;seen++)deps.onLine(lines[seen]!,seen);};
 if(!showLines)deliver(job.lines);
 while(job.status==='running'){
  await deps.sleep(deps.intervalMs??700);
  const next=await deps.get(job.id);
  // Polls are cumulative snapshots. Never deliver a different job or rewrite an earlier line.
  if(next.id!==job.id||!Array.isArray(next.lines)||job.lines.some((line,index)=>next.lines[index]!==line))
   throw new Error('REBUILD_JOB_MISMATCH');
  job=next;
  if(!showLines||showLines())deliver(job.lines);
 }
 return job;
}

export interface JobApi {path:string;api:<T>(path:string,init?:RequestInit)=>Promise<T>;sleep?:(ms:number)=>Promise<void>}

export const wait=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms));

export const jsonPost=(body:unknown):RequestInit=>({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});

const stripResponseStatus=(error:unknown)=>(error instanceof Error?error.message:String(error)).replace(/^\d+: /,'');

export function refusalBodyText(text:string):string {
 try{return (JSON.parse(text) as {error?:string}).error??text;}catch{return text;}
}

export const requestRefusalText=(error:unknown):string=>refusalBodyText(stripResponseStatus(error));

/** Run an Apply against the selected rebuild endpoint and resolve its outcome before the caller updates the stage. */
export async function runRebuildApply<B,J extends AnyJobView>(body:B,options:JobApi&{
 onLine:RebuildDeps<B,J>['onLine'];
 formatOutcome:(result:J|RebuildRefusal)=>{text:string;error:boolean};
}) {
 const {path,api,onLine,formatOutcome,sleep=wait}=options;
 const result=await runRebuild<B,J>(body,{
  post:value=>api<J|RebuildRefusal>(path,jsonPost(value)),
  get:id=>api<J>(`${path}/${id}`),
  onLine,sleep,
 });
 const outcome=formatOutcome(result),next=stageModel(result,{url:'',hash:''});
 return {result,outcome,next:next.id!==null&&'id' in result?{job:result,id:next.id,url:next.url,hash:next.hash}:null};
}

/**
 * A patch from the config the status read: `config_sha256` is the handoff config's hash and the producer is the
 * installed one, so an edit card only states its ops and the op. Null when Apply cannot run here.
 */
export function makePatch(status:Pick<RebuildStatusView,'inputs'|'producer'>,ops:PatchOp[],op:{cmd:PatchCmd;args?:string[]}={cmd:'rig'}):ConfigPatch|null {
 if(!status.inputs||!status.producer)return null;
 return {schema:CONFIG_PATCH_SCHEMA,config_sha256:status.inputs.configHash,ops:ops.map(o=>({...o})),producer:{name:status.producer.package,version:status.producer.version},op:{cmd:op.cmd,args:[...(op.args??[])]}};
}

export async function runRebuildUndo(from:string,{path,api,onLine,showLines=()=>true,sleep=wait}:JobApi&{onLine:(line:string)=>void;showLines?:()=>boolean}):Promise<Exclude<UndoView,{status:'running'}>> {
 const result=await api<UndoView>(`${path}/undo`,jsonPost({from}));
 if(result.status!=='running')return result;
 // An evicted predecessor re-runs its recorded step; its lines stream like an Apply's.
 // Replay starts streaming at its first poll. Hidden Compare lines stay pending.
 const job=await followRebuild(result.job,{get:id=>api<AnyJobView>(`${path}/${id}`),sleep,onLine:line=>onLine(line.trim()||'…')},showLines);
 if(job.status!=='built')return {status:'refused',error:refusedText(job),producerLine:job.producerLine};
 return {status:'built',undone:result.undone,job,history:await api<AppliedHistoryView>(`${path}/history`)};
}

type ReadingsActions={onProgress?:(job:ReadingsJobView)=>void;onError?:(text:string)=>void};

export async function runReadingsRequest(body:ReadingsRequest,{path,api,onProgress,onError,sleep=wait}:JobApi&ReadingsActions):Promise<ReadingsJobView|ReadingsRefusal> {
 let job=await api<ReadingsJobView|ReadingsRefusal>(path,jsonPost(body)).catch(error=>({
  status:'refused' as const,error:stripResponseStatus(error),
 }));
 if(!('id' in job)){
  const error=refusalBodyText(job.error);
  onError?.(error);
  return {status:'refused',error};
 }
 while(job.status==='running'){
  onProgress?.(job);
  await sleep(800);
  job=await api<ReadingsJobView>(`${path}/${job.id}`);
 }
 if(job.status==='failed')onError?.(job.error??'READINGS_FAILED');
 return job;
}
