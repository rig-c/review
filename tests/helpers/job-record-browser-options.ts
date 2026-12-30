import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { JOB_API_V3_SCHEMA, startJobHost, type JobApiResponseV3, type JobPublicationV3 } from '@rig-c/review/job-host';
import { readProject } from '../../src/interview-project.ts';
import { enCatalog } from '../../web/catalog-en.ts';
import { koCatalog } from '../../web/catalog-ko.ts';
import { seedHistoricalPicksAct } from './historical-picks-act.ts';
import { expectRecordActSubmitted } from './record-act-browser-status.ts';
import { clickPartsViewControl as click } from './parts-view-shots.ts';
import { type InputCdpSession } from '../parts-explorer-browser.ts';

export async function checkRecordOptions({
  page, wait, language, record, recordHost, callRecordApi, agentToken, projectSha, recordRoot, output,
}: {
  page: InputCdpSession;
  wait: (expression: string, what: string) => Promise<void>;
  language: 'en' | 'ko';
  record: (name: string, value: unknown) => Promise<void>;
  recordHost: Awaited<ReturnType<typeof startJobHost>>;
  callRecordApi: (body: Record<string, unknown>) => Promise<JobApiResponseV3>;
  agentToken: string;
  projectSha: string;
  recordRoot: string;
  output: string;
}) {
  const catalog = language === 'ko' ? koCatalog : enCatalog;
  // 1. Publish model-free option-set via job-api@3; fresh interview-picks ask refuses (#1230) while the page opens in comment mode
  const pubOpt = await callRecordApi({
    verb: 'publish',
    expectedGeneration: 0,
    idempotencyKey: 'browser-publish-option-set',
    result: { kind: 'option-set', questionId: 'bones', setId: 'chain-bones' },
    freeze: {
      kind: 'producer-held',
      holdId: 'hold-browser-option-set',
      record: { path: 'project.json', sha256: projectSha },
    },
  });
  assert.ok(pubOpt.verb === 'publish' && pubOpt.ok);
  const optionPublication = pubOpt.value as JobPublicationV3;
  assert.equal(optionPublication.source.subject, 'option-set');

  const askOptRes = await fetch(`${recordHost.origin}/jobs/${recordHost.session.jobId}/api`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${agentToken}` },
    body: JSON.stringify({
      schema: JOB_API_V3_SCHEMA,
      jobId: recordHost.session.jobId,
      requestId: randomUUID(),
      verb: 'ask',
      expectedGeneration: pubOpt.generation,
      idempotencyKey: 'browser-ask-option-set',
      publicationId: optionPublication.publicationId,
      subject: { kind: 'interview-picks', questionId: 'bones', setId: 'chain-bones' },
    }),
  });
  assert.equal(askOptRes.status, 400, '#1230: fresh interview-picks ask returns HTTP 400');
  const askOpt = (await askOptRes.json()) as JobApiResponseV3;
  assert.equal(askOpt.ok, false);
  if (askOpt.ok) throw new Error('Expected interview-picks ask to be refused');
  assert.equal(askOpt.error.code, 'JOB_REQUEST_INVALID');
  assert.equal(askOpt.error.message, 'Unknown job verb: ask');

  await wait(
    `document.body.dataset.ready==='true' &&
     document.getElementById('package-title')?.textContent===${JSON.stringify(optionPublication.label)} &&
     !!document.querySelector('#workspace-communication:not([hidden]) #inspector-feedback:not([hidden])') &&
     !document.getElementById('send-comments')?.hidden`,
    'option-set displayed in comment mode on normal owner URL',
  );

  const optionDom = await page.evaluate<{
    lang: string;
    headerTitle: string;
    selectedLang: string;
    sourceBinding: Record<string, unknown>;
    stageHidden: boolean;
    rigCanvasCount: number;
    formCount: number;
    headline: string | null;
  }>(`(async()=>{
    const sourceBinding = await (await fetch(${JSON.stringify(`/jobs/${recordHost.session.jobId}/publications/${optionPublication.publicationId}/instances/${optionPublication.instanceKey}/api/review`)})).json().then(body=>body.recordSource);
    const stage = document.getElementById('stage-layout');
    return {
      lang: document.documentElement.lang,
      headerTitle: document.querySelector('#package-title').textContent,
      selectedLang: document.querySelector('#settings-language').value,
      sourceBinding,
      stageHidden: !!stage && (stage.hidden || getComputedStyle(stage).display === 'none'),
      rigCanvasCount: document.querySelectorAll('#rig-root canvas').length,
      formCount: document.querySelectorAll('form[data-job-ask]').length,
      headline: document.getElementById('workspace-ask-headline')?.textContent ?? null,
    };
  })()`);

  assert.equal(optionDom.lang, language);
  assert.equal(optionDom.selectedLang, language);
  assert.equal(optionDom.headerTitle, optionPublication.label);
  assert.deepEqual(optionDom.sourceBinding, optionPublication.source);
  assert.equal(Object.hasOwn(optionDom.sourceBinding, 'package'), false);
  assert.equal(Object.hasOwn(optionDom.sourceBinding, 'model'), false);
  assert.equal(Object.hasOwn(optionDom.sourceBinding, 'selector'), false);
  assert.equal(optionDom.rigCanvasCount, 0);
  assert.equal(optionDom.formCount, 0, '#1230: option-set renders no ask form');
  assert.equal(optionDom.headline, catalog["We're looking at the work together. Leave your thoughts as comments."]);

  const optionInstanceBase = `/jobs/${recordHost.session.jobId}/publications/${optionPublication.publicationId}/instances/${optionPublication.instanceKey}`;
  const optionRoutes = await page.evaluate<{
    reviewStatus: number;
    reviewBody: Record<string, unknown>;
    interviewStatus: number;
    interviewBody: { questions?: Array<{ set?: { id?: string; question?: string }; images?: {name:string;url:string}[] }> };
  }>(`(async () => {
    const [reviewRes, interviewRes] = await Promise.all([
      fetch(${JSON.stringify(`${optionInstanceBase}/api/review`)}),
      fetch(${JSON.stringify(`${optionInstanceBase}/api/interview`)}),
    ]);
    return {
      reviewStatus: reviewRes.status,
      reviewBody: await reviewRes.json(),
      interviewStatus: interviewRes.status,
      interviewBody: await interviewRes.json(),
    };
  })()`);
  assert.equal(optionRoutes.reviewStatus, 200, 'fetched api/review payload for option-set publication');
  assert.equal(Object.hasOwn(optionRoutes.reviewBody, 'manifest'), false);
  assert.equal(Object.hasOwn(optionRoutes.reviewBody, 'reviewedSource'), false);
  assert.deepEqual(optionRoutes.reviewBody.recordSource, optionPublication.source);
  assert.equal(optionRoutes.interviewStatus, 200, 'fetched api/interview payload for option-set publication');
  assert.ok(Array.isArray(optionRoutes.interviewBody.questions),'captured api/interview questions for option-set publication');
  const optionQuestion = optionRoutes.interviewBody.questions.find(q => q.set?.id === 'chain-bones' && q.set?.question === 'bones');
  assert.ok(optionQuestion,'captured the matching chain-bones question');
  assert.ok(Array.isArray(optionQuestion.images),'captured the matching question image inventory');
  const optionImages = optionQuestion.images;

  const visiblePainting = `(()=>{const image=document.querySelector('#reference-content img');return image?.complete&&image.naturalWidth>0&&image.getBoundingClientRect().width>0?image.currentSrc:'';})()`;
  const readOptionPicture = () => page!.evaluate<{painting:string;imageCount:number;imageModes:string[];emptyText:string;emptyVisible:boolean}>(`(()=>{
    const empty=document.getElementById('rig-empty'),rect=empty.getBoundingClientRect();
    return {painting:${visiblePainting},imageCount:document.querySelectorAll('#reference-content img').length,
      imageModes:[...document.querySelectorAll('#view-menu [data-view^="interview-image-"]')].map(button=>button.dataset.view),
      emptyText:empty.textContent,emptyVisible:rect.width>0&&rect.height>0&&getComputedStyle(empty).visibility==='visible'};
  })()`);
  const firstImage = optionImages[0];
  const expectedPainting = firstImage ? new URL(optionInstanceBase+firstImage.url,recordHost.origin).href : '';
  if (firstImage) await wait(`${visiblePainting}===${JSON.stringify(expectedPainting)}`,'first retained option-set image visible in main view');
  const optionPictureBeforeSave = await readOptionPicture();
  assert.deepEqual(optionPictureBeforeSave.imageModes,optionImages.map((_,index)=>`interview-image-${index}`));
  assert.equal(optionPictureBeforeSave.painting,expectedPainting);
  if (!firstImage) {
    assert.equal(optionPictureBeforeSave.imageCount,0);
    assert.equal(optionPictureBeforeSave.emptyText,catalog['This request has no picture.']);
    assert.equal(optionPictureBeforeSave.emptyVisible,true);
  }
  const commentShell = await page.evaluate<{dialogOpen:boolean;dialogViewers:number;notes:number}>(`({
    dialogOpen:!!document.querySelector('dialog[open]'),
    dialogViewers:document.querySelectorAll('dialog :is(.viewport,.interview-view,.interview-viewport,#reference-content,#rig-viewport,#view-menu)').length,
    notes:document.querySelectorAll('input[name="note"],textarea[name="note"],.interview-note').length,
  })`);
  assert.deepEqual(commentShell,{dialogOpen:false,dialogViewers:0,notes:0});

  // Owner ruling 2026-11-26: historical answers and notes stay readable to agents and the CLI; Review shows no interview answers.
  const sourceProject=JSON.parse(await readFile(join(recordRoot,'project.json'),'utf8'));
  const existingNote=sourceProject.interview.waypoints.find((row:{id:string})=>row.id==='bones')?.guide?.choice?.note??'';
  const projectRead=readProject(recordRoot);
  assert.equal((projectRead.questions.find(q=>q.set.question==='bones')?.answer?.choice as {note?:string}|undefined)?.note??'',existingNote);

  const optionCommentText = `Option-set comment · ${language}`;
  await click(page, '[data-comment-general]');
  await wait(`!!document.querySelector('.stage-comment-composer input')`, 'option-set general composer');
  await page.evaluate(`(() => {
    const f = document.querySelector('.stage-comment-composer');
    f.querySelector('input').value = ${JSON.stringify(optionCommentText)};
    f.requestSubmit();
  })()`);
  await wait(`!document.querySelector('.stage-comment-composer') && !document.getElementById('send-comments').disabled`, 'option-set comment saved');
  // Changing language must translate the shell without replacing the pending draft.
  for (const next of [language === 'en' ? 'ko' : 'en', language] as const) {
    const headline = (next === 'ko' ? koCatalog : enCatalog)["We're looking at the work together. Leave your thoughts as comments."];
    await page.evaluate(`(() => {
      const picker = document.querySelector('#settings-language');
      picker.value = ${JSON.stringify(next)};
      picker.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await wait(`document.documentElement.lang === ${JSON.stringify(next)}
      && document.querySelector('#settings-language').value === ${JSON.stringify(next)}
      && document.getElementById('workspace-ask-headline')?.textContent === ${JSON.stringify(headline)}
      && document.querySelector('#package-title').textContent === ${JSON.stringify(optionPublication.label)}
      && document.getElementById('send-comments')?.disabled === false`, 'translated option-set with pending comment');
  }
  await click(page, '#send-comments');
  const optionCommentsStatus = await expectRecordActSubmitted(page, wait, language, 'option-set comments submitted');
  const optionPictureAfterSave = await readOptionPicture();
  assert.deepEqual(optionPictureAfterSave,optionPictureBeforeSave,'the shared main view keeps the retained picture or blank fallback after save');

  // Seed one pre-refusal historical interview-picks act@6 so consumer fetch-act exercises act@10, historical act@6 and act@4 together.
  const historicalDisplayed = recordHost.session.ackDisplayed({
    publicationId: optionPublication.publicationId,
    pageId: 'historical-picks-page',
    sourceHash: optionPublication.source.sourceHash,
  });
  seedHistoricalPicksAct(recordHost.session, {
    publicationId: optionPublication.publicationId,
    pageId: 'historical-picks-page',
    displayedNonce: historicalDisplayed.displayedNonce,
    expectedGeneration: recordHost.session.status().generation,
    submissionId: 'historical-picks-sub',
    questionId: 'bones',
    setId: 'chain-bones',
    optionSetSha256: optionPublication.source.optionSet!.sha256,
    value: {
      questionId: 'bones',
      selections: [
        { itemId: 'chains', optionId: 'keep', otherText: null },
        { itemId: 'placement', optionId: 'keep', otherText: null },
        { itemId: 'length', optionId: 'keep', otherText: null },
      ],
      note: existingNote,
      comments: [],
    },
  });

  await writeFile(join(output, `record-option-set-${language}.png`), await page.screenshot());
  await record('option-set-submitted', { optionDom, optionRoutes, optionCommentsStatus, commentShell, optionPictureBeforeSave, optionPictureAfterSave });
  return { optionCommentText, existingNote };
}
