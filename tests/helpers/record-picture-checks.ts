import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import type {InputCdpSession} from '../parts-explorer-browser.ts';
import {PNG} from 'pngjs';
import {clickPartsViewControl as click} from './parts-view-shots.ts';
import {expectRecordActSubmitted} from './record-act-browser-status.ts';
import {withDeadline} from './walk-deadline.ts';
import {jobInputHashes} from './job-api-fixture.ts';
import {recordScreenFixture} from './job-record-screen-fixture.ts';
import {SYNTHETIC_RIG_MODEL,SYNTHETIC_RIG_PAGE,SYNTHETIC_RIG_RGB} from './job-record-fixture.ts';
import {parseCommentOnlyAct} from '../../src/job-api.ts';
import {enCatalog} from '../../web/catalog-en.ts';
import {koCatalog} from '../../web/catalog-ko.ts';
import {JOB_COMMENT_ONLY_ACT_SCHEMA} from '../../src/job-contract.ts';

export function recordPictureChecks<Painting>(context: {
 page:InputCdpSession;
 command:(method:string,params?:Record<string,unknown>)=>Promise<unknown>;
 output:string;
 consoleErrors:unknown[];
 exceptions:unknown[];
 sha:(bytes:Uint8Array|string)=>string;
 wait:(expression:string,label:string)=>Promise<void>;
 waitForRecordComments:()=>Promise<void>;
 addGeneralComment:(text:string)=>Promise<void>;
 assertNoDialogViewer:()=>Promise<{open:boolean}[]>;
 rememberPainting:()=>Promise<Painting>;
 assertPaintingPersists:(previous:Painting)=>Promise<unknown>;
}){
 const {page,command,output,consoleErrors,exceptions,sha,wait,waitForRecordComments,
  addGeneralComment,assertNoDialogViewer,rememberPainting,assertPaintingPersists}=context;

async function assertNoPictureRecordControls(reason:string,catalog:Record<string,string>){
 const state=await page.evaluate<{
  commentsOpen:boolean;
  stageHasReason:boolean;
  controls:{id:string;kind:string;ownLabel:string;accessibleName:string;ariaDescription:string|null;title:string|null}[];
 }>(`(()=>{
  const panel=document.querySelector('#workspace-communication:not([hidden]) #inspector-feedback:not([hidden])');
  const panelRect=panel?.getBoundingClientRect();
  const empty=document.getElementById('rig-empty');
  const declaredLabels={
   'idle-blink-marker':${JSON.stringify(catalog['Blink time'])},
   'play':${JSON.stringify(catalog['Play'])},
   'report-previous':${JSON.stringify(catalog['Previous event page'])},
   'report-next':${JSON.stringify(catalog['Next event page'])},
  };
  const nodes=[...document.querySelectorAll('.inspector [role="tab"]:disabled,.inspector input[type="checkbox"]:disabled:not([aria-hidden="true"]),.workspace-secondary-toolbar input[type="checkbox"]:disabled,.inspector button:not([role="tab"]):disabled,.workspace-secondary-toolbar button:disabled')];
  const controls=nodes.map(control=>{
   const labelledBy=control.getAttribute('aria-labelledby');
   const byText=labelledBy?labelledBy.split(/\\s+/).map(id=>document.getElementById(id)?.textContent?.trim()??'').filter(Boolean).join(' '):'';
   const wrapping=control.closest('label'),explicit=control.id?document.querySelector('label[for="'+control.id+'"]'):null;
   const ownLabel=(declaredLabels[control.id]||byText||(control.tagName==='BUTTON'?(control.childElementCount?control.childNodes[0]?.textContent:control.textContent):(wrapping?(wrapping.querySelector('span')?.textContent??[...wrapping.childNodes].find(n=>n.nodeType===3&&n.nodeValue?.trim())?.nodeValue):explicit?.textContent))||'').trim();
   const accessibleName=(byText||control.getAttribute('aria-label')||control.textContent||control.getAttribute('title')||'').trim();
   const kind=control.getAttribute('role')==='tab'?'tab':control.tagName==='INPUT'?'checkbox':'button';
   return {id:control.id||control.tagName.toLowerCase(),kind,ownLabel,accessibleName,ariaDescription:control.getAttribute('aria-description'),title:control.getAttribute('title')};
  });
  return {
   commentsOpen:!!panel&&!!panelRect&&panelRect.width>0&&panelRect.height>0,
   stageHasReason:empty?.textContent===${JSON.stringify(reason)},
   controls,
  };
 })()`);
 assert.equal(state.commentsOpen,true,'#955/#1230 Comments panel is open on no-picture option-set page');
 assert.equal(state.stageHasReason,true,'#955 stage states the missing-picture absence sentence');
 assert.ok(state.controls.some(c=>c.kind==='tab')&&state.controls.some(c=>c.kind==='checkbox')&&state.controls.some(c=>c.kind==='button'),'#955 unavailable tabs, checkboxes, and buttons are present');
 for(const control of state.controls){
  assert.ok(control.ownLabel.length>0,`#955 ${control.kind}#${control.id} has its own visible label`);
  assert.equal(control.accessibleName,control.ownLabel,`#955 ${control.kind}#${control.id} accessible name is its own label`);
  assert.notEqual(control.accessibleName,reason,`#955 ${control.kind}#${control.id} accessible name is not the missing-picture reason`);
  assert.equal(control.ariaDescription,reason,`#955 ${control.kind}#${control.id} aria-description is the missing-picture reason`);
  assert.notEqual(control.title,reason,`#955 ${control.kind}#${control.id} title is not the missing-picture reason`);
 }
 const ax=await command('Accessibility.getFullAXTree') as {nodes?:{ignored?:boolean;role?:{value?:string};name?:{value?:string};description?:{value?:string};properties?:{name:string;value?:{value?:unknown}}[]}[]};
 const axNodes=ax.nodes??[];
 assert.equal(axNodes.some(node=>['tab','checkbox','button'].includes(node.role?.value??'')&&node.name?.value===reason),false,'#955 no tab, checkbox, or button in AXTree uses the missing-picture reason as its accessible name');
 const axDisabled=axNodes.filter(node=>!node.ignored&&['tab','checkbox','button'].includes(node.role?.value??'')&&node.properties?.some(p=>p.name==='disabled'&&p.value?.value===true)&&node.description?.value===reason);
 assert.ok(axDisabled.length>=3,'#955 AXTree reports visible disabled controls with aria-description');
 for(const node of axDisabled){
  assert.ok((node.name?.value?.trim().length??0)>0,'#955 AXTree node has non-empty accessible name');
  assert.notEqual(node.name?.value,reason,'#955 AXTree accessible name is own label, not the missing-picture reason');
  assert.equal(node.description?.value,reason,'#955 AXTree description is the missing-picture reason');
 }
}

/** The footer caption names the camera mode the Camera sync checkbox shows, before and after a toggle. */
async function assertCameraCaptionFollowsSync(catalog:Record<string,string>) {
 const read = () => page.evaluate<{checked:boolean;caption:string}>(`({
  checked:document.getElementById('camera-sync').checked,caption:document.getElementById('coordinates').textContent})`);
 const expected = (checked:boolean) => catalog[checked
  ? 'Cameras synchronized · drag to pan · scroll to zoom' : 'Independent cameras · drag to pan · scroll to zoom'];
 const initial = await read();
 assert.equal(initial.caption,expected(initial.checked),'#993 camera caption follows the camera-sync checkbox');
 await click(page,'#camera-sync');
 await wait(`document.getElementById('camera-sync').checked===${!initial.checked}`,'#993 camera-sync toggled');
 const toggled = await read();
 assert.equal(toggled.caption,expected(toggled.checked),'#993 camera caption follows the camera-sync checkbox after a toggle');
 await click(page,'#camera-sync');
 await wait(`document.getElementById('camera-sync').checked===${initial.checked}`,'#993 camera-sync restored');
 assert.equal((await read()).caption,expected(initial.checked),'#993 camera caption follows the camera-sync checkbox after restore');
}
async function assertOriginalPainting(base: string, expectedHash: string) {
 await wait(`(()=>{const image=document.querySelector('#reference-content img');
  return !!image?.naturalWidth && image.checkVisibility() && image.getBoundingClientRect().width>0;
 })()`,'955 original painting in the main view');
 const image = await page.evaluate<{src:string;rgba:number[]}>(`(()=>{
  const image=document.querySelector('#reference-content img'),canvas=document.createElement('canvas');
  canvas.width=canvas.height=2;
  const ctx=canvas.getContext('2d');ctx.drawImage(image,0,0);
  return {src:image.currentSrc,rgba:[...ctx.getImageData(0,0,1,1).data]};
 })()`);
 assert.deepEqual(image.rgba,[40,160,220,255]);
 assert.ok(new URL(image.src).pathname.startsWith(base+'interview/image/'));
 const response = await fetch(image.src);
 assert.equal(response.status,200);
 assert.equal(sha(new Uint8Array(await response.arrayBuffer())),expectedHash);
 return expectedHash;
}

async function postQuestionPictureChecks(){
 await page.setViewport(1440,900);
 const observations:{variant:string;language:string;sha256?:string}[]=[];
 for(const variant of ['scene','unsealed-scene','rig','legacy'] as const){
  const fixture=await recordScreenFixture('option-set',false,undefined,undefined,false,true,undefined,false,false,variant);
  try{
   for(const language of ['en','ko'] as const){
    const url=new URL(fixture.ownerUrl);url.searchParams.set('lang',language);
    await page.goto('about:blank');await page.goto(url.href);
    await waitForRecordComments();
    assert.ok((await assertNoDialogViewer()).every(dialog=>!dialog.open));
    const observation:{variant:string;language:string;sha256?:string}={variant,language};
    if(variant==='scene'){
     await wait(`(()=>{
      const image=document.querySelector('#reference-content img'),rect=image?.getBoundingClientRect();
      return image?.naturalWidth===2&&rect.width>0&&rect.height>0&&getComputedStyle(image).visibility==='visible';
     })()`,'929 painted scene plate');
     const image=await page.evaluate<{src:string;visible:boolean;background:number[]}>(`(()=>{
      const image=document.querySelector('#reference-content img'),canvas=document.createElement('canvas');
      canvas.width=canvas.height=2;
      const ctx=canvas.getContext('2d');ctx.drawImage(image,0,0);
      const rect=image.getBoundingClientRect();
      return {src:image.currentSrc,visible:rect.width>0&&rect.height>0&&getComputedStyle(image).visibility==='visible',
        background:[...ctx.getImageData(0,0,1,1).data]};
     })()`);
     assert.ok(image.visible);
     assert.deepEqual(image.background,[17,91,203,255]);
     assert.equal(await page.evaluate<string>(`document.querySelector('#message').textContent`),language==='ko'?koCatalog['Not submitted']:enCatalog['Not submitted']);
     assert.ok(new URL(image.src).pathname.startsWith(fixture.display.routes.apiBase+'interview/image/'));
     const response=await fetch(image.src);
     assert.equal(response.status,200);
     observation.sha256=sha(new Uint8Array(await response.arrayBuffer()));
     assert.equal(observation.sha256,sha(await readFile(join(fixture.root,'evidence/plate.png'))));
     const painting=await rememberPainting();
     await click(page,'#stage-comment');
     await assertPaintingPersists(painting);
    }else{
     const key=variant==='legacy'?'This request has no picture.':variant==='rig'?
      'This question refers to a rig version that this publication does not include.':
      'This question refers to a scene that this publication does not include.';
     const catalog=language==='en'?enCatalog:koCatalog;
     const text=await page.evaluate<string>(`document.querySelector('#rig-empty').textContent`);
     assert.equal(text,catalog[key]);
     if(variant!=='legacy') observation.sha256=await assertOriginalPainting(
      fixture.display.routes.apiBase,sha(await readFile(join(fixture.root,'inputs/reference.png'))));
     await assertNoPictureRecordControls(catalog[key],catalog);
    }
    await writeFile(join(output,variant+'-'+language+'.png'),await page.screenshot());
    observations.push(observation);
   }
  }catch(error){
   const state=await page.evaluate<{url:string;ready?:string;text:string}>(`({url:location.pathname,ready:document.body?.dataset.ready,text:document.body?.innerText.slice(0,3000)})`);
   await writeFile(join(output,variant+'-failure.json'),JSON.stringify({...state,consoleErrors},null,2)+'\n');
   await writeFile(join(output,variant+'-failure.png'),await page.screenshot());
   throw error;
  }finally{await page.goto('about:blank');await fixture.close();}
 }
 assert.equal(exceptions.length,0);
 await writeFile(join(output,'post-question-pictures.json'),JSON.stringify(observations,null,2)+'\n');
 console.log('929_BROWSER_PASS '+JSON.stringify(observations));
}

async function boundRigPictureChecks(){
 const viewport = {width:1440,height:900};
 await page.setViewport(viewport.width,viewport.height);
 const observations: Record<string,unknown>[] = [];
 const commentText = 'Keep the idle · 원문 유지';
 const values: string[] = [];
 for (const variant of ['bound-rig','rig-signoff-hash'] as const) for (const language of ['en','ko'] as const) {
  const out = join(output,'bound-rig-picture',variant,language);
  await mkdir(out,{recursive:true});
  const fixture = await recordScreenFixture('option-set',false,out,undefined,false,true,undefined,false,false,variant);
  const catalog = language === 'ko' ? koCatalog : enCatalog;
  try {
   const publication = fixture.display.publication;
   assert.equal(publication.previousPublicationId,null);
   const retained = fixture.session.retainedSourceV3(publication.publicationId);
   const before = await jobInputHashes(fixture.root), retainedBefore = await jobInputHashes(retained.snapshotRoot);
   const url = new URL(fixture.ownerUrl);
   url.searchParams.set('lang',language);
   const capturedActs: Buffer[] = [];
   const pageIds = new Set<string>();
   async function openAcknowledgedPage(label: string) {
    const start = fixture.fake.acknowledgments.length;
    await page.goto(url.href);
    await waitForRecordComments();
    // The workspace mounts before the acknowledgment is posted. Bind each navigation to a fresh page receipt.
    return withDeadline(label,20_000,async signal=>{
     for (;;) {
      signal.throwIfAborted();
      const ack = fixture.fake.acknowledgments.slice(start)
       .map(({body})=>body as {sourceHash?:string;pageId?:string;publicationId?:string})
       .find(({pageId})=>pageId&&!pageIds.has(pageId));
      if (ack?.pageId) {
       assert.match(ack.pageId,/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
       assert.equal(ack.sourceHash,publication.source.sourceHash);
       assert.equal(ack.publicationId,publication.publicationId);
       pageIds.add(ack.pageId);
       return ack.pageId;
      }
      await Bun.sleep(25);
     }
    });
   }
   for (const suppressed of variant === 'bound-rig' ? [false,true] : [false]) {
    const pictured = variant === 'bound-rig' && !suppressed;
    const visit = pictured ? 'with-rig' : 'without-rig';
    const attempt = capturedActs.length;
    await page.goto('about:blank');
    if (suppressed) fixture.suppressRigPicture();
    await page.evaluate(`try{localStorage.clear();}catch{}`).catch(()=>{});
    const receiptLabel = '929 '+variant+' '+language+' '+visit;
    await openAcknowledgedPage(receiptLabel+' inspection receipt');
    assert.ok((await assertNoDialogViewer()).every(dialog=>!dialog.open));
    assert.equal(await page.evaluate<string>('document.documentElement.lang'),language);
    assert.equal(fixture.submissions.length,attempt,'opening did not submit an act');

    let paintedPixels = 0;
    let missingPicture: string | null = null;
    let paintingSha256: string | undefined;
    if (pictured) {
     const actualRig = catalog['@rig-c/play · Actual rig'];
     await wait(`document.querySelector('#player-state')?.textContent===${JSON.stringify(actualRig)}&&
      document.querySelector('#animation-select')?.value==='idle'&&
      document.querySelector('#rig-empty')?.hidden===true`,
     '929 bound rig, idle and Comments');
     const stage = await page.evaluate<{left:number;top:number;right:number;bottom:number}>(`document.getElementById('rig-viewport').getBoundingClientRect().toJSON()`);
     const screen = await page.screenshot();
     await writeFile(join(out,'question-'+visit+'.png'),screen);
     const png = PNG.sync.read(Buffer.from(screen)), scale = png.width / viewport.width;
     for (let y=Math.max(0,Math.ceil(stage.top*scale)); y<Math.min(png.height,Math.floor(stage.bottom*scale)); y++) {
      for (let x=Math.max(0,Math.ceil(stage.left*scale)); x<Math.min(png.width,Math.floor(stage.right*scale)); x++) {
       const pixel = (y*png.width+x)*4;
       if (SYNTHETIC_RIG_RGB.every((value,channel) => Math.abs(png.data[pixel+channel]!-value)<=3)) paintedPixels++;
      }
     }
     assert.ok(paintedPixels>=16,'the visible rig viewport contains the sealed mesh page color');
    } else {
     missingPicture = await page.evaluate<string>(`document.querySelector('#rig-empty').textContent`);
     assert.equal(missingPicture,catalog['This question refers to a rig version that this publication does not include.']);
     await assertNoPictureRecordControls(missingPicture,catalog);
     if (variant==='rig-signoff-hash') {
      paintingSha256=await assertOriginalPainting(
       fixture.display.routes.apiBase,sha(await readFile(join(fixture.root,'inputs/reference.png'))));
      await assertCameraCaptionFollowsSync(catalog);
     }
     await writeFile(join(out,'question-'+visit+'.png'),await page.screenshot());
    }
    const assetRequests = await page.evaluate<string[]>(`performance.getEntriesByType('resource')
     .map(entry=>new URL(entry.name).pathname).filter(path=>path.includes('/assets/'))`);
    const base = fixture.display.routes.assetsBase;
    assert.deepEqual([...new Set(assetRequests)].sort(),pictured ? [base+SYNTHETIC_RIG_MODEL,base+SYNTHETIC_RIG_PAGE].sort() : []);

    await page.evaluate(`try{localStorage.clear();}catch{}`);
    await page.goto('about:blank');
    const currentPageId = await openAcknowledgedPage(receiptLabel+' submission receipt');
    await addGeneralComment(commentText);

    const controls = await page.evaluate<{
     inspection:{id:string;text:string;enabled:boolean}[];
     sendComments:{id:string;text:string;enabled:boolean};
     verdictEnabled:boolean;
     editEnabled:boolean;
     edits:{id:string;text:string;enabled:boolean}[];
    }>(`(()=>{
     const enabled=node=>!!node&&node.getClientRects().length>0&&getComputedStyle(node).visibility==='visible'&&
      !node.matches(':disabled,[aria-disabled="true"]')&&!node.closest('[inert]');
     const control=(node,id=node.id)=>({id,text:node.textContent.trim()||node.getAttribute('aria-label')||'',enabled:enabled(node)});
     const inspection=[...document.querySelectorAll('#zoom-in,#zoom-out,#fit,#native-one,#view-menu')].map(node=>
      control(node.id==='view-menu'?node.querySelector('summary'):node,node.id));
     const edits=[...document.querySelectorAll('#mesh-edit,#mesh-apply,#chest-edit,#bust-apply,[data-animation-apply]')]
      .map(node=>control(node,node.id||'data-animation-apply'));
     return {
      inspection,sendComments:control(document.getElementById('send-comments')),
      verdictEnabled:[...document.querySelectorAll('#save,#request-changes,#review-status')].some(enabled),
      editEnabled:edits.some(control=>control.enabled),edits,
     };
    })()`);
    assert.deepEqual(controls.inspection.map(control=>control.id),['zoom-in','zoom-out','fit','native-one','view-menu']);
    assert.ok(controls.inspection.every(control=>control.text.length>0));
    assert.equal(controls.sendComments.text,catalog['Send comments']);
    assert.equal(controls.sendComments.enabled,true);
    assert.equal(controls.verdictEnabled,false);
    assert.equal(controls.editEnabled,false,JSON.stringify(controls.edits));
    await click(page,'#send-comments');
    await expectRecordActSubmitted(page,wait,language,`${variant} ${visit} ${language} comments submitted`);
    assert.equal(fixture.submissions.length,attempt+1);
    assert.equal(fixture.files.length,attempt+1);
    const submission = fixture.submissions[attempt]!;
    if (submission.kind !== 'comments') throw new Error('Expected a comments submission');
    assert.equal(submission.pageId,currentPageId);
    assert.equal(submission.publicationId,publication.publicationId);
    assert.equal(submission.displayedNonce,`nonce-${publication.publicationId}-${currentPageId}`);
    const actPath = fixture.files[attempt]!;
    assert.equal(actPath,fixture.files[0],'the fixture writer uses the same act path on both visits');
    const bytes = await readFile(actPath), act = parseCommentOnlyAct(JSON.parse(bytes.toString('utf8')));
    capturedActs.push(bytes);
    await writeFile(join(out,'act-'+visit+'.json'),bytes);
    assert.equal(act.schema,JOB_COMMENT_ONLY_ACT_SCHEMA);
    assert.equal(act.kind,'comments');
    assert.deepEqual(act.source,publication.source);
    assert.deepEqual(act.value,{comments:[{text:commentText}]});
    values.push(JSON.stringify(act.value));
    assert.deepEqual(await jobInputHashes(fixture.root),before);
    assert.deepEqual(await jobInputHashes(retained.snapshotRoot),retainedBefore);
    observations.push({variant,language,visit,suppressed,paintedPixels,paintingSha256,missingPicture,assetRequests,controls,sourceHash:publication.source.sourceHash,
     actBytes:bytes.length,actSha256:sha(bytes),actValueSha256:sha(JSON.stringify(act.value))});
   }
  } finally {
   await page.goto('about:blank');
   await fixture.close();
  }
 }
 assert.equal(new Set(values).size,1,'pictured and signoff-mismatch acts carry identical comment bytes in EN and KO');
 assert.deepEqual(exceptions,[]);
 const result = {observations};
 await writeFile(join(output,'bound-rig-picture.json'),JSON.stringify(result,null,2)+'\n');
 console.log('929_BOUND_RIG_BROWSER_PASS '+JSON.stringify(result));
}

 return {postQuestionPictureChecks,boundRigPictureChecks};
}
