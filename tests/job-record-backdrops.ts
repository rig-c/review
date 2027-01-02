import {controllerSource} from './helpers/rig-controller-source.ts';
import {enCatalog} from '../web/catalog-en.ts';
import {koCatalog} from '../web/catalog-ko.ts';
import {fixturePublication} from './helpers/job-window-fixture.ts';
import {parseManifest} from '../src/manifest.ts';
import {jobHash} from '../src/job-api.ts';
import {expect,test} from 'bun:test';
import {readFile} from 'node:fs/promises';
import {rigHost} from '../web/rig-host.ts';
import {syncQuestionImage} from '../web/reference-pane.ts';
import type {ReferencePaneContext} from '../web/rig-stage-context.ts';
import {attachStageCommentList} from '../web/stage-comments.ts';
import {createJobFormHelpers,formFor,type JobFormDependencies} from '../web/job-session.ts';
import {type DisplayPublicationV3} from '../src/job-contract.ts';
import {recordScreenFixture} from './helpers/job-record-screen-fixture.ts';
import {harness} from './job-record-harness.ts';

export function registerRecordBackdrops(){
 // HQ 89f85831: projected prose is the label; source identities stay in tooltips.
 // #1229 / #1230: rules 4 and 6 covered retired record forms; rule 5 asserts checkpoint, interview-picks, signoff and reopen all refuse formFor.
 for (const language of ['en','ko'] as const) for (const rule of [1,2,3,5]) test(`#756 human text/title rule ${rule} (${language})`,async()=>{
  const i18n=await import('../web/i18n.ts'),preference=i18n.getLanguagePreference(),link=i18n.getLinkLanguage();
  i18n.setLinkLanguage(null);i18n.setLanguagePreference(language);const h=await harness(false,'fixture','checkpoint');
  try{
   const prepared=await h.screen.prepare(h.f.display,new AbortController().signal),inspection=prepared!.record!.inspection;
   const source=h.f.ask.source,before=JSON.stringify(source);
   const node=((tag:string,key?:string)=>{const element=h.dom.document.createElement(tag);if(key)element.textContent=i18n.t(key);return element;}) as JobFormDependencies['node'];
   const helpers=createJobFormHelpers(node,i18n.t),deps={...h.deps,node,translate:i18n.t,helpers:{...helpers,assertJobAskSource:h.deps.helpers.assertJobAskSource}};
   if(rule<=3){
    const plan=source.plan!,original=inspection.metadata.planText!;
    if(original.status!=='projected')throw new Error('Expected projected fixture');
    const descriptions=['  Inspect layout <literal> 한글\n','Inspect weights'];
    const projection={...original,steps:original.steps.map((row,index)=>({...row,does:descriptions[index]!,rests_on:[plan.steps[1]!.id,'external producer text',plan.steps[0]!.id],issues:row.issues.filter(issue=>!['does','rests_on'].includes(issue.field))}))};
    inspection.metadata.planText=projection;
    const list=helpers.planTextList(plan,projection,rule===1?plan.steps[1]!.id:undefined);
    for(const step of plan.steps){expect(list.textContent).not.toContain(step.id);expect(list.textContent).not.toContain(step.hash);}
    expect(list.querySelector('[data-job-plan-field="does"]')).toBeNull();
    const summaries=[...list.querySelectorAll('summary')];
    if(rule===1){expect(summaries).toHaveLength(1);expect(summaries[0]!.textContent).toBe(descriptions[1]!);expect(summaries[0]!.title).toContain(plan.steps[1]!.id);}
    if(rule===2)for(const [index,summary]of summaries.entries()){expect(summary.textContent).toBe(descriptions[index]!);expect(summary.title).toContain(plan.steps[index]!.id);expect(summary.title).toContain(plan.steps[index]!.hash);}
    if(rule===3){const entries=[...list.querySelector('[data-job-plan-field="rests_on"]')!.querySelectorAll('li')];expect(entries.slice(0,3).map(item=>item.textContent)).toEqual([descriptions[1]!,'external producer text',descriptions[0]!]);expect(entries[0]!.title).toBe(plan.steps[1]!.id);expect(entries[2]!.title).toBe(plan.steps[0]!.id);}
   }else{
    expect(()=>formFor({...h.f.ask,subject:{kind:'checkpoint',checkpointId:'step_layout'}},inspection,deps)).toThrow('JOB_ACT_KIND_DISABLED');
    expect(()=>formFor({...h.f.ask,subject:{kind:'interview-picks',questionId:'rig_type',setId:'set_rig_type_01'}},{...inspection},
     {...deps,helpers:{...helpers,assertJobAskSource(){}}})).toThrow('JOB_ACT_KIND_DISABLED');
    expect(()=>formFor({...h.f.ask,subject:{kind:'signoff',stage:'plan-approved'}},inspection,deps)).toThrow('JOB_ACT_KIND_DISABLED');
    expect(()=>formFor({...h.f.ask,subject:{kind:'reopen',stage:'plan-approved'}},inspection,deps)).toThrow('JOB_ACT_KIND_DISABLED');
    for(const retired of ['Pass','job.fail','Review this checkpoint.','job.signoff','Approve this stage.','job.reopen','Review the reopened stage.','Answer these questions.','Answer\u2026','Review\u2026']){
     expect(retired in enCatalog).toBe(false);expect(retired in koCatalog).toBe(false);
    }
   }
   expect(JSON.stringify(source)).toBe(before);inspection.dispose();
  }finally{await h.close();i18n.setLinkLanguage(link);i18n.setLanguagePreference(preference);}
 });

 // #1229: checkpoint form heading retired; planTextList keeps missing plan prose copy and live language refresh in place.
 for(const absence of ['absent','invalid','limit','no-issue','no-projection'] as const)test(`#756 missing plan prose uses existing ${absence} copy and refreshes plan step summaries in place`,async()=>{
  const i18n=await import('../web/i18n.ts'),preference=i18n.getLanguagePreference(),link=i18n.getLinkLanguage();
  i18n.setLinkLanguage(null);i18n.setLanguagePreference('en');const h=await harness(false,'fixture','checkpoint');let unbind:(()=>void)|undefined;
  try{
   const prepared=await h.screen.prepare(h.f.display,new AbortController().signal),inspection=prepared!.record!.inspection;
   const plan=h.f.ask.source.plan!;
   const original=inspection.metadata.planText!;if(original.status!=='projected')throw new Error('Expected projected fixture');
   inspection.metadata.planText=absence==='no-projection'?undefined:{...original,steps:original.steps.map((row,index)=>{const {does: _does,issues,...rest}=row;return {...rest,rests_on:[plan.steps[1-index]!.id],issues:[...issues.filter(issue=>!['does','rests_on'].includes(issue.field)),...absence==='no-issue'?[]:[{field:'does' as const,reason:absence as 'absent'|'invalid'|'limit'}]]};})};
   const node=((tag:string,key?:string)=>{const element=h.dom.document.createElement(tag);if(key){element.dataset.jobText=key;element.textContent=i18n.t(key);}return element;}) as JobFormDependencies['node'];
   const helpers=createJobFormHelpers(node,i18n.t),list=helpers.planTextList(plan,inspection.metadata.planText),container=h.dom.document.createElement('div');container.append(list);
   const source=await readFile(new URL('../web/job-session-mount.ts',import.meta.url),'utf8'),subscription=source.split('\n').find(line=>line.includes('const localize=i18n.onLanguageChange('))!;
   expect(subscription).toBeDefined();unbind=new Function('i18n','t','host',new Bun.Transpiler({loader:'ts'}).transformSync(subscription+';return localize;'))(i18n,i18n.t,container);
   for(const language of ['ko','en'] as const){
    i18n.setLanguagePreference(language);const reason=absence==='no-issue'||absence==='no-projection'?'absent':absence,copy=i18n.t('job.plan.field.'+reason);
    for(const [index,summary]of [...list.querySelectorAll('summary')].entries()){expect(summary.textContent).toBe(copy);expect(summary.title).toContain(plan.steps[index]!.id);expect(summary.title).toContain(plan.steps[index]!.hash);}
    for(const [index,rest]of [...list.querySelectorAll('[data-job-plan-field="rests_on"] li')].entries()){expect(rest.textContent).toBe(copy);expect((rest as HTMLElement).title).toBe(plan.steps[1-index]!.id);}
    for(const step of plan.steps){expect(list.textContent).not.toContain(step.id);expect(list.textContent).not.toContain(step.hash);}
   }
   inspection.dispose();
  }finally{unbind?.();await h.close();i18n.setLinkLanguage(link);i18n.setLanguagePreference(preference);}
 });

 for(const picture of [true,'parts'] as const)for(const capability of ['fixture',null])test(`#756 ${picture} backdrop keeps source denial separate from ${capability?'owner':'copied-link'} act authority`,async()=>{
  const {readOnlyReason,readOnlyMessage}=await import('../web/instance-access.ts');const h=await harness(picture,capability);
  try{
   const prepared=await h.screen.prepare(h.f.display,new AbortController().signal);expect(prepared!.record!.forms.size).toBe(0);
   h.screen.commit(prepared!);await h.screen.painted(prepared!,new AbortController().signal);
   const host=rigHost()!;expect(host.access.capability).toBeNull();expect(host.access.headers().has('X-Review-Capability')).toBe(false);
   expect(host.ownerActAccess?.capability).toBe(capability);expect(readOnlyReason(host.access,null,host.ownerActAccess)).toBeNull();
   expect(readOnlyReason(host.access,true,host.ownerActAccess)).toBe(capability?null:readOnlyMessage);
   h.state.receipt={publicationId:h.f.ask.publicationId,pageId:h.deps.pageId,displayedNonce:'ready'};h.screen.changed(h.state);
   await expect(host.submitComments!([],['authority check'])).rejects.toThrow(capability?'JOB_ACT_INVALID':'JOB_CAPABILITY_REQUIRED');
   expect(h.submitted).toHaveLength(capability?1:0);
   for(const method of ['POST','PUT','PATCH','DELETE'])await expect(host.read('/api/stage-parts/verdict',method)).rejects.toThrow('JOB_REVIEW_READ_ONLY');
   expect(host.access.headers().has('X-Review-Capability')).toBe(false);
  }finally{await h.close();}
 });

 // #1229: model-less reference packages open with no ask; checkpoint asks no longer mount a form.
 test('#784 and #1229 model-less reference package prepares and mounts with no ask while checkpoint asks are unsupported without a model',async()=>{
  const h=await harness();
  try{
   const base=fixturePublication(),original=base.publication.source;
   const source={...original,model:null,selector:null,plan:{steps:[{id:'step-one',hash:'1'.repeat(64)}]}};
   const display={...base,publication:{...base.publication,source}} as DisplayPublicationV3,bytes=new Uint8Array([1,2,3]);
   const manifest=parseManifest({schema:'rig-review/1',...source.package,title:'Reference-only',references:[{id:'photo',type:'image',label:'Photo',path:'photo.png'}],checkpoints:[{id:'photo-check',title:'Check photo',reference:'photo'}]});
   h.state.pending.splice(0,h.state.pending.length);
   h.dom.set('fetch',async(input:RequestInfo|URL)=>String(input).endsWith('/review')?Response.json({manifest,sourceHash:source.sourceHash,reviewedSource:{packageRevision:'1',viewerVersion:'synthetic',runtimeVersion:'synthetic',rig:null,motion:null},referenceHashes:{photo:jobHash(bytes)},capabilities:{playback:false},feedbackCatalog:{slots:null}}):new Response(bytes));
   const ready=await h.screen.prepare(display,new AbortController().signal);
   expect(ready!.record!.picture!.review!.manifest.references[0]!.id).toBe('photo');expect(ready!.refusal).toBeUndefined();
   h.screen.commit(ready!);await h.screen.painted(ready!,new AbortController().signal);expect(rigHost()!.subject).toBeUndefined();
  }finally{await h.close();}
 });

 test('#839 record parts pictures keep ordinary inspector eligibility without compiled rig data',async()=>{
  const h=await harness('parts','fixture','interview-picks'),f=h.f,viewDisposers:(()=>void)[]=[];try{
   h.dom.set('ResizeObserver',class{observe(){}disconnect(){}});h.dom.set('MutationObserver',class{observe(){}disconnect(){}});h.dom.set('window',new EventTarget());h.dom.set('requestAnimationFrame',()=>1);h.dom.set('cancelAnimationFrame',()=>{});
   Object.assign(h.dom.document,{addEventListener(){},removeEventListener(){}});
   const create=h.dom.document.createElement;h.dom.document.createElement=(tag:string)=>{const node=create(tag);node.style.setProperty=()=>{};return node;};
   const ready=await h.screen.prepare(f.display,new AbortController().signal);h.screen.commit(ready!);await h.screen.painted(ready!,new AbortController().signal);
   const source=await readFile(new URL('../web/main.ts',import.meta.url),'utf8')+controllerSource('record-screen');
   const inspectorSource=await readFile(new URL('../web/inspector-blocks.ts',import.meta.url),'utf8');
   const bindStart=inspectorSource.indexOf('export function bindRigInspectorBlocks('),bindEnd=inspectorSource.indexOf('export function disablePartsInspectorBlocks(',bindStart);
   expect(bindStart).toBeGreaterThanOrEqual(0);expect(bindEnd).toBeGreaterThan(bindStart);
   const blockBinding=inspectorSource.slice(bindStart,bindEnd).replace('export function','function');
   const gate=blockBinding+source.slice(source.indexOf('function bindWorkspace('),source.indexOf('\nasync function start():'));
   const parts=source.slice(source.indexOf('async function startParts('),source.indexOf(" const base=host?'/api/stage-parts'"))+'\n}';
   const opened=await rigHost()!.read('/api/review','GET') as {subject:string};
   expect(opened.subject).toBe('parts');expect(f.workspace.result.kind).toBe('option-set');
   let available:unknown='not-bound',inspector=false;
   const element={querySelector:()=>({append(){}}),parentElement:{},checked:false},defaults={defaultCameraSync:false,defaultIdleRepeat:false,theme:'system'};
   const environment={managed:false,screenDom:h.dom.document,viewDisposers,questionPanel:{},recordPanel:{},host:{record:{hasPicture:true},ownerActAccess:null},partsOnly:true,paired:false,localCommentSource:null,data:undefined,screenRoot:element,shell:{language:{}},rigInspector:{body:{append(){}},strip:{},comments:{button:{},panel:{querySelector:()=>null}}},communicationDock:{panel:{append(){}},pending:()=>false,attach:()=>()=>{},showQuestions(){}},viewport:{state:{}},appearance:null,workspace:null,inspectorBlocks:null,partsSubmittedIssues:new Set(),readOnly:null,actReadOnly:null,
    el:()=>element,input:()=>element,select:()=>element,text(){},setScreenTitle(){},document:{},tr:(key:string)=>key,readOnlyReason:()=>null,access:{},isActive:()=>true,attachStageCommentList,fitCamera(){},bindAppearance:()=>({}),bindReviewDialog(){},bindInspector(){inspector=true;},
    bindWorkspaceUI:()=>({defaults:()=>defaults,refresh(){}}),bindInspectorBlocks:(options:{available:unknown})=>{available=options.available;return {dispose(){}};}};
   const run=new Function('environment',`with(environment){${new Bun.Transpiler({loader:'ts'}).transformSync(gate+'\n'+parts)};return startParts;}`)(environment);
   await run(opened,{issues:[]},{capabilityRequired:true});expect(available).toBeUndefined();expect(inspector).toBe(true);
   // The same gate retains the existing rig and picture-free record decisions.
   const bind=new Function('environment',`with(environment){${new Bun.Transpiler({loader:'ts'}).transformSync(gate)};return bindWorkspace;}`)(environment);
   environment.partsOnly=false;bind(true);expect(available).toBeUndefined();bind(false);expect(available).toEqual(['feedback']);
   environment.partsOnly=true;environment.host.record.hasPicture=false;bind(false);expect(available).toEqual(['feedback']);
  }finally{viewDisposers.forEach(dispose=>dispose());await h.close();}
 });

 test('#839 a question without option images retains its actual parts backdrop',async()=>{
  const fixture=await recordScreenFixture('interview-picks','parts',undefined,undefined,false,false);
  try{
   const interview=await (await fetch(fixture.origin+fixture.display.routes.apiBase+'interview')).json() as {questions:{images:unknown[]}[]};
   expect(interview.questions).toHaveLength(1);expect(interview.questions[0]!.images).toHaveLength(0);
   expect(fixture.backdrop?.publication.source.package).toBeDefined();
   expect(fixture.backdrop?.publication.source.selector?.kind).toBe('draft');
  }finally{await fixture.close();}
 });

  test('#814 fresh-host option-set uses its own sealed parts without a previous publication',async()=>{
  const h=await harness(false,'fixture','interview-picks',true);try{
   expect(h.f.display.publication.previousPublicationId).toBeNull();
   const ready=await h.screen.prepare(h.f.display,new AbortController().signal);
   expect(ready?.record?.picture?.parts?.items.map(item=>item.name)).toEqual(['body']);
   expect(h.reads).toEqual([]);
   h.screen.commit(ready!);await h.screen.painted(ready!,new AbortController().signal);
   expect(rigHost()!.subject).toBe('parts');expect(rigHost()!.access.capability).toBeNull();
  }finally{await h.close();}
 });

 for(const mutant of ['hash','mode'] as const)test('#814 bound picture refuses mismatched '+mutant,async()=>{
  const h=await harness(false,'fixture','interview-picks',true),original=globalThis.fetch;
  try{
   h.dom.set('fetch',async(...args:Parameters<typeof fetch>)=>{
    const response=await original(...args);
    if(String(args[0]).endsWith('/stage-parts')){const parts=await response.json();if(mutant==='hash')parts.sourceHash='0'.repeat(64);else parts.mode='atlas';return Response.json(parts);}
    return response;
   });
   await expect(h.screen.prepare(h.f.display,new AbortController().signal)).rejects.toThrow('JOB_DISPLAY_MISMATCH');
   expect(h.screen.mounted()).toBeNull();
  }finally{await h.close();}
 });
 test('#814 bound record image route serves only the sealed part and rejects writes',async()=>{
  const h=await harness(false,'fixture','interview-picks',true);try{
   const base=h.f.origin+h.f.display.routes.apiBase;
   const image=await fetch(base+'stage-parts/image/0');expect(image.status).toBe(200);
   const retained=h.f.session.retainedSourceV3(h.f.display.publication.publicationId);
   expect(jobHash(Buffer.from(await image.arrayBuffer()))).toBe(retained.seals.find(file=>file.path.endsWith('/parts/body.png'))!.sha256);
   expect((await fetch(base+'stage-parts/image/1')).status).toBe(404);
   expect((await fetch(base+'stage-parts',{method:'POST'})).status).toBeGreaterThanOrEqual(400);
  }finally{await h.close();}
 });

 // #1229: checkpoint Pass/Fail form retired; checkpoint asks mount zero record forms.
 test('#809 and #1229 checkpoint asks mount no Pass/Fail form on the record screen',async()=>{
  const h=await harness(false,'fixture','checkpoint');try{
   const ready=await h.screen.prepare(h.f.display,new AbortController().signal);
   expect(ready!.record!.forms.size).toBe(0);
   ready!.record!.inspection.dispose();
  }finally{await h.close();}
 });

 test('#839 disposed workspace cannot re-enter the transient image while tabs unregister',()=>{
  let released=0;const scope={disposed:true,releaseInterview:()=>{released++;}};
  const context=scope as unknown as ReferencePaneContext;
  syncQuestionImage(context);syncQuestionImage(context);
  expect(released).toBe(1);expect(scope.releaseInterview).toBeNull();
 });
}
