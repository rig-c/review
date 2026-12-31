import assert from 'node:assert/strict';
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {scriptedJobWindowFixture} from './job-window-fixture.ts';
import {jobInputHashes} from './job-api-fixture.ts';
import {withDeadline} from './walk-deadline.ts';
import {launchCdpSession, type InputCdpSession} from '../parts-explorer-browser.ts';
import {enCatalog} from '../../web/catalog-en.ts';
import {koCatalog} from '../../web/catalog-ko.ts';

/** Refuse one real displayed-ack response, then retry through a later publication on the same stream. */
export async function ackRetry(output:string,lang:'en'|'ko'){
 const out=join(output,'ack-retry',lang);await mkdir(out,{recursive:true});
 const fixture=await scriptedJobWindowFixture({c5Parts:'mesh',attachedPublisher:true});
 const profile=await mkdtemp(join(tmpdir(),'review-904-retry-')),catalog=lang==='en'?enCatalog:koCatalog;
 let page:InputCdpSession|undefined,send:((method:string,params?:Record<string,unknown>)=>Promise<unknown>)|undefined;
 let refused=false,ackRequests=0;const exceptions:unknown[]=[];
 const wait=async(label:string,condition:()=>Promise<boolean>)=>withDeadline('904.retry.'+label,20000,async signal=>{
  while(!signal.aborted){if(await condition())return;await Bun.sleep(25);}throw signal.reason;
 });
 try{
  page=await launchCdpSession(profile,{async onEvent(event,command){
   send=command;if(event.method==='Runtime.exceptionThrown')exceptions.push(event.params);
   if(event.method!=='Fetch.requestPaused')return;
   const request=event.params as {requestId:string;request:{url:string}};
   ackRequests++;
   if(!refused){refused=true;await command('Fetch.fulfillRequest',{requestId:request.requestId,responseCode:409,
    responseHeaders:[{name:'Content-Type',value:'application/json'}],
    body:Buffer.from(JSON.stringify({ok:false,error:{code:'JOB_DISPLAY_MISMATCH',message:'planted displayed ack failure'}})).toString('base64')});}
   else await command('Fetch.continueRequest',{requestId:request.requestId});
  }});
  assert.ok(send);await send('Fetch.enable',{patterns:[{urlPattern:'*/ui/displayed',requestStage:'Request'}]});
  await page.setViewport(1600,1000);const owner=new URL(fixture.host.ownerUrl);owner.searchParams.set('lang',lang);await page.goto(owner.href);
  await wait('initial waiting',()=>page!.evaluate(`document.querySelector('#workspace-ask-headline')?.textContent===${JSON.stringify(catalog['job.waiting'])}`));
  assert.deepEqual(await page.evaluate(`['#message','#layout-state','[data-part-status]'].map(s=>document.querySelector(s)?.textContent)`),['','','']);
  await page.evaluate(`window.__review904RetryDocument=crypto.randomUUID()`);const documentId=await page.evaluate('window.__review904RetryDocument');
  await fixture.publish('parts','failed-ack-904');
  await wait('ack rollback rearmed',async()=>refused&&await page!.evaluate(`!document.body.dataset.ready&&document.querySelector('#workspace-ask-headline')?.textContent===${JSON.stringify(catalog['job.waiting'])}`));
  assert.equal(await page.evaluate(`['#save','#request-changes'].some(selector=>document.querySelector(selector)?.checkVisibility())`),false);
  assert.deepEqual(await page.evaluate(`['#message','#layout-state','[data-part-status]'].map(s=>document.querySelector(s)?.textContent)`),['','','']);
  await writeFile(join(out,'waiting-after-failed-ack.png'),await page.screenshot());
  const publication=await fixture.publish('parts','retry-904');
  const frozen=await jobInputHashes(fixture.input.root);
  await wait('retry ready',()=>page!.evaluate(`document.body.dataset.ready==='true'&&document.querySelector('#send-comments')?.checkVisibility()&&document.querySelector('#workspace-ask-headline')?.textContent===${JSON.stringify(catalog["We're looking at the work together. Leave your thoughts as comments."])}`));
  assert.ok([publication.label,catalog['Parts ready. Source files remain unchanged.']].includes(await page.evaluate(`document.querySelector('#message')?.textContent`)));
  assert.equal(await page.evaluate(`document.querySelector('#layout-state')?.textContent`),catalog['Side by side']);
  assert.equal(await page.evaluate(`document.querySelector('[data-part-status]')?.textContent`),lang==='en'?'2 parts':'파츠 2개');
  assert.ok(ackRequests>=2);assert.equal(await page.evaluate('window.__review904RetryDocument'),documentId);
  assert.equal(await page.evaluate(`JSON.parse(document.querySelector('#provenance-full').textContent).sourceHash`),publication.source.sourceHash);
  assert.equal((await fixture.next()).events.some(event=>event.type==='act'),false);
  assert.deepEqual(await jobInputHashes(fixture.input.root),frozen);assert.deepEqual(exceptions,[]);
  await writeFile(join(out,'retry-filled.png'),await page.screenshot());
  await writeFile(join(out,'observations.json'),JSON.stringify({status:'PASS',lang,ackRequests,refused,retry:publication.publicationId},null,2));
  return {language:lang,timing:'ack-retry',status:'PASS'};
 }catch(error){
  await writeFile(join(out,'observations.json'),JSON.stringify({status:'RED',lang,ackRequests,refused,error:String(error),exceptions},null,2));
  if(page)await writeFile(join(out,'failure.png'),await page.screenshot()).catch(()=>{});
  return {language:lang,timing:'ack-retry',status:'RED',error:String(error)};
 }finally{await page?.close();await fixture.close();await rm(profile,{recursive:true,force:true});}
}
