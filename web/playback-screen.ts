import {cameraFromSignature,cameraSignature} from './camera-view.ts';
import {advanceTake,applyTakeStep,takeSample,type TakeStep} from './scene-plates.ts';
import type {DirectionInspection} from '../src/direction-inspection.ts';
import {formatSeconds} from './format-seconds.ts';
import type {RigPlayer} from '@rig-c/play';
import {type SceneCameraFrame} from '@rig-c/play/composed-take';
import {rendererStatus} from './renderer-status.ts';
import {selectedInspector} from './workspace-ui.ts';
import {createRigSound,renderRigTransport,renderRigFrameTransport} from './inspector-blocks.ts';
import {timeAtFrame,transportClock} from '../src/frame-clock.ts';
import {createReadingSeek,createReadingTickPlacement} from './readings-panel.ts';
import {type ClipMove} from './environment-world.ts';
import {advancePlayback,cueDue} from './playback-clock.ts';
import type {RigScreenPorts} from './rig-screen-ports.ts';

type Ports=Pick<RigScreenPorts,
 'paired'|'refreshAnimationInspection'|'input'|'button'|'text'|'el'|'activeScene'|'heldSceneCamera'|
 'message'|'selectedSceneCamera'|'boundSceneCamera'|'leaveRigDifference'|'renderLayout'|'paneFrame'|
 'viewport'|'select'|'fitCamera'|'errorText'|'holdVideoReference'|'renderSequenceFrame'|'audioPlaying'|
 'assetUrl'|'screenDom'|'mayRender'|'time'|'duration'|'sequence'|'previousBuildView'|'player'|'video'|
 'idlePanel'|'physicsPanel'|'readingsPanel'|'readingsJob'|'animation'|'host'|'data'|'stageClock'|
 'stageModelHash'|'clipDuration'|'drawRig'|'drawPlayer'|'rigDifference'|'axisInspection'|'assets'|
 'sceneCameraTrack'|'clipMoved'|'restartSetupPlayer'|'pairTransport'|'referenceGeneration'|
 'hiddenControlPlayback'|'suspendedPreview'|'playing'|'lastFrame'|'playbackCarry'|'seekingControl'|
 'stepEnvironment'|'referenceInput'|'pairData'|'controlWork'>;

/** Drive the single-rig clocks, held physics and transport controls, delegating paired playback to the pair. */
export function bindPlaybackScreen(live:Ports){
 const {
 paired,refreshAnimationInspection,input,button,text,el,activeScene,heldSceneCamera,message,
 selectedSceneCamera,boundSceneCamera,leaveRigDifference,renderLayout,paneFrame,viewport,select,
 fitCamera,errorText,holdVideoReference,renderSequenceFrame,audioPlaying,assetUrl,screenDom,mayRender
 }=live;

let playbackIntent=0,desiredPlay=false;
let heldPhysicsFailed = false;
let idleHeld=false;

function renderTransport(): void {
 if(paired)return;
 refreshAnimationInspection();
 renderRigTransport({input,play:button('play'),text,time:live.time,duration:live.duration,sourceStart:live.sequence&&!live.previousBuildView?.active()?live.sequence.frames[0]!.t:undefined,hasPlayback:!!(live.player||live.video||live.sequence)});
 renderFrameTransport();renderReadingTicks();live.idlePanel?.place(live.duration);live.physicsPanel?.refreshPreview();
}
const placeReadingTicks=createReadingTickPlacement(()=>input('scrub'),()=>live.readingsPanel);
const renderReadingTicks=(force=false)=>placeReadingTicks(live.readingsJob,live.animation,live.duration,force);

function feedbackAnimation(): string | null { return live.player && live.player.current !== live.animation ? null : live.animation || null; }

function renderFrameTransport(): void {
 renderRigFrameTransport({el,input,text,active:activeTransportClock(),time:live.time,hasPlayer:!!live.player,animation:live.player?.current??live.animation,
  takeDuration:live.host?.direction&&live.data.direction?live.data.direction.take.duration:undefined,report:live.data.report});
}

function activeTransportClock() {
  if(activeScene())return null;
  const active = live.player && live.player.current !== live.animation ? '' : live.animation;
  const clock=transportClock({ clock: live.data.report?.clock, animation: live.data.report?.animation, frameClocks: live.data.feedbackCatalog?.frameClocks }, active, !!live.player, live.stageClock, live.stageModelHash);
  return clock?{...clock,time:heldSceneCamera()?.frame.compiledSeconds??live.time}:null;
}
function activeFrameClock() { return activeScene()?null:activeTransportClock()?.clock ?? null; }

function seekFrame(frame: number): void {
  const compiled = timeAtFrame(activeFrameClock(), frame);
  if (compiled === null) { message('Select an integer frame within the explicit clock bounds.', true); renderFrameTransport(); return; }
  const track=selectedSceneCamera();
  const exact=track&&compiled<=track.compiledSeconds?(compiled===track.compiledSeconds?track.authoredSeconds:
   boundSceneCamera()!.sample(track.animation,{basis:'compiled',seconds:compiled})!.authoredSeconds):compiled;
  pause();
  if ((track?compiled>track.compiledSeconds:live.duration>0&&exact>live.duration) || (live.video && live.video.readyState >= 1 && Number.isFinite(live.video.duration) && exact > live.video.duration)) { message(`F${frame} maps to ${exact} s, outside the current reference range. The requested time was not changed.`, true); renderFrameTransport(); return; }
  seek(exact);
  message(`F${frame} · Explicit time ${exact} s${!live.player && !live.video && !live.sequence ? ' (No playback reference · time display only)' : ''}`);
}

function candidateTake(name:string):DirectionInspection['take']|undefined {
 const direction=live.data?.direction;
 return direction?.candidateClip===name?direction.take:undefined;
}

function seekSceneCameraPose(current:RigPlayer,seconds:number):void {
 const track=selectedSceneCamera();
 const take=candidateTake(live.animation);
 if(!track&&!take){current.seek(seconds);return;}
 const terminal=seconds===(track?.authoredSeconds??take?.duration);
 const loop=(track?.loop??take?.loop??false)&&!terminal;
 const compiled=track
  ?boundSceneCamera()!.sample(track.animation,terminal?{endpoint:'terminal'}:{basis:'authored',seconds})!.compiledSeconds
  :terminal?live.clipDuration(live.animation):seconds*current.timeScale;
 if(current.entry(0)?.loop!==loop)current.play(live.animation,{loop});
 current.seek(compiled);
}

function authoredControlSeek():((seconds:number)=>void)|undefined {
 return (selectedSceneCamera()||candidateTake(live.animation))&&live.player?seconds=>live.drawRig(()=>{
  seekSceneCameraPose(live.player!,seconds);
  live.drawPlayer(live.player!);
 },'seek'):undefined;
}

function chooseAnimation(name: string, move: ClipMove = { kind: 'choose' }): void {
  const candidateClip=live.data.direction?.candidateClip;
  if(candidateClip&&name!==candidateClip)return;
  if(live.rigDifference){leaveRigDifference();renderLayout();}
  const wasAuthored=!!selectedSceneCamera();
  const oldFrame=boundSceneCamera()?paneFrame('rig'):null;
  const inspection=oldFrame?cameraSignature(viewport.paneCamera('rig'),oldFrame):null;
  pause(); live.animation = name; live.axisInspection = false; el('angle-panel').hidden = true;
  const runtimeAnimation = live.assets?.animations.find(item => item.name === name);
  live.sceneCameraTrack=runtimeAnimation?boundSceneCamera()?.sample(name,{endpoint:'terminal'})??null:null;
  const track=selectedSceneCamera();
  const take=candidateTake(name);
  live.duration = track?.authoredSeconds??take?.duration??activeScene()?.take.duration??live.clipDuration(name);
  select('animation-select').value = name;
  // #191: the wind restarts before the clip's first frame is drawn, so the paused stage shows the schedule's t=0 world.
  live.time = 0; const scene=activeScene();if(!scene)live.clipMoved(move);
  if (live.player && runtimeAnimation) {
    live.restartSetupPlayer(wasAuthored!==!!track);
    // Camera-free takes step the ordinary player on the authored clock while keeping the compiled loop seam.
    if(candidateClip)live.player!.timeScale=!track&&take?runtimeAnimation.duration/take.duration:1;
    if(wasAuthored!==!!track&&inspection){
     const output=paneFrame('rig');
     if(output)viewport.writeCamera('rig',cameraFromSignature(inspection,output));
    }
    if(scene){live.player.play(name,{loop:canRepeatIdle()});live.player.pause();seek(0,move);}
    else live.drawRig(()=>{live.player!.play(name,{loop:canRepeatIdle()});live.player!.pause();refreshAnimationInspection();live.drawPlayer(live.player!);},'seek');
    if(wasAuthored&&!track)fitCamera();
  }
  else if (live.player && name){text('renderer-state',rendererStatus(null,'failed').label);message(`Animation "${name}" is not present in the rig.`, true);}
  renderTransport(); renderCues();renderIdle();
}

function seek(value: number, move?: ClipMove): void {
 if(live.pairTransport){void live.pairTransport.seekTo(value);return;}
  if(live.rigDifference){leaveRigDifference();renderLayout();}
  live.time = live.duration > 0 ? Math.min(Math.max(0, value), live.duration) : Math.max(0, value);
  live.clipMoved(move ?? { kind: 'seek', to: live.time });
  if (live.player?.current) { try { live.drawRig(()=>{
   const scene=activeScene();
   if(scene){live.player!.seek(takeSample(scene,live.time).sourceTime);live.player!.draw();}
   else{seekSceneCameraPose(live.player!,live.time);live.drawPlayer(live.player!);}
  },'seek'); } catch (error) {text('renderer-state',rendererStatus(null,'failed').label); message(errorText(error), true); } }
  if (live.video && live.video.readyState >= 1 && !live.previousBuildView?.active()) holdVideoReference(live.video, live.referenceGeneration);
  renderSequenceFrame(); renderTransport();
}

function stopAudio(): void { for (const audio of audioPlaying) audio.pause(); audioPlaying.clear(); }
function pause(): void { live.hiddenControlPlayback=false;if(live.pairTransport){void live.pairTransport.pause();return;}++playbackIntent;desiredPlay=false;live.suspendedPreview=false;idleHeld=true; heldPhysicsFailed=false; live.playing = false; live.lastFrame = 0; live.playbackCarry = 0; live.player?.hold(true); live.player?.resume(); live.video?.pause(); stopAudio(); button('play').textContent = '▶'; button('play').setAttribute('aria-label', 'Play'); }

const {audition,activeCues,renderCues}=createRigSound({audio:()=>live.data.manifest.audio,animation:()=>live.animation,assetUrl:path=>assetUrl(path),
 el,input,audioPlaying,message,pause,seek,errorText});

/**
 * The timeline-marker seek: report events and reading ticks (#108) both land here — pause, switch to the marker's
 * animation when the rig has it, refuse a time past the clip, else seek to the exact time.
 */
function seekMarker(clip: string | undefined, exact: number, what: string): boolean {
  pause();
  if (clip && live.player && !live.assets?.animations.some(item => item.name === clip)) { message(`${what} animation "${clip}" is absent from the current rig; no seek was performed.`, true); return false; }
  if (clip && live.assets?.animations.some(item => item.name === clip) && live.animation !== clip) chooseAnimation(clip);
  if (live.duration > 0 && exact > live.duration) { message(`Explicit time ${formatSeconds(exact)} s is outside the current range of ${formatSeconds(live.duration)} s. No substitute time was used.`, true); return false; }
  seek(exact);
  return true;
}
const seekReading=createReadingSeek({pair:()=>live.pairTransport,duration:()=>live.duration,clipDuration:name=>live.clipDuration(name),seekMarker,message,
 hasMessageError:()=>!!screenDom.getElementById('message')?.classList.contains('error')});

/** A callback can owe zero or several fixed steps. Each stepped rig draws once after the batch. */
function drawRigSteps(current:RigPlayer,steps:readonly number[],held:boolean,take?:{direction:NonNullable<ReturnType<typeof activeScene>>;from:number}):void {
 const paired=live.previousBuildView?.active();
 const takeSteps:TakeStep[]|undefined=paired&&take?[]:undefined;
 const track=!take&&!held?selectedSceneCamera():null;
 const advance=(rig:RigPlayer)=>{for(const step of steps)rig.advance(step);};
 live.drawRig(()=>{
  if(take){advanceTake(current,take.direction,take.from,steps,takeSteps);current.draw();}
  else if(track)advanceSceneCameraPose(current,track,steps,live.time===track.authoredSeconds);
  else if(held){advance(current);if(activeScene())current.draw();else live.drawPlayer(current);}
  else{advance(current);current.draw();}
 },paired?view=>view.step(takeSteps?rig=>{
  for(const {kind,seconds} of takeSteps)applyTakeStep(rig,kind,seconds);
 }:track?rig=>advanceSceneCameraPose(rig,track,steps,false):advance,held,take||track?1:current.timeScale):undefined);
}

/** Advance compiled deltas continuously through repeats, using the authored transport's fixed steps. */
function advanceSceneCameraPose(current:RigPlayer,track:SceneCameraFrame,steps:readonly number[],terminal:boolean):void {
 const original=current.timeScale;
 current.timeScale=1;
 try {
  const ratio=track.compiledSeconds/track.authoredSeconds;
  for(const step of steps)current.advance(step*ratio);
  if(terminal&&!track.loop&&current.time<track.compiledSeconds)
   current.advance(track.compiledSeconds-current.time);
 }finally{current.timeScale=original;}
}

/** Animate steps held physics under the standing environment; wind time and queued jolts stay frozen. */
function tickHeldPhysics(now:number):void {
 const elapsed=live.lastFrame?Math.min((now-live.lastFrame)/1000,.1):0;live.lastFrame=now;
 if(heldPhysicsFailed||!live.player?.current||document.hidden||selectedInspector(screenDom)!=='playback'||live.seekingControl){live.playbackCarry=0;return;}
 const next=advancePlayback({time:live.time,duration:live.duration,carry:live.playbackCarry,elapsed,repeat:false,held:true});
 live.playbackCarry=next.carry;
 if(!next.steps.length)return;
 try{
  live.player.hold(true);live.player.resume();
  drawRigSteps(live.player,next.steps,true);
 }catch(error){heldPhysicsFailed=true;live.player.pause();live.playbackCarry=0;message(errorText(error),true);}
}

function tickPlaying(now: number,useReference=true): void {
  const dt = live.lastFrame ? Math.min((now - live.lastFrame) / 1000, .1) : 0;
  // #346: fixed PLAYBACK_STEP steps from wall-clock time; a repeating clip wraps here with no seek, so physics carries across the loop.
  const previous = live.time, next = advancePlayback({ time:live.time, duration:live.duration, carry: live.playbackCarry, elapsed: dt, repeat: canRepeatIdle() && !idleHeld });
  live.playbackCarry = next.carry; live.time = next.time;
  const stepped = next.steps.reduce((sum, step) => sum + step, 0);
  // The wrap does what the replaced seek(0) did besides the player: restart the wind clock and re-hold the reference at the wrapped time.
  if (next.wrapped) { stopAudio(); live.clipMoved({ kind: 'replay' }); if (live.video && useReference) { if (live.video.readyState >= 1) holdVideoReference(live.video, live.referenceGeneration); void live.video.play().catch(error => { pause(); message(errorText(error), true); }); } }
  if (live.player && live.player.current && next.steps.length) {
   try {
    const direction=activeScene();live.stepEnvironment(stepped);
    drawRigSteps(live.player,next.steps,false,direction?{direction,from:previous}:undefined);
   } catch (error) { pause(); message(errorText(error), true); }
  }
  if (useReference && live.video && live.video.readyState >= 1 && live.time > live.video.duration) { if (live.referenceInput.state !== 'out-of-domain') holdVideoReference(live.video, live.referenceGeneration); } else if (useReference && live.video && live.referenceInput.state === 'loaded' && Math.abs(live.video.currentTime - live.time) > .15) live.video.currentTime = live.time;
  if (input('sync-audio').checked) for (const cue of activeCues()) if (cueDue(cue.time, previous, next, live.duration)) void audition(cue.clip);
  renderSequenceFrame(); renderTransport(); if (next.ended) pause(); live.lastFrame = now;
}

// Halve extreme endpoints before adding or subtracting. Keep small ranges at full precision.
function axisRange(axis:{min:number;max:number}) {
  const divisor = Math.max(Math.abs(axis.min), Math.abs(axis.max)) > Number.MAX_VALUE / 2 ? 2 : 1;
  const min = axis.min / divisor, max = axis.max / divisor;
  return {min, span:max - min, midpoint:(min + max) / (2 / divisor), divisor};
}

function chooseAxis(): void {
  const axis = live.data.manifest.axes.find(item => item.id === select('axis-select').value);
  const clip = live.assets?.animations.find(item => item.name === axis?.animation); if (!axis || !clip || !live.player) return;
  pause(); chooseAnimation(clip.name); live.axisInspection = true; syncPlayerLoop(); el('angle-panel').hidden = false;
  const slider = input('axis-value'), {span, midpoint, divisor} = axisRange(axis);
  slider.min = String(axis.min); slider.max = String(axis.max);
  slider.step = String(Math.max(Number.MIN_VALUE, span / (200 / divisor)));
  slider.value = String(midpoint); text('axis-label', axis.label); applyAxis();
}

function applyAxis(): void {
  const axis = live.data.manifest.axes.find(item => item.id === select('axis-select').value);
  if (!axis || !live.player) return;
  const value = Number(input('axis-value').value), {min, span, divisor} = axisRange(axis);
  text('axis-value-label', value.toFixed(3)); seek((value / divisor - min) / span * live.duration);
}

/**
 * #346: the player loops exactly when Animate repeats, so a repeating clip wraps inside the track and its physics
 * carries across the seam. Changing the mode reopens the track at the current time, as a seek does.
 */
function syncPlayerLoop():void {
 const want=canRepeatIdle();
 if(selectedSceneCamera()||candidateTake(live.animation))return; // A terminal seek may hold a looping take on a non-looping entry until Play seeks to zero.
 if(!live.player?.current||live.player.composed||live.player.entry(0)?.loop===want)return;
 try{live.drawRig(()=>{live.player!.play(live.animation,{loop:want});if(!live.playing)live.player!.pause();live.player!.seek(activeScene()?takeSample(activeScene()!,live.time).sourceTime:live.time);live.player!.draw();},'seek');}
 catch(error){message(errorText(error),true);}
}
function canRepeatIdle():boolean{if(paired)return live.pairData?.animation==='idle'&&!!live.pairTransport?.end&&input('idle-repeat').checked;const track=selectedSceneCamera();if(track)return track.loop;const direction=activeScene();if(direction)return direction.take.loop;if(live.data?.direction?.candidateClip===live.animation)return live.data.direction.take.loop;return !!live.player&&!!live.assets?.animations.some(clip=>clip.name===live.animation)&&!live.axisInspection&&input('idle-repeat').checked&&live.duration>0;}
function renderIdle():void {text('idle-state',canRepeatIdle()?live.animation&&live.animation!=='idle'?`${live.data.manifest?.animations?.find(a=>a.id===live.animation)?.label??live.animation} · repeating`:'Actual idle · repeat enabled':live.animation==='idle'?'Idle repeat paused':'Non-idle inspection · no automatic playback');}
async function playPreview():Promise<void> {
 if(live.pairTransport){if(mayRender()&&(!document.hidden||live.controlWork))await live.pairTransport.play().catch(error=>message(errorText(error),true));return;}
 if(!mayRender()||document.hidden&&!live.controlWork||(!live.player&&!live.video&&!live.sequence)||live.duration<=0)return;
 const intent=++playbackIntent;desiredPlay=true;idleHeld=false;syncPlayerLoop();if(live.time>=live.duration)seek(0,{kind:'replay'});
 if(live.video&&live.referenceInput.state==='loaded'&&!live.previousBuildView?.active()){try{await live.video.play();}catch(error){pause();message(`Playback is paused: ${errorText(error)}. Use Play to retry.`,true);return;}}
 if(!mayRender()||intent!==playbackIntent||!desiredPlay){if(!desiredPlay)live.video?.pause();return;}live.playing=true;live.lastFrame=0;live.player?.hold(false);live.player?.resume();button('play').textContent='Ⅱ';button('play').setAttribute('aria-label','Pause');
}

 return {
 renderTransport,renderReadingTicks,feedbackAnimation,activeFrameClock,seekFrame,seekSceneCameraPose,
 authoredControlSeek,chooseAnimation,seek,stopAudio,pause,renderCues,seekMarker,seekReading,
 tickHeldPhysics,tickPlaying,chooseAxis,applyAxis,syncPlayerLoop,canRepeatIdle,renderIdle,playPreview
 };
}
