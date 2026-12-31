import assert from 'node:assert/strict';
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {scriptedJobWindowFixture} from './job-window-fixture.ts';
import {jobInputHashes} from './job-api-fixture.ts';
import {withDeadline} from './walk-deadline.ts';
import {launchCdpSession, type InputCdpSession} from '../parts-explorer-browser.ts';
import {enCatalog} from '../../web/catalog-en.ts';
import {koCatalog} from '../../web/catalog-ko.ts';
import {type JobPublication} from '../../src/job-contract.ts';
import {unchangedPublishedHeight} from './publication-height.ts';

type Stream = {requestId: string; requestedAt: number; responseAt?: number; firstDataAt?: number;
  status?: number; bytes: number; ended: boolean; buffer: string};
export async function runPublication(output: string, observeWaitExpiry: boolean, lang: 'en' | 'ko', timing: 'already-published' | 'first-publication',stage:'parts'|'rig') {
  const catalog=lang==='en'?enCatalog:koCatalog;
  assert.equal(enCatalog['job.waiting'],'Waiting for a published result.');
  assert.equal(koCatalog['job.waiting'],'게시된 결과를 기다리고 있어요.');
  const out = join(output,stage,timing,lang);
  await mkdir(out, {recursive: true});
  const fixture = await scriptedJobWindowFixture({...(stage==='parts'?{c5Parts:'mesh' as const}:{}),attachedPublisher:true});
  const profile = await mkdtemp(join(tmpdir(), 'review-900-browser-'));
  let page: InputCdpSession | undefined;
  let command: ((method: string, params?: Record<string, unknown>) => Promise<unknown>) | undefined;
  const requests: {at: number; requestId: string; method: string; path: string; query: string; type: unknown}[] = [];
  const responses: {at: number; requestId: string; path: string; query: string; status: number; mimeType: string}[] = [];
  const exceptions: unknown[] = [], streamEvents: unknown[] = [], diagnostics: unknown[] = [];
  const streams: Stream[] = [], documents: {id: string; loaderId: string; url: string}[] = [];
  const cases: unknown[] = [];
  let loadEvents = 0;
  let phase = 'setup';
  let latency: Record<string, unknown> | undefined;
  const observe = () => ({language: lang, timing,stage, publisher: 'independent attachment local ports', phase, cases, requests, responses, streams,
    streamEvents, exceptions, diagnostics, documents, loadEvents, latency, observeWaitExpiry});
  const save = async (status: string, error?: unknown) => writeFile(join(out, 'observations.json'),
    JSON.stringify({status, ...observe(), ...(error ? {error: String(error), stack: error instanceof Error ? error.stack : undefined} : {})}, null, 2) + '\n');
  async function wait(label: string, check: () => boolean | Promise<boolean>, deadlineAt = performance.now() + 20_000) {
    phase = label;
    await save('RUNNING');
    const remaining = deadlineAt - performance.now();
    assert.ok(remaining > 0, label + ' shared deadline exhausted');
    await withDeadline('900.' + timing + '.' + lang + '.' + label, remaining, async signal => {
      while (!signal.aborted) {
        if (await check()) {
          assert.ok(performance.now() <= deadlineAt, label + ' completed after its deadline');
          return;
        }
        await Bun.sleep(25);
      }
      throw signal.reason;
    });
  }
  function streamData(stream: Stream, data: string) {
    stream.buffer += Buffer.from(data, 'base64').toString('utf8');
    let end: number;
    while ((end = stream.buffer.indexOf('\n')) >= 0) {
      const line = stream.buffer.slice(0, end);
      stream.buffer = stream.buffer.slice(end + 1);
      if (line) {
        try {streamEvents.push({at: performance.now(), requestId: stream.requestId, event: JSON.parse(line)});}
        catch {diagnostics.push({kind: 'stream-line', line});}
      }
    }
  }
  const owner = new URL(fixture.host.ownerUrl);
  owner.searchParams.set('lang', lang);
  const eventPath = new URL(fixture.locator).pathname + '/events';
  const ready = `document.body.dataset.ready==='true' && !document.body.inert &&
    !!document.querySelector('#rig-viewport') && !!document.querySelector('[data-part-list] button')`;
  async function screen(label: string, publication: JobPublication) {
    const catalog = lang === 'en' ? enCatalog : koCatalog;
    // The publication arrives through the owner stream and offers comments without an ask.
    await wait(label, () => page!.evaluate<boolean>(`(${ready}) &&
      document.querySelector('#provenance-full')?.textContent.includes(${JSON.stringify(publication.source.sourceHash)}) &&
      document.querySelector('#send-comments')?.checkVisibility() &&
      document.querySelector('#workspace-ask-headline')?.textContent===${JSON.stringify(catalog["We're looking at the work together. Leave your thoughts as comments."])}`));
    const state = await page!.evaluate<{language: string; title: string; sourceHash: string; parts: string[];
      counts: number[]; send: string; primary: boolean; disabled: boolean; verdictVisible: boolean; message: string; layoutState: string; partStatus: string}>(`(()=>({
      language:document.documentElement.lang,title:document.querySelector('#package-title').textContent,
      sourceHash:JSON.parse(document.querySelector('#provenance-full').textContent).sourceHash,
      parts:[...document.querySelectorAll('[data-part-list] button[data-slot]')].map(n=>n.dataset.slot),
      counts:['#app','.topbar','.layout','#rig-viewport','#zoom-in','#zoom-out','#fit','#native-one','#view-menu','#send-comments'].map(s=>document.querySelectorAll(s).length),
      send:document.querySelector('#send-comments').textContent,primary:document.querySelector('#send-comments').classList.contains('primary'),
      disabled:document.querySelector('#send-comments').disabled,
      verdictVisible:['#save','#request-changes','#review-status'].some(s=>document.querySelector(s)?.checkVisibility()),
      message:document.querySelector('#message').textContent,
      layoutState:document.querySelector('#layout-state').textContent,
      partStatus:document.querySelector('[data-part-status]').textContent
    }))()`);
    cases.push({label, state});
    assert.equal(state.language, lang);
    assert.equal(state.title,stage==='parts'?'out':'Synthetic first-publication-904','existing source title');
    assert.equal(state.sourceHash, publication.source.sourceHash);
    if(stage==='parts')assert.deepEqual(state.parts.sort(),['body','front']);else assert.ok(state.parts.includes('mesh'));
    assert.ok(state.counts.every(count => count === 1), 'one existing shared screen and control set');
    assert.equal(state.send, catalog['Send comments']);
    assert.equal(state.primary, true);
    assert.equal(state.disabled, true, 'opening alone leaves nothing to send');
    assert.equal(state.verdictVisible, false);
    const readyMessage = catalog[stage === 'parts' ? 'Parts ready. Source files remain unchanged.' : 'Saves locally. The producer receives no feedback.'];
    assert.ok([publication.label, readyMessage].includes(state.message), 'status line shows the post-publication message');
    assert.equal(state.layoutState, catalog['Side by side']);
    assert.equal(state.partStatus, stage === 'parts' ? (lang === 'en' ? '2 parts' : '파츠 2개') : (lang === 'en' ? '1 declared slots · 1 results' : '선언된 슬롯 1개 · 결과 1개'));
    await writeFile(join(out, label + '.png'), await page!.screenshot());
  }
  try {
    assert.equal(fixture.host.session.status().publication, null, 'fixture starts with ZERO publications');
    assert.equal((await fixture.next()).events.filter(event => event.type === 'published').length, 0);
    let publication: JobPublication | undefined;
    let frozen: Awaited<ReturnType<typeof jobInputHashes>> | undefined;
    if (timing === 'already-published') {
      publication = await fixture.publish(stage, 'first-publication-904');
      frozen = await jobInputHashes(fixture.input.root);
      assert.ok(fixture.host.session.status().publication,'positive control has an actual publication before navigation');
    }
    page = await launchCdpSession(profile, {sendDeadlineMs: 20_000, async onEvent(event, send) {
      command = send;
      const params = event.params as any;
      if (event.method === 'Runtime.exceptionThrown') exceptions.push(params);
      if (event.method === 'Page.javascriptDialogOpening') {
        diagnostics.push({kind: 'unexpected-dialog', type: params.type});
        await send('Page.handleJavaScriptDialog', {accept: false});
      }
      if (event.method === 'Page.loadEventFired') loadEvents++;
      if (event.method === 'Page.frameNavigated' && !params.frame.parentId) {
        const {id, loaderId, url} = params.frame;
        documents.push({id, loaderId, url: new URL(url).pathname});
      }
      if (event.method === 'Network.requestWillBeSent') {
        const url = new URL(params.request.url), at = performance.now(), path = url.pathname;
        requests.push({at, requestId: params.requestId, method: params.request.method, path, query: url.search, type: params.type});
        if (path === eventPath) streams.push({requestId: params.requestId, requestedAt: at, bytes: 0, ended: false, buffer: ''});
      }
      const stream = streams.find(item => item.requestId === params?.requestId);
      if (event.method === 'Network.responseReceived') {
        const response = params.response;
        const url = new URL(response.url), at = performance.now();
        responses.push({at, requestId: params.requestId, path: url.pathname, query: url.search,
          status: response.status, mimeType: response.mimeType});
        if (stream) {
          stream.responseAt = at;
          stream.status = response.status;
          // Passive CDP observation of the real NDJSON response, never a fetch/stream replacement.
          try {
            const result = await send('Network.streamResourceContent', {requestId: params.requestId}) as {bufferedData: string};
            streamData(stream, result.bufferedData);
          } catch (error) {diagnostics.push({kind: 'stream-content-unavailable', error: String(error)});}
        }
      }
      if (stream && event.method === 'Network.dataReceived') {
        stream.firstDataAt ??= performance.now();
        stream.bytes += params.dataLength;
        if (params.data) streamData(stream, params.data);
      }
      if (stream && ['Network.loadingFinished', 'Network.loadingFailed'].includes(event.method)) {
        stream.ended = true;
        diagnostics.push({at: performance.now(), kind: event.method, requestId: stream.requestId, errorText: params.errorText});
      }
    }});
    assert.ok(command, 'existing CDP event hook supplies the page sender');
    await command('Network.enable');
    await page.setViewport(1600, 1000);
    await page.goto(owner.href);
    // Bun may hold response headers until the first publication supplies a body chunk.
    await wait('stream-request-before-publication', () => streams.some(stream => !stream.ended));
    assert.equal(streams.length, 1, 'one initial open stream');
    const initialStream = streams[0]!;
    const initialDocument = documents.at(-1);
    assert.ok(initialDocument, 'initial top-level document observed');
    const initialLoads = loadEvents;
    // Document identity only; no product DOM, status text, app state or transport injection.
    await page.evaluate(`window.__review900Document=crypto.randomUUID()`);
    const marker = await page.evaluate<string>('window.__review900Document');
    if (timing === 'first-publication') {
      assert.equal(fixture.host.session.status().publication, null, 'still ZERO while page and stream are open');
      assert.equal(await page.evaluate(`!!document.querySelector('[data-part-list] button')`), false);
      await wait('waiting-frame',()=>page!.evaluate<boolean>(`document.documentElement.lang===${JSON.stringify(lang)} &&
        document.querySelector('#workspace-ask-headline')?.checkVisibility() &&
        document.querySelector('#workspace-ask-headline')?.textContent===${JSON.stringify(catalog['job.waiting'])}`));
      const waiting=await page.evaluate(`(()=>{
        const selectors=['#app','.topbar','.layout','#stage-layout','.inspector','#rig-viewport','#workspace-ask-headline','#workspace-act-row'];
        window.__review904Frame=selectors.map(selector=>({selector,node:document.querySelector(selector)}));
        window.__review904GeometryNodes=window.__review904Frame.filter(({selector})=>['.topbar','.layout','#stage-layout','.inspector','#workspace-act-row'].includes(selector));
        window.__review904Rects=window.__review904GeometryNodes.map(({node})=>{const {x,y,width,height}=node.getBoundingClientRect();return {x,y,width,height};});
        return {counts:selectors.map(selector=>document.querySelectorAll(selector).length),rects:window.__review904Rects,
          verdicts:['#save','#request-changes','#review-status','#workspace-pending-ask'].filter(selector=>document.querySelector(selector)?.checkVisibility()),
          prompt:document.querySelector('#workspace-ask-headline').textContent,
          message:document.querySelector('#message').textContent,
          layoutState:document.querySelector('#layout-state').textContent,
          partStatus:document.querySelector('[data-part-status]').textContent,
          loadingText:[...document.querySelectorAll('#app *')].filter(node=>node.checkVisibility()&&node.children.length===0&&/Loading|불러오는 중/.test(node.textContent??'')).map(node=>node.id||node.tagName)};
      })()` ) as {counts:number[];rects:{width:number;height:number}[];verdicts:string[];prompt:string;message:string;layoutState:string;partStatus:string;loadingText:string[]};
      assert.ok(waiting.counts.every(count=>count===1),'one existing shared frame while empty');
      assert.ok(waiting.rects.every(rect=>rect.width>0&&rect.height>0),'frame is laid out while empty');
      assert.deepEqual(waiting.verdicts,[],'no verdict or answer controls before publication');
      assert.equal(waiting.prompt,catalog['job.waiting']);
      assert.equal(waiting.message,'','status line is empty while waiting for the first publication');
      assert.equal(waiting.layoutState,'','layout readout is empty while waiting for the first publication');
      assert.equal(waiting.partStatus,'','parts status is empty while waiting for the first publication');
      assert.deepEqual(waiting.loadingText,[],'no visible loading text while waiting');
      await writeFile(join(out,'waiting.png'),await page.screenshot());
      cases.push({label: 'zero-publications-open', waiting, document: initialDocument, stream: {...initialStream}});
      await save('RUNNING');
      const publishStartedAt = performance.now();
      publication = await fixture.publish(stage, 'first-publication-904');
      const publicationReturnedAt = performance.now();
      const responseAt = fixture.publishResponseAt();
      assert.ok(responseAt !== null, 'fixture records the actual publish API response return');
      latency = {origin: 'DB commit occurs between publish call start and publication return; no exact commit timestamp',
        publishStartedAt, publicationReturnedAt, publishApiResponseReturnedAt: responseAt,
        publicationDurationMs: publicationReturnedAt - publishStartedAt, budgetMs: 5000, budgetOrigin: 'publishStartedAt'};
      frozen = await jobInputHashes(fixture.input.root);
      cases.push({label: 'actual-first-publish-returned', publication});
      await save('RUNNING');
      const mountDeadline = publishStartedAt + 5000;
      try {
        await wait('stream-response-after-publication', () => initialStream.status === 200 && !initialStream.ended, mountDeadline);
        // Both checks spend the same five seconds; no ask, reload, or reconnect repairs the page.
        await wait('first-publication-mount-without-ask', () => page!.evaluate<boolean>(ready), mountDeadline);
        latency.mountedAt = performance.now();
        latency.mountLatencyUpperBoundMs = Number(latency.mountedAt) - publishStartedAt;
        latency.mountLatencyLowerBoundMs = Number(latency.mountedAt) - publicationReturnedAt;
        assert.ok(Number(latency.mountLatencyUpperBoundMs) <= 5000, 'mount within five seconds of publish start');
        const filled=await page.evaluate(`(()=>({
          sameNodes:window.__review904Frame.every(({selector,node})=>document.querySelector(selector)===node),
          rects:window.__review904GeometryNodes.map(({node})=>{const {x,y,width,height}=node.getBoundingClientRect();return {x,y,width,height};}),
          prompt:document.querySelector('#workspace-ask-headline').textContent,
          visible:document.querySelector('#workspace-ask-headline').checkVisibility(),
          message:document.querySelector('#message').textContent,
          layoutState:document.querySelector('#layout-state').textContent,
          partStatus:document.querySelector('[data-part-status]').textContent,
          sendComments:!!document.querySelector('#send-comments')?.checkVisibility()
        }))()` ) as {sameNodes:boolean;rects:unknown[];prompt:string;visible:boolean;message:string;layoutState:string;partStatus:string;sendComments:boolean};
        assert.equal(filled.sameNodes,true,'first publication fills the original shell, viewport and bottom panel nodes');
        assert.deepEqual(filled.rects,waiting.rects,'shared frame does not jump on first publication');
        // #1226 owner ruling: a published rig with no ask shows the no-ask line (Send comments); #1242: parts too.
        assert.equal(filled.prompt,catalog["We're looking at the work together. Leave your thoughts as comments."],'no fabricated ask between publication and the actual pending subject');
        assert.equal(filled.sendComments,true,'a published source with no ask offers Send comments');
        assert.ok([publication.label,catalog[stage==='parts'?'Parts ready. Source files remain unchanged.':'Saves locally. The producer receives no feedback.']].includes(filled.message));
        assert.equal(filled.layoutState,catalog['Side by side']);
        assert.equal(filled.partStatus,stage==='parts'?(lang==='en'?'2 parts':'파츠 2개'):(lang==='en'?'1 declared slots · 1 results':'선언된 슬롯 1개 · 결과 1개'));
        cases.push({label:'published-without-ask',filled});
        await writeFile(join(out,'published-without-ask.png'),await page.screenshot());
      } catch (error) {
        latency.failedAt = performance.now();
        latency.failureElapsedFromStartMs = Number(latency.failedAt) - publishStartedAt;
        latency.failureElapsedFromReturnMs = Number(latency.failedAt) - publicationReturnedAt;
        latency.originalFailure = String(error);
        await save('RED', error);
        if (observeWaitExpiry) {
          phase = 'diagnostic-original-stream-wait-expiry';
          const recovery: Record<string, unknown> = {limitMs: 40_000, limitOrigin: 'publishStartedAt', recovered: false, originalRequestId: initialStream.requestId};
          latency.recovery = recovery;
          try {
            while (performance.now() < publishStartedAt + 40_000) {
              const mounted = await page!.evaluate<boolean>(ready);
              if (mounted) {
                recovery.recovered = true;
                recovery.mountedAt = performance.now();
                recovery.mountLatencyUpperBoundMs = Number(recovery.mountedAt) - publishStartedAt;
                recovery.mountLatencyLowerBoundMs = Number(recovery.mountedAt) - publicationReturnedAt;
                break;
              }
              await Bun.sleep(25);
            }
            recovery.finishedAt = performance.now();
            recovery.streamCount = streams.length;
            recovery.originalStream = {...initialStream};
            recovery.sameDocument = await page!.evaluate('window.__review900Document') === marker;
            recovery.sameLoader = documents.at(-1)?.loaderId === initialDocument.loaderId;
            recovery.publicationRequests = requests.filter(request => request.path.startsWith(new URL(fixture.locator).pathname + '/publications/'));
          } catch (observationError) {recovery.observationError = String(observationError);}
          await save('RED', error);
        }
        throw error; // Eventual recovery never changes the original five-second RED.
      }
      assert.ok(initialStream.bytes > 0, 'actual data arrived on the already-open response');
    }
    assert.ok(publication && frozen);
    if(timing==='first-publication'){
      await screen('just-published',publication);
      const subject=stage==='parts'?{kind:'parts-verdict',draftId:'synthetic-parts'} as const:{kind:'review-verdict',stage:'rig-review'} as const;
      assert.deepEqual(await fixture.requestRemovedAsk(publication,subject),
        {code:'JOB_REQUEST_INVALID', message:'Unknown job verb: ask'});
      await screen('after-refused-verdict-ask',publication);
      await page.evaluate(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);
      const pendingFrame=await page.evaluate<{sameNodes:boolean;rects:unknown[];originalRects:unknown[];prompt:string}>(`(()=>({
        sameNodes:window.__review904Frame.every(({selector,node})=>document.querySelector(selector)===node),
        rects:window.__review904GeometryNodes.map(({node})=>{const {x,y,width,height}=node.getBoundingClientRect();return {x,y,width,height};}),
        originalRects:window.__review904Rects,prompt:document.querySelector('#workspace-ask-headline').textContent
      }))()`);
      cases.push({label:'frame-after-refused-verdict-ask',pendingFrame});await save('RUNNING');
      assert.equal(pendingFrame.sameNodes,true,'refused verdict ask keeps the original shared nodes');
      assert.deepEqual(pendingFrame.rects,pendingFrame.originalRects,'refused verdict ask does not move or resize the original frame');
      await writeFile(join(out,'frame-after-refused-verdict-ask.png'),await page.screenshot());
    }
    await screen('opened-screen', publication);
    if(timing==='already-published')await unchangedPublishedHeight(page,out);
    assert.equal(await page.evaluate('window.__review900Document'), marker, 'publication mounted in the same document');
    assert.equal(documents.at(-1)?.loaderId, initialDocument.loaderId, 'no navigation to mount');
    assert.equal(loadEvents, initialLoads, 'no reload to mount');
    assert.equal(streams.length, 1, 'no stream reconnect to mount');
    assert.equal(initialStream.status, 200, 'original stream response succeeded');
    assert.equal(initialStream.ended, false, 'original stream remains open');
    const publicationPath = new URL(fixture.locator).pathname + '/publications/' + publication.publicationId;
    assert.ok(requests.some(request => request.method === 'GET' && request.path === publicationPath), 'real readPublication request');
    assert.ok(responses.some(response => response.path === publicationPath && response.status === 200), 'readPublication succeeded');
    const beforeReload = {loadEvents, loaderId: documents.at(-1)?.loaderId};
    await command('Page.reload', {ignoreCache: false});
    await wait('actual-reload-new-document', async () => loadEvents > beforeReload.loadEvents &&
      await page!.evaluate<boolean>(`!Object.hasOwn(window,'__review900Document') && (${ready})`));
    assert.notEqual(documents.at(-1)?.loaderId, beforeReload.loaderId, 'actual Reload replaces loader');
    await screen('reloaded-screen', publication);
    const next = await fixture.next();
    assert.equal(next.events.filter(event => event.type === 'published').length, 1, 'exactly one actual publication');
    assert.equal(next.events.filter(event => event.type === 'act').length, 0, 'open/mount/reload never submits');
    assert.deepEqual(fixture.host.session.status().pending, [], 'no verdict ask was admitted');
    assert.deepEqual(await jobInputHashes(fixture.input.root), frozen, 'inspection leaves producer inputs unchanged');
    assert.deepEqual(exceptions, [], 'no runtime exceptions');
    await save('PASS');
    return {language: lang, timing,stage, status: 'PASS'};
  } catch (error) {
    await save('RED', error);
    if (page) {
      await writeFile(join(out, 'failure.png'), await page.screenshot()).catch(() => {});
      await writeFile(join(out, 'failure-state.json'), await page.evaluate<string>(`JSON.stringify({
        language:document.documentElement.lang,ready:document.body.dataset.ready,text:document.body.innerText,
        app:document.querySelector('#app')?.innerHTML,marker:window.__review900Document})`)).catch(() => {});
    }
    return {language: lang, timing,stage, status: 'RED', error: String(error)};
  } finally {
    await page?.close();
    await fixture.close();
    await rm(profile, {recursive: true, force: true});
  }
}
