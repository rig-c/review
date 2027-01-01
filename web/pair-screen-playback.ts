import type {BoneAdjust,RigPlayer} from '@rig-c/play';
import {compareSeekStep} from '../src/compare-playhead.ts';
import {sharedTurnDials} from '../src/turn-pad.ts';
import {bindTurnPad} from './turn-pad.ts';
import {panelMake} from './view-controls.ts';
import {composeStageAdjust} from './preview.ts';
import type {PairContext} from './pair-side-builds.ts';
import type {PairSide} from './pair-transport.ts';

type Ports=Pick<PairContext,'stage'|'editSide'|'player'|'joltQueue'|'pairData'|'pairTransport'|
 'turnPad'|'idleAdjust'|'dialAdjust'|'turnAdjust'|'animAdjust'|'parts'|'persistence'|
 'clipMoved'|'stepEnvironment'|'environmentApplied'|'applyEnvironment'>;

/** Drive the paired poses and shared turn adjustments in the screen's selected editor mode. */
export function bindPairScreenPlayback(
 live:Ports,pairMode:()=>'setup'|'animate'|'compare',pairTurnAdjust:Partial<Record<PairSide,BoneAdjust|null>>,
 stepping:{get:()=>boolean;set:(value:boolean)=>void},
){
 const {el,isActive,pairPlayers,redrawOverlay,message}=live.stage;
 const {stepEnvironment,environmentApplied,applyEnvironment,clipMoved}=live;

 function stepOrderedRig(side:PairSide,rig:RigPlayer,mode:'present'|'settle'|'seek',to:number):void {
  const active=pairMode()!=='compare'&&side===live.editSide;
  if(!active){rig.adjust=pairTurnAdjust[side]??null;rig.environment(null);rig.seek(to);return;}
  const steps=Math.floor(to/compareSeekStep);
  let end=0;
  for(let i=0;i<steps;i++)end+=compareSeekStep;
  const remainder=to-end;
  if(remainder>0)end+=remainder;
  if((mode==='settle'||mode==='present'&&(environmentApplied()||live.joltQueue.length>0||stepping.get()))&&end>=rig.time-1e-9){
   if(mode==='present')stepping.set(true);
   rig.resume();
   const advance=(step:number)=>{stepEnvironment(step);rig.advance(step);};
   try{
    for(let i=0;i<=steps&&rig.time+compareSeekStep<end;i++)advance(compareSeekStep);
    for(let i=0;i<=steps&&rig.time>0&&rig.time<end/2;i++)advance(Math.min(compareSeekStep,end/2));
    if(end>rig.time)advance(end-rig.time);
   }finally{rig.pause();}
  }else{stepping.set(false);applyEnvironment();rig.seek(to);}
 }
 function configurePairTurn():void {
  const a=live.pairData!.a.feedbackCatalog.turnDials??[],b=live.pairData!.b.feedbackCatalog.turnDials??[],dials=sharedTurnDials(a,b);
  if(!dials.length)return;
  const host=panelMake('div',{id:'turn-pad-host'});el('stage-layout').before(host);
  live.turnPad=bindTurnPad({active:isActive,host,stages:[el('a-viewport'),el('b-viewport')],dials,blocked:()=>!live.pairTransport?.ready||live.pairTransport.seeking||!!live.persistence?.restoring(),
   draw:state=>{
    try{for(const [side,source] of [['a',a],['b',b]] as const){
     const rig=pairPlayers[side];if(!rig)continue;
     pairTurnAdjust[side]=state.adjust(source.filter(dial=>dials.some(shared=>shared.axis===dial.axis)));
     rig.adjust=side===live.editSide?composeStageAdjust(live.idleAdjust,live.dialAdjust,pairTurnAdjust[side]??null,live.animAdjust):pairTurnAdjust[side]??null;
     if(side===live.editSide)live.turnAdjust=pairTurnAdjust[side]??null;
     rig.draw();live.parts?.present(side);
    }redrawOverlay(true);}catch(error){live.pairTransport?.fail(error);throw error;}
   },save:()=>live.persistence?.save(),error:value=>message(value,true)});
  host.append(panelMake('p',{className:'hint'},'Both panes share the same values over the intersection of their declared ranges. Axes absent on either side are not offered.'));
 }

 function seekMode(to:number,continuing:boolean):'settle'|'seek' {
  if(pairMode()==='compare'){stepping.set(false);return 'seek';}
  if(!continuing&&stepping.get()&&live.player&&to>=live.player.time-1e-9&&to-live.player.time<=.25){stepping.set(false);return 'settle';}
  stepping.set(false);clipMoved(continuing?{kind:'replay'}:{kind:'seek',to});return 'seek';
 }
 return {stepOrderedRig,seekMode,configurePairTurn};
}
