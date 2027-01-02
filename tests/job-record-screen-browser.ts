/** #750/#986/#1230 browser checks for record option-set pictures, shared main viewport controls, communication panel resize and draft survival.
 * Form-specific cases (long interview pick scroll/focus, survey hitbox layout, empty-note form baseline)
 * were removed (#1230 removes the answer form).
 * --serve starts a loopback fixture for interactive review without launching Chromium. */
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {launchCdpSession,type InputCdpSession} from './parts-explorer-browser.ts';
import {recordPictureChecks} from './helpers/record-picture-checks.ts';
import {draftSurvivalChecks} from './helpers/job-record-screen-draft-survival.ts';
import {firstQuestionInDrawer,liveQuestionDraftChecks,questionViewportControls} from './helpers/job-record-screen-question-checks.ts';
import {runRecordScreenServe} from './helpers/job-record-screen-serve.ts';
import {createRecordScreenControls,sha,type CdpCommand} from './helpers/job-record-screen-shared.ts';

const arg=(name:string)=>{const i=Bun.argv.indexOf(name);return i<0?undefined:Bun.argv[i+1];};
const serveMode=Bun.argv.includes('--serve');
const interviewOnly=Bun.argv.includes('--interview-only');
const completedPicture=Bun.argv.includes('--completed-picture')||Bun.argv.includes('--question-tab');
const freshParts=Bun.argv.includes('--fresh-parts');
const postQuestionPictures=Bun.argv.includes('--post-question-pictures');
const boundRigPictureOnly=Bun.argv.includes('--bound-rig-picture');
const workspace986=Bun.argv.includes('--workspace-986');

const outputArg=arg('--out');
const output=outputArg===undefined?await mkdtemp(join(tmpdir(),'review-750-evidence-')):resolve(outputArg);
if(outputArg!==undefined)await mkdir(output,{recursive:true});

if(serveMode){
 try{
  await runRecordScreenServe({
   fixtureKind:arg('--fixture'),
   language:arg('--lang')??'en',
   painting:arg('--painting'),
   output,
  });
 }finally{
  if(outputArg===undefined)await rm(output,{recursive:true,force:true});
 }
 process.exit(0);
}

console.log('750_BROWSER_ARTIFACTS '+output);
const profile=await mkdtemp(join(tmpdir(),'review-750-browser-'));
let page:InputCdpSession|undefined;
let command:CdpCommand|undefined;
let holdImages=false;
const pausedImages:string[]=[];
const consoleErrors:unknown[]=[];
const exceptions:unknown[]=[];
const mutations:{method:string;path:string}[]=[];
const cases:unknown[]=[];
let persistedActs=0;

const flushPausedImages=async()=>{
 if(!command)return;
 for(const requestId of pausedImages.splice(0)){
  await command('Fetch.continueRequest',{requestId}).catch(()=>{});
 }
};

try{
 page=await launchCdpSession(profile,{
  sendDeadlineMs:20_000,
  onEvent:(event,send)=>{
   command=send;
   if(event.method==='Fetch.requestPaused'){
    const id=event.params!.requestId as string;
    if(holdImages)pausedImages.push(id);
    else void send('Fetch.continueRequest',{requestId:id});
   }
   if(event.method==='Runtime.consoleAPICalled'&&event.params?.type==='error')consoleErrors.push(event.params);
   if(event.method==='Runtime.exceptionThrown')exceptions.push(event.params);
   if(event.method==='Network.requestWillBeSent'){
    const request=event.params?.request as {method:string;url:string}|undefined;
    if(request&&request.method!=='GET')mutations.push({method:request.method,path:new URL(request.url).pathname});
   }
  },
 });
 await command!('Fetch.enable',{patterns:[{urlPattern:'*/api/interview/image/*'}]});
 await command!('Runtime.enable');
 await command!('Network.enable');
 await command!('Network.setCacheDisabled',{cacheDisabled:true});
 await command!('Page.addScriptToEvaluateOnNewDocument',{source:`globalThis.__record750legacySeen=false;new MutationObserver(()=>{if(document.body?.classList.contains('job-window')||document.querySelector('[data-job-forms]'))globalThis.__record750legacySeen=true;}).observe(document,{subtree:true,childList:true,attributes:true});`});
 const controls=createRecordScreenControls(page,(method,params)=>command!(method,params));
 const {postQuestionPictureChecks,boundRigPictureChecks}=recordPictureChecks({
  page,
  command:(method,params)=>command!(method,params),
  output,
  consoleErrors,
  exceptions,
  sha,
  wait:controls.wait,
  waitForRecordComments:controls.waitForRecordComments,
  addGeneralComment:controls.addGeneralComment,
  assertNoDialogViewer:controls.assertNoDialogViewer,
  rememberPainting:controls.rememberPainting,
  assertPaintingPersists:controls.assertPaintingPersists,
 });
 const setHoldImages=(hold:boolean)=>{holdImages=hold;};
 const questionContext={
  controls,
  output,
  interviewOnly,
  freshParts,
  consoleErrors,
  cases,
  onPersistedAct:()=>{persistedActs++;},
  setHoldImages,
  flushPausedImages,
  pausedImageCount:()=>pausedImages.length,
 };
 if(Bun.argv.includes('--viewport-controls'))await questionViewportControls(controls);
 else if(Bun.argv.includes('--draft-survival'))await draftSurvivalChecks({controls,output,writeDefaultLook:outputArg===undefined,setHoldImages});
 else if(Bun.argv.includes('--first-question-drawer'))await firstQuestionInDrawer({controls,output,consoleErrors,setHoldImages});
 else if(boundRigPictureOnly)await boundRigPictureChecks();
 else if(postQuestionPictures)await postQuestionPictureChecks();
 else{
  await questionViewportControls(controls);
  await firstQuestionInDrawer({controls,output,consoleErrors,setHoldImages});
  if(!completedPicture||workspace986)await liveQuestionDraftChecks(questionContext);
  if(!interviewOnly&&!freshParts&&!completedPicture){
   await postQuestionPictureChecks();
   await boundRigPictureChecks();
  }
  assert.equal(exceptions.length,0,'no browser exceptions');
  assert.ok(mutations.every(request=>/\/ui\/(?:displayed|acts)$/.test(request.path)),'no backdrop mutation requests');
  const result={cases:cases.length,persistedActs,persistedByteComparisons:persistedActs,languages:['en','ko'],workspace986,exceptions,mutations,browserWorkers:'shared launchCdpSession defaults'};
  await writeFile(join(output,'result.json'),JSON.stringify(result,null,2)+'\n');
  console.log('750_BROWSER_PASS '+JSON.stringify(result));
 }
}catch(error){
 await writeFile(join(output,'failure.json'),JSON.stringify({error:String(error),exceptions,mutations,completedCases:cases},null,2)+'\n');
 if(page)await writeFile(join(output,'failure.png'),await page.screenshot()).catch(()=>{});
 throw error;
}finally{
 holdImages=false;
 await flushPausedImages();
 await page?.close().catch(()=>{});
 await rm(profile,{recursive:true,force:true});
}
