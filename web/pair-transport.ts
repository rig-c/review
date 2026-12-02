import type {RigPlayer} from '@rig-c/play';
import type {CompareResponse} from '../src/compare.ts';
import {clockForAnimation,lastFrame,timeAtFrame} from '../src/frame-clock.ts';
import {commonDomain,compareSeekStep,feedbackTrace,inspectionFrame,requireCommonTime,type InspectionPlayer,type CompareDomain,type CompareTrace,type ReferenceSample} from '../src/compare-playhead.ts';
import {pairEligibility,type InputState,type PairDomain} from '../src/comparison-eligibility.ts';
import {ComparePresentation,type PresentationState} from '../src/compare-presentation.ts';
import {nextReferenceInterval,ReferenceSelectionUnavailable,inspectionReferenceFrame,lastSupportedReferenceFrame,producerFrameAssociations,referenceFrameAtTime,referenceSeekPosition,type ReferenceFrameIndex,type VideoInfo,type VideoFrame} from '../src/reference-frames.ts';
import {requestDecodedReferenceTime} from './playback-clock.ts';
import {RendererBadge} from './renderer-status.ts';
import {formatSeconds} from './format-seconds.ts';
import type {InstanceAccess} from './instance-access.ts';

export type PairSide='a'|'b';
type Side=PairSide;
type SeekMode='present'|'settle'|'seek';
type PairInputs={a:InputState;b:InputState;reference:InputState;domain:PairDomain};
type PairTransportHost={
 data:CompareResponse;access:InstanceAccess;video:HTMLVideoElement;signal:AbortSignal;active?:()=>boolean;visible?:()=>boolean;url?:URL;
 el:<T extends HTMLElement=HTMLElement>(id:string)=>T;
 input:(id:string)=>HTMLInputElement;select:(id:string)=>HTMLSelectElement;button:(id:string)=>HTMLButtonElement;
 api:<T>(path:string)=>Promise<T>;
 text:(id:string,value:string)=>void;message:(value:string,error?:boolean)=>void;
 beginInspectionStatus?:()=>((value:string)=>void);
 players:Partial<Record<Side,RigPlayer>>;
 player:(side:Side,mode:SeekMode)=>InspectionPlayer;
 seekMode:(time:number,continuing:boolean)=>Exclude<SeekMode,'present'>;
 repeat:()=>boolean;presented:()=>void;redraw:(fresh:boolean)=>void;
 labels:(trace:CompareTrace|null)=>void;clear:()=>void;
};

/** The ordered pair is driven by decoded Reference time, with the single screen owning cameras and tools. */
export function bindPairTransport(host:PairTransportHost) {
 const {data,access,video,el,input,select,button,api,text,message,players}=host;
 const describe=(value:unknown)=>value instanceof Error?value.message:String(value);
 const inspectionPlayer=host.player;
 let domain:CompareDomain|null=null,trace:CompareTrace|null=null,lastPresented:ReferenceSample|null=null;
 let ready=false,seeking=false,disposed=false,idleHeld=true,loopRestarting=false,suspendedPreview=false;
 const active=()=>!disposed&&(host.active?.()??true);
 let resumeAt:number|null=null;
 let seekAbort:AbortController|null=null,videoCallback:number|null=null,fallbackCallback:number|null=null,latestSeek=0;
 let referenceFrames:VideoInfo|null=null,requestedProducer:{side:Side;frame:number;time:number}|null=null,endStopReason:string|null=null;
 let frameIndexReady:Promise<void>|undefined;
 const presentation=new ComparePresentation(),rendererBadges={a:new RendererBadge(),b:new RendererBadge()};
 const associations:Record<Side,Map<number,number|null>>={a:new Map(),b:new Map()};
 let pairInputs:PairInputs={a:{state:'pending'},b:{state:'pending'},reference:{state:'pending'},domain:null};
 const traceRows:CompareTrace[]=[];
function currentFrame(side: Side): number | null {
  const player = players[side];
  const clock = clockForAnimation(data[side].report?.clock, data[side].report?.animation, player?.current ?? '', !!player);
  return inspectionFrame(clock, feedbackTrace(ready, seeking || video.seeking, trace));
}

function currentReviewFrame(side:Side):number|null {
 if(!referenceFrames||!trace)return null;
 const frame=referenceFrameAtTime(referenceFrames,trace.reference);return frame?associations[side].get(frame.index)??null:null;
}
function frameControls():void {
 const exact=!!referenceFrames&&typeof video.requestVideoFrameCallback==='function';
 for(const side of ['a','b'] as const){const option=select('frame-basis').querySelector<HTMLOptionElement>(`option[value="${side}"]`);if(option)option.disabled=!associations[side].size;}
 const side=select('frame-basis').value as Side,clock=data[side]?.report?.clock;
 input('frame-input').max=String(lastFrame(clock)??0);input('frame-input').disabled=!exact||!clock||!ready||seeking;button('frame-seek').disabled=!exact||!clock||!ready||seeking;
}

function renderTrace(value: CompareTrace): void {
  trace = value; traceRows.push({ ...value }); if (traceRows.length > 12) traceRows.shift();
  host.labels(value);
  text('time', `${value.reference.toFixed(4)} / ${domain!.end.toFixed(4)} s`);
  if (document.activeElement !== input('scrub')) input('scrub').value = String(value.reference);
  if (document.activeElement !== input('time-input')) input('time-input').value = value.reference.toFixed(6);
  text('clock-source', value.source === 'video-frame' ? 'requestVideoFrameCallback · Actual mediaTime' : 'currentTime fallback');
  text('trace', JSON.stringify({ seekStep: compareSeekStep, referenceClock: value.source, frames: { a: currentFrame('a'), b: currentFrame('b') }, reviewFrames:{a:currentReviewFrame('a'),b:currentReviewFrame('b')}, requestedProducer,endStopReason, decodedIndex:referenceFrames?referenceFrameAtTime(referenceFrames,value.reference)?.index??null:null, recent: traceRows }, null, 2));
  frameControls();host.presented();
}

function invalidateTrace(reason: string): void {
  for(const side of ['a','b'] as const)text(`${side}-renderer`,rendererBadges[side].pending().label);
  trace = null;
  host.labels(null);
  text('time', '— / — s'); text('clock-source', reason);
  text('trace', JSON.stringify({ status: reason, current: null, previous: traceRows }, null, 2));
}

function stop(): void { video.pause(); players.a?.pause(); players.b?.pause(); button('play').textContent = loopRestarting&&!idleHeld?'Ⅱ':'▶'; button('play').setAttribute('aria-label',loopRestarting&&!idleHeld?'Cancel idle restart and pause comparison':'Play reference video and both rigs'); }
function failPair(error: unknown): void { stop(); ready = false; invalidateTrace('Comparison stopped · no valid synchronized time');host.clear();for(const side of ['a','b'] as const)text(`${side}-renderer`,rendererBadges[side].failed().label); button('play').disabled = true; input('scrub').disabled = true; button('seek').disabled = true; input('time-input').disabled=true;button('frame-seek').disabled=true; message(`Comparison stopped: ${describe(error)}`, true); }

function renderPresentation(state:PresentationState):void {
 for(const side of ['a','b'] as const){const value=rendererBadges[side].observe(state.status,players[side]?.renderer??null);text(`${side}-renderer`,value.label);}
 if(state.status==='drawn')host.redraw(true);else if(state.status==='failed')host.clear();
 const target=state.target?.time,last=state.lastDrawn;
 if(target!==undefined){text('time',`${target.toFixed(4)} / ${domain!.end.toFixed(4)} s`);input('scrub').value=String(target);}
 const delta=target===undefined||!last?null:Math.max(Math.abs(last.a-target),Math.abs(last.b-target))*24;
 const visible=last?`${last.reference.toFixed(6)} s`:'unknown';
 text('sync-status',`${state.status==='held'?'Held':state.status==='drawn'?(state.lastLatenessMs>0?'Drawn late':'Drawn'):'Unknown'} pose ${visible} · Δ ${delta===null?'—':delta.toFixed(2)} (1/24 s units) · dropped ${state.dropped} · deadline misses ${state.deadlineMisses}/${state.deadlineKnownCallbacks} known next-reference estimates (${state.deadlineUnknownCallbacks} unknown) · replay ${state.lastPoseMs.toFixed(1)} ms · lateness ${state.deadlineKind==='unknown'?'unknown':state.lastLatenessMs.toFixed(1)+' ms'} (next-reference estimate; CPU submission)`);
 el('sync-status').classList.toggle('error',state.status==='held'||state.lastLatenessMs>0||state.status==='failed');
 if(!state.inspection){
  trace=null;
  host.labels(last);
  text('clock-source','Feedback requires a pair submitted before the known next-reference estimate or paused inspection.');
 }
 text('sync-warning',state.deadlineKind==='unknown'?'Next-reference timing unknown: an adjacent decoded timestamp and positive playback rate are required. Playback continues; pause for exact inspection.':state.lastLatenessMs>0?'The pair finished CPU draw submission after the estimated next reference display boundary. Pause for exact inspection.':'');
 text('trace',JSON.stringify({presentation:state,playerTimes:{a:players.a?.time??null,b:players.b?.time??null},rawFloorFrames:{a:currentFrame('a'),b:currentFrame('b')},reviewFrames:{a:currentReviewFrame('a'),b:currentReviewFrame('b')},requestedProducer,endStopReason,renderers:{a:rendererBadges.a.snapshot(),b:rendererBadges.b.snapshot()},decodedIndex:referenceFrames&&target!==undefined?referenceFrameAtTime(referenceFrames,target)?.index??null:null},null,2));
 frameControls();
}
function acceptReference(sample: ReferenceSample,deadline:number|null=null,presentedFrames:number|null=null): void {
 if(!active()||!ready||idleHeld||seeking||video.seeking||!domain||!players.a||!players.b)return;
 if(sample.time>domain.end){stopAtSupportedEnd();return;}
 if(trace?.reference===sample.time&&trace.source===sample.source)return;
 try{const state=presentation.present(sample,deadline,presentedFrames,inspectionPlayer('a','present'),inspectionPlayer('b','present'),domain,()=>performance.now(),nextReferenceInterval(referenceFrames,sample.time,video.playbackRate));if(state.inspection)renderTrace(state.inspection);renderPresentation(state);}catch(error){failPair(error);renderPresentation(presentation.snapshot());}
}

function stopAtSupportedEnd():void {
 if(!active())return;
 if(host.repeat()&&!idleHeld&&!document.hidden){void restartIdle();return;}
 stop();requestedProducer=null;
 if(!domain)return;
 const selected=referenceFrames&&typeof video.requestVideoFrameCallback==='function'?lastSupportedReferenceFrame(referenceFrames,domain):null;
 if(selected){const reason=`Playback stopped at the last supported decoded reference frame: ${selected.time.toFixed(6)} s (shared clip end ${domain.end.toFixed(6)} s).`;void seekTo(selected.time,null,reason);}
 else{endStopReason='Playback stopped outside the shared clip domain. Exact reference selection is unavailable; choose a supported time to inspect again.';invalidateTrace(endStopReason);text('sync-warning',endStopReason);message(endStopReason);frameControls();}
}

function observeVideoFrames(): void {
 if(!active()||videoCallback!==null||fallbackCallback!==null)return;
  if (typeof video.requestVideoFrameCallback === 'function') {
    const next = () => { videoCallback = video.requestVideoFrameCallback((_now, metadata) => {
      videoCallback=null;if(!active())return;
      lastPresented = { time: metadata.mediaTime, source: 'video-frame' };
      acceptReference(lastPresented,metadata.expectedDisplayTime,metadata.presentedFrames); if(active())next();
    }); }; next();
  } else {
    // This is a media-clock sampler, not an elapsed-time animation loop. The
    // only time sent to either player is the reference element's currentTime.
    const next = () => {fallbackCallback=null;if(!active())return;acceptReference({ time: video.currentTime, source: 'current-time' });if(active())fallbackCallback=requestAnimationFrame(next);};next();
  }
}

/** On supported browsers a seek waits for BOTH seeked and the decoded frame. */
function seekReferenceFrame(target: number, signal: AbortSignal,selected:VideoFrame|null): Promise<ReferenceSample> {
  video.pause();
  const seekPosition=selected?referenceSeekPosition(referenceFrames!,selected):target;
  if(!video.seeking&&lastPresented&&(selected?referenceFrameAtTime(referenceFrames!,lastPresented.time)?.index===selected.index:video.currentTime===target))return Promise.resolve({...lastPresented});
  return new Promise((resolve, reject) => {
    let seeked = false, presented: ReferenceSample | null = null, cancelFrame: (() => void) | undefined;
    const hasFrames = typeof video.requestVideoFrameCallback === 'function';
    const timer = setTimeout(() => settleDecodedReferenceSeek(new Error('Timed out waiting for reference video seek / decoded-frame response.')), 10000);
    const releaseReferenceSeekListeners = () => { clearTimeout(timer); video.removeEventListener('seeked', onSeeked); video.removeEventListener('error', onError); signal.removeEventListener('abort', onAbort); cancelFrame?.(); };
    const settleDecodedReferenceSeek = (error?: Error) => { if (error) { releaseReferenceSeekListeners(); reject(error); } else if (seeked && presented) { releaseReferenceSeekListeners(); resolve(presented); } };
    const onSeeked = () => { seeked = true; if (!hasFrames) presented = { time: video.currentTime, source: 'current-time' }; settleDecodedReferenceSeek(); };
    const onError = () => settleDecodedReferenceSeek(new Error('Reference video seek failed'));
    const onAbort = () => settleDecodedReferenceSeek(new DOMException('Newer reference seek requested', 'AbortError'));
    if (signal.aborted) { settleDecodedReferenceSeek(new DOMException('Reference seek aborted', 'AbortError')); return; }
    signal.addEventListener('abort', onAbort, { once: true }); video.addEventListener('seeked', onSeeked); video.addEventListener('error', onError, { once: true });
    try {
      // Registered while paused before changing currentTime, so a fast seek
      // cannot present its new frame before this callback is installed.
      if (hasFrames) cancelFrame = requestDecodedReferenceTime(video, time => {
        const actual = selected ? referenceFrameAtTime(referenceFrames!, time) : null;
        if (selected && actual?.index !== selected.index) {
          settleDecodedReferenceSeek(new ReferenceSelectionUnavailable('REFERENCE_FRAME_MISMATCH: decoded frame does not match selected reference PTS; choose another supported time to inspect'));
          return;
        }
        presented = { time, source: 'video-frame' };
        settleDecodedReferenceSeek();
      });
      video.currentTime = seekPosition;
      if (!video.seeking) { seeked = true; if (!hasFrames) presented = { time: video.currentTime, source: 'current-time' }; settleDecodedReferenceSeek(); }
    } catch (error) { settleDecodedReferenceSeek(new Error(describe(error))); }
  });
}

async function seekTo(target: number,producer:{side:Side;frame:number;time:number}|null=null,endReason:string|null=null,continuing=false,legacyBookmark?:AbortSignal): Promise<void> {
  if (!active() || !domain || !players.a || !players.b || !ready) return;
  if(legacyBookmark){await frameIndexReady;if(legacyBookmark.aborted||!active())return;}
  if(!continuing)idleHeld=true;
  let selected:VideoFrame|null=null;
  try { requireCommonTime(target, domain);if(!legacyBookmark&&referenceFrames&&typeof video.requestVideoFrameCallback==='function')selected=inspectionReferenceFrame(referenceFrames,target,domain); } catch (error) { message(describe(error), true); return; }
  resumeAt=null;
  const reportInspection=host.beginInspectionStatus?.()??message;
  stop(); seekAbort?.abort(); seekAbort = new AbortController(); const signal = seekAbort.signal, generation = ++latestSeek; seeking = true; invalidateTrace('Synchronizing reference video and both rigs');
  try {
    const sample=await seekReferenceFrame(target,signal,selected);
    if(!active()||signal.aborted||generation!==latestSeek)throw new DOMException('Reference seek superseded','AbortError');
    if(legacyBookmark?.aborted)return;
    if(sample.time<domain.start||sample.time>domain.end)throw new ReferenceSelectionUnavailable('the presented reference timestamp is outside the shared clip domain; choose a supported time');
    const seekMode=host.seekMode(sample.time,continuing);
    const inspected=presentation.inspect(sample,inspectionPlayer('a',seekMode),inspectionPlayer('b',seekMode),domain,()=>performance.now());
    const value=inspected.inspection!;
    if (generation !== latestSeek || signal.aborted) return;
    requestedProducer=producer;endStopReason=endReason;seeking = false; lastPresented = { time: value.reference, source: value.source }; renderTrace(value);renderPresentation(inspected);
    // Old bookmarks store a media cursor. Restore it only inside the frame the decoder actually presented.
    if(legacyBookmark&&referenceFrames&&sample.source==='video-frame'&&video.currentTime===target){
     const shown=referenceFrameAtTime(referenceFrames,sample.time);
     if(shown&&shown.time<=target&&target<(referenceFrames.frames[shown.index+1]?.time??referenceFrames.duration))input('scrub').value=String(target);
    }
    if(endReason!==null)message(endReason);
    else reportInspection('Inspecting both rigs at the actual reference video time.');
  } catch (error) { if (!signal.aborted && generation === latestSeek){if(error instanceof ReferenceSelectionUnavailable){stop();invalidateTrace(describe(error));message(describe(error),true);}else failPair(error);} }
  finally { if (generation === latestSeek) { seeking = false; frameControls(); } }
}

async function loadFrameIndex():Promise<void>{
 try{
  const value=await api<ReferenceFrameIndex>('/api/compare/reference-frames');
  if(disposed)return;
  if(!value.available){text('frame-index-status',value.reason);return;}
  if(value.sourceHash!==data.sourceHash||value.referenceSha256!==data.reference.sha256)throw new Error('Reference frame index identity differs');
  referenceFrames=value.video;
  for(const side of ['a','b'] as const){const clock=clockForAnimation(data[side].report?.clock,data[side].report?.animation,data.animation,true);associations[side]=producerFrameAssociations(clock,referenceFrames);}
  select('frame-basis').value=associations.b.size?'b':'a';
  text('frame-index-status',typeof video.requestVideoFrameCallback==='function'?'Exact selection: nearest real reference PTS; review frame = unique explicit sample association.':'Exact frame selection unavailable: requestVideoFrameCallback required; seconds playback remains available.');
 }catch(error){if(disposed)return;referenceFrames=null;text('frame-index-status',`Exact frame selection unavailable: ${describe(error)}`);}
 frameControls();
}
function loadReference(): Promise<number> {
  const base=host.url??new URL(location.href);
  if (data.reference.url !== '/compare-reference') throw new Error('Reference must be the server-bound local compare video'); const url = new URL(access.route(data.reference.url), base); if (url.origin !== base.origin || url.pathname !== access.route('/compare-reference') || url.search || url.hash) throw new Error('Reference must be the server-bound local compare video');
  observeVideoFrames();
  return new Promise((resolve, reject) => {
    const listeners=new AbortController();
    const finish=(error?:Error)=>{clearTimeout(timer);listeners.abort();host.signal.removeEventListener('abort',aborted);if(error)reject(error);else{el('reference-empty').hidden=true;resolve(video.duration);}};
    const aborted=()=>finish(new DOMException('Reference seek aborted','AbortError'));
    const timer=setTimeout(()=>finish(new Error('Could not read reference video metadata / first frame.')),15000);
    if(host.signal.aborted){aborted();return;}
    host.signal.addEventListener('abort',aborted,{once:true});
    video.addEventListener('loadeddata',()=>finish(!Number.isFinite(video.duration)||video.duration<0?new Error('Reference video duration must be finite.'):undefined),{signal:listeners.signal});
    video.addEventListener('error',()=>finish(new Error('Reference video load failed')),{signal:listeners.signal});video.src=url.href;video.load();
  });
}

async function playComparison(signal?:AbortSignal):Promise<void> {
 if(!active())return;
 if(!ready||seeking||!domain||domain.end<=0)throw new Error('Comparison playback is unavailable');
 if(resumeAt!==null){const at=resumeAt;resumeAt=null;await seekTo(at);if(!active())return;}
 observeVideoFrames();
 idleHeld=false;if(trace&&trace.reference>=domain.end){await seekTo(0,null,null,true);if(!active())return;if(!trace||signal?.aborted)throw new Error('CONTROL_REFERENCE_UNAVAILABLE');}
 const generation=latestSeek;requestedProducer=null;endStopReason=null;
 try{await video.play();if(!active()||signal?.aborted||generation!==latestSeek||idleHeld){if(idleHeld||!active())stop();return;}button('play').textContent='Ⅱ';button('play').setAttribute('aria-label','Pause comparison');}catch(error){if(!active()||generation!==latestSeek||idleHeld)return;stop();idleHeld=true;throw new Error(`Playback is paused: ${describe(error)}. Use Play to retry.`);}
}
async function cancelPendingPlayback(restore=true):Promise<void> {
 const previous=presentation.snapshot().lastDrawn?.reference??trace?.reference??null;
 idleHeld=true;++latestSeek;seekAbort?.abort();seeking=false;requestedProducer=null;stop();
 if(restore)invalidateTrace('Idle restart cancelled · restoring paused inspection');
 frameControls();
 // Recover the last actual drawn inspection via a NEW generation. The aborted
 // restart can no longer commit or resume after this explicit manual hold.
 if(restore&&previous!==null&&ready&&!disposed)await seekTo(previous);
}
async function restartIdle():Promise<void> {
 if(loopRestarting)return;loopRestarting=true;stop();
 try{await seekTo(0,null,null,true);if(!idleHeld&&host.repeat()&&!disposed&&!document.hidden&&trace)await playComparison();}
 catch(error){idleHeld=true;if(active())message(describe(error),true);}finally{loopRestarting=false;}
}

 async function hold(settle=false):Promise<void> {
  const at=lastPresented?.time??trace?.reference,wasPlaying=!video.paused;
  if(loopRestarting||seeking&&!idleHeld){await cancelPendingPlayback(settle);return;}
  idleHeld=true;stop();
  if(settle&&wasPlaying&&at!==undefined){await seekTo(at);if(!trace)throw new Error('CONTROL_REFERENCE_UNAVAILABLE');}
 }
 function initialize(settled:readonly [PromiseSettledResult<number>,PromiseSettledResult<number>,PromiseSettledResult<number>]):void {
  const outcome=(value:PromiseSettledResult<number>):InputState=>value.status==='fulfilled'?{state:'loaded'}:{state:'failed',reason:describe(value.reason)};
  pairInputs={reference:outcome(settled[0]),a:outcome(settled[1]),b:outcome(settled[2]),domain:null};
  if(settled[0].status==='fulfilled'&&settled[1].status==='fulfilled'&&settled[2].status==='fulfilled'){
   try{domain=commonDomain(settled[0].value,settled[1].value,settled[2].value);pairInputs.domain={end:domain.end};}
   catch(error){pairInputs.domain={refused:describe(error)};}
  }
  if(!domain){invalidateTrace('Comparison unavailable · no synchronized pair');return;}
  ready=true;input('scrub').max=String(domain.end);input('time-input').max=String(domain.end);
  text('domain',`Shared range 0–${formatSeconds(domain.end)} s · Neither side is independently clamped or looped`);
  input('scrub').disabled=false;input('time-input').disabled=false;button('seek').disabled=false;button('play').disabled=domain.end===0;
  frameIndexReady=loadFrameIndex();
 }
 function reportError(error:unknown):void {if(active())message(describe(error),true);}
 select('frame-basis').onchange=frameControls;
 button('frame-seek').onclick=()=>{
  const side=select('frame-basis').value as Side,raw=input('frame-input').value.trim(),frame=Number(raw);
  if(side!=='a'&&side!=='b')return;
  const clock=clockForAnimation(data[side].report?.clock,data[side].report?.animation,players[side]?.current??'',true),time=timeAtFrame(clock,frame);
  if(!raw||time===null){message('Choose an integer frame inside the explicit producer clock.',true);return;}
  void seekTo(time,{side,frame,time});
 };
 button('play').onclick=()=>{
  if(!video.paused||loopRestarting||seeking&&!idleHeld)void hold(true).catch(reportError);
  else void playComparison().catch(reportError);
 };
 input('scrub').step='0.0001';
 input('scrub').oninput=()=>{void seekTo(Number(input('scrub').value));};
 input('time-input').onkeydown=event=>{if(event.key==='Enter'){event.preventDefault();button('seek').click();}};
 button('seek').onclick=()=>{
  const value=input('time-input').value.trim();
  if(!value){message('Enter a time in seconds.',true);return;}
  void seekTo(Number(value));
 };
 const restoreAudio=()=>{video.muted=!input('reference-audio').checked;};
 input('reference-audio').onchange=restoreAudio;
 video.addEventListener('ended',stopAtSupportedEnd,{signal:host.signal});
 document.addEventListener('visibilitychange',()=>{
  if(!active()||host.visible?.()===false)return;
  if(document.hidden){suspendedPreview=!video.paused;stop();}
  else if(suspendedPreview&&!idleHeld){suspendedPreview=false;void playComparison().catch(reportError);}
 },{signal:host.signal});
 function stopObserving():void {
  if(videoCallback!==null)video.cancelVideoFrameCallback(videoCallback);
  if(fallbackCallback!==null)cancelAnimationFrame(fallbackCallback);
  videoCallback=fallbackCallback=null;
 }
 function suspend():void {
  resumeAt=seeking||loopRestarting||!video.paused?presentation.snapshot().lastDrawn?.reference??trace?.reference??null:null;
  suspendedPreview=false;idleHeld=true;++latestSeek;seekAbort?.abort();seeking=false;
  stop();stopObserving();frameControls();
 }
 async function resume():Promise<void> {
  if(video.hasAttribute('src'))observeVideoFrames();
  const at=resumeAt;resumeAt=null;
  if(at!==null)await seekTo(at);
 }
 host.signal.addEventListener('abort',()=>{
  disposed=true;seekAbort?.abort();stop();stopObserving();
 },{once:true});
 return {loadReference,initialize,seekTo,play:playComparison,pause:hold,suspend,resume,restoreAudio,frameControls,
  get ready(){return ready;},get seeking(){return seeking||video.seeking;},get playing(){return !video.paused;},
  get trace(){return trace;},get time(){return trace?.reference??presentation.snapshot().lastDrawn?.reference??null;},
  get end(){return domain?.end??null;},get eligibility(){return pairEligibility(pairInputs);},
  get feedbackTrace(){return feedbackTrace(ready,seeking||video.seeking,trace);},
  frame:(side:Side)=>currentReviewFrame(side)??currentFrame(side),
  decodedFrame:()=>referenceFrames&&trace?referenceFrameAtTime(referenceFrames,trace.reference)?.index??null:null,
  requireTime:(seconds:number)=>{if(!domain)throw new Error('CONTROL_TIME_UNAVAILABLE');requireCommonTime(seconds,domain);},
  fail:failPair};
}
