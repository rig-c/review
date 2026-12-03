/** Real browser evidence, separate from CI's *.test.ts contract guards. Uses the approved shared launcher. */
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {PNG} from 'pngjs';
import {koCatalog} from '../web/catalog-ko.ts';
import {commentFixture} from './helpers/parts-comments-package.ts';
import {loadPartsView} from '../src/parts-view.ts';
import {commentPartsIssues,type PartsIssue} from '../src/parts-comment.ts';
import type {JobContextComment} from '../src/job-contract.ts';
import {resolvedCropPath} from '../src/comment-crops.ts';
import {startPartsServer} from '../src/parts-server.ts';
import {loadReview} from '../src/manifest.ts';
import {startServer} from '../src/server.ts';
import {launchCdpSession,type InputCdpSession as CdpSession} from './parts-explorer-browser.ts';
import {clickPartsViewControl as click} from './helpers/parts-view-shots.ts';
const assert=(v:unknown,why:string)=>{if(!v)throw new Error(why);};
const hash=(b:Buffer)=>createHash('sha256').update(b).digest('hex');
async function wait(page:CdpSession,expression:string,label:string){for(let i=0;i<160;i++){if(await page.evaluate(expression))return;await Bun.sleep(25);}throw new Error('BROWSER_WAIT: '+label+' '+await page.evaluate(`document.getElementById('review-draft-state')?.textContent+' / '+document.getElementById('message')?.textContent+' / '+document.querySelector('[role=alert]')?.textContent`));}
const rendered=`(()=>{const rect=n=>{const r=n.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height};};return {panes:['rig','reference'].map(t=>({target:t,pane:rect(document.getElementById(t+'-pane')),viewport:rect(document.getElementById(t+'-viewport')),root:rect(document.getElementById(t==='rig'?'rig-root':'reference-content')),transform:document.getElementById(t==='rig'?'rig-root':'reference-content').style.transform})),sync:document.getElementById('camera-sync').checked};})()`;
const camera=`(()=>{const pane=document.getElementById('rig-viewport').getBoundingClientRect(),root=document.getElementById('rig-root').getBoundingClientRect(),s=new DOMMatrix(document.getElementById('rig-root').style.transform).a;return {x:root.left-pane.left,y:root.top-pane.top,scale:s,width:pane.width,height:pane.height,left:pane.left,top:pane.top};})()`;
const commentState=`(()=>{
 const stage=document.getElementById('stage-layout'),control=document.getElementById('stage-comment');
 const rig=document.getElementById('rig-viewport'),reference=document.getElementById('reference-viewport');
 const canvas=document.getElementById('parts-canvas'),solo=document.getElementById('part-solo');
 if(!stage||!control||!rig||!reference||!canvas||!solo)throw Error('PARTS_CAPTURE_STATE_MISSING');
 const failed=document.getElementById('renderer-state')?.textContent?.includes('failed');
 return {paint:failed?'failed':stage.getAttribute('aria-busy')==='false'&&canvas.width>0?'ready':'busy',ariaBusy:stage.getAttribute('aria-busy'),disabled:control.disabled,
  pressed:control.getAttribute('aria-pressed'),rigCapture:rig.classList.contains('stage-comment-mode'),
  referenceCapture:reference.classList.contains('stage-comment-mode'),status:document.getElementById('review-draft-state')?.textContent,
  assembled:String(!solo.checked)};
})()`;
const commentReady=`(()=>{const state=${commentState};
 if(state.paint==='failed'||state.paint==='disposed')throw Error('PARTS_CAPTURE_PAINT_'+state.paint.toUpperCase()+' '+state.status);
 return state.paint==='ready'&&state.ariaBusy==='false'&&!state.disabled;
})()`;
function source(c:any,p:{x:number;y:number}){return {x:(p.x-c.x)/c.scale,y:(p.y-c.y)/c.scale};}
async function mark(page:CdpSession,from:{x:number;y:number},to:{x:number;y:number},summary:string,onStart?:(state:unknown)=>void){
 const c=await page.evaluate<any>(camera),a={x:c.left+c.x+from.x*c.scale,y:c.top+c.y+from.y*c.scale},b={x:c.left+c.x+to.x*c.scale,y:c.top+c.y+to.y*c.scale};
 await page.mouse('mouseMoved',a.x,a.y);
 const hit=await page.evaluate<{allowed:boolean;insidePane:boolean;target:unknown;blockedBy:unknown}>(`(()=>{
  const pane=document.getElementById('rig-viewport'),target=document.elementFromPoint(${a.x},${a.y});
  const blocked=target?.closest?.('.stage-comment-ui,button,input,select,textarea,a,[data-viewport-action]');
  const describe=node=>node?{tag:node.tagName,id:node.id,className:String(node.className??''),ariaLabel:node.getAttribute?.('aria-label')}:null;
  const insidePane=!!pane&&!!target&&pane.contains(target);
  return {allowed:insidePane&&!blocked,insidePane,target:describe(target),blockedBy:describe(blocked)};
 })()`);
 const startState={from,to,screenStart:a,screenEnd:b,camera:c,hit};onStart?.(startState);
 assert(hit.allowed,'PARTS_COMMENT_DRAG_START_BLOCKED '+JSON.stringify(startState));
 await page.mouse('mousePressed',a.x,a.y);
 if(from.x!==to.x||from.y!==to.y)await page.mouse('mouseMoved',b.x,b.y);
 await page.mouse('mouseReleased',b.x,b.y);
 await wait(page,`!!document.querySelector('.stage-comment-composer input')`,'composer');
 await page.evaluate(`(()=>{const f=document.querySelector('.stage-comment-composer'),i=f.querySelector('input');i.value=${JSON.stringify(summary)};i.dispatchEvent(new Event('input',{bubbles:true}));i.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));})()`);
 await wait(page,`!document.querySelector('.stage-comment-composer')`,'comment accepted');
}
async function atlasClick(page:CdpSession,_embedded=false){
 const box=await page.evaluate<{x:number;y:number;name:string}>(`(()=>{const r=document.querySelectorAll('[data-part-list] button[data-slot]'),b=r[r.length-1],a=b.getBoundingClientRect();if(a.width<=0||a.height<=0)throw Error('Atlas box hidden');return {x:a.left+a.width/2,y:a.top+a.height/2,name:b.dataset.slot};})()`);
 await page.mouse('mouseMoved',box.x,box.y);await page.mouse('mousePressed',box.x,box.y);await page.mouse('mouseReleased',box.x,box.y);
 await wait(page,`document.querySelector('[data-part-list] button[aria-pressed="true"]')?.dataset.slot===${JSON.stringify(box.name)}`,'atlas box opens region');
 const selected=await page.evaluate<string>(`document.querySelector('[data-part-list] button[aria-pressed="true"]').dataset.slot`);assert(selected===box.name,'atlas selects intended region');return {expected:box.name,selected};
}
async function readSentParts(file:string):Promise<PartsIssue[]> {
 const {sends}=await Bun.file(file).json() as {sends:{value:{comments:JobContextComment[]}}[]};
 return sends.flatMap(send=>commentPartsIssues(send.value.comments));
}
async function exportSentParts(root:string,painting:string,format:string):Promise<string> {
 const child=Bun.spawn(['bun','src/entry.ts','parts',root,'--painting',painting,'--format',format],{stdout:'pipe',stderr:'pipe'});
 const [exit,output,error]=await Promise.all([child.exited,new Response(child.stdout).text(),new Response(child.stderr).text()]);
 assert(exit===0,'parts CLI export '+format+' '+error);
 return output;
}
async function main(){
 const cache=process.env.RIG_REVIEW_BROWSER_CACHE??tmpdir();await mkdir(cache,{recursive:true});const root=await mkdtemp(join(cache,'browser-'));const previousState=process.env.RIG_REVIEW_STATE_DIR;process.env.RIG_REVIEW_STATE_DIR=join(root,'state');const profile=join(root,'profile');
 let server:Awaited<ReturnType<typeof startPartsServer>>|null=null,page:CdpSession|null=null,rigServer:Awaited<ReturnType<typeof startServer>>|null=null,atlasServer:Awaited<ReturnType<typeof startPartsServer>>|null=null;const report:Record<string,any>={};
 try{
 await mkdir(profile);await commentFixture(root);const painting=new PNG({width:64,height:64});for(let y=0;y<64;y++)for(let x=0;x<64;x++)painting.data.set([x*3,y*3,90,255],(y*64+x)*4);const paintingFile=join(root,'rig','painting.png');await writeFile(paintingFile,PNG.sync.write(painting));const pkg=await loadPartsView(root,{painting:paintingFile}),before=await Promise.all(pkg.files.map(async f=>[f.abs,hash(await readFile(f.abs))] as const));
 const commentsFile=join(dirname(pkg.verdictPath),'review-comments.json');
 server=await startPartsServer(pkg,{port:0,capability:'d'.repeat(64),exitOnClose:false,graceMs:3600000,unopenedTimeoutMs:3600000});page=await launchCdpSession(profile);await page.setViewport(1440,1000);const base=`http://127.0.0.1:${server.port}/`;await page.goto(base+'?lang=en#cap='+'d'.repeat(64));await wait(page,`document.body.dataset.ready==='true'`,'parts boot');await click(page,'[data-part-list] button[data-slot="back_defect"]');await click(page,'#part-solo');await wait(page,commentReady,'item boot');await Bun.sleep(150);await page.evaluate(`(()=>{window.__inputTrace=[];for(const name of ['pointerdown','pointermove','pointerup','wheel'])document.addEventListener(name,e=>window.__inputTrace.push({type:name,target:e.target.id,viewport:e.target.closest?.('.viewport')?.id,x:e.clientX,y:e.clientY,buttons:e.buttons,trusted:e.isTrusted}),true);})()`);
 // Exact native 1 is reachable and cursor zoom/pan use the actual canonical canvas transform.
 await click(page,'#native-one');let c=await page.evaluate<any>(camera);assert(c.scale===1,'native 1 exact');const point={x:c.x+7.5*c.scale,y:c.y+9.5*c.scale};await page.mouse('mouseMoved',c.left+point.x,c.top+point.y);await page.mouse('mouseWheel',c.left+point.x,c.top+point.y,-120);await wait(page,`new DOMMatrix(document.getElementById('rig-root').style.transform).a>1`,'wheel actually zooms');const wheel=await page.evaluate<any>(`window.__inputTrace.filter(e=>e.type==='wheel').at(-1)`);assert(wheel?.viewport==='rig-viewport'&&wheel.trusted,'trusted wheel reaches rig viewport');const actualPoint={x:wheel.x-c.left,y:wheel.y-c.top},actualAnchor=source(c,actualPoint),zoomed=await page.evaluate<any>(camera),anchored=source(zoomed,actualPoint);report.cursor={scaleBefore:c.scale,scaleAfter:zoomed.scale,deliveredPoint:actualPoint,sourceBefore:actualAnchor,sourceAfter:anchored,pixelBefore:{x:Math.floor(actualAnchor.x),y:Math.floor(actualAnchor.y)},pixelAfter:{x:Math.floor(anchored.x),y:Math.floor(anchored.y)}};report.cursorError=Math.max(Math.abs(actualAnchor.x-anchored.x),Math.abs(actualAnchor.y-anchored.y));assert(JSON.stringify(report.cursor.pixelBefore)===JSON.stringify(report.cursor.pixelAfter),'cursor anchored native pixel');
 const px=c.left+point.x,py=c.top+point.y;await page.mouse('mouseMoved',px,py);await page.mouse('mousePressed',px,py);await page.mouse('mouseMoved',px+30,py+20);await page.mouse('mouseReleased',px+30,py+20);await Bun.sleep(60);const panned=await page.evaluate<any>(camera);report.panDelta={x:panned.x-zoomed.x,y:panned.y-zoomed.y};assert(Math.abs(report.panDelta.x-30)<.001&&Math.abs(report.panDelta.y-20)<.001,'pan delta');assert(await page.evaluate(`document.querySelectorAll('.stage-comment-region').length===0`),'capture off records no region');
 // Native touch input; compare source under old centre with source under moved centre.
 c=await page.evaluate<any>(camera);const centre={x:c.width*.5,y:c.height*.55},pin=source(c,centre);const a={x:c.left+centre.x-40,y:c.top+centre.y,id:1},b={x:c.left+centre.x+40,y:c.top+centre.y,id:2};await page.touch('touchStart',[a,b]);await page.touch('touchMove',[{...a,x:a.x-20},{...b,x:b.x+40}]);await page.touch('touchEnd',[]);await Bun.sleep(80);const pc=await page.evaluate<any>(camera),pina=source(pc,{x:centre.x+10,y:centre.y});report.pinch={ratio:pc.scale/c.scale,error:Math.max(Math.abs(pin.x-pina.x),Math.abs(pin.y-pina.y))};assert(report.pinch.ratio>1.5&&report.pinch.error<.01,'two-pointer centre anchor');
 // #1041: open the communication panel first so the view is measured in the layout its comments restore into.
 // #1242 owner ruling 11-25: the panel stays only while the person is commenting, so Comment stays on for the marks below.
 await click(page,'#stage-comment');await page.evaluate(`new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))`);
 await click(page,'#native-one');for(let i=0;i<7;i++)await click(page,'#zoom-in');report.preMarkRendered=await page.evaluate(rendered);await page.evaluate(`(()=>{window.__partsEvidence=[];const original=window.fetch;window.fetch=async(...args)=>{const res=await original(...args);if(String(args[0]).endsWith('/api/parts/comment')&&res.ok)window.__partsEvidence.push((await res.clone().json()).comment);return res;};})()`);await mark(page,{x:3.2,y:4.2},{x:11.4,y:15.6},'Alpha edge one');await mark(page,{x:18.2,y:18.2},{x:25.6,y:27.6},'Alpha edge two');await wait(page,`document.querySelectorAll('.stage-comment-pin').length===2`,'two pins');
 const draftAccepted=await page.evaluate<any[]>('window.__partsEvidence');
 report.draftBeforeReload=await page.evaluate<number>(`document.querySelectorAll('.stage-comment-item').length`);
 await page.goto(base+'?lang=en&draft-reload=1');await wait(page,`document.body.dataset.ready==='true'`,'draft reload');
 await click(page,'#stage-comment');
 report.draftAfterReload=await page.evaluate<number>(`document.querySelectorAll('.stage-comment-item').length`);
 console.log('PARTS_821_RELOAD '+JSON.stringify({before:report.draftBeforeReload,after:report.draftAfterReload,lost:report.draftBeforeReload-report.draftAfterReload}));
 assert(report.draftBeforeReload===2&&report.draftAfterReload===2,'unsent parts comments survive reload');
 await page.evaluate(`window.__partsEvidence=${JSON.stringify(draftAccepted)}`);
 report.shots={en:(await page.screenshot()).toString('base64')};await click(page,'#send-comments');await wait(page,`document.getElementById('review-draft-state')?.dataset.saveState==='saved'`,'save comments');
 const saved={issues:await readSentParts(commentsFile)},accepted=await page.evaluate<any[]>('window.__partsEvidence');report.persistedNumericViews=saved.issues.map(c=>c.view);assert(JSON.stringify(saved.issues.map(c=>c.view))===JSON.stringify(accepted.map(c=>c.view)),'accepted numeric cameras persist exactly');assert(saved?.issues.length===2,'two saved comments');report.regions=saved.issues.map(c=>({image:c.imageRegion,rig:c.rigRegion}));report.rgbaEqual=[];for(const comment of saved.issues){const crop=PNG.sync.read(await readFile(resolvedCropPath(comment.nativeCrop!.path))),original=PNG.sync.read(await readFile(pkg.imagePaths[0]!)),r=comment.imageRegion!,expected=Buffer.alloc(r.width*r.height*4);for(let y=0;y<r.height;y++)original.data.copy(expected,y*r.width*4,((r.y+y)*original.width+r.x)*4,((r.y+y)*original.width+r.x+r.width)*4);report.rgbaEqual.push(crop.data.equals(expected));}assert(report.rgbaEqual.every(Boolean),'native RGBA alpha parity');
 for(const format of ['json','issue']){const out=await exportSentParts(root,paintingFile,format);assert(saved.issues.every(c=>out.includes(c.nativeCrop!.sha256)&&out.includes(c.crop.sha256)),'export '+format);report[format+'ExportBytes']=out.length;}
 await page.goto(base+'?lang=en&reload=1#cap='+'d'.repeat(64));await wait(page,`document.body.dataset.ready==='true'`,'reload en');
 report.shots.savedVerdictBootEn=(await page.screenshot()).toString('base64');
 await click(page,'#stage-comment');await wait(page,`document.querySelectorAll('.stage-comment-item').length===2`,'reloaded rows');await click(page,'.stage-comment-summary');await wait(page,`!!document.querySelector('.stage-comment-composer')`,'restore view');report.postRestoreRendered=await page.evaluate(rendered);assert(JSON.stringify(report.preMarkRendered)===JSON.stringify(report.postRestoreRendered),'rendered rig/reference transforms and rects restore exactly');const reloaded=await readSentParts(commentsFile);assert(JSON.stringify(reloaded.map(c=>c.view))===JSON.stringify(report.persistedNumericViews),'reloaded numeric cameras round-trip exactly');
 await page.goto(base+'?lang=ko#cap='+'d'.repeat(64));await wait(page,`document.body.dataset.ready==='true'`,'reload ko');await click(page,'#stage-comment');await click(page,'.stage-comment-summary');await wait(page,`!!document.querySelector('.stage-comment-composer')`,'restore ko view');await click(page,'#stage-comment');await click(page,'#stage-comment');report.shots.ko=(await page.screenshot()).toString('base64');report.koLabels=await page.evaluate(`({selected:document.getElementById('rig-label').textContent,export:document.getElementById('send-comments').textContent,comments:document.getElementById('stage-comment').textContent})`);assert(report.koLabels.selected===koCatalog['Selected part']&&report.koLabels.export===koCatalog['Send comments'],'ko visible UI');
 // The painting crop uses the same real pair. On an integer-placed part, compare decoded pixel bytes.
 await click(page,'#stage-comment');await click(page,'[data-part-list] button[data-slot="front"]');await wait(page,commentReady,'front painted');report.paintingEqual=await page.evaluate(`(()=>{const c=document.querySelector('#reference-content canvas'),d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;for(let y=0;y<c.height;y++)for(let x=0;x<c.width;x++){let i=(y*c.width+x)*4;if(d[i]!==3*(14+x)||d[i+1]!==3*(14+y)||d[i+2]!==90||d[i+3]!==255)return false;}return true;})()`);assert(report.paintingEqual,'painting original subrect');
 // The same gesture, composer and crop path now bind a seam across two parts.
 report.assembled=[];report.assembledActivation=[];
 for(const lang of ['en','ko']){
  await page.goto(base+'?lang='+lang+'#cap='+'d'.repeat(64));await wait(page,`document.body.dataset.ready==='true'`,'assembled '+lang);
  const activation:{lang:string;states:unknown[]}={lang,states:[]};report.assembledActivation.push(activation);
  const record=async(phase:string)=>{const state=await page!.evaluate<any>(commentState);activation.states.push({phase,...state});return state;};
  await record('boot-ready');
  await click(page,'[data-part-whole]');await record('assemble-clicked');
  await wait(page,commentReady,'C5_ASSEMBLED_PAINT_READY '+lang);await record('assemble-ready');
  await click(page,'#fit');await record('fit-clicked');
  await wait(page,commentReady,'C5_FITTED_PAINT_READY '+lang);
  const before=await record('before-comment');
  assert(before.assembled==='true'&&before.paint==='ready'&&before.ariaBusy==='false'&&!before.disabled,
   'C5_CAPTURE_NOT_READY '+lang+' '+JSON.stringify(before));
  assert(before.pressed==='false'&&!before.rigCapture&&!before.referenceCapture,
   'C5_CAPTURE_ALREADY_ACTIVE '+lang+' '+JSON.stringify(before));
  await click(page,'#stage-comment');
  const after=await record('after-comment');
  assert(after.pressed==='true'&&after.rigCapture&&!after.referenceCapture,
   'C5_CAPTURE_ACTIVATION_FAILED '+lang+' '+JSON.stringify(after));
  await page.evaluate(`(()=>{window.__partsClickEvidence=[];const original=window.fetch;window.fetch=async(...args)=>{const res=await original(...args);if(String(args[0]).endsWith('/api/parts/comment')&&res.ok)window.__partsClickEvidence.push((await res.clone().json()).comment);return res;};})()`);
  const clickSummary='Click pin '+lang,clickAt=lang==='ko'?{x:33.4,y:22.7}:{x:20.4,y:22.7},expectedClickRegion={x:Math.floor(clickAt.x),y:Math.floor(clickAt.y),width:1,height:1};
  await mark(page,clickAt,clickAt,clickSummary,gesture=>activation.states.push({phase:'before-click',gesture}));
  const clickRow=await page.evaluate<any>(`[...document.querySelectorAll('.stage-comment-item')].find(row=>row.textContent.includes(${JSON.stringify(clickSummary)}))?.dataset.commentId`);
  assert(clickRow,'assembled click pin row '+lang);
  const summary='Seam '+lang;
  const from=lang==='ko'?{x:25,y:24}:{x:12,y:12},to=lang==='ko'?{x:12,y:12}:{x:25,y:24};
  await mark(page,from,to,summary,gesture=>activation.states.push({phase:'before-drag',gesture}));
  const row=await page.evaluate<any>(`[...document.querySelectorAll('.stage-comment-item')].find(row=>row.textContent.includes(${JSON.stringify(summary)}))?.dataset.commentId`);
  assert(row,'assembled issue row');
  await click(page,`[data-comment-id="${row}"] .stage-comment-summary`);await wait(page,`!!document.querySelector('.stage-comment-composer')`,'assembled edit');
  const selected=await page.evaluate<string[]>(`[...document.querySelectorAll('.stage-comment-parts [aria-pressed="true"]')].map(button=>button.textContent)`);
  assert(JSON.stringify(selected)===JSON.stringify(['back_defect','front']),'frontmost grid auto-attaches seam in draw order');
  await click(page,'.stage-comment-parts [data-comment-part="back_defect"]');
  await page.evaluate(`(()=>{const form=document.querySelector('.stage-comment-composer');form.querySelector('input').value='Invalid narrowed seam';form.requestSubmit();})()`);
  await wait(page,`document.querySelector('.stage-comment-composer [role="alert"]')?.textContent.includes('PARTS_COMMENT_OUT_OF_BOUNDS')&&document.getElementById('review-message')?.classList.contains('error')`,'invalid chip edit refused atomically');
  assert(await page.evaluate(`document.querySelector('[data-comment-id="${row}"] .stage-comment-summary').textContent.includes(${JSON.stringify(summary)})`),'invalid summary did not mutate row');
  await click(page,'.stage-comment-parts [data-comment-part="back_defect"]');
  const edited='Edited seam '+lang;
  await page.evaluate(`(()=>{const form=document.querySelector('.stage-comment-composer');form.querySelector('input').value=${JSON.stringify(edited)};form.requestSubmit();})()`);
  await wait(page,`!document.querySelector('.stage-comment-composer')`,'validated seam edit accepted');
  assert(await page.evaluate(`!document.getElementById('review-message')?.classList.contains('error')`),'saved comment clears act-row refusal '+lang);
  const clickAccepted=await page.evaluate<PartsIssue[]>('window.__partsClickEvidence');
  assert(clickAccepted[0]?.id===clickRow&&JSON.stringify(clickAccepted[0].rigRegion)===JSON.stringify(expectedClickRegion),'accepted 1x1 click region '+lang);
  await click(page,'#send-comments');await wait(page,`document.getElementById('review-draft-state')?.dataset.saveState==='saved'`,'assembled save');
  const sent=await readSentParts(commentsFile),seam=sent.find(issue=>issue.id===row)!,clicked=sent.find(issue=>issue.id===clickRow)!;
  if(lang==='ko'){const english=report.assembled[0].issue;assert(JSON.stringify(sent.find(issue=>issue.id===english.id))===JSON.stringify(english),'saved EN issue remains unchanged');}
  assert(clicked?.view.mode==='assembled'&&clicked.imageRegion===null&&clicked.nativeCrop===null&&clicked.summary===clickSummary,'saved assembled click evidence '+lang);
  assert(JSON.stringify(clicked.rigRegion)===JSON.stringify(expectedClickRegion)&&JSON.stringify(clicked.parts.map(part=>part.name))===JSON.stringify(['front']),'saved 1x1 click region and frontmost part '+lang);
  assert(seam?.view.mode==='assembled'&&seam.imageRegion===null&&seam.nativeCrop===null&&seam.summary===edited,'saved assembled evidence');
  assert(JSON.stringify(seam.parts.map(part=>part.name))===JSON.stringify(['back_defect','front']),'bound parts survive edit and save');
  const bytes=await readFile(resolvedCropPath(seam.crop.path));assert(hash(bytes)===seam.crop.sha256,'stored viewport crop bytes');
  const decoded=PNG.sync.read(bytes);assert(decoded.width===seam.crop.width&&decoded.height===seam.crop.height,'stored viewport crop dimensions');
  for(const format of ['json','issue']){const body=await exportSentParts(root,paintingFile,format);assert(body.includes(seam.crop.sha256)&&body.includes(edited)&&body.includes(clicked.crop.sha256)&&body.includes(clickSummary),'assembled export '+format);}
  await page.goto(base+'?lang='+lang+'&seam-reload=1#cap='+'d'.repeat(64));await wait(page,`document.body.dataset.ready==='true'`,'assembled reopen');
  await click(page,'#stage-comment');await click(page,`[data-comment-id="${clickRow}"] .stage-comment-summary`);await wait(page,`!!document.querySelector('.stage-comment-composer')&&!document.getElementById('part-solo').checked`,'assembled click pin restore '+lang);
  await page.evaluate(`document.querySelector('.stage-comment-composer').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))`);
  await wait(page,`!document.querySelector('.stage-comment-composer')`,'close restored click pin '+lang);
  await click(page,`[data-comment-id="${row}"] .stage-comment-summary`);await wait(page,`!!document.querySelector('.stage-comment-composer')&&!document.getElementById('part-solo').checked`,'assembled restore');
  assert(await page.evaluate(`JSON.stringify([...document.querySelectorAll('.stage-comment-parts [aria-pressed="true"]')].map(button=>button.dataset.commentPart))===JSON.stringify(['back_defect','front'])`),'restored issue highlights every bound part');
  report.assembled.push({lang,issue:seam,clickIssue:clicked,cropBytes:bytes.length,shot:(await page.screenshot()).toString('base64')});
 }
 await page.goto(base+'?lang=en&solo-click=1#cap='+'d'.repeat(64));await wait(page,`document.body.dataset.ready==='true'`,'solo click boot');
 await click(page,'[data-part-list] button[data-slot="back_defect"]');await click(page,'#part-solo');await wait(page,commentReady,'solo click ready');
 await click(page,'#stage-comment');await click(page,'#native-one');for(let i=0;i<6;i++)await click(page,'#zoom-in');
 await mark(page,{x:7.4,y:9.6},{x:7.4,y:9.6},'Solo click pin');
 await click(page,'#send-comments');await wait(page,`document.getElementById('review-draft-state')?.dataset.saveState==='saved'`,'solo click save');
 const soloSent=(await readSentParts(commentsFile)).find(issue=>issue.summary==='Solo click pin')!;
 assert(soloSent?.view.mode==='item'&&JSON.stringify(soloSent.imageRegion)===JSON.stringify({x:7,y:9,width:1,height:1})&&soloSent.nativeCrop?.width===1&&soloSent.nativeCrop.height===1,'solo 1x1 click stored');
 const soloCrop=PNG.sync.read(await readFile(resolvedCropPath(soloSent.nativeCrop!.path))),soloOriginal=PNG.sync.read(await readFile(pkg.imagePaths[0]!)),soloOffset=(9*soloOriginal.width+7)*4;
 assert(soloCrop.data.equals(soloOriginal.data.subarray(soloOffset,soloOffset+4)),'solo 1x1 native RGBA parity');
 // #821 restored inputs must drive the same comparison renderer that later comments capture.
 await page.goto(base+'?lang=en&comparison-draft=1');await wait(page,`document.body.dataset.ready==='true'`,'comparison draft boot');
 await click(page,'[data-part-whole]');await wait(page,commentReady,'comparison assembly ready');
 await page.evaluate(`(()=>{const overlay=document.getElementById('parts-overlay'),opacity=document.getElementById('parts-opacity');overlay.checked=true;overlay.dispatchEvent(new Event('change',{bubbles:true}));opacity.value='0.31';opacity.dispatchEvent(new Event('input',{bubbles:true}));})()`);
 await click(page,'#stage-comment');await wait(page,commentReady,'pending comparison comment ready');await mark(page,{x:45,y:18},{x:54,y:25},'Comparison pending before reload');
 await wait(page,`Object.entries(localStorage).some(([key,value])=>key.startsWith('rig-review-draft/1:parts:')&&JSON.parse(value).inputs['parts-overlay']?.checked===true&&JSON.parse(value).inputs['parts-opacity']?.value==='0.31')`,'comparison inputs durable');
 await page.goto(base+'?lang=en&comparison-reload=1');await wait(page,`document.body.dataset.ready==='true'`,'comparison reload');
 report.comparisonControls=await page.evaluate(`({mode:document.getElementById('parts-overlay').checked?'overlay':'part',opacity:Number(document.getElementById('parts-opacity').value)})`);
 await page.evaluate(`(()=>{window.__comparison821=null;const original=window.fetch;window.fetch=async(...args)=>{const response=await original(...args);if(String(args[0]).endsWith('/api/parts/comment')&&response.ok)window.__comparison821=(await response.clone().json()).comment.view.comparison;return response;};})()`);
 await click(page,'#stage-comment');await wait(page,commentReady,'comparison comment ready');await mark(page,{x:45,y:30},{x:54,y:36},'Comparison after reload');
 report.comparisonRenderer=await page.evaluate('window.__comparison821');console.log('PARTS_821_COMPARISON '+JSON.stringify({controls:report.comparisonControls,renderer:report.comparisonRenderer}));
 assert(report.comparisonControls.mode==='overlay'&&report.comparisonControls.opacity===.31,'comparison inputs restored');
 assert(report.comparisonRenderer?.mode==='overlay'&&report.comparisonRenderer?.opacity===.31,'comparison renderer matches restored controls');
 report.sourceUnchanged=(await Promise.all(before.map(async([f,h])=>hash(await readFile(f))===h))).every(Boolean);assert(report.sourceUnchanged,'source invariance');
 // Compiled Stage 1 reaches the exact canonical pair, no fabricated model for standalone parts.
 rigServer=await startServer(await loadReview('examples/demo'),{port:0,stateDir:join(root,'rig-state'),exitOnClose:false,graceMs:3600000,unopenedTimeoutMs:3600000});await page.goto(`http://127.0.0.1:${rigServer.port}/?lang=en`);await wait(page,`!!document.querySelector('[data-mode="rig"]')`,'compiled stage nav');await wait(page,`!!document.getElementById('rig-root')?.style.transform`,'compiled camera');if(await page.evaluate(`document.getElementById('play')?.textContent.includes('Ⅱ')`))await page.evaluate(`document.getElementById('play').click()`);const rc=await page.evaluate<any>(camera),rp={x:rc.width*.5,y:rc.height*.5},rsource=source(rc,rp),ra={x:rc.left+rp.x-40,y:rc.top+rp.y,id:1},rb={x:rc.left+rp.x+40,y:rc.top+rp.y,id:2};await page.touch('touchStart',[ra,rb]);await page.touch('touchMove',[{...ra,x:ra.x-20},{...rb,x:rb.x+40}]);await page.touch('touchEnd',[]);await Bun.sleep(80);const rafter=await page.evaluate<any>(camera),rend=source(rafter,{x:rp.x+10,y:rp.y});report.compiledPinch={ratio:rafter.scale/rc.scale,error:Math.max(Math.abs(rsource.x-rend.x),Math.abs(rsource.y-rend.y))};assert(report.compiledPinch.ratio>1.5&&report.compiledPinch.error<.1,'compiled rig common pinch');await click(page,'[data-mode="rig"]');await wait(page,`document.querySelector('[data-mode="rig"]')?.getAttribute('aria-pressed')==='true'&&!document.getElementById('inspector-rig')?.hidden&&document.querySelectorAll('[data-part-list] button[data-slot]').length>0`,'compiled stage 1');report.compiledPair=await page.evaluate(`['rig-pane','reference-pane','rig-viewport','reference-viewport','rig-root'].every(id=>!!document.getElementById(id))&&document.querySelectorAll('#rig-viewport').length===1`);assert(report.compiledPair,'same canonical pair');report.embeddedAtlasClick=await atlasClick(page,true);try{atlasServer=await startPartsServer(await loadPartsView('examples/demo'),{port:0,exitOnClose:false,graceMs:3600000,unopenedTimeoutMs:3600000});throw Error('UNEXPECTED_ATLAS_SERVER');}catch(error){report.standaloneAtlasClick=String(error);}assert(report.standaloneAtlasClick.includes('PARTS_ATLAS_NOT_CARRIED'),'standalone atlas refused');
 console.log('PARTS_382_BROWSER '+JSON.stringify(report));
 }catch(error){console.log('PARTS_382_FAILURE '+JSON.stringify({error:String(error),report,inputTrace:page?await page.evaluate('window.__inputTrace??[]'):[],shot:page?(await page.screenshot()).toString('base64'):null}));throw error;}finally{await page?.close();server?.stop(true);rigServer?.stop(true);atlasServer?.stop(true);await rm(root,{recursive:true,force:true});if(previousState===undefined)delete process.env.RIG_REVIEW_STATE_DIR;else process.env.RIG_REVIEW_STATE_DIR=previousState;}
}
if(import.meta.main)await main();
