import {expect,test} from 'bun:test';
import {createWindModel,environmentFor} from '../src/environment.ts';
import {bindStageJobsScreen} from '../web/stage-jobs-screen.ts';

function stageEnvironment(){
 const wind=createWindModel(),messages:string[]=[],worlds:unknown[]=[];
 const fields=new Map([
  ['wind-base',{value:'7',checked:false}],['wind-breeze',{value:'',checked:false}],
  ['wind-repeat',{value:'',checked:false}],['wind-gust-peak',{value:'48',checked:false}],
  ['wind-gust-duration',{value:'2.4',checked:false}],['environment-applied',{value:'',checked:true}],
  ['gravity',{value:'1',checked:false}],
 ]);
 const input=(id:string)=>fields.get(id)!;
 const live={
  screenDom:{getElementById:()=>null},pairSidePrefix:()=>'',pairSinks:{a:{},b:{}},
  wind,gravityValue:()=>Number(input('gravity').value),environmentApplied:()=>input('environment-applied').checked,
  player:{environment(value?:unknown){if(value!==undefined)worlds.push(value);return {wind:[1,0],gravity:[0,1]};}},input,
  animation:'idle',assets:{animations:[{name:'idle',duration:1}]},useWorld:()=>false,text:()=>{},
  button:()=>({getAttribute:()=>null,setAttribute:()=>{}}),
  syncEnvironmentInputs:()=>{},message:(value:string)=>messages.push(value),errorText:(error:Error)=>error.message,
 };
 const {environment}=bindStageJobsScreen(live as unknown as Parameters<typeof bindStageJobsScreen>[0]);
 return {restore:environment.restoreEnvironment,input,messages,worlds,wind};
}

test('a cleared number field cannot silently become zero when restoring an engaged world',()=>{
 for(const [field,value] of [['gravity',''],['wind-base',' '],['wind-gust-peak','']] as const){
  const stage=stageEnvironment();
  stage.input(field).value=value;
  stage.restore();
  expect(stage.messages[0]).toStartWith('Saved environment not restored: ');
  expect(stage.input('environment-applied').checked).toBe(false);
  expect(stage.input('gravity').value).toBe('1');
  expect(stage.worlds).toEqual([null]);
 }
});

test('an overflowing draft field uses the same refusal and ordinary numeric zero is restored',()=>{
 const overflow=stageEnvironment();
 overflow.input('wind-gust-duration').value='1e999';
 overflow.restore();
 expect(overflow.messages).toEqual(['Saved environment not restored: gust duration must be finite and within [0.1, 20]']);
 expect(overflow.worlds).toEqual([null]);

 const zero=stageEnvironment();
 zero.input('wind-base').value='0';zero.input('wind-gust-peak').value='0';zero.input('gravity').value='0';
 zero.restore();
 expect(zero.messages).toEqual([]);
 expect(zero.worlds.at(-1)).toEqual(environmentFor(zero.wind.read(),0));
});
