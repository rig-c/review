import assert from 'node:assert/strict';
import {rm, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {PNG} from 'pngjs';
import {launchCdpSession, type InputCdpSession} from '../parts-explorer-browser.ts';
import {jobInputHashes} from './job-api-fixture.ts';
import {createOpenWorkspaceProcessManager} from './open-workspace-process.ts';
import {ownerTargetFunction, type OwnerProbe} from './workspace-owner-probes.ts';

export const OWNER_TABS = '#app .owner-tabs [role=tab][data-target-key]';
const OWNER_SELECTED = OWNER_TABS + '[aria-selected=true]';
export const OWNER_MODES = '#app > header .mode-switch';
export const NO_RETIRED_CHROME = "!document.querySelector('.owner-list, .owner-stage>iframe, iframe[data-stage-embed=owner]')";
export const OWNER_ENTRIES = `[...document.querySelectorAll('${OWNER_TABS}')]`;
export const countTabs = (count: number) => `document.querySelectorAll('${OWNER_TABS}').length===${count}`;
const tabAt = (index: number) => `document.querySelectorAll('${OWNER_TABS}')[${index}]`;
export const selectedAt = (index: number) => `${tabAt(index)}?.getAttribute('aria-selected')==='true'`;

type TargetEntry = {key: string; entry: string; contentHash: string; title: string; animation: string | null};
export type TargetList = {incarnation: string; targets: TargetEntry[]};
export type InputHashes = Awaited<ReturnType<typeof jobInputHashes>>;

export interface HarnessOptions {
  language: 'en' | 'ko';
  localized: (key: string) => string;
  output: string;
  root: string;
  inputs: string[];
  foreground: boolean;
}

export function createOpenWorkspaceHarness(options: HarnessOptions) {
  const {language, localized, output, root, inputs, foreground} = options;
  const observations: Record<string, unknown> = {};
  const events: unknown[] = [];
  const ownerSockets: string[] = [];
  const defaultContexts = new Map<string, number>();
  const departureDialogs: {type: string; pathname: string; accepted: boolean}[] = [];
  const cdp: {send?: (method: string, params?: Record<string, unknown>) => Promise<unknown>} = {};

  let page: InputCdpSession | undefined;
  let mainFrameId = '';
  let expectedDeparture: {origin: string; paths: string[]} | undefined;

  async function record(name: string, value: unknown) {
    observations[name] = value;
    await writeFile(join(output, 'observations.json'), JSON.stringify(observations, null, 2));
    console.log('owner-workspace ' + language.toUpperCase() + ' ' + name);
  }

  const processes = createOpenWorkspaceProcessManager({root, output, inputs, foreground, record});

  const requirePage = (): InputCdpSession => {
    assert.ok(page, 'CDP browser session is attached');
    return page;
  };

  function navigationURL(): string {
    const url = new URL(processes.ownerURL);
    url.searchParams.set('lang', language);
    return url.href;
  }

  async function inventory(): Promise<TargetList> {
    const url = new URL(processes.ownerURL);
    const response = await fetch(new URL('/workspace/api/targets', url), {
      headers: {'X-Review-Capability': url.hash.slice(5)},
      signal: AbortSignal.timeout(5000),
    });
    assert.equal(response.status, 200);
    return await response.json() as TargetList;
  }

  async function targetInfo(index: number) {
    const entry = (await inventory()).targets[index];
    assert.ok(entry, 'registered target ' + index);
    return {entry, url: new URL(entry.entry, processes.ownerURL)};
  }

  async function waitTelemetry(name: string) {
    const telemetry = await requirePage().evaluate(`(()=>{
      const publicURL=value=>{
        const url=new URL(value);url.hash='';
        for(const key of [...url.searchParams.keys()])if(/cap|token|secret/i.test(key))url.searchParams.delete(key);
        return url.href;
      };
      const inspect=(targetDocument,targetWindow)=>{
        const traceText=targetDocument.querySelector('#trace')?.textContent??'';
        let trace=null;try{trace=JSON.parse(traceText);}catch{}
        return {url:publicURL(targetWindow.location.href),locale:targetDocument.documentElement.lang,
          badges:[...targetDocument.querySelectorAll('#renderer-state,#a-renderer,#b-renderer')].map(node=>({id:node.id,text:node.textContent})),
          trace,canvasRects:[...targetDocument.querySelectorAll('#rig-root canvas,#a-root canvas,#b-root canvas,#pv-canvas')].map(canvas=>{
            const box=canvas.getBoundingClientRect();return {parent:canvas.parentElement?.id,width:canvas.width,height:canvas.height,
              rect:{x:box.x,y:box.y,width:box.width,height:box.height}};
          })};
      };
      return {owner:inspect(document,window),selected:document.querySelector('${OWNER_SELECTED}')?.dataset.targetKey,
        tabs:[...document.querySelectorAll('${OWNER_TABS}')].map(tab=>tab.dataset.targetKey),
        comment:document.querySelector('#stage-comment')?.getAttribute('aria-pressed'),
        commentRefusal:document.querySelector('#stage-comment-refusal')?.textContent,
        inspectionNotice:document.querySelector('#review-message')?.textContent,
        commentPointer:window.__ownerCommentEvents};
    })()`);
    await record('wait-telemetry-' + name, telemetry);
  }

  async function wait(
    check: string | (() => Promise<unknown>),
    name: string,
    waitOptions?: {timeoutMs?: number; intervalMs?: number},
  ) {
    const timeoutMs = waitOptions?.timeoutMs ?? 20_000;
    const intervalMs = waitOptions?.intervalMs ?? 50;
    const deadline = Date.now() + timeoutMs;
    try {
      while (Date.now() < deadline) {
        if (await (typeof check === 'string' ? requirePage().evaluate<boolean>(check) : check())) return;
        await Bun.sleep(intervalMs);
      }
      throw new Error('OWNER_BROWSER_WAIT ' + name);
    } catch (error) {
      await waitTelemetry(name).catch(() => record('wait-telemetry-' + name, {unavailable: true}));
      throw error;
    }
  }

  async function waitForControl<T>(
    name: string,
    read: () => Promise<T>,
    predicate: (state: T) => boolean,
  ): Promise<T> {
    let latest: T | undefined;
    await wait(async () => {
      latest = await read();
      return predicate(latest);
    }, name, {intervalMs: 250});
    return latest!;
  }

  async function ownerProbe<T>(index: number, probe: OwnerProbe, ...values: string[]): Promise<T | undefined> {
    const executionContextId = defaultContexts.get(mainFrameId);
    assert.ok(cdp.send && executionContextId !== undefined, 'CDP main-world context is available');
    const response = await cdp.send('Runtime.callFunctionOn', {
      executionContextId,
      functionDeclaration: ownerTargetFunction,
      awaitPromise: true,
      returnByValue: true,
      arguments: [OWNER_TABS, index, probe, ...values].map(value => ({value})),
    }) as {result?: {value?: T}; exceptionDetails?: {exception?: {description?: string}; text?: string}};
    if (response.exceptionDetails) {
      const {exception, text} = response.exceptionDetails;
      throw new Error('Browser owner probe error: ' + (exception?.description || text || probe));
    }
    return response.result?.value;
  }

  async function waitOnTarget(index: number, name: string, probe: OwnerProbe, ...values: string[]) {
    await wait(() => ownerProbe(index, probe, ...values), name);
  }

  async function inside<T>(index: number, expression: string): Promise<T> {
    assert.ok(await requirePage().evaluate(selectedAt(index)), 'requested target is active: ' + index);
    return requirePage().evaluate<T>(expression);
  }

  async function waitAndClick(selector: string, label: string, guardExpression = 'true') {
    const target = JSON.stringify(selector);
    await wait(
      `(()=>{
        if(!(${guardExpression}))return false;
        const app=document.querySelector('#app');
        if(app?.hasAttribute('inert'))return false;
        const node=document.querySelector(${target});
        return !!node&&!node.disabled&&node.getAttribute('aria-disabled')!=='true'&&
          node.getClientRects().length>0&&!node.closest('[inert]');
      })()`,
      label,
    );
    await requirePage().evaluate(
      `(()=>{
        if(!(${guardExpression}))throw new Error('OWNER_CLICK_GUARD '+${JSON.stringify(label)});
        const node=document.querySelector(${target});
        if(!node||node.disabled||node.getAttribute('aria-disabled')==='true'||node.closest('[inert]'))
          throw new Error('OWNER_CLICK_UNREADY '+${JSON.stringify(label)});
        node.click();
      })()`,
    );
  }

  async function clickInside(index: number, selector: string) {
    assert.ok(await requirePage().evaluate(selectedAt(index)), 'requested target is active: ' + index);
    await waitAndClick(selector, `click ${selector} on target ${index}`, selectedAt(index));
  }

  async function clickOwner(selector: string, label = `click ${selector}`) {
    await waitAndClick(selector, label);
  }

  async function choose(row: number) {
    const activePage = requirePage();
    await wait(`(()=>{
      const app=document.querySelector('#app');
      if(app?.hasAttribute('inert'))return false;
      const tab=${tabAt(row)};
      if(!tab||tab.disabled||tab.closest('[inert]')||tab.getClientRects().length===0)return false;
      tab.scrollIntoView({block:'nearest',inline:'nearest'});
      const box=tab.getBoundingClientRect();
      const x=box.left+box.width/2,y=box.top+box.height/2;
      return tab.contains(document.elementFromPoint(x,y));
    })()`, 'target tab reachable ' + row);
    const point = await activePage.evaluate<{x: number; y: number}>(`(()=>{
      const tab=${tabAt(row)};
      tab.scrollIntoView({block:'nearest',inline:'nearest'});
      const box=tab.getBoundingClientRect();
      const x=box.left+box.width/2,y=box.top+box.height/2;
      if(!tab.contains(document.elementFromPoint(x,y)))throw Error('Target tab is not pointer reachable');
      return {x,y};
    })()`);
    await activePage.mouse('mouseMoved', point.x, point.y);
    await activePage.mouse('mousePressed', point.x, point.y);
    await activePage.mouse('mouseReleased', point.x, point.y);
    await wait(selectedAt(row), 'target selection ' + row);
    await wait(`document.querySelector('#app[data-ready=true]:not([inert])')!==null`, 'target ready ' + row);
    assert.ok(await activePage.evaluate(NO_RETIRED_CHROME), 'the owner has no frame or target list');
    const duplicate = await activePage.evaluate<string[]>(`(()=>{
      const seen=new Set(),duplicates=[];
      for(const {id} of document.querySelectorAll('[id]')){if(seen.has(id))duplicates.push(id);else seen.add(id);}
      return duplicates;
    })()`);
    assert.deepEqual(duplicate, [], 'the active UI has unique connected IDs');
  }

  async function ready(index: number, animation: string) {
    await waitOnTarget(index, 'render ' + index, 'rigReady', animation, language, localized('@rig-c/play · Actual rig'));
  }

  /** Measure the contribution of the active source canvas to the composed page. */
  async function capturePaint(index: number, canvasSelector = '#rig-root canvas', evidenceName = 'target-' + (index + 1)) {
    const activePage = requirePage();
    const evaluateCanvas = <T>(expression: string) => inside<T>(index, expression);
    await evaluateCanvas(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);
    const rectangle = await evaluateCanvas<{x: number; y: number; width: number; height: number}>(`(()=>{
      const canvas=document.querySelector(${JSON.stringify(canvasSelector)});
      const rect=canvas.getBoundingClientRect(),pane=canvas.closest('.viewport').getBoundingClientRect();
      const left=Math.ceil(Math.max(0,pane.left,rect.left));
      const top=Math.ceil(Math.max(0,pane.top,rect.top));
      const right=Math.floor(Math.min(innerWidth,pane.right,rect.right));
      const bottom=Math.floor(Math.min(innerHeight,pane.bottom,rect.bottom));
      return {x:left,y:top,width:right-left,height:bottom-top};
    })()`);
    assert.ok(rectangle.width > 0 && rectangle.height > 0, 'actual canvas intersects the inspection viewport');
    const shownBytes = await activePage.screenshot(rectangle);
    const shown = PNG.sync.read(shownBytes);
    const previous = await evaluateCanvas<string>(`(()=>{const canvas=document.querySelector(${JSON.stringify(canvasSelector)});const previous=canvas.style.visibility;canvas.style.visibility='hidden';return previous;})()`);
    let hiddenBytes: Buffer;
    try {
      await evaluateCanvas(`new Promise(resolve=>window.requestAnimationFrame(()=>window.requestAnimationFrame(resolve)))`);
      hiddenBytes = await activePage.screenshot(rectangle);
    } finally {
      await evaluateCanvas(`document.querySelector(${JSON.stringify(canvasSelector)}).style.visibility=${JSON.stringify(previous)}`);
      await evaluateCanvas(`new Promise(resolve=>window.requestAnimationFrame(()=>window.requestAnimationFrame(resolve)))`);
    }
    const hidden = PNG.sync.read(hiddenBytes);
    assert.equal(hidden.width, shown.width);
    assert.equal(hidden.height, shown.height);
    let changedPixels = 0;
    for (let offset = 0; offset < shown.data.length; offset += 4) {
      if (!shown.data.subarray(offset, offset + 4).equals(hidden.data.subarray(offset, offset + 4))) changedPixels++;
    }
    await writeFile(join(output, evidenceName + '-shown.png'), shownBytes);
    await writeFile(join(output, evidenceName + '-hidden.png'), hiddenBytes);
    assert.ok(changedPixels > 0, 'actual Play canvas contributes visible pixels');
    return {rectangle, changedPixels, width: shown.width, height: shown.height};
  }

  async function attachSession(browserArgs: string[]) {
    page = await launchCdpSession(join(root, 'browser'), {
      sendDeadlineMs: 20_000,
      browserArgs,
      onEvent(event, send) {
        if (event.method === 'Runtime.executionContextCreated' && event.sessionId) {
          cdp.send = send;
          const context = event.params?.context as {id?: number; auxData?: {isDefault?: boolean; frameId?: string}} | undefined;
          if (context?.auxData?.isDefault && context.auxData.frameId && context.id !== undefined) {
            defaultContexts.set(context.auxData.frameId, context.id);
          }
        }
        if (event.method === 'Runtime.executionContextDestroyed') {
          const destroyedId = event.params?.executionContextId;
          if (typeof destroyedId === 'number') {
            for (const [frameId, id] of defaultContexts) {
              if (id === destroyedId) defaultContexts.delete(frameId);
            }
          }
        }
        if (event.method === 'Runtime.executionContextsCleared') defaultContexts.clear();
        if (event.method === 'Page.frameNavigated') {
          const frame = event.params?.frame as {id?: string; parentId?: string} | undefined;
          if (frame?.id && !frame.parentId) mainFrameId = frame.id;
        }
        if (event.method === 'Network.webSocketCreated' && typeof event.params?.url === 'string') {
          ownerSockets.push(new URL(event.params.url).pathname);
        }
        // Same CDP departure handling as job-checkpoint-evidence-browser: only a planned departure may accept dirty-form beforeunload.
        if (event.method === 'Page.javascriptDialogOpening') {
          const u = new URL(String(event.params?.url));
          assert.equal(event.params?.type, 'beforeunload', 'unexpected dialog type');
          assert.ok(expectedDeparture && u.origin === expectedDeparture.origin && expectedDeparture.paths.includes(u.pathname),
            'dialog belongs to planned owner departure');
          departureDialogs.push({type: 'beforeunload', pathname: u.pathname, accepted: true});
          console.log('OWNER_DEPARTURE_CONFIRM ' + u.pathname);
          return send('Page.handleJavaScriptDialog', {accept: true}).then(() => {});
        }
        if (event.method === 'Runtime.exceptionThrown') events.push(event);
      },
    });
    assert.ok(cdp.send, 'CDP session supports observing live sockets');
    await cdp.send('Network.enable');
    await page.setViewport(1600, 1000);
    await page.goto(navigationURL(), language);
    return page;
  }

  async function navigateWithDeparture(url: string): Promise<string | undefined> {
    const activePage = requirePage();
    let loaderId: string | undefined;
    expectedDeparture = await activePage.evaluate(`({origin:location.origin,paths:[location.pathname]})`);
    try {
      await activePage.goto(url, language, navigation => {loaderId = navigation.loaderId;});
    } finally {
      expectedDeparture = undefined;
    }
    return loaderId;
  }

  async function captureFailureScreenshot() {
    if (!page) return;
    await writeFile(join(output, 'failure-' + language + '.png'), await page.screenshot()).catch(() => {});
  }

  async function teardown(before: InputHashes[] | undefined, primaryError: unknown) {
    const teardownErrors: unknown[] = [];
    const runStep = async (step: () => Promise<void>) => {
      try {
        await step();
      } catch (error) {
        teardownErrors.push(error);
      }
    };
    await runStep(async () => {
      await writeFile(join(output, 'browser-exceptions.json'), JSON.stringify(events, null, 2));
    });
    if (before) {
      await runStep(async () => {
        const unchanged = JSON.stringify(await Promise.all(inputs.map(jobInputHashes))) === JSON.stringify(before);
        await record('final-input-immutability', {unchanged});
      });
    }
    await runStep(async () => {
      await page?.close();
    });
    await processes.cleanup(runStep);
    await runStep(async () => {
      await rm(root, {recursive: true, force: true});
    });
    if (teardownErrors.length > 0) {
      if (primaryError !== undefined) {
        for (const error of teardownErrors) console.error('owner-workspace teardown error:', error);
      } else {
        throw teardownErrors[0];
      }
    }
  }

  return {
    get page() { return requirePage(); },
    get ownerURL() { return processes.ownerURL; },
    setOwnerURL: processes.setOwnerURL,
    events,
    ownerSockets,
    departureDialogs,
    navigationURL,
    allocatePort: processes.allocatePort,
    resetWorkspace: processes.resetWorkspace,
    record,
    inventory,
    targetInfo,
    wait,
    waitForControl,
    ownerProbe,
    waitOnTarget,
    inside,
    clickInside,
    clickOwner,
    cli: processes.cli,
    foregroundInventory: processes.foregroundInventory,
    open: processes.open,
    choose,
    ready,
    capturePaint,
    attachSession,
    navigateWithDeparture,
    stopOwner: processes.stopOwner,
    captureFailureScreenshot,
    teardown,
  };
}

export type OwnerBrowserHarness = ReturnType<typeof createOpenWorkspaceHarness>;
