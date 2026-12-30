import { applyDomI18n, getLanguagePreference, setLanguagePreference, t, tr } from '../web/i18n.ts';
import { checkKoreanDomI18n } from './helpers/i18n-test-helpers.ts';
import { expect, test } from 'bun:test';
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { enCatalog } from '../web/catalog-en.ts';
import { koCatalog } from '../web/catalog-ko.ts';
import { joinProject } from '../src/joined-project.ts';
import { digest } from '../src/interview-project.ts';
import { readPicks, type Picks } from '../src/interview-picks.ts';
import { createReviewRequestContext } from '../src/server.ts';
import { interviewOpenFixture } from './helpers/interview-open-fixture.ts';
import { loadReferencedReview } from '../src/reference.ts';
import { freshSession, saveSession, readSession, sessionFile } from '../src/session.ts';
import { readFeedbackSession } from '../src/session-history.ts';
import { commentCropPaths } from '../src/comment-crops.ts';
import { feedbackWithCommentGroups, formatFeedbackIssues } from '../src/feedback-export.ts';
import { makeTestDoc } from './helpers/i18n-dom.ts';

test('Bar 6: feedback output (JSON and Issue Markdown) for one reviewed build is byte-identical in en and ko',async()=>{
 const pkg=await loadReferencedReview('examples/demo/review.json');
 const dirEn=await mkdtemp(join(tmpdir(),'rig-review-i18n-en-'));
 const dirKo=await mkdtemp(join(tmpdir(),'rig-review-i18n-ko-'));
 try{
  const buildSession=()=>({
   ...freshSession(pkg),
   status:'changes-requested' as const,
   checkpoints:{
    silhouette:{outcome:'fail' as const,note:'Hanging ring proportion needs refinement.'},
    joints:{outcome:'pass' as const,note:''},
   },
   feedback:[
    {
     id:'fb-1',
     category:'defect' as const,
     summary:'Top ring hinge drifts 2px left of vertical axis.',
     target:{kind:'rig' as const,name:pkg.feedbackCatalog.rig},
     frameStart:0,
     frameEnd:4,
    },
   ],
  });

  const fixedTimestamp='2026-11-02T00:00:00.000Z';

  setLanguagePreference('en');
  const savedEnSession=await saveSession(pkg,buildSession(),dirEn);
  await writeFile(sessionFile(pkg,dirEn),JSON.stringify({...savedEnSession,updatedAt:fixedTimestamp},null,2)+'\n');
  const savedEn=commentCropPaths(await readFeedbackSession(pkg,dirEn),dirEn);
  const jsonEn=JSON.stringify(feedbackWithCommentGroups(savedEn),null,2);
  const issueEn=formatFeedbackIssues(savedEn).trimEnd();

  setLanguagePreference('ko');
  const savedKoSession=await saveSession(pkg,buildSession(),dirKo);
  await writeFile(sessionFile(pkg,dirKo),JSON.stringify({...savedKoSession,updatedAt:fixedTimestamp},null,2)+'\n');
  const savedKo=commentCropPaths(await readFeedbackSession(pkg,dirKo),dirKo);
  const jsonKo=JSON.stringify(feedbackWithCommentGroups(savedKo),null,2);
  const issueKo=formatFeedbackIssues(savedKo).trimEnd();

  expect(jsonKo).toBe(jsonEn);
  expect(issueKo).toBe(issueEn);
  expect(await readSession(pkg,dirKo)).toEqual(await readSession(pkg,dirEn));
 }finally{
  setLanguagePreference('system');
  await rm(dirEn,{recursive:true,force:true});
  await rm(dirKo,{recursive:true,force:true});
 }
});

test('unsupported interview kind copy retains its named code and meaning in English and Korean', () => {
 const code = 'INTERVIEW_CONTEXT_KIND_UNSUPPORTED';
 expect(enCatalog[code]).toBe('INTERVIEW_CONTEXT_KIND_UNSUPPORTED: This option context kind is unsupported.');
 expect(koCatalog[code]).toBe('INTERVIEW_CONTEXT_KIND_UNSUPPORTED: 지원하지 않는 선택지 문맥 유형이에요.');
 for (const language of ['en', 'ko'] as const) {
  const message = t(code, undefined, language);
  expect(message).toStartWith(code + ': ');
  expect(message.length).toBeGreaterThan(code.length);
  expect(message).toBe(language === 'en' ? enCatalog[code]! : koCatalog[code]!);
 }
});

test('#764 legacy notes remain verbatim in files while the joined GET omits saved picks',async()=>{
 const capability='a'.repeat(64),origin='http://127.0.0.1:4321';
 for(const note of ['  planted\r\n원문 👁 e\u0301\n  ','',undefined]){
  const fixture=await interviewOpenFixture();let context:Awaited<ReturnType<typeof createReviewRequestContext>>|undefined;
  try{
   const project=fixture.project,options=JSON.parse(await readFile(join(fixture.root,'evidence/options.json'),'utf8'));
   await writeFile(join(fixture.root,'source.txt'),await readFile(join(fixture.root,'source.svg')));
   project.inputs[0].path='source.txt';options.context.files[0].path='source.txt';
   const optionBytes=JSON.stringify(options)+'\n';await writeFile(join(fixture.root,'evidence/options.json'),optionBytes);
   project.interview.framing[0].pending_options.sha256=digest(optionBytes);
   await writeFile(join(fixture.root,'project.json'),JSON.stringify(project)+'\n');
   const joined=joinProject(null,fixture.inputs.project),question=joined.opened.questions[0]!;
   expect(question.editable).toBe(true);expect(question.images).toHaveLength(0);
   const picks=question.set.asks.map(ask=>({ask:ask.id,option_id:ask.options.find(option=>option.kind==='value')!.id}));
   const record:Picks={schema:'rig-review/interview-picks@1',set:question.ref,picks,
    ...(note===undefined?{}:{note}),by:'user',at:'2026-11-11T00:00:00Z'};
   const file=join(fixture.root,'picks',question.ref.sha256+'.json'),bytes=JSON.stringify(record)+'\n';
   await writeFile(file,bytes);
   const inputs=['project.json','evidence/options.json','source.txt','source.svg'];
   const baseline=await Promise.all(inputs.map(path=>readFile(join(fixture.root,path))));
   context=await createReviewRequestContext(null,{joined,capability,stateDir:fixture.stateDir,bundle:new Blob(['// synthetic storage test'])});
   const response=await context.handle(new Request(origin+'/api/interview'),4321,{} as never);
   expect(response?.status).toBe(200);
   expect((await response!.json()).questions[0]).not.toHaveProperty('saved');
   const stored=readPicks(join(fixture.root,'picks'),question)!;
   expect(stored).toEqual(record);expect(Object.hasOwn(stored,'note')).toBe(note!==undefined);
   expect(await readFile(file,'utf8')).toBe(bytes);
   expect(await Promise.all(inputs.map(path=>readFile(join(fixture.root,path))))).toEqual(baseline);
  }finally{context?.stop();await fixture.close();}
 }
});

test('#1230 interview diagnostic and disabled-form refusal codes render in EN/KO', () => {
 const preference = getLanguagePreference();
 try {
  for (const key of [
   'INTERVIEW_OPTIONS_SCENE_LEGACY',
   'INTERVIEW_OPTIONS_STALE',
   'INTERVIEW_PICKS_DISABLED: the interview answer form has been removed; discuss options through live job comments.',
  ] as const) {
   expect(enCatalog[key]).toBeTruthy();
   expect(koCatalog[key]).toMatch(/[가-힣]/);
   for (const language of ['en', 'ko'] as const) {
    setLanguagePreference(language);
    expect(t(key)).toBe(language === 'en' ? enCatalog[key]! : koCatalog[key]!);
   }
   expect(tr(enCatalog[key]!, 'ko')).toBe(koCatalog[key]!);
   expect(tr(koCatalog[key]!, 'en')).toBe(enCatalog[key]!);
  }
 } finally {
  setLanguagePreference(preference);
 }
});

test('parts provenance refusals translate in EN/KO while preserving dynamic range details and reviewer words', () => {
 const preference = getLanguagePreference();
 try {
  const staticMessages = [
   'PARTS_VERDICT_INVALID: reviewer name must be nonblank',
   'PARTS_VERDICT_INVALID: saved reviewer name must be nonblank',
   '--by: expected a nonblank reviewer name',
   '--by: launch only; incompatible with export or correction options',
  ] as const;

  for (const enMessage of staticMessages) {
   expect(enCatalog[enMessage]).toBe(enMessage);
   const koMessage = koCatalog[enMessage];
   expect(typeof koMessage).toBe('string');
   expect(koMessage).not.toBe(enMessage);
   expect(koMessage).toMatch(/[가-힣]/);
   const prefix = enMessage.split(':')[0]! + ': ';
   expect(koMessage!.startsWith(prefix)).toBe(true);
   expect(tr(enMessage, 'ko')).toBe(koMessage!);
   expect(tr(koMessage!, 'en')).toBe(enMessage);
  }

  const mins = ['0.25', '0.5'] as const;
  const maxes = ['4', '8', '16'] as const;
  for (const min of mins) {
   for (const max of maxes) {
    const enDynamic = `PARTS_CAMERA_RANGE: native zoom outside ${min}..${max}`;
    const koDynamic = tr(enDynamic, 'ko');
    expect(koDynamic).toStartWith('PARTS_CAMERA_RANGE: ');
    expect(koDynamic).toMatch(/[가-힣]/);
    expect(koDynamic).toContain(`${min}..${max}`);
    expect(tr(koDynamic, 'en')).toBe(enDynamic);
   }
  }

  const {doc, root} = makeTestDoc();
  const statusEl = doc.createElement('span');
  statusEl.id = 'pv-save-status';
  statusEl.textContent = 'PARTS_CAMERA_RANGE: native zoom outside 0.25..8';
  const reviewerNoteInput = doc.createElement('textarea');
  reviewerNoteInput.id = 'pv-note';
  reviewerNoteInput.value = 'Alice Kim: keep 2 px bleed around hair_front';
  root.append(statusEl, reviewerNoteInput);

  setLanguagePreference('ko');
  const plantedCheck = checkKoreanDomI18n(doc as unknown as Document);
  expect(plantedCheck.ok).toBe(false);
  expect(plantedCheck.violations.some((v: {text: string}) => v.text.includes('PARTS_CAMERA_RANGE: native zoom outside 0.25..8'))).toBe(true);

  applyDomI18n(doc as unknown as Document);
  expect(statusEl.textContent).toBe(tr('PARTS_CAMERA_RANGE: native zoom outside 0.25..8', 'ko'));
  expect(statusEl.textContent).toContain('0.25..8');
  expect(reviewerNoteInput.value).toBe('Alice Kim: keep 2 px bleed around hair_front');
  expect(checkKoreanDomI18n(doc as unknown as Document)).toEqual({ok: true, violations: []});

  setLanguagePreference('en');
  applyDomI18n(doc as unknown as Document);
  expect(statusEl.textContent).toBe('PARTS_CAMERA_RANGE: native zoom outside 0.25..8');
  expect(reviewerNoteInput.value).toBe('Alice Kim: keep 2 px bleed around hair_front');
 } finally {
  setLanguagePreference(preference);
 }
});

test('#1225 orphan status and legacy verdict catalog entries are absent from EN and KO catalogs', () => {
 const removedKeys = [
  'Approve',
  'Request changes',
  'Approve all',
  'Embedded atlas inspection is read-only. Use the parts command for a separate sign-off.',
  'A saved sign-off was made on other files; this review starts fresh.',
  'Saved sign-off loaded.',
  'Part outcome',
  'VERDICT',
  'Save sign-off',
  'Mesh outcome',
  'PARTS_VERDICT_WRITE_FAILED: {0} ({1})',
  'PARTS_VERDICT_WRITE_FAILED: server is closing',
  'PARTS_VERDICT_WRITE_FAILED: save count exhausted',
  'PARTS_VERDICT_NOTIFY_FAILED: durable save notification failed',
  'PARTS_VERDICT_NOTIFY_FAILED: stdout failed',
  'job.checkpointEvidence',
  'job.checkpointTable',
  'job.checkpointRoutes',
  'job.checkpointRecommendation',
  'job.checkpointRouteMapping',
  'JOB_PARTS_SIGNOFF_MISSING',
  'JOB_PARTS_LEGACY_DRAFT',
  'job.partsApprove',
  'job.partsRetrySignoff',
  'PARTS_JOINED_ISSUE_UNSUPPORTED',
 ] as const;
 expect(removedKeys).toHaveLength(25);
 for (const key of removedKeys) {
  expect(key in enCatalog).toBe(false);
  expect(key in koCatalog).toBe(false);
 }
});


test('assembly caption reports the visible part count in both languages', async () => {
 const key = 'Assembled package · {count} visible parts.';
 expect(enCatalog[key]).toBe('Assembled package · {count} visible parts.');
 expect(koCatalog[key]).toBe('조립 패키지 · 파츠 {count}개 표시.');
 expect(enCatalog['Comment · C ({0}) · Rendering']).toBe('Comment · C ({0}) · Rendering');
 expect(koCatalog['Comment · C ({0}) · Rendering']).toBe('코멘트 · C ({0}) · 렌더링 중');
 const source = await readFile(new URL('../web/parts-viewport-provider.ts', import.meta.url), 'utf8');
 expect(source).toContain("t(assembled()?'Assembled parts':'Selected part')");
 expect(enCatalog['Assembled parts']).toBe('Assembled parts');expect(koCatalog['Assembled parts']).toBe('조립된 파츠');
 expect(source).not.toContain('Selection and verdict remain per part.');
});
