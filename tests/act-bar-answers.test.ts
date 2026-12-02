import {expect,test} from 'bun:test';
import {readFileSync} from 'node:fs';
import {bindRigAct,type RigActState} from '../web/inspector-blocks.ts';

// The message router still belongs to the screen and drives the same act row.
const main=readFileSync(new URL('../web/main.ts',import.meta.url),'utf8');
function harness(commenting=true) {
 const control=()=>({hidden:false,disabled:false,classList:{values:new Set<string>(),toggle(name:string,on:boolean){on?this.values.add(name):this.values.delete(name);}}});
 const rigAsk=control(),sendComments=control();
 const askHeadline={hidden:false,textContent:'',removeAttribute(){},getAttribute:()=>null,setAttribute(){}};
 const states:{kind:string;text:string}[]=[];
 const rigInspector={act:{hidden:true},actBar:{setSaveState:(state:{kind:string;text:string})=>states.push(state)},answersRendered:false,syncActRow(){},comments:{panel:{querySelector:()=>null}}};
 const headlines:string[]=[];
 const host={unavailable:undefined as string|undefined,jobClosed:()=>false};
 const state:RigActState={pendingAnswers:[],firstPublicationPrompt:false,recordSaveStateShown:false,jobProgress:null,askSentence:''};
 const env={
  host:host as typeof host|null,saving:false,draftConflict:false,draftStatus:null as string|null,dirty:false,
  commentSending:false,commentSendState:'idle' as const,updatedAt:null as string|null,
  actReadOnly:null as string|null,readOnly:null as string|null,partsOnly:false,partsSubject:{hasPendingComment:()=>false},
  rigInput:{state:'loaded'},comments:{hasPendingComment:()=>false},
  commentHost:()=>commenting,hasUnsentContent:()=>false,
 };
 const act=bindRigAct(rigInspector as unknown as Parameters<typeof bindRigAct>[0],{rigAsk,sendComments,askHeadline} as unknown as Parameters<typeof bindRigAct>[1],{
  paired:false,state,host:()=>env.host,notice:{classList:{contains:()=>false}} as unknown as HTMLElement,
  suspended:()=>false,disposed:()=>false,commentHost:()=>env.commentHost(),hasUnsentContent:()=>env.hasUnsentContent(),hasSentComments:()=>false,
  readDraft:()=>env,readSend:()=>({readOnly:env.readOnly,pendingComment:(env.partsOnly?env.partsSubject:env.comments).hasPendingComment(),partsLoading:env.partsOnly&&env.rigInput.state!=='loaded'}),
  restoring:()=>false,refreshDraftState:()=>{headlines.push(askHeadline.textContent);act.renderAnswerControls();},
  syncCheckpointPair(){},refreshVerdictComments(){},
 });
 act.renderAnswerControls();
 return {rigAsk,sendComments,env,state,headlines,rigInspector,states,render:act.renderAnswerControls,subjects:act.renderPendingSubjects,
  renderDraftState:()=>act.renderDraftState(undefined)};
}
for(const subject of [
 {kind:'review-verdict',stage:'rig-review'},
 {kind:'review-verdict',stage:'direction-review'},
 {kind:'parts-verdict'},
])test('#1232 hides historical '+subject.kind+' controls and uses the no-ask Send comments state',()=>{
 const h=harness();
 h.subjects([subject]);
 expect(h.headlines).toEqual(["We're looking at the work together. Leave your thoughts as comments."]);
 expect(h.state.pendingAnswers).toEqual([]);
 expect(h.rigAsk.hidden).toBe(true);
 expect(h.sendComments.hidden).toBe(false);
 expect(h.sendComments.classList.values.has('primary')).toBe(true);
 expect(h.sendComments.disabled).toBe(true);
 h.env.hasUnsentContent=()=>true;h.render();expect(h.sendComments.disabled).toBe(false);
});
test('#1232 Send comments is gated while loading, saving, read-only, blocked or closed',()=>{
 const {env,sendComments,render}=harness();
 env.hasUnsentContent=()=>true;
 const blockedStates:Partial<typeof env>[]=[
  {saving:true},{draftConflict:true},{actReadOnly:'Job closed'},{readOnly:'Read only'},
  {host:{...env.host!,unavailable:'Unavailable'}},{partsOnly:true,rigInput:{state:'pending'}},
 ];
 for(const state of blockedStates){
  const previous={...env};
  Object.assign(env,state);render();expect(sendComments.disabled).toBe(true);
  Object.assign(env,previous);render();expect(sendComments.disabled).toBe(false);
 }
 env.host!.jobClosed=()=>true;render();expect(sendComments.hidden).toBe(true);
});
test('#1232 a pending composer can enable Send comments on rig and parts',()=>{
 const h=harness();
 h.env.comments.hasPendingComment=()=>true;h.render();expect(h.sendComments.disabled).toBe(false);
 h.env.partsOnly=true;h.render();expect(h.sendComments.disabled).toBe(true);
 h.env.partsSubject.hasPendingComment=()=>true;h.render();expect(h.sendComments.disabled).toBe(false);
});
test('#987 and #904 progress and first-publication waiting show the row with no answer controls',()=>{
 const h=harness(false);
 expect(h.rigInspector.act.hidden).toBe(true);
 h.state.jobProgress={seq:1,phase:'build',at:'2026-11-20T00:00:00.000Z',text:'',generation:0};h.render();expect(h.rigInspector.act.hidden).toBe(false);
 for(const control of [h.rigAsk,h.sendComments])expect(control.hidden).toBe(true);
 h.state.jobProgress=null;h.state.firstPublicationPrompt=true;h.render();
 expect(h.rigInspector.act.hidden).toBe(false);expect(h.rigAsk.hidden).toBe(true);
 expect(h.sendComments.hidden).toBe(true);
});

test('#825 draft failure leads the live job state; saved sessions use the act-bar saved label',()=>{
 const {states,env,renderDraftState:render}=harness(false);
 Object.assign(env,{draftConflict:true,draftStatus:'Saved local draft was not restored: fixture.',updatedAt:'2026-11-20T00:00:00.000Z'});render();
 expect(states.at(-1)?.kind).toBe('failed');expect(states.at(-1)?.text).toBe('Saved draft could not be restored. Your draft has not been deleted. Download or discard it before submitting.');
 env.draftConflict=false;env.draftStatus='Local draft could not be saved: Draft exceeds 512 KiB. Export feedback before leaving.';render();expect(states.at(-1)?.text).toBe(env.draftStatus);
 env.draftStatus=null;env.host=null;render();expect(states.at(-1)).toEqual({kind:'saved',text:'Submitted'});
});

test.each([
 {name:'standalone package',host:null,showsRefusal:true},
 {name:'live job',host:{},showsRefusal:false},
])('#1232 $name keeps the inspection restore refusal precedence from main',({host,showsRefusal})=>{
 const draftStatus='Inspection was not restored: Saved inspection time is outside the selected clip/reference';
 const {env,states,renderDraftState}=harness();
 if(!host)env.host=null;
 env.draftStatus=draftStatus;renderDraftState();
 expect(states).toEqual([showsRefusal?{kind:'saved',text:draftStatus}:{kind:'unsaved',text:'Not submitted'}]);
});

test('#833 revealing the live act row from initial markup keeps the retired ask opener hidden',()=>{
 const h=harness();
 h.rigAsk.hidden=false;
 h.rigInspector.act.hidden=true;
 h.render();
 expect(h.rigAsk.hidden).toBe(true);
 expect(h.rigInspector.act.hidden).toBe(false);
 expect(h.sendComments.disabled).toBe(true);
});

for(const item of [
 {name:'early live refusal',host:{},error:true,footerOnly:false,hidden:true,reveal:true},
 {name:'footer-only flag on a refusal',host:{},error:true,footerOnly:true,hidden:true,reveal:true},
 {name:'ordinary loading message',host:{},error:false,footerOnly:false,hidden:true,reveal:false},
 {name:'standalone refusal',host:null,error:true,footerOnly:false,hidden:true,reveal:true},
 {name:'already rendered live refusal',host:{},error:true,footerOnly:false,hidden:false,reveal:false},
 {name:'completed live ask refusal',host:{},error:true,footerOnly:false,hidden:true,reveal:true,rendered:true},
])test('#833 '+item.name+' preserves refusal visibility',()=>{
 const begin=main.indexOf('function message(value:'),end=main.indexOf('\nasync function api',begin);
 const script=new Bun.Transpiler({loader:'ts'}).transformSync(main.slice(begin,end));
 const node=()=>({hidden:false,title:'',textContent:'',classList:{contains:()=>false,toggle(){}}});
 const nodes={'message':node(),'review-message':node()};
 const act={hidden:item.hidden};
 let rowReveals=0;
 const env={disposed:false,paired:false,host:item.host,rigInspector:{act,answersRendered:item.rendered??false,syncActRow:()=>rowReveals++},el:(id:keyof typeof nodes)=>nodes[id],text:(id:keyof typeof nodes,value:string)=>{nodes[id].textContent=value;}};
 const message=new Function('env',`with(env){${script};return message;}`)(env);
 message('JOB_VISUAL_UNAVAILABLE',item.error,item.footerOnly,'source refusal');
 expect(nodes.message.textContent).toBe(item.error?'':'JOB_VISUAL_UNAVAILABLE');
 expect(nodes['review-message'].textContent).toBe('JOB_VISUAL_UNAVAILABLE');
 expect(act.hidden).toBe(item.reveal?false:item.hidden);expect(rowReveals).toBe(item.reveal?1:0);
});

for(const subject of [{kind:'signoff',stage:'plan-approved'},{kind:'checkpoint'},{kind:'interview-picks'}]){
 test('#1230 and #1232 retired '+subject.kind+' has no answer opener or question headline',()=>{
  const h=harness(false);h.subjects([subject]);
  expect(h.rigAsk.hidden).toBe(true);expect(h.sendComments.hidden).toBe(true);
  expect(h.headlines).toEqual(['Nothing is waiting for your answer.']);
 });
}
