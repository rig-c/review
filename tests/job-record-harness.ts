import {createJobRigScreen} from '../web/job-rig-screen.ts';
import {rigHost,setRigHost} from '../web/rig-host.ts';
import {createJobFormDrafts,createJobFormHelpers,jobPublicationRoutes,prepareJobForms,type JobFormDependencies} from '../web/job-session.ts';
import {type PendingAskV3,type RecordSignoffStage,type UISubmissionV3} from '../src/job-contract.ts';
import {recordScreenDom,recordScreenFixture} from './helpers/job-record-screen-fixture.ts';
import {type PostPictureCase} from './helpers/job-record-fixture.ts';

// #1229: checkpoint forms retired; default record screen harness exercises active interview-picks forms.
export async function harness(picture:boolean|'parts'=false,capability:string|null='fixture',kind:'checkpoint'|'interview-picks'|'signoff'='interview-picks',boundParts=false,signoffStage?:RecordSignoffStage,postPicture?:PostPictureCase){
 const f=await recordScreenFixture(kind,picture,undefined,signoffStage,boundParts,true,undefined,false,false,postPicture),dom=await recordScreenDom();dom.set('location',{origin:f.origin});
 const state={pending:[f.ask] as PendingAskV3[],receipt:null as {publicationId:string;pageId:string;displayedNonce:string}|null,generation:f.display.publication.generation,preparing:false,closed:false};
 const submitted:UISubmissionV3[]=[],store=new Map<string,string>();
 const node=((tag:string,key?:string)=>{const value=dom.document.createElement(tag);if(key)value.textContent=key;return value;}) as JobFormDependencies['node'];
 let screen:ReturnType<typeof createJobRigScreen>;
 const drafts=createJobFormDrafts({jobId:f.session.jobId,current:()=>screen.mounted()?.record?.inspection??null,forms:()=>screen.mounted()?.record?.forms??new Map(),storage:()=>({setItem:(k,v)=>{store.set(k,v);}})});
 const deps:JobFormDependencies={node,translate:key=>key,helpers:{...createJobFormHelpers(node,key=>key),assertJobAskSource:(ask,display)=>{prepareJobForms(display,[ask],()=>null);}},draftStorage:()=>({getItem:k=>store.get(k)??null}),...drafts,access:{capability},pageId:'fixture-page',window:{state:()=>state,submit:async input=>{submitted.push(input);return {ok:false,error:{code:'JOB_ACT_INVALID',message:'fixture refusal'}};}}};
 const reads:string[]=[];
 const options:Parameters<typeof createJobRigScreen>[0]={host:{classList:{remove(){}},replaceChildren(){}} as unknown as HTMLElement,pageId:deps.pageId,access:{capability,headers:()=>new Headers(capability?{'X-Review-Capability':capability}:{})},window:deps.window,formDependencies:deps,
  readPublication:async id=>{reads.push(id);const value=f.fake.publications.get(id);return value?{ok:true,value}:{ok:false,error:{code:'JOB_PUBLICATION_UNKNOWN',message:'unknown'}};},
  routes:display=>jobPublicationRoutes(display,f.origin),translate:key=>key,refusal:error=>error instanceof Error?error.message:String(error),
  async load(){rigHost()!.attach({message(){},recordForms(){}});rigHost()!.displayed();}};screen=createJobRigScreen(options);
 return {f,dom,state,deps,screen,options,reads,submitted,store,async close(){screen.mounted()?.record?.inspection.dispose();setRigHost(null);dom.restore();await f.close();}};
}
