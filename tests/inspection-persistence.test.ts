import {createViewportController,createViewportState} from '../web/viewport-controller.ts';
import {createRigViewportProvider} from '../web/rig-viewport-provider.ts';
import {singleRestoreWiring} from './helpers/viewport-387-wiring.ts';
import {PartInspection} from '../web/part-selection.ts';
import {test,expect} from 'bun:test';
import {readFile} from 'node:fs/promises';
import {syncStageLayout} from '../web/view-controls.ts';
import {settleAnimationFrames} from '../web/workspace-layout.ts';
import {openGate} from '../src/open-protocol.ts';
import type {Json} from '../src/manifest.ts';
import {serializableView,encodeBookmark,decodeBookmark,parseBookmark,numericCamera,restoredZoom,InspectionDraftStore,sessionFingerprint,recoverSession,inspectionLink,restoreTransaction,type InspectionBinding,type InspectionBookmark} from '../web/inspection-persistence.ts';
import {controllerSource,bookmark,binding,camera,MemoryStorage,draft,baseline,openFormCoordinator} from './inspection-draft-fixture.ts';
import {registerDraftRecovery} from './inspection-reopen.ts';
import {registerCropStorage} from './inspection-crops.ts';

test('public numeric view link roundtrips Unicode selection and exact source identity without feedback or capabilities',()=>{const link=encodeBookmark(bookmark()),value=decodeBookmark(link,binding)!;expect(value).toEqual(bookmark());expect(JSON.stringify(value)).not.toContain('feedback-summary');expect(decodeBookmark('',binding)).toBe(null);expect(()=>decodeBookmark(link,{...binding,sourceHash:'d'.repeat(64)})).toThrow('VIEW_SOURCE_CHANGED');expect(()=>decodeBookmark(link,{...binding,rigs:['e'.repeat(64)]})).toThrow('VIEW_SOURCE_CHANGED');});
test('view parser refuses unknown fields, malformed/nonfinite geometry, invalid versions and excessive fragments',()=>{expect(()=>parseBookmark({...bookmark(),token:'secret'})).toThrow('unknown field');expect(()=>parseBookmark({...bookmark(),time:Infinity})).toThrow('finite');expect(()=>parseBookmark({...bookmark(),schema:'other'})).toThrow('version');expect(()=>parseBookmark({...bookmark(),view:{...bookmark().view,cameras:{...bookmark().view.cameras,rig:{...camera,visible:{x:0,y:0,width:0,height:2}}}}})).toThrow();expect(()=>decodeBookmark('#review='+'a'.repeat(17000),binding)).toThrow('16 KiB');expect(()=>decodeBookmark('#review=??',binding)).toThrow('encoding');});
test('source-bound camera modes and divergent A/B regions roundtrip while legacy bookmarks stay parseable',()=>{
 const original=bookmark();expect(parseBookmark(original).view.cameraSync).toBeUndefined();
 const linked={...original,view:{...original.view,cameraSync:true,activeCamera:'reference' as const}};expect(decodeBookmark(encodeBookmark(linked),binding)?.view).toEqual(linked.view);
 const compareBinding:InspectionBinding={...binding,mode:'compare',rigs:['b'.repeat(64),'c'.repeat(64)]};
 const compare:InspectionBookmark={...original,binding:compareBinding,view:{schema:'rig-review-view/1',cameraSync:false,activeCamera:'b',cameras:{rig:null,a:camera,b:numericCamera('world',{x:-40,y:180},3,4,400,700),reference:null}}};
 expect(decodeBookmark(encodeBookmark(compare),compareBinding)?.view).toEqual(compare.view);
 expect(()=>parseBookmark({...original,view:{...original.view,activeCamera:'a'}})).toThrow('review mode');expect(()=>parseBookmark({...compare,view:{...compare.view,activeCamera:'rig'}})).toThrow('review mode');
});
test('feedback camera context is typed inert JSON with complete independent views and no shared references',()=>{
 const view:import('../src/control.ts').ControlView={schema:'rig-review-view/1',cameraSync:false,activeCamera:'b',cameras:{rig:null,a:camera,b:numericCamera('world',{x:-40,y:180},3,4,400,700),reference:numericCamera('image',{x:960,y:540},1,1,300,800)}};
 const stored:Json={...serializableView(view),theme:'light',layers:{images:true,mesh:true,bones:false,meshOpacity:.65}};
 expect(JSON.parse(JSON.stringify(stored))).toEqual({...view,theme:'light',layers:{images:true,mesh:true,bones:false,meshOpacity:.65}});
 view.cameras.a!.center.x=500;expect(JSON.parse(JSON.stringify(stored)).cameras.a.center.x).toBe(10);view.cameras.a!.center.x=10;
 const legacy=serializableView(bookmark().view);expect(Object.hasOwn(legacy,'cameraSync')).toBe(false);expect(Object.hasOwn(legacy,'activeCamera')).toBe(false);
});
test('numeric region restores source coverage in a changed aspect rather than replaying pixel pan',()=>{expect(camera.center).toEqual({x:10,y:20});expect(camera.visible).toEqual({x:-190,y:-130,width:400,height:300});const zoom=restoredZoom(camera,1,400,900);expect(zoom).toBe(1);const changed=numericCamera('world',camera.center,zoom,1,400,900)!;expect(changed.center).toEqual(camera.center);expect(changed.visible.width).toBe(400);expect(changed.visible.height).toBe(900);expect(()=>restoredZoom(camera,100,400,900)).toThrow('VIEW_CAMERA_RANGE');expect(numericCamera('image',{x:0,y:0},1,1,0,10)).toBe(null);});
test('same-pane bookmark preserves exact saved numeric zoom without a reciprocal roundtrip',()=>{
 const base=Math.min((755-24)/1024,(522-56)/1536),zoom=.9999999999999999,c=numericCamera('image',{x:512,y:768},zoom,base*zoom,755,522)!;
 expect(restoredZoom(c,base,755,522)).toBe(zoom);
 expect(numericCamera('image',c.center,restoredZoom(c,base,755,522),base*zoom,755,522)).toEqual(c);
});
test('all unsent form text/status/radio and feedback session remain local; exact baseline fingerprint detects a newer submission',async()=>{const storage=new MemoryStorage(),warnings:string[]=[],store=new InspectionDraftStore('single:rig',binding,s=>warnings.push(s),storage),value=draft();expect(await store.write(value)).toBe(true);expect(await store.read()).toEqual(value);expect(recoverSession(value.session,baseline)?.status).toBe('approved');expect(baseline.status).toBe('pending');expect(recoverSession({...value.session as object,sourceHash:'f'.repeat(64)},baseline)).toBe(null);const before=await sessionFingerprint(baseline),after=await sessionFingerprint({...baseline,updatedAt:'2026-10-18T09:00:00Z'});expect(before).not.toBe(after);expect(warnings).toEqual([]);});
test('opening another source of the same scope deletes nothing, preserving unrelated local data',async()=>{const storage=new MemoryStorage(),first=new InspectionDraftStore('single:rig',binding,()=>{},storage);await first.write(draft());storage.setItem('unrelated','keep');const other=new InspectionDraftStore('single:other',binding,()=>{},storage);await other.write(draft());const changed=new InspectionDraftStore('single:rig',{...binding,sourceHash:'d'.repeat(64)},()=>{},storage);expect(await changed.read()).toBe(null);expect(storage.getItem(first.key)).not.toBe(null);expect(storage.getItem(other.key)).not.toBe(null);expect(storage.getItem('unrelated')).toBe('keep');});
test('corrupt local storage stays downloadable and cannot be silently overwritten; storage denial is visible',async()=>{const storage=new MemoryStorage(),warnings:string[]=[],store=new InspectionDraftStore('single:rig',binding,s=>warnings.push(s),storage);storage.setItem(store.key,'{broken');expect(await store.read()).toBe(null);expect(store.recovery()).toBe('{broken');expect(await store.write(draft())).toBe(false);expect(storage.getItem(store.key)).toBe('{broken');expect(warnings[0]).toContain('remains in storage');await store.clear();expect(await store.write(draft())).toBe(true);const denied:Storage={length:0,getItem(){throw new Error('denied');},setItem(){throw new Error('denied');},removeItem(){throw new Error('denied');},key(){throw new Error('denied');},clear(){throw new Error('Global clear is forbidden');}};new InspectionDraftStore('denied',binding,s=>warnings.push(s),denied);expect(warnings.at(-1)).toContain('unavailable');});

test('actual fixed-instance landing gate accepts copied view links while arbitrary query capabilities are excluded',()=>{
 const identity={contentHash:'a'.repeat(64),key:'b'.repeat(64),nonce:'private capability',fingerprint:'c'.repeat(64)};
 const current=`http://127.0.0.1:1234/?input=${identity.contentHash}&handoff=${identity.key}&token=secret&checkpoint=old`;
 const copied=inspectionLink(current,bookmark());expect(openGate(new Request(copied),identity)).toBe(null);expect(copied.searchParams.size).toBe(2);expect(copied.href).not.toContain('secret');expect(copied.searchParams.has('checkpoint')).toBe(false);expect(decodeBookmark(copied.hash,binding)).toEqual(bookmark());
 expect(openGate(new Request('http://127.0.0.1:1234/'+copied.hash),identity)?.status).toBe(409);
 expect(()=>inspectionLink(current+'&input=bad',bookmark())).toThrow('binding');expect(()=>inspectionLink('http://localhost/?input=secret',bookmark())).toThrow('binding');
});

test('actual single restore adapter rejects unavailable selections before mutation and rolls back a runtime seek failure',async()=>{
 const source=controllerSource('inspection-screen');
 const slice=(from:string,to:string)=>{const a=source.indexOf(from),b=source.indexOf(to,a);if(a<0||b<a)throw new Error('inspection adapter boundary missing');return source.slice(a,b);};
 const functions='const checkpointPair=null,authoredControlSeek=()=>undefined,drawPlayer=current=>current.draw();'+slice('async function restoreInspection(','/** Read the SELECTED reference')+slice('function inspectionTimeLimit(','async function waitReferenceMetadata(')+singleRestoreWiring;
 const script=`function open(deps){const activeScene=()=>undefined,inputRoot={};const {createViewportController,createViewportState,createRigViewportProvider,initial,restoreTransaction,restoredZoom,hasSets,crossLayout,syncStageLayout,settleAnimationFrames,parts}=deps;const requestAnimationFrame=fn=>{queueMicrotask(()=>fn(0));return 1;};let turnPad=null;let cameraSync=false,activeCamera='rig',cameraRestoring=false,cameraLayout='',view='compare',referenceGeneration=0;let actual=structuredClone(initial),cameraCenter={...initial.view.cameras.rig.center},zoom=2,rigScale=2,referenceScale=1,referenceZoom=1,referenceCenter=null,referenceSize={width:crossLayout?800:100,height:crossLayout?2284:100},video=null,checkpoint=undefined,selectedPerson=initial.selection.person,lastPoseFrame=-1,part='',fails=false,applied=0;const setCalls=[];const controls=new Map();function el(id){if(!controls.has(id))controls.set(id,{value:id==='reference-select'?'original':'',checked:false,style:{},dataset:{orientation:'horizontal'},get clientWidth(){return id==='stage-layout'?crossLayout?628:800:crossLayout?el('stage-layout').dataset.orientation==='vertical'?612:302:800;},get clientHeight(){return id==='stage-layout'?crossLayout?789:600:crossLayout?el('stage-layout').dataset.orientation==='vertical'?382:773:600;}});return controls.get(id);}const input=el,select=el;const data={manifest:{references:[{id:'original',type:'pose'},{id:'large',type:'image'}],checkpoints:[],axes:[]}},assets={stage:{x:0,y:0,width:crossLayout?800:772,height:crossLayout?2284:542},animations:[{name:'idle',duration:2},{name:'other',duration:2}]},player={renderer:{syncPixelRatio(){}},sets:()=>hasSets?[{name:'alternate'}]:[],setSet:value=>{if(!hasSets)throw new Error('cannot setSet: model has no sets.json');setCalls.push(value);part=value??'';}};function inspectionBookmark(){return {...structuredClone(actual),view:{...actual.view,cameras:{...actual.view.cameras,rig:{...actual.view.cameras.rig,center:{...cameraCenter},zoom}}},selection:{...actual.selection,reference:select('reference-select').value,person:selectedPerson,partSet:part,part:parts?.value()??null}};}const captureInputs=()=>Object.fromEntries([...controls].map(([id,v])=>[id,{value:v.value,checked:v.checked}])),restoreInputs=values=>{for(const [id,v]of Object.entries(values))Object.assign(el(id),v);};const text=()=>{},renderNumericView=()=>{},renderCameraControls=()=>{},paneFrame=()=>true,alignCameras=()=>{};const pause=()=>{},renderFeedbackRange=()=>{},renderCheckpoint=()=>{},renderCheckpoints=()=>{},renderSequenceFrame=()=>{},renderTransport=()=>{},redrawOverlay=()=>{},showInspector=()=>{},chooseAxis=()=>{},applyAxis=()=>{};function chooseAnimation(name){actual.animation=name;}function setWorkspace(value){actual.selection.workspace=value;}function setView(value){actual.selection.view=value;}const appearance={set:value=>{actual.theme=value;}},layers={images:true,mesh:false,bones:false};async function inspectionReferenceInfo(id){return id==='large'?{width:10000,height:10000,duration:null,people:[]}:{width:crossLayout?800:100,height:crossLayout?2284:100,duration:2,people:['사람']};}async function showReference(id){actual.selection.reference=id;referenceSize=id==='large'?{width:10000,height:10000}:{width:crossLayout?800:100,height:crossLayout?2284:100};}const drawRig=action=>action();player.draw=()=>{};async function inspectControlTime(value){applied++;actual.time=value;if(fails&&value===1){fails=false;throw new Error('decoder refused');}}${functions};return {restore:value=>restoreInspection(value,new AbortController().signal),fail:()=>{fails=true;},state:()=>({bookmark:inspectionBookmark(),part,preset:select('part-set').value,applied,setCalls:[...setCalls],scale:rigScale,referenceZoom,referenceScale,orientation:el('stage-layout').dataset.orientation}),preset:()=>select('part-set').value};}`;
 const compiled=new Bun.Transpiler({loader:'ts',target:'bun'}).transformSync(script);
 type App={restore(value:InspectionBookmark):Promise<void>;fail():void;state():{bookmark:InspectionBookmark;part:string;preset:string;applied:number;setCalls:(string|null)[];scale:number;referenceZoom:number;referenceScale:number;orientation:string}};
 const initial=bookmark();initial.selection.partSet='';
 const open=(hasSets=true,crossLayout=false)=>{const parts=new PartInspection();parts.register('single',[{slot:'actual-slot',bone:'root',setup:null,declarations:[]}],{generation:0,skin:undefined,set:null,slotIdentity:()=>({generation:0,set:null,sets:[],skin:null,slots:[{slot:'actual-slot',z:0,attachment:null,skin:null,reason:'no-attachment'}]}),posedFrame:()=>({generation:0,order:[]}),renderer:{render(){}}});parts.present('single');return new Function('deps',compiled+';return open(deps);')({createViewportController,createViewportState,createRigViewportProvider,initial,restoreTransaction,restoredZoom,hasSets,crossLayout,syncStageLayout,settleAnimationFrames,parts}) as App;};
 for(const changes of [{person:'missing'},{partSet:'missing'}]){const app=open(),before=app.state();await expect(app.restore({...initial,animation:'other',time:1,selection:{...initial.selection,...changes}})).rejects.toThrow('absent');expect(app.state()).toEqual(before);}
 const badPart=open(),beforePart=badPart.state();await expect(badPart.restore({...initial,selection:{...initial.selection,part:{side:'single',slot:'unknown',mode:'solo'}}})).rejects.toThrow('PART_UNAVAILABLE');expect(badPart.state()).toEqual(beforePart);
 const selectedPart=open();await selectedPart.restore({...initial,selection:{...initial.selection,part:{side:'single',slot:'actual-slot',mode:'solo'}}});expect(selectedPart.state().bookmark.selection.part).toMatchObject({side:'single',slot:'actual-slot',mode:'solo',identity:{attachment:null,skin:null,reason:'no-attachment'}});selectedPart.fail();await expect(selectedPart.restore({...initial,time:1,selection:{...initial.selection,part:null}})).rejects.toThrow('decoder refused');expect(selectedPart.state().bookmark.selection.part?.slot).toBe('actual-slot');
 const mismatched=open(),beforeMismatch=mismatched.state();await expect(mismatched.restore({...initial,time:1,selection:{...initial.selection,part:{side:'single',slot:'actual-slot',mode:'solo',identity:{attachment:'old-key',skin:'old-skin',reason:null,set:null,activeSkin:null}}}})).rejects.toThrow('PART_IDENTITY_MISMATCH');expect(mismatched.state().bookmark).toEqual(beforeMismatch.bookmark);
 const outside=open(),beforeTime=outside.state();await expect(outside.restore({...initial,time:3})).rejects.toThrow('outside');expect(outside.state()).toEqual(beforeTime);
 const cameraApp=open(),beforeCamera=cameraApp.state(),referenceCamera=numericCamera('image',{x:50,y:50},1,8,800,600)!;
 await expect(cameraApp.restore({...initial,animation:'other',time:1,selection:{...initial.selection,reference:'large',person:null},view:{...initial.view,cameras:{...initial.view.cameras,reference:referenceCamera}}})).rejects.toThrow('VIEW_CAMERA_RANGE');expect(cameraApp.state().bookmark).toEqual(beforeCamera.bookmark);expect(cameraApp.state()).toMatchObject({part:beforeCamera.part,preset:beforeCamera.preset});
 const runtime=open(),before=runtime.state().bookmark;runtime.fail();await expect(runtime.restore({...initial,animation:'other',time:1})).rejects.toThrow('decoder refused');expect(runtime.state().bookmark).toEqual(before);
 const positive=open();await positive.restore({...initial,animation:'other',time:1,selection:{...initial.selection,partSet:'alternate'}});expect(positive.state()).toMatchObject({part:'alternate',preset:'alternate',bookmark:{animation:'other',time:1}});
 const noSets=open(false);await noSets.restore({...initial,selection:{...initial.selection,partSet:null}});expect(noSets.state()).toMatchObject({part:'',preset:'',setCalls:[]});await expect(noSets.restore({...initial,selection:{...initial.selection,partSet:'alternate'}})).rejects.toThrow('Saved part preset is absent');expect(noSets.state().setCalls).toEqual([]);
 await positive.restore({...initial,selection:{...initial.selection,partSet:null}});expect(positive.state()).toMatchObject({part:'',preset:'',setCalls:['alternate',null]});
 const cross=open(false,true),region={...initial,selection:{...initial.selection,partSet:null},view:{...initial.view,cameras:{...initial.view.cameras,rig:numericCamera('world',{x:0,y:1142},1,702/4786.173134328358,702,393),reference:numericCamera('image',{x:400,y:1142},1,702/4757.768545994066,702,393)}}};
 expect(()=>restoredZoom(region.view.cameras.rig!,Math.min((302-28)/800,(773-58)/2284),302,773)).toThrow('VIEW_CAMERA_RANGE');await cross.restore(region);expect(cross.state().orientation).toBe('vertical');expect(cross.state().bookmark.view.cameras.rig?.zoom).toBeCloseTo(.9013928458372903,12);expect(cross.state().bookmark.view.cameras.rig?.center).toEqual({x:0,y:1142});const visible=numericCamera('world',{x:0,y:1142},cross.state().bookmark.view.cameras.rig!.zoom,cross.state().scale,612,382)!;expect(visible.visible.width).toBeCloseTo(region.view.cameras.rig!.visible.width,8);expect(visible.visible.height).toBeGreaterThanOrEqual(region.view.cameras.rig!.visible.height);expect(cross.state().referenceZoom).toBeCloseTo(.9012112631744532,12);const referenceVisible=numericCamera('image',{x:400,y:1142},cross.state().referenceZoom,cross.state().referenceScale,612,382)!;expect(referenceVisible.visible.width).toBeCloseTo(region.view.cameras.reference!.visible.width,8);expect(referenceVisible.visible.height).toBeGreaterThanOrEqual(region.view.cameras.reference!.visible.height);
});

test('valid draft with incompatible session offers scoped discard, retains server baseline and unblocks submission',async()=>{
 const saved=draft();saved.session={...baseline,id:'different',status:'approved'};
 const explicit=bookmark();explicit.selection.partSet='alternate';const app=await openFormCoordinator(saved,explicit);
 try{expect(app.state()).toMatchObject({conflict:true,restores:0,current:baseline,preset:'alternate',presetWidget:'alternate'});expect(app.buttons()).toContain('Download saved local draft');expect(app.buttons()).toContain('Discard conflicting local draft');expect(app.buttons()).not.toContain('Recover local draft as pending');await app.click('Discard conflicting local draft');expect(app.state()).toMatchObject({conflict:false,dirty:false,current:baseline,preset:'alternate',presetWidget:'alternate'});expect(app.messages.at(-1)).toContain('submitted review retained');}finally{app.connection.dispose();}
});

test('restored audio checkbox applies actual media mute while explicit URL preset owns both actual selection and widget',async()=>{
 const saved=draft();saved.baseline=await sessionFingerprint(baseline);saved.reviewDirty=false;saved.session=baseline;saved.inputs={'reference-audio':{value:'on',checked:true},'part-set':{value:'old'},'camera-sync':{value:'on',checked:false}};
 const explicit=bookmark();explicit.view.cameraSync=true;explicit.selection.partSet='alternate';const app=await openFormCoordinator(saved,explicit);
 try{expect(app.state()).toMatchObject({syncWidget:true,audioChecked:true,muted:false,preset:'alternate',presetWidget:'alternate',restores:0});}finally{app.connection.dispose();}
});

test('same-document hash/popstate restores preserve local decisions, suspend autosave and settle only the latest transactional view',async()=>{
 const saved=draft();saved.baseline=await sessionFingerprint(baseline);saved.inputs={'target-name':{value:'unadded feedback target'},status:{value:'approved'}};
 const app=await openFormCoordinator(saved,null),flush=()=>new Promise<void>(resolve=>setTimeout(resolve,0));
 const first=bookmark();first.time=.75;first.selection.partSet='alternate';const last=bookmark();last.time=1;last.selection.partSet='old';
 try{
  expect(app.state()).toMatchObject({current:{status:'approved'},dirty:true,restores:1,target:'unadded feedback target'});
  app.hold(.75);app.navigate(first);await flush();expect(app.connection.restoring()).toBe(true);expect(app.state().inert).toBe(true);const requested=app.url();app.connection.save();expect(app.url()).toBe(requested);
  app.navigate(last,'popstate');await flush();expect(app.state().calls).toEqual([.5,.75]);app.release(.75);await flush();await flush();
  expect(app.connection.restoring()).toBe(false);expect(app.state()).toMatchObject({displayedTime:1,preset:'old',presetWidget:'old',inert:false,current:{status:'approved'},dirty:true,restores:1,target:'unadded feedback target'});expect(app.state().calls).toEqual([.5,.75,1]);expect(decodeBookmark(new URL(app.url()).hash,binding)?.time).toBe(1);
  app.navigate(last);await flush();expect(app.state().calls).toEqual([.5,.75,1]);
  const before=app.state();app.navigate({...first,binding:{...binding,sourceHash:'d'.repeat(64)}});await flush();expect(app.state()).toEqual(before);expect(app.messages.at(-1)).toContain('VIEW_SOURCE_CHANGED');
  app.navigate('#review=??');await flush();expect(app.state()).toEqual(before);expect(app.messages.at(-1)).toContain('encoding');
  app.connection.dispose();app.navigate(first);await flush();expect(app.state()).toEqual(before);
 }finally{app.connection.dispose();}
});

test('invalid navigation cancels an unfinished link transaction without applying a fallback draft or leaving controls locked',async()=>{
 const saved=draft();saved.baseline=await sessionFingerprint(baseline);saved.reviewDirty=false;saved.session=baseline;
 const app=await openFormCoordinator(saved,null),flush=()=>new Promise<void>(resolve=>setTimeout(resolve,0)),next=bookmark();next.time=.75;next.selection.partSet='alternate';
 try{const previous=app.state();app.hold(.75);app.navigate(next);await flush();expect(app.connection.restoring()).toBe(true);app.navigate('#review=invalid!');app.release(.75);await flush();await flush();expect(app.connection.restoring()).toBe(false);expect(app.state()).toMatchObject({displayedTime:previous.displayedTime,preset:previous.preset,presetWidget:previous.presetWidget,current:baseline,inert:false,restores:0});expect(app.state().calls).toEqual([.5,.75]);}finally{app.connection.dispose();}
});

test('part link selection is side-bound and closed; legacy links retain Whole rig',()=>{
 const selected=bookmark();selected.selection.part={side:'single',slot:'actual.slot',mode:'solo'};expect(decodeBookmark(encodeBookmark(selected),binding)?.selection.part).toEqual(selected.selection.part);
 expect(parseBookmark(bookmark()).selection.part).toBeUndefined();
 for(const part of [{side:'a',slot:'actual.slot',mode:'solo'},{side:'single',slot:'actual.slot',mode:'apply'},{side:'single',slot:'actual.slot',mode:'solo',path:'escape'}])expect(()=>parseBookmark({...selected,selection:{part}})).toThrow();
 const compare={...selected,binding:{mode:'compare',sourceHash:binding.sourceHash,rigs:[...binding.rigs,...binding.rigs]},selection:{part:{side:'b',slot:'actual.slot',mode:'context'}}};expect(parseBookmark(compare).selection.part?.side).toBe('b');expect(()=>parseBookmark({...compare,selection:{part:selected.selection.part}})).toThrow('side unavailable');
});


test('source-bound links retain exact owning identity and null reasons without persisting generation',()=>{
 const value=bookmark();value.selection.part={side:'single',slot:'s',mode:'solo',identity:{attachment:'linked-key',skin:'owning',reason:null,set:'wink',activeSkin:'active'}};expect(decodeBookmark(encodeBookmark(value),binding)?.selection.part).toEqual(value.selection.part);
 const hidden={...value,selection:{...value.selection,part:{...value.selection.part,identity:{attachment:null,skin:null,reason:'timeline-null' as const,set:null,activeSkin:null}}}};expect(decodeBookmark(encodeBookmark(hidden),binding)?.selection.part?.identity?.reason).toBe('timeline-null');
 expect(()=>parseBookmark({...value,selection:{part:{...value.selection.part,identity:{...value.selection.part!.identity,generation:11}}}})).toThrow('unknown field');
});

test('browser Settings are neither saved into nor restored from a source draft',async()=>{
 const saved=draft();saved.baseline=await sessionFingerprint(baseline);saved.session=baseline;saved.reviewDirty=false;saved.inputs['settings-sync']={value:'on',checked:true};
 const app=await openFormCoordinator(saved,null);try{expect(app.state().settingsSync).toBe(false);app.connection.save();await app.connection.submitted(app.state().current);expect(app.savedFields()).not.toContain('settings-sync');expect(app.savedFields()).toContain('camera-sync');}finally{app.connection.dispose();}
});

test('two revisions of one manifest id keep both drafts on one origin',async()=>{
 const storage=new MemoryStorage(),revised:InspectionBinding={...binding,sourceHash:'d'.repeat(64)};
 const first=new InspectionDraftStore('single:rig:'+binding.sourceHash,binding,()=>{},storage),second=new InspectionDraftStore('single:rig:'+revised.sourceHash,revised,()=>{},storage);
 const one=draft(),two={...draft(),sourceHash:revised.sourceHash,bookmark:{...bookmark(),binding:revised},inputs:{'feedback-summary':{value:'Second revision note'}}};
 expect(await first.write(one)).toBe(true);expect(await second.write(two)).toBe(true);expect(first.key).not.toBe(second.key);
 expect((await new InspectionDraftStore('single:rig:'+binding.sourceHash,binding,()=>{},storage).read())?.inputs).toEqual(one.inputs);
 expect((await new InspectionDraftStore('single:rig:'+revised.sourceHash,revised,()=>{},storage).read())?.inputs).toEqual(two.inputs);
});
test('least-recently-written drafts beyond 32 are evicted, but never one written in the last 24 hours',async()=>{
 const storage=new MemoryStorage(),day=24*60*60*1000,start=Date.parse('2026-10-01T00:00:00Z');let clock=start;const store=(n:number)=>new InspectionDraftStore('single:rig'+n,binding,()=>{},storage,()=>clock);
 for(let n=0;n<30;n++){clock=start+n*1000;await store(n).write(draft());}
 clock=start+3*day;for(let n=30;n<40;n++){clock+=1000;await store(n).write(draft());}
 const kept=(s:MemoryStorage)=>[...s.values.keys()].filter(k=>k.startsWith('rig-review-draft/1:'));
 expect(kept(storage)).toHaveLength(32);for(let n=0;n<8;n++)expect(storage.getItem(store(n).key)).toBeNull();for(let n=8;n<40;n++)expect(storage.getItem(store(n).key)).not.toBeNull();
 // All 40 written within 24 h: none is evicted, even beyond the limit.
 const fresh=new MemoryStorage();clock=start;for(let n=0;n<40;n++){clock+=60000;await new InspectionDraftStore('single:recent'+n,binding,()=>{},fresh,()=>clock).write(draft());}expect(kept(fresh)).toHaveLength(40);
 // Rewriting an old scope makes it recent, so the next eviction takes the following oldest instead.
 clock+=3*day;await store(8).write(draft());clock+=1000;await store(40).write(draft());expect(storage.getItem(store(8).key)).not.toBeNull();expect(storage.getItem(store(9).key)).toBeNull();expect(kept(storage)).toHaveLength(32);
});

test('the active Inspector block per section roundtrips through the stored local draft and nothing else is added',async()=>{
 const {activeBlocksUI,restoreActiveBlocksUI}=await import('../web/inspector-blocks.ts');
 const storage=new MemoryStorage(),store=new InspectionDraftStore('single:rig',binding,()=>{},storage),value=draft();
 value.ui={...value.ui,...activeBlocksUI({rig:'chest-regions',playback:'physics-panel'})};expect(await store.write(value)).toBe(true);
 const read=(await store.read())!;expect(restoreActiveBlocksUI(read.ui)).toEqual({rig:'chest-regions',playback:'physics-panel'});
 expect(Object.keys(read.ui).filter(key=>!Object.hasOwn(draft().ui,key))).toEqual(['inspectorBlocks']);expect(read.bookmark).toEqual(draft().bookmark);
});
registerDraftRecovery();

registerCropStorage();


test('#1225 legacy local drafts carrying status still load against status-free baselines without re-injecting status',async()=>{
 const statuslessBaseline={id:'rig',revision:'1',sourceHash:binding.sourceHash,feedback:[],feedbackWarnings:[],updatedAt:null,reviewedSource:{rig:{sha256:'b'.repeat(64)}}};
 const legacySession={...statuslessBaseline,status:'approved',feedback:[{id:'f1',frameStart:0,frameEnd:2,target:{kind:'rig',name:'hero'},category:'defect',summary:'legacy note'}]};
 const recovered=recoverSession(legacySession,statuslessBaseline);
 expect(recovered).not.toBeNull();
 expect('status' in (recovered as object)).toBe(false);
 expect(recovered?.feedback).toHaveLength(1);

 // Conflict recovery ("Recover local draft as pending") also preserves a status-free baseline without injecting status
 const storage=new MemoryStorage();
 const saved=draft();
 saved.baseline='f'.repeat(64);
 saved.session=legacySession;
 const source=await readFile(new URL('../web/inspection-persistence.ts',import.meta.url),'utf8');
 const controls=(await readFile(new URL('../web/view-controls.ts',import.meta.url),'utf8')).split('export type ThemePreference')[0]!.replace(/^import .*\n/gm,'').replaceAll('export const','const');
 const inputs=source.slice(source.indexOf('export function captureInputs('),source.indexOf('function parseInputs(')).replaceAll('export function','function');
 const connect=source.slice(source.indexOf('export async function connectInspectionPersistence')).replace('export async function','async function');
 const ids=source.slice(source.indexOf('const viewInputIds='),source.indexOf('/** Restore once'));
 const script=`async function open(deps){const {InspectionDraftStore:Base,storage,saved,baseline,binding,bookmark,sessionFingerprint,recoverSession,decodeBookmark,encodeBookmark,parseBookmark,inspectionLink,restoreTransaction}=deps;
 class HTMLInputElement{hasAttribute(){return false;}}class HTMLSelectElement{hasAttribute(){return false;}}class HTMLTextAreaElement{}
 const notice={children:[],replaceChildren(){this.children=[];},append(button){this.children.push(button);}};
 const document={hidden:false,body:{inert:false},getElementById:id=>id==='review-draft-recovery'?notice:null,querySelectorAll:selector=>selector==='#draft-recovery,#review-draft-recovery'?[notice]:[],querySelector:()=>null,createElement:()=>({type:'',textContent:'',onclick:null,append(){}})};
 const window=new EventTarget(),location={href:'http://127.0.0.1:1234/',hash:''},history={replaceState(){}},CSS={escape:v=>v};
 const InspectionDraftStore=class extends Base{constructor(scope,binding,warn){super(scope,binding,warn,storage,Date.now,null);}};
 await new InspectionDraftStore('single:rig',binding,()=>{}).write(saved);
 let current=structuredClone(baseline),dirty=false,conflict=false;
 ${controls}\n${ids}\n${inputs}\n${connect}
 const connection=await connectInspectionPersistence({scope:'single:rig',binding,baseline,session:()=>current,reviewDirty:()=>dirty,restoreSession:(value,isDirty)=>{current=value;dirty=isDirty;},bookmark:()=>bookmark,restoreBookmark:async()=>{},ui:()=>({}),restoreUI:()=>{},afterInputs:()=>{},onConflict:v=>{conflict=v;},onStatus:()=>{}});
 return {connection,state:()=>({current,dirty,conflict}),click:label=>{const b=notice.children.find(b=>b.textContent===label);if(!b)throw new Error('missing '+label);return b.onclick();}};}`;
 const code=new Bun.Transpiler({loader:'ts',target:'bun'}).transformSync(script);
 const app=await new Function('deps',code+';return open(deps);')({InspectionDraftStore,storage,saved,baseline:statuslessBaseline,binding,bookmark:bookmark(),sessionFingerprint,recoverSession,decodeBookmark,encodeBookmark,parseBookmark,inspectionLink,restoreTransaction});
 try{
  expect(app.state().conflict).toBe(true);
  await app.click('Recover local draft as pending');
  expect(app.state().conflict).toBe(false);
  expect(app.state().dirty).toBe(true);
  expect('status' in app.state().current).toBe(false);
  expect(app.state().current.feedback).toHaveLength(1);
 }finally{app.connection.dispose();}
});

test('#1225 record comment draft restores legacy payload with status and omits status on subsequent saves',async()=>{
 const mainSource=controllerSource('record-screen');
 const restoreStart=mainSource.indexOf('function restoreRecordComments('),persistEnd=mainSource.indexOf('function recordCommentsChanged(');
 if(restoreStart<0||persistEnd<restoreStart)throw new Error('record comment persistence boundary missing');
 const snippet=mainSource.slice(restoreStart,persistEnd);
 const script=`function run(localStorage){
  let recordCommentKey='',recordComments=[];
  const host={record:{jobId:'job-1',draftId:'draft-1',publicationId:'pub-1',sourceHash:'${binding.sourceHash}',hasPicture:false}};
  const data={sourceHash:'${binding.sourceHash}',manifest:{references:[]}};
  const projectComments=entries=>entries.map(e=>e.text).join('\\n');
  const projectCommentLabels=projectComments,feedbackItemComments=()=>[],partsIssueComments=()=>[],parsePartsIssue=x=>x,assertPartsIssueBinding=()=>{},parseStageComment=x=>x, parsePictureCommentLabel=x=>x;
  ${snippet}
  restoreRecordComments();
  const restored=[...recordComments];
  persistRecordComments();
  return {key:recordCommentKey,restored,saved:JSON.parse(localStorage.getItem(recordCommentKey))};
 }`;
 const code=new Bun.Transpiler({loader:'ts',target:'bun'}).transformSync(script);
 const storage=new MemoryStorage();
 const key=`rig-review-record-comments/1:job-1:draft-1:${binding.sourceHash}`;
 storage.setItem(key,JSON.stringify({publicationId:'pub-1',sourceHash:binding.sourceHash,status:'approved',comments:[{id:'c1',summary:'Keep eyebrow arc'}]}));
 const out=new Function('localStorage',code+';return run(localStorage);')(storage) as {key:string;restored:{id:string;summary:string}[];saved:Record<string,unknown>};
 expect(out.restored).toEqual([{id:'c1',summary:'Keep eyebrow arc'}]);
 expect('status' in out.saved).toBe(false);
 expect(out.saved).toEqual({publicationId:'pub-1',sourceHash:binding.sourceHash,comments:[{id:'c1',summary:'Keep eyebrow arc'}]});
});
