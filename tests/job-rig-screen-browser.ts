/** Direct Bun script (not bun-test discovery). Browser mode runs on ordinary Nova only. Serve mode opens the fixture locally.
 * Synthetic producer input; real owner UI, displayed acknowledgment, SQLite act and semantic next.
 * EN/KO run sequentially in fresh profiles. No producer/compiler acceptance claim.
 */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {JOB_API_SCHEMA, JOB_COMMENT_ONLY_ACT_SCHEMA, type JobNextValue, type JobResult, type UISubmissionV3} from '../src/job-contract.ts';
import {jobHash, parseCommentOnlyAct} from '../src/job-api.ts';
import type {ControlNumericCamera} from '../src/control.ts';
import type {LocalInspectionDraft} from '../web/inspection-persistence.ts';
import {enCatalog} from '../web/catalog-en.ts';
import {koCatalog} from '../web/catalog-ko.ts';
import {launchCdpSession, type InputCdpSession} from './parts-explorer-browser.ts';
import {realJobWindowFixture} from './helpers/job-window-fixture.ts';
import {joinedVerdictFixture} from './helpers/joined-verdict-fixture.ts';
import {writeComparisonPackage} from './helpers/parts-comparison-package.ts';
import {jobInputHashes} from './helpers/job-api-fixture.ts';
import {clickPartsViewControl as click} from './helpers/parts-view-shots.ts';
import {withDeadline, walkCheckpoint} from './helpers/walk-deadline.ts';
import {freshWalkReopen} from './helpers/walk-reopen.ts';
import {fullyVisible, visibilityGeometry} from './helpers/walk-visibility.ts';

const argument = (key: string) => {const at = Bun.argv.indexOf(key); return at < 0 ? undefined : Bun.argv[at + 1];};
const draft = Bun.argv.includes('--draft');
const hintOff = Bun.argv.includes('--hint-off');
// `--serve` starts the fixture host for a person's look, prints the owner URL and stays up until Ctrl-C.
// With `--draft` it serves the #1017 draft-verdict fixture; without it, the #1018 rig fixture (add `--frames` for the frame record).
const serve = Bun.argv.includes('--serve');
const explicitRepublishCamera = Bun.argv.includes('--republish-camera');
assert.ok(draft || !hintOff, '--hint-off requires --draft');
const draftComment = '초안의 이 부분을 수정해 주세요.';
const draftSelector = {kind: 'draft', id: 'chain'} as const;
const autoStill=Bun.argv.includes('--auto-still');
// #1018: `--pin-comment` pins one rig comment in Playback before submission; `--frames` also declares the producer's
// frame record (the real `rigc render --fps 12` record of the fixture's 1 s `still`, set renamed to the `idle` copy).
const pinComment=Bun.argv.includes('--pin-comment'),declareFrames=Bun.argv.includes('--frames');
assert.ok(!explicitRepublishCamera || !(serve || draft || pinComment || declareFrames || autoStill), '--republish-camera runs the standalone #1407 scenario');
assert.ok(!serve || !pinComment, '--serve leaves the comment to the person');
assert.ok(!draft || !pinComment, '--draft places its own comment; --pin-comment runs without it');
const language = argument('--lang') ?? 'both';
assert.ok(language === 'both' || language === 'en' || language === 'ko');
const output = resolve(argument('--out') ?? 'artifacts/job-rig-screen-709');
assert.ok(!serve || language !== 'both', '--serve requires one language');
if (!serve) await mkdir(output, {recursive: true});

// Read only the public numeric observation. No internal screen state, altered bundle or act injection.
const cameraExpression = `JSON.parse(document.getElementById('view-coordinates').textContent).cameras.rig`;
const draftExpression = `Object.entries(localStorage).filter(([key])=>key.startsWith('rig-review-draft/1:'))
  .map(([key,value])=>({key,draft:JSON.parse(value)}))`;
const readyExpression = `!document.body.inert && !!document.querySelector('#stage-comment-list') &&
  !!document.querySelector('#rig-root canvas') && !!document.querySelector('#send-comments:not([hidden])') &&
  !!document.querySelector('#view-coordinates')?.textContent &&
  !!JSON.parse(document.querySelector('#view-coordinates').textContent).cameras.rig`;

async function run(lang: 'en' | 'ko', republishCamera = false) {
  const out = republishCamera && !explicitRepublishCamera ? join(output, 'republish-camera', lang) : join(output, lang);
  if (!serve) await mkdir(out, {recursive: true});
  const mark = walkCheckpoint(join(out, 'checkpoints.jsonl'));
  const observations: Record<string, unknown> = {language: lang, fixture: 'synthetic trusted-host job window, static idle'};
  const catalog = lang === 'ko' ? koCatalog : enCatalog;
  const fixture = await realJobWindowFixture();
  const profile = await mkdtemp(join(tmpdir(), 'review-709-browser-'));
  let page: InputCdpSession | undefined;
  let unexpectedDialog: string | undefined;
  let allowDirtyReopen = false;
  let acceptedDirtyReopen = false;
  let pageCommand: ((method: string, params?: Record<string, unknown>) => Promise<unknown>) | undefined;
  const commentPosts = new Map<string, {body: string; status?: number; finished?: boolean}>();
  let loadEvents = 0;
  const documentLoads: {loaderId: string; frameId: string}[] = [];
  const record = async (key: string, value: unknown) => {
    observations[key] = value;
    await writeFile(join(out, 'observations.json'), JSON.stringify(observations, null, 2) + '\n');
    mark(key);
    console.log('job-rig-screen-709 ' + lang + ' ' + key);
  };
  async function wait(expression: string, name: string) {
    await withDeadline('709.' + lang + '.' + name, 20_000, async signal => {
      while (!signal.aborted) {
        assert.equal(unexpectedDialog, undefined, 'view-only navigation must not open an unsaved-review dialog');
        if (await page!.evaluate<boolean>(expression)) return;
        await Bun.sleep(25);
      }
      throw signal.reason;
    });
  }
  const camera = () => page!.evaluate<ControlNumericCamera>(cameraExpression);
  function sameCamera(actual: ControlNumericCamera, expected: ControlNumericCamera, name: string) {
    assert.equal(actual.space, expected.space, name + ' space');
    assert.ok(Math.abs(actual.zoom - expected.zoom) < 1e-7, name + ' zoom');
    assert.ok(Math.abs(actual.center.x - expected.center.x) < 1e-7 &&
      Math.abs(actual.center.y - expected.center.y) < 1e-7, name + ' center');
    assert.deepEqual(actual.viewport, expected.viewport, name + ' viewport');
  }
  async function settled(name: string) {
    await wait(readyExpression, name + '.ready');
    // Sample across deferred persistence, ResizeObserver and animation frames, not just navigation completion.
    const samples: ControlNumericCamera[] = [];
    for (let index = 0; index < 16; index++) {
      samples.push(await camera());
      await Bun.sleep(100);
    }
    for (const sample of samples.slice(4)) sameCamera(sample, samples[4]!, name + '.stable');
    await record(name, {samples});
    return samples.at(-1)!;
  }
  async function screen(name: string, pendingAct = true) {
    // #1226 owner ruling: with no ask the live rig row stays, with the no-ask line, Send comments and its save state.
    const noAskLine = catalog["We're looking at the work together. Leave your thoughts as comments."];
    if (!pendingAct) await wait(`document.getElementById('workspace-act-row')?.hidden===false&&!document.getElementById('save')&&!document.getElementById('review-status')&&!document.getElementById('send-comments').hidden&&document.getElementById('workspace-ask-headline').textContent===${JSON.stringify(noAskLine)}`, name + '.act-row-complete');
    const state = await page!.evaluate<{
      language: string; counts: Record<string, number>; title: string; rigHash: string; fullRigHash: string | null; sourceHash: string;
      sendDisabled: boolean; verdictVisible: boolean; actInHeading: boolean; actInRow: boolean; actRowDirect: boolean; actVisible: boolean; actRowHidden: boolean; visibleSaveStates: string[];
      actGeometry: unknown; inspectorHeight: number; controls: string[];
    }>(`(()=>{
      const visible=${fullyVisible.toString()}, geometry=${visibilityGeometry.toString()};
      const act=document.querySelector('.workspace-act-bar'),send=document.getElementById('send-comments');
      const provenance=JSON.parse(document.getElementById('provenance-full').textContent);
      return {language:document.documentElement.lang,
        counts:Object.fromEntries(['#app','.topbar','.layout','#rig-viewport','#zoom-in','#zoom-out','#fit','#native-one','#view-menu','#send-comments','.workspace-act-bar']
          .map(selector=>[selector,document.querySelectorAll(selector).length])),
        title:document.getElementById('package-title').textContent,
        rigHash:document.getElementById('provenance-rig').textContent,
        fullRigHash:provenance.reviewedSource?.rig?.sha256??null,sourceHash:provenance.sourceHash,
        sendDisabled:send.disabled,verdictVisible:['save','request-changes','review-status'].some(id=>{const node=document.getElementById(id);return !!node&&visible(node);}),
        actInHeading:!!act?.closest('.inspector-heading'),actInRow:act?.parentElement?.id==='workspace-act-row',actRowDirect:document.getElementById('workspace-act-row')?.previousElementSibling===document.querySelector('.topbar'),actVisible:!!act&&visible(act),
        actRowHidden:document.getElementById('workspace-act-row').hidden,visibleSaveStates:['dirty','review-draft-state','draft-state'].filter(id=>{const node=document.getElementById(id);return node&&visible(node)&&!!node.textContent.trim();}),
        actGeometry:act?geometry(act):null,inspectorHeight:document.querySelector('.inspector').getBoundingClientRect().height,
        controls:[...document.querySelectorAll('#zoom-in,#zoom-out,#fit,#native-one,#view-menu')].map(node=>node.id)};
    })()`);
    await record(name, state);
    assert.equal(state.language, lang);
    for (const [selector, count] of Object.entries(state.counts)) assert.equal(count, 1, 'single shared screen ' + selector);
    assert.deepEqual(state.controls, ['zoom-in', 'zoom-out', 'fit', 'native-one', 'view-menu']);
    assert.equal(state.verdictVisible, false);
    assert.equal(state.actInHeading, false, 'the live act leaves the bottom heading');
    assert.equal(state.actInRow, true, 'the decision and submit act nodes stay in the shared act row');
    assert.equal(state.actRowDirect, true, 'the act row sits directly beneath the topbar');
    // #844/#845 then #1226: the live rig keeps the act row after the act completes; its one save state stays in the row.
    assert.equal(state.actVisible, true, 'act bar stays for Send comments');
    assert.equal(state.actRowHidden, false, 'the live rig act row stays');
    if (!pendingAct) assert.deepEqual(state.visibleSaveStates, ['review-draft-state'], 'completed act has one visible save state in the row');
    if (Bun.argv.includes('--assert-default240')) assert.ok(Math.abs(state.inspectorHeight - 240) <= 1, 'default bottom height 240');
    await writeFile(join(out, name + '.png'), await page!.screenshot());
    return state;
  }
  async function next() {
    const response = await fixture.call({schema: JOB_API_SCHEMA, jobId: fixture.host.session.jobId,
      requestId: randomUUID(), verb: 'next', after: null, waitMs: 0});
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.ok, true);
    return body.value as JobNextValue;
  }
  const sendEnabled = `document.querySelector('#send-comments')?.disabled===false`;
  async function addGeneralComment(text: string) {
    await click(page!, '#stage-comment');
    await click(page!, '[data-comment-general]');
    await wait(`!!document.querySelector('.stage-comment-composer input')`, 'general-comment-composer');
    await page!.evaluate(`(()=>{const form=document.querySelector('.stage-comment-composer');
      form.querySelector('input').value=${JSON.stringify(text)};form.requestSubmit();})()`);
    await wait(`!document.querySelector('.stage-comment-composer') && (${sendEnabled})`, 'general-comment-saved');
  }
  try {
    // Modify only disposable synthetic input, before publication/freeze. The source fixture stays unchanged.
    if (draft) {
      await joinedVerdictFixture(fixture.input.root, '2-rigging-answers');
      fixture.input.setRecordPath('project.json');
      const packageRoot = join(fixture.input.root, 'out');
      await writeComparisonPackage(packageRoot);
      const references = ['parts/body.png', 'parts/front.png'].map(path => ({path, role: 'part'}));
      fixture.input.setPartsReferences(references);
      const images = await Promise.all(references.map(async image => ({
        ...image, sha256: jobHash(await readFile(join(packageRoot, image.path))),
      })));
      const parts = {enumeratorVersion: fixture.input.partsEnumerator.version, images,
        manifest: {path: 'out/parts.json', sha256: jobHash(await readFile(join(packageRoot, 'parts.json')))}};
      fixture.input.setContext({...fixture.input.getContext(), selector: draftSelector, parts, partIds: ['body', 'front'],
        subjects: hintOff ? [] : [{kind: 'review-verdict', stage: 'rig-review'}]});
    }
    const modelPath = join(fixture.input.root, 'out/skeleton.model.json');
    const manifestPath = join(fixture.input.root, 'out/review.json');
    const model = JSON.parse(await readFile(modelPath, 'utf8'));
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    const still = structuredClone(model.animations.find((item: {name: string}) => item.name === 'still'));
    assert.ok(still, 'existing public fixture supplies a static clip');
    model.animations.push({...still, name: 'idle'});
    if (model.editorOrder?.animations) model.editorOrder.animations.push('idle');
    manifest.animations.push({id: 'idle', label: 'Synthetic static idle'});
    if (declareFrames) {
      const frames = JSON.parse(await readFile(new URL('./fixtures/frames-1018/still-12fps.frames.json', import.meta.url), 'utf8'));
      assert.equal(frames.sets.length, 1);
      assert.equal(still.duration, 1, 'the record was rendered from a 1 s still');
      frames.sets[0] = {...frames.sets[0], dir: 'idle', animation: 'idle'};
      await mkdir(join(fixture.input.root, 'out/check/idle_frames'), {recursive: true});
      await writeFile(join(fixture.input.root, 'out/check/idle_frames/frames.json'), JSON.stringify(frames, null, 2) + '\n');
      manifest.frames = 'check/idle_frames/frames.json';
    }
    await writeFile(modelPath, JSON.stringify(model));
    await writeFile(manifestPath, JSON.stringify(manifest));
    const publication = await fixture.publish();
    const display = fixture.host.session.displayPublication(publication.publicationId);
    assert.equal(display.rigDraftVerdict === true, draft && !hintOff);
    const owner = new URL(fixture.host.ownerUrl);
    owner.searchParams.set('lang', lang);
    if (serve) {
      console.log(owner.href);
      await new Promise<void>(resolve => {
        const stop = () => {
          process.off('SIGINT', stop);
          process.off('SIGTERM', stop);
          resolve();
        };
        process.on('SIGINT', stop);
        process.on('SIGTERM', stop);
      });
      return;
    }
    const before = await jobInputHashes(fixture.input.root);
    const retained = fixture.host.session.retainedSourceV3(publication.publicationId);
    const retainedBefore = await jobInputHashes(retained.snapshotRoot);
    await record('publication', {publication, before, retainedBefore});
    page = await launchCdpSession(profile, {sendDeadlineMs: 20_000, async onEvent(event, send) {
      pageCommand = send;
      if (event.method === 'Page.loadEventFired') loadEvents++;
      if (event.method === 'Page.frameNavigated') {
        const frame = event.params?.frame as {id?: string; loaderId?: string; parentId?: string} | undefined;
        if (frame?.loaderId && frame.id && !frame.parentId) documentLoads.push({loaderId: frame.loaderId, frameId: frame.id});
      }
      if (republishCamera && event.params?.requestId) {
        const id = String(event.params.requestId);
        if (event.method === 'Network.requestWillBeSent') {
          const request = event.params.request as {method: string; url: string; postData?: string};
          if (request.method === 'POST' && request.url === fixture.locator + '/ui/acts') {
            commentPosts.set(id, {body: request.postData ?? ''});
          }
        }
        const post = commentPosts.get(id);
        if (post && event.method === 'Network.responseReceived') post.status = (event.params.response as {status: number}).status;
        if (post && event.method === 'Network.loadingFinished') post.finished = true;
      }
      if (event.method !== 'Page.javascriptDialogOpening') return;
      if (allowDirtyReopen && !acceptedDirtyReopen && event.params?.type === 'beforeunload') {
        acceptedDirtyReopen = true;
        await send('Page.handleJavaScriptDialog', {accept: true});
        return;
      }
      unexpectedDialog = String(event.params?.type ?? 'dialog');
      // Dismiss rather than approve a departure. This is a test failure, including after view-only edits.
      await send('Page.handleJavaScriptDialog', {accept: false});
    }});
    if (republishCamera) {
      assert.ok(pageCommand, 'the browser exposes the page-scoped CDP sender');
      await pageCommand('Network.enable', {maxPostDataSize: 4096});
    }
    await page.setViewport(1440, republishCamera ? 900 : 1000);
    if(autoStill&&pageCommand)await pageCommand('Emulation.setDeviceMetricsOverride',{width:1920,height:1080,deviceScaleFactor:2,mobile:false});
    await page.goto(owner.href, lang);
    if (republishCamera) {
      assert.match(owner.hash, /^#cap=[a-f0-9]+$/);
      const sourceExpression = `JSON.parse(document.getElementById('provenance-full')?.textContent || 'null')?.sourceHash`;
      const noticeExpression = `document.querySelector('#review-message')`;
      await wait(`(${readyExpression}) && (${sourceExpression})===${JSON.stringify(publication.source.sourceHash)}`, '1407-old-ready');
      const viewport = await page.evaluate<{width: number; height: number}>('({width:innerWidth,height:innerHeight})');
      assert.deepEqual(viewport, {width: 1440, height: 900});
      await click(page, '#fit');
      const oldFit = await settled('1407-old-fit');
      const point = await page.evaluate<{x: number; y: number}>(`(()=>{
        const rect=document.getElementById('rig-viewport').getBoundingClientRect();
        return {x:rect.left+rect.width/2,y:rect.top+rect.height/2};
      })()`);
      await page.mouse('mouseMoved', point.x, point.y);
      for (let step = 0; step < 5; step++) await page.mouse('mouseWheel', point.x, point.y, -120);
      await wait(`(${cameraExpression}).zoom>${oldFit.zoom * 1.2}`, '1407-wheel-zoom');
      const saved = await settled('1407-wheel-camera');
      await wait(`(${draftExpression}).some(({draft})=>draft.sourceHash===${JSON.stringify(publication.source.sourceHash)}&&
        draft.reviewDirty===false&&JSON.stringify(draft.bookmark.view.cameras.rig)===${JSON.stringify(JSON.stringify(saved))})`, '1407-wheel-saved');
      const oldDocument = documentLoads.at(-1);
      assert.ok(oldDocument, 'the owner link loaded a top-level document');
      await record('1407-before-republish', {viewport, point, saved, sourceHash: publication.source.sourceHash, document: oldDocument});

      const oldComment = 'Unsent comment on the earlier rig';
      const newComment = 'General comment on the replacement rig';
      const commentRows = `[...document.querySelectorAll('#stage-comment-list .stage-comment-summary')].map(row=>row.textContent)`;
      const oldSource = JSON.stringify(publication.source.sourceHash);
      const oldDraftExpression = `Object.entries(localStorage).find(([key,value])=>key.startsWith('rig-review-verdict-comments/1:') &&
        key.endsWith(':'+${oldSource}) && JSON.parse(value).comments.some(row=>row.summary===${JSON.stringify(oldComment)}))?.[1]`;
      await addGeneralComment(oldComment);
      await wait(`!!(${oldDraftExpression})`, '1407-old-comment-persisted');
      const oldDraft = await page.evaluate<string>(oldDraftExpression);
      const beforePublishCamera = await camera();
      assert.equal((await next()).events.filter(event => event.type === 'act').length, 0, 'saving a draft does not submit');

      // Scale the stage and drawn rig together. Fit on the new result needs a much smaller base scale.
      const frameScale = 16;
      const root = model.bones.find((bone: {name: string}) => bone.name === 'root');
      assert.ok(root);
      root.scaleX = root.scaleY = frameScale;
      const {x, y, width, height} = model.stage;
      model.stage = {x: x * frameScale, y: y * frameScale, width: width * frameScale, height: height * frameScale};
      await writeFile(modelPath, JSON.stringify(model));
      await writeFile(manifestPath, JSON.stringify({...manifest, title: 'Reframed rig #1407', revision: '2'}));
      fixture.input.setContext({...fixture.input.getContext(), selector: {kind: 'rig', version: 2}});
      const replacement = await fixture.publish();
      assert.equal(replacement.previousPublicationId, publication.publicationId);
      assert.notEqual(replacement.source.sourceHash, publication.source.sourceHash);
      const newSource = JSON.stringify(replacement.source.sourceHash);
      await record('1407-republished', {replacement, stage: model.stage});

      // Capture the live transition before opening a new document, which can replay straight to the head.
      const updated = catalog['job.updated'].replace('{0}', publication.label).replace('{1}', replacement.label);
      await wait(`(${readyExpression}) && (((${sourceExpression})===${newSource} &&
        document.getElementById('message')?.textContent.includes(${JSON.stringify(updated)})) ||
        (${noticeExpression})?.classList.contains('error'))`, '1407-replacement-outcome');
      const live = await page.evaluate<{sourceHash: string; notice: string; error: boolean}>(`({
        sourceHash:(${sourceExpression}),notice:(${noticeExpression})?.textContent??'',
        error:(${noticeExpression})?.classList.contains('error')??false,
      })`);
      const liveCamera = await camera();
      const cameraRange = (['VIEW_CAMERA_RANGE: saved region cannot fit within zoom 0.25..8',
        'VIEW_CAMERA_RANGE: derived camera exceeds numeric source-coordinate limits'] as const)
        .some(key => live.notice.includes(catalog[key]));
      await record('1407-live-outcome', {...live, cameraRange, camera: liveCamera, document: documentLoads.at(-1)});
      await writeFile(join(out, '1407-live-outcome.png'), await page.screenshot());
      assert.deepEqual(documentLoads.at(-1), oldDocument, 'the publication update ran in the original owner document');
      if (cameraRange) {
        assert.equal(live.sourceHash, publication.source.sourceHash, 'the camera refusal retained the displayed old rig');
        sameCamera(liveCamera, beforePublishCamera, 'the refusal retained the old wheel camera');
      }

      // Probe stale display authority through the real host without submitting a review act.
      const stale = await fixture.ui('displayed', {publicationId: publication.publicationId,
        pageId: randomUUID(), sourceHash: publication.source.sourceHash});
      const refusal = await stale.json();
      await record('1407-stale-display', {status: stale.status, refusal});
      assert.equal(stale.status, 409);
      assert.equal(refusal.error.code, 'JOB_DISPLAY_MISMATCH');

      const oldRetained = live.sourceHash === publication.source.sourceHash;
      if (oldRetained) {
        assert.equal(cameraRange, true, live.notice);
        assert.ok((await page.evaluate<string[]>(commentRows)).some(row => row.includes(oldComment)));
      } else {
        assert.equal(live.sourceHash, replacement.source.sourceHash, live.notice);
        assert.deepEqual(await page.evaluate<string[]>(commentRows), [], 'the old draft stays off the replacement screen');
        assert.equal(await page.evaluate<boolean>(sendEnabled), false);
        await click(page, '#fit');
        const liveFit = await settled('1407-live-explicit-fit');
        sameCamera(liveCamera, liveFit, 'live replacement falls back to the new Fit');
        await addGeneralComment(newComment);
      }
      await click(page, '#send-comments');
      await withDeadline('709.' + lang + '.1407-comment-http', 20_000, async signal => {
        while (!signal.aborted) {
          if ([...commentPosts.values()].some(post => post.finished)) return;
          await Bun.sleep(25);
        }
        throw signal.reason;
      });
      assert.equal(commentPosts.size, 1, 'one real Send posted one act request');
      const [requestId, post] = [...commentPosts.entries()][0]!;
      const request = JSON.parse(post.body) as Extract<UISubmissionV3, {kind: 'comments'}>;
      const response = await pageCommand!('Network.getResponseBody', {requestId}) as {body: string; base64Encoded: boolean};
      const result = JSON.parse(response.base64Encoded ? Buffer.from(response.body, 'base64').toString('utf8') : response.body) as JobResult<unknown>;
      const events = (await next()).events.filter(event => event.type === 'act');
      await record('1407-live-send', {status: post.status, result, publicationId: request.publicationId,
        comments: request.value.comments, actIds: events.map(event => event.act.actId)});
      assert.deepEqual(documentLoads.at(-1), oldDocument, 'Send used the original owner document');
      assert.equal(request.kind, 'comments');
      assert.equal(request.publicationId, oldRetained ? publication.publicationId : replacement.publicationId);
      assert.deepEqual(request.value.comments, [{text: oldRetained ? oldComment : newComment}]);
      if (oldRetained) {
        assert.equal(post.status, 409);
        assert.ok(!result.ok);
        assert.equal(result.error.code, 'JOB_ACT_SOURCE_STALE');
        assert.equal(events.length, 0, 'the rejected Send did not create an act');
        await wait(`(${sendEnabled}) && (${commentRows}).some(row=>row.includes(${JSON.stringify(oldComment)}))`, '1407-stale-draft-remains-sendable');
        await click(page, '#fit');
        const retainedFit = await settled('1407-old-fit-after-refusal');
        assert.ok(Math.abs(retainedFit.zoom - oldFit.zoom) < 1e-7, 'Fit works on the retained rig');
        assert.equal(await page.evaluate<string>(sourceExpression), publication.source.sourceHash);
      } else {
        assert.equal(post.status, 200);
        assert.ok(result.ok);
        assert.equal(events.length, 1);
        const act = parseCommentOnlyAct(events[0]!.act);
        assert.equal(act.actId, parseCommentOnlyAct(result.value).actId);
        assert.equal(act.publicationId, replacement.publicationId);
        assert.equal(act.source.sourceHash, replacement.source.sourceHash);
        assert.deepEqual(act.value.comments, [{text: newComment}]);
        await wait(`!(${sendEnabled}) && (${commentRows}).some(row=>row.includes(${JSON.stringify(newComment)})) &&
          document.getElementById('dirty')?.classList.contains('dirty')===false`, '1407-new-comment-submitted-clean');
      }
      assert.equal(await page.evaluate<string>(oldDraftExpression), oldDraft, 'the original local comment draft is preserved');

      allowDirtyReopen = oldRetained;
      try { await freshWalkReopen(page, owner.href, lang, '1407.cap-reopen', 1, mark, mark); }
      finally { allowDirtyReopen = false; }
      await record('1407-cap-reopen', {acceptedDirtyReopen});
      await wait(`(${readyExpression}) && (${sourceExpression})===${newSource}`, '1407-reopen-new-source');
      const reopened = await settled('1407-reopened-camera');
      await click(page, '#fit');
      const newFit = await settled('1407-new-explicit-fit');
      sameCamera(reopened, newFit, 'fresh #cap open shows the new rig at Fit');
      const fitScale = newFit.viewport.width / newFit.visible.width / newFit.zoom;
      const carriedZoom = Math.min(newFit.viewport.width / beforePublishCamera.visible.width,
        newFit.viewport.height / beforePublishCamera.visible.height) / fitScale;
      await record('1407-range-proof', {savedVisible: beforePublishCamera.visible, newFit, fitScale, carriedZoom});
      assert.ok(carriedZoom > 8, 'the saved source region would need more than 8× on the new rig');
      assert.deepEqual(await jobInputHashes(retained.snapshotRoot), retainedBefore);
      assert.equal(await page.evaluate<string>(oldDraftExpression), oldDraft, 'reopening preserves the original source-bound draft');
      assert.ok(!(await page.evaluate<string[]>(commentRows)).some(row => row.includes(oldComment)));
      assert.equal(await page.evaluate<boolean>(sendEnabled), false, 'reopening does not make old or sent comments sendable');
      assert.deepEqual((await next()).events.filter(event => event.type === 'act'), events, 'reopening does not create an act');
      assert.equal(live.sourceHash, replacement.source.sourceHash, `#1407 live publish must display the new rig at Fit; observed ${live.notice}`);
      assert.equal(live.error, false, live.notice);
      await record('result', {status: 'PASS', sourceHash: replacement.source.sourceHash});
      return;
    }
    if (hintOff) {
      await wait(`document.body.dataset.ready === 'true' && document.querySelector('#parts-canvas')?.width > 0`,
        'hint-off-parts-ready');
      const state = await page.evaluate<{language: string; verdictVisible: boolean}>(`({
        language: document.documentElement.lang,
        verdictVisible: ['#save','#request-changes'].some(selector => document.querySelector(selector)?.checkVisibility()),
      })`);
      assert.deepEqual(state, {language: lang, verdictVisible: false});
      assert.equal((await next()).events.some(event => event.type === 'pending' || event.type === 'act'), false);
      await writeFile(join(out, 'hint-off-parts.png'), await page.screenshot());
      await record('result', {status: 'PASS', hintOff, ...state});
      return;
    }
    const fresh = await settled('fresh-fit');
    const initial = await screen('fresh-screen');
    assert.equal(initial.sendDisabled, true, 'an empty rig has no comment to send');
    assert.equal(initial.rigHash, publication.source.model!.sha256.slice(0, 12) + '…');
    assert.equal(initial.fullRigHash, publication.source.model!.sha256);
    assert.equal(initial.sourceHash, publication.source.sourceHash);
    assert.equal((await next()).events.filter(event => event.type === 'act').length, 0, 'opening never sends comments');
    if (!draft) {
      await click(page, '#fit');
      const explicitFit = await settled('explicit-fit');
      sameCamera(fresh, explicitFit, 'fresh open equals actual Fit');
      await click(page, '#zoom-in');
      await wait(`Math.abs((${cameraExpression}).zoom-${JSON.stringify(explicitFit.zoom)})>1e-5`, 'zoom-changed');
      const zoomed = await camera();
      await wait(`(${draftExpression}).some(({draft})=>draft.sourceHash===${JSON.stringify(publication.source.sourceHash)}&&
        Math.abs(draft.bookmark.view.cameras.rig.zoom-${JSON.stringify(zoomed.zoom)})<1e-7)`, 'zoom-bookmark-saved');
      const drafts = await page.evaluate<{key: string; draft: LocalInspectionDraft}[]>(draftExpression);
      const saved = drafts.find(item => item.draft.sourceHash === publication.source.sourceHash)!;
      assert.equal(saved.draft.reviewDirty, false, 'camera-only work is not an unsaved review');
      await record('saved-zoom-bookmark', {zoomed, saved});
      const savedUrl = await page.evaluate<string>('location.href');
      assert.ok(new URL(savedUrl).hash.startsWith('#review='), 'the real persistence path generated the bookmark URL');
      // Literal browser Reload while the current URL and local draft still contain the actual saved zoom.
      assert.ok(pageCommand, 'the existing CDP event hook exposes the page-scoped sender');
      const beforeReload = {loadEvents, document: documentLoads.at(-1)};
      assert.ok(beforeReload.document, 'initial top-level loader observed');
      await page.evaluate(`window.__jobRig709BeforeReload=true`);
      await pageCommand('Page.reload', {ignoreCache: false});
      await withDeadline('709.' + lang + '.reload-load-event', 20_000, async signal => {
        while (!signal.aborted) {
          assert.equal(unexpectedDialog, undefined, 'view-only Reload must not open an unsaved-review dialog');
          if (loadEvents > beforeReload.loadEvents) return;
          await Bun.sleep(25);
        }
        throw signal.reason;
      });
      await wait(`!Object.hasOwn(window,'__jobRig709BeforeReload') && (${readyExpression})`, 'reload-new-document');
      const reloaded = await settled('actual-reload-fit');
      sameCamera(reloaded, explicitFit, 'actual Reload of saved zoom settles at Fit');
      assert.ok(Math.abs(reloaded.zoom - zoomed.zoom) > 1e-5, 'Reload did not retain the saved zoom');
      assert.notEqual(documentLoads.at(-1)?.loaderId, beforeReload.document.loaderId, 'Reload replaced the document loader');
      await record('actual-reload', {command: 'Page.reload', before: beforeReload, after: {loadEvents, document: documentLoads.at(-1)}});
      assert.equal((await screen('reloaded-screen')).sendDisabled, true);
      assert.equal((await next()).events.filter(event => event.type === 'act').length, 0, 'Reload does not submit');
      // Fresh document at the actual saved link; no fabricated bookmark or localStorage writes.
      await freshWalkReopen(page, savedUrl, lang, '709.' + lang + '.bookmark-reopen', 1, mark, mark);
      const reopened = await settled('bookmark-reopened-fit');
      sameCamera(reopened, explicitFit, 'saved zoom must settle at Fit on hosted opening');
      assert.ok(Math.abs(reopened.zoom - zoomed.zoom) > 1e-5, 'reopen did not retain the old zoom');
      const afterReopen = await screen('reopened-screen');
      assert.equal(afterReopen.sendDisabled, true);
      assert.equal((await next()).events.filter(event => event.type === 'act').length, 0, 'reopen does not submit');
    }
    let beforeSubmit:unknown;
    const inspectionExpression=`({camera:JSON.parse(document.getElementById('view-coordinates').textContent).cameras.rig,
      selected:[...document.querySelectorAll('[data-part-list] button[aria-pressed="true"]')].map(n=>({slot:n.dataset.slot,side:n.dataset.side})),
      time:document.getElementById('scrub')?.value,mode:document.querySelector('[data-mode][aria-pressed="true"]')?.dataset.mode})`;
    if(autoStill){
      await page.evaluate(`(()=>{document.querySelector('[data-mode="playback"]').click();
        document.querySelector('[data-part-list] button[data-slot]').click();
        const scrub=document.getElementById('scrub');scrub.value='0.375';scrub.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      await click(page,'#zoom-in');
      beforeSubmit=await page.evaluate(inspectionExpression);
      assert.equal((beforeSubmit as any).mode,'playback');
      assert.equal((beforeSubmit as any).selected.length,1);
      assert.ok((beforeSubmit as any).camera.zoom>1);
      assert.equal(Number((beforeSubmit as any).time),0.375);
      await record('788-before-submit',beforeSubmit);
    }
    if(pinComment){
      await page.evaluate(`(()=>{document.querySelector('[data-mode="playback"]').click();
        const scrub=document.getElementById('scrub');scrub.value='0.35';scrub.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      await wait(`document.getElementById('animation-select').value==='idle'&&Number(document.getElementById('scrub').value)===0.35`, 'comment-pose');
      await click(page, '#stage-comment');
      const at = await page.evaluate<{x: number; y: number}>(`(()=>{const r=document.getElementById('rig-viewport').getBoundingClientRect();
        return {x:r.left+r.width*.54,y:r.top+r.height*.49};})()`);
      await page.mouse('mouseMoved', at.x, at.y);await page.mouse('mousePressed', at.x, at.y);await page.mouse('mouseReleased', at.x, at.y);
      await wait("!!document.querySelector('.stage-comment-composer input')", 'comment-composer');
      await page.evaluate(`(()=>{const form=document.querySelector('.stage-comment-composer');
        form.querySelector('input').value='Pinned frame check';form.requestSubmit();})()`);
      await wait("!document.querySelector('.stage-comment-composer') && !!document.querySelector('#stage-comment-list .stage-comment-summary')", 'comment-added');
      if (await page.evaluate<boolean>("document.getElementById('stage-comment').getAttribute('aria-pressed')==='true'")) await click(page, '#stage-comment');
      const row = await page.evaluate<{rows: string[]; titles: string[]; frameLabel: string; frameControlsHidden: boolean}>(`({rows:[...document.querySelectorAll('#stage-comment-list .stage-comment-summary')].map(n=>n.textContent),
        titles:[...document.querySelectorAll('#stage-comment-list .stage-comment-summary')].map(n=>n.title),
        frameLabel:document.getElementById('frame-label').textContent,frameControlsHidden:document.getElementById('frame-controls').hidden})`);
      await record('comment-row', row);
      assert.equal(row.rows.length, 1, 'one pinned comment row');
      const prefix = `1 · ${catalog['Animate']} · ${catalog['Rig']} · `;
      if (declareFrames) {
        assert.equal(row.rows[0], prefix + catalog['F{0} (producer)']!.replace('{0}', '4') + ' · Pinned frame check', 'the normal row; #1026/#1037 localize prefix and frame basis label');
        assert.ok(!row.rows[0]!.includes('COMMENT_FRAME_UNAVAILABLE'));
        assert.equal(row.titles[0], '');
      } else {
        assert.equal(row.rows[0], prefix + catalog['{0} s (seconds basis)']!.replace('{0}', '0.350') + ' · Pinned frame check · ' + catalog['Frame unavailable'], "today's time-only row");
        assert.ok(!row.rows[0]!.includes('COMMENT_FRAME_UNAVAILABLE'));
        assert.ok(row.titles[0]!.includes('COMMENT_FRAME_UNAVAILABLE'));
      }
      await writeFile(join(out, 'comment-row.png'), await page.screenshot());
    }
    // Submit through the shared action row and a trusted pointer.
    assert.equal(await page.evaluate(`document.getElementById('review-status')===null&&document.getElementById('save')===null`),true);
    if (draft) {
      if (!await page.evaluate<boolean>(`document.querySelector('#stage-comment').getAttribute('aria-pressed') === 'true'`)) {
        await click(page, '#stage-comment');
      }
      await wait(`document.querySelector('#rig-viewport').classList.contains('stage-comment-mode')`, 'draft-comment-placement');
      const point = await page.evaluate<{x: number; y: number; target: string}>(`(() => {
        const rect = document.querySelector('#rig-viewport').getBoundingClientRect();
        const x = rect.left + rect.width * .54, y = rect.top + rect.height * .49;
        return {x, y, target: document.elementFromPoint(x, y)?.id ?? ''};
      })()`);
      await record('draft-comment-placement', point);
      await page.mouse('mouseMoved', point.x, point.y);
      await page.mouse('mousePressed', point.x, point.y);
      await page.mouse('mouseReleased', point.x, point.y);
      await wait(`!!document.querySelector('.stage-comment-composer input')`, 'draft-comment-composer');
      await page.evaluate<void>(`(() => {
        const form = document.querySelector('.stage-comment-composer');
        form.querySelector('input').value = ${JSON.stringify(draftComment)};
        form.requestSubmit();
      })()`);
      await wait(`!document.querySelector('.stage-comment-composer')`, 'draft-comment-saved');
    }
    if (!draft && !pinComment) {
      assert.equal(await page.evaluate(`document.getElementById('send-comments').disabled`), true);
      await addGeneralComment('Rig comment');
    }
    await wait(`!document.querySelector('#send-comments').disabled`, 'comments-ready');
    await screen('comment-screen');
    await click(page, '#send-comments');
    let finalized: JobNextValue | undefined;
    await withDeadline('709.' + lang + '.recorded-act', 20_000, async signal => {
      while (!signal.aborted) {
        finalized = await next();
        if (finalized.events.some(event => event.type === 'act' && event.act.kind === 'comments')) return;
        await Bun.sleep(50);
      }
      throw signal.reason;
    });
    const acts = finalized!.events.filter(event => event.type === 'act' && event.act.kind === 'comments');
    assert.equal(acts.length, 1, 'exactly one finalized comment act');
    const event = acts[0]!;
    assert.ok(event.type === 'act');
    await writeFile(join(out, 'recorded-act.json'), JSON.stringify(event.act, null, 2) + '\n');
    const act = parseCommentOnlyAct(event.act);
    assert.equal(act.schema, JOB_COMMENT_ONLY_ACT_SCHEMA);
    assert.equal(act.publicationId, publication.publicationId);
    assert.equal(act.source.sourceHash, publication.source.sourceHash);
    assert.equal(act.authority.actor, 'human');
    assert.equal(act.authority.channel, 'review-ui');
    assert.equal('askId' in act, false);
    assert.equal('still' in act, false);
    if (pinComment) {
      assert.equal(act.value.comments.length, 1, 'the pinned comment reaches the act');
      // A JobComment carries the human text and, for a pin, its feedback anchor.
      const pinned = act.value.comments[0]!.anchor as unknown as {frameStart: number | null; context?: {comment?: {frame: unknown; time: number; animation: string | null; timeBasis?: unknown}}};
      assert.equal(act.value.comments[0]!.text, 'Pinned frame check');
      await record('act-comment', {frameStart: pinned.frameStart, frame: pinned.context?.comment?.frame, time: pinned.context?.comment?.time,
        animation: pinned.context?.comment?.animation, timeBasis: pinned.context?.comment?.timeBasis ?? null});
      assert.equal(pinned.context?.comment?.animation, 'idle');
      assert.equal(pinned.context?.comment?.time, 0.35);
      if (declareFrames) {
        assert.deepEqual(pinned.context?.comment?.frame, {index: 4, basis: 'producer'});
        assert.equal(pinned.frameStart, 4);
        assert.equal(pinned.context?.comment?.timeBasis, undefined);
      } else {
        assert.equal(pinned.context?.comment?.frame, null);
        assert.equal(pinned.frameStart, null);
      }
    } else if (!draft) assert.deepEqual(act.value.comments, [{text: 'Rig comment'}]);
    assert.equal(act.value.comments.length, 1);
    if (draft) {
      assert.deepEqual(act.source.selector, draftSelector);
      const [comment] = act.value.comments;
      assert.equal(comment?.text, draftComment);
      assert.ok(comment?.anchor);
      assert.ok(comment.context);
      assert.equal('subject' in comment.context, false);
    }
    await wait(`document.getElementById('dirty')?.classList.contains('dirty')===false`, 'submitted-clean');
    await screen('submitted-screen', false);
    if(autoStill){
      const after=await page.evaluate(inspectionExpression);
      assert.deepEqual(after,beforeSubmit,'Submit preserves camera, selection, time and mode');
      await record('788-after-submit',{after});
    }
    assert.deepEqual(await jobInputHashes(fixture.input.root), before);
    assert.deepEqual(await jobInputHashes(retained.snapshotRoot), retainedBefore);
    assert.equal(unexpectedDialog, undefined);
    await record('result', {status: 'PASS', actId: act.actId, sourceUnchanged: true,
      browser: await page.evaluate('navigator.userAgent'), bun: Bun.version,
      limits: 'EN then KO, one browser at a time, no worker pool/producer; stage3 wrapper unsets DISPLAY/WAYLAND_DISPLAY, sets NODE_OPTIONS=--max-old-space-size=4096 and timeout 600; no hard total Bun/Chromium 6 GiB cgroup enforcement',
      scope: 'synthetic retained rig; actual human UI submission; no upstream producer or owner R0 ruling claim'});
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (serve) throw error;
    await record('failure', {status: 'FAIL', message: message.replace(/#cap=[a-f0-9]+/gi, '#cap=REDACTED'), unexpectedDialog});
    if (page) await writeFile(join(out, 'failure.png'), await page.screenshot()).catch(() => {});
    throw error;
  } finally {
    await page?.close();
    await fixture.close();
    await rm(profile, {recursive: true, force: true});
  }
}

const languages: ('en' | 'ko')[] = language === 'en' ? ['en'] : language === 'ko' ? ['ko'] : ['en', 'ko'];
for (const lang of languages) await run(lang, explicitRepublishCamera);
if (!explicitRepublishCamera && language === 'both' && !serve && !draft && !pinComment && !declareFrames && !autoStill &&
  !Bun.argv.includes('--assert-default240')) await run('en', true);
