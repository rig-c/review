import {suiteControllerSource} from './helpers/suite-controller-source.ts';
import {expect} from 'bun:test';
import {readFile} from 'node:fs/promises';
import {encodeBookmark,decodeBookmark,parseBookmark,numericCamera,InspectionDraftStore,sessionFingerprint,recoverSession,inspectionLink,restoreTransaction,type InspectionBinding,type InspectionBookmark,type LocalInspectionDraft} from '../web/inspection-persistence.ts';

export const controllerSource=suiteControllerSource();

export const binding:InspectionBinding={mode:'single',sourceHash:'a'.repeat(64),rigs:['b'.repeat(64)]};
export const camera=numericCamera('world',{x:10,y:20},2,2,800,600)!;
export const bookmark=():InspectionBookmark=>({schema:'rig-review-inspection/1',binding,animation:'idle',time:.5,theme:'light',layers:{images:true,meshes:true,bones:false},view:{schema:'rig-review-view/1',cameras:{rig:camera,a:null,b:null,reference:null}},selection:{workspace:'modeling',view:'rig',reference:'original',checkpoint:null,person:'사람',inspector:'rig',partSet:null,axis:null}});
export class MemoryStorage implements Storage {
 values=new Map<string,string>();get length(){return this.values.size;}getItem(k:string){return this.values.get(k)??null;}setItem(k:string,v:string){this.values.set(k,v);}removeItem(k:string){this.values.delete(k);}key(i:number){return [...this.values.keys()][i]??null;}clear(){throw new Error('Global storage clear is forbidden');}
}
export const baseline={id:'rig',revision:'1',sourceHash:binding.sourceHash,status:'pending',feedback:[],feedbackWarnings:[],updatedAt:null,reviewedSource:{rig:{sha256:'b'.repeat(64)}}};
export const draft=():LocalInspectionDraft=>({schema:'rig-review-local-draft/1',sourceHash:binding.sourceHash,baseline:'c'.repeat(64),savedAt:'2026-10-18T08:00:00.000Z',reviewDirty:true,bookmark:bookmark(),inputs:{'feedback-summary':{value:'Keep this unadded text'},'feedback-start':{value:'12'},'feedback-end':{value:'18'},'review-status':{value:'approved'},'radio:outcome:fail':{value:'fail',checked:true}},session:{...baseline,status:'approved'},ui:{reportPage:2}});

// Reuse only immutable source text. Each probe creates its own storage, controls and connection.
async function readPersistenceSource(){
 const source=await readFile(new URL('../web/inspection-persistence.ts',import.meta.url),'utf8');
 const controls=(await readFile(new URL('../web/view-controls.ts',import.meta.url),'utf8')).split('export type ThemePreference')[0]!.replace(/^import .*\n/gm,'').replaceAll('export const','const');
 const inputs=source.slice(source.indexOf('export function captureInputs('),source.indexOf('function parseInputs(')).replaceAll('export function','function');
 const connect=source.slice(source.indexOf('export async function connectInspectionPersistence')).replace('export async function','async function');
 const ids=source.slice(source.indexOf('const viewInputIds='),source.indexOf('/** Restore once'));
 return {inputs,connect,ids,controls};
}
let persistence:ReturnType<typeof readPersistenceSource>|undefined;
const persistenceSource=()=>persistence??=readPersistenceSource();

export async function openFormCoordinator(saved:LocalInspectionDraft,explicit:InspectionBookmark|null,options:{storage?:MemoryStorage;factory?:IDBFactory|null}={}){
 const {inputs,connect,ids,controls}=await persistenceSource();
 const main=await readFile(new URL('../web/pair-screen.ts',import.meta.url),'utf8'),pair=await readFile(new URL('../web/pair-transport.ts',import.meta.url),'utf8');
 const begin=main.indexOf('afterInputs:()=>{',main.indexOf('async function connectPairPersistence(')),end=main.indexOf(',\n  onConflict:',begin);
 const audio=pair.split('\n').find(line=>line.includes('const restoreAudio='));
 if(begin<0||end<begin||!audio)throw new Error('pair restored-input action missing');
 const action=main.slice(begin+'afterInputs:'.length,end);
 const script=`async function open(deps){const {InspectionDraftStore:Base,storage,factory,saved,explicit,baseline,binding,bookmark,sessionFingerprint,recoverSession,decodeBookmark,encodeBookmark,parseBookmark,inspectionLink,restoreTransaction}=deps;
 class HTMLInputElement{hasAttribute(name){return name==='data-app-preference'&&this.id.startsWith('settings-');}constructor(id,type,value,checked=false){Object.assign(this,{id,type,value,checked,name:''});}}class HTMLSelectElement{hasAttribute(name){return name==='data-app-preference'&&this.id.startsWith('settings-');}constructor(id,value,values){this.id=id;this.value=value;this.options=values.map(value=>({value}));}}class HTMLTextAreaElement{}
 const nodes=[new HTMLInputElement('settings-sync','checkbox','on',false),new HTMLInputElement('camera-sync','checkbox','on',false),new HTMLInputElement('reference-audio','checkbox','on',false),new HTMLSelectElement('part-set','','alternate old'.split(' ')),new HTMLInputElement('target-name','text','server target'),new HTMLSelectElement('status','pending',['pending','approved'])],video={muted:true},CSS={escape:value=>value};
 const notice={children:[],replaceChildren(){this.children=[];},append(button){this.children.push(button);}},document={hidden:false,body:{inert:false},getElementById:id=>id==='draft-recovery'?notice:null,querySelectorAll:selector=>selector==='#draft-recovery,#review-draft-recovery'?[notice]:nodes,querySelector:selector=>nodes.find(n=>'#'+n.id===selector),createElement:()=>({type:'',textContent:'',onclick:null,append(){}})};
 const window=new EventTarget(),location=new URL('http://127.0.0.1:1234/'+(explicit?encodeBookmark(explicit):'')),history={replaceState(_state,_unused,value){const url=new URL(value);location.href=url.href;location.hash=url.hash;}},navigator={clipboard:{writeText:async()=>{}}};
 const InspectionDraftStore=class extends Base{constructor(scope,binding,warn){super(scope,binding,warn,storage,Date.now,factory);}};
 await new InspectionDraftStore('single:rig',binding,()=>{}).write(saved);
 let current=structuredClone(baseline),dirty=false,conflict=false,restores=0,preset='',displayedTime=null;const held=new Map(),calls=[];const messages=[],input=id=>nodes.find(n=>n.id===id);
 ${audio}
 const transport={restoreAudio},renderChest=()=>{},restoreEnvironment=()=>{};
 const afterInputs=${action};
 ${controls}\n${ids}\n${inputs}\n${connect}
 const connection=await connectInspectionPersistence({scope:'single:rig',binding,baseline,session:()=>current,reviewDirty:()=>dirty,restoreSession:(value,isDirty)=>{current=value;dirty=isDirty;restores++;},bookmark:()=>{const value=explicit??bookmark;return {...value,time:displayedTime??value.time,selection:{...value.selection,partSet:preset}};},restoreBookmark:async(value,signal)=>{await restoreTransaction(async()=>{},()=>({preset,displayedTime}),async()=>{calls.push(value.time);preset=value.selection.partSet??'';input('part-set').value=preset;input('camera-sync').checked=value.view.cameraSync??false;const gate=held.get(value.time);if(gate)await gate.promise;if(signal.aborted)throw new Error('RESTORE_SUPERSEDED');displayedTime=value.time;},async previous=>{preset=previous.preset;displayedTime=previous.displayedTime;input('part-set').value=preset;});},ui:()=>({}),restoreUI:()=>{},afterInputs,onConflict:value=>{conflict=value;},onStatus:value=>messages.push(value)});
 return {connection,edit:(value,isDirty)=>{current=value;dirty=isDirty;},savedFields:()=>Object.keys(JSON.parse(storage.getItem('rig-review-draft/1:single:rig:'+binding.sourceHash)).inputs),url:()=>location.href,state:()=>({current,dirty,conflict,restores,preset,presetWidget:input('part-set').value,settingsSync:input('settings-sync').checked,syncWidget:input('camera-sync').checked,muted:video.muted,audioChecked:input('reference-audio').checked,displayedTime,inert:document.body.inert,calls:[...calls],target:input('target-name').value}),hold:time=>{let release;const promise=new Promise(resolve=>release=resolve);held.set(time,{promise,release});},release:time=>held.get(time).release(),navigate:(value,event='hashchange')=>{location.hash=typeof value==='string'?value:encodeBookmark(value);location.href='http://127.0.0.1:1234/'+location.hash;window.dispatchEvent(new Event(event));},buttons:()=>notice.children.map(b=>b.textContent),click:label=>{const b=notice.children.find(b=>b.textContent===label);if(!b)throw new Error('missing recovery action');return b.onclick();},messages};}`;
 const code=new Bun.Transpiler({loader:'ts',target:'bun'}).transformSync(script),storage=options.storage??new MemoryStorage(),factory=options.factory??null;
 return await new Function('deps',code+';return open(deps);')({InspectionDraftStore,storage,factory,saved,explicit,baseline,binding,bookmark:bookmark(),sessionFingerprint,recoverSession,decodeBookmark,encodeBookmark,parseBookmark,inspectionLink,restoreTransaction}) as {connection:{dispose():void;save():void;submitted(session:unknown):Promise<void>;restoring():boolean};edit(value:typeof baseline,isDirty:boolean):void;savedFields():string[];url():string;navigate(value:InspectionBookmark|string,event?:string):void;hold(time:number):void;release(time:number):void;state():{current:typeof baseline;dirty:boolean;conflict:boolean;restores:number;preset:string;presetWidget:string;settingsSync:boolean;syncWidget:boolean;muted:boolean;audioChecked:boolean;displayedTime:number|null;inert:boolean;calls:number[];target:string};buttons():string[];click(label:string):Promise<void>|void;messages:string[]};
}

export const singleSession=(viewer='0.2.0',runtime='0.3.0')=>({
 id:'rig',revision:'1',sourceHash:binding.sourceHash,status:'pending',
 checkpoints:{idle:{outcome:'pending',note:''}},feedback:[] as unknown[],feedbackWarnings:[] as unknown[],updatedAt:null as string|null,
 reviewedSource:{packageRevision:'1',rig:{path:'rig.json',sha256:'b'.repeat(64)},motion:{path:'motion.json',sha256:'e'.repeat(64)},viewerVersion:viewer,runtimeVersion:runtime},
 referenceBinding:null,
});
export async function compareSession(viewer='0.2.0',runtime='0.3.0'){
 const side=(id:string,rig:string)=>({id,revision:'1',sourceHash:rig,reviewedSource:{packageRevision:'1',rig:{path:'rig.json',sha256:rig},motion:{path:'motion.json',sha256:'e'.repeat(64)},viewerVersion:viewer,runtimeVersion:runtime}});
 const compareBinding={schema:'rig-review-compare/1' as const,a:side('rig-a','b'.repeat(64)),b:side('rig-b','c'.repeat(64)),reference:{path:'ref.mp4',name:'ref.mp4',sha256:'f'.repeat(64)},animation:'idle'};
 const sourceHash=await sessionFingerprint(compareBinding);
 return {id:`compare-${sourceHash.slice(0,16)}`,revision:'1:1',sourceHash,binding:compareBinding,status:'pending',feedback:[] as unknown[],feedbackWarnings:[] as unknown[],updatedAt:null as string|null};
}
export const feedbackItem=(summary='Left sleeve clips at peak')=>({id:'f-1',frameStart:2,frameEnd:6,target:{kind:'slot',name:'sleeve_l'},category:'defect',summary,context:{animation:'idle'}});

export async function openDraftReopenScenario(opts:{
 mode:'single'|'compare';
 saved:LocalInspectionDraft;
 savedBinding?:InspectionBinding;
 currentBaseline:Record<string,unknown>;
 currentBinding:InspectionBinding;
 legacyMain?:boolean;
 corruptStored?:boolean;
 existingStorage?:MemoryStorage;
 designation?:URL;
}){
 const {inputs,ids,controls,connect:currentConnect}=await persistenceSource();
 let connect=currentConnect;
 if(opts.legacyMain){
  const mutations=[
   ["let draft=await store.read(session=>recover(session,adapter.baseline)!==null);","const draft=await store.read();" ],
   ["const notices=[...inputRoot.querySelectorAll<HTMLElement>('#draft-recovery,#review-draft-recovery')];","const notices=[document.getElementById('draft-recovery')].filter((node):node is HTMLElement=>node!==null);" ],
   ["const prior=recovered?recover(adapter.baseline,draft.session as T):null;\n  sameBaseline=draft.baseline===baseline||(prior!==null&&draft.baseline===await sessionFingerprint(prior));\n  signal?.throwIfAborted();\n  if(!draft.reviewDirty&&(!sameBaseline||!recovered||draft.baseline!==baseline)){await store.clear();draft=null;recovered=null;}","sameBaseline=draft.baseline===baseline;\n  signal?.throwIfAborted();" ],
   ["status(recovered?'Saved local draft conflicts with the current submitted review. Server status is unchanged; download it or explicitly recover as pending.':'Saved local draft conflicts with the current submitted review. Server status is unchanged; download or discard it.');","status('Saved local draft conflicts with the current submitted review. Server status is unchanged; download it or explicitly recover as pending.');" ],
  ] as const;
  for(const [original,planted]of mutations){
   expect(connect.split(original)).toHaveLength(2);
   connect=connect.replace(original,planted);
  }
 }
 const legacyRecover=(value:unknown,base:typeof baseline):typeof baseline|null=>{
  if(!value||typeof value!=='object'||Array.isArray(value))return null;const o=value as Record<string,unknown>;for(const key of Object.keys(o))if(!Object.keys(base).includes(key))return null;
  for(const k of ['id','revision','sourceHash','reviewedSource','referenceBinding','binding'])if(JSON.stringify(o[k])!==JSON.stringify((base as Record<string,unknown>)[k]))return null;
  return recoverSession(value,base);
 };
 const scope=opts.mode==='single'?`single:rig:${opts.currentBinding.sourceHash}`:`compare:rig-a:${'b'.repeat(64)}:rig-b:${'c'.repeat(64)}`;
 const storage=opts.existingStorage??new MemoryStorage();
 if(!opts.existingStorage)await new InspectionDraftStore(scope,opts.savedBinding??opts.currentBinding,()=>{},storage).write(opts.saved);
 if(opts.corruptStored)for(const key of storage.values.keys())if(key.startsWith('rig-review-draft/1:'))storage.setItem(key,'{corrupt saved draft');
 const script=`async function open(deps){const {InspectionDraftStore:Base,storage,scope,currentBaseline,currentBinding,bookmark,sessionFingerprint,recoverSession,decodeBookmark,encodeBookmark,parseBookmark,inspectionLink,restoreTransaction,mode,designation}=deps;
 class HTMLInputElement{hasAttribute(name){return name==='data-app-preference'&&this.id.startsWith('settings-');}constructor(id,type,value,checked=false){Object.assign(this,{id,type,value,checked,name:''});}}class HTMLSelectElement{hasAttribute(name){return name==='data-app-preference'&&this.id.startsWith('settings-');}constructor(id,value,values){this.id=id;this.value=value;this.options=values.map(value=>({value}));}}class HTMLTextAreaElement{hasAttribute(){return false;}constructor(id,value=''){this.id=id;this.value=value;}}
 const nodes=[new HTMLSelectElement('review-status',currentBaseline.status,['pending','approved','changes-requested']),new HTMLSelectElement('status',currentBaseline.status,['pending','approved','changes-requested']),new HTMLTextAreaElement('checkpoint-note',''),new HTMLInputElement('feedback-summary','text',''),new HTMLInputElement('summary','text','')];
 const statusNotice={children:[],replaceChildren(){this.children=[];},append(button){this.children.push(button);}};
 const dialogNotice={children:[],replaceChildren(){this.children=[];},append(button){this.children.push(button);}};
 const downloads=[];const blobs=new Map();
 const URL=class extends globalThis.URL{static createObjectURL(blob){const u='blob:draft-'+blobs.size;blobs.set(u,blob);return u;}static revokeObjectURL(){}};
 const document={hidden:false,body:{inert:false},getElementById:id=>id==='draft-recovery'?statusNotice:id==='review-draft-recovery'&&mode==='single'?dialogNotice:null,
 querySelectorAll:selector=>selector==='#draft-recovery,#review-draft-recovery'?[statusNotice,...(mode==='single'?[dialogNotice]:[])]:nodes,querySelector:selector=>nodes.find(n=>'#'+n.id===selector),createElement:tag=>tag==='a'?{href:'',download:'',click(){downloads.push({download:this.download,blob:blobs.get(this.href)});}}:{type:'',textContent:'',onclick:null,append(){}}};
 const window=new EventTarget(),location={href:'http://127.0.0.1:1234/',hash:''},history={replaceState(_state,_unused,value){const url=new globalThis.URL(value);location.href=url.href;location.hash=url.hash;}},navigator={clipboard:{writeText:async()=>{}}},CSS={escape:v=>v};
 Object.assign(document,{addEventListener:window.addEventListener.bind(window),removeEventListener:window.removeEventListener.bind(window)});
 const InspectionDraftStore=class extends Base{constructor(s,b,warn){super(s,b,warn,storage);}};
 let current=structuredClone(currentBaseline),dirty=false,conflict=false,restores=0,statusText='',dialogStatusText='';const messages=[];
 const statusSelect=()=>nodes.find(n=>n.id===(mode==='single'?'review-status':'status'));
 ${controls}\n${ids}\n${inputs}\n${connect}
 const connection=await connectInspectionPersistence({scope,...(designation?{url:designation,root:document,active:()=>true}:{}),binding:currentBinding,baseline:currentBaseline,session:()=>current,reviewDirty:()=>dirty,restoreSession:(value,isDirty)=>{current=value;dirty=isDirty;statusSelect().value=current.status;restores++;},bookmark:()=>({...bookmark,binding:currentBinding}),restoreBookmark:async()=>{},ui:()=>({}),restoreUI:()=>{},afterInputs:()=>{},onConflict:value=>{conflict=value;},onStatus:value=>{statusText=value;dialogStatusText=value;messages.push(value);}});
 return {
  connection,storage,
  field:id=>nodes.find(node=>node.id===id)?.value,
  state:()=>({current,dirty,conflict,restores,statusWidget:statusSelect().value,statusText,dialogStatusText,messages:[...messages],draftKeys:[...storage.values.keys()].filter(k=>k.startsWith('rig-review-draft/1:'))}),
  statusButtons:()=>statusNotice.children.map(b=>b.textContent),
  actionNodes:()=>({status:statusNotice.children,dialog:dialogNotice.children}),
  dialogButtons:()=>mode==='single'?dialogNotice.children.map(b=>b.textContent):statusNotice.children.map(b=>b.textContent),
  clickInDialog:label=>{const list=mode==='single'?dialogNotice.children:statusNotice.children,b=list.find(x=>x.textContent===label);if(!b)throw new Error('missing dialog recovery action: '+label);return b.onclick();},
  downloads:async()=>Promise.all(downloads.map(async d=>({download:d.download,text:await d.blob.text()}))),
  submit:async()=>{if(conflict)throw new Error('Resolve the saved local draft conflict before submitting.');const saved={...structuredClone(current),updatedAt:'2026-11-02T00:00:00.000Z'};current=saved;dirty=false;await connection.submitted(saved);return saved;}
 };}`;
 const code=new Bun.Transpiler({loader:'ts',target:'bun'}).transformSync(script);
 return await new Function('deps',code+';return open(deps);')({
  InspectionDraftStore,storage,scope,currentBaseline:opts.currentBaseline,currentBinding:opts.currentBinding,bookmark:bookmark(),
  sessionFingerprint,recoverSession:opts.legacyMain?legacyRecover:recoverSession,decodeBookmark,encodeBookmark,parseBookmark,inspectionLink,restoreTransaction,mode:opts.mode,designation:opts.designation,
 }) as {
  connection:{dispose():void;save():void};
  storage:MemoryStorage;
  field(id:string):string|undefined;
  state():{current:Record<string,any>;dirty:boolean;conflict:boolean;restores:number;statusWidget:string;statusText:string;dialogStatusText:string;messages:string[];draftKeys:string[]};
  actionNodes():{status:HTMLButtonElement[];dialog:HTMLButtonElement[]};
  statusButtons():string[];
  dialogButtons():string[];
  clickInDialog(label:string):Promise<void>|void;
  downloads():Promise<{download:string;text:string}[]>;
  submit():Promise<Record<string,any>>;
 };
}
