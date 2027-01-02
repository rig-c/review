/**
 * The Environment block's "Use for readings" (issue #112), the controls as the exported
 * `rigc-environment/1` schedule for a clip, its bytes and their hash, the feedback context that carries them, and the
 * "Check under this world" rows (each readout bar under the default world beside the same bar under this one).
 */
import { scheduleSummary, scheduleText, sha256Hex, SCHEDULE_CONTEXT_SCHEMA, windSchedule, ScheduleError, type EnvironmentSchedule, type ScheduleContext, type WindScheduleExport } from '../src/environment-schedule.ts';
import {setSourceText} from './i18n.ts';
import { dueJolts, environmentFor, windReadout, RUNTIME_START_READOUT, joltPacket, type JoltStep, type WindModel, type WindSnapshot, type WindState } from '../src/environment.ts';
import type { RigPlayer } from '@rig-c/play';
import type { CheckSummary } from '../src/applied-context.ts';
import { barLine, beforeLine, READOUT_BARS, type InspectedCheckView } from '../src/physics-tuning.ts';
import { jsonPost, refusalBodyText, type BaselineView, type ScopedJobUiSink } from './rebuild-client.ts';

/** The world an Apply's reload resumes: wind (clock and active pulse), pending jolts, whether the controls are engaged, gravity. */
export interface StageWorld { wind: WindState; jolts: JoltStep[]; applied: boolean; gravity: number }

export function bindEnvironmentInputs(
  input: (id: string) => Pick<HTMLInputElement, 'checked' | 'value'>,
  wind: Pick<WindModel, 'snapshot' | 'state' | 'advance' | 'read'>,
  readJolts: () => readonly JoltStep[],
  renderEnvironment: () => void,
) {
  const environmentApplied = (): boolean => input('environment-applied').checked;
  const gravityValue = (): number => Number(input('gravity').value);
  /**
   * #112 · Use for readings: the controls as the exported `rigc-environment/1` schedule (src/environment-schedule.ts). While
   * on, readings send the drawn clip's schedule, Apply's check reads the checked clip's (`idle` when the rig has one, as
   * `rig-parts check` renders it), and the wind clock restarts with the clip so the person watches the world rigc reads.
   */
  const useWorld = (): boolean => input('environment-use').checked && environmentApplied();
  /** The world as it stands now: what a physics Apply's reload resumes. */
  const stageWorld = (): StageWorld => ({
    wind: wind.state(), jolts: readJolts().map(step => ({ ...step })), applied: environmentApplied(), gravity: gravityValue(),
  });
  function syncEnvironmentInputs(): void {
    const s = wind.snapshot();
    input('wind-base').value = String(s.base);
    input('wind-breeze').checked = s.breeze;
    input('wind-repeat').checked = s.repeat;
    input('wind-gust-peak').value = String(s.gustPeak);
    input('wind-gust-duration').value = String(s.gustDuration);
    renderEnvironment();
  }
  /** Called from `tick` right before the fixed playback steps (#346): the gust clock is the stepped time, so a paused player freezes it. */
  function stepEnvironment(
    dt: number,
    readPlayer: () => Pick<RigPlayer, 'moved' | 'environment'> | null | undefined,
    writeJolts: (pending: JoltStep[]) => void,
  ): void {
    if (!readPlayer()) return;
    wind.advance(dt);
    const { due, pending } = dueJolts(readJolts(), wind.read().time);
    writeJolts(pending);
    // Rig reads its live player for each call; Compare supplies the player it picked for the step.
    for (const step of due) readPlayer()!.moved({ x: step.x, y: step.y });
    if (environmentApplied()) readPlayer()!.environment(environmentFor(wind.read(), gravityValue()));
    renderEnvironment();
  }
  return { environmentApplied, gravityValue, useWorld, stageWorld, syncEnvironmentInputs, stepEnvironment };
}

/** The clip `rig-parts check` poses its idle readings over: `idle` when the rig has one, else the drawn clip. */
export function checkAnimation(animations: readonly { name: string }[] | undefined, drawnClip: () => string): string {
  return animations?.some(item => item.name === 'idle') ? 'idle' : drawnClip();
}

export const ENVIRONMENT_NOT_APPLIED = 'ENVIRONMENT_NOT_APPLIED: the player stands at the runtime start values (wind [1, 0], gravity [0, 1]), which check and render read without --environment; move a control first';
export interface WorldExport { export: WindScheduleExport; schedule: EnvironmentSchedule; text: string; sha256: string; summary: string; animation: string }
/** The controls as a schedule over `animation` (`duration` s), or why there is none. */
export function worldExport(snapshot: WindSnapshot, gravity: number, applied: boolean, animation: string, duration: number): WorldExport | { error: string } {
  if (!applied) return { error: ENVIRONMENT_NOT_APPLIED };
  try {
    const e = windSchedule(snapshot, gravity, duration), text = scheduleText(e.schedule), sha256 = sha256Hex(text);
    return { export: e, schedule: e.schedule, text, sha256, summary: scheduleSummary(e, sha256), animation };
  } catch (error) { if (error instanceof ScheduleError) return { error: error.message }; throw error; }
}
export const scheduleContext = (w: WorldExport, used: boolean): ScheduleContext => ({ schema: SCHEDULE_CONTEXT_SCHEMA, sha256: w.sha256, size: new TextEncoder().encode(w.text).length, text: w.text, usedForReadings: used });

/** `POST /api/environment-check`'s job as the page reads it. */
export interface EnvironmentCheckView {
  id: string; status: 'running' | 'checked' | 'refused' | 'failed'; build: 'inspected' | 'scratch'; buildId: string | null;
  schedule: { sha256: string; size: number; steps: number }; producer: { package: string; version: string };
  exitCode: number | null; wallMs: number | null; check: CheckSummary | null;
  environment: { path: string; sha256: string; steps: number } | null; environmentLine: string | null;
  bars: { name: string; line: string }[]; error: string | null; lines: string[];
}
export interface EnvironmentRow { kind: 'label' | 'bar' | 'error'; text: string }

function renderEnvironmentCheckRows(out:HTMLElement,rows:readonly EnvironmentRow[]):void {
 out.replaceChildren(...rows.map(row=>{
  const line=document.createElement('div');line.className=`env-${row.kind}`;line.textContent=row.text;return line;
 }));
}

type EnvironmentCheckResult=EnvironmentCheckView|{status:'refused';error:string}|null;
const checkErrorText=(error:unknown)=>error instanceof Error?error.message:String(error);

function waitEnvironmentPoll(ms:number,signal?:AbortSignal):Promise<boolean> {
 if(signal?.aborted)return Promise.resolve(false);
 return new Promise(resolve=>{
  const done=(ok:boolean)=>{
   clearTimeout(timer);
   signal?.removeEventListener('abort',onAbort);
   resolve(ok);
  };
  const onAbort=()=>done(false);
  const timer=setTimeout(()=>done(true),ms);
  signal?.addEventListener('abort',onAbort,{once:true});
 });
}

export function bindEnvironmentCheck({
 api,path,ui,out,paintBusy,busy,setBusy,animation,worldFor,applied,before,baseline,inspected,follow,scratchLabel,missingDefault,
 initial,progress,guardRevisions,signal,
}:{
 api:<T>(path:string,init?:RequestInit)=>Promise<T>;path:string;ui:ScopedJobUiSink;
 out:()=>HTMLElement;paintBusy:(value:boolean)=>void;busy:()=>boolean;setBusy:(value:boolean)=>void;
 animation:()=>string;worldFor:(name:string)=>WorldExport|{error:string};applied:()=>boolean;
 before:()=>{lines:readonly string[];check:CheckSummary|null}|null;baseline:()=>BaselineView|null|undefined;
 inspected:()=>InspectedCheckView|null;follow:(show:()=>void)=>Promise<void>;
 scratchLabel:()=>string;missingDefault:(name:string,line:string)=>string;
 initial:(name:string,build:EnvironmentCheckView['build'],world:WorldExport)=>string;
 progress?:(build:EnvironmentCheckView['build'],job:EnvironmentCheckView,started:number)=>string;
 guardRevisions?:boolean;
 signal?:AbortSignal;
}):()=>Promise<EnvironmentCheckResult> {
 let latest=0;
 const key='environment-check';
 const updateBusy=(value:boolean)=>{setBusy(value);ui.projectBusy(key,value,paintBusy);};
 return async()=>{
  if(busy()||signal?.aborted)return null;
  const revision=++latest,node=out();
  const clear=()=>node.replaceChildren();
  const show=(rows:EnvironmentRow[])=>renderEnvironmentCheckRows(node,rows);
  const outcome=(rows:EnvironmentRow[])=>{
   if(!signal?.aborted&&(!guardRevisions||revision===latest))ui.outcome(key,()=>show(rows),clear);
  };
  const label=(text:string)=>{if(!signal?.aborted)ui.transient(key,()=>show([{kind:'label',text}]),clear);};
  ui.clearOutcome(key);
  const name=animation(),world=worldFor(name),build=applied()?'scratch':'inspected',original=before();
  if('error' in world){outcome([{kind:'error',text:world.error}]);return {status:'refused',error:world.error};}
  updateBusy(true);label(initial(name,build,world));
  try{
   let job=await api<EnvironmentCheckView|{status:'refused';error:string}>(path,jsonPost({build,schedule:world.schedule}))
    .catch(error=>({status:'refused' as const,error:checkErrorText(error).replace(/^\d+: /,'')}));
   if(signal?.aborted)return null;
   if(!('id' in job)){
    const text=refusalBodyText(job.error);
    outcome([{kind:'error',text}]);
    return {status:'refused',error:text};
   }
   const started=performance.now();
   while(job.status==='running'){
    if(progress)label(progress(build,job,started));
    if(!await waitEnvironmentPoll(1500,signal))return null;
    if(signal?.aborted)return null;
    job=await api<EnvironmentCheckView>(`${path}/${job.id}`);
    if(signal?.aborted)return null;
   }
   const checked=job,currentBaseline=baseline();
   const readoutLabel=build==='inspected'?'default world (the inspected build\'s own check)':scratchLabel();
   // No inspected check exists when the baseline did not reproduce the inspected rig; say why, verbatim (a schedule of wind [1, 0], gravity [0, 1] reads the default world).
   const noDefault=build==='inspected'&&!inspected()&&currentBaseline&&currentBaseline.status!=='running'&&currentBaseline.status!=='reproduced';
   const draw=()=>outcome(environmentCheckRows(checked,name=>noDefault?missingDefault(name,currentBaseline.line)
    :build==='inspected'?beforeLine(name,null,inspected()):barLine(name,original?.lines??null,original?.check??null),readoutLabel));
   draw();
   // The follow-up may finish offside. The sink retains its terminal outcome for the origin.
   if(build==='inspected'&&inspected()?.status!=='checked')void follow(draw);
   return job;
  }catch(error){if(signal?.aborted)return null;outcome([{kind:'error',text:`ENVIRONMENT_CHECK_FAILED: ${checkErrorText(error)}`}]);return null;}
  finally{updateBusy(false);}
 };
}

/** The panel's lines: which schedule check read, then per bar the default world's line and this world's, or the refusal verbatim. */
export function environmentCheckRows(job: EnvironmentCheckView, defaultLine: (name: string) => string, defaultLabel: string): EnvironmentRow[] {
  if (job.status !== 'checked') return [{ kind: 'error', text: job.error ?? `ENVIRONMENT_CHECK_FAILED: ${job.status}` }];
  const rows: EnvironmentRow[] = [{ kind: 'label', text: `${job.build} build · ${job.producer.package} ${job.producer.version} check --environment · ${job.environmentLine ?? `check.json environment sha256 ${job.environment?.sha256 ?? '?'}`}${job.wallMs !== null ? ` · ${(job.wallMs / 1000).toFixed(1)} s` : ''}` }];
  for (const name of READOUT_BARS) {
    rows.push({ kind: 'label', text: `${defaultLabel}: ${defaultLine(name)}` });
    rows.push({ kind: 'bar', text: `this world: ${job.bars.find(b => b.name === name)?.line ?? `${name}: not in check summary`}` });
  }
  if (job.check?.line) rows.push({ kind: 'label', text: `this world · ${job.check.line}` });
  return rows;
}

/**
 * #183: a move of the drawn clip, as the page makes it — another animation chosen, a seek (scrub, cue, reading, control),
 * a replay from the end (Play after the clip ended, idle repeat's loop), or an Apply's reload, which keeps the animation
 * and time and resumes the world it had.
 */
export type ClipMove = { kind: 'choose' } | { kind: 'seek'; to: number } | { kind: 'replay' } | { kind: 'reload' };
/**
 * Whether the move restarts the clip and so, while the schedule is watched (Use for readings), the wind clock restarts
 * with it: the exported schedule starts at t = 0 on the clip's first frame, so the stage must too.
 */
export function restartsWindClock(move: ClipMove, watched: boolean): boolean {
  if (!watched) return false;
  return move.kind === 'choose' || move.kind === 'replay' || (move.kind === 'seek' && move.to <= 0);
}
/**
 * #935: the wind clock time a clip move sets, or null to leave the running clock alone. A clip restart while the
 * schedule is watched sets 0 (#183); a paused seek to T sets T whatever is watched, so a paused frame is a function of T
 * and the world (a fresh clock advanced to T, the schedule's wind at T). During playback the clock runs on unchanged.
 */
export function windClockOnMove(move: ClipMove, watched: boolean, playing: boolean): number | null {
  if (restartsWindClock(move, watched)) return 0;
  return move.kind === 'seek' && !playing ? move.to : null;
}

/** Rebase the wind and queued jolts to a new clip-clock position. */
export function resetWindClock(wind: WindModel, jolts: readonly JoltStep[], at = 0): JoltStep[] {
  const previous = wind.read().time;
  wind.restore(wind.snapshot());
  if (at > 0) wind.advance(at);
  return jolts.map(step => ({ ...step, at: Math.max(0, step.at - previous) + at }));
}

export function createEnvironmentPanel({
 input,button,text,wind,hasPlayer,playing,note,environmentApplied,gravityValue,useWorld,animation,checkAnimation,
 worldFor,clearNote,save,syncEnvironmentInputs,errorText,queueJolts,resetPhysics,undoApply,restartWindClock,seek,applyEnvironment,download,runEnvironmentCheck,message,
}:{
 input:(id:string)=>HTMLInputElement;button:(id:string)=>HTMLButtonElement;text:(id:string,value:string)=>void;wind:WindModel;
 hasPlayer:()=>boolean;playing:()=>boolean;note:()=>string;environmentApplied:()=>boolean;gravityValue:()=>number;useWorld:()=>boolean;
 animation:()=>string;checkAnimation:()=>string;worldFor:(animation:string)=>WorldExport|{error:string};
 clearNote:()=>void;save:()=>void;syncEnvironmentInputs:()=>void;errorText:(error:unknown)=>string;
 queueJolts:(steps:JoltStep[])=>void;resetPhysics:()=>void;undoApply:()=>Promise<unknown>;
 restartWindClock:()=>void;seek:(time:number)=>void;applyEnvironment:()=>void;
 download:(name:string,value:string,type:string)=>void;runEnvironmentCheck:()=>Promise<EnvironmentCheckResult>;
 message:(value:string,error?:boolean)=>void;
}) {
 function renderEnvironment():void {
  if(!hasPlayer())return;
  const reading=wind.read();
  text('wind-readout',(environmentApplied()?windReadout(reading,gravityValue()):RUNTIME_START_READOUT)+note());
  const gust=button('wind-gust');gust.disabled=reading.gusting;if(gust.getAttribute('aria-pressed')!==String(reading.gusting))gust.setAttribute('aria-pressed',String(reading.gusting));setSourceText(gust,reading.gusting?'Gusting…':'Gust');
  text('wind-base-label',input('wind-base').value);text('gravity-label',gravityValue().toFixed(2));
  renderSchedule();
 }
 let scheduleShown='';
 function renderSchedule():void {
  const drawn=animation(),world=worldFor(drawn),check=checkAnimation(),checked=check!==drawn?worldFor(check):null;
  const shown='error' in world?world.error:`${world.summary}${useWorld()?' · used for readings and Apply':''}${checked&&!('error' in checked)&&checked.sha256!==world.sha256?` · check reads ${check}'s: ${checked.summary}`:''}`;
  if(shown!==scheduleShown){scheduleShown=shown;text('environment-schedule',shown);}
 }
 /** Every control change engages the environment; until then the player stands at the runtime start values. */
 function engage(change:()=>void):void {
  try{change();input('environment-applied').checked=true;clearNote();applyEnvironment();save();}
  catch(error){message(`Environment unchanged: ${errorText(error)}`,true);syncEnvironmentInputs();}
 }
 function bind():void {
  input('wind-base').oninput=()=>engage(()=>wind.setBase(Number(input('wind-base').value)));
  input('wind-breeze').onchange=()=>engage(()=>wind.setBreeze(input('wind-breeze').checked));
  input('wind-repeat').onchange=()=>engage(()=>wind.setRepeat(input('wind-repeat').checked));
  input('wind-gust-peak').onchange=()=>engage(()=>wind.setGustPeak(Number(input('wind-gust-peak').value)));
  input('wind-gust-duration').onchange=()=>engage(()=>wind.setGustDuration(Number(input('wind-gust-duration').value)));
  input('gravity').oninput=()=>engage(()=>{environmentFor(wind.read(),gravityValue());});
  button('wind-gust').onclick=()=>engage(()=>wind.triggerGust());
  button('jolt').onclick=()=>{if(!hasPlayer())return;queueJolts(joltPacket(wind.read().time));if(!playing())message('Jolt queued · it reaches the physics on the next steps; press Play.');};
  button('physics-reset').onclick=resetPhysics;
  button('applied-undo').onclick=()=>{void undoApply();};
  input('environment-use').onchange=()=>{
   if(!input('environment-use').checked){message('Use for readings is off: readings send the standing wind and gravity, Apply\'s check reads the default world.');renderSchedule();return;}
   const world=worldFor(animation());
   if('error' in world){input('environment-use').checked=false;message(world.error,true);renderSchedule();return;}
   // The watched world starts where the schedule does: a fresh wind clock at the clip's first frame.
   restartWindClock();seek(0);applyEnvironment();message(`Use for readings: ${world.summary} · the wind clock restarts with the clip.`);
  };
  button('environment-export').onclick=()=>{const world=worldFor(animation());if('error' in world){message(world.error,true);return;}download('rigc-environment.json',world.text,'application/json');message(`Exported ${world.summary}. The download is the bytes readings, Apply and feedback carry; the package is unchanged.`);};
  button('environment-check').onclick=()=>{void runEnvironmentCheck();};
 }
 return {render:renderEnvironment,bind};
}
