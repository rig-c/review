import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {PNG} from 'pngjs';
import type {CompareBinding, CompareResponse} from '../../src/compare.ts';
import {enCatalog} from '../../web/catalog-en.ts';
import {koCatalog} from '../../web/catalog-ko.ts';
import {focusCompareSide} from '../compare-mode-browser.ts';
import {
  countTabs,
  OWNER_MODES,
  type InputHashes,
  type OwnerBrowserHarness,
} from './open-workspace-harness.ts';

interface CompareScenarioOptions {
  harness: OwnerBrowserHarness;
  inputs: string[];
  root: string;
  output: string;
  language: 'en' | 'ko';
  catalog: Record<string, string>;
  localized: (key: string) => string;
  before: InputHashes[];
}

type CompareRenderObservations = {
  language: string;
  renderers: {side: string; label: string; phase: string; kind: string; backend: string}[];
};

export async function runCompareScenario(options: CompareScenarioOptions) {
  const {harness, inputs, root, output, language, catalog, localized, before} = options;
  const {page} = harness;
  // A fresh own workspace admits a normal legacy compare designation through CLI.
  harness.resetWorkspace(join(root, 'compare-state'));
  const compared = await harness.cli([
    'open', inputs[0]!, '--compare', inputs[1]!, '--reference', join(inputs[0]!, 'browser-reference.mp4'),
    '--animation', 'pair-inspect', '--view-only', '--control',
  ]);
  harness.setOwnerURL(new URL(compared.stdout.trim()).href);
  const compareActSelectors = ['#export-json', '#export-markdown', '#send-comments'];
  await page.evaluate(`window.__comparePriorDocument=document`);
  const compareLoader = await harness.navigateWithDeparture(harness.navigationURL());
  assert.ok(compareLoader);
  assert.ok(await page.evaluate(`window.__comparePriorDocument===undefined`));
  await harness.wait(countTabs(1), 'one Compare target');
  await harness.waitOnTarget(0, 'decoded reference and drawn pair', 'pairReady', language);
  const renderObservations = await harness.inside<CompareRenderObservations>(0, `(()=>{
    const trace=JSON.parse(document.querySelector('#trace').textContent);
    return {language:document.documentElement.lang,renderers:['a','b'].map(side=>({side,
      label:document.querySelector('#'+side+'-renderer').textContent,phase:trace.renderers[side].phase,
      kind:trace.renderers[side].raster.kind,backend:trace.renderers[side].raster.backend}))};
  })()`);
  assert.equal(renderObservations.language, language);
  assert.ok(renderObservations.renderers.every(renderer => ['fresh', 'cached'].includes(renderer.kind)));
  const outerModes = OWNER_MODES;
  const waitForMode = (mode: 'rig' | 'playback' | 'compare', name: string, side?: string) =>
    harness.waitOnTarget(0, name, 'pairMode', mode, {rig: 'setup', playback: 'animate', compare: 'compare'}[mode],
      ...(side === undefined ? [] : [side]));
  await waitForMode('compare', 'owner Compare is selected in the shared shell');
  const {entry: compareTarget, url: compareUrl} = await harness.targetInfo(0);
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
    headers: 1,
    brands: 1,
    modeGroups: 1,
    modes: [
      {mode: 'rig', label: localized('Setup'), enabled: true},
      {mode: 'playback', label: localized('Animate'), enabled: true},
      {mode: 'compare', label: localized('Compare'), enabled: true},
    ],
    title: compareTarget.title,
    visibleOwnerLanguage: true,
  }, 'the same shell presents the single Compare title and modes');
  await harness.inside(0, `(()=>{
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
  assert.deepEqual(await harness.inside(0, compareActsIntact), [], 'Compare keeps its original acts in the shared act row');
  const compareSettingsCollapsed = await harness.inside<boolean>(0, `document.querySelector('#settings-body').hidden`);
  if (compareSettingsCollapsed) await harness.clickInside(0, '#settings-toggle');
  assert.ok(await harness.inside(0, `document.querySelector('#settings-panel-language')?.getClientRects().length>0`));
  if (compareSettingsCollapsed) await harness.clickInside(0, '#settings-toggle');
  const otherLocale = language === 'en' ? 'ko' : 'en';
  const compareLocaleAgrees = (locale: 'en' | 'ko') => `(()=>{
    const setup=${JSON.stringify((locale === 'ko' ? koCatalog : enCatalog).Setup)};
    return document.documentElement.lang==='${locale}' && document.querySelector('#app>header select').value==='${locale}' &&
      document.querySelector('#settings-panel-language').value==='${locale}' &&
      document.querySelector('${outerModes} [data-mode=rig]').textContent.trim()===setup;
  })()`;
  for (const locale of [otherLocale, language] as const) {
    await page.evaluate(`(()=>{const picker=document.querySelector('#app>header select');picker.value='${locale}';picker.dispatchEvent(new Event('change'));})()`);
    await harness.wait(compareLocaleAgrees(locale), 'shell picker updates Compare in ' + locale);
    await harness.inside(0, `document.dispatchEvent(new Event('visibilitychange'))`);
    assert.ok(await page.evaluate(compareLocaleAgrees(locale)), 'Settings refresh preserves the owner language');
  }
  const {url: activeUrl} = await harness.targetInfo(0);
  const copied = await harness.inside<string>(0, `(async()=>{
    const original=navigator.clipboard.writeText;
    let value='';
    navigator.clipboard.writeText=async text=>{value=text;};
    try {await document.querySelector('#copy-view').onclick();}
    finally {navigator.clipboard.writeText=original;}
    return value;
  })()`);
  const copyUrl = new URL(copied);
  assert.equal(copyUrl.origin, activeUrl.origin);
  assert.equal(copyUrl.pathname, activeUrl.pathname);
  assert.equal(copyUrl.searchParams.get('input'), activeUrl.searchParams.get('input'));
  assert.equal(copyUrl.searchParams.get('handoff'), activeUrl.searchParams.get('handoff'));
  assert.ok(copyUrl.hash.startsWith('#review='));
  assert.ok(!copyUrl.href.includes('cap='));
  await harness.record('target-bound-copy-view', {path: copyUrl.pathname, sourceHash: copyUrl.searchParams.get('input'), hasView: true});
  await harness.record('compare-render-observations', renderObservations);
  const pair = await harness.inside<{binding: CompareBinding; reference: unknown; trace: unknown}>(
    0,
    `({binding:JSON.parse(document.querySelector('#inspector-compare #provenance-full').textContent),reference:{readyState:document.querySelector('#reference-video').readyState,width:document.querySelector('#reference-video').videoWidth,height:document.querySelector('#reference-video').videoHeight,time:document.querySelector('#reference-video').currentTime},trace:JSON.parse(document.querySelector('#trace').textContent)})`,
  );
  const admitted = await harness.ownerProbe<CompareResponse>(0, 'pairMetadata', new URL('api/compare', compareUrl).href);
  assert.ok(admitted, 'requested target is active: 0');
  assert.deepEqual(pair.binding, admitted.binding, 'Compare provenance matches the bound API response');
  assert.equal(pair.binding.animation, 'pair-inspect');
  const [hashesA, hashesB] = before;
  assert.notEqual(hashesA!['build/skeleton.model.json'], hashesB!['build/skeleton.model.json'], 'fixture has independently identifiable rigs');
  assert.equal(pair.binding.a.reviewedSource.rig?.sha256, hashesA!['build/skeleton.model.json']);
  assert.equal(pair.binding.b.reviewedSource.rig?.sha256, hashesB!['build/skeleton.model.json']);
  assert.equal(pair.binding.reference.sha256, hashesA!['browser-reference.mp4']);
  const pairPaint = {a: await harness.capturePaint(0, '#a-root canvas', 'compare-a'), b: await harness.capturePaint(0, '#b-root canvas', 'compare-b')};
  await harness.record('compare-decoded-paint', {...pair, animation: pair.binding.animation, paint: pairPaint});
  await harness.record('compare-browser', await harness.inside(0, `({title:document.title,renderers:[...document.querySelectorAll('[id*="renderer"]')].map(n=>({id:n.id,text:n.textContent}))})`));
  await harness.clickOwner(`${outerModes} [data-mode="rig"]`, 'Compare Setup mode button');
  await waitForMode('rig', 'Setup changes the active Compare inspection');
  const animateHittable = await page.evaluate(`(()=>{
    const button=document.querySelector('${outerModes} [data-mode="playback"]'),rect=button.getBoundingClientRect();
    return !button.disabled&&button.contains(document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2));
  })()`);
  assert.ok(animateHittable, 'Shared owner Animate control is visible and hittable in Setup');
  await harness.clickInside(0, 'header .mode-switch [data-mode="playback"]');
  await waitForMode('playback', 'Animate changes the active Compare inspection');
  for (const side of ['a', 'b'] as const) {
    await harness.clickOwner(`${outerModes} [data-mode="rig"]`, 'Compare Setup before picking ' + side);
    await waitForMode('rig', 'Compare Setup before picking ' + side);
    const pane = '#' + side + '-viewport';
    assert.ok(await harness.inside(0, `document.querySelector('${pane}')?.getClientRects().length`));
    await harness.inside(0, `(${focusCompareSide})('${side}')`);
    await harness.waitOnTarget(0, 'Compare Setup keeps all panes and the edit side ' + side, 'pairSide', side);
    await harness.clickOwner(`${outerModes} [data-mode="playback"]`, 'Compare Animate after picking ' + side);
    await waitForMode('playback', 'Compare Animate keeps all panes and the edit side ' + side, side);
    // Main pairPaint above retains both actual source canvas pixel checks (#735:8-11 / #741).
  }
  assert.deepEqual(await harness.inside(0, compareActsIntact), [], 'mode and edit-side switches preserve the original act nodes and handlers');
  const inspection = language === 'ko' ? catalog.Inspection : 'inspect';
  const labelPrefix = `${admitted.b.manifest.title} · ${inspection}`;
  const readBuildBLabel = () => harness.ownerProbe<{actual: string; expected: string | null}>(0, 'buildBLabel', labelPrefix);
  await harness.wait(async () => {
    const label = await readBuildBLabel();
    return label && label.expected !== null && label.actual === label.expected;
  }, 'Animate renders the localized Build B label at the inspected frame and time');
  const buildBLabel = await readBuildBLabel();
  assert.ok(buildBLabel, 'requested target is active: 0');
  assert.ok(buildBLabel.expected, 'Build B has an inspected frame and time');
  assert.equal(buildBLabel.actual, buildBLabel.expected, 'Build B label matches its localized inspection, frame and time');
  const provenanceRows = await harness.inside<string[]>(
    0,
    `[...document.querySelectorAll('#inspector-compare #provenance-brief > p')].map(row=>row.textContent)`,
  );
  for (const [index, side] of (['a', 'b'] as const).entries()) {
    const source: CompareBinding['a']['reviewedSource'] = admitted.binding[side].reviewedSource;
    const {packageRevision, rig, motion} = source;
    const expected = localized('{0} · {1} / rig {2} / motion {3}').replace('{0}', side.toUpperCase())
      .replace('{1}', packageRevision).replace('{2}', rig!.sha256.slice(0, 12))
      .replace('{3}', motion?.sha256.slice(0, 12) ?? localized('Not supplied'));
    assert.equal(provenanceRows[index], expected, `Compare shows Build ${side.toUpperCase()} revision and hashes from its bound metadata`);
  }
  await harness.inside(0, `new Promise(resolve=>window.requestAnimationFrame(()=>window.requestAnimationFrame(resolve)))`);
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
  await harness.record('compare-owner-chrome', {
    chrome: compareChrome,
    status: compareStatus,
    mode: 'animate',
    pickedBuild: 'b',
    viewport: [compareWidth, compareHeight],
    modeSync: 'shared shell',
  });
  await harness.open([0]);
  await harness.wait(countTabs(2), 'Compare and single rig share the workspace');
  await harness.clickInside(0, '#play');
  await harness.waitOnTarget(0, 'Pair B playing', 'pairPlaying');
  await harness.inside(0, `window.__retainedPair={media:document.querySelector('#reference-video'),trace:document.querySelector('#trace'),
    viewport:document.querySelector('#b-viewport'),editor:window.rigReviewEditor}`);
  await harness.choose(1);
  await harness.ready(1, 'synthetic-animation-1');
  const pairHold = await page.evaluate<{time: number; paused: boolean; inactive: boolean}>(`({time:window.__retainedPair.media.currentTime,paused:window.__retainedPair.media.paused,
    inactive:!window.__retainedPair.viewport.isConnected&&window.rigReviewEditor!==window.__retainedPair.editor})`);
  assert.ok(pairHold.paused && pairHold.inactive, 'inactive Pair pauses and does not own active input');
  await Bun.sleep(250);
  assert.equal(await page.evaluate(`window.__retainedPair.media.currentTime`), pairHold.time);
  await harness.choose(0);
  assert.ok(await harness.inside(0, `window.__retainedPair.viewport===document.querySelector('#b-viewport')
    && document.querySelector('#reference-video').paused && window.rigReviewEditor===window.__retainedPair.editor`));
  await harness.record('inactive-pair-playback', pairHold);
  if (compareSettingsCollapsed) await harness.clickInside(0, '#settings-toggle');
  assert.ok(await harness.inside(0, `document.querySelector('#settings-panel-language')?.getClientRects().length>0`));
  for (const locale of [otherLocale, language] as const) {
    await harness.inside(0, `(()=>{const picker=document.querySelector('#settings-panel-language');picker.value='${locale}';
      picker.dispatchEvent(new window.Event('change',{bubbles:true}));})()`);
    await harness.wait(compareLocaleAgrees(locale), 'Pair Settings picker updates the owner in ' + locale);
    await harness.choose(1);
    await harness.wait(`document.documentElement.lang==='${locale}' && document.querySelector('#app>header select').value==='${locale}'`,
      'retained rig uses the new page language');
    await harness.choose(0);
  }
  if (compareSettingsCollapsed) await harness.clickInside(0, '#settings-toggle');
  assert.deepEqual(await harness.inside(0, compareActsIntact), [], 'Compare act nodes and handlers survive mode, locale, and target changes');
  await harness.record('compare-language-agreement', {outerPicker: true, innerPicker: true, settingsRefresh: true, retainedRig: true});
}
