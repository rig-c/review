import {enCatalog} from '../web/catalog-en.ts';
import {koCatalog} from '../web/catalog-ko.ts';
import {expect,test} from 'bun:test';
import {readFile} from 'node:fs/promises';
import {createJobRigScreen} from '../web/job-rig-screen.ts';
import {rigHost} from '../web/rig-host.ts';
import {createJobFormDrafts,formFor,jobPublicationRoutes} from '../web/job-session.ts';
import {type ActV3,type PendingAskV3} from '../src/job-contract.ts';
import {recordScreenFixture} from './helpers/job-record-screen-fixture.ts';
import {harness} from './job-record-harness.ts';
import {registerRecordBackdrops} from './job-record-backdrops.ts';
import {registerRecordBindings} from './job-record-bindings.ts';

test('#750 record backdrop exposes no verdict writer and rejects the stage-parts mutation',async()=>{
 const h=await harness(true);try{
  const ready=await h.screen.prepare(h.f.display,new AbortController().signal);expect(ready?.record?.picture).toBeTruthy();
  Object.assign(ready!.record!.picture!,{parts:{sourceHash:'synthetic-parts'}});
  h.screen.commit(ready!);await h.screen.painted(ready!,new AbortController().signal);
  const host=rigHost()!;expect(host.subject).toBe('parts');expect(host.access.capability).toBeNull();expect(host.access.headers().has('X-Review-Capability')).toBe(false);
  expect(host).not.toHaveProperty('submitParts');
  expect(host).not.toHaveProperty('submit');
  expect(typeof host.submitComments).toBe('function');
  for(const method of ['POST','PUT','PATCH','DELETE'])await expect(host.read('/api/stage-parts/verdict',method)).rejects.toThrow('JOB_REVIEW_READ_ONLY');
  expect(h.submitted).toHaveLength(0);
 }finally{await h.close();}
});

test('#750 latest picture loads despite incompatible historical pending asks and an intervening record',async()=>{
 const h=await harness(true);try{
  const picture=h.f.backdrop!,middle=structuredClone(h.f.display),current=structuredClone(h.f.display);
  Object.assign(middle.publication,{publicationId:'middle',generation:3,previousPublicationId:picture.publication.publicationId});
  for(const key of ['entry','apiBase','assetsBase'] as const)(middle.routes as any)[key]=middle.routes[key].replace(current.publication.publicationId,'middle');
  Object.assign(current.publication,{generation:4,previousPublicationId:'middle'});h.f.fake.publications.set('middle',middle);
  h.state.pending.push({askId:'old-unsupported',publicationId:picture.publication.publicationId,source:picture.publication.source,status:'pending',subject:{kind:'signoff',stage:'plan-approved'}});
  const ready=await h.screen.prepare(current,new AbortController().signal);
  expect(ready!.record!.picture!.display.publication.publicationId).toBe(picture.publication.publicationId);
  expect(h.reads).toEqual(['middle',picture.publication.publicationId]);ready!.record!.inspection.dispose();
 }finally{await h.close();}
});

for(const mutant of ['foreign-job','cycle','generation','source','cancel-before','cancel-during'] as const)test('#750 bounded history refusal: '+mutant,async()=>{
 const h=await harness(true);try{
  const current=structuredClone(h.f.display),picture=h.f.backdrop!,candidate=structuredClone(picture),abort=new AbortController();
  if(mutant==='foreign-job')for(const key of ['entry','apiBase','assetsBase'] as const)(candidate.routes as any)[key]=candidate.routes[key].replace('/jobs/'+h.f.session.jobId+'/','/jobs/another-job/');
  if(mutant==='cycle')(current.publication as any).previousPublicationId=current.publication.publicationId;
  if(mutant==='generation')(candidate.publication as any).generation=current.publication.generation;
  if(mutant==='source')(candidate.publication.source as any).package.id='different-source';
  h.f.fake.publications.set(picture.publication.publicationId,candidate);
  if(mutant==='cancel-before')abort.abort();
  if(mutant==='cancel-during')h.f.fake.publications.get=(()=>{abort.abort();return candidate;}) as typeof h.f.fake.publications.get;
  await expect(h.screen.prepare(current,abort.signal)).rejects.toThrow(mutant.startsWith('cancel')?'JOB_PRELOAD_CANCELLED':'JOB_DISPLAY_MISMATCH');
  expect(h.reads.length).toBeLessThanOrEqual(1);expect(h.screen.mounted()).toBeNull();
 }finally{await h.close();}
});

test('#750 no picture, receipt rearm, ignored retired asks, dirty form identity and closed submit refusal',async()=>{
 const h=await harness();try{
  const ready=await h.screen.prepare(h.f.display,new AbortController().signal);expect(ready?.record?.picture).toBeNull();
  expect(ready!.record!.forms.size).toBe(0);
  // Exercise createJobFormDrafts' persistence seam on a synthetic form map while createJobRigScreen keeps record.forms empty across all retired asks.
  const form=h.dom.document.createElement('form'),fieldset=h.dom.document.createElement('fieldset'),note=h.dom.document.createElement('textarea') as unknown as HTMLTextAreaElement;
  note.name='note';note.value='retained reviewer words';fieldset.append(note);form.append(fieldset);
  const draftMap=new Map([[h.f.ask.askId,{form:form as unknown as HTMLFormElement,fieldset:fieldset as unknown as HTMLFieldSetElement,read:()=>({note:note.value}) as never,submissionId:'synthetic-submission',dirty:true,submitting:false}]]);
  const drafts=createJobFormDrafts({jobId:h.f.session.jobId,current:()=>ready!.record!.inspection,forms:()=>draftMap,storage:()=>({setItem:(k,v)=>{h.store.set(k,v);}})});
  drafts.saveDraft();
  const saved=[...h.store.values()][0]!;expect(saved).toContain('retained reviewer words');
  h.screen.commit(ready!);await h.screen.painted(ready!,new AbortController().signal);
  await expect(rigHost()!.submitComments!([],['before receipt'])).rejects.toThrow('JOB_ACT_SOURCE_STALE');
  h.state.receipt={publicationId:h.f.ask.publicationId,pageId:h.deps.pageId,displayedNonce:'first'};h.screen.changed(h.state);
  h.state.preparing=true;h.screen.changed(h.state);
  await expect(rigHost()!.submitComments!([],['while preparing'])).rejects.toThrow('JOB_ACT_SOURCE_STALE');
  h.state.preparing=false;h.state.receipt={publicationId:h.f.ask.publicationId,pageId:h.deps.pageId,displayedNonce:'rearmed'};
  // #1229 / #1230: checkpoint, interview-picks, signoff and reopen asks are all ignored and mount no forms.
  h.state.pending.push({...h.f.ask,askId:'ignored-picks',subject:{kind:'interview-picks',questionId:'rig_type',setId:'set_rig_type_01'}},{...h.f.ask,askId:'ignored-checkpoint',subject:{kind:'checkpoint',checkpointId:'step_layout'}},{...h.f.ask,askId:'ignored-signoff',subject:{kind:'signoff',stage:'plan-approved'}},{...h.f.ask,askId:'ignored-reopen',subject:{kind:'reopen',stage:'plan-approved'}});h.screen.changed(h.state);
  expect(ready!.record!.forms.size).toBe(0);
  expect(()=>formFor({...h.f.ask,publicationId:'foreign-publication'},ready!.record!.inspection,h.deps)).toThrow('JOB_DISPLAY_MISMATCH');
  expect(()=>formFor(h.f.ask,ready!.record!.inspection,h.deps)).toThrow('JOB_ACT_KIND_DISABLED');
  h.state.closed=true;h.screen.changed(h.state);
  await expect(rigHost()!.submitComments!([],['after close'])).rejects.toThrow('JOB_CLOSED');
  expect(h.submitted).toHaveLength(0);
 }finally{await h.close();}
});

test('#989, #1228, #1229 and #1230 a publication resumed with historical pending reopen, signoff, checkpoint and interview-picks asks loads with zero forms and submits comments',async()=>{
 const h=await harness();try{
  const interviewAsk=h.f.ask;
  const checkpointAsk:PendingAskV3={...h.f.ask,askId:'ask-checkpoint',subject:{kind:'checkpoint',checkpointId:'step_layout'}};
  const signoffAsk:PendingAskV3={...h.f.ask,askId:'ask-signoff',subject:{kind:'signoff',stage:'plan-approved'}};
  const reopenAsk:PendingAskV3={...h.f.ask,askId:'ask-reopen',subject:{kind:'reopen',stage:'plan-approved'}};
  h.state.pending=[reopenAsk,signoffAsk,checkpointAsk,interviewAsk];
  let mountedForms:readonly HTMLElement[]=[];
  h.options.load=async()=>{rigHost()!.attach({message(){},recordForms(forms){mountedForms=forms;}});rigHost()!.displayed();};
  const ready=await h.screen.prepare(h.f.display,new AbortController().signal);
  expect([...ready!.record!.forms.keys()]).toEqual([]);
  h.screen.commit(ready!);await h.screen.painted(ready!,new AbortController().signal);
  h.state.receipt={publicationId:interviewAsk.publicationId,pageId:h.deps.pageId,displayedNonce:'resumed-nonce'};
  h.screen.changed(h.state);
  expect(ready!.record!.forms.size).toBe(0);
  expect(mountedForms).toHaveLength(0);
  await expect(rigHost()!.submitComments!([],['comment on resumed job'])).rejects.toThrow('JOB_ACT_INVALID');
  expect(h.submitted).toEqual([{
   kind:'comments',
   publicationId:interviewAsk.publicationId,
   pageId:h.deps.pageId,
   displayedNonce:'resumed-nonce',
   expectedGeneration:h.state.generation,
   submissionId:h.submitted[0]!.submissionId,
   value:{comments:[{text:'comment on resumed job'}]},
  }]);
 }finally{await h.close();}
});

test('#1228 and #1229 publications declaring signoff or checkpoint show no form and no error on record, keep rig screen clean on legacy checkpoint asks, and replay historical acts byte-exact', async () => {
 const {parseRecordAct} = await import('../src/job-api.ts');
 const {matchesJobRecordAct, isPendingOwnerAsk} = await import('../web/job-session.ts');
 const h = await harness(true, 'fixture', 'signoff', false, 'direction-review');
 try {
  expect(isPendingOwnerAsk(h.f.ask)).toBe(false);
  const cpRecordAsk: PendingAskV3 = {...h.f.ask, askId: 'ask-checkpoint', subject: {kind: 'checkpoint', checkpointId: 'step_layout'}};
  expect(isPendingOwnerAsk(cpRecordAsk)).toBe(false);
  // 1) Record publication carrying sign-off and checkpoint subjects: no ask, pending signoff, and pending checkpoint all render zero forms and zero errors.
  for (const pending of [[] as PendingAskV3[], [h.f.ask], [cpRecordAsk]]) {
   h.state.pending = [...pending];
   let mountedForms: readonly HTMLElement[] = [];
   const messages: [string, boolean | undefined][] = [];
   h.options.load = async () => {
    rigHost()!.attach({message(text, error) {messages.push([text, error]);}, recordForms(forms) {mountedForms = forms;}});
    rigHost()!.displayed();
   };
   const ready = await h.screen.prepare(h.f.display, new AbortController().signal);
   expect(ready!.refusal).toBeUndefined();
   expect(ready!.record!.forms.size).toBe(0);
   expect(ready!.record!.picture).not.toBeNull();
   const tx = h.screen.commit(ready!);
   await h.screen.painted(ready!, new AbortController().signal);
   tx.finalize();
   expect(mountedForms).toEqual([]);
   expect(messages.filter(([, error]) => error)).toEqual([]);
   expect(rigHost()!.record?.hasPicture).toBe(true);
   ready!.record!.inspection.dispose();
  }
  // 2) Production-shaped rig publication: once without signoff ask (viewer + comment-only act@10 ready), once with a producer still sending signoff ask (named refusal JOB_ASK_UNSUPPORTED, not a broken page).
  const picture = h.f.backdrop!;
  h.state.pending = [];
  const cleanRig = await h.screen.prepare(picture, new AbortController().signal);
  expect(cleanRig!.refusal).toBeUndefined();
  const cleanTx = h.screen.commit(cleanRig!);
  await h.screen.painted(cleanRig!, new AbortController().signal);
  cleanTx.finalize();
  expect(typeof rigHost()!.submitComments).toBe('function');
  expect(rigHost()!.verdictComments?.rows).toEqual([]);
  const staleProducerAsk: PendingAskV3 = {askId: 'producer-signoff', publicationId: picture.publication.publicationId, source: picture.publication.source, status: 'pending', subject: {kind: 'signoff', stage: 'plan-approved'}};
  h.state.pending = [staleProducerAsk];
  const refusedRig = await h.screen.prepare(picture, new AbortController().signal);
  expect(refusedRig!.refusal).toBe('JOB_ASK_UNSUPPORTED');
  const refusedTx = h.screen.commit(refusedRig!);
  await h.screen.painted(refusedRig!, new AbortController().signal);
  refusedTx.finalize();
  expect(rigHost()!.unavailable).toBe('JOB_ASK_UNSUPPORTED');
  // 3) Fresh signoff submissions refuse JOB_ACT_KIND_DISABLED, while historical signoff act@4 still reads and replays byte for byte.
  const refused = await h.f.ports.commitUIAct(h.f.session.jobId, new Request(h.f.origin + '/ui/acts', {
   method: 'POST',
   body: JSON.stringify({
    kind: 'signoff', publicationId: h.f.ask.publicationId, askId: h.f.ask.askId,
    pageId: 'historical-page', displayedNonce: 'historical-nonce',
    expectedGeneration: h.f.display.publication.generation, submissionId: 'fresh-signoff',
    value: {stage: 'direction-review', decision: 'approved', words: '[general]\nFresh approval'},
   }),
  }));
  expect(refused).toMatchObject({ok: false, error: {code: 'JOB_ACT_KIND_DISABLED'}});
  if (h.f.ask.source.subject !== 'plan') throw new Error('Expected plan source');
  const {directionReview: _summary, ...binding} = h.f.ask.source;
  const historical: ActV3 = {
   schema: 'rig-review/act@4', actId: 'act-historical-signoff', jobId: h.f.session.jobId,
   askId: h.f.ask.askId, publicationId: h.f.ask.publicationId, kind: 'signoff',
   authority: {actor: 'human', channel: 'review-ui', reviewer: {id: 'synthetic-owner', role: 'owner'}},
   at: '2026-11-08T12:00:00.000Z',
   source: binding,
   value: {stage: 'direction-review', decision: 'approved', words: '[general]\nHistorical approval'},
  };
  const storedBytes = JSON.stringify(historical);
  expect(JSON.stringify(parseRecordAct(JSON.parse(storedBytes)))).toBe(storedBytes);
  expect(matchesJobRecordAct(h.f.ask, historical, h.f.session.jobId)).toBe(true);
  // #1229: legacy pending checkpoint ask on a model package keeps the rig screen clean without refusal, fresh submission refuses JOB_ACT_KIND_DISABLED, and historical checkpoint act@4 matches.
  const plannedPkgSource = {...picture.publication.source, plan: {steps: [{id: 'step-one', hash: '1'.repeat(64)}]}} as typeof picture.publication.source;
  const plannedPicture = {...picture, publication: {...picture.publication, source: plannedPkgSource}} as typeof picture;
  const legacyPkgCp: PendingAskV3 = {askId: 'legacy-pkg-cp', publicationId: plannedPicture.publication.publicationId, source: plannedPkgSource, status: 'pending', subject: {kind: 'checkpoint', checkpointId: 'step-one'}};
  h.state.pending = [legacyPkgCp];
  const legacyRig = await h.screen.prepare(plannedPicture, new AbortController().signal);
  expect(legacyRig!.refusal).toBeUndefined();
  const refusedCp = await h.f.ports.commitUIAct(h.f.session.jobId, new Request(h.f.origin + '/ui/acts', {
   method: 'POST',
   body: JSON.stringify({
    kind: 'checkpoint', publicationId: cpRecordAsk.publicationId, askId: cpRecordAsk.askId,
    pageId: 'historical-page', displayedNonce: 'historical-nonce',
    expectedGeneration: h.f.display.publication.generation, submissionId: 'fresh-checkpoint',
    value: {checkpointId: 'step_layout', outcome: 'pass', words: '[general]\nFresh pass'},
   }),
  }));
  expect(refusedCp).toMatchObject({ok: false, error: {code: 'JOB_ACT_KIND_DISABLED'}});
  const historicalCp: ActV3 = {
   schema: 'rig-review/act@4', actId: 'act-historical-cp', jobId: h.f.session.jobId,
   askId: cpRecordAsk.askId, publicationId: cpRecordAsk.publicationId, kind: 'checkpoint',
   authority: {actor: 'human', channel: 'review-ui', reviewer: {id: 'synthetic-owner', role: 'owner'}},
   at: '2026-11-08T12:00:00.000Z',
   source: binding,
   value: {checkpointId: 'step_layout', planStepId: 'step_layout', outcome: 'pass', words: '[general]\nHistorical pass'},
  };
  expect(JSON.stringify(parseRecordAct(JSON.parse(JSON.stringify(historicalCp))))).toBe(JSON.stringify(historicalCp));
  expect(matchesJobRecordAct(cpRecordAsk, historicalCp, h.f.session.jobId)).toBe(true);
 } finally {
  await h.close();
 }
});

test('#750 record metadata mismatch refuses',async()=>{
 const h=await harness(),original=globalThis.fetch;try{
  globalThis.fetch=(async(input,init)=>{const response=await original(input,init);if(String(input).endsWith('/api/review')){const body=await response.json();body.sourceHash='f'.repeat(64);return Response.json(body);}return response;}) as typeof fetch;
  await expect(h.screen.prepare(h.f.display,new AbortController().signal)).rejects.toThrow('JOB_DISPLAY_MISMATCH');
 }finally{globalThis.fetch=original;await h.close();}
});

test('#750 missing record form dependencies refuse before legacy fallback',async()=>{
 const h=await harness();try{const screen=createJobRigScreen({...h.options,formDependencies:undefined});await expect(screen.prepare(h.f.display,new AbortController().signal)).rejects.toThrow('JOB_ACT_KIND_DISABLED');expect(screen.mounted()).toBeNull();}finally{await h.close();}
});

test('#774 all shared publications keep one stream; cancellation never mounts another screen',async()=>{
 const source=await readFile(new URL('../web/job-session-mount.ts',import.meta.url),'utf8');
 const start=source.indexOf('export async function mountJobScreen(');
 const body=source.slice(start).replace('export async function mountJobScreen','async function mountJobScreen').replace("await import('./i18n.ts')",'i18nDouble');
 const run=new Function('environment',`with(environment){${new Bun.Transpiler({loader:'ts'}).transformSync(body)};return mountJobScreen;}`);
 for(const mounted of [false,true]){
  let adapter:any,streams=0,aborted=false,paints=0,reports=0,changed=0;const notices:string[]=[];let notice:any;
  const prepared={},controller=new AbortController();
  const environment={enCatalog,koCatalog,document:{createElement:()=>notice=({dataset:{},setAttribute(){}})},sessionStorage:{},localStorage:{},location:{href:'http://127.0.0.1/jobs/fixture/',origin:'http://127.0.0.1'},history:{replaceState(){}},crypto,AbortController,URL,
   jobWindowAccess:()=>({jobId:'fixture'}),i18nDouble:{onLanguageChange:()=>()=>{}},t:(key:string)=>key,createJobFormHelpers:()=>({}),createJobFormDrafts:()=>({saveDraft(){}}),createJobWindowTransport:()=>({}),
   createJobRigScreen:()=>({waiting:async()=>{},mounted:()=>mounted?prepared:null,prepare:async()=>prepared,changed(){changed++;},report(){reports++;},painted:async()=>{paints++;}}),
   createJobWindow:(options:any)=>{adapter=options.adapter;return {stop(){aborted=true;},state:()=>({}),event(){}};},startJobWindowEvents:()=>{streams++;return {done:Promise.resolve(),displayed(){}};},
   assertJobAskSource(){},jobPublicationRoutes,jobWindowRefusal:String,globalThis:{addEventListener(){},removeEventListener(){}},JOB_HUB_READY:'ready',jobHubMessageMatches(){}};
  const stop=await run(environment)({append(){notices.push('append');},prepend(){notices.push('prepend');},querySelectorAll:()=>[]});
  expect(await adapter.prepare({},controller.signal)).toBe(prepared);await adapter.painted(prepared,controller.signal);expect(paints).toBe(1);
  adapter.changed({error:'fixture load failure'});expect(changed).toBe(1);expect(reports).toBe(mounted?0:0);expect(notices).toEqual(mounted?[]:['prepend']);
  if(!mounted){expect(notice.title).toBe('JOB_WINDOW_FAILED');adapter.changed({error:new Error('JOB_CAPABILITY_REQUIRED')});expect(notice.title).toBe('JOB_CAPABILITY_LINK_LOST');adapter.changed({error:'JOB_STREAM_FAILED'});expect(notice.title).toBe('JOB_STREAM_FAILED');}
  controller.abort();await adapter.painted(prepared,controller.signal);expect(paints).toBe(1);
  stop();expect(aborted).toBe(true);await adapter.painted(prepared,new AbortController().signal);expect(paints).toBe(1);expect(streams).toBe(1);stop();
 }
});

test('#750 / #1230 the record interview writer refuses JOB_ACT_KIND_DISABLED and persists nothing',async()=>{
 const f=await recordScreenFixture('interview-picks');try{
  const result=await f.ports.commitUIAct(f.session.jobId,new Request(f.origin+'/ui/acts',{method:'POST',body:JSON.stringify({kind:'interview-picks',publicationId:f.ask.publicationId,askId:f.ask.askId,pageId:'page',displayedNonce:'nonce',expectedGeneration:f.display.publication.generation,submissionId:'submission',value:{questionId:(f.ask.subject as {questionId:string}).questionId,selections:[{itemId:'topology',optionId:'topology_other',otherText:'  original Other\n'},{itemId:'detail_level',optionId:'density_high',otherText:null}],note:'  original note\n'}})}));
  expect(result).toMatchObject({ok:false,error:{code:'JOB_ACT_KIND_DISABLED'}});expect(f.files).toEqual([]);
 }finally{await f.close();}
});


test('#750 interview publication follows a genuinely retained picture before pending options',async()=>{
 const f=await recordScreenFixture('interview-picks',true);try{
  expect(f.display.publication.previousPublicationId).toBe(f.backdrop!.publication.publicationId);expect(f.display.publication.source.subject).toBe('option-set');
  const picture=f.session.retainedSourceV3(f.backdrop!.publication.publicationId);expect('record' in picture.source).toBe(false);expect((await f.metadata()).recordSource).toEqual(f.display.publication.source);
 }finally{await f.close();}
});


for(const picture of [false,true])test('#743 record host keeps its own source and never inherits backdrop navigation; picture='+picture,async()=>{
 const h=await harness(picture);try{
  const ready=await h.screen.prepare(h.f.display,new AbortController().signal);const tx=h.screen.commit(ready!);
  await h.screen.painted(ready!,new AbortController().signal);tx.finalize();
  expect(rigHost()!.record?.hasPicture).toBe(picture);expect(rigHost()!.navigation).toBeUndefined();
  expect(rigHost()!.record?.sourceHash).toBe(h.f.display.publication.source.sourceHash);
 }finally{await h.close();}
});

test('#743 record inspection lifetime follows ack finalization; rollback retains old forms and navigation does not cross record boundary',async()=>{
 const h=await harness(true);try{
  h.options.load=async()=>{rigHost()!.attach({message(){},recordForms(){},navigation:()=>({subject:'rig',bookmark:{time:9}} as never)});rigHost()!.displayed();};
  const first=await h.screen.prepare(h.f.display,new AbortController().signal);let oldDisposed=0;
  const close=first!.record!.inspection.dispose.bind(first!.record!.inspection);first!.record!.inspection.dispose=()=>{oldDisposed++;close();};
  let tx=h.screen.commit(first!);await h.screen.painted(first!,new AbortController().signal);tx.finalize();
  const oldForms=first!.record!.forms;expect(oldForms.size).toBe(0);
  let formDisposed=0;
  const entry={form:h.dom.document.createElement('form') as unknown as HTMLFormElement,fieldset:h.dom.document.createElement('fieldset') as unknown as HTMLFieldSetElement,read:()=>({} as never),submissionId:'s1',dirty:false,submitting:false,dispose(){formDisposed++;}};
  oldForms.set(h.f.ask.askId,entry);
  const candidate=await h.screen.prepare(h.f.display,new AbortController().signal);tx=h.screen.commit(candidate!);await h.screen.painted(candidate!,new AbortController().signal);
  expect(oldDisposed).toBe(0);await tx.rollback();candidate!.record!.inspection.dispose();
  expect(h.screen.mounted()).toBe(first);expect(first!.record!.forms).toBe(oldForms);expect(oldForms.get(h.f.ask.askId)).toBe(entry);expect(oldDisposed).toBe(0);expect(formDisposed).toBe(0);
  const picture=first!.record!.picture!;tx=h.screen.commit(picture);await h.screen.painted(picture,new AbortController().signal);
  expect(rigHost()!.navigation).toBeUndefined();expect(rigHost()!.record).toBeUndefined();
  expect(await rigHost()!.read('/api/session','GET')).toMatchObject({sourceHash:picture.display.publication.source.sourceHash,feedback:[]});
  expect(oldDisposed).toBe(0);
  tx.finalize();expect(oldDisposed).toBe(1);expect(formDisposed).toBe(1);expect(h.screen.mounted()).toBe(picture);
 }finally{await h.close();}
});

test('#743 picture modal forms survive rollback and dispose with their inspection only after finalization',async()=>{
 const h=await harness(true);try{
  const ready=await h.screen.prepare(h.f.display,new AbortController().signal),record=ready!.record!;
  expect(record.forms.size).toBe(0);
  let inspectionDisposed=0,formDisposed=0;
  const entry={form:h.dom.document.createElement('form') as unknown as HTMLFormElement,fieldset:h.dom.document.createElement('fieldset') as unknown as HTMLFieldSetElement,read:()=>({} as never),submissionId:'s2',dirty:false,submitting:false,dispose(){formDisposed++;}};
  record.forms.set(h.f.ask.askId,entry);
  const modal={...record.picture!,modals:{inspection:record.inspection,forms:record.forms}};
  const close=record.inspection.dispose.bind(record.inspection);record.inspection.dispose=()=>{inspectionDisposed++;close();};
  h.screen.commit(modal).finalize();
  let tx=h.screen.commit(record.picture!);expect(inspectionDisposed).toBe(0);expect(formDisposed).toBe(0);
  await tx.rollback();expect(h.screen.mounted()).toBe(modal);expect(modal.modals.forms.get(h.f.ask.askId)).toBe(entry);
  expect(inspectionDisposed).toBe(0);expect(formDisposed).toBe(0);
  tx=h.screen.commit(record.picture!);expect(inspectionDisposed).toBe(0);tx.finalize();
  expect(inspectionDisposed).toBe(1);expect(formDisposed).toBe(1);
 }finally{await h.close();}
});

test('#715 a parts-backed record uses the real parts host and source binding',async()=>{
 const h=await harness('parts');try{
  const ready=await h.screen.prepare(h.f.display,new AbortController().signal);
  expect(ready?.record?.picture?.parts?.items.map(item=>item.name)).toEqual(['body','front']);
  expect(ready!.record!.forms.size).toBe(0);
  h.screen.commit(ready!);await h.screen.painted(ready!,new AbortController().signal);
  expect(rigHost()!.subject).toBe('parts');expect(rigHost()!.record?.sourceHash).toBe(h.f.display.publication.source.sourceHash);
  expect(typeof rigHost()!.submitComments).toBe('function');
 }finally{await h.close();}
});
registerRecordBackdrops();

registerRecordBindings();
