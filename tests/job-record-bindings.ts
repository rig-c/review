import {enCatalog} from '../web/catalog-en.ts';
import {jobHash} from '../src/job-api.ts';
import {expect,test} from 'bun:test';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {rigHost} from '../web/rig-host.ts';
import {createJobFormHelpers,formFor,prepareJobForms,prepareJobInspection,type JobFormDependencies} from '../web/job-session.ts';
import {JOB_API_V3_SCHEMA,jobRawActMediaType,type ActV3,type JobFileIdentity} from '../src/job-contract.ts';
import {optionSetsJobFixture,recordScreenDom,recordScreenFixture} from './helpers/job-record-screen-fixture.ts';
import {seedHistoricalPicksAct} from './helpers/historical-picks-act.ts';
import {rigPictureCases,SYNTHETIC_RIG_MODEL,SYNTHETIC_RIG_PAGE,SYNTHETIC_RIG_ROOT} from './helpers/job-record-fixture.ts';
import {harness} from './job-record-harness.ts';

export function registerRecordBindings(){
 test('#1112 / #1230 a sealed rig question refuses formFor and fresh submissions while exporting the original binding of a historical act', async () => {
  type RigQuestion = NonNullable<Awaited<ReturnType<typeof prepareJobInspection>>['interview']>['questions'][number] & {set:{context:{kind:'rig';rig_version:number;parts:{files:JobFileIdentity[]}}}};
  const f = await optionSetsJobFixture({count:1,boundRig:true,sealAcceptedParts:true});
  const dom = await recordScreenDom();
  const i18n = await import('../web/i18n.ts');
  const preference = i18n.getLanguagePreference(), link = i18n.getLinkLanguage();
  let inspection: Awaited<ReturnType<typeof prepareJobInspection>> | undefined;
  try {
   dom.set('location',{origin:f.origin});
   i18n.setLinkLanguage(null);
   i18n.setLanguagePreference('en');
   const ask = f.asks[0]!, source = f.publication.source;
   if (source.subject !== 'option-set' || ask.subject.kind !== 'interview-picks') throw new Error('Expected a record question');
   const ref = f.workspace.optionSetFile;
   const response = await fetch(f.origin+f.display.routes.apiBase+'interview');
   expect(response.status).toBe(200);
   const {questions} = await response.json() as {questions:RigQuestion[]};
   expect(questions).toHaveLength(1);
   const question = questions[0]!;
   expect(question.ref).toEqual(ref);
   expect(question).toMatchObject({hasParts:false,images:[],set:{context:{kind:'rig',rig_version:3}}});
   const context = question.set.context;
   expect(context.parts.files.map(file => file.path)).toEqual([
    'derived/drafts/synthetic/parts.json','derived/drafts/synthetic/parts/body.png',
   ]);
   const retained = f.session.retainedSourceV3(f.publication.publicationId);
   for (const file of context.parts.files) {
    expect(retained.seals).toContainEqual(file);
    expect(jobHash(await readFile(retained.snapshotRoot+'/'+file.path))).toBe(file.sha256);
   }
   inspection = await prepareJobInspection(f.display,new AbortController().signal,true,false);
   expect(inspection.metadata.manifest?.model).toBe(SYNTHETIC_RIG_MODEL);
   const pageId = 'page-review-1112';
   const receipt = f.session.ackDisplayed({publicationId:ask.publicationId,pageId,sourceHash:source.sourceHash});
   const node: JobFormDependencies['node'] = (tag,key) => {
    const element = dom.document.createElement(tag);
    if (key) {element.dataset.jobText=key;element.textContent=i18n.t(key);}
    return element;
   };
   expect(() => formFor(ask,inspection!,{node,translate:i18n.t,
    helpers:{...createJobFormHelpers(node,i18n.t),assertJobAskSource:(bound,display)=>{prepareJobForms(display,[bound],()=>null);}},
    draftStorage:()=>({getItem:()=>null}),localDraftKey:()=> 'review-1112',saveDraft(){},
    pageId,access:{capability:f.session.hostCredentials().ui},
    window:{state:()=>({...f.session.status(),receipt,preparing:false,closed:false}),
     async submit(){throw new Error('unexpected submit');}},
   })).toThrow('JOB_ACT_KIND_DISABLED');
   const item = question.set.asks[0]!, option = item.options.find(item => item.recommended)!;
   const selections = [{itemId:item.id,optionId:option.id,otherText:null}];
   expect(() => f.session.commitUIAct({
    kind:'interview-picks',publicationId:ask.publicationId,askId:ask.askId,pageId,displayedNonce:receipt.displayedNonce,
    expectedGeneration:f.session.status().generation,submissionId:'review-1112-fresh',
    value:{questionId:question.set.question,selections,note:''},
   })).toThrow('JOB_ACT_KIND_DISABLED');
   // The original binding is still exported for a picks act committed before the refusal.
   const act = seedHistoricalPicksAct(f.session,{publicationId:ask.publicationId,pageId,displayedNonce:receipt.displayedNonce,
    expectedGeneration:f.session.status().generation,submissionId:'review-1112-historical',
    value:{questionId:question.set.question,selections,note:''},
    questionId:question.set.question,setId:question.set.id,optionSetSha256:ref.sha256}) as unknown as ActV3;
   expect(act).toMatchObject({kind:'interview-picks',source:{optionSetFile:ref,optionSet:{id:question.set.id,sha256:ref.sha256}}});
   const exported = await fetch(`${f.origin}/jobs/${f.session.jobId}/api`,{method:'POST',headers:{
    'Content-Type':'application/json',Accept:jobRawActMediaType,Authorization:'Bearer '+f.session.writerGrant().fetchCapability,
   },body:JSON.stringify({schema:JOB_API_V3_SCHEMA,jobId:f.session.jobId,requestId:'review-1112-export',verb:'fetch-act',actId:act.actId})});
   expect(exported.status).toBe(200);
   expect(exported.headers.get('Content-Type')).toBe(jobRawActMediaType);
   expect(await exported.text()).toBe(JSON.stringify(act));
  } finally {
   inspection?.dispose();
   i18n.setLinkLanguage(link);
   i18n.setLanguagePreference(preference);
   dom.restore();
   await f.close();
  }
 });

 test.each([
  ['bound parts',true,undefined,undefined],
  ['missing rig',false,'rig','rig'],
  ['missing scene',false,'unsealed-scene','scene'],
  ['no picture',false,'legacy',undefined],
 ] as const)('#1112 / #1230 record option-set exposes bound parts or missing-picture signals on the host with no answer form (%s)', async (_name,boundParts,postPicture,expectedMissing) => {
  const h = await harness(false,'fixture','interview-picks',boundParts,undefined,postPicture);
  try {
   const ready = await h.screen.prepare(h.f.display,new AbortController().signal);
   expect(ready!.record!.forms.size).toBe(0);
   const question = ready!.record!.inspection.interview!.questions[0]!;
   expect(question.hasParts).toBe(boundParts);
   expect(() => formFor(h.f.ask,ready!.record!.inspection,h.deps)).toThrow('JOB_ACT_KIND_DISABLED');
   h.screen.commit(ready!);
   await h.screen.painted(ready!,new AbortController().signal);
   const host = rigHost()!;
   expect(host.subject).toBe(boundParts ? 'parts' : undefined);
   expect(host.record?.missingPicture).toBe(expectedMissing);
  } finally {
   await h.close();
  }
 });

 test.each(['scene','unsealed-scene','rig','rig-painting-second','legacy'] as const)('#929 projects only a sealed question picture for %s', async variant => {
  const fixture=await recordScreenFixture('interview-picks',false,undefined,undefined,false,true,undefined,false,false,variant);
  try {
   const base=fixture.origin+fixture.display.routes.apiBase;
   const response=await fetch(base+'interview');
   expect(response.status).toBe(200);
   const {questions:[question]}=await response.json() as {questions:{images:{name:string;url:string}[];scenePicture?:true;missingPicture?:string}[]};
   expect(question).toBeDefined();
   if(variant==='scene'){
    expect(question!.scenePicture).toBe(true);
    expect(question!.images.map(image=>image.name)).toEqual(['background']);
    const image=await fetch(base+'interview/image/'+question!.images[0]!.url.split('/').slice(-2).join('/'));
    expect(image.status).toBe(200);
    expect(Buffer.from(await image.arrayBuffer())).toEqual(await readFile(fixture.root+'/evidence/plate.png'));
   }else{
    expect(question!.images.map(image=>image.name)).toEqual(variant==='legacy'?[]:['reference.png']);
    if(variant!=='legacy'){
     const image=await fetch(base+'interview/image/'+question!.images[0]!.url.split('/').slice(-2).join('/'));
     expect(image.status).toBe(200);
     expect(Buffer.from(await image.arrayBuffer())).toEqual(await readFile(fixture.root+'/inputs/reference.png'));
    }
    expect(question!.missingPicture).toBe(variant==='legacy'?undefined:(variant==='rig'||variant==='rig-painting-second')?'rig':'scene');
   }
  }finally{await fixture.close();}
 });

 test('#955 refuses a missing rig and an unsealed original painting', async () => {
  const fixture = await recordScreenFixture('interview-picks',false,undefined,undefined,false,true,undefined,false,false,'rig-no-painting');
  try {
   const response = await fetch(fixture.origin + fixture.display.routes.apiBase + 'interview');
   expect(response.status).toBe(409);
   expect(await response.json()).toMatchObject({ok:false,error:{code:'JOB_SOURCE_UNRETAINABLE'}});
  } finally {await fixture.close();}
 });

 test.each(rigPictureCases)('#929 variant B resolves the rig picture for %s', async variant => {
  const fixture = await recordScreenFixture('interview-picks',false,undefined,undefined,false,true,undefined,false,false,variant);
  try {
   const {publication,routes} = fixture.display;
   const base = fixture.origin + routes.apiBase;
   const assets = fixture.origin + routes.assetsBase;
   const build = SYNTHETIC_RIG_ROOT + '/out/check/';
   const source = publication.source;
   if (!('record' in source)) throw new Error('Expected a record publication');
   expect(publication.previousPublicationId).toBeNull();
   expect(fixture.reader.calls.map(call => call.phase)).toEqual(['inventory','retained']);
   if (variant === 'rig-retained-model-hash') {
    // Change only the retained bytes after publication, before either view route can cache a result.
    const retained = fixture.session.retainedSourceV3(publication.publicationId);
    const modelPath = build+SYNTHETIC_RIG_MODEL, retainedPath = retained.snapshotRoot+'/'+modelPath;
    const modelHash = source.files.find(row => row.path === modelPath)!.sha256;
    const bytes = await readFile(retainedPath);
    expect(retained.seals.find(row => row.path === modelPath)?.sha256).toBe(modelHash);
    expect(jobHash(bytes)).toBe(modelHash);
    const changed = Buffer.concat([bytes,Buffer.from('\n')]);
    expect(jobHash(changed)).not.toBe(modelHash);
    await writeFile(retainedPath,changed);
   }
   const interview = await fetch(base+'interview');
   expect(interview.status).toBe(200);
   const {questions:[question]} = await interview.json();
   expect(question).toMatchObject({editable:true,images:variant==='bound-rig'?[]:[{name:'reference.png'}],set:{question:'post_timing',id:'post-picture'}});
   const review = await fetch(base+'review');
   expect(review.status).toBe(200);
   const metadata = await review.json();
   expect(metadata.recordSource).toEqual(publication.source);
   expect(metadata.sourceHash).toBe(publication.source.sourceHash);
   if (variant !== 'bound-rig') {
    expect(question.missingPicture).toBe('rig');
    expect(metadata.capabilities.playback).toBe(false);
    expect(Object.hasOwn(metadata,'manifest')).toBe(false);
    expect(Object.hasOwn(metadata,'reviewedSource')).toBe(false);
    for (const path of [SYNTHETIC_RIG_MODEL,SYNTHETIC_RIG_PAGE,'config.json']) {
     const refused = await fetch(assets+path);
     expect(refused.status).toBe(404);
     expect((await refused.json()).error.code).toBe('JOB_SOURCE_UNRETAINABLE');
    }
    return;
   }
   const modelHash = source.files.find(row => row.path === build+SYNTHETIC_RIG_MODEL)!.sha256;
   expect(Object.hasOwn(question,'missingPicture')).toBe(false);
   expect(metadata.capabilities).toMatchObject({playback:true,interview:true,preRig:false});
   expect(metadata.manifest).toMatchObject({model:SYNTHETIC_RIG_MODEL,references:[]});
   expect(metadata.reviewedSource).toMatchObject({
    rig:{path:SYNTHETIC_RIG_MODEL,sha256:modelHash},
   });
   expect(metadata.reviewedSource.handoff).toBeUndefined();
   expect(metadata.capabilities.modeling).toBe(false);
   expect(source.files.filter(row => row.path.startsWith(build+'build/')).map(row => row.path.slice(build.length)))
    .toEqual(['build/run.json','build/skeleton.atlas','build/skeleton.json',SYNTHETIC_RIG_MODEL,SYNTHETIC_RIG_PAGE]);
   for (const path of [SYNTHETIC_RIG_MODEL,SYNTHETIC_RIG_PAGE]) {
    const response = await fetch(assets+path);
    expect(response.status).toBe(200);
    expect(jobHash(Buffer.from(await response.arrayBuffer())))
     .toBe(source.files.find(row => row.path === build+path)!.sha256);
   }
   for (const path of ['build/unsealed.png','config.json']) {
    const refused = await fetch(assets+path);
    expect(refused.status).toBe(404);
    expect((await refused.json()).error.code).toBe('JOB_SOURCE_UNRETAINABLE');
   }
   fixture.suppressRigPicture();
   const suppressed = await fixture.metadata();
   expect(suppressed.recordSource).toEqual(source);
   expect(suppressed.sourceHash).toBe(source.sourceHash);
   expect(suppressed.capabilities.playback).toBe(false);
   expect(Object.hasOwn(suppressed,'manifest')).toBe(false);
   expect(Object.hasOwn(suppressed,'reviewedSource')).toBe(false);
   const suppressedInterview = await (await fetch(base+'interview')).json();
   expect(suppressedInterview.questions).toEqual([{...question,missingPicture:'rig'}]);
  } finally { await fixture.close(); }
 });

 test.each(['none','record','model','version','partial'] as const)('#929 client verifies the record rig binding (%s)', async plant => {
  const fixture = await recordScreenFixture('interview-picks',false,undefined,undefined,false,true,undefined,false,false,'bound-rig');
  const dom = await recordScreenDom();
  const originalFetch = globalThis.fetch;
  const assetRequests: string[] = [];
  try {
   dom.set('location',{origin:fixture.origin});
   dom.set('fetch',async (...args: Parameters<typeof fetch>) => {
    const path = new URL(String(args[0])).pathname;
    if (path.startsWith(fixture.display.routes.assetsBase)) assetRequests.push(path);
    const response = await originalFetch(...args);
    if (path.endsWith('/api/review') && plant !== 'version') {
     const body = await response.json();
     if (plant === 'record') body.recordSource.projectHash = '0'.repeat(64);
     if (plant === 'model') body.reviewedSource.rig.sha256 = '0'.repeat(64);
     if (plant === 'partial') delete body.manifest;
     return Response.json(body);
    }
    if (path.endsWith('/api/interview') && plant === 'version') {
     const body = await response.json();
     body.questions[0].set.context.rig_version = 2;
     return Response.json(body);
    }
    return response;
   });
   const prepared = prepareJobInspection(fixture.display,new AbortController().signal);
   if (plant === 'none') {
    const ready = await prepared;
    try {
     expect(ready.metadata.manifest?.model).toBe(SYNTHETIC_RIG_MODEL);
     expect(ready.assets).toBeNull();
     expect(ready.player).toBeNull();
    } finally { ready.dispose(); }
   } else {
    await expect(prepared).rejects.toThrow('JOB_DISPLAY_MISMATCH');
   }
   expect(assetRequests).toEqual([]);
  } finally {
   dom.restore();
   await fixture.close();
  }
 });

 test.each(['same rig','third question names another rig'] as const)('#1101 verifies all three question bindings (%s)', async variant => {
  type RigQuestion = NonNullable<Awaited<ReturnType<typeof prepareJobInspection>>['interview']>['questions'][number] & {set:{context:{kind:'rig';rig_version:number}}};
  const fixture = await optionSetsJobFixture({count:3,boundRig:true});
  const dom = await recordScreenDom();
  const originalFetch = globalThis.fetch;
  const assetRequests: string[] = [];
  const questionVersions: number[] = [];
  try {
   dom.set('location',{origin:fixture.origin});
   dom.set('fetch',async (...args: Parameters<typeof fetch>) => {
    const path = new URL(String(args[0])).pathname;
    if (path.startsWith(fixture.display.routes.assetsBase)) assetRequests.push(path);
    const response = await originalFetch(...args);
    if (path !== fixture.display.routes.apiBase+'interview') return response;
    expect(response.status).toBe(200);
    const body: {questions: RigQuestion[]} = await response.json();
    expect(body.questions.map(question => question.set.question)).toEqual(['bones','meshes','constraints']);
    if (variant === 'third question names another rig') {
     const question = body.questions[2]!;
     body.questions[2] = {...question,set:{...question.set,context:{...question.set.context,rig_version:4}}};
    }
    questionVersions.push(...body.questions.map(question => question.set.context.rig_version));
    return Response.json(body);
   });
   const prepared = prepareJobInspection(fixture.display,new AbortController().signal,true,false);
   if (variant === 'same rig') {
    const ready = await prepared;
    try {
     expect(ready.metadata.manifest?.model).toBe(SYNTHETIC_RIG_MODEL);
     expect(ready.interview?.questions).toHaveLength(3);
     expect(questionVersions).toEqual([3,3,3]);
    } finally { ready.dispose(); }
   } else {
    await expect(prepared).rejects.toThrow('JOB_DISPLAY_MISMATCH');
    expect(questionVersions).toEqual([3,3,4]);
   }
   expect(assetRequests).toEqual([]);
  } finally {
   dom.restore();
   await fixture.close();
  }
 });

 test('#1123 and #974 plan grounds resolve interview IDs before overlapping steps and keep plain step and unknown IDs', async () => {
  const prompt = '  Keep the hat with the head?  ';
  const multiple = ['First question?\r\nContinue here.', '  Second question?  '];
  const absence = enCatalog['job.plan.field.absent'];
  const fixture = await recordScreenFixture('signoff', false, undefined, 'plan-approved', false, true, undefined, false, false, undefined, {
   text: {
    does: 'Assemble post scene',
    produces: 'Post composition pass',
    bar: 'Matches declared timing and framing',
    rests_on: ['post_timing', 'rig_type', 'bones_guide', 'step_layout', 'step_weights', 'unknown_question_id', 'missing', 'multiple'],
   },
   interview: {
    framing: [{ id: 'rig_type', text: 'What is this: a character rig or a full-screen scene?' }],
    waypoints: [
     { id: 'bones_guide', text: 'How many segments should the limb bones use?' },
     { id: 'step_layout', prompts: [{ text: prompt }] },
     { id: 'missing', prompts: [] },
     { id: 'multiple', text: 'Legacy label', prompts: [
      { text: multiple[0] }, { text: '  ' }, { id: 'no-text' }, { text: multiple[1] },
     ] },
    ],
    post: { items: [
     { id: 'post_timing', text: 'How long, does it loop, and where are the beats?' },
     { id: 'step_layout', text: 'Later duplicate question' },
    ] },
   },
  });
  const dom = await recordScreenDom();
  try {
   dom.set('location', { origin: fixture.origin });
   const path = join(fixture.root, 'project.json');
   const source = structuredClone(fixture.ask.source);
   const recordHash = jobHash(await readFile(path));
   const inspection = await prepareJobInspection(fixture.display, new AbortController().signal);
   try {
    const translate = (key: string) => key === 'job.plan.field.absent' ? absence : key;
    const node = ((tag: string, key?: string) => {
     const element = dom.document.createElement(tag);
     if (key) element.textContent = translate(key);
     return element;
    }) as JobFormDependencies['node'];
    const helpers = createJobFormHelpers(node, translate);
    expect(Object.keys(inspection.metadata.planText!)).toEqual(['schema', 'record', 'status', 'steps', 'questions']);
    expect(inspection.metadata.planText).toMatchObject({record: {sha256: recordHash}, questions: {step_layout: prompt}});
    const list = helpers.planTextList(fixture.ask.source.plan!, inspection.metadata.planText, 'step_layout');
    const rows = [...list.querySelector('[data-job-plan-field="rests_on"]')!.querySelectorAll('li')];
    const entries = rows.map(item => ({
     text: item.textContent,
     title: item.title,
    }));
    expect(entries).toEqual([
     { text: 'How long, does it loop, and where are the beats?', title: 'post_timing' },
     { text: 'What is this: a character rig or a full-screen scene?', title: 'rig_type' },
     { text: 'How many segments should the limb bones use?', title: 'bones_guide' },
     { text: prompt, title: 'step_layout' },
     { text: 'Assemble post scene', title: 'step_weights' },
     { text: 'unknown_question_id', title: '' },
     { text: absence, title: 'missing' },
     ...multiple.map(text => ({text, title: 'multiple'})),
    ]);
    expect(rows[3]?.getAttribute('translate')).toBe('no');
    expect(rows.slice(-2).map(row => row.getAttribute('translate'))).toEqual(['no', 'no']);
    expect(fixture.ask.source).toEqual(source);
    expect(jobHash(await readFile(path))).toBe(recordHash);
   } finally {
    inspection.dispose();
   }
  } finally {
   dom.restore();
   await fixture.close();
  }
 });
}
