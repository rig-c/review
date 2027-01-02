import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {PNG} from 'pngjs';
import {parseCommentOnlyAct} from '../../src/job-api.ts';
import {JOB_COMMENT_ONLY_ACT_SCHEMA} from '../../src/job-contract.ts';
import {enCatalog} from '../../web/catalog-en.ts';
import {koCatalog} from '../../web/catalog-ko.ts';
import {jobInputHashes} from './job-api-fixture.ts';
import {recordScreenFixture} from './job-record-screen-fixture.ts';
import {
 clickReady,
 controlSelector,
 fixtureUrl,
 paintingSelector,
 sharedControls,
 sha,
 type Rect,
 type RecordScreenControls,
} from './job-record-screen-shared.ts';
import {expectRecordActSubmitted} from './record-act-browser-status.ts';
import {recordViewportControls} from './record-viewport-controls.ts';
import {withDeadline} from './walk-deadline.ts';

export interface QuestionChecksContext {
 controls:RecordScreenControls;
 output:string;
 interviewOnly:boolean;
 freshParts:boolean;
 consoleErrors:unknown[];
 cases:unknown[];
 onPersistedAct:()=>void;
 setHoldImages:(hold:boolean)=>void;
 flushPausedImages:()=>Promise<void>;
 pausedImageCount:()=>number;
}

export async function questionViewportControls(controls:RecordScreenControls){
 const {page,command,wait,readPainting,selectInterviewImage,sharedCameraChecks}=controls;
 await page.setViewport(1440,900);
 const width=480,swatch=new PNG({width,height:240});
 swatch.data.fill(0x90);
 const bytes=PNG.sync.write(swatch);
 for(const language of ['en','ko'] as const){
  const fixture=await recordScreenFixture('option-set',false,undefined,undefined,false,false);
  const open=async()=>page.goto(fixtureUrl(fixture.ownerUrl,language));
  try{
   await open();
   await wait(`document.body?.dataset.ready==='true'&&document.querySelector('#rig-empty')?.checkVisibility()&&
    document.querySelector('#view-menu [data-view="compare"]')`,'1128 empty record mounted');
   await recordViewportControls(page,command,language,true);
   await fixture.republishOptionSet({questionImages:true,questionImage:bytes});
   await readPainting(width);
   await wait(`document.querySelector('#reference-empty').hidden`,'1128 image loaded');
   await recordViewportControls(page,command,language,false);
   await sharedCameraChecks();
   await page.evaluate(`globalThis.questionImage=document.querySelector('${paintingSelector}');true`);
   await selectInterviewImage(0);
   await readPainting(width);
   assert.ok(await page.evaluate(`document.querySelector('${paintingSelector}')!==globalThis.questionImage`),'View switch invokes the image handler');
   await fixture.republishOptionSet({questionImages:false});
   await wait(`!document.querySelector('${paintingSelector}')&&!document.querySelector('#view-menu [data-view="interview-image-0"]')`,'1128 question image released');
   await recordViewportControls(page,command,language,true);
   // Replay a pictured option-set publication when opening the page fresh.
   await page.goto('about:blank');
   await fixture.republishOptionSet({questionImages:true,questionImage:bytes});
   await open();
   await readPainting(width);
   await wait(`document.querySelector('#reference-empty').hidden`,'1128 image loaded at open');
   await recordViewportControls(page,command,language,false);
   console.log('1128_QUESTION_PASS '+language);
  }finally{await page.goto('about:blank').catch(()=>{});await fixture.close();}
 }
}

export async function liveQuestionDraftChecks(ctx:QuestionChecksContext){
 const {controls,output,interviewOnly,freshParts,cases,onPersistedAct,setHoldImages,flushPausedImages,pausedImageCount}=ctx;
 const {
  page,command,wait,waitForRecordComments,addGeneralComment,assertNoDialogViewer,
  readPainting,selectInterviewImage,rememberPainting,assertPaintingPersists,resizeQuestionPanel,
 }=controls;
 const sizes=interviewOnly?[[1600,1000],[1440,900]] as const:[[1600,1000]] as const;
 for(const [width,height] of sizes){
  await page.setViewport(width,height);
  for(const language of ['en','ko'] as const){
   const fixture=await recordScreenFixture('option-set',false,undefined,undefined,freshParts);
   try{
    const before=await jobInputHashes(fixture.root);
    const catalog=language==='en'?enCatalog:koCatalog,out=join(output,`${width}x${height}`,'option-set','empty',language);
    await mkdir(out,{recursive:true});fixture.output(out);
    const url=fixtureUrl(fixture.ownerUrl,language);
    await page.goto('about:blank');
    const hold=!freshParts;
    setHoldImages(hold);
    if(hold)await command('Page.navigate',{url});
    else await page.goto(url);
    await waitForRecordComments();
    const dialogs=await assertNoDialogViewer();assert.ok(dialogs.every(dialog=>!dialog.open));
    const screen=await page.evaluate<{language:string;width:number;height:number;legacySeen:boolean;legacyForms:number;topbars:number;viewports:number;noPicture:string;emptyListText:string;saveState:string;controls:string[]}>(`({
     language:document.documentElement.lang,width:innerWidth,height:innerHeight,legacySeen:globalThis.__record750legacySeen,
     legacyForms:document.querySelectorAll('[data-job-forms]').length,topbars:document.querySelectorAll('.topbar').length,
     viewports:document.querySelectorAll('#rig-viewport').length,noPicture:document.getElementById('rig-empty').textContent,
     emptyListText:document.querySelector('[data-part-list]')?.textContent??'',saveState:document.getElementById('dirty').textContent,
     controls:[...document.querySelectorAll(${JSON.stringify(controlSelector)})].map(node=>node.id)
    })`);
    assert.equal(screen.language,language);assert.equal(screen.width,width);assert.equal(screen.height,height);
    assert.equal(screen.legacySeen,false);assert.equal(screen.legacyForms,0);assert.equal(screen.topbars,1);assert.equal(screen.viewports,1);
    assert.deepEqual(screen.controls,sharedControls);
    const observation:Record<string,unknown>={language,width,height,screen,dialogs,sourceHash:fixture.display.publication.source.sourceHash,
     readerPhases:fixture.reader.calls.map(call=>call.phase),fixture:'synthetic trusted-host record reader and deterministic act writer'};
    if(freshParts){
     await wait(`document.getElementById('renderer-state')?.textContent===${JSON.stringify(catalog['Parts raster drawn · Canvas2D'])}`,'bound parts raster drawn');
     assert.notEqual(screen.noPicture,catalog['This request has no picture.']);assert.equal(fixture.display.publication.previousPublicationId,null);
     await wait(`document.querySelectorAll('[data-part-list] button').length>0`,'fresh parts list');
    }else{
     assert.equal(screen.emptyListText,'');assert.equal(screen.saveState,catalog['Not submitted']);
     // Hold the image request while the Comments panel is already available.
     await withDeadline('986 held painting request',5_000,async signal=>{
      while(!pausedImageCount()){signal.throwIfAborted();await Bun.sleep(25);}
     });
     await waitForRecordComments();
     const stageRect=()=>page.evaluate<Rect>(`document.querySelector('#stage-layout').getBoundingClientRect().toJSON()`);
     const loading=await stageRect();
     assert.ok(loading.width>0&&loading.height>0,'the shared stage has space while the painting request is held');
     assert.equal(await page.evaluate<number>(`document.querySelector('${paintingSelector}')?.naturalWidth??0`),0);
     await writeFile(join(out,'option-loading.png'),await page.screenshot());
     setHoldImages(false);
     await flushPausedImages();
     const loadedPainting=await readPainting(2);
     const loaded=await stageRect();
     assert.deepEqual(loaded,loading,'painting load preserves the shared stage geometry');
     observation.imageLoading={loading,loaded,loadedPainting};
     const imageCount=fixture.session.retainedSourceV3(fixture.display.publication.publicationId).questions[0]!.images.length;
     assert.ok(imageCount>0);
     assert.equal(await page.evaluate<number>(`document.querySelectorAll('#view-menu [data-view^=interview-image-]').length`),imageCount);
     for(let index=0;index<imageCount;index++){
      await selectInterviewImage(index);
      const painting=await readPainting(2,index);
      assert.ok(new URL(painting.src).pathname.startsWith(fixture.display.routes.apiBase+'interview/image/'));
      const pixel=await page.evaluate<number[]>(`(()=>{
       const canvas=document.createElement('canvas'),context=canvas.getContext('2d');
       context.drawImage(document.querySelector('${paintingSelector}'),0,0);
       return [...context.getImageData(0,0,1,1).data];
      })()`);
      assert.deepEqual(pixel,[40,160,220,255]);
      await writeFile(join(out,'option-image-'+index+'.png'),await page.screenshot());
     }
     observation.optionImagesShown=imageCount;
     observation.resized=await resizeQuestionPanel();
    }
    const commentWords=`Option-set draft · ${language}`;
    await addGeneralComment(commentWords);
    await page.goto('about:blank');await page.goto(url);await waitForRecordComments();
    await wait(`document.querySelectorAll('#stage-comment-list .stage-comment-item').length===1`,'comment draft survives reload');
    const painting=freshParts?null:await (async()=>{await readPainting(2);return rememberPainting();})();
    await clickReady(page,'#send-comments','send comments clickable');
    await expectRecordActSubmitted(page,wait,language,'option-set comment submitted');
    if(painting){
     observation.savedPainting=await assertPaintingPersists(painting);
     await clickReady(page,'#stage-comment','stage comment pin mode open clickable');
     await wait(`!!document.querySelector('#reference-viewport.stage-comment-mode')&&!document.querySelector('#rig-viewport.stage-comment-mode')`,'sealed question image takes pin mode (#1048)');
     await clickReady(page,'#stage-comment','stage comment pin mode close clickable');
     await wait(`!document.querySelector('#reference-viewport.stage-comment-mode')`,'pin mode closes again');
    }
    const path=join(out,'one-screen.json');assert.ok(existsSync(path));
    const bytes=await readFile(path,'utf8'),act=parseCommentOnlyAct(JSON.parse(bytes));
    assert.equal(act.schema,JOB_COMMENT_ONLY_ACT_SCHEMA);
    assert.equal(act.kind,'comments');
    assert.deepEqual(act.value,{comments:[{text:commentWords}]});
    observation.persistedAct={bytes:Buffer.byteLength(bytes),oneScreenSha256:sha(bytes),oneScreenFile:path};
    await writeFile(join(out,'one-screen-submitted.png'),await page.screenshot());
    await writeFile(join(out,'observations.json'),JSON.stringify(observation,null,2)+'\n');cases.push(observation);onPersistedAct();
    console.log('750_BROWSER_CASE_PASS '+language+' '+width+'x'+height+' bytes='+Buffer.byteLength(bytes));
    assert.deepEqual(await jobInputHashes(fixture.root),before,'inspected source files remain immutable');
   }finally{
    setHoldImages(false);
    await flushPausedImages();
    await page.goto('about:blank').catch(()=>{});
    await fixture.close();
   }
  }
 }
}

/** The waiting layout can dock the inspector before the first option-set publication binds Comments in the right communication panel. */
export async function firstQuestionInDrawer(ctx:{
 controls:RecordScreenControls;
 output:string;
 consoleErrors:unknown[];
 setHoldImages:(hold:boolean)=>void;
}){
 const {controls:{page,wait},output,consoleErrors,setHoldImages}=ctx;
 setHoldImages(false);
 for(const language of ['en','ko'] as const){
  const out=join(output,'first-question-drawer',language);
  await mkdir(out,{recursive:true});
  const fixture=await recordScreenFixture('option-set',false,out,undefined,false,true,undefined,false,true,'bound-rig');
  const url=fixtureUrl(fixture.ownerUrl,language);
  const body='#workspace-drawer-inspectorHeight > .inspector-body';
  const errorsBefore=consoleErrors.length;
  try{
   await page.setViewport(1000,320);
   await page.goto('about:blank');await page.goto(url);
   await wait(`!!document.querySelector('${body}')&&document.querySelector('#workspace-ask-headline')?.checkVisibility()`,'941 waiting inspector docked');
   const before:{inRoot:boolean;drawerBodies:number;height:number}=await page.evaluate(`({
    inRoot:!!document.querySelector('#app .inspector-body'),drawerBodies:document.querySelectorAll('${body}').length,height:innerHeight
   })`);
   assert.deepEqual(before,{inRoot:false,drawerBodies:1,height:320});
   await writeFile(join(out,'before-delivery.json'),JSON.stringify(before));
   fixture.deliver();
   const generalButton='#workspace-communication #inspector-feedback [data-comment-general]';
   await withDeadline('941 first publication or refusal',20_000,async signal=>{
    while(!signal.aborted){
     if(consoleErrors.length>errorsBefore||await page.evaluate<boolean>(`!!document.querySelector('${generalButton}')?.checkVisibility()`))return;
     await Bun.sleep(30);
    }
    throw signal.reason;
   });
   const after:{language:string;generalVisible:boolean;drawerOpen:boolean}=await page.evaluate(`({
    language:document.documentElement.lang,
    generalVisible:!!document.querySelector('${generalButton}')?.checkVisibility(),
    drawerOpen:!!document.querySelector('#workspace-communication')?.checkVisibility()
   })`);
   const errors=consoleErrors.slice(errorsBefore);
   await writeFile(join(out,'after-delivery.json'),JSON.stringify({after,errors},null,2));
   await writeFile(join(out,'first-load.png'),await page.screenshot());
   console.log('941_FIRST_QUESTION '+JSON.stringify({language,before,after,errors}));
   assert.equal(errors.length,0,JSON.stringify(errors));
   assert.equal(after.language,language);assert.equal(after.drawerOpen,true);
   assert.equal(after.generalVisible,true,'first option-set publication shows Comments in the communication panel');
  }finally{await page.goto('about:blank').catch(()=>{});await fixture.close();}
 }
}
