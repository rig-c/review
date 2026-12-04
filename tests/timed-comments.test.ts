import {expect,test} from 'bun:test';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {turnPackage} from './helpers/turn-pad.ts';
import {loadJobReview} from '../src/manifest.ts';
import {loadReferencedReview,referenceBinding} from '../src/reference.ts';
import {freshSession,parseFeedback,validatePackageFeedback,saveSession,readSession} from '../src/session.ts';
import {parseStageComment,timeOnlyBasis,feedbackTimingLabel,feedbackItemComments,projectComments} from '../src/stage-comment.ts';
import {formatFeedbackIssues} from '../src/feedback-export.ts';
import {t} from '../web/i18n.ts';
import {frameAtTime,transportClock} from '../src/frame-clock.ts';
import {recoverSession} from '../web/inspection-persistence.ts';
import {stageCommentElements} from '../web/stage-comments.ts';
const reason='frame is unavailable: no explicit producer frame index at this time (COMMENT_FRAME_UNAVAILABLE)';
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAABHNCSVQICAgIfAhkiAAAAAFzUkdCAK7OHOkAAAALSURBVAiZY2AAAgAABQABYlUyiAAAAABJRU5ErkJggg==';
const clone=(v:any)=>JSON.parse(JSON.stringify(v));
test('actual single pose adapter exposes seconds/null-frame evidence on both clockless viewports',async()=>{
 const source=await readFile(new URL('../web/main.ts',import.meta.url),'utf8'),start=source.indexOf('function commentCaptureRefusal():');
 const end=source.indexOf('\n/** Open the existing precision instruments',start);
 if(start<0||end<=start)throw new Error('Missing single-rig comment adapter slice');
 const body=source.slice(start,end);
 const compiled=new Bun.Transpiler({loader:'ts',target:'bun'}).transformSync(body);let host:any;
 const camera={space:'world',center:{x:0,y:0},zoom:1,viewport:{width:100,height:100},visible:{x:-50,y:-50,width:100,height:100}},turn={schema:'rig-review-turn/1',values:{yaw:7.25},held:true,smoothing:20};
 let workspaceMode='playback';const pane={clientWidth:100,clientHeight:100,parentElement:{}},scope:any={activeInterviewImages:null,screenRoot:{},openReview(){},host:null,isSubmittedFeedback:()=>false,comments:null,view:'compare',document:{querySelector:(selector:string)=>{expect(selector).toBe('[data-mode][aria-pressed="true"]');return {dataset:{mode:workspaceMode}};}},layers:{images:true},inspectionBookmark:()=>({}),bindStageComments:(h:any)=>{host=h;return {};},el:()=>pane,select:()=>({value:'source'}),numericView:()=>({cameras:{rig:camera,reference:{...camera,space:'image'}}}),player:{time:3.531,renderer:{meshBackendActive:'canvas2d'}},time:.531,frameAtTime,activeFrameClock:()=>null,timeOnlyBasis,data:{sourceHash:'a'.repeat(64),referenceHashes:{source:'b'.repeat(64)},manifest:{id:'actual-rig'}},CanvasRenderer:class{},renderProposals(){},stageModelHash:'c'.repeat(64),animation:'inspect',turnPad:{snapshot:()=>turn},video:{},parts:{frame:()=>({order:[]})},assets:{}};
 Object.assign(scope,{inputRoot:scope.document,screenDom:scope.document,button:scope.el,isActive:()=>true,heldSceneCamera:()=>null,currentAuthoredProjection:()=>null,selectedSceneCamera:()=>null,toolSide:()=>'single',stageCommentElements});
 new Function('scope',`with(scope){${compiled};setupComments();}`)(scope);
 for(const view of ['rig','reference']){const pose=host.pose(view);expect(pose.mode).toBe('animate');expect(pose.frame).toBeNull();expect(pose.timeBasis).toEqual(timeOnlyBasis);expect(pose.time).toBe(.531);expect(pose.turn).toEqual(turn);expect(pose.sourceHash).toBe('a'.repeat(64));if(view==='reference')expect(pose.referenceHash).toBe('b'.repeat(64));}
 workspaceMode='rig';expect(host.pose('rig').mode).toBe('setup');expect(scope.view).toBe('compare');scope.activeInterviewImages=[{name:'reference.png',src:'/img/0'}];expect(host.pose('rig')).toBeNull();expect(host.pose('reference')).toBeNull();
});
function timed(p:any,reference=false):any{
 const id=reference?referenceBinding(p)!.reference.id:null,sha=createHash('sha256').update(Buffer.from(png,'base64')).digest('hex');
 const camera={space:reference?'image':'world',center:{x:0,y:0},zoom:1,viewport:{width:100,height:100},visible:{x:reference?0:-50,y:reference?0:-50,width:100,height:100}};
 const turn={schema:'rig-review-turn/1',values:{yaw:7.25,pitch:0,body:0},held:true,smoothing:20};
 const comment={schema:'rig-review-comment/1',mode:'animate',viewport:reference?'reference':'rig',frame:null,timeBasis:{schema:'rig-review-time-only/1',basis:'seconds',reason},time:.25,animation:'inspect',sourceHash:p.sourceHash,modelHash:reference?null:p.reviewedSource.rig.sha256,referenceId:id,referenceHash:id?referenceBinding(p)!.reference.sha256:null,camera,screen:{x:50,y:50,width:0,height:0},world:{x:reference?50:0,y:reference?50:0,width:0,height:0},slots:[],crop:{path:`comment-crops/${sha}.png`,sha256:sha,png:'data:image/png;base64,'+png,width:1,height:1},bookmark:{schema:'rig-review-inspection/1',binding:{mode:'single',sourceHash:p.sourceHash,rigs:[p.reviewedSource.rig.sha256]},time:.25,animation:'inspect',theme:'light',layers:{images:true,meshes:false,bones:false},view:{schema:'rig-review-view/1',cameras:{rig:reference?null:camera,a:null,b:null,reference:reference?camera:null}},selection:{inspector:'playback',turn,...(id?{reference:id}:{})}}};
 return {id:reference?'video-time':'rig-time',frameStart:null,frameEnd:null,target:{kind:'rig',name:p.manifest.id},category:'defect',summary:'Timed opaque detail',context:{time:.25,frame:null,animation:'inspect',interval:null,turn,comment}};
}
async function fixture(fn:(p:any,root:string)=>Promise<void>){const root=await mkdtemp(join(tmpdir(),'timed-comment-'));try{const source=await turnPackage(join(root,'package'));await writeFile(join(source,'source.webm'),'inert local reference bytes');const p=await loadReferencedReview(source,join(source,'source.webm'));await fn(p,root);}finally{await rm(root,{recursive:true,force:true});}}
test('clockless single rig/reference time-only comments keep null frame and interval through validation, drafts and immutable submission',()=>fixture(async(p,root)=>{
 expect(p.feedbackCatalog.clock).toBeNull();
 for(const [axis,reference] of [['held',false],['held',true],['untouched',false]] as const){const f=timed(p,reference),state=join(root,axis+(reference?'-video':'-rig')),baseline=freshSession(p);
  if(axis==='untouched'){delete f.context.turn;delete f.context.comment.bookmark.selection.turn;}
  expect(parseStageComment(f.context.comment).frame).toBeNull();expect(parseFeedback(f)).toEqual(f);expect(validatePackageFeedback(f,p)).toEqual(f);
  expect(recoverSession({...baseline,feedback:[f]},baseline)?.feedback[0]).toEqual(f);
  const saved=await saveSession(p,{...baseline,feedback:[f]},state),read=await readSession(p,state);expect(read.feedback[0]).toEqual(f);expect(read.feedbackWarnings).toEqual([]);expect(saved.feedback[0]!.frameStart).toBeNull();
  if(axis==='untouched')expect(read.feedback[0]!.context).not.toHaveProperty('turn');
  await expect(saveSession(p,{...saved,feedback:[]},state)).rejects.toThrow('COMMENT_SUBMITTED');
 }
}));
test('null ordinary frames and false numeric timed intervals cannot smuggle invented frames or invalid seconds',()=>fixture(async(p)=>{
 const f=timed(p);
 for(const mode of [undefined,'future']){const forged=clone(f);if(mode===undefined)delete forged.context.comment.mode;else forged.context.comment.mode=mode;expect(()=>parseFeedback(forged)).toThrow(mode===undefined?'COMMENT_MODE_MISSING':'COMMENT_MODE_UNKNOWN');expect(recoverSession({...freshSession(p),feedback:[forged]},freshSession(p))).toBeNull();}
 expect(()=>parseFeedback({...f,context:undefined})).toThrow();expect(()=>parseFeedback({...f,frameStart:0})).toThrow();
 for(const edit of [
  (r:any)=>{r.frameStart=0;r.frameEnd=0;r.context.interval={frameStart:0,frameEnd:0,inclusive:true};},
  (r:any)=>{r.context.interval={frameStart:null,frameEnd:null,inclusive:true};},
  (r:any)=>{r.context.frame=0;},(r:any)=>{r.context.time=.5;},
  (r:any)=>{r.context.comment.timeBasis.basis='frames';},(r:any)=>{r.context.comment.timeBasis.reason='unknown';},
  (r:any)=>{r.context.comment.frame={index:0,basis:'producer'};},
  (r:any)=>{r.context.comment.bookmark.time=.5;},(r:any)=>{r.context.comment.sourceHash='0'.repeat(64);},
  (r:any)=>{r.context.comment.time=-1;},(r:any)=>{r.context.comment.time=Infinity;},
  (r:any)=>{r.context.comment.time=NaN;},(r:any)=>{r.context.comment.time='0.25';},
 ]){const r=clone(f);edit(r);expect(()=>validatePackageFeedback(parseFeedback(r),p)).toThrow();}
 const forged=clone(f);forged.frameStart=forged.frameEnd=0;expect(recoverSession({...freshSession(p),feedback:[forged]},freshSession(p))).toBeNull();
 expect(()=>validatePackageFeedback(f,p,'inspect')).toThrow();
 const reference=timed(p,true);reference.context.comment.referenceHash='0'.repeat(64);expect(()=>validatePackageFeedback(reference,p)).toThrow('COMMENT_REFERENCE_MISMATCH');
}));
test('time-only cannot falsely hide a real matching producer frame',()=>fixture(async(p)=>{
 await writeFile(join(p.root,'report.json'),JSON.stringify({spec:'rig-pose-report/1',frames:25,fps:24,frame0:0,animation:'inspect'}));
 const manifest=JSON.parse(await readFile(join(p.root,'review.json'),'utf8'));manifest.authoring=[{label:'Clock',path:'report.json'}];await writeFile(join(p.root,'review.json'),JSON.stringify(manifest));
 const declared=await loadReferencedReview(p.root,join(p.root,'source.webm'));expect(declared.feedbackCatalog.clock).not.toBeNull();expect(()=>validatePackageFeedback(timed(declared),declared)).toThrow('COMMENT_TIME_ONLY_INVALID');
}));
test('#1018: the declared frame record frames a pinned comment the server accepts, and keeps refusing time-only where its frame exists',()=>fixture(async(p)=>{
 // The producer's schedule for inspect (1 s) at 24 fps: 25 frames, frame i at i / 24 s, the last at 1 s.
 await writeFile(join(p.root,'frames.json'),JSON.stringify({spec:'rigc-frames/1',background:null,viewport:null,sets:[{dir:'inspect@24fps',animation:'inspect',fps:24,sampled:25,written:25,stride:1,duration:1}]}));
 const manifest=JSON.parse(await readFile(join(p.root,'review.json'),'utf8'));manifest.frames='frames.json';await writeFile(join(p.root,'review.json'),JSON.stringify(manifest));
 const declared=await loadReferencedReview(p.root,join(p.root,'source.webm'));
 expect(declared.feedbackCatalog.clock).toBeNull();expect(declared.feedbackCatalog.frameClocks).toEqual([{animation:'inspect',clock:{kind:'uniform',fps:24,frame0:0,frameCount:25}}]);
 // The page's own transport clock for the playing animation is the one the server holds the comment to.
 const index=frameAtTime(transportClock({clock:null,animation:undefined,frameClocks:declared.feedbackCatalog.frameClocks},'inspect',true,null,null)?.clock,.25);expect(index).toBe(6);
 const framed=(reference:boolean,n:number)=>{const r=clone(timed(declared,reference));r.context.comment.frame={index:n,basis:'producer'};delete r.context.comment.timeBasis;r.frameStart=r.frameEnd=n;r.context.frame=n;r.context.interval={frameStart:n,frameEnd:n,inclusive:true};return parseFeedback(r);};
 for(const reference of [false,true]){
  expect(()=>validatePackageFeedback(timed(declared,reference),declared)).toThrow('COMMENT_TIME_ONLY_INVALID');
  expect(validatePackageFeedback(framed(reference,6),declared).frameStart).toBe(6);
 }
 expect(()=>validatePackageFeedback(framed(true,7),declared)).toThrow('COMMENT_FRAME_UNAVAILABLE');
 expect(()=>validatePackageFeedback(framed(false,25),declared)).toThrow('beyond clip last frame 24');
 // Another animation has no set, so the page has no frame for it: time-only, as today.
 expect(frameAtTime(transportClock({clock:null,animation:undefined,frameClocks:declared.feedbackCatalog.frameClocks},'turn',true,null,null)?.clock,.25)).toBeNull();
}));
test('#1397: current-rig 12 fps idle record validates producer frame 5 at t = 5/12 s and t = 0.48 s without timeBasis',()=>fixture(async(p)=>{
 const modelPath=join(p.root,'skeleton.model.json'),model=JSON.parse(await readFile(modelPath,'utf8'));
 model.animations.push({name:'idle',duration:4,bones:[],slots:[],constraints:{ik:[],transform:[],path:[],physics:[],slider:[]},attachments:[],drawOrder:[],events:[]});
 await writeFile(modelPath,JSON.stringify(model));
 const manifestPath=join(p.root,'review.json'),baseManifest=JSON.parse(await readFile(manifestPath,'utf8'));
 baseManifest.authoring=[];baseManifest.references=[{id:'source',label:'Source',type:'video',path:'source.webm'}];baseManifest.animations.push({id:'idle',label:'Idle',duration:4});
 await writeFile(manifestPath,JSON.stringify(baseManifest));
 const selector={kind:'current' as const,output:'rig' as const,record:'0'.repeat(64)};
 const withoutFrames=await loadJobReview(manifestPath,p.root,selector);
 expect(withoutFrames.frames).toBeNull();expect(withoutFrames.feedbackCatalog.frameClocks).toBeUndefined();
 for(const tSec of [5/12,0.48]){
  const r=clone(timed(withoutFrames,false));delete r.context.turn;delete r.context.comment.bookmark.selection.turn;
  r.context.time=r.context.comment.time=r.context.comment.bookmark.time=tSec;
  r.context.animation=r.context.comment.animation=r.context.comment.bookmark.animation='idle';
  expect(validatePackageFeedback(parseFeedback(r),withoutFrames).frameStart).toBeNull();
 }
 await writeFile(join(p.root,'frames.json'),JSON.stringify({spec:'rigc-frames/1',sets:[{dir:'idle',animation:'idle',fps:12,written:49,stride:1,duration:4}]}));
 await writeFile(manifestPath,JSON.stringify({...baseManifest,frames:'frames.json'}));
 const declared=await loadJobReview(manifestPath,p.root,selector);
 expect(declared.feedbackCatalog.frameClocks).toEqual([{animation:'idle',clock:{kind:'uniform',fps:12,frame0:0,frameCount:49}}]);
 const clock=transportClock({clock:declared.feedbackCatalog.clock,animation:declared.feedbackCatalog.clockAnimation??undefined,frameClocks:declared.feedbackCatalog.frameClocks},'idle',true,null,null)?.clock;
 expect(Math.round(0.48*12)).toBe(6);
 for(const tSec of [5/12,0.48]){
  expect(frameAtTime(clock,tSec)).toBe(5);
  const base=clone(timed(declared,false));delete base.context.turn;delete base.context.comment.bookmark.selection.turn;
  base.context.time=base.context.comment.time=base.context.comment.bookmark.time=tSec;
  base.context.animation=base.context.comment.animation=base.context.comment.bookmark.animation='idle';
  expect(()=>validatePackageFeedback(parseFeedback(base),declared)).toThrow('COMMENT_TIME_ONLY_INVALID');
  const framed=clone(base);framed.context.comment.frame={index:5,basis:'producer'};delete framed.context.comment.timeBasis;
  framed.frameStart=framed.frameEnd=5;framed.context.frame=5;framed.context.interval={frameStart:5,frameEnd:5,inclusive:true};
  expect('timeBasis' in framed.context.comment).toBe(false);
  expect(validatePackageFeedback(parseFeedback(framed),declared)).toMatchObject({frameStart:5,frameEnd:5});
  const ref=clone(framed);ref.id='ref-idle';ref.context.comment.viewport='reference';ref.context.comment.modelHash=null;
  ref.context.comment.referenceId='source';ref.context.comment.referenceHash=declared.referenceHashes!.source;
  ref.context.comment.camera.space='image';ref.context.comment.camera.visible={x:0,y:0,width:100,height:100};ref.context.comment.world={x:50,y:50,width:0,height:0};
  ref.context.comment.bookmark.view.cameras={rig:null,a:null,b:null,reference:ref.context.comment.camera};ref.context.comment.bookmark.selection.reference='source';
  expect(validatePackageFeedback(parseFeedback(ref),declared)).toMatchObject({frameStart:5,frameEnd:5});
  const nearestWrong=clone(ref);nearestWrong.frameStart=nearestWrong.frameEnd=6;nearestWrong.context.frame=6;
  nearestWrong.context.interval={frameStart:6,frameEnd:6,inclusive:true};nearestWrong.context.comment.frame={index:6,basis:'producer'};
  expect(()=>validatePackageFeedback(parseFeedback(nearestWrong),declared)).toThrow('COMMENT_FRAME_UNAVAILABLE');
 }
}));
test('actual time-only CLI JSON/issue names unavailable frame and seconds; strip refuses by name without coercion',()=>fixture(async(p,root)=>{
 const state=join(root,'state'),f=timed(p,true);await saveSession(p,{...freshSession(p),feedback:[f]},state);
 const run=async(args:string[])=>{const proc=Bun.spawn([process.execPath,'src/cli.ts',...args],{env:{...process.env,RIG_REVIEW_STATE_DIR:state},stdout:'pipe',stderr:'pipe'});return {stdout:await new Response(proc.stdout).text(),stderr:await new Response(proc.stderr).text(),exit:await proc.exited};};
 for(const format of ['json','issue']){const r=await run(['feedback',p.root,'--reference',join(p.root,'source.webm'),'--format',format]);expect(r.exit,r.stderr).toBe(0);expect(r.stdout).toContain('frame is unavailable');expect(r.stdout).toContain('seconds');expect(r.stdout).not.toContain('null–null');expect(r.stdout).not.toContain('data:image/png');if(format==='json'){const row=JSON.parse(r.stdout).feedback[0];expect(row.frameStart).toBeNull();expect(row.frameEnd).toBeNull();expect(row.context.interval).toBeNull();expect(row.context.frame).toBeNull();expect(await readFile(row.context.comment.crop.path)).toEqual(Buffer.from(png,'base64'));}}
 const strip=await run(['strip',p.root,'--animation','inspect','--reference',p.manifest.references[0].id,'--reference-video',join(p.root,'source.webm'),'--all-feedback','--json']);expect(strip.exit).not.toBe(0);expect(strip.stderr).toContain('COMMENT_CLOCK_UNAVAILABLE');expect(strip.stderr).toContain('frame is unavailable');
}));
test('#1030 F01: feedbackTimingLabel formats seconds to 3 decimals matching rigPaneLabel while stored feedback, act projection and context JSON keep raw float bytes',()=>fixture(async(p)=>{
 const rawTime=0.8500000000000024,f=timed(p);
 f.context.time=rawTime;f.context.comment.time=rawTime;f.context.comment.bookmark.time=rawTime;
 const beforeBytes=JSON.stringify(f);
 expect(feedbackTimingLabel(f)).toBe(`0.850 s (seconds basis) · ${reason}`);
 expect(t(feedbackTimingLabel(f),undefined,'ko')).toBe('0.850초 (초 기준) · 프레임을 사용할 수 없음: 현재 시간에 명시적 프로듀서 프레임 인덱스가 없어요 (COMMENT_FRAME_UNAVAILABLE)');
 const validated=validatePackageFeedback(parseFeedback(f),p);
 expect(JSON.stringify(validated)).toBe(beforeBytes);
 expect((validated.context as any).time).toBe(rawTime);
 expect((validated.context as any).comment.time).toBe(rawTime);
 const actItems=feedbackItemComments([validated]);
 expect((actItems[0]!.anchor.context as any).time).toBe(rawTime);
 expect((actItems[0]!.anchor.context as any).comment.time).toBe(rawTime);
 expect(projectComments(actItems)).toBe(`[["rig-review-comment/1","animate","rig","rig",${JSON.stringify(p.manifest.id)},null,null]]\nTimed opaque detail`);
 const md=formatFeedbackIssues({...freshSession(p),feedback:[validated],feedbackWarnings:[],historyWarnings:[]});
 expect(md).toContain('- Time-only comment: 0&#46;850 s &#40;seconds basis&#41; · frame is unavailable: no explicit producer frame index at this time &#40;COMMENT&#95;FRAME&#95;UNAVAILABLE&#41;');
 expect(md).toContain(`"time": ${rawTime}`);
}));
