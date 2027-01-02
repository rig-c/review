import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {isAbsolute,join} from 'node:path';
import {jobWindowResources} from '../../src/job-front.ts';
import {optionSetsJobFixture,recordScreenFixture} from './job-record-screen-fixture.ts';
import {partsDifferenceJobFixture,partsDifferenceOwnerUrl} from './parts-difference-job-fixture.ts';
import {fixtureUrl,republishPlanEvidence} from './job-record-screen-shared.ts';

function waitForSignal(){
 return new Promise<void>(resolve=>{
  const stop=()=>{process.off('SIGINT',stop);process.off('SIGTERM',stop);resolve();};
  process.once('SIGINT',stop);
  process.once('SIGTERM',stop);
 });
}

export async function runRecordScreenServe(options:{
 fixtureKind:string|undefined;
 language:string;
 painting:string|undefined;
 output:string;
}):Promise<void>{
 const {fixtureKind,language,painting,output}=options;
 if(fixtureKind&&['live','joined-plan-1004','pictureless'].includes(fixtureKind)){
  assert.ok(language==='en'||language==='ko','--lang must be en or ko');
  assert.ok(painting===undefined||fixtureKind==='joined-plan-1004'&&isAbsolute(painting),'--painting takes an absolute PNG path with --fixture joined-plan-1004');
  const fixture=fixtureKind==='joined-plan-1004'
   ?await optionSetsJobFixture({count:4,subjectless:true,...painting!==undefined?{painting:await readFile(painting)}:{}})
   :await recordScreenFixture('option-set',false,output,undefined,false,fixtureKind==='live');
  try{
   console.log(fixtureUrl(fixture.ownerUrl,language));
   await waitForSignal();
  }finally{await fixture.close();}
  return;
 }

 const serveScratch=await mkdtemp(join(tmpdir(),'review-750-serve-'));
 const closers:(()=>Promise<void>)[]=[];
 try{
  if(!fixtureKind||fixtureKind==='draft-survival-changed-source'){
   const baseResources=jobWindowResources();
   let seedScript='';
   const resources:ReturnType<typeof jobWindowResources>=async name=>{
    const res=await baseResources(name);
    if(name==='main.js'&&seedScript)return seedScript+'\n'+await new Response(res).text();
    return res;
   };
   const fixture=await recordScreenFixture('checkpoint',false,serveScratch,'plan-approved',false,true,resources,false,true);
   closers.push(()=>fixture.close());
   const priorPub=fixture.display.publication;
   const seedKey=`rig-review-record-comments/1:${fixture.session.jobId}:plan:${priorPub.source.sourceHash}`;
   const seedVal=JSON.stringify({status:'pending',publicationId:priorPub.publicationId,sourceHash:priorPub.source.sourceHash,comments:[{id:'seed-c1',summary:'c1 · unsent comment before source hash change'}]});
   seedScript=`try{if(!localStorage.getItem(${JSON.stringify(seedKey)}))localStorage.setItem(${JSON.stringify(seedKey)},${JSON.stringify(seedVal)});}catch{}`;
   const pub2=await republishPlanEvidence(fixture,'serve-republish-changed','serve-hold-2',true);
   for(const lang of ['ko','en'] as const){
    const u=new URL(fixture.ownerUrl);u.searchParams.set('lang',lang);
    console.log(JSON.stringify({fixture:'draft-survival-changed-source',lang,url:u.href,pid:process.pid,priorSourceHash:priorPub.source.sourceHash,currentSourceHash:pub2.source.sourceHash,clicks:['1. Open URL to view the Comments panel and footer #review-draft-state / #dirty.']}));
   }
  }
  if(!fixtureKind||fixtureKind==='parts-box-pin'){
   const pf=await partsDifferenceJobFixture({scratchParent:serveScratch});
   closers.push(()=>pf.close());
   for(const lang of ['ko','en'] as const){
    console.log(JSON.stringify({fixture:'parts-box-pin',lang,url:partsDifferenceOwnerUrl(pf,lang),pid:process.pid,sourceHash:pf.publication.source.sourceHash,clicks:['1. Click + Comment (#stage-comment) and drag a box across the part edge.', '2. Type comment text in the open composer (Send comments / 코멘트 보내기 enables immediately).', '3. Press Enter to save the clamped box pin, or click Send comments (#send-comments) directly while the composer is open.']}));
   }
  }
  await waitForSignal();
 }finally{
  await Promise.allSettled(closers.map(close=>close()));
  await rm(serveScratch,{recursive:true,force:true});
 }
}
