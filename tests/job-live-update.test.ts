import {controllerSource} from './helpers/rig-controller-source.ts';
import {readOnlyReason} from '../web/instance-access.ts';
import {afterEach,expect,test} from 'bun:test';
import {createJobRigScreen,type JobRigScreenPrepared} from '../web/job-rig-screen.ts';
import {rigHost,setRigHost,type RigHost,type RigHostScreen} from '../web/rig-host.ts';
import {fixturePublication,fixtureAct} from './helpers/job-window-fixture.ts';
import {parseManifest} from '../src/manifest.ts';
import {createJobWindow} from '../web/job-session.ts';
import {enCatalog} from '../web/catalog-en.ts';
import type {PendingAskV3,ActV3,JobPartsVerdictAct,JobCommentsAct} from '../src/job-contract.ts';
import type {PartsIssue} from '../src/parts-comment.ts';

const originalLocation=Object.getOwnPropertyDescriptor(globalThis,'location');
const originalDocument=Object.getOwnPropertyDescriptor(globalThis,'document');
afterEach(()=>{setRigHost(null);if(originalLocation)Object.defineProperty(globalThis,'location',originalLocation);else Reflect.deleteProperty(globalThis,'location');if(originalDocument)Object.defineProperty(globalThis,'document',originalDocument);else Reflect.deleteProperty(globalThis,'document');});
function prepared(index:number,parts=false):JobRigScreenPrepared {
 const display=fixturePublication(index),source=display.publication.source;
 return {jobRigScreen:true,display,entry:'http://127.0.0.1:4318'+display.routes.entry,checkpoints:new Set(),
  review:{manifest:parseManifest({schema:'rig-review/1',id:source.package.id,revision:source.package.revision,title:display.publication.label}),sourceHash:source.sourceHash,
   reviewedSource:{packageRevision:source.package.revision,viewerVersion:'test',runtimeVersion:'test',rig:source.model??null,motion:null}},
  ...(parts?{parts:{sourceHash:source.sourceHash,mode:'parts',items:[]} as never}:{})};
}
function harness(onResume?:()=>void|Promise<void>){
 let nodes:unknown[]=[{id:'old-root'}],fail=false,incompatible=false;
 const events:string[]=[],screens:RigHostScreen[]=[],hosts:RigHost[]=[];
 const bookmark={binding:{sourceHash:'a'.repeat(64)},time:.625,selection:{part:{slot:'sleeve',mode:'solo'},reference:'painting'},view:{cameras:{rig:{zoom:2,center:{x:12,y:34}}}}};
 const pending:(PendingAskV3&{act?:ActV3})[]=[];
 Object.defineProperty(globalThis,'document',{configurable:true,value:{title:'A',createElement:()=>({id:''})}});
 const view=createJobRigScreen({host:{get childNodes(){return nodes;},classList:{remove(){}},replaceChildren(...next:unknown[]){nodes=next;}} as unknown as HTMLElement,
  pageId:'page',access:{capability:'fixture',headers:()=>new Headers()},window:{state:()=>({pending,receipt:null,generation:1,preparing:false,closed:false}),submit:async()=>{throw Error('not used');}},
  routes:display=>({entry:'http://127.0.0.1:4318'+display.routes.entry,api:path=>path}),refusal:String,
  translate:(key,values)=>{let text=enCatalog[key]??key;values?.forEach((v,i)=>text=text.replace('{'+i+'}',String(v)));return text;},
  async load(){
   const host=rigHost()!;hosts.push(host);const name=String(hosts.length);
   const screen:RigHostScreen={message:text=>events.push(text),pendingSubjects(){},
    navigation:()=>({subject:'rig',bookmark:structuredClone(bookmark) as never}),incompatible:()=>incompatible,
    suspend:()=>events.push('suspend '+name),resume:()=>{events.push('resume '+name);return onResume?.();},dispose:()=>events.push('dispose '+name)};
   if(fail){host.failed(new Error('candidate load failed'));return {dispose:()=>events.push('dispose candidate')};}
   screens.push(screen);host.attach(screen);host.displayed();return {dispose:screen.dispose};
  }});
 return {view,events,hosts,pending,bookmark,nodes:()=>nodes,fail:()=>{fail=true;},missing:()=>{incompatible=true;}};
}

test('#743 publication swaps in place and transports navigation only; ack failure restores old DOM and host binding',async()=>{
 const h=harness(),a=prepared(1),b=prepared(2);const first=h.view.commit(a);await h.view.painted(a,new AbortController().signal);first.finalize();
 const oldNodes=h.nodes(),oldHost=rigHost();const swap=h.view.commit(b);await h.view.painted(b,new AbortController().signal);
 expect(h.hosts[1]!.navigation).toEqual({subject:'rig',bookmark:h.bookmark} as never);
 expect(h.hosts[1]!.access.key).toBe(b.display.publication.instanceKey);
 const fresh=await h.hosts[1]!.read('/api/session','GET') as any;
 expect(fresh.sourceHash).toBe(b.review!.sourceHash);expect(fresh.status).toBe('pending');expect(fresh.feedback).toEqual([]);expect(fresh.checkpoints).toEqual({});
 await swap.rollback();expect(h.nodes()).toEqual(oldNodes);expect(rigHost()).toBe(oldHost);expect(h.view.mounted()).toBe(a);
 expect(h.events).toContain('resume 1');expect(h.events).not.toContain('dispose 1');
});
test('#743 failed candidate retains old result, routes, source, session and inspection bookmark',async()=>{
 const h=harness(),a=prepared(1);h.view.commit(a);await h.view.painted(a,new AbortController().signal);
 const oldNodes=h.nodes(),oldHost=rigHost(),before=await oldHost!.read('/api/session','GET');h.fail();const swap=h.view.commit(prepared(2));
 await expect(h.view.painted(prepared(2),new AbortController().signal)).rejects.toThrow('candidate load failed');await swap.rollback();
 expect(h.nodes()).toEqual(oldNodes);expect(rigHost()).toBe(oldHost);expect(await rigHost()!.read('/api/session','GET')).toEqual(before);
 expect(h.hosts[0]!.access.key).toBe(a.display.publication.instanceKey);expect(h.events).toContain('resume 1');expect(h.events).not.toContain('dispose 1');
 h.view.changed({pending:[],closed:false,error:'candidate load failed'});expect(h.events.at(-1)).toContain(enCatalog['job.failed']);
});
test('#743 successful swap disposes only prior screen and shows A to B plus missing selection in existing status',async()=>{
 const h=harness(),a=prepared(1),b=prepared(2);let tx=h.view.commit(a);await h.view.painted(a,new AbortController().signal);tx.finalize();
 tx=h.view.commit(b);await h.view.painted(b,new AbortController().signal);tx.finalize();h.missing();
 h.view.changed({pending:[],closed:false,preparing:false,previousLabel:'Rig 1',displayed:b.display});
 expect(h.events).toContain('dispose 1');expect(h.events).not.toContain('dispose 2');
 expect(h.events.at(-1)).toBe('Updated from Rig 1 to Rig 2. · '+enCatalog['job.incompatible']);
});
test('#743 historical parts issues stay publication-bound on swap and rollback',async()=>{
 const h=harness(),a=prepared(1,true),b=prepared(2,true);
 const legacy=fixtureAct('parts-verdict');
 if(legacy.kind!=='parts-verdict')throw new Error('Expected a Parts verdict fixture');
 const region={x:0,y:0,width:2,height:2},sha256='a'.repeat(64);
 const first:PartsIssue={id:'first',schema:'rig-review-parts-comment/2',summary:'Earlier source seam',
  parts:[{name:'body',imageHash:sha256}],sourceHash:a.display.publication.source.sourceHash,rigRegion:region,imageRegion:region,
  view:{mode:'item',camera:{zoom:1,center:{x:1,y:1},viewport:{width:2,height:2}},cameraSync:false,referenceCamera:null,
   background:'checker',alpha:false,footprints:false,mesh:false},
  crop:{path:'comment-crops/'+sha256+'.png',sha256,width:2,height:2},nativeCrop:null};
 const second:PartsIssue={...first,id:'second',summary:'Current source seam',sourceHash:b.display.publication.source.sourceHash};
 const {summary,...anchor}=second;
 const saved=(p:JobRigScreenPrepared,act:ActV3):PendingAskV3&{act:ActV3}=>{
  const {publicationId,source}=p.display.publication;
  return {askId:act.askId!,publicationId,source,status:'answered',subject:{kind:'parts-verdict',draftId:'draft-one'},act};
 };
 const oldAct:JobPartsVerdictAct={...legacy,schema:'rig-review/act@5',value:{verdict:'changes-requested',words:'',issues:[first]}};
 const newAct:JobCommentsAct={...legacy,schema:'rig-review/act@6',askId:'later-verdict',value:{verdict:'changes-requested',
  comments:[{text:'General comment'},{text:summary,anchor}]}};
 h.pending.push(saved(a,oldAct),saved(b,newAct));
 const initial=h.view.commit(a);await h.view.painted(a,new AbortController().signal);initial.finalize();
 const read=()=>rigHost()!.read('/api/session','GET');
 expect(await read()).toEqual({subject:'parts',issues:[first]});
 const swap=h.view.commit(b);await h.view.painted(b,new AbortController().signal);
 expect(await read()).toEqual({subject:'parts',issues:[second]});
 await swap.rollback();
 expect(await read()).toEqual({subject:'parts',issues:[first]});
});

test('#743 main caller rebinds only navigation; missing selection clears Solo and preserves camera/reference/time',async()=>{
 const main=controllerSource('record-screen','inspection-screen');
 const body=main.slice(main.indexOf('async function restorePublicationNavigation()'),main.indexOf('/** Only live, unrecorded authoring effects'));
 const helperStart=main.indexOf('function inspectionTimeLimit(');expect(helperStart).toBeGreaterThan(0);
 const helper=main.slice(helperStart,main.indexOf('async function prepareInspection(',helperStart));
 const {Transpiler}=await import('bun');const js=new Transpiler({loader:'ts'}).transformSync(helper+body);
 for(const missing of [false,true]){
  let restored:any,notice=false,saves=0;
  const binding={mode:'single',sourceHash:'b'.repeat(64),rigs:['c'.repeat(64)]};
  const bookmark={binding:{...binding,sourceHash:'a'.repeat(64)},animation:'idle',time:.625,view:{cameras:{rig:{zoom:2,center:{x:12,y:34}},reference:null}},selection:{part:{side:'single',slot:'sleeve',mode:'solo',identity:{skin:'old-skin',attachment:'old-art'}},reference:'painting',partSet:'gone',axis:{id:'gone',value:1},turn:{schema:'rig-review-turn/1',values:{yaw:1}},person:'gone'}};
  const state=await new Function('host','partsOnly','parts','data','assets','inspectionBinding','restoreInspection','persistence','message','tr','player','turnPad','inspectionReferenceInfo',`const activeScene=()=>undefined;let navigationMissing=false;${js};return restorePublicationNavigation().then(()=>navigationMissing);`)(
   {navigation:{subject:'rig',bookmark}},false,{validate(){if(missing)throw Error('missing');}},
   {manifest:{references:[{id:'painting'}],checkpoints:[],axes:[]}}, {animations:[{name:'idle',duration:10}]},()=>binding,async(value:any)=>{restored=value;},{save(){saves++;}},()=>{notice=true;},String,{sets:()=>[]},null,async()=>({people:[],duration:null}));
  expect(restored.binding).toEqual(binding);expect(bookmark.binding.sourceHash).toBe('a'.repeat(64));expect(restored.time).toBe(.625);expect(restored.view).toEqual(bookmark.view);expect(restored.selection.reference).toBe('painting');
  expect(restored.selection.part).toEqual(missing?null:{side:'single',slot:'sleeve',mode:'solo'});expect(restored.selection.part?.identity).toBeUndefined();expect(restored.selection.partSet).toBeNull();expect(restored.selection.axis).toBeNull();expect(restored.selection.person).toBeNull();expect(restored.selection.turn).toBeUndefined();expect(state).toBe(true);expect(notice).toBe(true);expect(saves).toBe(1);
 }
});

for(const scenario of [
 {name:'same idle shortens from at least 8 seconds to 2',clip:2,referenceType:'image',referenceDuration:null,time:8,expected:0,missing:true},
 {name:'same idle remains 8 seconds and keeps endpoint',clip:8,referenceType:'image',referenceDuration:null,time:8,expected:8,missing:false},
 {name:'video reference is shorter than the clip',clip:10,referenceType:'video',referenceDuration:2,time:8,expected:0,missing:true},
 {name:'clip is shorter than the video reference',clip:2,referenceType:'video',referenceDuration:10,time:8,expected:0,missing:true},
 {name:'pose reference duration does not shorten a named clip',clip:10,referenceType:'pose',referenceDuration:2,time:8,expected:8,missing:false},
 {name:'no selected clip uses reference duration',clip:null,referenceType:'video',referenceDuration:2,time:8,expected:0,missing:true},
 {name:'null inspection time remains null',clip:2,referenceType:'video',referenceDuration:1,time:null,expected:null,missing:false},
 {name:'negative carried time resets before validation',clip:2,referenceType:'image',referenceDuration:null,time:-1,expected:0,missing:true},
 {name:'negative duration keeps the existing unbounded upper check',clip:-1,referenceType:'image',referenceDuration:null,time:8,expected:8,missing:false},
 {name:'implicit selected video uses the same reference minimum',clip:10,referenceType:'video',referenceDuration:2,time:8,expected:0,missing:true,implicitReference:true},
])test('#743 carried publication time: '+scenario.name,async()=>{
 const main=controllerSource('record-screen','inspection-screen');
 const restore=main.slice(main.indexOf('async function restorePublicationNavigation()'),main.indexOf('/** Only live, unrecorded authoring effects'));
 const prepare=main.slice(main.indexOf('async function prepareInspection('),main.indexOf('async function applyInspection('));
 const helperStart=main.indexOf('function inspectionTimeLimit(');
 expect(helperStart).toBeGreaterThan(0);
 const helper=main.slice(helperStart,main.indexOf('async function prepareInspection(',helperStart));
 const js=new Bun.Transpiler({loader:'ts'}).transformSync(helper+prepare+restore);
 const binding={mode:'single',sourceHash:'b'.repeat(64),rigs:['c'.repeat(64)]};
 const bookmark={binding:{...binding,sourceHash:'a'.repeat(64)},animation:scenario.clip===null?null:'idle',time:scenario.time,
  view:{cameras:{rig:{zoom:2,center:{x:12,y:34}},reference:{zoom:3,center:{x:56,y:78}}}},
  selection:{part:{side:'single',slot:'sleeve',mode:'solo'},...scenario.implicitReference?{}:{reference:'reference'}}};
 const result:{restored?:any;notices:string[];saves:number}={notices:[],saves:0};
 const scope={host:{navigation:{subject:'rig',bookmark}},partsOnly:false,parts:{validate(){}},
  data:{manifest:{references:[{id:'reference',type:scenario.referenceType}],checkpoints:[],axes:[]}},
  assets:{animations:scenario.clip===null?[]:[{name:'idle',duration:scenario.clip}]},inspectionBinding:()=>binding,
  persistence:{save(){result.saves++;}},message:(value:string)=>result.notices.push(value),tr:String,
  player:{sets:()=>[]},turnPad:null,select:()=>({value:'reference'}),
  inspectionReferenceInfo:async()=>({width:100,height:100,duration:scenario.referenceDuration,people:[]}),result};
 // Execute the actual validator on the normalized bookmark: an out-of-range restore must reject the old implementation.
 const validate=await new Function('scope',`with(scope){const activeScene=()=>undefined;let navigationMissing=false;${js};async function restoreInspection(bookmark,signal){await prepareInspection(bookmark,signal);result.restored=structuredClone(bookmark);}return restorePublicationNavigation().then(()=>{result.missing=navigationMissing;return prepareInspection;});}`)(scope);
 if(scenario.missing)await expect(validate(bookmark,new AbortController().signal)).rejects.toThrow('Saved inspection time is outside the selected clip/reference');
 else await validate(bookmark,new AbortController().signal);
 expect(result.restored.time).toBe(scenario.expected);expect((result as any).missing).toBe(scenario.missing);
 expect(result.notices).toEqual(scenario.missing?['job.incompatible']:[]);expect(result.saves).toBe(1);
 expect(result.restored.animation).toBe(bookmark.animation);expect(result.restored.binding).toEqual(binding);
 expect(bookmark.binding.sourceHash).toBe('a'.repeat(64));expect(bookmark.time).toBe(scenario.time);
 expect(result.restored.selection).toEqual(bookmark.selection);expect(result.restored.view).toEqual(bookmark.view);
});

test('#743 parts caller keeps named selection, Solo, both numeric cameras and layout; a removed part clears only selection',async()=>{
 const source=controllerSource('record-screen');const body=source.slice(source.indexOf('async function restorePublicationNavigation()'),source.indexOf('/** Only live, unrecorded authoring effects'));
 const {Transpiler}=await import('bun');const js=new Transpiler({loader:'ts'}).transformSync(body);
 for(const missing of [false,true]){
  const writes:any[]=[],selected:any[]=[],solo:any[]=[],camera={cameras:{rig:{center:{x:12,y:34},zoom:2},reference:{center:{x:56,y:78},zoom:3}},cameraSync:false};let paints=0;
  const result=await new Function('host','partsSubject','api','parts','viewport','renderLayout','fitCamera','message','tr',`let view='rig',navigationMissing=false;${js};return restorePublicationNavigation().then(()=>({view,navigationMissing}));`)(
   {navigation:{subject:'parts',part:'sleeve',solo:true,view:'compare',camera}},
   {select:(value:any)=>selected.push(value),isolate:(value:any)=>solo.push(value),paint:async()=>{paints++;}},async()=>({parts:{items:missing?[]:[{name:'sleeve'}]}}),{refreshImages(){}},
   {cancelFit(){},state:{},writeCamera:(target:any,value:any)=>writes.push([target,value])},()=>{},()=>{},()=>{},String);
  expect(selected).toEqual([missing?null:'sleeve']);expect(solo).toEqual([!missing]);expect(writes).toEqual([['rig',camera.cameras.rig],['reference',camera.cameras.reference]]);expect(paints).toBe(1);expect(result).toEqual({view:'compare',navigationMissing:missing});
 }
});

test('#743 rollback resume waits for workspace redocking and persistence before reporting ready',async()=>{
 const source=await Bun.file(new URL('../web/main.ts',import.meta.url)).text();const body=source.slice(source.indexOf('async function resumeScreen()'),source.indexOf('function disposeScreen()'));
 const {Transpiler}=await import('bun');const js=new Transpiler({loader:'ts'}).transformSync(body);
 for(const recordWithoutPicture of [false,true]){
 const queue:Function[]=[],events:string[]=[],screenRoot={inert:false},document={body:{dataset:{ready:'true'} as Record<string,string>,removeAttribute(name:string){if(name==='data-ready')delete this.dataset.ready;}}};let docked=false;
 const resume=new Function('editorWindow','document','screenRoot','workspace','setupPersistence','requestAnimationFrame','cancelAnimationFrame','tick','host',`let disposed=false,suspended=true,partsOnly=false,frameHandle=0;const managed=false,publicEditor={},rigActState={jobProgress:null},markScreenReady=()=>{document.body.dataset.ready='true';};${js};return resumeScreen;`)(
  {},document,screenRoot,{settle(){return new Promise<void>(resolve=>queue.push(()=>{docked=true;events.push('docked');resolve();}));}},async()=>{if(!docked)throw Error('Missing UI element: feedback-target-name');events.push('persistence');},(fn:Function)=>{queue.push(fn);return queue.length;},()=>{},()=>{},recordWithoutPicture?{record:{hasPicture:false}}:null);
 const done=resume();let complete=false;const completed=Promise.resolve(done).then(()=>{complete=true;});
 expect(document.body.dataset.ready).toBeUndefined();expect(screenRoot.inert).toBe(true);
 for(let i=0;i<6&&!complete;i++){for(const task of queue.splice(0))task();await Promise.resolve();}
 await completed;expect(events).toEqual(recordWithoutPicture?['docked']:['docked','persistence']);expect(document.body.dataset.ready).toBe('true');expect(screenRoot.inert).toBe(false);
 }
});

test('#743 scoped element lookup resolves only the mount root or its owned workspace portals',async()=>{
 const source=await Bun.file(new URL('../web/main.ts',import.meta.url)).text(),body=source.slice(source.indexOf('const lookup='),source.indexOf('const screenDom='))
  +source.slice(source.indexOf('const el = <'),source.indexOf('const input ='));
 const {Transpiler}=await import('bun');const js=new Transpiler({loader:'ts'}).transformSync(body),own={id:'feedback-target-name'},other={id:'other-source-only'};
 const lookup=new Function('screenRoot','workspace','document','paired','CSS',js+';return el;')({querySelector:()=>null},{element:(id:string)=>id===own.id?own:null},{getElementById:()=>other},false,{escape:String});
 expect(lookup(own.id)).toBe(own);expect(()=>lookup(other.id)).toThrow('Missing UI element: other-source-only');
});

test('#743 failed candidate painting awaits prior source resume before returning the load failure',async()=>{
 let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;}),h=harness(()=>gate),a=prepared(1);
 const first=h.view.commit(a);await h.view.painted(a,new AbortController().signal);first.finalize();
 h.fail();const transaction=h.view.commit(prepared(2));let complete=false;
 const failed=h.view.painted(prepared(2),new AbortController().signal).then(()=>{throw Error('expected refusal');},error=>{complete=true;return String(error);});
 for(let i=0;i<6;i++)await Promise.resolve();expect(h.events).toContain('resume 1');expect(complete).toBe(false);
 release();expect(await failed).toContain('candidate load failed');await transaction.rollback();expect(h.events.filter(value=>value==='resume 1')).toHaveLength(1);expect(h.view.mounted()).toBe(a);
});

test('#743 window replacement keeps preparing until asynchronous rollback restoration completes',async()=>{
 let release!:()=>void,entered!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;}),started=new Promise<void>(resolve=>{entered=resolve;}),display=fixturePublication();
 const window=createJobWindow({jobId:'window-fixture',pageId:'page',transport:{readPublication:async()=>({ok:true,value:display}),acknowledge:async()=>({ok:false,error:{code:'JOB_DISPLAY_MISMATCH',message:'planted acknowledgment refusal'}}),submit:async()=>{throw Error('not used');}},
  adapter:{prepare:async()=>display,captureDraft:()=>null,commit:()=>({async rollback(){entered();await gate;},finalize(){}}),painted:async()=>{},discard(){},changed(){}}});
 const pending=window.replace(display.publication);await started;expect(window.state().preparing).toBe(true);release();await pending;expect(window.state().preparing).toBe(false);expect(window.state().error).toBe('JOB_DISPLAY_MISMATCH');window.stop();
});


test('#743 no-picture record attaches owned lifecycle only after asynchronous workspace readiness',async()=>{
 const source=controllerSource('record-screen');
 const body=source.slice(source.indexOf('async function startRecord('),source.indexOf('/** #1041 B: checkpoint, signoff and plan-approval forms'));
 const js=new Bun.Transpiler({loader:'ts'}).transformSync(body),events:string[]=[],disposers:Function[]=[];
 let settle!:()=>void,attached:any;
 const commentButton={disabled:true},stageCommentButton={disabled:true};let commentsSetup=0;
 const document={body:{dataset:{} as Record<string,string>},querySelectorAll:()=>[]};
 const cameraButtons=Array.from({length:4},()=>({disabled:false}));
 const chooseInspectionView=()=>{};
 const suspend=()=>{},resume=async()=>{},dispose=()=>{};
 const scope={document,screenDom:document,markScreenReady(){document.body.dataset.ready='true';},host:{record:{label:'Plan',sourceHash:'a'.repeat(64),hasPicture:false},attach(screen:unknown){attached=screen;events.push('attached');},displayed(){expect(document.body.dataset.ready).toBe('true');events.push('displayed');}},
  readOnly:null,actReadOnly:null,access:{capability:"owner"},readOnlyReason,rigInput:null,referenceInput:null,parts:null,disposed:false,tr:String,
  controls:{zoomButtons:cameraButtons.slice(0,3),nativeOne:cameraButtons[3],replaceViewSwitch(config:{disabled:boolean}){
   expect(config.disabled).toBe(true);return ()=>{};
  }},chooseInspectionView,inspectionViewSwitch(callback:()=>void,partsSetup:boolean){
   expect(callback).toBe(chooseInspectionView);expect(partsSetup).toBe(true);return {};
  },
  bindWorkspace(){},bindInspector(){},renderLayout(){},text(){},message(){},el:()=>({hidden:false,children:[]}),
  restoreRecordComments(){},showRecordComments(){},setupComments(){commentsSetup++;},rigInspector:{comments:{button:commentButton}},button:()=>stageCommentButton,
  PartExplorer:class{},workspace:{settle:()=>new Promise<void>(resolve=>{settle=resolve;})},
  viewport:{observeResize:()=>({disconnect:()=>events.push('disconnected')})},viewDisposers:disposers,
  renderRecordForms(){},renderPendingSubjects(){},setJobProgress(){},syncJobActRow(){},suspendScreen:suspend,resumeScreen:resume,disposeScreen:dispose};
 const run=new Function('scope',`with(scope){${js};return startRecord();}`);
 const pending=run(scope);expect(attached).toBeUndefined();expect(document.body.dataset.ready).toBeUndefined();
 settle();await pending;expect(events).toEqual(['attached','displayed']);
 expect(cameraButtons.every(button=>button.disabled)).toBe(true);
 expect(commentsSetup).toBe(1);expect(commentButton.disabled).toBe(false);expect(stageCommentButton.disabled).toBe(false);
 expect(attached.suspend).toBe(suspend);expect(attached.resume).toBe(resume);expect(attached.dispose).toBe(dispose);
 expect(attached.syncActRow).toBe(scope.syncJobActRow);
 expect(attached.navigation).toBeUndefined();expect(attached.incompatible).toBeUndefined();expect(attached.recordForms).toBe(scope.renderRecordForms);
 for(const close of disposers)close();expect(events.at(-1)).toBe('disconnected');
});

test('#784 record comment restoration does not arm the unrelated package beforeunload gate',async()=>{
 const main=controllerSource('record-screen'),start=main.indexOf('function setupComments():void {');
 const prefix=main.slice(start+'function setupComments():void {'.length,main.indexOf(' comments=bindStageComments',start));
 for(const kind of ['record','direction'] as const){
  const rows:unknown[]=[],scope={host:{[kind]:{}},recordComments:rows,dirty:false,restoreRecordComments(){rows.push({summary:'retained point'});}};
  new Function('scope',`with(scope){${prefix}}`)(scope);
  expect(rows).toEqual([{summary:'retained point'}]);expect(scope.dirty).toBe(kind==='direction');
 }
});

test('#784 reference video startup reuses media readiness without forcing a new control frame callback',async()=>{
 const main=await Bun.file(new URL('../web/main.ts',import.meta.url)).text(),start=main.indexOf('      if(!player&&video){');
 const body=main.slice(start,main.indexOf("      if(!player&&(data.manifest.model",start));
 const run=new Function('scope',`with(scope){return (async()=>{${new Bun.Transpiler({loader:'ts'}).transformSync(body)}})();}`);
 for(const ready of [0,2]){
  const calls:string[]=[],video={readyState:ready,seeking:ready===0,currentTime:0},scope={player:null,video,time:0,lifecycle:new AbortController(),referenceInput:{state:'pending'},waitReferenceMetadata:async()=>{calls.push('metadata');video.readyState=Math.max(1,video.readyState);},mediaReady:async(_video:unknown,event:string)=>{calls.push(event);if(event==='loadeddata')video.readyState=2;else video.seeking=false;},setReferenceInput(value:{state:string}){scope.referenceInput=value;}};
  await run(scope);expect(scope.referenceInput.state).toBe('loaded');expect(video.currentTime).toBe(0);expect(calls).toEqual(ready===0?['metadata','loadeddata','seeked']:['metadata']);
 }
});

for(const failure of ['prepare','paint','ack'] as const)test('#904 first '+failure+' failure restores an empty host and retries the same publication',async()=>{
 let nodes:unknown[]=[{id:'app'}],loads=0,disposals=0,fail=true,acks=0;
 Object.defineProperty(globalThis,'location',{configurable:true,value:{pathname:'/jobs/window-fixture/'}});
 Object.defineProperty(globalThis,'document',{configurable:true,value:{title:'Waiting',createElement:()=>({id:''})}});
 let window:ReturnType<typeof createJobWindow<JobRigScreenPrepared>>;
 const candidate=prepared(1);
 const screen=createJobRigScreen({host:{get childNodes(){return nodes;},replaceChildren(...next:unknown[]){nodes=next;}} as unknown as HTMLElement,
  pageId:'page',access:{capability:'fixture',headers:()=>new Headers()},window:{state:()=>window.state(),submit:input=>window.submit(input)},
  routes:display=>({entry:'http://127.0.0.1'+display.routes.entry,api:path=>path}),refusal:String,translate:key=>key,
  async load(){
   loads++;const host=rigHost()!;expect(host.waiting).toBe(true);let consumed=false,disposed=false;
   const dispose=()=>{if(!disposed){disposed=true;disposals++;}};
   host.attach({message(){},dispose,publish(next){
    if(consumed)throw Error('waiting continuation already consumed');consumed=true;
    next.attach({message(){},dispose});
    if(fail&&failure==='paint')next.failed(Error('planted first paint failure'));else next.displayed();
   }});
  }});
 window=createJobWindow({jobId:'window-fixture',pageId:'page',transport:{
  readPublication:async()=>({ok:true,value:candidate.display}),
  acknowledge:async()=>{acks++;return fail&&failure==='ack'?{ok:false,error:{code:'JOB_DISPLAY_MISMATCH',message:'planted ack'}}:{ok:true,value:{publicationId:candidate.display.publication.publicationId,pageId:'page',displayedNonce:'retry-nonce'}};},
  submit:async()=>{throw Error('inspection cannot submit');}},adapter:{
   prepare:async()=>{if(fail&&failure==='prepare')throw Error('planted preparation failure');return candidate;},captureDraft:()=>null,
   commit:value=>screen.commit(value),painted:(value,signal)=>screen.painted(value,signal),discard(){},changed(){}
  }});
 await screen.waiting();const waitingNodes=nodes;
 await window.replace(candidate.display.publication);
 expect(window.state().displayed).toBeNull();expect(window.state().receipt).toBeNull();expect(screen.mounted()).toBeNull();expect(rigHost()!.waiting).toBe(true);
 expect(loads).toBe(failure==='prepare'?1:2);expect(disposals).toBe(failure==='prepare'?0:1);
 fail=false;await window.replace(candidate.display.publication);
 expect(window.state().error).toBeNull();expect(window.state().receipt?.displayedNonce).toBe('retry-nonce');
 expect(screen.mounted()).toBe(candidate);expect(rigHost()!.access.key).toBe(candidate.display.publication.instanceKey);
 expect(nodes).toEqual(waitingNodes);expect(loads).toBe(failure==='prepare'?1:2);expect(acks).toBe(failure==='ack'?2:1);
 window.stop();
});
