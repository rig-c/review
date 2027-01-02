/** #511 ordinary Nova sample. Only synthetic strip-probe copies and normal source CLI launch. */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {cp, mkdir, mkdtemp, readFile, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {entryHtml} from '../src/build.ts';
import {enCatalog} from '../web/catalog-en.ts';
import {koCatalog} from '../web/catalog-ko.ts';
import {PROBE_MP4_BASE64} from './compare-mode-browser.ts';
import {jobInputHashes} from './helpers/job-api-fixture.ts';
import {runCompareScenario} from './helpers/open-workspace-compare-scenario.ts';
import {
  countTabs,
  createOpenWorkspaceHarness,
  NO_RETIRED_CHROME,
  OWNER_ENTRIES,
  OWNER_MODES,
  OWNER_TABS,
  selectedAt,
  type InputHashes,
  type TargetList,
} from './helpers/open-workspace-harness.ts';
import {workspaceControl} from './helpers/workspace-control.ts';

type RigSnapshot = {
  animation: string;
  time: string;
  zoom: string;
  part: string;
  panel: string;
  comments: string[];
  source: string;
};

const foreground = Bun.argv.includes('--foreground');
const singleEntry = Bun.argv.includes('--single-entry');
const languageArg = Bun.argv[Bun.argv.indexOf('--lang') + 1];
assert.ok(languageArg === 'en' || languageArg === 'ko');
const language: 'en' | 'ko' = languageArg;
const catalog = language === 'ko' ? koCatalog : enCatalog;
const localized = (key: string) => catalog[key] ?? key;
const output = Bun.argv[Bun.argv.indexOf('--out') + 1] || 'evidence/open-workspace-' + language;
await mkdir(output, {recursive: true});
const root = await mkdtemp(join(tmpdir(), 'review-owner-browser-'));
const inputs: string[] = [];
const harness = createOpenWorkspaceHarness({language, localized, output, root, inputs, foreground});
let before: InputHashes[] | undefined;
let primaryError: unknown;

try {
  const help = await harness.cli(['open', '--help']);
  assert.ok(help.stdout.includes('rig-review open <dir>'));
  assert.ok(help.stdout.includes('[<dir> ...]') && help.stdout.includes('--animation-for'));
  await harness.record('cli-help', {singleCompatibility: true, multiOperands: true, indexedAnimation: true});
  for (let index = 0; index < 33; index++) {
    const input = join(root, 'synthetic-' + (index + 1));
    await cp(join(import.meta.dir, 'fixtures/strip-probe'), input, {recursive: true});
    const path = join(input, 'build/skeleton.model.json');
    const model = JSON.parse(await readFile(path, 'utf8'));
    model.animations[0].name = 'synthetic-animation-' + (index + 1);
    model.editorOrder.animations[0] = model.animations[0].name;
    model.animations.push({...model.animations[0], name: 'pair-inspect'});
    model.editorOrder.animations.push('pair-inspect');
    await writeFile(path, JSON.stringify(model));
    inputs.push(input);
  }
  await writeFile(join(inputs[0]!, 'browser-reference.mp4'), Buffer.from(PROBE_MP4_BASE64, 'base64'));
  before = await Promise.all(inputs.map(jobInputHashes));
  await harness.allocatePort();
  await harness.open(Array.from({length: 9}, (_, index) => index));
  if (foreground) {
    const initial = await harness.foregroundInventory();
    await harness.open([0]);
    const joined = await harness.cli([
      inputs[0]!, inputs[1]!, '--animation', 'synthetic-animation-1',
      '--animation-for', '2', 'synthetic-animation-2', '--view-only', '--control',
    ]);
    assert.equal(joined.stdout.trim(), harness.ownerURL);
    await harness.record('foreground-entry', {
      ...initial,
      afterJoin: await harness.foregroundInventory(),
      sameOwnerURL: true,
      joinerExits: [0, joined.exit],
    });
  }
  const page = await harness.attachSession(
    singleEntry ? ['--single-process', '--no-zygote', '--num-raster-threads=1', '--js-flags=--max-old-space-size=1024'] : [],
  );
  await harness.wait(countTabs(9), 'nine target tabs');
  const initialTargets = (await harness.inventory()).targets;
  assert.deepEqual(await page.evaluate(`${OWNER_ENTRIES}.map(tab=>tab.dataset.targetKey)`), initialTargets.map(target => target.key));
  assert.deepEqual(
    await page.evaluate(`${OWNER_ENTRIES}.map(tab=>tab.querySelector('[data-title]')?.textContent??tab.textContent.trim())`),
    initialTargets.map(target => target.title),
  );
  assert.equal(await page.evaluate(`document.querySelector('#app>header select').getAttribute('aria-label')`), localized('Language'));
  assert.ok(await page.evaluate(NO_RETIRED_CHROME));
  assert.equal(await page.evaluate(`document.querySelectorAll('#app>header select').length`), 1);
  assert.equal(await page.evaluate(`document.querySelector('#app>header #package-title')?.getClientRects().length??0`), 0);
  await harness.record('nine-target-tabs', initialTargets.map(({key, title, animation}) => ({key, title, animation})));
  for (let index = 0; index < (singleEntry ? 2 : 9); index++) {
    await harness.choose(index);
    await harness.ready(index, 'synthetic-animation-' + (index + 1));
    const {entry, url} = await harness.targetInfo(index);
    const metadata = new URL('api/review', url);
    const rendered = await harness.ownerProbe<{animation: string; renderer: string; canvasCount: number; sourceHash: string; rigHash: string}>(
      index, 'rigMetadata', metadata.href,
    );
    assert.ok(rendered, 'requested target is active: ' + index);
    assert.equal(rendered.sourceHash, entry.contentHash);
    const modelHash = createHash('sha256').update(await readFile(join(inputs[index]!, 'build/skeleton.model.json'))).digest('hex');
    assert.equal(rendered.rigHash, modelHash);
    assert.ok(rendered.renderer.length > 0, 'localized last-render observation is present');
    const paint = await harness.capturePaint(index);
    await harness.record('render-' + (index + 1), {...rendered, paint});
  }
  assert.deepEqual(harness.ownerSockets, ['/workspace/live'], 'rig target switches share the same owner lease');
  await harness.record('owner-lease', {paths: harness.ownerSockets.slice()});
  if (singleEntry) {
    const entry = await fetch(harness.navigationURL().split('#')[0]!);
    assert.equal(await entry.text(), await entryHtml('workspace'));
    const layout = await page.evaluate<{viewport: number[]; headers: number; tabs: number; canvas: boolean}>(`({
      viewport:[innerWidth,innerHeight],headers:document.querySelectorAll('#app>header').length,
      tabs:document.querySelectorAll('${OWNER_TABS}').length,canvas:!!document.querySelector('#rig-root canvas')
    })`);
    assert.deepEqual(layout, {viewport: [1600, 1000], headers: 1, tabs: 9, canvas: true});
    await harness.choose(0);
    await harness.clickInside(0, '#zoom-in');
    await harness.inside(0, 'window.__owner734Viewport=document.querySelector("#rig-viewport")');
    const held = await harness.inside(0, `document.querySelector('#view-coordinates').textContent`);
    await harness.choose(1);
    await harness.choose(0);
    assert.equal(await harness.inside(0, 'window.__owner734Viewport===document.querySelector("#rig-viewport")'), true);
    assert.equal(await harness.inside(0, `document.querySelector('#view-coordinates').textContent`), held);
    await writeFile(join(output, 'owner-single-entry-' + language + '.png'), await page.screenshot());
    assert.deepEqual(await Promise.all(inputs.map(jobInputHashes)), before);
    assert.equal(harness.events.length, 0);
    await harness.record('single-entry-layout', layout);
    await harness.record('verdict', {
      status: 'PASS',
      sample: '#734 single entry',
      language,
      viewport: [1600, 1000],
      mainRigs: 2,
      retainedViewportIdentity: true,
      cameraRetained: true,
      inputHashesUnchanged: true,
      boundary: 'synthetic source CLI owner composition; legacy acceptance suite not run',
    });
  } else {
    const chrome = await page.evaluate(`(()=>{
      const ids=[...document.querySelectorAll('[id]')].map(node=>node.id);
      return {duplicateIds:ids.filter((id,i)=>ids.indexOf(id)!==i),
        tabGroups:document.querySelectorAll('#app [role=tablist]:has([data-target-key])').length,
        headers:document.querySelectorAll('#app>header').length};
    })()`);
    assert.deepEqual(chrome, {duplicateIds: [], tabGroups: 1, headers: 1});
    await harness.record('owner-tab-chrome', chrome);
    const {control, retainedControlRoundTrip, independentDirectControl} = workspaceControl({
      inputs,
      cli: harness.cli,
      choose: harness.choose,
      page,
      selectedAt,
      inside: harness.inside,
      record: harness.record,
      targetInfo: harness.targetInfo,
      ownerURL: harness.ownerURL,
      language,
      root,
    });
    await retainedControlRoundTrip();
    await independentDirectControl();
    for (const locale of [language === 'en' ? 'ko' : 'en', language]) {
      await page.evaluate(`(()=>{const picker=document.querySelector('#app>header select');picker.value='${locale}';picker.dispatchEvent(new Event('change'));})()`);
      await harness.wait(`document.documentElement.lang==='${locale}'`, 'shell picker changes page locale to ' + locale);
    }
    await harness.choose(0);
    await harness.wait(`!document.querySelector('${OWNER_MODES} [data-mode=playback]').disabled`, 'Animate enabled');
    await harness.clickInside(0, OWNER_MODES + ' [data-mode=playback]');
    await harness.wait(`document.querySelector('${OWNER_MODES} [data-mode=playback]').getAttribute('aria-pressed')==='true'`, 'Animate activated');
    await harness.clickInside(0, OWNER_MODES + ' [data-mode=rig]');
    await harness.wait(`document.querySelector('${OWNER_MODES} [data-mode=rig]').getAttribute('aria-pressed')==='true'`, 'Setup activated');
    const unavailableCompare = await page.evaluate(`(()=>{
      const mode=document.querySelector('${OWNER_MODES} [data-mode=compare]');
      return {disabled:mode.disabled,title:mode.title};
    })()`);
    assert.deepEqual(unavailableCompare, {disabled: true, title: localized('No second build supplied: reopen with --compare <built> --reference <video>')});
    await harness.clickInside(0, '[data-inspector="playback"]');
    await harness.wait(`(()=>{const node=document.querySelector('#scrub');return !!node&&!node.disabled;})()`, 'scrub enabled');
    await harness.inside(0, `(()=>{const node=document.querySelector('#scrub');node.value='0.25';node.dispatchEvent(new Event('input',{bubbles:true}));return true;})()`);
    await harness.clickInside(0, '[data-part-list] button');
    await harness.clickInside(0, '[data-inspector="playback"]');
    await harness.clickInside(0, '#zoom-in');
    await harness.clickInside(0, '#stage-comment');
    await harness.waitOnTarget(0, 'Comment panel and tool armed', 'commentArmed');
    const commentHit = await page.evaluate<{point: {x: number; y: number} | null; rasters: unknown[]}>(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>{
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
    await harness.record('comment-hit-probe', commentHit);
    const {point: commentPoint} = commentHit;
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
    await page.mouse('mouseMoved', commentPoint.x, commentPoint.y);
    await page.mouse('mousePressed', commentPoint.x, commentPoint.y);
    await page.mouse('mouseReleased', commentPoint.x, commentPoint.y);
    await harness.waitOnTarget(0, 'current comment composer', 'commentComposer');
    // b433: composer cancels on blur by design (stage-comments.ts:221,227); retain a saved Comment.
    await harness.inside(0, `(()=>{const form=document.querySelector('.stage-comment-composer');form.querySelector('input').value='Synthetic saved comment';form.requestSubmit();return true;})()`);
    await harness.waitOnTarget(0, 'saved Comment list', 'commentSaved');
    await harness.clickInside(0, '[data-inspector="playback"]');
    const snapshotExpression = `({animation:document.querySelector('#animation-select').value,time:document.querySelector('#scrub').value,zoom:document.querySelector('#zoom-value').textContent,part:document.querySelector('#selected-part').textContent,panel:document.querySelector('[data-inspector][aria-pressed="true"], [data-inspector][aria-selected="true"]')?.getAttribute('data-inspector'),comments:[...document.querySelectorAll('.stage-comment-summary')].map(node=>node.textContent),source:document.querySelector('#provenance-rig').textContent})`;
    const saved = await harness.inside<RigSnapshot>(0, snapshotExpression);
    assert.equal(await harness.inside(0, `document.querySelector('#copy-view')===null`), true,
      'the single-rig shell preserves the already retired Copy view control');
    await harness.record('retention-before', saved);
    // Read the actual owner inspection through its existing CLI control locator after the poll converges.
    const controlBefore = await harness.waitForControl('control-before', () => control(0), state => {
      const inspection = state.pages[0]?.inspection;
      return state.pages.length === 1 && !!inspection?.ready && inspection.time === 0.25 &&
        inspection.playing === false && !!inspection.part?.slot && inspection.cameras.rig.zoom !== 1;
    });
    assert.equal(controlBefore.pages.length, 1);
    assert.ok(controlBefore.pages[0]!.inspection.ready);
    assert.equal(controlBefore.pages[0]!.inspection.time, 0.25);
    assert.equal(controlBefore.pages[0]!.inspection.playing, false);
    assert.ok(controlBefore.pages[0]!.inspection.part?.slot, 'an actual part is selected');
    assert.notEqual(controlBefore.pages[0]!.inspection.cameras.rig.zoom, 1, 'custom camera is nondefault');
    assert.equal(saved.panel, 'playback', 'a real current panel is retained');
    await harness.record('control-before', controlBefore);
    await harness.clickInside(0, '#play');
    await harness.waitOnTarget(0, 'playing before hide', 'rigPlaying', localized('Pause'));
    await harness.inside(0, `window.__ownerRig={viewport:document.querySelector('#rig-viewport'),play:document.querySelector('#play'),scrub:document.querySelector('#scrub'),part:document.querySelector('#selected-part')}`);
    await harness.wait('Number(window.__ownerRig.scrub.value)>0.25', 'rig clock advances before switch');
    await harness.choose(1);
    await harness.ready(1, 'synthetic-animation-2');
    await harness.wait(`window.__ownerRig.play.getAttribute('aria-label')===${JSON.stringify(localized('Play'))}`, 'inactive rig paused');
    const inactiveSnapshot = `(()=>{const {viewport,scrub,part}=window.__ownerRig;return {
      connected:viewport.isConnected,time:scrub.value,part:part.textContent
    };})()`;
    const inactive = await page.evaluate<{connected: boolean; time: string; part: string}>(inactiveSnapshot);
    assert.equal(inactive.connected, false, 'inactive rig leaves the live inspection DOM');
    assert.ok(Number(inactive.time) > 0.25, 'the held pose follows actual playback');
    assert.ok(inactive.part, 'the held pose has selected-part details');
    await Bun.sleep(250);
    assert.deepEqual(await page.evaluate(inactiveSnapshot), inactive, 'the detached clock and posed part stay held');
    await harness.choose(0);
    await harness.ready(0, 'synthetic-animation-1');
    const held = await harness.inside<RigSnapshot>(0, snapshotExpression);
    assert.equal(held.time, inactive.time);
    assert.ok(await harness.inside(0, `window.__ownerRig.viewport===document.querySelector('#rig-viewport')`));
    await harness.record('inactive-playback', {paused: true, heldTime: inactive.time, heldPart: inactive.part, detached: true});
    assert.deepEqual(held.comments, saved.comments);
    assert.ok(held.comments.some(text => text.includes('Synthetic saved comment')));
    assert.equal(held.source, saved.source);
    assert.equal(held.zoom, saved.zoom);
    await harness.record('retention-after', held);
    const inactiveTime = Number(inactive.time);
    const controlAfter = await harness.waitForControl('control-after-retention', () => control(0), state => {
      const inspection = state.pages[0]?.inspection;
      return state.pages.length === 1 && !!inspection?.ready && inspection.playing === false &&
        inspection.time !== null && inspection.time > 0.25 && Math.abs(inspection.time - inactiveTime) <= 0.001;
    });
    assert.equal(controlAfter.pages[0]!.pageId, controlBefore.pages[0]!.pageId);
    assert.equal(controlAfter.pages[0]!.revision, controlBefore.pages[0]!.revision);
    assert.deepEqual(controlAfter.pages[0]!.inspection.cameras, controlBefore.pages[0]!.inspection.cameras);
    assert.deepEqual(controlAfter.pages[0]!.inspection.part, controlBefore.pages[0]!.inspection.part);
    assert.equal(controlAfter.sourceHash, controlBefore.sourceHash);
    assert.equal(controlAfter.pages[0]!.inspection.playing, false);
    await harness.record('control-after-retention', controlAfter);
    assert.equal(held.panel, saved.panel);
    assert.equal(held.part, inactive.part, 'reattachment keeps the exact posed part at the held time');
    await writeFile(join(output, 'owner-nine-' + language + '.png'), await page.screenshot());
    await page.evaluate(`window.__ownerDocumentIdentity=document`);
    await harness.open([9]);
    await harness.wait(countTabs(10), 'new tenth target tab');
    assert.ok(await page.evaluate(selectedAt(0)));
    await harness.choose(9);
    await harness.ready(9, 'synthetic-animation-10');
    assert.ok(await page.evaluate(`window.__ownerDocumentIdentity===document`));
    await harness.record('tenth-selection', {noReload: true, noSelectionTheft: true, selectedPosition: 10});
    await harness.open(Array.from({length: 22}, (_, index) => index + 10));
    await harness.wait(countTabs(32), 'admission 32');
    await harness.choose(31);
    await harness.ready(31, 'synthetic-animation-32');
    const refused = await harness.cli(['open', inputs[32]!, '--animation', 'synthetic-animation-33', '--view-only', '--control'], 1);
    assert.ok(refused.stderr.includes('WORKSPACE_TARGET_LIMIT'));
    assert.equal(await page.evaluate(`document.querySelectorAll('${OWNER_TABS}').length`), 32);
    await harness.record('application-capacity', {admitted: 32, selectedTenth: true, selected32nd: true, selectedPosition: 32, target33: 'WORKSPACE_TARGET_LIMIT', hardwareCapacityClaim: false});
    const target = await harness.targetInfo(0);
    const query = await fetch(new URL('api/review?debug=1', target.url));
    const cap = await fetch(new URL('/workspace/api/targets', target.url));
    const negatives = {queryStatus: query.status, query: await query.json(), capStatus: cap.status, cap: await cap.json()};
    assert.equal(negatives.queryStatus, 400);
    assert.equal(negatives.query.error, 'FRONT_QUERY_REFUSED');
    assert.equal(negatives.capStatus, 403);
    await harness.record('declared-negative-controls', negatives);
    await writeFile(join(output, 'owner-32-' + language + '.png'), await page.screenshot());
    const priorOwner = new URL(harness.ownerURL);
    const priorGrant = priorOwner.hash.slice(5);
    const priorList = await (await fetch(priorOwner.origin + '/workspace/api/targets', {
      headers: {'X-Review-Capability': priorGrant},
    })).json() as TargetList;
    await page.evaluate(`window.__restartDocument=document`);
    await harness.stopOwner();
    harness.setOwnerURL('');
    await harness.open([0]);
    const restartedOwner = new URL(harness.ownerURL);
    assert.equal(restartedOwner.origin, priorOwner.origin);
    assert.notEqual(restartedOwner.searchParams.get('workspace'), priorOwner.searchParams.get('workspace'));
    assert.notEqual(restartedOwner.hash, priorOwner.hash);
    await harness.record('restart-navigation-start', {priorOwner: priorOwner.origin, newOwner: restartedOwner.origin});
    const restartedLoader = await harness.navigateWithDeparture(harness.navigationURL());
    await harness.record('restart-navigation-ready', {loaderId: restartedLoader, departureDialogs: harness.departureDialogs});
    assert.ok(restartedLoader, 'restart navigation replaces the document loader');
    assert.ok(await page.evaluate(`window.__restartDocument===undefined`), 'restart replaces the prior document identity');
    await harness.wait(countTabs(32), 'restarted source list');
    const stale = await fetch(restartedOwner.origin + '/workspace/api/targets', {
      headers: {'X-Review-Capability': priorGrant},
    });
    assert.equal(stale.status, 403);
    await stale.body?.cancel();
    const fresh = await fetch(restartedOwner.origin + '/workspace/api/targets', {
      headers: {'X-Review-Capability': restartedOwner.hash.slice(5)},
    });
    assert.equal(fresh.status, 200);
    const restartedList = await fresh.json() as TargetList;
    const sources = (list: TargetList) => list.targets.map(entry => ({key: entry.key, contentHash: entry.contentHash}));
    assert.deepEqual(sources(restartedList), sources(priorList));
    assert.equal(restartedList.incarnation, restartedOwner.searchParams.get('workspace'));
    assert.deepEqual(
      await page.evaluate(`${OWNER_ENTRIES}.map(button=>button.dataset.targetKey)`),
      restartedList.targets.map(entry => entry.key),
    );
    await harness.open([0]);
    await harness.record('same-tab-owner-restart', {
      newLoader: restartedLoader,
      documentReplaced: true,
      sameOrigin: true,
      queryChanged: true,
      grantChanged: true,
      staleGrantStatus: 403,
      freshGrantStatus: 200,
      sourcesRevalidated: restartedList.targets.length,
      repeatedOwnerURLEqual: true,
    });
    await harness.stopOwner();
    await runCompareScenario({harness, inputs, root, output, language, catalog, localized, before});
    assert.deepEqual(await Promise.all(inputs.map(jobInputHashes)), before);
    await harness.record('input-immutability', {unchanged: true, targets: inputs.length});
    assert.equal(harness.events.length, 0, 'unexpected browser exceptions');
    await harness.record('verdict', {status: 'PASS', language, boundary: 'synthetic source CLI browser sample; installed and rigc gates pending'});
  }
} catch (error) {
  primaryError = error;
  await harness.record('verdict', {status: 'RED', error: error instanceof Error ? error.stack : String(error)}).catch(() => {});
  await harness.captureFailureScreenshot();
  throw error;
} finally {
  await harness.teardown(before, primaryError);
}
