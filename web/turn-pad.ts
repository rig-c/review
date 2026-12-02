import {TurnState,type TurnDial,type TurnSnapshot,type TurnAxis,pointerPosition,turnDialWidthCh,formatTurnValue} from '../src/turn-pad.ts';
export interface TurnPad {state:TurnState;snapshot():TurnSnapshot|undefined;restore(value:unknown,redraw?:boolean):void;suspend():void;resume():void;dispose():void}
/** One pad owns the shared values. It never touches the model document or writes animation keys. */
export function bindTurnPad(options:{host:HTMLElement;stages:HTMLElement[];dials:readonly TurnDial[];draw:(state:TurnState)=>void;save:()=>void;blocked?:()=>boolean;active?:()=>boolean;error:(text:string)=>void}):TurnPad|null {
 const {host,stages,dials}=options;if(!dials.length)return null;
 const state=new TurnState(dials),panel=document.createElement('section');panel.id='turn-pad';panel.className='turn-pad';panel.setAttribute('aria-label','Turn pad');
 const title=document.createElement('strong');title.textContent='Turn pad';panel.append(title);
 const hint=document.createElement('span');hint.textContent='Move over the rig · left/right yaw and body · up/down pitch';panel.append(hint);
 const hold=document.createElement('button');hold.type='button';hold.textContent='Hold';hold.setAttribute('aria-pressed','false');panel.append(hold);
 const reset=document.createElement('button');reset.type='button';reset.textContent='Reset 0';panel.append(reset);
 const smoothLabel=document.createElement('label'),smooth=document.createElement('input');smooth.type='checkbox';smooth.checked=true;smooth.setAttribute('aria-label','Turn smoothing');smoothLabel.append(smooth,' Smoothing ω₀ ');
 const omega=document.createElement('input');omega.type='number';omega.min='1';omega.max='100';omega.step='1';omega.value='20';omega.setAttribute('aria-label','Turn smoothing omega');smoothLabel.append(omega,' s⁻¹');panel.append(smoothLabel);
 const rows=new Map<TurnAxis,{dial:TurnDial;number:HTMLInputElement;output:HTMLOutputElement;target:HTMLOutputElement}>();
 for(const d of dials){const label=document.createElement('label');label.textContent=`${d.axis} · ${d.bone} [${formatTurnValue(d.min,d)}, ${formatTurnValue(d.max,d)}] ${d.channel==='rotation'?'°':d.channel}`;const number=document.createElement('input');number.type='number';number.min=String(d.min);number.max=String(d.max);number.step='any';number.value='0';number.setAttribute('aria-label',`Turn ${d.axis} value`);label.title=d.provenance??'';const width=`${turnDialWidthCh(d)}ch`;const output=document.createElement('output');output.dataset.turnAxis=d.axis;output.style.width=width;output.style.minWidth=width;output.setAttribute('aria-label',`Current ${d.axis}`);const target=document.createElement('output');target.dataset.turnTarget=d.axis;target.style.width=width;target.style.minWidth=width;label.append(number,' Applied ',output,' · target ',target);panel.append(label);rows.set(d.axis,{dial:d,number,output,target});number.onchange=()=>{try{if(!number.value.trim())throw new Error('TURN_VALUE_REQUIRED');state.exact(d.axis,Number(number.value));commit();}catch(error){options.error(String(error));render();}};}
 function render():void {hold.setAttribute('aria-pressed',String(state.held));smooth.checked=state.smoothing!==0;omega.disabled=!smooth.checked;if(state.smoothing)omega.value=String(state.smoothing);for(const [axis,row] of rows){const value=state.values[axis]!,targetValue=state.targets[axis]!;row.output.value=formatTurnValue(value,row.dial);row.output.dataset.value=String(value);row.target.value=formatTurnValue(targetValue,row.dial);row.target.dataset.value=String(targetValue);if(document.activeElement!==row.number)row.number.value=String(targetValue);}}
 let saveTimer:ReturnType<typeof setTimeout>|undefined;
 function commit():void {options.draw(state);render();if(saveTimer)clearTimeout(saveTimer);saveTimer=setTimeout(options.save,150);}
 hold.onclick=()=>{state.hold(!state.held);commit();};reset.onclick=()=>{state.reset();commit();};
 smooth.onchange=()=>{state.smoothing=smooth.checked?Number(omega.value)||20:0;commit();};omega.onchange=()=>{const v=Number(omega.value);if(!Number.isFinite(v)||v<1||v>100){options.error('TURN_SMOOTHING_RANGE: use 1…100 s⁻¹');omega.value=String(state.smoothing||20);return;}state.smoothing=v;commit();};
 const move=(event:PointerEvent)=>{if(event.buttons||options.blocked?.()||state.held)return;const stage=event.currentTarget as HTMLElement;const rect=stage.getBoundingClientRect();const [x,y]=pointerPosition(event.clientX,event.clientY,{left:rect.left,top:rect.top,width:Math.max(1,rect.width-1),height:Math.max(1,rect.height-1)});const entered=state.pointer(x,y);if((state.smoothing===0&&state.step(0))||entered)commit();else render();};
 const leave=()=>{if(options.active?.()!==false&&state.leave())commit();};
 for(const stage of stages){stage.addEventListener('pointermove',move);stage.addEventListener('pointerleave',leave);}
 let disposed=false,last=0,raf=0;
 const step=(now:number)=>{raf=0;if(disposed)return;if(!document.hidden&&!options.blocked?.()&&state.step(last?Math.min((now-last)/1000,.1):0))commit();last=now;raf=requestAnimationFrame(step);};
 host.append(panel);commit();raf=requestAnimationFrame(step);
 return {
  state,
  snapshot:()=>state.engaged?state.snapshot():undefined,
  restore(value,redraw=true){
   if(value===undefined)state.clear();else state.restore(value);
   if(redraw)commit();else{render();options.save();}
  },
  suspend(){if(saveTimer)clearTimeout(saveTimer);cancelAnimationFrame(raf);raf=0;last=0;},
  resume(){if(!disposed&&!raf)raf=requestAnimationFrame(step);},
  dispose(){
   disposed=true;if(saveTimer)clearTimeout(saveTimer);cancelAnimationFrame(raf);
   for(const stage of stages){stage.removeEventListener('pointermove',move);stage.removeEventListener('pointerleave',leave);}
   panel.remove();
  },
 };
}
