import projectPackage from '../package.json';
/** Actual installed-producer Stage-1 loop; explicit runner, never part of the unit suite. */
import {mkdir,mkdtemp,writeFile,readFile,readdir,rm,cp} from 'node:fs/promises';
import {PNG} from 'pngjs';
import {join,relative} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {writeStage1LivePackage} from './helpers/stage1-live-package.ts';
import {launchCdpSession,type InputCdpSession} from './parts-explorer-browser.ts';
import {loadReview} from '../src/manifest.ts';
import {sessionFile,type Feedback} from '../src/session.ts';
import {LOCAL_COMMENTS_SCHEMA} from '../src/local-comments.ts';
import type {JobCommentOnlyAct} from '../src/job-contract.ts';
import {patchText} from '../src/config-patch.ts';
import {rebuildDir} from '../src/rebuild.ts';
import {startServer} from '../src/server.ts';
import { PRODUCER_APPLY_DEADLINE_MS, WalkDeadlineError, withDeadline } from './helpers/walk-deadline.ts';

const CDP_SEND_DEADLINE_MS = 10_000;
const READINESS_DEADLINE_MS = 10_000;
const DESCRIBED_DEADLINE_MS = 5_000;
// The 30 s base budget is 4× the ordinary-pool EN/KO holds (7.390 s, 7.405 s), rounded up.
const MESH_SETTLE_DEADLINE_MS = PRODUCER_APPLY_DEADLINE_MS;

type CorrectionPage = Pick<InputCdpSession, 'evaluate'>;

async function pollCorrection<T>(signal: AbortSignal, read: () => Promise<T | undefined>): Promise<T> {
  for (;;) {
    signal.throwIfAborted();
    const result = await read();
    signal.throwIfAborted();
    if (result !== undefined) return result;
    await Bun.sleep(25);
  }
}

async function waitForReadiness(page: CorrectionPage, name: string, timeout: number, expression: string) {
  let detail: string | null | undefined;
  try {
    await withDeadline(name, timeout, signal => pollCorrection(signal, async () => {
      const status = await page.evaluate<{ready: boolean; detail?: string | null}>(expression);
      detail = status.detail;
      return status.ready ? true : undefined;
    }));
  } catch (error) {
    if (error instanceof WalkDeadlineError && detail !== undefined) error.message += ' ' + detail;
    throw error;
  }
}

type MeshResult = {status: string; check?: {pass?: boolean}};
type MeshState =
  | {state: 'pending'}
  | {state: 'fulfilled'; job: MeshResult}
  | {state: 'rejected'; error: string};

export function settleCorrectionMesh(page: CorrectionPage, timeout = MESH_SETTLE_DEADLINE_MS): Promise<MeshResult> {
  return withDeadline('CORRECTION_HANDOFF_MESH_SETTLE', timeout, async signal => {
    await Bun.sleep(200);
    signal.throwIfAborted();
    // A lost response is ambiguous. This dispatch is never retried.
    await page.evaluate(`(() => {
      const m = window.rigReviewEditor.mesh;
      if (m.part() !== 'torso') throw Error('WRONG_PARAMETER_PART');
      m.set(['contour','spacing'],18);
      window.correctionHandoffMesh = {state: 'pending'};
      Promise.resolve(m.apply()).then(
        job => { window.correctionHandoffMesh = {state: 'fulfilled', job}; },
        error => { window.correctionHandoffMesh = {state: 'rejected', error: String(error?.stack || error)}; }
      );
    })()`);
    return pollCorrection(signal, async () => {
      const status = await page.evaluate<MeshState>('window.correctionHandoffMesh');
      if (status.state === 'rejected') throw Error('Browser evaluate error: ' + status.error);
      return status.state === 'fulfilled' ? status.job : undefined;
    });
  });
}

if (import.meta.main) {
const bench=process.env.RV367_BENCH!;if(!bench)throw Error('Installed producer bench required');
const root=await mkdtemp(join(tmpdir(),'r.')),pkg=join(root,'pkg'),artifacts=join(process.cwd(),'artifacts/correction-handoff');
await mkdir(artifacts,{recursive:true});
async function hashes(dir:string){const out:Record<string,string>={};const walk=async(at:string)=>{for(const e of await readdir(at,{withFileTypes:true})){const f=join(at,e.name);if(e.isDirectory())await walk(f);else out[relative(dir,f)]=createHash('sha256').update(await readFile(f)).digest('hex');}};await walk(dir);return out;}
async function producer(args:string[]){const child=Bun.spawn([process.execPath,join(bench,'node_modules/@rig-c/parts/cli.ts'),...args],{cwd:bench,stdout:'pipe',stderr:'pipe'});const [out,err,exit]=await Promise.all([new Response(child.stdout).text(),new Response(child.stderr).text(),child.exited]);console.log(out+err);if(exit!==0)throw Error('PRODUCER_FIXTURE_REFUSED '+exit);}
let page:InputCdpSession|undefined,server:Awaited<ReturnType<typeof startServer>>|undefined;
const receipts:any[]=[];
const versions={parts:JSON.parse(await readFile(join(bench,'node_modules/@rig-c/parts/package.json'),'utf8')).version,core:JSON.parse(await readFile(join(bench,'node_modules/@rig-c/core/package.json'),'utf8')).version};let partsCompiler=versions.core;try{partsCompiler=JSON.parse(await readFile(join(bench,'node_modules/@rig-c/parts/node_modules/@rig-c/core/package.json'),'utf8')).version;}catch{}
const toolPaths=['@rig-c/parts/package.json','@rig-c/parts/cli.ts','@rig-c/core/package.json',
 '@rig-c/parts/node_modules/@rig-c/core/package.json','@rig-c/parts/node_modules/@rig-c/core/cli.ts'];
const installed:Record<string,string>={};
for(const path of toolPaths){
 try{installed[path]=createHash('sha256').update(await readFile(join(bench,'node_modules',path))).digest('hex');}
 catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
}
await writeFile(join(artifacts,'installed-tool-hashes.json'),JSON.stringify(installed,null,2));
const partsManifest=JSON.parse(await readFile(join(bench,'node_modules/@rig-c/parts/package.json'),'utf8'));
// jscpd:ignore-start -- stage1 browser suite shares non-first badge part injection setup with stage1-corrections-browser.ts
if(versions.parts!==projectPackage.devDependencies['@rig-c/parts']||partsCompiler!==partsManifest.dependencies['@rig-c/core'])throw Error('CONFIG_LOADER_PIN_STALE: frozen-lockfile producer/compiler');
console.log('FROZEN_PRODUCERS '+JSON.stringify({...versions,partsCompiler}));
try{
 await writeStage1LivePackage(pkg);
 // A distinct generated region precedes the mesh: the loop must retain the NON-FIRST selected part.
 const config=JSON.parse(await readFile(join(pkg,'config.json'),'utf8'));config.assemble.plan.unshift(['badge','full','author:badge']);config.regions.badge='chest';await writeFile(join(pkg,'config.json'),JSON.stringify(config,null,1)+'\n');
 const parts=JSON.parse(await readFile(join(pkg,'out/parts.json'),'utf8'));parts.parts.unshift({name:'badge',from:'full:author:badge',x:8,y:8,w:24,h:24,opaque_px:576,projected_core_px:576,source_px_taken:576,refused_drift_px:0,merged_px:0,seam_override_px:0});await writeFile(join(pkg,'out/parts.json'),JSON.stringify(parts));
 const badge=new PNG({width:24,height:24});for(let i=0;i<576;i++){badge.data[i*4]=240;badge.data[i*4+1]=120;badge.data[i*4+2]=30;badge.data[i*4+3]=255;}await writeFile(join(pkg,'out/parts/badge.png'),PNG.sync.write(badge));
 await producer(['rig','--config',join(pkg,'config.json'),'--parts',join(pkg,'out'),'--out',join(pkg,'out/rig')]);
 await producer(['check','--rig',join(pkg,'out/rig'),'--parts',join(pkg,'out'),'--out',join(pkg,'out/check'),'--page-edges','free','--pack-shape','polygon']);
 await writeFile(join(pkg,'report.json'),JSON.stringify({spec:'rig-pose-report/1',animation:'idle',frameTimes:Array.from({length:25},(_,i)=>i/24)}));
 // jscpd:ignore-end
 await writeFile(join(pkg,'review.json'),JSON.stringify({schema:'rig-review/1',id:'generated-draft',title:'Generated draft · structure evidence',revision:'1',model:'out/check/build/skeleton.model.json',producer:{config:'config.json',parts:'out'},authoring:[{label:'Authored sample clock',path:'report.json'}],animations:[{id:'idle'}]}));
 await writeFile(join(artifacts,'inspected-check.json'),await readFile(join(pkg,'out/check/check.json')));
 await writeFile(join(artifacts,'inspected-rig.json'),await readFile(join(pkg,'out/rig/rig.json')));await writeFile(join(artifacts,'inspected-model.json'),await readFile(join(pkg,'out/check/build/skeleton.model.json')));
 const original=await hashes(pkg),p=await loadReview(pkg);let state=join(root,'state-en');server=await startServer(p,{port:0,stateDir:state,cwd:bench,capability:'a'.repeat(64),graceMs:600000,unopenedTimeoutMs:600000,exitOnClose:false});
 let base=`http://127.0.0.1:${server.port}`;
 let capturedPatch:string|undefined, capturedModel:string|undefined;
 page=await launchCdpSession(join(tmpdir(),'c'),{sendDeadlineMs:CDP_SEND_DEADLINE_MS});await page.setViewport(1440,1000);
 for(const lang of ['en','ko']){
  await page.goto(base+'/?lang='+lang+'#cap='+'a'.repeat(64));
  await waitForReadiness(page, 'PAGE_NOT_READY', READINESS_DEADLINE_MS, `(() => {
    const text = document.getElementById('handoff-line')?.textContent;
    return {ready: Boolean(window.rigReviewEditor && text && !/Reading/.test(text))};
  })()`);
  // #735:8-11 / #741 removes stage chips; #745/#737 removes the embedded Parts frame.
  // #731/#726 is the earlier frame context, not the stage-chip deletion. Use the current shared Setup.
  await page.evaluate(`document.querySelector('[data-mode="rig"]').click()`);
  await waitForReadiness(page, 'PARTS_NOT_READY', READINESS_DEADLINE_MS, `({ready:!!document.querySelector('[data-part-list] button[data-slot="torso"]')})`);
  const exact='Keep the precise words · 색을 유지';
  const madeWords='Adjust the torso contour spacing';
  await page.evaluate(`(() => {
   const repeat=document.getElementById('idle-repeat');
   if(repeat.checked)repeat.click();
   const number=document.getElementById('frame-number');
   number.value='0';
   number.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
   document.getElementById('stage-comment').click();
  })()`);
  await waitForReadiness(page,'CORRECTION_COMMENT_MODE',READINESS_DEADLINE_MS,
    `({ready:document.getElementById('rig-viewport').classList.contains('stage-comment-mode'),detail:document.getElementById('stage-comment').title})`);
  for(const [index,words] of [exact,madeWords].entries()){
   const at=await page.evaluate<{x:number;y:number}>(`(() => {
    const r=document.getElementById('rig-viewport').getBoundingClientRect();
    return {x:r.x+r.width*(${index}?0.68:0.32),y:r.y+r.height*0.55};
   })()`);
   await page.mouse('mouseMoved',at.x,at.y);
   await page.mouse('mousePressed',at.x,at.y);
   await page.mouse('mouseMoved',at.x+12,at.y+12);
   await page.mouse('mouseReleased',at.x+12,at.y+12);
   await waitForReadiness(page,'CORRECTION_COMMENT_COMPOSER',READINESS_DEADLINE_MS,`({ready:!!document.querySelector('.stage-comment-composer input')})`);
   await page.evaluate(`(() => {
    const form=document.querySelector('.stage-comment-composer');
    form.querySelector('input').value=${JSON.stringify(words)};
    form.requestSubmit();
   })()`);
   await waitForReadiness(page,'CORRECTION_COMMENT_SAVE',DESCRIBED_DEADLINE_MS,`(() => {
     const rows=[...document.querySelectorAll('.stage-comment-summary')].map(row=>row.textContent);
     const form=document.querySelector('.stage-comment-composer');
     return {ready:!form&&rows.length===${index+1},detail:JSON.stringify({rows,open:!!form,
       error:form?.querySelector('[role=alert]')?.textContent,status:document.getElementById('review-message').textContent})};
   })()`);
  }
  await page.evaluate(`(() => {
   document.getElementById('correction-controls').open=true;
   document.getElementById('correction-stage').value='parts-review';
   document.getElementById('correction-selector').value='source';
   const rows=document.querySelectorAll('.comment-correction-actions');
   if(rows.length!==2||[...rows].some(row=>row.querySelectorAll('button').length!==1))throw Error('CORRECTION_ACTION_BEFORE_APPLY');
   rows[0].querySelector('button').click();
   document.getElementById('stage-comment').click();
  })()`);
  await page.evaluate(`document.querySelector('[data-part-list] button[data-slot="torso"]').click();document.getElementById('zoom-in').click()`);
  await waitForReadiness(page, 'MESH_ROUTE_TIMEOUT', READINESS_DEADLINE_MS,
    `({ready:window.rigReviewEditor.mesh.part()==='torso'&&!!window.rigReviewEditor.mesh.configEntry()})`);
  const selectionAndCamera=`({part:document.querySelector('[data-part-list] button[aria-pressed="true"]')?.dataset.slot,rig:JSON.parse(document.getElementById('view-coordinates').textContent).cameras.rig})`;
  const before=await page.evaluate<any>(`({snapshot:${selectionAndCamera},text:document.getElementById('mesh-panel-state').textContent,buttons:[...document.querySelectorAll('#mesh-panel button')].map(button=>button.textContent)})`);
  await page.evaluate(`document.querySelector('[data-mode="playback"]').click();document.querySelector('[data-mode="rig"]').click()`);
  await page.evaluate(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);
  const retained=await page.evaluate<any>(selectionAndCamera);
  if(retained.part!=='torso'||JSON.stringify(retained.rig)!==JSON.stringify(before.snapshot.rig))throw Error('SHARED_SETUP_ANIMATE_PART_OR_CAMERA_CHANGED');
  receipts.push({lang,before,retained,retention:'current shared Setup/Animate, not removed embedded-frame navigation'});
  await writeFile(join(artifacts,lang+'-parts.png'),await page.screenshot());
  // Existing parameter editor and public Apply path; identity/gate/patch/source assertions below stay unchanged.
  await page.evaluate(`document.querySelector('[data-block-target="mesh-panel"]').click()`);
  const meshJob = await settleCorrectionMesh(page);
  if(meshJob.status!=='built'||meshJob.check?.pass!==true)throw Error('MESH_PARAMETER_APPLY_REFUSED '+JSON.stringify(meshJob));
  if(await page.evaluate(`document.querySelector('[data-part-list] button[aria-pressed=true]')?.dataset.slot`)!=='torso')throw Error('MESH_SELECTION_LOST');
  const after=await page.evaluate<any>(`({snapshot:${selectionAndCamera},part:window.rigReviewEditor.mesh.part(),text:document.getElementById('mesh-panel-state').textContent})`);
  if(after.part!=='torso'||!after.text.includes('torso'))throw Error('MESH_PANEL_CONTEXT_LOST '+JSON.stringify(after));
  if(JSON.stringify(after.snapshot.rig)!==JSON.stringify(before.snapshot.rig))throw Error('MESH_CAMERA_CHANGED '+JSON.stringify({before:before.snapshot.rig,after:after.snapshot.rig}));
  receipts.push({lang,instrument:'mesh',before:before.snapshot,after,applied:await page.evaluate(`JSON.parse(document.getElementById('rebuild-applied').value)`)});
  await writeFile(join(artifacts,lang+'-mesh.png'),await page.screenshot());

  const applied=receipts.at(-1).applied;
  if(applied.schema!=='rig-review-applied/2'||!applied.stageInputHash||applied.check?.gate!==true||
     applied.producer.version!==versions.parts||applied.compiler.version!==partsCompiler)throw Error('CORRECTION_SAMPLE_APPLY_IDENTITY');
  const bytes=patchText(applied.patch);
  if(createHash('sha256').update(bytes).digest('hex')!==applied.patchSha256)throw Error('CORRECTION_SAMPLE_PATCH_HASH');
  if(lang==='en'){
    capturedPatch=bytes;capturedModel=applied.modelHash;
    await writeFile(join(artifacts,'patch.json'),bytes);
    // The second state directory below has no retained result from this server.
  }else if(bytes!==capturedPatch||applied.modelHash!==capturedModel)throw Error('CORRECTION_SAMPLE_REBUILD_MISMATCH');
  const scratch=rebuildDir(state,p.sourceHash,applied.buildId);
  await cp(scratch,join(artifacts,lang+'-scratch'),{recursive:true});
  const translated=await page.evaluate<string>(`document.querySelector('#correction-controls summary').textContent`);
  if(translated!==(lang==='en'?'Correction handoff':'수정 인계'))throw Error('CORRECTION_SAMPLE_LOCALE '+lang+' '+translated);
  await page.evaluate(`(() => {
   document.getElementById('stage-comment').click();
   const actions=document.querySelectorAll('.comment-correction-actions')[1]?.querySelectorAll('button');
   if(actions?.length!==2)throw Error('CORRECTION_MADE_ACTION_MISSING');
   actions[1].click();
   document.getElementById('send-comments').click();
  })()`);
  const file=sessionFile(p,state).replace(/\.json$/,'.comments.json');
  let savedBytes:Buffer|undefined;
  type StoredComments={schema:string;sends:{source:{sourceHash:string};value:JobCommentOnlyAct['value']}[]};
  let stored:StoredComments|undefined;
  for(let i=0;i<200;i++){
    try{
      const bytes=await readFile(file),candidate=JSON.parse(bytes.toString()) as StoredComments;
      if(candidate.sends[0]?.value.comments.length===2){savedBytes=bytes;stored=candidate;break;}
    }catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
    await Bun.sleep(50);
  }
  if(!savedBytes||!stored)throw Error('CORRECTION_SAMPLE_SUBMIT '+await page.evaluate(`document.getElementById('review-message').textContent`));
  if(stored.schema!==LOCAL_COMMENTS_SCHEMA||stored.sends.length!==1||stored.sends[0]!.source.sourceHash!==p.sourceHash)throw Error('CORRECTION_SAMPLE_COMMENT_SOURCE');
  const rows=stored.sends[0]!.value.comments;
  const feedback=rows.map(({text,anchor})=>({...anchor,summary:text}) as Feedback);
  if(feedback[0]?.summary!==exact||feedback[1]?.summary!==madeWords||JSON.stringify((feedback[1].context as {applied?:unknown}|undefined)?.applied)!==JSON.stringify(applied))throw Error('CORRECTION_SAMPLE_COMMENT_MISMATCH');
  await writeFile(join(artifacts,lang+'-local-comments.json'),savedBytes);
  for(const [index,item] of feedback.entries())for(const format of ['json','issue']){
    const code="import {main} from './src/cli.ts'; await main(process.argv.slice(1),{stateDir:process.env.SAMPLE_STATE});";
    const child=Bun.spawn([process.execPath,'-e',code,'--','feedback',pkg,'--correction',item.id,'--format',format],{env:{...process.env,SAMPLE_STATE:state},stdout:'pipe',stderr:'pipe'});
    const [out,err,exit]=await Promise.all([new Response(child.stdout).arrayBuffer(),new Response(child.stderr).text(),child.exited]);
    const output=Buffer.from(out);
    await writeFile(join(artifacts,`${lang}-${index}-${format}.log`),output);
    if(exit!==0||err)throw Error('CORRECTION_LOCAL_COMMENTS_EXPORT '+exit+' '+err);
    if(format==='json'&&!output.equals(savedBytes))throw Error('CORRECTION_LOCAL_COMMENTS_EXPORT_BYTES '+item.id);
  }
  await writeFile(join(artifacts,lang+'-feedback.png'),await page.screenshot());
  if(lang==='en'){
    await page.close();server.stop(true);
    state=join(root,'state-independent');
    server=await startServer(p,{port:0,stateDir:state,cwd:bench,capability:'a'.repeat(64),graceMs:600000,unopenedTimeoutMs:600000,exitOnClose:false});
    base=`http://127.0.0.1:${server.port}`;
    // The new scratch request consumes the exact retained operation through the shipped API.
    const result=await fetch(base+'/api/rebuild',{method:'POST',headers:{Origin:base,'Content-Type':'application/json','X-Review-Capability':'a'.repeat(64)},body:JSON.stringify({patch:JSON.parse(capturedPatch!)})});
    if(!result.ok)throw Error('CORRECTION_SAMPLE_INDEPENDENT_REFUSED '+await result.text());
    let job=await result.json() as {id:string;status:string;reused:boolean;build?:{modelHash:string}};
    for(let i=0;i<1200&&job.status==='running';i++){await Bun.sleep(25);job=await (await fetch(base+'/api/rebuild/'+job.id)).json() as typeof job;}
    await writeFile(join(artifacts,'independent-job.json'),JSON.stringify(job,null,2));
    if(job.status!=='built'||job.reused||job.build?.modelHash!==capturedModel)throw Error('CORRECTION_SAMPLE_INDEPENDENT_MISMATCH');
    await cp(rebuildDir(state,p.sourceHash,job.id),join(artifacts,'independent-scratch'),{recursive:true});
    server.stop(true);
    state=join(root,'state-ko');
    server=await startServer(p,{port:0,stateDir:state,cwd:bench,capability:'a'.repeat(64),graceMs:600000,unopenedTimeoutMs:600000,exitOnClose:false});
    base=`http://127.0.0.1:${server.port}`;
    page=await launchCdpSession(join(tmpdir(),'c-ko'),{sendDeadlineMs:CDP_SEND_DEADLINE_MS});await page.setViewport(1440,1000);
  }
 }
 if(JSON.stringify(original)!==JSON.stringify(await hashes(pkg)))throw Error('CORRECTION_SAMPLE_ORIGINALS_CHANGED');
 await writeFile(join(artifacts,'receipt.json'),JSON.stringify({versions:{...versions,partsCompiler},receipts,original,immutable:true},null,2));
}finally{
 await page?.close();server?.stop(true);
 await cp(pkg,join(artifacts,'package'),{recursive:true}).catch(error=>{if(error.code!=='ENOENT')throw error;});
 for(const name of ['state-en','state-independent','state-ko'])await cp(join(root,name),join(artifacts,name),{recursive:true}).catch(error=>{if(error.code!=='ENOENT')throw error;});
 await rm(root,{recursive:true,force:true});
}
}
