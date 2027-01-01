import {expect,test} from 'bun:test';
import {bindPlaybackScreen} from '../web/playback-screen.ts';

function selectAxis(min:number,max:number) {
 const slider={min:'',max:'',step:'',value:''};
 const noop=()=>{};
 const live={
  data:{manifest:{axes:[{id:'turn',animation:'spin',min,max,label:'Turn'}],audio:{clips:[],cues:[]}}},
  assets:{animations:[{name:'spin'}]},player:{hold:noop,resume:noop},audioPlaying:new Set(),
  select:()=>({value:'turn'}),input:(id:string)=>id==='axis-value'?slider:{},
  el:()=>({replaceChildren:noop}),button:()=>({setAttribute:noop}),text:noop,
  activeScene:()=>null,selectedSceneCamera:()=>null,boundSceneCamera:()=>null,
  clipDuration:()=>8,clipMoved:noop,restartSetupPlayer:noop,drawRig:noop,
  refreshAnimationInspection:noop,renderSequenceFrame:noop,time:0,
 };
 const playback=bindPlaybackScreen(live as unknown as Parameters<typeof bindPlaybackScreen>[0]);
 playback.chooseAxis();
 return {slider,live,apply:(value:number)=>{
  slider.value=String(value);
  playback.applyAxis();
  return live.time;
 }};
}

test('axis with opposite extreme endpoints retains all 200 steps and seeks across the clip',()=>{
 const end=Number.MAX_VALUE;
 const {slider,live,apply}=selectAxis(-end,end);
 expect(Number(slider.step)).toBe(end/100);
 expect(slider.value).toBe('0');
 expect(live.time).toBe(4);
 expect([-end,-end/2,0,end/2,end].map(apply)).toEqual([0,2,4,6,8]);
});

test('axis with an overflowing asymmetric span maps zero and the terminal value independently',()=>{
 const {live,apply}=selectAxis(-1.2e308,8e307);
 expect(live.time).toBeCloseTo(4,12);
 expect(apply(0)).toBeCloseTo(4.8,12);
 expect(apply(8e307)).toBe(8);
});

test('large same-sign axes start at their finite midpoint on either side of zero',()=>{
 for(const sign of [-1,1]){
  const {slider,live}=selectAxis(sign*1.2e308-2e307,sign*1.2e308+2e307);
  expect(Number(slider.value)).toBe(sign*1.2e308);
  expect(live.time).toBeCloseTo(4,12);
 }
});

test('ordinary and subnormal spans keep a positive slider step and exact endpoint times',()=>{
 for(const max of [20,Number.MIN_VALUE]){
  const {slider,apply}=selectAxis(0,max);
  expect(Number(slider.step)).toBe(max===20?0.1:Number.MIN_VALUE);
  expect(apply(0)).toBe(0);
  expect(apply(max)).toBe(8);
 }
});
