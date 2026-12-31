import {expect,test} from 'bun:test';
import {jobCommand,parseJobCLI,jobActWaitLimitMs} from '../src/job-cli.ts';
import {jobFailure} from '../src/job-api.ts';
import {JOB_API_SCHEMA} from '../src/job-contract.ts';
import {bindRecordScreen} from '../web/record-screen.ts';
import {observeMixedDisplay} from './helpers/record-modal-observers.ts';

const locator='http://127.0.0.1:4100/jobs/job-1';
const keys=['constructor','__proto__','toString'];

test('only declared commands and flags dispatch, even for Object prototype names',()=>{
 for(const key of keys){
  expect(()=>parseJobCLI([key,locator])).toThrow('Unknown session subcommand');
  expect(()=>parseJobCLI(['next',locator,'--'+key,'1'])).toThrow('JOB_REQUEST_INVALID');
  expect(parseJobCLI(['next',locator,'--wait-ms','1']).request).toMatchObject({verb:'next',waitMs:1});
 }
});

test('whole act deadline includes its upper endpoint and requires a value',()=>{
 const args=['next',locator,'--until','act','--wait-ms'];
 for(const tail of [[],[String(jobActWaitLimitMs+1)],['1','--wait-ms','1']])
  expect(()=>parseJobCLI([...args,...tail])).toThrow('JOB_REQUEST_INVALID');
 expect(parseJobCLI([...args,String(jobActWaitLimitMs)]).waitUntilActMs).toBe(jobActWaitLimitMs);
});

test('invalid or credentialed locators refuse without disclosing input',()=>{
 for(const [url,code] of [['secret','JOB_REQUEST_INVALID'],[locator+'?secret','JOB_LOOPBACK_REQUIRED'],
  [locator.replace('127','secret@127'),'JOB_LOOPBACK_REQUIRED']] as const){
  let failure;
  try{parseJobCLI(['next',url]);}catch(error){failure=jobFailure(error);}
  expect(failure?.error).toEqual({code,message:code});
 }
 expect(parseJobCLI(['next',locator+'/']).endpoint).toBe(locator+'/api');
});

test('empty capability refuses before transport and environment grant stays out of stdout',async()=>{
 const key='RIG_REVIEW_JOB_AGENT_CAPABILITY',prior=process.env[key],calls:string[]=[],lines:string[]=[];
 const options={write:(line:string)=>lines.push(line),fetch:Object.assign(async (_url:unknown,init?:RequestInit)=>{
  calls.push(new Headers(init?.headers).get('Authorization')??'');
  return Response.json({schema:JOB_API_SCHEMA});
 },{preconnect:fetch.preconnect})};
 try{
  delete process.env[key];
  await expect(jobCommand(['next',locator],options)).rejects.toThrow('JOB_CAPABILITY_REQUIRED');
  expect(calls).toEqual([]);
  process.env[key]='synthetic-grant';
  await jobCommand(['next',locator],options);
  expect(calls).toEqual(['Bearer synthetic-grant']);
  expect(lines).toEqual([JSON.stringify({schema:JOB_API_SCHEMA})]);
 }finally{if(prior===undefined)delete process.env[key];else process.env[key]=prior;}
});

function screen(ports:object){
 return bindRecordScreen(ports as Parameters<typeof bindRecordScreen>[0]);
}

test('manifest identity needs the exact reference and matching hash for own shadow keys',()=>{
 for(const id of keys){
  const hash='a'.repeat(64);
  const record=screen({data:{manifest:{references:[{id}]},referenceHashes:{[id]:hash}}});
  const mark={referenceId:id,referenceHash:hash} as Parameters<typeof record.manifestReferenceMatches>[0];
  expect(record.manifestReferenceMatches(mark,id+'x')).toBe(false);
  expect(record.manifestReferenceMatches({...mark,referenceHash:'b'.repeat(64)},id)).toBe(false);
  expect(record.manifestReferenceMatches(mark,id)).toBe(true);
 }
});

test('a checkpoint tile needs both path and hash and resolves the correct side',()=>{
 const pair={before:{path:'constructor',sha256:'a'.repeat(64)},after:{path:'toString',sha256:'b'.repeat(64)}};
 const record=screen({host:{checkpointPairs:new Map([['__proto__',pair]])}});
 expect(record.checkpointPairTile(pair.before.path,pair.after.sha256)).toBeUndefined();
 const tile=record.checkpointPairTile(pair.after.path,pair.after.sha256);
 expect(Object.is(tile?.pair,pair)).toBe(true);
 expect(tile?.side).toBe('after');
 expect(record.recordPictures()).toEqual([pair.before,pair.after]);
});

test('rendering clears stale asks and only synchronizes images outside a checkpoint',()=>{
 for(const checkpointPair of [null,{}]){
  const events:string[]=[],rigAsk={onclick:()=>events.push('stale')};
  screen({rigAsk,checkpointPair,syncQuestionImage:()=>events.push('image'),renderDraftState:()=>events.push('draft')}).renderRecordForms([]);
  expect(rigAsk.onclick).toBeNull();
  expect(events).toEqual(checkpointPair?['draft']:['image','draft']);
 }
});

test('display and act transitions stay separate and only the exact display request completes',async()=>{
 const owner=new URL(locator+'/'),watch=observeMixedDisplay(owner);
 const send=(requestId:string,url:string,method:string)=>watch.observe({method:'Network.requestWillBeSent',params:{requestId,request:{method,url}}});
 send('constructor',watch.url,'GET');
 send('__proto__',new URL('ui/acts',owner).href,'POST');
 expect(watch.requests).toHaveLength(0);
 expect(watch.acts.map(row=>row.id)).toEqual(['__proto__']);
 send('toString',watch.url,'POST');
 for(const [requestId,status] of [['constructor',403],['toString',200]] as const){
  watch.observe({method:'Network.responseReceived',params:{requestId,response:{status}}});
  expect(watch.status).toBe(status===403?undefined:200);
  watch.observe({method:'Network.loadingFinished',params:{requestId}});
 }
 expect(await watch.finished).toBeUndefined();
 expect(watch.requests.map(row=>row.id)).toEqual(['toString']);
});

test('an unrelated failed load cannot settle a held display receipt',async()=>{
 const watch=observeMixedDisplay(new URL(locator+'/'));
 const request={method:'POST',url:watch.url,postData:'{}'};
 watch.observe({method:'Fetch.requestPaused',params:{requestId:'pause',networkId:'constructor',request}});
 expect(await watch.held).toEqual({id:'pause',networkId:'constructor',postData:'{}'});
 watch.observe({method:'Network.requestWillBeSent',params:{requestId:'constructor',request}});
 for(const requestId of ['__proto__','constructor'])
  watch.observe({method:'Network.loadingFailed',params:{requestId,errorText:'failed '+requestId}});
 expect(await watch.finished).toBe('failed constructor');
});
