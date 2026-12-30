import { expect, test } from 'bun:test';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { JobSession } from '../src/job-session.ts';
import { joinedVerdictFixture } from './helpers/joined-verdict-fixture.ts';
import { readProject } from '../src/interview-project.ts';
import { planTextMetadata, projectRetainedPlanText, isRetainedRecordSource } from '../src/job-source.ts';
import { parseJobPlanTextProjection, JOB_RECORD_READER_ID } from '../src/job-contract.ts';
import { jobHash } from '../src/job-api.ts';
import { retainedPublicationRoutes } from '../src/job-front.ts';
import { jobPlanTextForSource } from '../web/job-session.ts';
import { createSyntheticPlanRecordWorkspace } from './helpers/job-record-fixture.ts';
import { sourceFixtures } from './helpers/job-source-fixtures.ts';

const { fixture } = sourceFixtures();

const exact606 = {does:'  <mark>do</mark> 한글 e\u0301\r\n\t ', produces:'',bar:' bar\r\nvalue ',rests_on:['bones','bones','']};
async function textFixture606(kind:'package'|'record', change?:(project:any)=>void) {
  const f = await fixture();
  const synthetic = createSyntheticPlanRecordWorkspace(f.root);
  const project = JSON.parse(await readFile(join(f.root,'project.json'),'utf8'));
  Object.assign(project.plan.steps[0],exact606);
  Object.assign(project.plan.steps[1],exact606);
  change?.(project);
  const bytes = JSON.stringify(project);
  await writeFile(join(f.root,'project.json'),bytes);
  const record = {path:'project.json' as const,sha256:jobHash(bytes)};
  const context = {...synthetic.context,files:synthetic.files.map(file => file.path === 'project.json' ? record : file)};
  let session = f.session;
  let publication:any;
  if (kind === 'package') {
    f.setRecordPath('project.json');
    f.setContext({...f.getContext(),plan:{steps:[context.plan.steps[0]!]},files:context.files,
      subjects:[{kind:'checkpoint',checkpointId:'alias',planStepId:'step_layout'}]});
    publication = await f.publish();
  } else {
    session = new JobSession({root:f.root,stateDir:join(f.scratch,'record-state'),fingerprint:'record-text',
      reviewer:{id:'owner',role:'owner'},publicationMode:'record-and-package',recordReaderId:JOB_RECORD_READER_ID,
      readRecordPublished:(() => structuredClone(context)) as any});
    const {createJobHostPorts} = await import('../src/job-api.ts');
    const ports = createJobHostPorts(session,f.origin);
    const response = await ports.handleJobApi(new Request(f.origin+'/jobs/'+session.jobId+'/api',{
      method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+session.hostCredentials().agent},
      body:JSON.stringify({schema:'rig-review/job-api@3',jobId:session.jobId,requestId:'publish',verb:'publish',
        expectedGeneration:0,idempotencyKey:'publish',freeze:{kind:'producer-held',holdId:'held',record},result:{kind:'plan'}})}));
    const result = await response.json();
    expect(result.ok).toBe(true);
    publication = result.value;
  }
  const routes = retainedPublicationRoutes(session);
  const metadata = (method='GET') => routes(session.jobId,publication.publicationId,publication.instanceKey,'api/review',new Request(f.origin+'/api/review',{method}));
  return {f,session,publication,metadata,record,close:() => {if (session !== f.session) session.dispose();}};
}

test('#606 D1/D2 normal metadata authenticates retained project and preserves four fields, alias mapping and source bytes',async()=>{
  for (const kind of ['package','record'] as const) {
    const f = await textFixture606(kind);
    try {
      const retained = f.session.retainedSourceV3(f.publication.publicationId);
      const before = JSON.stringify(retained.source);
      await writeFile(join(f.f.root,'project.json'),'live record changed after publication');
      const response = await f.metadata();expect(response.status).toBe(200);
      const body = await response.json();
      expect(body.planText.record).toEqual(f.record);
      expect(body.planText.steps).toHaveLength(kind === 'package' ? 1 : 2);
      expect(body.planText.steps[0]).toEqual({id:'step_layout',hash:'1'.repeat(64),...exact606,issues:[]});
      expect(Object.keys(body.planText.steps[0])).toEqual(['id','hash','does','produces','bar','rests_on','issues']);
      expect(JSON.stringify(retained.source)).toBe(before);
      expect(jobPlanTextForSource(body.planText,retained.source)).toEqual(body.planText);
      if (kind === 'package') {
        // #1229: jobCheckpointContext retired with the checkpoint form; plan step projection remains source-bound.
        expect(retained.source.plan?.steps[0]?.id).toBe('step_layout');
        expect(body.planText.steps.find((row:any)=>row.id===retained.source.plan!.steps[0]!.id&&row.hash===retained.source.plan!.steps[0]!.hash).bar).toBe(exact606.bar);
      } else expect(body.recordSource).toEqual(retained.source);
      const altered = structuredClone(body.planText);altered.steps[0].bar = 'type-valid post-server text';
      expect(jobPlanTextForSource(altered,retained.source)?.status).toBe('projected');
      for (const alter of [
        (x:any)=>{x.record.sha256='0'.repeat(64);},
        (x:any)=>{x.steps[0].hash='0'.repeat(64);},
        (x:any)=>{x.steps[0].id='another';},
      ]) {
        const wrong = structuredClone(body.planText);alter(wrong);
        expect(()=>jobPlanTextForSource(wrong,retained.source)).toThrow('PLAN_TEXT_SOURCE_MISMATCH');
      }
      await writeFile(join(retained.snapshotRoot,'project.json'),'tampered sealed record');
      const refused = await f.metadata();expect(refused.status).toBe(409);
      expect((await refused.json()).error.message).toBe('PLAN_TEXT_RECORD_HASH_MISMATCH');
      expect((await f.metadata('HEAD')).status).toBe(409);
    } finally {f.close();}
  }
});

test('#606 missing versus malformed fields and legacy mapping/limits stay explicit and source-bound',async()=>{
  const f = await textFixture606('record',project=>{
    delete project.plan.steps[0].produces;
    project.plan.steps[0].bar = null;
    project.plan.steps[0].rests_on = ['okay',2];
  });
  try {
    const retained = f.session.retainedSourceV3(f.publication.publicationId);
    const projection = projectRetainedPlanText(retained)!;
    expect(projection.status).toBe('projected');
    if (projection.status !== 'projected') throw new Error('Expected fields');
    expect(projection.steps[0]).toEqual({id:'step_layout',hash:'1'.repeat(64),does:exact606.does,issues:[
      {field:'produces',reason:'absent'},{field:'bar',reason:'invalid'},{field:'rests_on',reason:'invalid'}]});
    expect(parseJobPlanTextProjection(projection)).toEqual(projection);
    const invalid = structuredClone(projection) as any;
    invalid.steps[0].issues[0].field = 'bar';
    expect(()=>parseJobPlanTextProjection(invalid)).toThrow('PLAN_TEXT_METADATA_INVALID');
    expect(()=>projectRetainedPlanText({...retained,source:{...retained.source,projectHash:'0'.repeat(64)}} as any))
      .toThrow('PLAN_TEXT_RECORD_MISMATCH');
    const fullOverhead = Buffer.byteLength(JSON.stringify({payload:'',planText:projection}));
    const base = {payload:'x'.repeat(2*1024*1024 - fullOverhead + 1)};
    const fallback = planTextMetadata(retained,base) as any;
    expect(fallback.planText.reason).toBe('PLAN_TEXT_LIMIT');
    expect(Buffer.byteLength(JSON.stringify(fallback))).toBeLessThanOrEqual(2*1024*1024);
    const small = {...base,planText:{schema:'rig-review/job-plan-text@1',record:projection.record,status:'unavailable',reason:'PLAN_TEXT_LIMIT'}};
    const overhead = Buffer.byteLength(JSON.stringify(small))-base.payload.length;
    expect(Buffer.byteLength(JSON.stringify(planTextMetadata(retained,{payload:'x'.repeat(2*1024*1024-overhead)})))).toBe(2*1024*1024);
    expect(()=>planTextMetadata(retained,{payload:'x'.repeat(2*1024*1024-overhead+1)})).toThrow('PLAN_TEXT_LIMIT');
  } finally {f.close();}
  for (const [change,reason] of [
    [(p:any)=>{p.plan.steps[0].bar='x'.repeat(512*1024);},'PLAN_TEXT_LIMIT'],
    [(p:any)=>{p.plan.steps[0].rests_on=Array(4097).fill('a');},'field-limit'],
    [(p:any)=>{
      p.interview.waypoints = [{id:'a',prompts:[{text:'First?'},{text:'Second?'}]}];
      p.plan.steps[0].rests_on = Array(2049).fill('a');
    },'field-limit'],
  ] as const) {
    const f = await textFixture606('package',change);
    try {
      const body = await (await f.metadata()).json();
      if (reason === 'field-limit') expect(body.planText.steps[0].issues).toContainEqual({field:'rests_on',reason:'limit'});
      else expect(body.planText.reason).toBe(reason);
    } finally {f.close();}
  }
});

test('#606 explicit legacy absence and D1 mapping reasons preserve identities; parser keeps 4096 source identities',async()=>{
  for (const [change,reason] of [
    [(p:any)=>{delete p.plan;},'PLAN_TEXT_STEPS_ABSENT'],
    [(p:any)=>{p.plan=null;},'PLAN_TEXT_STEPS_INVALID'],
    [(p:any)=>{p.plan.steps='invalid';},'PLAN_TEXT_STEPS_INVALID'],
    [(p:any)=>{p.plan.steps[0].id='different';},'PLAN_TEXT_MAPPING_UNAVAILABLE'],
    [(p:any)=>{p.plan.steps.push(structuredClone(p.plan.steps[0]));},'PLAN_TEXT_MAPPING_UNAVAILABLE'],
  ] as const) {
    const f=await textFixture606('package',change);
    try {
      const before=JSON.stringify(f.publication.source);
      const body=await (await f.metadata()).json();
      expect(body.planText.reason).toBe(reason);
      expect(JSON.stringify(f.publication.source)).toBe(before);
    } finally {f.close();}
  }
  const f=await textFixture606('record');
  try {
    const retained=f.session.retainedSourceV3(f.publication.publicationId);
    expect(projectRetainedPlanText({...retained,record:{...retained.record!,path:'record.json'}} as any)).toMatchObject({status:'unavailable',reason:'PLAN_TEXT_RECORD_UNSUPPORTED'});
    expect(projectRetainedPlanText({...retained,record:null} as any)).toMatchObject({status:'unavailable',reason:'PLAN_TEXT_RECORD_UNAVAILABLE'});
    expect(projectRetainedPlanText({...retained,source:{...retained.source,plan:null}} as any)).toBeUndefined();
    expect(jobPlanTextForSource(undefined,retained.source)).toBeUndefined();
    const {buildRecordSource,parseRecordPublishedContext,parseRecordSource}=await import('../src/job-api.ts');
    if (!isRetainedRecordSource(retained)) throw new Error('Expected record');
    const steps=[...retained.source.plan!.steps,...Array.from({length:4094},(_,i)=>({id:'extra-'+i,hash:'d'.repeat(64)}))];
    const context={...retained.context,plan:{steps}};
    expect(parseRecordPublishedContext(context,{kind:'plan'},retained.record).plan!.steps).toHaveLength(4096);
    const source=buildRecordSource({record:retained.record,selection:{kind:'plan'},context:context as any});
    expect(parseRecordSource(source).plan!.steps).toHaveLength(4096);
    const tooMany={...context,plan:{steps:[...steps,{id:'extra-over-limit',hash:'d'.repeat(64)}]}};
    expect(()=>parseRecordPublishedContext(tooMany,{kind:'plan'},retained.record)).toThrow();
    expect(()=>parseRecordSource({...source,plan:tooMany.plan})).toThrow();
    const raw=JSON.parse(await readFile(join(f.f.root,'project.json'),'utf8'));
    raw.plan.steps.reverse();
    const bytes=JSON.stringify(raw), record={path:'project.json' as const,sha256:jobHash(bytes)};
    await writeFile(join(f.f.root,'project.json'),bytes);
    const {captureJobRoot,prepareJobRecordSource}=await import('../src/job-source.ts');
    const contextReordered={...retained.context,files:retained.context.files.map(file=>file.path==='project.json'?record:file)};
    await expect(prepareJobRecordSource({root:captureJobRoot(f.f.root),stateRoot:join(f.f.scratch,'reordered-state'),fingerprint:'reordered',
      request:{freeze:{kind:'producer-held',holdId:'held',record},result:{kind:'plan'}},
      readRecordPublished:(() => structuredClone(contextReordered)) as any})).rejects.toMatchObject({code:'JOB_SOURCE_MISMATCH'});
  } finally {f.close();}
});


test('#606 closed metadata grammar rejects malformed value/issue entries while retaining valid empty fields',()=>{
  const good:any={schema:'rig-review/job-plan-text@1',record:{path:'project.json',sha256:'a'.repeat(64)},status:'projected',
    steps:[{id:'step',hash:'b'.repeat(64),does:'',produces:' ',bar:'\r\n',rests_on:[],issues:[]}]};
  expect(parseJobPlanTextProjection(good)).toEqual(good);
  const withQuestions:any={...structuredClone(good),questions:{post_timing:'How long, does it loop, and where are the beats?'}};
  expect(parseJobPlanTextProjection(withQuestions)).toEqual(withQuestions);
  const multiple = structuredClone(withQuestions);
  multiple.questions.assemble = ['First?', 'Second?'];
  multiple.steps[0].rests_on = Array(2048).fill('assemble');
  expect(parseJobPlanTextProjection(multiple)).toEqual(multiple);
  multiple.steps[0].rests_on.push('assemble');
  expect(()=>parseJobPlanTextProjection(multiple)).toThrow('PLAN_TEXT_METADATA_INVALID');
  for (const mutate of [
    (p:any)=>{p.unknown=true;},
    (p:any)=>{p.record.path='other.json';},
    (p:any)=>{p.steps[0].unknown=true;},
    (p:any)=>{p.steps[0].bar=null;},
    (p:any)=>{delete p.steps[0].bar;},
    (p:any)=>{p.steps[0].rests_on=['a',null];},
    (p:any)=>{p.steps[0].rests_on=Array(4097).fill('a');},
    (p:any)=>{delete p.steps[0].bar;p.steps[0].issues=[{field:'bar',reason:['absent']}];},
    (p:any)=>{delete p.steps[0].bar;p.steps[0].issues=[{field:'bar',reason:'absent',extra:true}];},
    (p:any)=>{p.steps.push(structuredClone(p.steps[0]));},
    (p:any)=>{p.questions=null;},
    (p:any)=>{p.questions=[];},
    (p:any)=>{p.questions={'bad id':'text'};},
    (p:any)=>{p.questions={post_timing:123};},
    (p:any)=>{p.questions={assemble:['First?', ' ']};},
    (p:any)=>{p.questions={assemble:['First?', null]};},
    (p:any)=>{p.status='unavailable';delete p.steps;p.reason='PLAN_TEXT_LIMIT';p.questions={post_timing:'text'};},
  ]) {const bad=structuredClone(good);mutate(bad);expect(()=>parseJobPlanTextProjection(bad)).toThrow('PLAN_TEXT_METADATA_INVALID');}
});

test('#813 package projection excludes pending and unrelated option-set images and retains history', async () => {
  const f = await fixture();
  await joinedVerdictFixture(f.root, '2-rigging-answers');
  const questions = readProject(f.root).questions;
  const pending = questions.find(question => question.editable)!;
  f.setRecordPath('project.json');
  const routes = retainedPublicationRoutes(f.session);
  for (const includeInterview of [false, true]) {
    f.setContext({...f.getContext(), plan: null, subjects: includeInterview ? [{kind: 'interview-picks',
      questionId: pending.set.question, setId: pending.set.id}] : []});
    const published = await f.publish();
    const retained = f.session.retainedSource(published.publicationId);
    const before = JSON.stringify(retained.questions);
    const response = await routes(f.session.jobId, published.publicationId, published.instanceKey, 'api/interview',
      new Request(f.origin + '/api/interview'));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.questions).toHaveLength(questions.length);
    for (const question of body.questions) {
      const original = questions.find(item => item.set.id === question.set.id)!;
      expect(question.images).toHaveLength(0);
      if (original.editable) expect(question.hasParts).toBe(false);
      expect(question.answer).toEqual(original.answer);
    }
    expect(JSON.stringify(retained.questions)).toBe(before);
  }
});
