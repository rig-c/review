import {buildRulerTicks,timelinePercent} from './animation-timeline-math.ts';
import {formatSeconds} from './format-seconds.ts';

/** A ruler belongs to one lane list. Selection changes leave its ticks and captured track intact. */
export function mountTimelineRuler(list:HTMLElement,rowWidth:string){
 const ruler=document.createElement('div');
 ruler.className='animation-ruler';
 ruler.dataset.animationRuler='';
 ruler.style.width=rowWidth;
 const corner=document.createElement('div');
 corner.className='animation-ruler-corner';
 const axis=document.createElement('div');
 axis.className='animation-axis';
 corner.append(axis);
 const track=document.createElement('div');
 track.className='animation-ruler-track';
 track.dataset.animationRulerTrack='';
 const playhead=document.createElement('span');
 playhead.className='animation-playhead';
 playhead.dataset.playhead='';
 ruler.append(corner,track);
 list.append(ruler);

 let lastEnd:number|undefined,lastZoom:number|undefined;
 function sync(end:number,zoom:number){
  if(end===lastEnd&&zoom===lastZoom)return;
  if(end!==lastEnd)axis.textContent=`0 s → ${formatSeconds(end)} s`;
  track.replaceChildren();
  for(const time of buildRulerTicks(end,zoom)){
   const tick=document.createElement('span');
   tick.className='animation-ruler-tick';
   tick.dataset.rulerTick=formatSeconds(time);
   tick.style.left=`${timelinePercent(time,end)}%`;
   tick.textContent=`${formatSeconds(time)} s`;
   track.append(tick);
  }
  track.append(playhead);
  lastEnd=end;
  lastZoom=zoom;
 }
 return {track,sync};
}
