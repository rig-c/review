/** #511 ordinary Nova sample. Only synthetic strip-probe copies and normal source CLI launch. */
import assert from 'node:assert/strict';
import {createHash, createHmac} from 'node:crypto';
import {PNG} from 'pngjs';
import {enCatalog} from '../web/catalog-en.ts';
import {koCatalog} from '../web/catalog-ko.ts';
import {cp, mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {launchCdpSession, type InputCdpSession} from './parts-explorer-browser.ts';
import {jobInputHashes} from './helpers/job-api-fixture.ts';
import {focusCompareSide, PROBE_MP4_BASE64} from './compare-mode-browser.ts';
import {parseWorkspaceRecord, readPrivate} from '../src/open-workspace-state.ts';
import {WORKSPACE_TARGET_DOMAIN} from '../src/open-workspace-contract.ts';
import type {ControlInspection, ControlReceipt} from '../src/control.ts';
import {entryHtml} from '../src/build.ts';
import type {CompareBinding, CompareResponse} from '../src/compare.ts';

const foreground = Bun.argv.includes('--foreground');
const singleEntry = Bun.argv.includes('--single-entry');
const foregroundDrains: Promise<{output: string; error?: unknown}>[] = [];
let foregroundOwner: Bun.Subprocess<'ignore', 'pipe', 'pipe'> | undefined;
const languageArg = Bun.argv[Bun.argv.indexOf('--lang') + 1];
assert.ok(languageArg === 'en' || languageArg === 'ko');
const language: 'en' | 'ko' = languageArg;
const catalog = language === 'ko' ? koCatalog : enCatalog;
const localized = (key: string) => catalog[key] ?? key;
const output = Bun.argv[Bun.argv.indexOf('--out') + 1] || 'evidence/open-workspace-' + language;
function navigationURL() {
  const url = new URL(ownerURL);
  url.searchParams.set('lang', language);
  return url.href;
}
await mkdir(output, {recursive: true});
const root = await mkdtemp(join(tmpdir(), 'review-owner-browser-'));
const inputs: string[] = [], children: Bun.Subprocess[] = [];
const observations: Record<string, unknown> = {};
let page: InputCdpSession | undefined, stateDir = join(root, 'state'), ownerURL = '';
const cdp: {send?: (method:string,params?:Record<string,unknown>)=>Promise<unknown>} = {};
const defaultContexts = new Map<string, number>();
let mainFrameId = '';
let port = 0;
const tabs = '#app .owner-tabs [role=tab][data-target-key]';
const selected = tabs + '[aria-selected=true]';
const ownerModes = '#app > header .mode-switch';
const noRetiredChrome = "!document.querySelector('.owner-list, .owner-stage>iframe, iframe[data-stage-embed=owner]')";
const entries = `[...document.querySelectorAll('${tabs}')]`;
const countTabs = (count: number) => `document.querySelectorAll('${tabs}').length===${count}`;
const tabAt = (index: number) => `document.querySelectorAll('${tabs}')[${index}]`;
const selectedAt = (index: number) => `${tabAt(index)}?.getAttribute('aria-selected')==='true'`;
type TargetEntry = {key: string; entry: string; contentHash: string; title: string; animation: string | null};
async function inventory() {
  const url = new URL(ownerURL);
  const response = await fetch(new URL('/workspace/api/targets', url), {
    headers: {'X-Review-Capability': url.hash.slice(5)}, signal: AbortSignal.timeout(5000),
  });
  assert.equal(response.status, 200);
  return await response.json() as {incarnation: string; targets: TargetEntry[]};
}
async function targetInfo(index: number) {
  const entry = (await inventory()).targets[index];
  assert.ok(entry, 'registered target ' + index);
  return {entry, url: new URL(entry.entry, ownerURL)};
}
const events: unknown[] = [];
let expectedDeparture:{origin:string;paths:string[]}|undefined;
const departureDialogs:{type:string;pathname:string;accepted:boolean}[]=[];
async function record(name: string, value: unknown) {
  observations[name] = value;
  await writeFile(join(output, 'observations.json'), JSON.stringify(observations, null, 2));
  console.log('owner-workspace ' + language.toUpperCase() + ' ' + name);
}
async function waitTelemetry(name: string) {
  const telemetry = await page!.evaluate(`(()=>{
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
    return {owner:inspect(document,window),selected:document.querySelector('${selected}')?.dataset.targetKey,
      tabs:[...document.querySelectorAll('${tabs}')].map(tab=>tab.dataset.targetKey),
      comment:document.querySelector('#stage-comment')?.getAttribute('aria-pressed'),
      commentRefusal:document.querySelector('#stage-comment-refusal')?.textContent,
      inspectionNotice:document.querySelector('#review-message')?.textContent,
      commentPointer:window.__ownerCommentEvents};
  })()`);
  await record('wait-telemetry-' + name, telemetry);
}
async function wait(check: string | (() => Promise<unknown>), name: string) {
  const deadline = Date.now() + 20000;
  try {
    while (Date.now() < deadline) {
      if (await (typeof check === 'string' ? page!.evaluate<boolean>(check) : check())) return;
      await Bun.sleep(50);
    }
    throw new Error('OWNER_BROWSER_WAIT ' + name);
  } catch (error) {
    await waitTelemetry(name).catch(() => record('wait-telemetry-' + name, {unavailable: true}));
    throw error;
  }
}

// Fixed owner-test operations; CDP passes all variable inputs by value, never as source.
const ownerTargetFunction = `async function (tabs,index,probe,first,second,third) {
  if (document.querySelectorAll(tabs)[index]?.getAttribute('aria-selected')!=='true') return;
  switch (probe) {
    case 'rigReady': {
      const animation=document.querySelector('#animation-select'), canvas=document.querySelector('#rig-root canvas');
      return !!animation && animation.value===first && document.documentElement.lang===second &&
        !!canvas && canvas.width>0 && canvas.height>0 && document.querySelector('#player-state')?.textContent===third;
    }
    case 'commentArmed':
      return document.querySelector('#rig-viewport').classList.contains('stage-comment-mode') &&
        document.querySelector('#workspace-communication').getClientRects().length>0;
    case 'commentComposer': return !!document.querySelector('.stage-comment-composer input');
    case 'commentSaved':
      return !document.querySelector('.stage-comment-composer') &&
        [...document.querySelectorAll('.stage-comment-summary')].some(node=>node.textContent.includes('Synthetic saved comment'));
    case 'rigPlaying': return document.querySelector('#play').getAttribute('aria-label')===first;
    case 'pairReady': {
      if(document.documentElement.lang!==first)return false;
      try{
        const video=document.querySelector('#reference-video'),trace=JSON.parse(document.querySelector('#trace').textContent);
        return video.readyState>=2 && video.videoWidth>0 && video.videoHeight>0 && !video.seeking &&
          trace.presentation.status==='drawn' && !!trace.presentation.lastDrawn &&
          ['a','b'].every(side=>trace.renderers[side].phase==='drawn' &&
            !!document.querySelector('#'+side+'-root canvas'));
      }catch{return false;}
    }
    case 'pairMode':
      if (!(document.querySelector('#stage-layout').dataset.workspaceMode===second &&
        document.querySelector('header .mode-switch [data-mode="'+first+'"]').getAttribute('aria-pressed')==='true' &&
        document.querySelector('#app > header .mode-switch [data-mode="'+first+'"]:enabled')?.getAttribute('aria-pressed')==='true')) return false;
      if (third===undefined) return true;
      // Animate checks the mode and the retained side in the same guarded call.
      return pairSideIs(third);
    case 'pairSide': return pairSideIs(first);
    case 'buildBLabel': {
      const trace=JSON.parse(document.querySelector('#trace').textContent);
      const seconds=trace.presentation?.inspection?.b;
      const frame=trace.reviewFrames?.b ?? trace.rawFloorFrames?.b ?? '—';
      return {
        actual:document.querySelector('#b-label').innerText,
        expected:Number.isFinite(seconds) ? first+' · F'+frame+' · '+seconds.toFixed(3)+' s' : null,
      };
    }
    case 'pairPlaying': return !document.querySelector('#reference-video').paused;
    case 'rigMetadata': {
      const response=await fetch(first);
      if(!response.ok)throw Error('Bound rig metadata HTTP '+response.status);
      const source=await response.json();
      return {animation:document.querySelector('#animation-select').value,renderer:document.querySelector('#renderer-state').textContent,
        canvasCount:document.querySelectorAll('#rig-root canvas').length,sourceHash:source.sourceHash,rigHash:source.reviewedSource.rig.sha256};
    }
    case 'pairMetadata': {
      const response=await fetch(first);
      if(!response.ok)throw Error('Bound Compare metadata HTTP '+response.status);
      return response.json();
    }
  }
  function pairSideIs(side) {
    return document.querySelector('#stage-layout').dataset.editSide===side &&
      window.rigReviewEditor.pickedSide()===side &&
      ['reference','a','b'].every(target=>document.querySelector('#'+target+'-pane').getClientRects().length>0);
  }
}`;
type OwnerProbe = 'rigReady' | 'commentArmed' | 'commentComposer' | 'commentSaved' | 'rigPlaying' |
  'pairReady' | 'pairMode' | 'pairSide' | 'buildBLabel' | 'pairPlaying' | 'rigMetadata' | 'pairMetadata';
async function ownerProbe<T>(index: number, probe: OwnerProbe, ...values: string[]): Promise<T | undefined> {
  const executionContextId = defaultContexts.get(mainFrameId);
  assert.ok(cdp.send && executionContextId !== undefined, 'CDP main-world context is available');
  const response = await cdp.send('Runtime.callFunctionOn', {
    executionContextId, functionDeclaration:ownerTargetFunction, awaitPromise:true, returnByValue:true,
    arguments:[tabs,index,probe,...values].map(value=>({value})),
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
  assert.ok(await page!.evaluate(selectedAt(index)), 'requested target is active: ' + index);
  return page!.evaluate<T>(expression);
}
async function clickInside(index: number, selector: string) {
  await inside(index, `document.querySelector(${JSON.stringify(selector)}).click()`);
}
async function cli(args: string[], expected = 0) {
  const child = Bun.spawn([process.execPath, 'src/entry.ts', ...args], {stdout: 'pipe', stderr: 'pipe',
    env: {...process.env, RIG_REVIEW_STATE_DIR: stateDir, RIG_REVIEW_FRONT_PORT: String(port)}});
  children.push(child);
  const timeout = setTimeout(() => {child.kill('SIGTERM');}, 15000);
  try {
    const [exit, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
    const publicStdout = args[0] === 'control' && stdout
      ? JSON.stringify(JSON.parse(stdout), (key, value) => key === 'pageToken' ? undefined : value) : stdout;
    await writeFile(join(output, 'cli-' + children.length + '.json'), JSON.stringify({args, exit, stdout:publicStdout, stderr}));
    if (expected === 0) assert.equal(exit, 0, 'normal CLI exit');
    else assert.notEqual(exit, 0, 'declared negative CLI exit');
    return {stdout, stderr, exit};
  } finally {clearTimeout(timeout);}
}
async function startForeground(args: string[]) {
  const child = Bun.spawn([process.execPath, 'src/entry.ts', ...args], {stdout: 'pipe', stderr: 'pipe',
    env: {...process.env, RIG_REVIEW_STATE_DIR: stateDir, RIG_REVIEW_FRONT_PORT: String(port)}});
  children.push(child); foregroundOwner = child;
  const reader = child.stdout.getReader(), decoder = new TextDecoder();
  let stdout = '';
  const stderr = new Response(child.stderr).text().then(text => ({text, error: undefined as unknown}), error => ({text: '', error}));
  const timer = setTimeout(() => child.kill('SIGTERM'), 15000);
  try {
    while (!/Review ready: (\S+)/.test(stdout)) {
      const {value, done} = await reader.read();
      if (done) throw new Error('FOREGROUND_START: ' + (await stderr).text);
      stdout += decoder.decode(value, {stream: true});
    }
    const url = new URL(/Review ready: (\S+)/.exec(stdout)![1]!);
    const drained = (async () => {
      try {
        while (true) {
          const {value, done} = await reader.read();
          if (done) break;
          stdout += decoder.decode(value, {stream: true});
        }
        stdout += decoder.decode();
        const errors = await stderr;
        await writeFile(join(output, 'foreground-cli.json'), JSON.stringify({args, stdout, stderr: errors.text, exit: await child.exited}));
        return {output: stdout, error: errors.error};
      } catch (error) {return {output: stdout, error};}
      finally {reader.releaseLock();}
    })();
    foregroundDrains.push(drained);
    return url;
  } finally {clearTimeout(timer);}
}
async function foregroundInventory() {
  const value = await readPrivate(join(stateDir, 'owner-workspace/host.json'));
  assert.ok(value);
  const host = parseWorkspaceRecord(value);
  assert.equal(host.pid, foregroundOwner!.pid);
  assert.equal(foregroundOwner!.exitCode, null);
  const processes = Bun.spawnSync(['ps', '-axo', 'pid,ppid,command']);
  assert.equal(processes.exitCode, 0);
  const residents = processes.stdout.toString().split('\n').filter(line => line.includes(root) && /src\/(?:entry|open-workspace-worker)\.ts/.test(line));
  assert.equal(residents.length, 1);
  const sockets = Bun.spawnSync(['lsof', '-nP', '-a', '-p', String(host.pid), '-iTCP', '-sTCP:LISTEN', '-F', 'pn']);
  assert.equal(sockets.exitCode, 0);
  const listeners = sockets.stdout.toString().split('\n').filter(line => line.startsWith('n'));
  assert.deepEqual(listeners, ['n127.0.0.1:' + port]);
  return {creatorPid: host.pid, residentBackendProcesses: residents.length, listeners: 1};
}
async function open(indices: number[]) {
  const args = ['open', ...indices.map(index => inputs[index]!), '--animation', 'inspect', '--view-only', '--control'];
  for (const [position, index] of indices.entries()) args.push('--animation-for', String(position + 1), 'synthetic-animation-' + (index + 1));
  const url = foreground && !ownerURL && indices.length === 9
    ? await startForeground(args.slice(1))
    : new URL((await cli(args)).stdout.trim());
  assert.equal(url.pathname, '/');
  if (ownerURL) assert.equal(url.href, ownerURL);
  else ownerURL = url.href;
}
async function choose(row: number) {
  const point=await page!.evaluate<{x:number;y:number}>(`(()=>{
    const tab=${tabAt(row)};
    tab.scrollIntoView({block:'nearest',inline:'nearest'});
    const box=tab.getBoundingClientRect();
    const x=box.left+box.width/2,y=box.top+box.height/2;
    if (!tab.contains(document.elementFromPoint(x,y))) throw Error('Target tab is not pointer reachable');
    return {x,y};
  })()`);
  await page!.mouse('mouseMoved',point.x,point.y);
  await page!.mouse('mousePressed',point.x,point.y);
  await page!.mouse('mouseReleased',point.x,point.y);
  await wait(selectedAt(row), 'target selection ' + row);
  await wait(`document.querySelector('#app[data-ready=true]:not([inert])')!==null`, 'target ready ' + row);
  assert.ok(await page!.evaluate(noRetiredChrome), 'the owner has no frame or target list');
  const duplicate = await page!.evaluate<string[]>(`(()=>{
    const seen=new Set(),duplicates=[];
    for(const {id} of document.querySelectorAll('[id]')){if(seen.has(id))duplicates.push(id);else seen.add(id);}
    return duplicates;
  })()`);
  assert.deepEqual(duplicate,[],'the active UI has unique connected IDs');
}
async function ready(index: number, animation: string) {
  await waitOnTarget(index, 'render ' + index, 'rigReady', animation, language, localized('@rig-c/play · Actual rig'));
}

/** Measure the contribution of the active source canvas to the composed page. */
async function capturePaint(index: number, canvasSelector = '#rig-root canvas', evidenceName = 'target-' + (index + 1)) {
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
  const shownBytes = await page!.screenshot(rectangle);
  const shown = PNG.sync.read(shownBytes);
  const previous = await evaluateCanvas<string>(`(()=>{const canvas=document.querySelector(${JSON.stringify(canvasSelector)});const previous=canvas.style.visibility;canvas.style.visibility='hidden';return previous;})()`);
  let hiddenBytes: Buffer;
  try {
    await evaluateCanvas(`new Promise(resolve=>window.requestAnimationFrame(()=>window.requestAnimationFrame(resolve)))`);
    hiddenBytes = await page!.screenshot(rectangle);
  } finally {
    await evaluateCanvas(`document.querySelector(${JSON.stringify(canvasSelector)}).style.visibility=${JSON.stringify(previous)}`);
    await evaluateCanvas(`new Promise(resolve=>window.requestAnimationFrame(()=>window.requestAnimationFrame(resolve)))`);
  }
  const hidden = PNG.sync.read(hiddenBytes);
  assert.equal(hidden.width, shown.width); assert.equal(hidden.height, shown.height);
  let changedPixels = 0;
  for (let offset = 0; offset < shown.data.length; offset += 4) {
    if (!shown.data.subarray(offset, offset + 4).equals(hidden.data.subarray(offset, offset + 4))) changedPixels++;
  }
  await writeFile(join(output, evidenceName + '-shown.png'), shownBytes);
  await writeFile(join(output, evidenceName + '-hidden.png'), hiddenBytes);
  assert.ok(changedPixels > 0, 'actual Play canvas contributes visible pixels');
  return {rectangle, changedPixels, width: shown.width, height: shown.height};
}

// Removed embedded atlas oracle: #735 lines 8-11 / #741 replaces stage navigation.
// Existing main-viewport capturePaint assertions above retain actual source-rendered pixels.

type ControlPage = {pageId: string; revision: number; inspection: ControlInspection};
function controlArgs(index: number) {
  return ['control', inputs[index]!, '--animation', 'synthetic-animation-' + (index + 1)];
}
async function control(index: number) {
  const result = await cli(controlArgs(index));
  const state = JSON.parse(result.stdout) as {sourceHash: string; instanceKey: string; pages: ControlPage[]};
  assert.ok(state.pages.every(page => !Object.hasOwn(page,'pageToken')), 'CLI exposes only public page identity');
  return state;
}
async function controlPage(index: number) {
  const deadline = Date.now()+6000;
  do {
    const state = await control(index);
    if (state.pages.length===1 && state.pages[0]!.inspection.ready) return state.pages[0]!;
    await Bun.sleep(100);
  } while(Date.now()<deadline);
  throw new Error('Ready control page missing for target ' + index);
}
async function retainedControlRoundTrip() {
  await choose(0);
  const a = await controlPage(0);
  assert.equal(a.inspection.playing,false,'ordinary-switch fixture begins paused');
  await choose(1);
  const b = await controlPage(1);
  assert.equal(b.inspection.playing,false,'hidden-command control begins with B paused');
  await choose(0);
  const returned = await controlPage(0);
  assert.deepEqual(returned, a, 'ordinary A → B → A preserves the complete paused page and revision');
  await choose(1);
  assert.ok(await page!.evaluate(selectedAt(1)));
  assert.ok(a.inspection.capabilities.layers.bones, 'fixture exposes a safe independent layer');
  const layers = {...a.inspection.layers, bones:!a.inspection.layers.bones};
  // CLI returns an applied receipt only after the existing dispatch and page ack, including inactive polls.
  const command = await cli([...controlArgs(0),'--page',a.pageId,'--expected-revision',String(a.revision),
    '--request-id','hidden-owner-layers','--command',JSON.stringify({type:'layers',...layers})]);
  const receipt = JSON.parse(command.stdout) as ControlReceipt;
  assert.equal(receipt.status,'applied');
  assert.equal(receipt.error,undefined);
  assert.equal(receipt.pageId,a.pageId);
  assert.equal(receipt.revision,a.revision+1);
  assert.deepEqual(receipt.inspection?.layers,layers);
  assert.ok(await page!.evaluate(selectedAt(1)));
  assert.deepEqual(await controlPage(1),b,'A command leaves shown B inspection and revision unchanged');
  await choose(0);
  const after = await controlPage(0);
  assert.equal(after.pageId,a.pageId);
  assert.equal(after.revision,a.revision+1);
  assert.deepEqual(after.inspection.layers,layers);
  assert.equal(await inside(0,`document.querySelector('#layer-bones').checked`),layers.bones);
  await record('inactive-control-receipt',{pageId:a.pageId,bPageId:b.pageId,bUnchanged:true,
    ordinaryRevision:a.revision,afterRevision:after.revision,status:receipt.status,layers});
}
async function independentDirectControl() {
  const {entry,url} = await targetInfo(0);
  const owner = new URL(ownerURL);
  const grant = createHmac('sha256',owner.hash.slice(5))
    .update(WORKSPACE_TARGET_DOMAIN+'\0'+owner.searchParams.get('workspace')+'\0'+entry.key).digest('hex');
  url.hash = 'cap='+grant;
  url.searchParams.set('lang',language);
  const ownerPage = await controlPage(0);
  const direct = await launchCdpSession(join(root,'direct-target-browser'),{sendDeadlineMs:12000});
  let independentId: string | undefined;
  try {
    await direct.setViewport(1100,900);
    await direct.goto(url.href,language);
    const deadline=Date.now()+8000;
    do {
      const state=await control(0);
      if (state.pages.length===2) {
        independentId=state.pages.find(candidate=>candidate.pageId!==ownerPage.pageId&&candidate.inspection.ready)?.pageId;
        if(independentId)break;
      }
      await Bun.sleep(100);
    } while(Date.now()<deadline);
    assert.ok(independentId,'the direct target has its own public control page identity');
    assert.notEqual(independentId,ownerPage.pageId);
    assert.ok(await direct.evaluate(`document.querySelector('#rig-root canvas')?.width>0 && !document.querySelector('.owner-tabs') && !location.hash`));
    assert.ok(await page!.evaluate(selectedAt(0)));
    await direct.goto('about:blank');
  } finally {await direct.close();}
  const after = await controlPage(0);
  assert.equal(after.pageId,ownerPage.pageId,'direct close leaves the owner control page available');
  assert.equal(after.revision,ownerPage.revision);
  await record('independent-direct-control',{directPageId:independentId,ownerPageId:ownerPage.pageId,ownerRevision:after.revision});
}

async function stopOwner() {
  const value = await readPrivate(join(stateDir, 'owner-workspace/host.json'));
  if (!value) return;
  const host = parseWorkspaceRecord(value);
  process.kill(host.pid, 'SIGTERM');
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline && await readPrivate(join(stateDir, 'owner-workspace/host.json'))) await Bun.sleep(25);
  assert.equal(await readPrivate(join(stateDir, 'owner-workspace/host.json')), null);
  if (foregroundOwner?.pid === host.pid) {
    assert.equal(await foregroundOwner.exited, 0);
    const drained = await foregroundDrains.at(-1)!;
    assert.equal(drained.error, undefined);
  }
  const reachable = await fetch(host.origin, {signal: AbortSignal.timeout(500)}).then(async response => {await response.body?.cancel(); return true;}, () => false);
  assert.equal(reachable, false);
  await record('cleanup-' + host.pid, {descriptorRemoved: true, listenerReachable: false});
}
let before: Awaited<ReturnType<typeof jobInputHashes>>[] | undefined;
try {
  const help = await cli(['open', '--help']);
  assert.ok(help.stdout.includes('rig-review open <dir>'));
  assert.ok(help.stdout.includes('[<dir> ...]') && help.stdout.includes('--animation-for'));
  await record('cli-help', {singleCompatibility: true, multiOperands: true, indexedAnimation: true});
  for (let index = 0; index < 33; index++) {
    const input = join(root, 'synthetic-' + (index + 1));
    await cp(join(import.meta.dir, 'fixtures/strip-probe'), input, {recursive: true});
    const path = join(input, 'build/skeleton.model.json');
    const model = JSON.parse(await readFile(path, 'utf8'));
    model.animations[0].name = 'synthetic-animation-' + (index + 1);
    model.editorOrder.animations[0] = model.animations[0].name;
    model.animations.push({...model.animations[0], name: 'pair-inspect'});
    model.editorOrder.animations.push('pair-inspect');
    await writeFile(path, JSON.stringify(model)); inputs.push(input);
  }
  await writeFile(join(inputs[0]!, 'browser-reference.mp4'), Buffer.from(PROBE_MP4_BASE64, 'base64'));
  before = await Promise.all(inputs.map(jobInputHashes));
  const allocation = Bun.serve({hostname: '127.0.0.1', port: 0, fetch: () => new Response('')});
  port = allocation.port!; await allocation.stop(true);
  await open(Array.from({length: 9}, (_, index) => index));
  if (foreground) {
    const initial = await foregroundInventory();
    await open([0]);
    const joined = await cli([inputs[0]!, inputs[1]!, '--animation', 'synthetic-animation-1',
      '--animation-for', '2', 'synthetic-animation-2', '--view-only', '--control']);
    assert.equal(joined.stdout.trim(), ownerURL);
    await record('foreground-entry', {...initial, afterJoin: await foregroundInventory(), sameOwnerURL: true, joinerExits: [0, joined.exit]});
  }
  const ownerSockets: string[] = [];
  page = await launchCdpSession(join(root, 'browser'), {sendDeadlineMs:20_000,browserArgs: singleEntry ? ['--single-process', '--no-zygote', '--num-raster-threads=1', '--js-flags=--max-old-space-size=1024'] : [], onEvent(event,send) {
    if (event.method==='Runtime.executionContextCreated' && event.sessionId) {
      cdp.send=send;
      const context=event.params?.context as {id?:number;auxData?:{isDefault?:boolean;frameId?:string}} | undefined;
      if (context?.auxData?.isDefault && context.auxData.frameId && context.id !== undefined)
        defaultContexts.set(context.auxData.frameId, context.id);
    }
    if (event.method==='Runtime.executionContextsCleared') defaultContexts.clear();
    if (event.method==='Page.frameNavigated') {
      const frame=event.params?.frame as {id?:string;parentId?:string} | undefined;
      if (frame?.id && !frame.parentId) mainFrameId=frame.id;
    }
    if (event.method==='Network.webSocketCreated' && typeof event.params?.url==='string') {
      ownerSockets.push(new URL(event.params.url).pathname);
    }
    // Same CDP departure handling as job-checkpoint-evidence-browser: only a planned departure may accept dirty-form beforeunload.
    if(event.method==='Page.javascriptDialogOpening'){
      const u=new URL(String(event.params?.url));
      assert.equal(event.params?.type,'beforeunload','unexpected dialog type');
      assert.ok(expectedDeparture&&u.origin===expectedDeparture.origin&&expectedDeparture.paths.includes(u.pathname),'dialog belongs to planned owner departure');
      departureDialogs.push({type:'beforeunload',pathname:u.pathname,accepted:true});
      console.log('OWNER_DEPARTURE_CONFIRM '+u.pathname);
      return send('Page.handleJavaScriptDialog',{accept:true}).then(()=>{});
    }
    if (event.method === 'Runtime.exceptionThrown') events.push(event);
  }});
  assert.ok(cdp.send,'CDP session supports observing live sockets');
  await cdp.send('Network.enable');
  await page.setViewport(1600, 1000); await page.goto(navigationURL(), language);
  await wait(countTabs(9), 'nine target tabs');
  const initialTargets = (await inventory()).targets;
  assert.deepEqual(await page.evaluate(`${entries}.map(tab=>tab.dataset.targetKey)`), initialTargets.map(target=>target.key));
  assert.deepEqual(await page.evaluate(`${entries}.map(tab=>tab.querySelector('[data-title]')?.textContent??tab.textContent.trim())`),
    initialTargets.map(target=>target.title));
  assert.equal(await page.evaluate(`document.querySelector('#app>header select').getAttribute('aria-label')`), localized('Language'));
  assert.ok(await page.evaluate(noRetiredChrome));
  assert.equal(await page.evaluate(`document.querySelectorAll('#app>header select').length`), 1);
  assert.equal(await page.evaluate(`document.querySelector('#app>header #package-title')?.getClientRects().length??0`), 0);
  await record('nine-target-tabs', initialTargets.map(({key,title,animation})=>({key,title,animation})));
  for (let index = 0; index < (singleEntry ? 2 : 9); index++) {
    await choose(index); await ready(index, 'synthetic-animation-' + (index + 1));
    const {entry, url} = await targetInfo(index);
    const metadata = new URL('api/review', url);
    const rendered = await ownerProbe<{animation:string;renderer:string;canvasCount:number;sourceHash:string;rigHash:string}>(
      index, 'rigMetadata', metadata.href);
    assert.ok(rendered, 'requested target is active: ' + index);
    assert.equal(rendered.sourceHash,entry.contentHash);
    const modelHash = createHash('sha256').update(await readFile(join(inputs[index]!, 'build/skeleton.model.json'))).digest('hex');
    assert.equal(rendered.rigHash, modelHash);
    assert.ok(rendered.renderer.length > 0, 'localized last-render observation is present');
    const paint = await capturePaint(index);
    await record('render-' + (index + 1), {...rendered, paint});
  }
  assert.deepEqual(ownerSockets,['/workspace/live'],'rig target switches share the same owner lease');
  await record('owner-lease',{paths:ownerSockets.slice()});
  if (singleEntry) {
    const entry = await fetch(navigationURL().split('#')[0]);
    assert.equal(await entry.text(), await entryHtml('workspace'));
    const layout = await page.evaluate<any>(`({
      viewport:[innerWidth,innerHeight],headers:document.querySelectorAll('#app>header').length,
      tabs:document.querySelectorAll('${tabs}').length,canvas:!!document.querySelector('#rig-root canvas')
    })`);
    assert.deepEqual(layout,{viewport:[1600,1000],headers:1,tabs:9,canvas:true});
    await choose(0);await clickInside(0,'#zoom-in');
    await inside(0, 'window.__owner734Viewport=document.querySelector("#rig-viewport")');
    const held=await inside(0, `document.querySelector('#view-coordinates').textContent`);
    await choose(1);await choose(0);
    assert.equal(await inside(0, 'window.__owner734Viewport===document.querySelector("#rig-viewport")'), true);
    assert.equal(await inside(0, `document.querySelector('#view-coordinates').textContent`), held);
    await writeFile(join(output,'owner-single-entry-'+language+'.png'),await page.screenshot());
    assert.deepEqual(await Promise.all(inputs.map(jobInputHashes)),before);assert.equal(events.length,0);
    await record('single-entry-layout',layout);
    await record('verdict',{status:'PASS',sample:'#734 single entry',language,viewport:[1600,1000],mainRigs:2,retainedViewportIdentity:true,cameraRetained:true,inputHashesUnchanged:true,
      boundary:'synthetic source CLI owner composition; legacy acceptance suite not run'});
  } else {
  const chrome = await page.evaluate(`(()=>{
    const ids=[...document.querySelectorAll('[id]')].map(node=>node.id);
    return {duplicateIds:ids.filter((id,i)=>ids.indexOf(id)!==i),
      tabGroups:document.querySelectorAll('#app [role=tablist]:has([data-target-key])').length,
      headers:document.querySelectorAll('#app>header').length};
  })()`);
  assert.deepEqual(chrome, {duplicateIds:[],tabGroups:1,headers:1});
  await record('owner-tab-chrome', chrome);
  await retainedControlRoundTrip();
  await independentDirectControl();
  for (const locale of [language === 'en' ? 'ko' : 'en', language]) {
    await page.evaluate(`(()=>{const picker=document.querySelector('#app>header select');picker.value='${locale}';picker.dispatchEvent(new Event('change'));})()`);
    await wait(`document.documentElement.lang==='${locale}'`, 'shell picker changes page locale to ' + locale);
  }
  await choose(0);
  await wait(`!document.querySelector('${ownerModes} [data-mode=playback]').disabled`, 'Animate enabled');
  await clickInside(0, ownerModes + ' [data-mode=playback]');
  await wait(`document.querySelector('${ownerModes} [data-mode=playback]').getAttribute('aria-pressed')==='true'`, 'Animate activated');
  await clickInside(0, ownerModes + ' [data-mode=rig]');
  await wait(`document.querySelector('${ownerModes} [data-mode=rig]').getAttribute('aria-pressed')==='true'`, 'Setup activated');
  const unavailableCompare = await page.evaluate(`(()=>{
    const mode=document.querySelector('${ownerModes} [data-mode=compare]');
    return {disabled:mode.disabled,title:mode.title};
  })()`);
  assert.deepEqual(unavailableCompare,{disabled:true,title:localized('No second build supplied: reopen with --compare <built> --reference <video>')});
  await clickInside(0, '[data-inspector="playback"]');
  await inside(0, `(()=>{const node=document.querySelector('#scrub');node.value='0.25';node.dispatchEvent(new Event('input',{bubbles:true}));return true;})()`);
  await clickInside(0, '[data-part-list] button');
  await clickInside(0, '[data-inspector="playback"]');
  await clickInside(0, '#zoom-in');
  await clickInside(0, '#stage-comment');
  await waitOnTarget(0, 'Comment panel and tool armed', 'commentArmed');
  const commentHit=await page.evaluate<{point: {x:number;y:number} | null; rasters: unknown[]}>(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>{
    const pane=document.querySelector('#rig-viewport'),r=pane.getBoundingClientRect();
    const rasters=[];
    for (const raster of pane.querySelectorAll('#rig-root img,#rig-root canvas')) {
      const drawn=raster.getBoundingClientRect();
      const left=Math.max(r.left,drawn.left),right=Math.min(r.right,drawn.right);
      const top=Math.max(r.top,drawn.top),bottom=Math.min(r.bottom,drawn.bottom);
      rasters.push({tag:raster.tagName,left,right,top,bottom});
      if (right-left<8 || bottom-top<8) continue;
      const x=left+(right-left)/3,y=top+(bottom-top)/3;
      const hit=document.elementFromPoint(x,y);
      if (pane.contains(hit)&&!hit.closest('.stage-comment-ui,button,input')) return resolve({point:{x,y},rasters});
    }
    resolve({point:null,rasters});
  })))`);
  await record('comment-hit-probe', commentHit);
  const {point:commentPoint}=commentHit;
  assert.ok(commentPoint, 'the comment pointer reaches the current stage after the panel opens');
  await page.evaluate(`(()=>{
    const pane=document.querySelector('#rig-viewport'), events=[];
    window.__ownerCommentEvents=events;
    for (const type of ['pointerdown','pointerup','pointercancel','gotpointercapture','lostpointercapture']) {
      pane.addEventListener(type,event=>events.push({
        type,target:event.target.id||event.target.nodeName,button:event.button,buttons:event.buttons,
        isPrimary:event.isPrimary,pointerId:event.pointerId,
        excluded:!!event.target.closest('.stage-comment-ui,button,input')
      }),{capture:true,once:true});
    }
  })()`);
  await page.mouse('mouseMoved',commentPoint.x,commentPoint.y);
  await page.mouse('mousePressed',commentPoint.x,commentPoint.y);
  await page.mouse('mouseReleased',commentPoint.x,commentPoint.y);
  await waitOnTarget(0, 'current comment composer', 'commentComposer');
  // b433: composer cancels on blur by design (stage-comments.ts:221,227); retain a saved Comment.
  await inside(0, `(()=>{const form=document.querySelector('.stage-comment-composer');form.querySelector('input').value='Synthetic saved comment';form.requestSubmit();return true;})()`);
  await waitOnTarget(0, 'saved Comment list', 'commentSaved');
  await clickInside(0, '[data-inspector="playback"]');
  const snapshotExpression = `({animation:document.querySelector('#animation-select').value,time:document.querySelector('#scrub').value,zoom:document.querySelector('#zoom-value').textContent,part:document.querySelector('#selected-part').textContent,panel:document.querySelector('[data-inspector][aria-pressed="true"], [data-inspector][aria-selected="true"]')?.getAttribute('data-inspector'),comments:[...document.querySelectorAll('.stage-comment-summary')].map(node=>node.textContent),source:document.querySelector('#provenance-rig').textContent})`;
  const saved = await inside(0, snapshotExpression);
  assert.equal(await inside(0, `document.querySelector('#copy-view')===null`),true,
    'the single-rig shell preserves the already retired Copy view control');
  await record('retention-before', saved);
  // Read the actual owner inspection through its existing CLI control locator.
  await Bun.sleep(1200); const controlBefore = await control(0);
  assert.equal(controlBefore.pages.length, 1); assert.ok(controlBefore.pages[0]!.inspection.ready);
  assert.equal(controlBefore.pages[0]!.inspection.time, 0.25);
  assert.equal(controlBefore.pages[0]!.inspection.playing, false);
  assert.ok(controlBefore.pages[0]!.inspection.part?.slot, 'an actual part is selected');
  assert.notEqual(controlBefore.pages[0]!.inspection.cameras.rig.zoom, 1, 'custom camera is nondefault');
  assert.equal((saved as {panel: string}).panel, 'playback', 'a real current panel is retained');
  await record('control-before', controlBefore);
  await clickInside(0, '#play');
  await waitOnTarget(0, 'playing before hide', 'rigPlaying', localized('Pause'));
  await inside(0, `window.__ownerRig={viewport:document.querySelector('#rig-viewport'),play:document.querySelector('#play'),scrub:document.querySelector('#scrub'),part:document.querySelector('#selected-part')}`);
  await wait('Number(window.__ownerRig.scrub.value)>0.25', 'rig clock advances before switch');
  await choose(1);
  await ready(1, 'synthetic-animation-2');
  await wait(`window.__ownerRig.play.getAttribute('aria-label')===${JSON.stringify(localized('Play'))}`, 'inactive rig paused');
  const inactiveSnapshot = `(()=>{const {viewport,scrub,part}=window.__ownerRig;return {
    connected:viewport.isConnected,time:scrub.value,part:part.textContent
  };})()`;
  const inactive = await page.evaluate<{connected:boolean;time:string;part:string}>(inactiveSnapshot);
  assert.equal(inactive.connected, false, 'inactive rig leaves the live inspection DOM');
  assert.ok(Number(inactive.time)>0.25, 'the held pose follows actual playback');
  assert.ok(inactive.part, 'the held pose has selected-part details');
  await Bun.sleep(250);
  assert.deepEqual(await page.evaluate(inactiveSnapshot), inactive, 'the detached clock and posed part stay held');
  await choose(0);
  await ready(0,'synthetic-animation-1');
  const held = await inside<any>(0, snapshotExpression);
  assert.equal(held.time, inactive.time);
  assert.ok(await inside(0, `window.__ownerRig.viewport===document.querySelector('#rig-viewport')`));
  await record('inactive-playback', {paused:true, heldTime:inactive.time, heldPart:inactive.part, detached:true});
  assert.deepEqual(held.comments,(saved as any).comments);
  assert.ok(held.comments.some((text:string)=>text.includes('Synthetic saved comment')));
  assert.equal(held.source, (saved as any).source); assert.equal(held.zoom, (saved as any).zoom);
  await record('retention-after', held);
  await Bun.sleep(1200);
  const controlAfter = await control(0);
  assert.equal(controlAfter.pages[0]!.pageId,controlBefore.pages[0]!.pageId);
  assert.equal(controlAfter.pages[0]!.revision,controlBefore.pages[0]!.revision);
  assert.deepEqual(controlAfter.pages[0]!.inspection.cameras, controlBefore.pages[0]!.inspection.cameras);
  assert.deepEqual(controlAfter.pages[0]!.inspection.part, controlBefore.pages[0]!.inspection.part);
  assert.equal(controlAfter.sourceHash, controlBefore.sourceHash);
  assert.equal(controlAfter.pages[0]!.inspection.playing, false);
  await record('control-after-retention', controlAfter);
  assert.equal(held.panel,(saved as any).panel);
  assert.equal(held.part,inactive.part,'reattachment keeps the exact posed part at the held time');
  await writeFile(join(output, 'owner-nine-' + language + '.png'), await page.screenshot());
  await page.evaluate(`window.__ownerDocumentIdentity=document`);
  await open([9]);
  await wait(countTabs(10), 'new tenth target tab');
  assert.ok(await page.evaluate(selectedAt(0)));
  await choose(9); await ready(9, 'synthetic-animation-10');
  assert.ok(await page.evaluate(`window.__ownerDocumentIdentity===document`));
  await record('tenth-selection', {noReload: true, noSelectionTheft: true, selectedPosition: 10});
  await open(Array.from({length: 22}, (_, index) => index + 10));
  await wait(countTabs(32), 'admission 32');
  await choose(31); await ready(31, 'synthetic-animation-32');
  const refused = await cli(['open', inputs[32]!, '--animation', 'synthetic-animation-33', '--view-only', '--control'], 1);
  assert.ok(refused.stderr.includes('WORKSPACE_TARGET_LIMIT'));
  assert.equal(await page.evaluate(`document.querySelectorAll('${tabs}').length`), 32);
  await record('application-capacity', {admitted: 32, selectedTenth: true, selected32nd: true, selectedPosition: 32, target33: 'WORKSPACE_TARGET_LIMIT', hardwareCapacityClaim: false});
  const target = await targetInfo(0);
  const query = await fetch(new URL('api/review?debug=1', target.url));
  const cap = await fetch(new URL('/workspace/api/targets', target.url));
  const negatives = {queryStatus:query.status,query:await query.json(),capStatus:cap.status,cap:await cap.json()};
  assert.equal(negatives.queryStatus, 400); assert.equal(negatives.query.error, 'FRONT_QUERY_REFUSED'); assert.equal(negatives.capStatus, 403);
  await record('declared-negative-controls', negatives);
  await writeFile(join(output, 'owner-32-' + language + '.png'), await page.screenshot());
  const priorOwner = new URL(ownerURL);
  const priorGrant = priorOwner.hash.slice(5);
  const priorList = await (await fetch(priorOwner.origin + '/workspace/api/targets', {
    headers: {'X-Review-Capability': priorGrant},
  })).json();
  await page.evaluate(`window.__restartDocument=document`);
  await stopOwner();
  ownerURL = '';
  await open([0]);
  const restartedOwner = new URL(ownerURL);
  assert.equal(restartedOwner.origin, priorOwner.origin);
  assert.notEqual(restartedOwner.searchParams.get('workspace'), priorOwner.searchParams.get('workspace'));
  assert.notEqual(restartedOwner.hash, priorOwner.hash);
  let restartedLoader: string | undefined;
  await record('restart-navigation-start',{priorOwner:priorOwner.origin,newOwner:restartedOwner.origin});
  expectedDeparture=await page.evaluate(`({origin:location.origin,paths:[location.pathname]})`);
  await page.goto(navigationURL(), language, navigation => {restartedLoader = navigation.loaderId;});
  expectedDeparture=undefined;
  await record('restart-navigation-ready',{loaderId:restartedLoader,departureDialogs});
  assert.ok(restartedLoader, 'restart navigation replaces the document loader');
  assert.ok(await page.evaluate(`window.__restartDocument===undefined`), 'restart replaces the prior document identity');
  await wait(countTabs(32), 'restarted source list');
  const stale = await fetch(restartedOwner.origin + '/workspace/api/targets', {
    headers: {'X-Review-Capability': priorGrant},
  });
  assert.equal(stale.status, 403); await stale.body?.cancel();
  const fresh = await fetch(restartedOwner.origin + '/workspace/api/targets', {
    headers: {'X-Review-Capability': restartedOwner.hash.slice(5)},
  });
  assert.equal(fresh.status, 200);
  const restartedList = await fresh.json();
  const sources = (list: any) => list.targets.map((target: any) => ({key: target.key, contentHash: target.contentHash}));
  assert.deepEqual(sources(restartedList), sources(priorList));
  assert.equal(restartedList.incarnation, restartedOwner.searchParams.get('workspace'));
  assert.deepEqual(await page.evaluate(`${entries}.map(button=>button.dataset.targetKey)`),
    restartedList.targets.map((target: any) => target.key));
  await open([0]);
  await record('same-tab-owner-restart', {newLoader: restartedLoader, documentReplaced: true,
    sameOrigin: true, queryChanged: true, grantChanged: true, staleGrantStatus: 403, freshGrantStatus: 200,
    sourcesRevalidated: restartedList.targets.length, repeatedOwnerURLEqual: true});
  await stopOwner();
  // A fresh own workspace admits a normal legacy compare designation through CLI.
  stateDir = join(root, 'compare-state'); ownerURL = '';
  const compared = await cli(['open', inputs[0]!, '--compare', inputs[1]!, '--reference', join(inputs[0]!, 'browser-reference.mp4'), '--animation', 'pair-inspect', '--view-only', '--control']);
  ownerURL = new URL(compared.stdout.trim()).href;
  const compareActSelectors = ['#export-json', '#export-markdown', '#send-comments'];
  await page.evaluate(`window.__comparePriorDocument=document`);
  let compareLoader: string | undefined;
  expectedDeparture=await page.evaluate(`({origin:location.origin,paths:[location.pathname]})`);
  await page.goto(navigationURL(), language, navigation => {compareLoader = navigation.loaderId;});
  expectedDeparture=undefined;
  assert.ok(compareLoader);
  assert.ok(await page.evaluate(`window.__comparePriorDocument===undefined`));
  await wait(countTabs(1), 'one Compare target');
  await waitOnTarget(0, 'decoded reference and drawn pair', 'pairReady', language);
  const renderObservations = await inside<any>(0, `(()=>{
    const trace=JSON.parse(document.querySelector('#trace').textContent);
    return {language:document.documentElement.lang,renderers:['a','b'].map(side=>({side,
      label:document.querySelector('#'+side+'-renderer').textContent,phase:trace.renderers[side].phase,
      kind:trace.renderers[side].raster.kind,backend:trace.renderers[side].raster.backend}))};
  })()`);
  assert.equal(renderObservations.language, language);
  assert.ok(renderObservations.renderers.every((renderer: any) => ['fresh', 'cached'].includes(renderer.kind)));
  const outerModes = ownerModes;
  const waitForMode = (mode: 'rig' | 'playback' | 'compare', name: string, side?: string) =>
    waitOnTarget(0, name, 'pairMode', mode, {rig: 'setup', playback: 'animate', compare: 'compare'}[mode],
      ...(side === undefined ? [] : [side]));
  await waitForMode('compare', 'owner Compare is selected in the shared shell');
  const {entry:compareTarget,url:compareUrl} = await targetInfo(0);
  const compareChrome = await page.evaluate(`(()=>{
    const visible=node=>!!node && node.getClientRects().length>0 && getComputedStyle(node).visibility==='visible';
    const count=selector=>[...document.querySelectorAll(selector)].filter(visible).length;
    const title=document.querySelector('#app>header #package-title');
    return {headers:count('#app>header'),brands:count('#app>header .brand'),modeGroups:count('${outerModes}'),
      modes:[...document.querySelectorAll('${outerModes} button')].filter(visible)
        .map(button=>({mode:button.dataset.mode,label:button.textContent.trim(),enabled:!button.disabled})),
      title:visible(title)?title.textContent:null,visibleOwnerLanguage:visible(document.querySelector('#app>header select'))};
  })()`);
  assert.deepEqual(compareChrome, {
    headers:1,brands:1,modeGroups:1,
    modes:[
      {mode:'rig',label:localized('Setup'),enabled:true},
      {mode:'playback',label:localized('Animate'),enabled:true},
      {mode:'compare',label:localized('Compare'),enabled:true},
    ],
    title:compareTarget.title,visibleOwnerLanguage:true,
  }, 'the same shell presents the single Compare title and modes');
  await inside(0, `(()=>{
    const row=document.querySelector('#workspace-act-row');
    const nodes=${JSON.stringify(compareActSelectors)}.map(selector=>row.querySelector(selector));
    const state=document.querySelector('header.topbar #dirty');
    window.__ownerCompareOriginalActs={row, nodes, state, handlers:nodes.map(node=>node?.onclick)};
  })()`);
  const compareActsIntact = `(()=>{
    const row=document.querySelector('#workspace-act-row'),saved=window.__ownerCompareOriginalActs;
    if(!row || saved?.row!==row)return ['shared act row changed identity'];
    const issues=[];
    for(const [index,selector] of ${JSON.stringify(compareActSelectors)}.entries()){
      const matches=document.querySelectorAll(selector),node=matches[0];
      if(!(matches.length===1 && row.contains(node) && node.ownerDocument===document &&
        node===saved.nodes[index] && node.onclick===saved.handlers[index] && node.getClientRects().length &&
        (node.tagName!=='BUTTON' || typeof node.onclick==='function')))issues.push(selector);
    }
    const state=document.querySelector('header.topbar #dirty');
    if(!state || state!==saved.state || document.querySelectorAll('#dirty').length!==1 ||
       row.contains(state) || document.querySelector('[id="save-state"]'))issues.push('header save state');
    const send=row.querySelector('#send-comments');
    for(const id of ['export-json','export-markdown'])if(row.querySelector('#'+id)?.parentElement!==send?.parentElement)issues.push(id+' beside Send');
    return issues;
  })()`;
  assert.deepEqual(await inside(0, compareActsIntact), [], 'Compare keeps its original acts in the shared act row');
  const compareSettingsCollapsed = await inside<boolean>(0, `document.querySelector('#settings-body').hidden`);
  if (compareSettingsCollapsed) await clickInside(0, '#settings-toggle');
  assert.ok(await inside(0, `document.querySelector('#settings-panel-language')?.getClientRects().length>0`));
  if (compareSettingsCollapsed) await clickInside(0, '#settings-toggle');
  const otherLocale = language === 'en' ? 'ko' : 'en';
  const compareLocaleAgrees = (locale: 'en' | 'ko') => `(()=>{
    const setup=${JSON.stringify((locale === 'ko' ? koCatalog : enCatalog).Setup)};
    return document.documentElement.lang==='${locale}' && document.querySelector('#app>header select').value==='${locale}' &&
      document.querySelector('#settings-panel-language').value==='${locale}' &&
      document.querySelector('${outerModes} [data-mode=rig]').textContent.trim()===setup;
  })()`;
  for (const locale of [otherLocale, language] as const) {
    await page.evaluate(`(()=>{const picker=document.querySelector('#app>header select');picker.value='${locale}';picker.dispatchEvent(new Event('change'));})()`);
    await wait(compareLocaleAgrees(locale), 'shell picker updates Compare in ' + locale);
    await inside(0, `document.dispatchEvent(new Event('visibilitychange'))`);
    assert.ok(await page.evaluate(compareLocaleAgrees(locale)), 'Settings refresh preserves the owner language');
  }
  const {url:activeUrl} = await targetInfo(0);
  const copied = await inside<string>(0,`(async()=>{
    const original=navigator.clipboard.writeText;
    let value='';
    navigator.clipboard.writeText=async text=>{value=text;};
    try {await document.querySelector('#copy-view').onclick();}
    finally {navigator.clipboard.writeText=original;}
    return value;
  })()`);
  const copyUrl = new URL(copied);
  assert.equal(copyUrl.origin,activeUrl.origin);
  assert.equal(copyUrl.pathname,activeUrl.pathname);
  assert.equal(copyUrl.searchParams.get('input'),activeUrl.searchParams.get('input'));
  assert.equal(copyUrl.searchParams.get('handoff'),activeUrl.searchParams.get('handoff'));
  assert.ok(copyUrl.hash.startsWith('#review='));
  assert.ok(!copyUrl.href.includes('cap='));
  await record('target-bound-copy-view',{path:copyUrl.pathname,sourceHash:copyUrl.searchParams.get('input'),hasView:true});
  await record('compare-render-observations', renderObservations);
  const pair = await inside<{binding: CompareBinding; reference: unknown; trace: unknown}>(0,
    `({binding:JSON.parse(document.querySelector('#inspector-compare #provenance-full').textContent),reference:{readyState:document.querySelector('#reference-video').readyState,width:document.querySelector('#reference-video').videoWidth,height:document.querySelector('#reference-video').videoHeight,time:document.querySelector('#reference-video').currentTime},trace:JSON.parse(document.querySelector('#trace').textContent)})`);
  const admitted: CompareResponse | undefined = await ownerProbe<CompareResponse>(0, 'pairMetadata', new URL('api/compare',compareUrl).href);
  assert.ok(admitted, 'requested target is active: 0');
  assert.deepEqual(pair.binding, admitted.binding, 'Compare provenance matches the bound API response');
  assert.equal(pair.binding.animation, 'pair-inspect');
  const [hashesA, hashesB] = before;
  assert.notEqual(hashesA['build/skeleton.model.json'], hashesB['build/skeleton.model.json'], 'fixture has independently identifiable rigs');
  assert.equal(pair.binding.a.reviewedSource.rig?.sha256, hashesA['build/skeleton.model.json']);
  assert.equal(pair.binding.b.reviewedSource.rig?.sha256, hashesB['build/skeleton.model.json']);
  assert.equal(pair.binding.reference.sha256, hashesA['browser-reference.mp4']);
  const pairPaint = {a: await capturePaint(0, '#a-root canvas', 'compare-a'), b: await capturePaint(0, '#b-root canvas', 'compare-b')};
  await record('compare-decoded-paint', {...pair, animation: pair.binding.animation, paint: pairPaint});
  await record('compare-browser', await inside(0, `({title:document.title,renderers:[...document.querySelectorAll('[id*="renderer"]')].map(n=>({id:n.id,text:n.textContent}))})`));
  await page.evaluate(`document.querySelector('${outerModes} [data-mode="rig"]').click()`);
  await waitForMode('rig', 'Setup changes the active Compare inspection');
  const animateHittable = await page.evaluate(`(()=>{
    const button=document.querySelector('${outerModes} [data-mode="playback"]'),rect=button.getBoundingClientRect();
    return !button.disabled&&button.contains(document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2));
  })()`);
  assert.ok(animateHittable, 'Shared owner Animate control is visible and hittable in Setup');
  await clickInside(0, 'header .mode-switch [data-mode="playback"]');
  await waitForMode('playback', 'Animate changes the active Compare inspection');
  for (const side of ['a', 'b'] as const) {
    await page.evaluate(`document.querySelector('${outerModes} [data-mode="rig"]').click()`);
    await waitForMode('rig', 'Compare Setup before picking ' + side);
    const pane = '#' + side + '-viewport';
    assert.ok(await inside(0, `document.querySelector('${pane}')?.getClientRects().length`));
    await inside(0, `(${focusCompareSide})('${side}')`);
    await waitOnTarget(0, 'Compare Setup keeps all panes and the edit side ' + side, 'pairSide', side);
    await page.evaluate(`document.querySelector('${outerModes} [data-mode="playback"]').click()`);
    await waitForMode('playback', 'Compare Animate keeps all panes and the edit side ' + side, side);
    // Main pairPaint above retains both actual source canvas pixel checks (#735:8-11 / #741).
  }
  assert.deepEqual(await inside(0, compareActsIntact), [], 'mode and edit-side switches preserve the original act nodes and handlers');
  const inspection = language === 'ko' ? catalog.Inspection : 'inspect';
  const labelPrefix = `${admitted.b.manifest.title} · ${inspection}`;
  const readBuildBLabel = () => ownerProbe<{actual: string; expected: string | null}>(0, 'buildBLabel', labelPrefix);
  await wait(async () => {
    const label = await readBuildBLabel();
    return label && label.expected !== null && label.actual === label.expected;
  }, 'Animate renders the localized Build B label at the inspected frame and time');
  const buildBLabel = await readBuildBLabel();
  assert.ok(buildBLabel, 'requested target is active: 0');
  assert.ok(buildBLabel.expected, 'Build B has an inspected frame and time');
  assert.equal(buildBLabel.actual, buildBLabel.expected, 'Build B label matches its localized inspection, frame and time');
  const provenanceRows = await inside<string[]>(0,
    `[...document.querySelectorAll('#inspector-compare #provenance-brief > p')].map(row=>row.textContent)`);
  for (const [index, side] of (['a', 'b'] as const).entries()) {
    const source: CompareBinding['a']['reviewedSource'] = admitted.binding[side].reviewedSource;
    const {packageRevision, rig, motion} = source;
    const expected = localized('{0} · {1} / rig {2} / motion {3}').replace('{0}', side.toUpperCase())
      .replace('{1}', packageRevision).replace('{2}', rig!.sha256.slice(0, 12))
      .replace('{3}', motion?.sha256.slice(0, 12) ?? localized('Not supplied'));
    assert.equal(provenanceRows[index], expected, `Compare shows Build ${side.toUpperCase()} revision and hashes from its bound metadata`);
  }
  await inside(0, `new Promise(resolve=>window.requestAnimationFrame(()=>window.requestAnimationFrame(resolve)))`);
  const compareStatus = await page.evaluate<{visible: boolean; text?: string; retiredFooters: number}>(`(()=>{
    const message=document.querySelector('#message[role=status]');
    return {visible:!!message?.getClientRects().length,text:message?.textContent.trim(),
      retiredFooters:document.querySelectorAll('.pane-foot').length};
  })()`);
  assert.ok(compareStatus.visible && compareStatus.text, 'live Compare status is visible');
  assert.equal(compareStatus.retiredFooters, 0);
  const compareCapture = await page.screenshot();
  const {width: compareWidth, height: compareHeight} = PNG.sync.read(compareCapture);
  assert.deepEqual([compareWidth, compareHeight], [1600, 1000]);
  await writeFile(join(output, 'owner-compare-' + language + '.png'), compareCapture);
  await record('compare-owner-chrome', {chrome: compareChrome, status: compareStatus,
    mode: 'animate', pickedBuild: 'b', viewport: [compareWidth, compareHeight], modeSync: 'shared shell'});
  await open([0]);
  await wait(countTabs(2), 'Compare and single rig share the workspace');
  await clickInside(0, '#play');
  await waitOnTarget(0, 'Pair B playing', 'pairPlaying');
  await inside(0,`window.__retainedPair={media:document.querySelector('#reference-video'),trace:document.querySelector('#trace'),
    viewport:document.querySelector('#b-viewport'),editor:window.rigReviewEditor}`);
  await choose(1); await ready(1, 'synthetic-animation-1');
  const pairHold = await page.evaluate<{time: number; paused: boolean; inactive: boolean}>(`({time:window.__retainedPair.media.currentTime,paused:window.__retainedPair.media.paused,
    inactive:!window.__retainedPair.viewport.isConnected&&window.rigReviewEditor!==window.__retainedPair.editor})`);
  assert.ok(pairHold.paused && pairHold.inactive,'inactive Pair pauses and does not own active input');
  await Bun.sleep(250);
  assert.equal(await page.evaluate(`window.__retainedPair.media.currentTime`),pairHold.time);
  await choose(0);
  assert.ok(await inside(0,`window.__retainedPair.viewport===document.querySelector('#b-viewport')
    && document.querySelector('#reference-video').paused && window.rigReviewEditor===window.__retainedPair.editor`));
  await record('inactive-pair-playback',pairHold);
  if (compareSettingsCollapsed) await clickInside(0, '#settings-toggle');
  assert.ok(await inside(0, `document.querySelector('#settings-panel-language')?.getClientRects().length>0`));
  for (const locale of [otherLocale, language] as const) {
    await inside(0, `(()=>{const picker=document.querySelector('#settings-panel-language');picker.value='${locale}';
      picker.dispatchEvent(new window.Event('change',{bubbles:true}));})()`);
    await wait(compareLocaleAgrees(locale), 'Pair Settings picker updates the owner in ' + locale);
    await choose(1);
    await wait(`document.documentElement.lang==='${locale}' && document.querySelector('#app>header select').value==='${locale}'`,
      'retained rig uses the new page language');
    await choose(0);
  }
  if (compareSettingsCollapsed) await clickInside(0, '#settings-toggle');
  assert.deepEqual(await inside(0, compareActsIntact), [], 'Compare act nodes and handlers survive mode, locale, and target changes');
  await record('compare-language-agreement', {outerPicker: true, innerPicker: true, settingsRefresh: true, retainedRig: true});
  assert.deepEqual(await Promise.all(inputs.map(jobInputHashes)), before);
  await record('input-immutability', {unchanged: true, targets: inputs.length});
  assert.equal(events.length, 0, 'unexpected browser exceptions');
  await record('verdict', {status: 'PASS', language, boundary: 'synthetic source CLI browser sample; installed and rigc gates pending'});
  }
} catch (error) {
  await record('verdict', {status: 'RED', error: error instanceof Error ? error.stack : String(error)});
  if (page) await writeFile(join(output, 'failure-' + language + '.png'), await page.screenshot()).catch(() => {});
  throw error;
} finally {
  await writeFile(join(output, 'browser-exceptions.json'), JSON.stringify(events, null, 2));
  if (before) await record('final-input-immutability', {unchanged: JSON.stringify(await Promise.all(inputs.map(jobInputHashes))) === JSON.stringify(before)});
  await page?.close();
  for (const child of children) if (child.exitCode === null) {child.kill('SIGTERM'); await child.exited;}
  await stopOwner();
  for (const drained of foregroundDrains) assert.equal((await drained).error, undefined);
  await rm(root, {recursive: true, force: true});
}
