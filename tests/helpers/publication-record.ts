import assert from 'node:assert/strict';
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {scriptedJobWindowFixture} from './job-window-fixture.ts';
import {recordScreenFixture} from './job-record-screen-fixture.ts';
import {jobInputHashes} from './job-api-fixture.ts';
import {withDeadline} from './walk-deadline.ts';
import {launchCdpSession, type InputCdpSession} from '../parts-explorer-browser.ts';
import {clickPartsViewControl as click} from './parts-view-shots.ts';
import {expectRecordActSubmitted} from './record-act-browser-status.ts';
import {enCatalog} from '../../web/catalog-en.ts';
import {koCatalog} from '../../web/catalog-ko.ts';
import {JOB_API_SCHEMA, JOB_API_V3_SCHEMA, JOB_COMMENT_ONLY_ACT_SCHEMA} from '../../src/job-contract.ts';
import {unchangedPublishedHeight} from './publication-height.ts';

/** Retained record routes with publication delivery held until the normal owner page is open.
 * #1229 / #1230: both plan (`checkpoint`) and `option-set` records arrive in comment mode with Send comments and zero ask forms. */
export async function recordFill(output:string,lang:'en'|'ko',kind:'checkpoint'|'option-set',alreadyPublished=false){
 const out=join(output,'record',alreadyPublished?'already-published':'first-publication',kind,lang);await mkdir(out,{recursive:true});
 const fixture=await recordScreenFixture(kind,false,undefined,undefined,false,true,undefined,false,!alreadyPublished);
 const profile=await mkdtemp(join(tmpdir(),'review-904-record-'));let page:InputCdpSession|undefined;
 const catalog=lang==='en'?enCatalog:koCatalog,prompt=catalog["We're looking at the work together. Leave your thoughts as comments."];
 try{
  const frozen=await jobInputHashes(fixture.root),owner=new URL(fixture.ownerUrl);owner.searchParams.set('lang',lang);
  if(alreadyPublished)assert.ok(fixture.session.status().publication,'positive control has publication before navigation');
  page=await launchCdpSession(profile);await page.setViewport(1600,1000);await page.goto(owner.href);
  if(!alreadyPublished){
  await withDeadline('904.record.waiting',20000,async signal=>{while(!signal.aborted){
   if(await page!.evaluate(`document.querySelector('#workspace-ask-headline')?.textContent===${JSON.stringify(catalog['job.waiting'])}`))return;
   await Bun.sleep(25);
  }throw signal.reason;});
  assert.equal(await page.evaluate(`['#save','#request-changes','#workspace-pending-ask'].some(selector=>document.querySelector(selector)?.checkVisibility())`),false);
  assert.deepEqual(await page.evaluate(`['#message','#layout-state','[data-part-status]'].map(s=>document.querySelector(s)?.textContent)`),['','','']);
  await page.evaluate(`window.__review904RecordFrame=['.topbar','.layout','#stage-layout','#rig-viewport','.inspector','#workspace-act-row'].map(selector=>({selector,node:document.querySelector(selector)}));window.__review904RecordFrameNodes=window.__review904RecordFrame;window.__review904RecordGeometryNodes=window.__review904RecordFrame.filter(({selector})=>selector!=='#rig-viewport');window.__review904RecordRects=window.__review904RecordGeometryNodes.map(({node})=>{const {x,y,width,height}=node.getBoundingClientRect();return {x,y,width,height};})`);
  await writeFile(join(out,'waiting.png'),await page.screenshot());
  if(kind==='checkpoint')fixture.fake.publish(fixture.display);else fixture.deliver();
  }else assert.ok(fixture.session.status().publication,'positive control starts with an actual retained publication');
  const filledReady=`document.body.dataset.ready==='true'&&document.querySelector('#workspace-ask-headline')?.textContent===${JSON.stringify(prompt)}&&!document.querySelector('form[data-job-ask]')&&!document.querySelector('#workspace-interview-answer')&&!document.querySelector('[id="job-record-asks"]')&&!!document.querySelector('#send-comments')?.checkVisibility()&&!!document.querySelector('#workspace-communication:not([hidden]) #inspector-feedback:not([hidden])')`;
  await withDeadline('904.record.filled',20000,async signal=>{while(!signal.aborted){
   if(await page!.evaluate(filledReady))return;
   await Bun.sleep(25);
  }throw signal.reason;});
  if(kind==='option-set'){
   await withDeadline('904.record.question-image',5000,async signal=>{while(!signal.aborted){
    if(await page!.evaluate<boolean>(`document.querySelector('#reference-content img')?.naturalWidth===2&&!document.querySelector('#reference-pane').hidden`))return;
    await Bun.sleep(25);
   }throw signal.reason;});
  }
  assert.equal(await page.evaluate(`document.querySelector('#message')?.textContent`),
   catalog[kind==='option-set'?'Not submitted':'This request has no picture.']);
  assert.equal(await page.evaluate(`document.querySelector('[data-part-status]')?.textContent`),catalog['No compiled rig catalog available']);
  if(!alreadyPublished){
    await page.evaluate(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);
    const frame=await page.evaluate<{sameNodes:boolean;rects:unknown[];originalRects:unknown[]}>(`(()=>({
      sameNodes:window.__review904RecordFrame.every(({selector,node})=>node===document.querySelector(selector)),
      rects:window.__review904RecordGeometryNodes.map(({node})=>{const {x,y,width,height}=node.getBoundingClientRect();return {x,y,width,height};}),
      originalRects:window.__review904RecordRects
    }))()`);
    await writeFile(join(out,'actual-pending-frame.json'),JSON.stringify(frame,null,2));
    assert.equal(frame.sameNodes,true);
    // #1041/#1228: the record opens the right communication panel (Comments on option-set, Checkpoint on checkpoint) and
    // its controller-less bottom panel collapses, so only the stage and bottom move. Topbar, layout and act row keep the
    // original frame; the stage keeps its origin and does not lose height.
    type Rect={x:number;y:number;width:number;height:number};const now=frame.rects as Rect[],was=frame.originalRects as Rect[];
    assert.deepEqual([now[0],now[1],now[4]],[was[0],was[1],was[4]],'record actual pending prompt keeps the original shared chrome');
    assert.deepEqual([now[2]!.x,now[2]!.y],[was[2]!.x,was[2]!.y],'stage keeps its origin');
    assert.ok(now[2]!.height>=was[2]!.height,'the collapsed bottom panel gives the stage its height');
  }else await unchangedPublishedHeight(page,out);
  assert.equal(await page.evaluate(`['#save','#request-changes'].some(selector=>document.querySelector(selector)?.checkVisibility())`),false);
  await writeFile(join(out,'just-published.png'),await page.screenshot());
  assert.equal(fixture.submissions.length,0);assert.deepEqual(await jobInputHashes(fixture.root),frozen);
  await writeFile(join(out,'observations.json'),JSON.stringify({status:'PASS',lang,kind,prompt,delivery:'retained record publication through existing fixture stream',submissions:0},null,2));
  return {language:lang,kind,alreadyPublished,status:'PASS'};
 }catch(error){
  await writeFile(join(out,'observations.json'),JSON.stringify({status:'RED',lang,kind,error:String(error)},null,2));
  if(page)await writeFile(join(out,'failure.png'),await page.screenshot()).catch(()=>{});
  return {language:lang,kind,alreadyPublished,status:'RED',error:String(error)};
 }finally{await page?.close();await fixture.close();await rm(profile,{recursive:true,force:true});}
}

/** #1225 owner verification: if a producer still sends a picks ask, the server refuses by name (JOB_REQUEST_INVALID), an
 * option-set record page keeps its picture and comments working without mounting a form, and a package page carrying a
 * legacy pending picks ask shows JOB_ASK_UNSUPPORTED while keeping the rig picture and comments working. */
export async function legacyPicksAskRefusal(output:string,lang:'en'|'ko'){
 const out=join(output,'legacy-picks-ask',lang);await mkdir(out,{recursive:true});
 const recordFixture=await recordScreenFixture('interview-picks',false);
 const pkgFixture=await scriptedJobWindowFixture();
 const profile=await mkdtemp(join(tmpdir(),'review-1225-picks-'));
 let page:InputCdpSession|undefined;
 const exceptions:unknown[]=[],catalog=lang==='en'?enCatalog:koCatalog;
 try{
  const frozenRecord=await jobInputHashes(recordFixture.root);
  const askRes=await fetch(`${recordFixture.origin}/jobs/${recordFixture.session.jobId}/api`,{
   method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+recordFixture.agentToken},
   body:JSON.stringify({schema:JOB_API_V3_SCHEMA,jobId:recordFixture.session.jobId,requestId:'legacy-picks-ask',verb:'ask',
    expectedGeneration:recordFixture.session.status().generation,idempotencyKey:'legacy-picks-ask',
    publicationId:recordFixture.display.publication.publicationId,subject:{kind:'interview-picks',questionId:'rig_type',setId:'set_rig_type_01'}}),
  });
  const askBody=await askRes.json() as {ok:boolean;error?:{code:string;message:string}};
  assert.equal(askRes.status,400);
  assert.equal(askBody.ok,false);
  assert.equal(askBody.error?.code,'JOB_REQUEST_INVALID');
  assert.equal(askBody.error?.message, 'Unknown job verb: ask');

  const publication=await pkgFixture.publish('rig','1225-legacy-picks');
  const frozenPkg=await jobInputHashes(pkgFixture.input.root);
  const pkgAskRes=await pkgFixture.call({schema:JOB_API_SCHEMA,jobId:pkgFixture.host.session.jobId,requestId:'legacy-pkg-picks',verb:'ask',
   expectedGeneration:pkgFixture.host.session.status().generation,idempotencyKey:'legacy-pkg-picks',
   publicationId:publication.publicationId,subject:{kind:'interview-picks',questionId:'rig_type',setId:'set_rig_type_01'}});
  const pkgAskBody=await pkgAskRes.json() as {ok:boolean;error?:{code:string;message:string}};
  assert.equal(pkgAskRes.status,400);
  assert.equal(pkgAskBody.error?.code,'JOB_REQUEST_INVALID');
  assert.equal(pkgAskBody.error?.message, 'Unknown job verb: ask');
  // Seed a pre-refusal pending picks ask on the package publication so the browser exercises the unsupported-ask screen path too.
  const internal=pkgFixture.host.session as unknown as {store:{update(id:string,rev:null,op:(c:{data:any})=>{data:any}):void};event(d:unknown,v:unknown):void;notify():void};
  internal.store.update(pkgFixture.host.session.jobId,null,current=>{
   const data=current.data,retained=data.publications[publication.publicationId].retained;
   data.generation++;
   const ask={askId:'legacy-pkg-picks-ask',publicationId:publication.publicationId,status:'pending',
    subject:{kind:'interview-picks',questionId:'rig_type',setId:'set_rig_type_01'},
    source:{...structuredClone(retained.source),optionSet:{id:'set_rig_type_01',sha256:'8'.repeat(64)}}};
   data.asks[ask.askId]=ask;
   internal.event(data,{type:'pending',ask});
   return {data};
  });
  internal.notify();

  page=await launchCdpSession(profile,{onEvent(event){if(event.method==='Runtime.exceptionThrown')exceptions.push(event.params);}});
  await page.setViewport(1600,1000);
  const pkgUrl=new URL(pkgFixture.host.ownerUrl);pkgUrl.searchParams.set('lang',lang);
  await page.goto(pkgUrl.href,lang);
  await withDeadline('1225.picks.pkg-refusal',20000,async signal=>{while(!signal.aborted){
   if(await page!.evaluate<boolean>(`document.body.dataset.ready==='true'&&!document.body.inert&&
     document.getElementById('review-message')?.getAttribute('title')==='JOB_ASK_UNSUPPORTED'&&
     !!document.querySelector('#rig-root canvas')&&
     !document.querySelector('#workspace-interview-answer')&&!document.querySelector('form.interview-answer')`))return;
   await Bun.sleep(25);
  }throw signal.reason;});
  const refusalState=await page.evaluate<{title:string;text:string;error:boolean;sendVisible:boolean}>(`(()=>{
   const m=document.getElementById('review-message'),s=document.getElementById('send-comments');
   return {title:m.getAttribute('title')??'',text:m.textContent.trim(),error:m.classList.contains('error'),sendVisible:!!s?.checkVisibility()};
  })()`);
  assert.deepEqual(refusalState,{title:'JOB_ASK_UNSUPPORTED',text:catalog['job.refusal.JOB_ASK_UNSUPPORTED'],error:true,sendVisible:true});
  await writeFile(join(out,'legacy-pkg-picks-refusal.png'),await page.screenshot());

  // Also verify the option-set record page renders the picture and submits comments cleanly with zero forms.
  await page.goto('about:blank');
  const recordUrl=new URL(recordFixture.ownerUrl);recordUrl.searchParams.set('lang',lang);
  await page.goto(recordUrl.href,lang);
  await withDeadline('1225.picks.record-ready',20000,async signal=>{while(!signal.aborted){
   if(await page!.evaluate<boolean>(`document.body.dataset.ready==='true'&&!document.body.inert&&
     document.querySelector('#reference-content img')?.naturalWidth===2&&
     !!document.querySelector('#workspace-communication:not([hidden]) #inspector-feedback:not([hidden])')&&
     !document.querySelector('#workspace-interview-answer')&&!document.querySelector('form.interview-answer')`))return;
   await Bun.sleep(25);
  }throw signal.reason;});
  await page.evaluate<void>(`document.querySelector('[data-comment-general]').scrollIntoView({block:'nearest'})`);
  await click(page,'[data-comment-general]');
  await withDeadline('1225.picks.composer',5000,async signal=>{while(!signal.aborted){
   if(await page!.evaluate<boolean>(`!!document.querySelector('.stage-comment-composer input')`))return;
   await Bun.sleep(25);
  }throw signal.reason;});
  await page.evaluate<void>(`(()=>{const form=document.querySelector('.stage-comment-composer');form.querySelector('input').value='Legacy picks fallback comment';form.requestSubmit();})()`);
  await withDeadline('1225.picks.comment-saved',5000,async signal=>{while(!signal.aborted){
   if(await page!.evaluate<boolean>(`!document.querySelector('.stage-comment-composer')&&!document.getElementById('send-comments').disabled`))return;
   await Bun.sleep(25);
  }throw signal.reason;});
  await click(page,'#send-comments');
  await expectRecordActSubmitted(page,expression=>withDeadline('1225.picks.submitted',10000,async signal=>{while(!signal.aborted){if(await page!.evaluate<boolean>(expression))return;await Bun.sleep(25);}throw signal.reason;}),lang,'1225 comments submitted');
  assert.equal(recordFixture.submissions.length,1);
  assert.equal(recordFixture.submissions[0]?.kind,'comments');
  const committedAct=JSON.parse(await Bun.file(recordFixture.files[0]!).text());
  assert.equal(committedAct.schema,JOB_COMMENT_ONLY_ACT_SCHEMA);
  assert.deepEqual(await jobInputHashes(recordFixture.root),frozenRecord);
  assert.deepEqual(await jobInputHashes(pkgFixture.input.root),frozenPkg);
  assert.deepEqual(exceptions,[]);
  await writeFile(join(out,'legacy-picks-commented.png'),await page.screenshot());
  await writeFile(join(out,'observations.json'),JSON.stringify({status:'PASS',lang,apiRefusal:askBody.error?.code,pkgApiRefusal:pkgAskBody.error?.code,screenRefusal:refusalState.title,actSchema:committedAct.schema},null,2));
  return {language:lang,timing:'legacy-picks-ask',status:'PASS'};
 }catch(error){
  await writeFile(join(out,'observations.json'),JSON.stringify({status:'RED',lang,error:String(error),exceptions},null,2));
  if(page)await writeFile(join(out,'failure.png'),await page.screenshot()).catch(()=>{});
  return {language:lang,timing:'legacy-picks-ask',status:'RED',error:String(error)};
 }finally{await page?.close();await recordFixture.close();await pkgFixture.close();await rm(profile,{recursive:true,force:true});}
}
