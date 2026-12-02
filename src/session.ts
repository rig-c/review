import {parseCorrection} from './correction-handoff.ts';
import {frameAtTime,transportClock} from './frame-clock.ts';
import {parseBookmark} from '../web/inspection-persistence.ts';
import {parseStageComment,pictureCommentLabel,projectMark,hasStageComment,isTimeOnlyFeedback,feedbackFrameInterval} from './stage-comment.ts';
import {validateCommentCrop,saveCommentCrops,assertSubmittedComments} from './comment-crops.ts';
import {TurnState,type TurnDial} from './turn-pad.ts';
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { homedir } from 'node:os';
import {referenceBinding,type ReferenceBinding} from './reference.ts';
import { validateFeedbackSelection,validateTimedFeedbackSelection } from './feedback-validation.ts';
import { parseEnvironmentContext } from './environment.ts';
import { appliedCheckRefusal, parseAppliedContext } from './applied-context.ts';
import { parseReadingsContext } from './readings.ts';
import { parseRequirementsContext } from './requirements.ts';
import { parseScheduleContext } from './environment-schedule.ts';
import { choice, object, string, type Json, type ReviewPackage, type ReviewedSource } from './manifest.ts';
import { commentsObject, jobSha, parseComments } from './job-api.ts';
import {checkpointEvidencePair} from './checkpoint-evidence-packet.ts';
import { REVIEW_COMMENTS_SESSION_SCHEMA, type JobCheckpointEvidence, type ReviewCommentsSession } from './job-contract.ts';
import {sceneCameraProjection,type SceneCameraFrame} from '@rig-c/play/composed-take';
import type {ControlNumericCamera} from './control.ts';

/** Shared declared provenance decoder. Native source freshness belongs to the package owner. */
export function parseCommentsReviewedSource(value: unknown): ReviewedSource {
  const source = commentsObject(value, ['packageRevision', 'viewerVersion', 'runtimeVersion', 'rig', 'motion'], ['handoff']);
  for (const key of ['packageRevision', 'viewerVersion', 'runtimeVersion']) string(source[key], `reviewedSource.${key}`);
  for (const key of ['rig', 'motion']) {
    if (source[key] === null) continue;
    const file = commentsObject(source[key], ['path', 'sha256']);
    string(file.path, `reviewedSource.${key}.path`); jobSha(file.sha256);
  }
  if ('handoff' in source) object(source.handoff, 'reviewedSource.handoff');
  return structuredClone(source) as unknown as ReviewedSource;
}

/** The two standalone envelopes share their existing diagnostic row shape. */
export function parseCommentsWarnings(value: unknown): FeedbackWarning[] {
  if (!Array.isArray(value) || value.length > 1000) throw new Error('JOB_ACT_INVALID');
  for (const warning of value) {
    const row = commentsObject(warning, ['id', 'error']);
    string(row.id, 'warning.id'); string(row.error, 'warning.error');
  }
  return structuredClone(value) as FeedbackWarning[];
}

/** Read-only session/2 decoder. The active UI/save path remains session/1. */
export function parseCommentsSession(value: unknown): ReviewCommentsSession {
  const raw = commentsObject(value, ['schema', 'id', 'revision', 'sourceHash', 'reviewedSource', 'status',
    'checkpoints', 'comments', 'feedbackWarnings', 'updatedAt'], ['referenceBinding']);
  if (raw.schema !== REVIEW_COMMENTS_SESSION_SCHEMA) throw new Error('JOB_ACT_INVALID');
  string(raw.id, 'session.id'); string(raw.revision, 'session.revision'); jobSha(raw.sourceHash);
  parseCommentsReviewedSource(raw.reviewedSource);
  choice(raw.status, ['pending', 'approved', 'changes-requested'], 'session.status');
  const checkpoints = object(raw.checkpoints, 'session.checkpoints');
  for (const item of Object.values(checkpoints)) {
    const checkpoint = commentsObject(item, ['outcome']);
    choice(checkpoint.outcome, ['pending', 'pass', 'fail'], 'checkpoint.outcome');
  }
  parseCommentsWarnings(raw.feedbackWarnings);
  if (raw.updatedAt !== null && (typeof raw.updatedAt !== 'string' || !Number.isFinite(Date.parse(raw.updatedAt)))) throw new Error('JOB_ACT_INVALID');
  if ('referenceBinding' in raw) {
    const binding = commentsObject(raw.referenceBinding, ['packageSourceHash', 'reference']);
    jobSha(binding.packageSourceHash);
    const reference = commentsObject(binding.reference, ['id', 'name', 'sha256']);
    string(reference.id, 'reference.id'); string(reference.name, 'reference.name'); jobSha(reference.sha256);
  }
  const comments = parseComments(raw.comments, raw.sourceHash as string);
  if (comments.some(comment => comment.anchor && 'side' in comment.anchor)) throw new Error('JOB_ACT_INVALID');
  const reviewed = raw.reviewedSource as unknown as ReviewedSource;
  for (const {anchor} of comments) {
    if (!anchor || !('frameStart' in anchor) || !hasStageComment((anchor.context as any)?.comment)) continue;
    const mark = parseStageComment((anchor.context as any).comment);
    parseBookmark(mark.bookmark, {mode: 'single', sourceHash: raw.sourceHash as string, rigs: [reviewed.rig?.sha256 ?? null]});
    if (!['rig', 'reference'].includes(mark.viewport) || mark.modelHash !== (mark.viewport === 'reference' ? null : reviewed.rig?.sha256 ?? null)) throw new Error('JOB_ACT_INVALID');
  }
  return {...structuredClone(raw), comments} as unknown as ReviewCommentsSession;
}
export interface Feedback {id:string;frameStart:number|null;frameEnd:number|null;target:{kind:'bone'|'slot'|'rig';name:string};category:'defect'|'quality';summary:string;context?:Json}
export function parseFeedback(item:unknown,strict=true):Feedback {
  const f=object(item,'feedback');const target=object(f.target,'feedback.target');
  if(hasStageComment((f.context as any)?.comment))parseStageComment((f.context as any).comment);
  // Older releases admitted integer values beyond the safe range. Retain those
  // as readable evidence; strict saves and validatePackageFeedback refuse them.
  const integer=strict?Number.isSafeInteger:Number.isInteger;
  if(f.frameStart===null||f.frameEnd===null){if(!isTimeOnlyFeedback(f))throw new Error('COMMENT_TIME_ONLY_INVALID: null frames require a validated time-only single comment and null interval');}
  else if(!integer(f.frameStart)||!integer(f.frameEnd)||(f.frameStart as number)<0||(f.frameEnd as number)<(f.frameStart as number))throw new Error('feedback frames: expected inclusive integer 0 <= frameStart <= frameEnd');
  const correction=parseCorrection((f.context as any)?.correction);
  const summary=string(f.summary,'feedback.summary');if(summary.length>1000||(!correction&&/[\r\n]/.test(summary)))throw new Error('feedback.summary: expected one line <= 1000 characters');
  return {id:string(f.id,'feedback.id'),frameStart:f.frameStart as number|null,frameEnd:f.frameEnd as number|null,target:{kind:choice(target.kind,['bone','slot','rig'] as const,'feedback.target.kind'),name:string(target.name,'feedback.target.name')},category:choice(f.category,['defect','quality'] as const,'feedback.category'),summary,...(f.context===undefined?{}:{context:f.context as Json})};
}
export interface FeedbackWarning {id:string;error:string}

/** Derive the annotated interval, retaining inspection context as separate data. */
/** The page's transport clock for this package without a stage build: the report's, else the declared record's (#1018). */
function packageClock(p:ReviewPackage,animation:string|null){
  const catalog=p.feedbackCatalog;
  return transportClock({clock:catalog.clock,animation:catalog.clockAnimation??undefined,frameClocks:catalog.frameClocks},animation??'',!!p.reviewedSource.rig,null,null)?.clock??null;
}

function matchesAuthoredCamera(saved:ControlNumericCamera|null,camera:ControlNumericCamera,frame:SceneCameraFrame):boolean {
  if(!saved||saved.space!=='world'||camera.space!=='world'||saved.zoom!==camera.zoom||
    !isDeepStrictEqual(saved.viewport,camera.viewport))return false;
  const {outputToWorld}=sceneCameraProjection(frame),{x,y,width,height}=saved.visible;
  const expected=[outputToWorld({x,y:-y}),outputToWorld({x:x+width,y:-y-height}),
    outputToWorld({x:saved.center.x,y:-saved.center.y})];
  const actual=[{x:camera.visible.x,y:camera.visible.y},
    {x:camera.visible.x+camera.visible.width,y:camera.visible.y+camera.visible.height},camera.center];
  const scale=saved.viewport.width/width*frame.zoom;
  // The bookmark uses layout state. The crop measures browser boxes, which round at subpixel boundaries.
  const layoutRounding=1/32;
  return expected.every((point,index)=>Math.abs(point.x-actual[index]!.x)*scale<=layoutRounding&&
    Math.abs(point.y-actual[index]!.y)*scale<=layoutRounding);
}

/** Only a server-owned publication may supply the checkpoint evidence for this validation. */
export function validatePackageFeedback(feedback:Feedback,p:ReviewPackage,animation?:string,turnDials:readonly TurnDial[]=p.feedbackCatalog.turnDials??[],trustedCheckpointEvidence?:JobCheckpointEvidence):Feedback {
  const context=feedback.context===undefined?{}:object(feedback.context,'feedback.context');
  const c=hasStageComment(context.comment)?parseStageComment(context.comment):null,timed=c?.frame===null;
  let sealedPicture=false;
  if(timed&&(!isTimeOnlyFeedback(feedback)||animation!==undefined))throw new Error('COMMENT_TIME_ONLY_INVALID: seconds-only single comment requires null frame and interval');
  const interval=timed?null:{frameStart:feedback.frameStart,frameEnd:feedback.frameEnd,inclusive:true};
  if(context.interval!==undefined&&!isDeepStrictEqual(context.interval,interval))throw new Error('feedback.context.interval: must match chosen inclusive frameStart/frameEnd');
  if(context.animation!==undefined&&context.animation!==null&&typeof context.animation!=='string')throw new Error('feedback.context.animation: expected animation name or null');
  if(animation!==undefined&&context.animation!==undefined&&context.animation!==null&&context.animation!==animation)throw new Error('feedback.context.animation: does not match selected comparison animation');
  // Older records without an environment stay valid; a present one must have the recorded shape.
  if(context.environment!==undefined)parseEnvironmentContext(context.environment);
  // Likewise the applied state (#99 regions, #102 patch): absent or null stays valid; a present record has its exact shape.
  if(context.applied!==undefined){parseAppliedContext(context.applied);const unchecked=appliedCheckRefusal(context.applied);if(unchecked)throw new Error(unchecked);}
  // The readings chosen (#108): absent or null stays valid; a present record names its pairs and the builds they ran on.
  if(context.readings!==undefined)parseReadingsContext(context.readings);
  // The declared requirements (#113): absent or null stays valid; a present record carries the file's text and its sha256, recomputed here.
  if(context.requirements!==undefined)parseRequirementsContext(context.requirements,text=>createHash('sha256').update(text).digest('hex'));
  // The exported environment schedule (#112): absent or null stays valid; a present record carries its bytes and their sha256, recomputed here.
  if(context.environmentSchedule!==undefined)parseScheduleContext(context.environmentSchedule,text=>createHash('sha256').update(text).digest('hex'));
  if(context.turn!==undefined){if(!turnDials.length)throw new Error('TURN_UNAVAILABLE: this inspected model has no supported turn dials');new TurnState(turnDials).validate(context.turn);}
  let authoredDuration:number|undefined;
  if(c){
    const standalone=animation===undefined&&trustedCheckpointEvidence===undefined;
    validateCommentCrop(c);const bookmark=parseBookmark(c.bookmark);
    const bound=c.viewport==='rig'&&c.animation?p.sceneCamera:undefined;
    const terminal=bound&&c.animation?bound.sample(c.animation,{endpoint:'terminal'}):null;
    authoredDuration=terminal?.authoredSeconds;
    if(terminal&&c.time>terminal.authoredSeconds)throw new Error('COMMENT_TIME_ONLY_INVALID: seconds outside inspected animation');
    const frame=terminal&&bound&&c.animation?(c.time===terminal.authoredSeconds?terminal:
      bound.sample(c.animation,{basis:'authored',seconds:c.time})):null;
    const savedCamera=bookmark.view.cameras[c.viewport];
    if(frame?!matchesAuthoredCamera(savedCamera,c.camera,frame):!isDeepStrictEqual(savedCamera,c.camera))
      throw new Error('COMMENT_CONTEXT_MISMATCH: saved pane camera');
    if(bookmark.time!==c.time||bookmark.animation!==c.animation||!isDeepStrictEqual(bookmark.selection.turn??null,context.turn??null))throw new Error('COMMENT_CONTEXT_MISMATCH: bookmark pose');
    if(animation===undefined){parseBookmark(c.bookmark,{mode:'single',sourceHash:p.sourceHash,rigs:[p.reviewedSource.rig?.sha256??null]});if(c.viewport!=='rig'&&c.viewport!=='reference')throw new Error('COMMENT_CONTEXT_MISMATCH: single viewport');
      if(c.viewport==='reference'){
        const declared=p.manifest.references.find(r=>r.id===c.referenceId),explicit=referenceBinding(p)?.reference;
        const expectedHash=explicit?.id===c.referenceId?explicit.sha256:c.referenceId?p.referenceHashes?.[c.referenceId]:undefined;
        if(!declared||!expectedHash||c.referenceHash!==expectedHash||bookmark.selection.reference!==c.referenceId){
          const pair=trustedCheckpointEvidence&&checkpointEvidencePair(trustedCheckpointEvidence);
          const picture=pair&&[pair.before,pair.after].find(tile=>tile.path===c.referenceId&&tile.sha256===c.referenceHash);
          if(!picture||bookmark.selection.reference!==c.referenceId)throw new Error('COMMENT_REFERENCE_MISMATCH: selected reference ID/hash must match the source and bookmark');
          pictureCommentLabel(c,picture);
          sealedPicture=true;
        }
        const clock=packageClock(p,c.animation);
        if(c.frame&&(c.frame.basis!=='producer'||frameAtTime(clock,c.time)!==c.frame.index))throw new Error('COMMENT_FRAME_UNAVAILABLE: producer frame differs from the inspected reference time');
      }else if(c.referenceId!==null||c.referenceHash!==null)throw new Error('COMMENT_REFERENCE_MISMATCH: single rig marks have no reference viewport binding');
}
    if(c.sourceHash!==p.sourceHash||c.modelHash!==(c.viewport==='reference'?null:p.reviewedSource.rig?.sha256??null))throw new Error('COMMENT_SOURCE_CHANGED: comment differs from inspected source');
    const compareRigPin=animation!==undefined&&trustedCheckpointEvidence===undefined&&
      bookmark.binding.mode==='compare'&&(c.viewport==='a'||c.viewport==='b');
    const matchesInterval=(standalone||compareRigPin)&&c.frame?.basis==='producer'
      ? feedback.frameStart!==null&&feedback.frameEnd!==null&&feedback.frameStart<=c.frame.index&&c.frame.index<=feedback.frameEnd
      : (c.frame?.index??null)===feedback.frameStart&&feedback.frameStart===feedback.frameEnd;
    if(c.animation!==(animation??context.animation??null)||c.time!==context.time||!matchesInterval)throw new Error('COMMENT_CONTEXT_MISMATCH: frame, time or animation differs');
    if(timed&&!sealedPicture){const clock=packageClock(p,c.animation);if(frameAtTime(clock,frame?.compiledSeconds??c.time)!==null)throw new Error('COMMENT_TIME_ONLY_INVALID: explicit producer frame exists at this time');}
    const a=projectMark(c.world,c.camera),b=projectMark({x:c.world.x+c.world.width,y:c.world.y+c.world.height},c.camera);
    if(Math.abs(Math.min(a.x,b.x)-c.screen.x)>1e-5||Math.abs(Math.min(a.y,b.y)-c.screen.y)>1e-5||Math.abs(Math.abs(a.x-b.x)-c.screen.width)>1e-5||Math.abs(Math.abs(a.y-b.y)-c.screen.height)>1e-5)throw new Error('COMMENT_CONTEXT_MISMATCH: screen/world region projection');
    if(c.camera.space!==(c.viewport==='reference'?'image':'world'))throw new Error('COMMENT_CONTEXT_MISMATCH: camera space');
    if(c.slots.some(s=>!p.feedbackCatalog.slots?.includes(s.slot))||c.viewport==='reference'&&c.slots.length)throw new Error('COMMENT_SLOT_UNKNOWN: drawn slot not in this model');
    if(!standalone){
      const expected=c.slots[0]?{kind:'slot',name:c.slots[0].slot}:{kind:'rig',name:p.feedbackCatalog.rig};
      if(!isDeepStrictEqual(feedback.target,expected))throw new Error('COMMENT_TARGET_MISMATCH: use topmost drawn slot or rig');
    }
  }
  const selected=animation??(typeof context.animation==='string'?context.animation:null);
  if(c?.frame===null)validateTimedFeedbackSelection(p.feedbackCatalog,{target:feedback.target,animation:selected,time:c.time},authoredDuration);
  else validateFeedbackSelection((context.comment as any)?.frame?.basis==='reference'?{...p.feedbackCatalog,clock:null,clockAnimation:null,frameClocks:undefined}:p.feedbackCatalog,{...feedbackFrameInterval(feedback),target:feedback.target,animation:selected});
  return {...feedback,context:{...context,...(animation===undefined?{}:{animation}),interval} as Json};
}
export function readPackageFeedback(feedback:Feedback,p:ReviewPackage,animation?:string,turnDials?:readonly TurnDial[]):{feedback:Feedback;warning?:FeedbackWarning} {
  try{return {feedback:validatePackageFeedback(feedback,p,animation,turnDials)};}catch(e){
    // Old submitted evidence remains readable. Only add a missing derived
    // interval; contradictory supplied evidence is preserved with its warning.
    const context=feedback.context;const normalized=context===undefined?{interval:{frameStart:feedback.frameStart,frameEnd:feedback.frameEnd,inclusive:true}}:context&&typeof context==='object'&&!Array.isArray(context)&&!('interval' in context)?{...context,interval:{frameStart:feedback.frameStart,frameEnd:feedback.frameEnd,inclusive:true}}:context;
    return {feedback:{...feedback,...(normalized===undefined?{}:{context:normalized})},warning:{id:feedback.id,error:e instanceof Error?e.message:String(e)}};
  }
}
export interface ReviewSession { schema:'rig-review-session/1'; id:string; revision:string; sourceHash:string; reviewedSource:ReviewedSource; referenceBinding?:ReferenceBinding; status:'pending'|'approved'|'changes-requested'; checkpoints:Record<string,{outcome:'pending'|'pass'|'fail';note:string}>; feedback:Feedback[]; feedbackWarnings:FeedbackWarning[]; updatedAt:string|null }
export function freshSession(p:ReviewPackage):ReviewSession { return {schema:'rig-review-session/1',id:p.manifest.id,revision:p.manifest.revision,sourceHash:p.sourceHash,reviewedSource:p.reviewedSource,...(referenceBinding(p)?{referenceBinding:referenceBinding(p)}:{}),status:'pending',checkpoints:{},feedback:[],feedbackWarnings:[],updatedAt:null}; }
export function parseSession(input:unknown,p:ReviewPackage,strict=true):ReviewSession {
  const v=object(input,'session'); const fresh=freshSession(p);
  for(const k of ['schema','id','revision','sourceHash'] as const) if(v[k]!==fresh[k]) throw new Error(`session.${k}: does not match loaded package`);
  if(!isDeepStrictEqual(v.reviewedSource,p.reviewedSource))throw new Error('session.reviewedSource: does not match exact rig/motion hashes and tool versions of loaded package');
  if(!isDeepStrictEqual(v.referenceBinding,fresh.referenceBinding))throw new Error('session.referenceBinding: does not match selected reference and package hash');
  const status=choice(v.status,['pending','approved','changes-requested'],'session.status');
  const entries=object(v.checkpoints,'session.checkpoints'); const checkpoints:ReviewSession['checkpoints']={};
  for(const [key,value] of Object.entries(entries)) { if(!p.manifest.checkpoints.some(c=>c.id===key)) throw new Error(`session.checkpoints: unknown checkpoint ${key}`);const c=object(value,'checkpoint');if(typeof c.note!=='string'||c.note.length>10000)throw new Error('checkpoint.note: expected string <= 10000 characters');checkpoints[key]={outcome:choice(c.outcome,['pending','pass','fail'],'checkpoint.outcome'),note:c.note}; }
  if(v.corrections!==undefined)throw new Error('session.corrections: authoring proposals are not accepted; use read-only structured feedback');
  if(!Array.isArray(v.feedback)||v.feedback.length>1000)throw new Error('session.feedback: expected array <= 1000');
  const feedbackWarnings:FeedbackWarning[]=[];const feedback:Feedback[]=v.feedback.map((item:unknown)=>{const parsed=parseFeedback(item,strict);if(strict)return validatePackageFeedback(parsed,p);const read=readPackageFeedback(parsed,p);if(read.warning)feedbackWarnings.push(read.warning);return read.feedback;});
  if(new Set(feedback.map(f=>f.id)).size!==feedback.length)throw new Error('session.feedback: duplicate ids');
  return {...fresh,status,checkpoints,feedback,feedbackWarnings,updatedAt:new Date().toISOString()};
}
export function sessionFile(p:Pick<ReviewPackage,'sourceHash'|'reviewedSource'>&{manifest:Pick<ReviewPackage['manifest'],'id'|'revision'>},stateDir=join(homedir(),'.local','state','rig-c-review')):string { const key=createHash('sha256').update(JSON.stringify([p.manifest.id,p.manifest.revision,p.sourceHash,p.reviewedSource])).digest('hex'); return join(stateDir,key+'.json'); }
export async function readSession(p:ReviewPackage,stateDir?:string):Promise<ReviewSession> {try {const v=JSON.parse(await readFile(sessionFile(p,stateDir),'utf8'));const parsed=parseSession(v,p,false);return {...parsed,updatedAt:v.updatedAt};}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return freshSession(p);throw e;} }
export async function saveSession(p:ReviewPackage,input:unknown,stateDir?:string,validate?:(value:ReviewSession,bytes:Buffer,previous:ReviewSession)=>Promise<void>):Promise<ReviewSession> {const value=parseSession(input,p);const bytes=Buffer.from(JSON.stringify(value,null,2)+'\n');const previous=await readSession(p,stateDir);await validate?.(value,bytes,previous);assertSubmittedComments(previous.feedback,value.feedback);await saveCommentCrops(value.feedback,stateDir);const file=sessionFile(p,stateDir);await mkdir(join(file,'..'),{recursive:true,mode:0o700});const tmp=file+'.'+crypto.randomUUID()+'.tmp';await writeFile(tmp,bytes,{mode:0o600});await rename(tmp,file);return value;}
