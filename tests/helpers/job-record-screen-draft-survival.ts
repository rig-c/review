import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {JOB_COMMENT_ONLY_ACT_SCHEMA,type JobCommentOnlyAct} from '../../src/job-contract.ts';
import {enCatalog} from '../../web/catalog-en.ts';
import {koCatalog} from '../../web/catalog-ko.ts';
import {recordScreenFixture} from './job-record-screen-fixture.ts';
import {
 clickReady,
 fixtureUrl,
 republishPlanEvidence,
 waitForFrames,
 type RecordScreenControls,
} from './job-record-screen-shared.ts';
import {partsDifferenceJobFixture,partsDifferenceOwnerUrl} from './parts-difference-job-fixture.ts';
import {withDeadline} from './walk-deadline.ts';

async function deleteFirstCommentAndWait(
 controls:RecordScreenControls,
 readyCondition:string,
 label:string,
){
 await clickReady(controls.page,'#stage-comment-list .stage-comment-summary',label+' summary clickable');
 await clickReady(controls.page,'.stage-comment-composer .stage-comment-delete',label+' delete clickable');
 await controls.wait(readyCondition,label+' deleted');
}

export async function draftSurvivalChecks(ctx:{
 controls:RecordScreenControls;
 output:string;
 writeDefaultLook:boolean;
 setHoldImages:(hold:boolean)=>void;
}){
 const {controls,output,writeDefaultLook,setHoldImages}=ctx;
 const {page,wait,addGeneralComment}=controls;
 setHoldImages(false);
 const out=join(output,'draft-survival');await mkdir(out,{recursive:true});
 const lookRoot=writeDefaultLook?resolve('evidence/look'):null;
 for(const lang of ['en','ko'] as const){
  await mkdir(join(out,'look',lang),{recursive:true});
  if(lookRoot)await mkdir(join(lookRoot,lang),{recursive:true});
 }
 const saveLook=async(lang:'en'|'ko',name:string)=>{
  await waitForFrames(page);
  const png=await page.screenshot();
  await writeFile(join(out,'look',lang,name),png);
  if(lookRoot)await writeFile(join(lookRoot,lang,name),png);
 };
 // #1229: converted from waiting on the removed checkpoint Pass/Fail form to waiting on the no-ask plan record ready state (#send-comments).
 const fixture=await recordScreenFixture('checkpoint',false,out,undefined,false,true,undefined,false,true);
 try{
  fixture.fake.publish(fixture.display);
  const url=fixtureUrl(fixture.ownerUrl,'en');
  await page.setViewport(1440,900);
  await page.goto('about:blank');await page.goto(url);
  const planReady=`document.body.dataset.ready==='true'&&!!document.querySelector('#stage-comment-list')&&!!document.getElementById('send-comments')&&!document.getElementById('send-comments').hidden`;
  await wait(planReady,'992 initial load');
  const readRows=()=>page.evaluate<string[]>(`[...document.querySelectorAll('#stage-comment-list .stage-comment-summary')].map(n=>n.textContent)`);
  // Bar 1: Reload
  await addGeneralComment('c1 · reload survival');
  assert.equal((await readRows()).length,1);
  await page.goto('about:blank');await page.goto(url);
  await wait(`document.querySelectorAll('#stage-comment-list .stage-comment-item').length===1&&(${planReady})`,'992 bar 1 reload');
  assert.equal((await readRows())[0]?.endsWith('c1 · reload survival'),true);
  // Bar 2: Republish, same job, draft and source hash
  await page.evaluate<void>(`document.body.dataset.ready='republishing-bar2'`);
  const pub2=await republishPlanEvidence(fixture,'992-republish-same','992-hold-2',false);
  await wait(planReady,'992 bar 2 republish');
  assert.equal((await readRows())[0]?.endsWith('c1 · reload survival'),true);
  // Bar 4: Two tabs
  await page.evaluate<void>(`(()=>{
   const [key,raw]=Object.entries(localStorage).find(([k])=>k.startsWith('rig-review-record-comments/1:'));
   const saved=JSON.parse(raw);
   const next=JSON.stringify({...saved,comments:[...saved.comments,{id:'c2-id',summary:'c2 · from tab B'}]});
   localStorage.setItem(key,next);
   window.dispatchEvent(new StorageEvent('storage',{key,newValue:next}));
   window.dispatchEvent(new StorageEvent('storage',{key,newValue:raw}));
  })()`);
  await wait(`document.querySelectorAll('#stage-comment-list .stage-comment-item').length===2`,'992 bar 4 storage event pickup');
  assert.deepEqual((await readRows()).map(s=>s.split(' · ').slice(2).join(' · ')),['c1 · reload survival','c2 · from tab B']);
  await deleteFirstCommentAndWait(controls,`document.querySelectorAll('#stage-comment-list .stage-comment-item').length===1`,'992 bar 4');
  assert.deepEqual((await readRows()).map(s=>s.split(' · ').slice(2).join(' · ')),['c2 · from tab B']);
  await page.goto('about:blank');await page.goto(url);
  await wait(`document.querySelectorAll('#stage-comment-list .stage-comment-item').length===1&&(${planReady})`,'992 bar 4 reload after delete');
  assert.deepEqual((await readRows()).map(s=>s.split(' · ').slice(2).join(' · ')),['c2 · from tab B']);
  // Bar 3: Republish with a changed source hash
  await page.evaluate<void>(`document.body.dataset.ready='republishing-bar3'`);
  const pub3=await republishPlanEvidence(fixture,'992-republish-changed','992-hold-3',true);
  assert.notEqual(pub3.source.sourceHash,pub2.source.sourceHash);
  await wait(planReady,'992 bar 3 changed source');
  const carryKey='The source changed, so {0} unsent comment(s) could not be carried over. Please add them again.';
  const expectedCarryEn=enCatalog[carryKey]!.replace('{0}','1');
  const expectedCarryKo=koCatalog[carryKey]!.replace('{0}','1');
  await wait(`document.getElementById('review-draft-state')?.textContent===${JSON.stringify(expectedCarryEn)}&&document.getElementById('dirty')?.textContent===${JSON.stringify(expectedCarryEn)}`,'992 bar 3 carry message en');
  const bar3State=await page.evaluate<{currentCount:number;oldRetained:boolean;draftState:string;dirty:string}>(`({
   currentCount:document.querySelectorAll('#stage-comment-list .stage-comment-item').length,
   oldRetained:Object.entries(localStorage).some(([k,v])=>k.startsWith('rig-review-record-comments/1:')&&v.includes('c2 · from tab B')),
   draftState:document.getElementById('review-draft-state')?.textContent??'',
   dirty:document.getElementById('dirty')?.textContent??'',
  })`);
  assert.equal(bar3State.currentCount,0);
  assert.equal(bar3State.oldRetained,true);
  assert.equal(bar3State.draftState,expectedCarryEn);
  assert.equal(bar3State.dirty,expectedCarryEn);
  await saveLook('en','changed-source.png');
  const koUrl=fixtureUrl(fixture.ownerUrl,'ko');
  await page.goto('about:blank');await page.goto(koUrl);
  await wait(planReady,'992 bar 3 changed source ko');
  await wait(`document.getElementById('review-draft-state')?.textContent===${JSON.stringify(expectedCarryKo)}&&document.getElementById('dirty')?.textContent===${JSON.stringify(expectedCarryKo)}`,'992 bar 3 carry message ko');
  const bar3Ko=await page.evaluate<{draftState:string;dirty:string}>(`({
   draftState:document.getElementById('review-draft-state')?.textContent??'',
   dirty:document.getElementById('dirty')?.textContent??'',
  })`);
  assert.equal(bar3Ko.draftState,expectedCarryKo);
  assert.equal(bar3Ko.dirty,expectedCarryKo);
  await saveLook('ko','changed-source.png');
  // Bar 5: Existing per-publication drafts still restore (fallback)
  await page.evaluate<void>(`(()=>{
   localStorage.clear();
   localStorage.setItem(${JSON.stringify(`rig-review-record-comments/1:${pub3.publicationId}:${pub3.source.sourceHash}`)},JSON.stringify({
    status:'pending',publicationId:${JSON.stringify(pub3.publicationId)},sourceHash:${JSON.stringify(pub3.source.sourceHash)},
    comments:[{id:'legacy-c1',summary:'c3 · legacy fallback'}],
   }));
  })()`);
  await page.goto('about:blank');await page.goto(url);
  await wait(`document.querySelectorAll('#stage-comment-list .stage-comment-item').length===1&&(${planReady})`,'992 bar 5 fallback');
  assert.deepEqual((await readRows()).map(s=>s.split(' · ').slice(2).join(' · ')),['c3 · legacy fallback']);
  await deleteFirstCommentAndWait(controls,`document.querySelectorAll('#stage-comment-list .stage-comment-item').length===0`,'992 bar 5 legacy');
  await page.goto('about:blank');await page.goto(url);
  await wait(planReady,'992 bar 5 reload after legacy delete');
  assert.deepEqual(await readRows(),[]);

  // #999 Bar: box-pin comment on live parts draft page
  const parts999:Record<string,unknown>={};
  for(const lang of ['en','ko'] as const){
   const pf=await partsDifferenceJobFixture({scratchParent:out});
   try{
    const pUrl=partsDifferenceOwnerUrl(pf,lang);
    await page.setViewport(1440,900);
    await page.goto('about:blank');await page.goto(pUrl);
    await wait(`document.body?.dataset.ready==='true'&&document.querySelector('#parts-canvas')?.width>0&&document.querySelector('#stage-layout')?.getAttribute('aria-busy')==='false'`,'999 parts ready '+lang);
    const drawEdgeBox=async(text:string)=>{
     if(await page.evaluate<boolean>(`!document.querySelector('#rig-viewport').classList.contains('stage-comment-mode')`))await clickReady(page,'#stage-comment','999 stage comment clickable '+lang);
     await wait(`document.querySelector('#rig-viewport').classList.contains('stage-comment-mode')`,'999 comment mode '+lang);
     const [from,to]=await page.evaluate<[{x:number;y:number},{x:number;y:number}]>(`(()=>{
      const canvas=document.getElementById('parts-canvas'),rect=canvas.getBoundingClientRect();
      return [[1.5,1.5],[10.5,9.5]].map(([x,y])=>({x:rect.left+x*rect.width/canvas.width,y:rect.top+y*rect.height/canvas.height}));
     })()`);
     await page.mouse('mouseMoved',from.x,from.y);
     await page.mouse('mousePressed',from.x,from.y);
     await page.mouse('mouseMoved',to.x,to.y);
     await page.mouse('mouseReleased',to.x,to.y);
     await wait(`!!document.querySelector('.stage-comment-composer input')`,'999 composer open '+lang);
     await page.evaluate<void>(`(()=>{
      const f=document.querySelector('.stage-comment-composer');
      const input=f.querySelector('input');
      input.value=${JSON.stringify(text)};
      input.dispatchEvent(new Event('input',{bubbles:true}));
     })()`);
    };
    const words=lang==='ko'?'검 손잡이가 손 뒤로 가야 함':'Sword grip must go behind the hand';
    await drawEdgeBox(words);
    await clickReady(page,'.stage-comment-parts [data-comment-part="body"]','999 body chip unselect clickable '+lang);
    await page.evaluate<void>(`document.querySelector('.stage-comment-composer').requestSubmit()`);
    const expectedRefusal=(lang==='ko'?koCatalog:enCatalog)['Select at least one part.']!;
    await wait(`document.querySelector('#workspace-act-row:not([hidden]) #review-message.error')?.textContent===${JSON.stringify(expectedRefusal)}`,'999 refusal in act row '+lang);
    const footer=await page.evaluate<{text:string;title:string}>(`(()=>{
     const status=document.getElementById('message');
     return {text:status.textContent,title:status.title};
    })()`);
    assert.ok(![footer.text,footer.title].some(value=>value.includes(expectedRefusal)),'refusal stays out of the footer');
    await clickReady(page,'.stage-comment-parts [data-comment-part="body"]','999 body chip reselect clickable '+lang);
    assert.equal(await page.evaluate<boolean>(`document.activeElement===document.querySelector('.stage-comment-composer input')`),true,'chip click restores focus to composer input');
    await page.evaluate<void>(`document.querySelector('.stage-comment-composer').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}))`);
    await wait(`!document.querySelector('.stage-comment-composer')&&document.querySelectorAll('.stage-comment-pin').length===1`,'999 box-pin saved '+lang);
    await page.goto('about:blank');await page.goto(pUrl);
    await wait(`document.body?.dataset.ready==='true'&&document.querySelector('#parts-canvas')?.width>0&&document.querySelector('#stage-layout')?.getAttribute('aria-busy')==='false'&&document.querySelectorAll('.stage-comment-pin').length===1`,'999 box-pin survives reload '+lang);
    assert.equal(await page.evaluate<boolean>(`[...document.querySelectorAll('#stage-comment-list .stage-comment-summary')].some(n=>n.textContent.includes(${JSON.stringify(words)}))`),true);
    if(await page.evaluate<boolean>(`document.querySelector('#stage-comment')?.getAttribute('aria-pressed')!=='true'`))await clickReady(page,'#stage-comment','999 reopen comment mode clickable '+lang);
    await wait(`document.querySelector('#stage-comment-list .stage-comment-summary')?.checkVisibility()===true`,'999 comments panel visible '+lang);
    await saveLook(lang,'box-pin-edge.png');
    await deleteFirstCommentAndWait(controls,`document.querySelectorAll('.stage-comment-pin').length===0&&document.querySelector('#send-comments')?.disabled===true`,'999 cleared before open-composer submit '+lang);
    await drawEdgeBox(words);
    await wait(`document.querySelector('#send-comments')?.checkVisibility()&&!document.querySelector('#send-comments').disabled`,'999 Send comments enabled with open composer '+lang);
    await saveLook(lang,'send-comments-open-composer.png');
    await clickReady(page,'#send-comments','999 send comments clickable '+lang);
    const submittedAct=await withDeadline<JobCommentOnlyAct>('999 finalized comment act '+lang,15_000,async signal=>{
     while(!signal.aborted){
      const ev=(await pf.next()).events.find(e=>e.type==='act'&&e.act.kind==='comments'&&e.act.publicationId===pf.publication.publicationId);
      if(ev?.type==='act'&&ev.act.kind==='comments')return ev.act;
      await Bun.sleep(50);
     }
     throw signal.reason;
    });
    await wait(`!document.querySelector('.stage-comment-composer')&&document.querySelectorAll('.stage-comment-pin').length===1&&document.querySelectorAll('#stage-comment-list .stage-comment-item').length===1`,'999 open composer committed and act sent '+lang);
    await wait(`document.querySelector('#stage-comment-list .stage-comment-summary')?.checkVisibility()===true`,'999 committed comment visible '+lang);
    await saveLook(lang,'send-comments-open-composer-after.png');
    assert.equal(submittedAct.schema,JOB_COMMENT_ONLY_ACT_SCHEMA);
    assert.equal(submittedAct.kind,'comments');
    assert.equal('askId' in submittedAct,false);
    assert.equal(submittedAct.value.comments.length,1);
    const comment=submittedAct.value.comments[0]!;
    assert.equal(comment.text,words);
    const anchor=comment.anchor;
    assert.ok(anchor&&'rigRegion' in anchor&&'parts' in anchor,'comment anchor includes parts and rigRegion');
    assert.deepEqual(anchor.parts.map(p=>p.name),['body']);
    assert.deepEqual(anchor.rigRegion,{x:4,y:4,width:7,height:6});
    parts999[lang]={actId:submittedAct.actId,text:comment.text,rigRegion:anchor.rigRegion,refusal:expectedRefusal};
   }finally{await page.goto('about:blank').catch(()=>{});await pf.close();}
  }
  await writeFile(join(out,'draft-survival.json'),JSON.stringify({bar3State,bar3Ko,parts999},null,2)+'\n');
  console.log('992_DRAFT_SURVIVAL_PASS '+JSON.stringify({bar3State,bar3Ko,parts999}));
 }finally{await page.goto('about:blank').catch(()=>{});await fixture.close();}
}
