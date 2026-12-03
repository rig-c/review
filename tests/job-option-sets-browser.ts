/** #1004 / #1101 / #1230 / #1385 browser checks for option-set pictures, read-only Question cards, and comment-only acts. */
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {PNG} from 'pngjs';
import {launchCdpSession, type InputCdpSession} from './parts-explorer-browser.ts';
import {clickPartsViewControl as click} from './helpers/parts-view-shots.ts';
import {optionSetsJobFixture} from './helpers/job-record-screen-fixture.ts';
import {SYNTHETIC_RIG_RGB} from './helpers/job-record-fixture.ts';
import {expectRecordActSubmitted} from './helpers/record-act-browser-status.ts';
import {JOB_COMMENT_ONLY_ACT_SCHEMA} from '../src/job-contract.ts';
import {parseCommentOnlyAct} from '../src/job-api.ts';
import type {InterviewSet} from '../src/interview-project.ts';
import {enCatalog} from '../web/catalog-en.ts';
import {koCatalog} from '../web/catalog-ko.ts';

const arg = (name: string) => {
  const i = Bun.argv.indexOf(name);
  return i < 0 ? undefined : Bun.argv[i + 1];
};
const captureOutput = arg('--out');
const output = resolve(captureOutput ?? 'artifacts/job-option-sets-1004');
await mkdir(output, {recursive: true});
const rigOnly = Bun.argv.includes('--rig-only');
const noAskHeadline = "We're looking at the work together. Leave your thoughts as comments.";
const profile = await mkdtemp(join(tmpdir(), 'review-1004-browser-'));
const exceptions: unknown[] = [];
const consoleErrors: unknown[] = [];
const cases: unknown[] = [];
let page: InputCdpSession | undefined;

type Language = 'en' | 'ko';
const cardSelector = '#workspace-communication details.question-card';
const commentsVisible = `!!document.querySelector('#workspace-communication:not([hidden]) #inspector-feedback:not([hidden])')
  && document.getElementById('send-comments')?.hidden===false`;

async function wait(expression: string, label: string) {
  const until = Date.now() + 20_000;
  while (Date.now() < until) {
    if (await page!.evaluate<boolean>(expression)) return;
    await Bun.sleep(30);
  }
  throw new Error('1004_BROWSER_TIMEOUT ' + label);
}

async function addGeneralComment(text: string) {
  await page!.evaluate(`document.querySelector('[data-comment-general]')?.scrollIntoView({block: 'nearest'})`);
  await click(page!, '[data-comment-general]');
  await wait(`!!document.querySelector('.stage-comment-composer input')`, 'general composer open');
  await page!.evaluate(`(() => {
    const f = document.querySelector('.stage-comment-composer');
    f.querySelector('input').value = ${JSON.stringify(text)};
    f.requestSubmit();
  })()`);
  await wait(`!document.querySelector('.stage-comment-composer')`, 'general composer saved');
}

function actualRigReady(language: Language) {
  const catalog = language === 'ko' ? koCatalog : enCatalog;
  return `document.querySelector('#player-state')?.textContent===${JSON.stringify(catalog['@rig-c/play · Actual rig'])} &&
    document.querySelector('#animation-select')?.value==='idle' && document.querySelector('#rig-empty')?.hidden===true`;
}

async function capturePaintedRig() {
  const stage = await page!.evaluate<{left: number; top: number; right: number; bottom: number}>(`document.getElementById('rig-viewport').getBoundingClientRect().toJSON()`);
  const screen = await page!.screenshot();
  const png = PNG.sync.read(screen);
  const scale = png.width / 1440;
  let paintedPixels = 0;
  for (let y = Math.max(0, Math.ceil(stage.top * scale)); y < Math.min(png.height, Math.floor(stage.bottom * scale)); y++) {
    for (let x = Math.max(0, Math.ceil(stage.left * scale)); x < Math.min(png.width, Math.floor(stage.right * scale)); x++) {
      const pixel = (y * png.width + x) * 4;
      if (SYNTHETIC_RIG_RGB.every((value, channel) => Math.abs(png.data[pixel + channel]! - value) <= 3)) paintedPixels++;
    }
  }
  assert.ok(paintedPixels >= 16, 'rig viewport renders the sealed mesh color');
  return {screen, paintedPixels};
}

async function multiSetImagesCase(language: 'en' | 'ko') {
  const catalog = language === 'ko' ? koCatalog : enCatalog;
  const fixture = await optionSetsJobFixture({count: 4, distinctImages: true, subjectless: true});
  const out = join(output, 'multi-images', language);
  await mkdir(out, {recursive: true});
  const expectedRgba = [
    [40, 160, 220, 255],
    [220, 110, 40, 255],
    [60, 190, 90, 255],
    [190, 70, 190, 255],
  ];
  try {
    assert.equal(fixture.session.status().pending.length, 0);
    const url = new URL(fixture.ownerUrl);
    url.searchParams.set('lang', language);
    await page!.setViewport(1440, 900);
    await page!.goto('about:blank');
    await page!.goto(url.href, language);
    await wait(
      `document.documentElement.lang===${JSON.stringify(language)} &&
       document.body.dataset.ready==='true' &&
       document.querySelectorAll('#view-menu [data-view^="interview-image-"]').length===4 &&
       document.querySelector('#reference-content img')?.naturalWidth===64 &&
       !!document.querySelector('#workspace-communication:not([hidden]) #inspector-feedback:not([hidden])') &&
       !document.getElementById('send-comments')?.hidden`,
      'four option images ready ' + language,
    );
    const shell = await page!.evaluate<{forms: number; headline: string; modes: string[]}>(`({
      forms: document.querySelectorAll('form[data-job-ask]').length,
      headline: document.getElementById('workspace-ask-headline')?.textContent ?? '',
      modes: [...document.querySelectorAll('#view-menu [data-view^="interview-image-"]')].map(b => b.dataset.view),
    })`);
    assert.equal(shell.forms, 0);
    assert.equal(shell.headline, catalog[noAskHeadline]);
    assert.deepEqual(shell.modes, ['interview-image-0', 'interview-image-1', 'interview-image-2', 'interview-image-3']);

    const readDrawnRgba = () => page!.evaluate<number[]>(`(() => {
      const img = document.querySelector('#reference-content img');
      if (!img?.complete || img.naturalWidth !== 64) return [];
      const c = document.createElement('canvas'); c.width = c.height = 2;
      const ctx = c.getContext('2d'); ctx.drawImage(img, 0, 0);
      return [...ctx.getImageData(0, 0, 1, 1).data];
    })()`);
    const shownPixels: number[][] = [];
    for (let index = 0; index < 4; index++) {
      await click(page!, '#view-menu summary');
      await click(page!, `#view-menu [data-view="interview-image-${index}"]`);
      const targetR = expectedRgba[index]![0];
      await wait(
        `document.querySelector('#view-menu [data-view="interview-image-${index}"]')?.getAttribute('aria-pressed')==='true' &&
         (() => { const img = document.querySelector('#reference-content img'); if (!img?.complete || img.naturalWidth !== 64 || img.getBoundingClientRect().width <= 0) return false; const c = document.createElement('canvas'); c.width = c.height = 1; const ctx = c.getContext('2d'); ctx.drawImage(img, 0, 0); return ctx.getImageData(0, 0, 1, 1).data[0] === ${targetR}; })()`,
        `option image ${index} selected`,
      );
      const rgba = await readDrawnRgba();
      assert.deepEqual(rgba, expectedRgba[index]);
      shownPixels.push(rgba);
    }

    // Select the second option image (inputs/reference-2.png), pin a point comment on it, add a general comment, and submit.
    await click(page!, '#view-menu summary');
    await click(page!, '#view-menu [data-view="interview-image-1"]');
    await wait(
      `document.querySelector('#view-menu [data-view="interview-image-1"]')?.getAttribute('aria-pressed')==='true' &&
       (() => { const img = document.querySelector('#reference-content img'); if (!img?.complete || img.naturalWidth !== 64 || img.getBoundingClientRect().width < 32) return false; const c = document.createElement('canvas'); c.width = c.height = 1; const ctx = c.getContext('2d'); ctx.drawImage(img, 0, 0); return ctx.getImageData(0, 0, 1, 1).data[0] === 220; })()`,
      'second image active and drawn',
    );
    await page!.evaluate(`new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))`);
    if (await page!.evaluate<boolean>(`!document.querySelector('#reference-viewport.stage-comment-mode')`)) {
      await click(page!, '#stage-comment');
    }
    await wait(`!!document.querySelector('#reference-viewport.stage-comment-mode')`, 'pin mode on second option image');
    const center = await page!.evaluate<{x: number; y: number}>(`(() => {
      const r = document.querySelector('#reference-content img').getBoundingClientRect();
      return {x: r.left + r.width / 2, y: r.top + r.height / 2};
    })()`);
    await page!.mouse('mouseMoved', center.x, center.y);
    await page!.mouse('mousePressed', center.x, center.y);
    await page!.mouse('mouseReleased', center.x, center.y);
    await wait(`!!document.querySelector('.stage-comment-composer input')`, 'pin composer open');
    const pinText = `Pin on option 2 · ${language}`;
    await page!.evaluate(`(() => {
      const f = document.querySelector('.stage-comment-composer');
      f.querySelector('input').value = ${JSON.stringify(pinText)};
      f.requestSubmit();
    })()`);
    await wait(`!document.querySelector('.stage-comment-composer') && document.querySelectorAll('#stage-comment-list .stage-comment-item').length === 1`, 'pin saved');
    const generalText = `General multi-set comment · ${language}`;
    await addGeneralComment(generalText);
    await wait(`document.querySelectorAll('#stage-comment-list .stage-comment-item').length === 2 && !document.getElementById('send-comments').disabled`, 'both comments ready');
    await writeFile(join(out, 'before-send.png'), await page!.screenshot());

    await page!.evaluate(`document.getElementById('send-comments').click()`);
    await expectRecordActSubmitted(page!, wait, language, 'multi-set comments submitted ' + language);
    await writeFile(join(out, 'after-send.png'), await page!.screenshot());

    const events = await fixture.readEvents();
    const acts = events.events.flatMap(event => event.type === 'act' ? [event.act] : []);
    assert.equal(acts.length, 1);
    const act = parseCommentOnlyAct(acts[0]);
    assert.equal(act.schema, JOB_COMMENT_ONLY_ACT_SCHEMA);
    assert.equal(act.source.sourceHash, fixture.publication.source.sourceHash);
    assert.equal(act.value.comments.length, 2);
    const secondSeal = fixture.workspace.files.find(file => file.path === 'inputs/reference-2.png');
    assert.ok(secondSeal);
    const pinned = act.value.comments[0]!;
    assert.equal(pinned.text, pinText);
    assert.ok(pinned.anchor && 'target' in pinned.anchor);
    const pinComment = (pinned.anchor.context as {comment?: {referenceId?: string; referenceHash?: string}} | undefined)?.comment;
    assert.equal(pinComment?.referenceId, secondSeal.path);
    assert.equal(pinComment?.referenceHash, secondSeal.sha256);
    assert.equal(act.value.comments[1]?.text, generalText);

    const observation = {language, case: 'multi-images', modes: shell.modes, shownPixels, actId: act.actId, secondSeal};
    await writeFile(join(out, 'observations.json'), JSON.stringify(observation, null, 2) + '\n');
    console.log('1004_MULTI_IMAGES_PASS ' + JSON.stringify({language, modes: shell.modes.length, comments: act.value.comments.length}));
    await page!.goto('about:blank');
    return observation;
  } catch (error) {
    const diag = await page!.evaluate(`({draftState:document.getElementById('review-draft-state')?.textContent,reviewMsg:document.getElementById('review-message')?.textContent,reviewTitle:document.getElementById('review-message')?.title,footer:document.getElementById('message')?.textContent,rows:document.querySelectorAll('#stage-comment-list .stage-comment-item').length})`).catch(() => null);
    await writeFile(join(out, 'failure-diag.json'), JSON.stringify({error: String(error), diag}, null, 2) + '\n');
    await writeFile(join(out, 'failure.png'), await page!.screenshot()).catch(() => {});
    throw error;
  } finally {
    await fixture.close();
  }
}

async function groupedRigCase(language: 'en' | 'ko') {
  const out = join(output, 'owner-look', language);
  await mkdir(out, {recursive: true});
  const fixture = await optionSetsJobFixture({count: 3, boundRig: true, subjectless: true});
  try {
    const url = new URL(fixture.ownerUrl);
    url.searchParams.set('lang', language);
    await page!.setViewport(1440, 900);
    await page!.goto('about:blank');
    await page!.goto(url.href, language);
    const refusal = '[role="status"][title="JOB_DISPLAY_MISMATCH"], #review-message[title="JOB_DISPLAY_MISMATCH"]';
    await wait(
      `!!document.querySelector(${JSON.stringify(refusal)}) || (document.body.dataset.ready==='true' &&
       ${actualRigReady(language)} &&
       !!document.querySelector('#workspace-communication:not([hidden]) #inspector-feedback:not([hidden])') &&
       !document.getElementById('send-comments')?.hidden)`,
      'grouped rig ' + language,
    );
    const refusalCode = await page!.evaluate<string | null>(`document.querySelector(${JSON.stringify(refusal)})?.title ?? null`);
    assert.equal(refusalCode, null, `${language} grouped rig preparation refused: ${refusalCode}`);
    assert.equal(await page!.evaluate<number>(`document.querySelectorAll('form[data-job-ask]').length`), 0);

    const {screen, paintedPixels} = await capturePaintedRig();
    await writeFile(join(out, '01-open-rig.png'), screen);

    const commentText = `Grouped rig comment · ${language}`;
    await addGeneralComment(commentText);
    await click(page!, '#send-comments');
    await expectRecordActSubmitted(page!, wait, language, 'grouped rig comment submitted ' + language);
    await writeFile(join(out, '02-sent-rig.png'), await page!.screenshot());

    const {events} = await fixture.readEvents();
    const acts = events.flatMap(event => event.type === 'act' ? [event.act] : []);
    assert.equal(acts.length, 1);
    const act = parseCommentOnlyAct(acts[0]);
    assert.equal(act.schema, JOB_COMMENT_ONLY_ACT_SCHEMA);
    assert.equal(act.source.sourceHash, fixture.publication.source.sourceHash);
    assert.deepEqual(act.value.comments, [{text: commentText}]);

    const observation = {language, case: 'grouped-rig', paintedPixels, actId: act.actId, sets: fixture.workspace.result.sets?.length ?? 1};
    await writeFile(join(out, 'observations.json'), JSON.stringify(observation, null, 2) + '\n');
    console.log('1101_GROUPED_RIG_CASE ' + JSON.stringify(observation));
    return observation;
  } finally {
    await page!.goto('about:blank');
    await fixture.close();
  }
}

type QuestionOption = {label: string; effect: string; markers: string[]; visible: boolean | null};
type QuestionCard = {open: boolean; heading: string; prompt: string; summaryVisible: boolean; options: QuestionOption[]};

async function expectQuestionCards(sets: InterviewSet[], language: Language) {
  const result = await page!.evaluate<{
    cards: QuestionCard[]; aboveComments: boolean; formControls: number; askForms: number; markers: number;
  }>(`(() => {
    const cards = [...document.querySelectorAll(${JSON.stringify(cardSelector)})];
    const comments = document.querySelector('#workspace-communication #inspector-feedback');
    const text = node => node?.textContent?.trim() ?? '';
    const visible = node => !!node?.checkVisibility({visibilityProperty: true, opacityProperty: true}) &&
      node.getBoundingClientRect().width > 0 && node.getBoundingClientRect().height > 0;
    return {
      aboveComments: !!comments && cards.every(card =>
        (card.compareDocumentPosition(comments) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 &&
        card.getBoundingClientRect().top < comments.getBoundingClientRect().top),
      formControls: cards.reduce((count, card) => count + card.querySelectorAll(
        'form,input,select,textarea,button,[contenteditable]:not([contenteditable="false"]),[role="radio"],[role="checkbox"],[role="combobox"],[role="textbox"],[role="option"]',
      ).length, 0),
      askForms: document.querySelectorAll('form[data-job-ask], #workspace-interview-answer').length,
      markers: cards.reduce((count, card) => count + card.querySelectorAll('.question-recommended').length, 0),
      cards: cards.map(card => {
        const summary = card.querySelector(':scope > summary');
        const prompt = summary?.matches('.question-prompt') ? summary : summary?.querySelector('.question-prompt');
        return {open: card.open,
          heading: summary?.innerText.replace(prompt?.innerText ?? '', '').trim() ?? '',
          prompt: text(prompt), summaryVisible: visible(summary) && visible(prompt),
          options: [...card.querySelectorAll('.question-option')].map(row => {
            const label = row.querySelector(':scope > strong'), effect = row.querySelector('.question-effect');
            return {label: text(label), effect: text(effect), markers: [...row.querySelectorAll('.question-recommended')].map(text),
              visible: card.open ? visible(label) && visible(effect) : null};
          }),
        };
      }),
    };
  })()`);
  const marker = language === 'ko' ? '추천' : 'Recommended';
  const heading = language === 'ko' ? '질문' : 'Question';
  const expected = sets.map((set, index) => ({
    open: index === 0,
    heading,
    prompt: set.asks[0]!.prompt,
    summaryVisible: true,
    options: set.asks.flatMap(ask => ask.options.map(option => ({
      label: option.label, effect: option.effect, markers: option.recommended ? [marker] : [],
      visible: index === 0 ? true : null,
    }))),
  }));
  assert.deepEqual(result.cards, expected, 'ordered Question cards show sealed prompts, options, and recommendation markers');
  assert.equal(result.markers, expected.flatMap(card => card.options).filter(option => option.markers.length).length);
  assert.equal(result.aboveComments, true, 'Question cards sit above Comments in the communication panel');
  assert.equal(result.formControls, 0, 'Question cards provide disclosure only');
  assert.equal(result.askForms, 0, 'no option-set answer form is mounted');
  return result.cards.length;
}

const questionCases = [
  {name: 'plain', count: 1, boundRig: false},
  {name: 'rig', count: 1, boundRig: true},
  {name: 'two', count: 2, boundRig: false},
  {name: 'after-current-rig', count: 1, boundRig: false},
] as const;

async function questionCardsCase(language: Language, scenario: typeof questionCases[number]) {
  const {name, count, boundRig} = scenario;
  const live = name === 'after-current-rig';
  const expectsRig = boundRig || live;
  const catalog = language === 'ko' ? koCatalog : enCatalog;
  const label = `${name} ${language}`;
  const open = async (ownerUrl: string) => {
    const url = new URL(ownerUrl);
    url.searchParams.set('lang', language);
    await page!.goto(url.href, language);
  };
  const rigReady = actualRigReady(language);
  const cards = `document.querySelectorAll(${JSON.stringify(cardSelector)})`;
  const ready = `document.documentElement.lang===${JSON.stringify(language)} &&
    document.body?.dataset.ready==='true' && !document.body.inert && ${commentsVisible} &&
    ${cards}.length===${count} && (${expectsRig ? rigReady : "document.querySelector('#reference-content img')?.naturalWidth===64"})`;
  let previousPublicationId: string | undefined;
  let previousSourcePrefix: string | undefined;
  await page!.setViewport(1440, 900);
  const fixture = await optionSetsJobFixture({count, boundRig, distinctImages: !expectsRig, subjectless: true},
    live ? async ({ownerUrl, publication}) => {
      assert.ok('selector' in publication.source);
      assert.equal(publication.source.selector?.kind, 'current');
      assert.equal(publication.source.selector.output, 'rig');
      await open(ownerUrl);
      await wait(`document.body.dataset.ready==='true' && !document.body.inert && ${rigReady} &&
        document.getElementById('source-hash')?.textContent.includes(${JSON.stringify(publication.source.sourceHash.slice(0, 12))})`,
      'current rig head ' + label);
      assert.equal(await page!.evaluate<number>(`${cards}.length`), 0, 'current rig opens before the Question card is published');
      await capturePaintedRig();
      previousPublicationId = publication.publicationId;
      previousSourcePrefix = publication.source.sourceHash.slice(0, 12);
      await page!.evaluate('globalThis.__review1385Page = true');
    } : undefined,
  );
  try {
    if (live) {
      const base = fixture.origin + fixture.display.routes.apiBase;
      const [reviewResponse, interviewResponse] = await Promise.all([fetch(base + 'review'), fetch(base + 'interview')]);
      assert.equal(reviewResponse.status, 200);
      assert.equal(interviewResponse.status, 200);
      const review = await reviewResponse.json();
      assert.equal(review.sourceHash, fixture.publication.source.sourceHash);
      assert.equal(review.manifest, undefined, 'the option-set head supplies no rig model');
      assert.equal(review.capabilities.playback, false);
      assert.equal(review.planPicture, undefined);
      const interview = await interviewResponse.json() as {questions: {missingPicture?: string; images: unknown[]}[]};
      assert.deepEqual(interview.questions.map(({missingPicture, images}) => ({missingPicture, images})),
        [{missingPicture: undefined, images: []}], 'the option-set head leaves the existing rig as its backdrop');
    } else await open(fixture.ownerUrl);
    await wait(ready, 'Question cards ready ' + label);
    if (live) {
      assert.equal(fixture.publication.previousPublicationId, previousPublicationId);
      assert.equal(await page!.evaluate<boolean>('globalThis.__review1385Page'), true, 'live advance stays in the original document');
    }
    const sets = await Promise.all(fixture.workspace.optionSetFiles.map(async ({path}) =>
      JSON.parse(await readFile(join(fixture.root, path), 'utf8')) as InterviewSet));
    const shownCards = await expectQuestionCards(sets, language);
    await page!.evaluate('document.fonts.ready.then(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))');
    const rigCapture = expectsRig ? await capturePaintedRig() : undefined;
    if (captureOutput !== undefined) {
      const out = join(output, 'question-cards', name, language);
      await mkdir(out, {recursive: true});
      const screen = rigCapture?.screen ?? await page!.screenshot();
      const png = PNG.sync.read(screen);
      assert.deepEqual([png.width, png.height], [1440, 900], 'full-page capture dimensions');
      await writeFile(join(out, 'full-page-1440x900.png'), screen);
    }

    if (count === 2) {
      const secondSummary = `${cards}[1].querySelector('summary')`;
      await page!.evaluate(`${secondSummary}.scrollIntoView({block: 'nearest'})`);
      await click(page!, `${cardSelector}:not([open]) > summary`);
      await wait(`${cards}[1]?.open && ${cards}[1].querySelector('.question-effect')?.checkVisibility()`,
        'second Question card discloses its options ' + label);
    }
    const reload = live || count === 2;
    if (reload) {
      await page!.evaluate('globalThis.__review1385Page = true; void setTimeout(() => location.reload(), 50)');
      await wait(`globalThis.__review1385Page === undefined && ${ready}`, 'Question cards replay after reload ' + label);
      await expectQuestionCards(sets, language);
    }
    let postQuestionRig: {publicationId: string; sourceHash: string; cards: number; sameDocument: boolean} | undefined;
    if (live) {
      await capturePaintedRig();
      const text = `Comment on the new option-set head · ${language}`;
      await addGeneralComment(text);
      await click(page!, '#send-comments');
      await expectRecordActSubmitted(page!, wait, language, 'comment sent from the new head ' + label);
      const {events} = await fixture.readEvents();
      const acts = events.flatMap(event => event.type === 'act' ? [event.act] : []);
      assert.equal(acts.length, 1);
      const act = parseCommentOnlyAct(acts[0]);
      assert.equal(act.publicationId, fixture.publication.publicationId);
      assert.equal(act.source.sourceHash, fixture.publication.source.sourceHash);
      assert.deepEqual(act.value.comments, [{text}]);

      assert.equal(await page!.evaluate<number>(`(() => {
        globalThis.__review1385QuestionDocument = document;
        return document.querySelectorAll('.question-card').length;
      })()`), count, 'Question cards are mounted when the live advance begins');
      const next = await fixture.publishCurrentRigAfterOptions();
      assert.equal(next.previousPublicationId, fixture.publication.publicationId);
      assert.ok('selector' in next.source);
      assert.equal(next.source.selector?.kind, 'current');
      assert.equal(next.source.selector.output, 'rig');
      const sourcePrefix = next.source.sourceHash.slice(0, 12);
      assert.notEqual(sourcePrefix, previousSourcePrefix);
      assert.notEqual(sourcePrefix, fixture.publication.source.sourceHash.slice(0, 12));
      const sourceText = catalog['source {0}'].replace('{0}', sourcePrefix);
      await wait(`document.documentElement.lang===${JSON.stringify(language)} &&
        document.body.dataset.ready==='true' && !document.body.inert && ${rigReady} &&
        document.getElementById('source-hash')?.textContent===${JSON.stringify(sourceText)}`,
      'current rig head after Question cards ' + label);
      const cleared = await page!.evaluate<{cards: number; sameDocument: boolean}>(`({
        cards: document.querySelectorAll('.question-card').length,
        sameDocument: globalThis.__review1385QuestionDocument === document,
      })`);
      assert.equal(cleared.sameDocument, true, 'advance from the question head stays in the same document');
      assert.equal(cleared.cards, 0, 'the new current-rig head clears all Question cards');
      postQuestionRig = {publicationId: next.publicationId, sourceHash: next.source.sourceHash, ...cleared};
    }
    const observation = {language, case: name, cards: shownCards, live, reload, paintedRigPixels: rigCapture?.paintedPixels, postQuestionRig};
    console.log('1385_QUESTION_CARDS_PASS ' + JSON.stringify(observation));
    return observation;
  } finally {
    await page!.goto('about:blank');
    await fixture.close();
  }
}

try {
  page = await launchCdpSession(profile, {
    sendDeadlineMs: 20_000,
    onEvent(event) {
      if (event.method === 'Runtime.consoleAPICalled' && event.params?.type === 'error') consoleErrors.push(event.params);
      if (event.method === 'Runtime.exceptionThrown') exceptions.push(event.params);
    },
  });
  if (!rigOnly) {
    for (const language of ['en', 'ko'] as const) {
      cases.push(await multiSetImagesCase(language));
    }
  }
  const rigFailures: string[] = [];
  for (const language of ['en', 'ko'] as const) {
    try {
      cases.push(await groupedRigCase(language));
    } catch (error) {
      rigFailures.push(String(error));
      console.error('1101_GROUPED_RIG_RED ' + language + ' ' + String(error));
    }
  }
  assert.deepEqual(rigFailures, [], 'grouped rig browser scenario failed');
  if (!rigOnly) {
    for (const scenario of questionCases) {
      for (const language of ['en', 'ko'] as const) {
        cases.push(await questionCardsCase(language, scenario));
      }
    }
  }
  assert.equal(exceptions.length, 0, JSON.stringify(exceptions));
  assert.equal(consoleErrors.length, 0, JSON.stringify(consoleErrors));
  const result = {cases: cases.length, languages: ['en', 'ko'], exceptions: exceptions.length, consoleErrors: consoleErrors.length};
  await writeFile(join(output, 'result.json'), JSON.stringify(result, null, 2) + '\n');
  console.log('1004_BROWSER_PASS ' + JSON.stringify(result));
} catch (error) {
  await writeFile(join(output, 'failure.json'), JSON.stringify({error: String(error), exceptions, consoleErrors, cases}, null, 2) + '\n');
  if (page) await writeFile(join(output, 'failure.png'), await page.screenshot()).catch(() => {});
  throw error;
} finally {
  await page?.close();
  await rm(profile, {recursive: true, force: true});
}
