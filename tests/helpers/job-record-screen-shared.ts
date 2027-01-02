import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import type {InputCdpSession} from '../parts-explorer-browser.ts';
import type {recordScreenFixture} from './job-record-screen-fixture.ts';
import {clickPartsViewControl as click} from './parts-view-shots.ts';

export const sharedControls=['zoom-in','zoom-out','fit','native-one','view-menu'];
export const controlSelector=sharedControls.map(id=>'#'+id).join(',');
const dialogViewer='canvas,video,.viewport,.interview-view,.interview-viewport,.view-zoom,.zoom-controls,'+controlSelector;
export const paintingSelector='#reference-content img';

export type Rect={x:number;y:number;width:number;height:number;left:number;top:number;right:number;bottom:number};
type Painting={src:string;width:number;height:number;visible:boolean;rect:Rect;scale:number;mode:string|null};
type RememberedPainting={state:Painting;personSelectSame:boolean;nodeSame:boolean};
export type CdpCommand=(method:string,params?:Record<string,unknown>)=>Promise<unknown>;

export const sha=(bytes:Uint8Array|string)=>createHash('sha256').update(bytes).digest('hex');

export function fixtureUrl(ownerUrl:string,language:string){
 const url=new URL(ownerUrl);
 url.searchParams.set('lang',language);
 return url.href;
}

async function waitForExpression(page:InputCdpSession,expression:string,label:string,timeoutMs=20_000){
 const until=Date.now()+timeoutMs;
 while(Date.now()<until){
  if(await page.evaluate<boolean>(expression))return;
  await Bun.sleep(30);
 }
 throw new Error('750_BROWSER_TIMEOUT '+label);
}

/** Observable paint flush for screenshots after state assertions have already settled. */
export async function waitForFrames(page:InputCdpSession,count=2){
 const body=Array.from({length:count},()=>'requestAnimationFrame(()=>').join('')+'resolve()'+')'.repeat(count);
 await page.evaluate<void>(`new Promise(resolve=>{${body}})`);
}

/** Wait until a target element is visible, enabled, non-inert, and hit-testable at its center before clicking. */
export async function clickReady(page:InputCdpSession,selector:string,label:string,timeoutMs=20_000){
 const serialized=JSON.stringify(selector);
 await waitForExpression(page,`(()=>{
  const node=document.querySelector(${serialized});
  if(!node||node.disabled||node.matches('[aria-disabled="true"]')||node.closest('[inert]'))return false;
  if(typeof node.checkVisibility==='function'&&!node.checkVisibility({opacityProperty:true}))return false;
  const rect=node.getBoundingClientRect();
  if(rect.width<=0||rect.height<=0)return false;
  const x=rect.left+rect.width/2,y=rect.top+rect.height/2;
  const hit=document.elementFromPoint(x,y);
  return !!hit&&node.contains(hit);
 })()`,label,timeoutMs);
 await click(page,selector);
}

export async function republishPlanEvidence(
 fixture:Awaited<ReturnType<typeof recordScreenFixture>>,
 requestId:string,
 holdId:string,
 mutateEvidence=false,
){
 if(mutateEvidence){
  const evidencePath=join(fixture.root,'plan/context-evidence.json');
  const updatedEvidence=await readFile(evidencePath,'utf8')+'\n';
  await writeFile(evidencePath,updatedEvidence);
  const updatedEvidenceHash=sha(updatedEvidence);
  const planContext=fixture.workspace.context as unknown as {files:{path:string;sha256:string}[]};
  planContext.files=planContext.files.map(f=>f.path==='plan/context-evidence.json'?{...f,sha256:updatedEvidenceHash}:f);
 }
 const pub=await fixture.session.execute({
  schema:'rig-review/job-api@3',
  jobId:fixture.session.jobId,
  requestId,
  verb:'publish',
  expectedGeneration:fixture.session.status().generation,
  idempotencyKey:requestId,
  result:fixture.workspace.result,
  freeze:{kind:'producer-held',holdId,record:fixture.workspace.record},
 },new AbortController().signal) as {publicationId:string;generation:number;source:typeof fixture.display.publication.source};
 const display=fixture.session.displayPublication(pub.publicationId);
 fixture.fake.publish(display);
 return pub;
}

export interface RecordScreenControls {
 page:InputCdpSession;
 command:CdpCommand;
 wait:(expression:string,label:string)=>Promise<void>;
 waitForRecordComments:()=>Promise<void>;
 addGeneralComment:(text:string)=>Promise<void>;
 assertNoDialogViewer:()=>Promise<{id:string;open:boolean;modal:boolean;viewers:number}[]>;
 paintingState:()=>Promise<Painting>;
 readPainting:(width:number,index?:number)=>Promise<Painting>;
 selectInterviewImage:(index:number)=>Promise<void>;
 sharedCameraChecks:()=>Promise<{native:Painting;enlarged:Painting;reduced:Painting;fit:Painting}>;
 rememberPainting:()=>Promise<Painting>;
 assertPaintingPersists:(previous:Painting)=>Promise<RememberedPainting>;
 resizeQuestionPanel:()=>Promise<{before:{value:number;min:number;max:number};after:{value:number;min:number;max:number}}>;
}

export function createRecordScreenControls(page:InputCdpSession,command:CdpCommand):RecordScreenControls{
 const wait=(expression:string,label:string)=>waitForExpression(page,expression,label);

 async function waitForRecordComments(){
  await wait(`document.body?.dataset.ready==='true'&&!!document.querySelector('#workspace-communication:not([hidden]) #inspector-feedback:not([hidden])')&&!document.getElementById('send-comments')?.hidden&&document.querySelectorAll('form[data-job-ask]').length===0`,'record option-set ready with Comments');
 }

 async function addGeneralComment(text:string){
  await clickReady(page,'[data-comment-general]','general comment button clickable');
  await wait(`!!document.querySelector('.stage-comment-composer input')`,'general composer open');
  await page.evaluate<void>(`(()=>{const f=document.querySelector('.stage-comment-composer');f.querySelector('input').value=${JSON.stringify(text)};f.requestSubmit();})()`);
  await wait(`!document.querySelector('.stage-comment-composer')`,'general composer saved');
 }

 async function assertNoDialogViewer(){
  const contents=await page.evaluate<{id:string;open:boolean;modal:boolean;viewers:number}[]>(`[...document.querySelectorAll('dialog')].map(dialog=>({
   id:dialog.id,open:dialog.open,modal:dialog.matches(':modal'),viewers:dialog.querySelectorAll(${JSON.stringify(dialogViewer)}).length
  }))`);
  assert.ok(contents.every(dialog=>dialog.viewers===0),JSON.stringify(contents));
  return contents;
 }

 const paintingState=()=>page.evaluate<Painting>(`(()=>{
  const image=document.querySelector('${paintingSelector}'),content=document.querySelector('#reference-content');
  return {src:image.currentSrc,width:image.naturalWidth,height:image.naturalHeight,
   visible:!!image.getClientRects().length&&getComputedStyle(image).visibility==='visible'&&!document.querySelector('#reference-pane').hidden,
   rect:image.getBoundingClientRect().toJSON(),scale:new DOMMatrix(getComputedStyle(content).transform).a,
   mode:document.querySelector('#view-menu [data-view][aria-pressed=true]')?.dataset.view??null};
 })()`);

 async function readPainting(width:number,index=0){
  await wait(`document.querySelector('${paintingSelector}')?.naturalWidth===${width}&&
   !!document.querySelector('#view-menu [data-view="interview-image-${index}"][aria-pressed=true]')&&
   document.querySelector('${paintingSelector}').getBoundingClientRect().width>0`,'986 shared image '+index);
  const state=await paintingState();
  assert.ok(state.visible&&state.rect.height>0&&state.scale>0,JSON.stringify(state));
  return state;
 }

 async function selectInterviewImage(index:number){
  await clickReady(page,'#view-menu summary','view menu summary clickable');
  await wait(`document.querySelector('#view-menu')?.open===true`,'view menu open');
  await clickReady(page,`#view-menu [data-view="interview-image-${index}"]`,'view menu interview image '+index+' clickable');
 }

 async function sharedCameraChecks(){
  assert.deepEqual(await page.evaluate<string[]>(`[...document.querySelectorAll(${JSON.stringify(controlSelector)})].map(control=>control.id)`),sharedControls);
  await clickReady(page,'#fit','fit control clickable');
  const initialFit=await paintingState();
  await clickReady(page,'#native-one','native-one control clickable');
  const native=await paintingState();assert.ok(Math.abs(native.scale-1)<0.001,JSON.stringify(native));
  await clickReady(page,'#zoom-in','zoom-in control clickable');
  const enlarged=await paintingState();assert.ok(enlarged.rect.width>native.rect.width,JSON.stringify(enlarged));
  await clickReady(page,'#zoom-out','zoom-out control clickable');
  const reduced=await paintingState();assert.ok(Math.abs(reduced.scale-native.scale)<0.001,JSON.stringify(reduced));
  await clickReady(page,'#fit','fit reset control clickable');
  const fit=await paintingState();assert.ok(Math.abs(fit.scale-initialFit.scale)<0.001,JSON.stringify({initialFit,fit}));
  return {native,enlarged,reduced,fit};
 }

 async function rememberPainting(){
  await page.evaluate<void>(`(()=>{globalThis.__986Painting=document.querySelector('${paintingSelector}');globalThis.__986PersonSelect=document.querySelector('#person-select');})()`);
  return paintingState();
 }

 async function assertPaintingPersists(previous:Painting){
  const state=await paintingState();
  const identity=await page.evaluate<Omit<RememberedPainting,'state'>>(`({
   nodeSame:document.querySelector('${paintingSelector}')===globalThis.__986Painting,
   personSelectSame:document.querySelector('#person-select')===globalThis.__986PersonSelect
  })`);
  assert.deepEqual(identity,{nodeSame:true,personSelectSame:true});
  assert.ok(state.visible&&state.rect.width>0&&state.rect.height>0);
  assert.equal(state.src,previous.src);
  assert.equal(state.mode,previous.mode);
  return {...identity,state};
 }

 async function resizeQuestionPanel(){
  const selector='.workspace-communicationWidth[role=separator]';
  const range=()=>page.evaluate<{value:number;min:number;max:number}>(`(()=>{
   const handle=document.querySelector('${selector}');
   return {value:Number(handle.getAttribute('aria-valuenow')),min:Number(handle.getAttribute('aria-valuemin')),max:Number(handle.getAttribute('aria-valuemax'))};
  })()`);
  await clickReady(page,selector,'communication separator clickable');
  await wait(`document.activeElement===document.querySelector('${selector}')`,'communication separator focused');
  const before=await range();
  assert.ok(before.max>before.min,'communication separator offers a resize range');
  const key=before.value<before.max?'End':'Home',keyCode=key==='End'?35:36;
  await command('Input.dispatchKeyEvent',{type:'keyDown',key,code:key,windowsVirtualKeyCode:keyCode});
  await command('Input.dispatchKeyEvent',{type:'keyUp',key,code:key,windowsVirtualKeyCode:keyCode});
  const cmp=key==='End'?'>':'<';
  await wait(`Number(document.querySelector('${selector}')?.getAttribute('aria-valuenow'))${cmp}${before.value}`,'communication separator value updated');
  const after=await range();
  assert.ok(key==='End'?after.value>before.value:after.value<before.value,JSON.stringify({before,after}));
  return {before,after};
 }

 return {
  page,command,wait,waitForRecordComments,addGeneralComment,assertNoDialogViewer,
  paintingState,readPainting,selectInterviewImage,sharedCameraChecks,rememberPainting,assertPaintingPersists,resizeQuestionPanel,
 };
}
