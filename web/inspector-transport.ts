import {frameAtTime,lastFrame as lastProducerFrame,rigPaneLabel,type transportClock} from '../src/frame-clock.ts';
import type {ReviewManifest} from '../src/manifest.ts';
import type {ReportSeeds} from '../src/report.ts';
import {formatSeconds} from './format-seconds.ts';
import {actionButton,type panelNode} from './view-controls.ts';

export function renderRigTransport({
 input,play,text,time,duration,sourceStart,hasPlayback,
}:{
 input:(id:string)=>HTMLInputElement;play:HTMLButtonElement;text:(id:string,value:string)=>void;
 time:number;duration:number;sourceStart:number|undefined;hasPlayback:boolean;
}):void {
  const end = duration > 0 ? ` / ${duration.toFixed(4)}` : '';
  text('time-label', sourceStart !== undefined ? `Source ${(time + sourceStart).toFixed(4)} ↔ ${time.toFixed(4)}${end} s` : `${time.toFixed(4)}${end} s`);
  input('scrub').max = String(Math.max(duration, .001)); input('scrub').value = String(time); input('scrub').disabled = duration <= 0;
  play.disabled = !hasPlayback || duration <= 0;
}

export function renderRigFrameTransport({
 el,input,text,active,time,hasPlayer,animation,takeDuration,report,
}:{
 el:typeof panelNode;input:(id:string)=>HTMLInputElement;text:(id:string,value:string)=>void;
 active:(ReturnType<typeof transportClock>&{time:number})|null;time:number;hasPlayer:boolean;animation:string;
 takeDuration:number|undefined;report:Pick<ReportSeeds,'clock'|'animation'>|null;
}):void {
  const clock = active?.clock ?? null;
  const last = lastProducerFrame(clock), frame = frameAtTime(clock, active?.time??time);
  text('rig-label', takeDuration !== undefined ? `Take · ${formatSeconds(takeDuration)} s` : rigPaneLabel({ hasPlayer, animation, time, frame }));
  el('frame-controls').hidden = last === null;
  if (!clock) { text('frame-label', report?.clock ? report.animation ? 'Frame unknown · report and current clip do not match' : 'Frame unknown · report animation not supplied' : 'rate unknown'); return; }
  if (last === null) { text('frame-label', 'F? / ? · frame range unknown'); return; }
  text('frame-label', `F${frame === null ? '?' : frame} / ${last}${frame === null ? ' · Out of range' : ''}`);
  text('frame-clock-label', (clock.kind === 'uniform' ? `${clock.fps} fps · frame0 ${formatSeconds(clock.frame0)} s` : `frameTimes · ${clock.frameTimes.length} explicit times`) + (active?.source === 'stage' ? " · this build's report" : ''));
  input('frame-number').max = String(last);
  if (document.activeElement !== input('frame-number')) input('frame-number').value = frame === null ? '' : String(frame);
  input('frame-scrub').max = String(last); input('frame-scrub').hidden = frame === null;
  if (frame !== null) input('frame-scrub').value = String(frame);
  input('frame-scrub').disabled = last === 0;
  el('frame-outside').hidden = frame !== null;
}


export function createRigSound({
 audio,animation,assetUrl,el,input,audioPlaying,message,pause,seek,errorText,
}:{
 audio:()=>ReviewManifest['audio'];animation:()=>string;assetUrl:(path:string)=>string;
 el:typeof panelNode;input:(id:string)=>HTMLInputElement;audioPlaying:Set<HTMLAudioElement>;
 message:(value:string,error?:boolean)=>void;pause:()=>void;seek:(value:number)=>void;errorText:(error:unknown)=>string;
}) {
 async function audition(clipId: string): Promise<void> {
   const clip = audio().clips.find(item => item.id === clipId); if (!clip) return;
   const media = new Audio(assetUrl(clip.path)); media.volume = Number(input('audio-volume').value); audioPlaying.add(media);
   media.onended = () => audioPlaying.delete(media); media.onerror = () => { audioPlaying.delete(media); message(`Could not open audio: ${clip.label ?? clip.id}`, true); };
   try { await media.play(); } catch (error) { audioPlaying.delete(media); message(`Audio playback was refused: ${errorText(error)}`, true); }
 }

 function activeCues() { return audio().cues.filter(cue => !cue.animation || cue.animation === animation()); }
 function renderCues(): void {
   const area = el('cues'); area.replaceChildren();
   for (const cue of activeCues()) {
     const clip = audio().clips.find(item => item.id === cue.clip);
     const row = document.createElement('div'); row.className = 'cue';
     const label = document.createElement('span'); label.textContent = `◇ ${cue.id} · ${cue.time.toFixed(2)} s → ${clip?.label ?? cue.clip}`;
     const jump = actionButton('Go to cue', () => { pause(); seek(cue.time); });
     const play = actionButton('Audition', () => { void audition(cue.clip); }, !clip);
     row.append(label, jump, play); area.append(row);
   }
   if (!activeCues().length) area.textContent = 'No linked sound cues.';
   input('sync-audio').disabled = !audio().clips.length;
 }

 return {audition,activeCues,renderCues};
}

export function rigTransportControls({
 input,select,button,play,text,playing,animation,chooseAnimation,playPreview,pause,seek,seekFrame,audioPlaying,stopAudio,
 syncPlayerLoop,renderIdle,canRepeatIdle,
}:{
 input:(id:string)=>HTMLInputElement;select:(id:string)=>HTMLSelectElement;button:(id:string)=>HTMLButtonElement;
 play:HTMLButtonElement;text:(id:string,value:string)=>void;playing:()=>boolean;animation:()=>string;
 chooseAnimation:(value:string)=>void;playPreview:()=>Promise<void>;pause:()=>void;seek:(value:number)=>void;
 seekFrame:(frame:number)=>void;audioPlaying:Set<HTMLAudioElement>;stopAudio:()=>void;
 syncPlayerLoop:()=>void;renderIdle:()=>void;canRepeatIdle:()=>boolean;
}) {
 function bindAnimation():void {
   select('animation-select').onchange = () => {
     const wasPlaying = playing();
     chooseAnimation(select('animation-select').value);
     if (wasPlaying) void playPreview();
   };
 }
 function bindRepeat():void {
   input('idle-repeat').onchange=()=>{syncPlayerLoop();renderIdle();if(animation()==='idle'&&canRepeatIdle())void playPreview();};
 }
 function bindTime():void {
  input('scrub').oninput = () => { pause(); seek(Number(input('scrub').value)); };
  input('frame-number').onfocus = pause;
  input('frame-number').onkeydown = event => { if (event.key === 'Enter') { event.preventDefault(); const value = input('frame-number').value.trim(); seekFrame(value ? Number(value) : NaN); } };
  button('frame-jump').onclick = () => { const value = input('frame-number').value.trim(); seekFrame(value ? Number(value) : NaN); };
  input('frame-scrub').oninput = () => seekFrame(Number(input('frame-scrub').value));
  play.onclick = () => {
    if (playing()) { pause(); return; }
    void playPreview();
  };
  input('audio-volume').oninput = () => { text('audio-volume-label', `${Math.round(Number(input('audio-volume').value) * 100)}%`); for (const audio of audioPlaying) audio.volume = Number(input('audio-volume').value); };
  input('sync-audio').onchange = () => { if (!input('sync-audio').checked) stopAudio(); };
 }
 return {bindAnimation,bindTime,bindRepeat};
}
