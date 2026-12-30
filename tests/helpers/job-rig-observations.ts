import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import type {InputCdpSession} from '../parts-explorer-browser.ts';
import type {ControlNumericCamera} from '../../src/control.ts';
import {fullyVisible, visibilityGeometry} from './walk-visibility.ts';

// Read only the public numeric observation. No internal screen state, altered bundle or act injection.
export const cameraExpression = `JSON.parse(document.getElementById('view-coordinates').textContent).cameras.rig`;
export const draftExpression = `Object.entries(localStorage).filter(([key])=>key.startsWith('rig-review-draft/1:'))
  .map(([key,value])=>({key,draft:JSON.parse(value)}))`;
export const readyExpression = `!document.body.inert && !!document.querySelector('#stage-comment-list') &&
  !!document.querySelector('#rig-root canvas') && !!document.querySelector('#send-comments:not([hidden])') &&
  !!document.querySelector('#view-coordinates')?.textContent &&
  !!JSON.parse(document.querySelector('#view-coordinates').textContent).cameras.rig`;

export function sameCamera(actual: ControlNumericCamera, expected: ControlNumericCamera, name: string) {
  assert.equal(actual.space, expected.space, name + ' space');
  assert.ok(Math.abs(actual.zoom - expected.zoom) < 1e-7, name + ' zoom');
  assert.ok(Math.abs(actual.center.x - expected.center.x) < 1e-7 &&
    Math.abs(actual.center.y - expected.center.y) < 1e-7, name + ' center');
  assert.deepEqual(actual.viewport, expected.viewport, name + ' viewport');
}

export function rigObservations(page: InputCdpSession, lang: 'en' | 'ko', out: string, noAskLine: string,
  wait: (expression: string, name: string) => Promise<void>,
  record: (key: string, value: unknown) => Promise<void>) {
  const camera = () => page.evaluate<ControlNumericCamera>(cameraExpression);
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
    if (!pendingAct) await wait(`document.getElementById('workspace-act-row')?.hidden===false&&!document.getElementById('save')&&!document.getElementById('review-status')&&!document.getElementById('send-comments').hidden&&document.getElementById('workspace-ask-headline').textContent===${JSON.stringify(noAskLine)}`, name + '.act-row-complete');
    const state = await page.evaluate<{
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
    await writeFile(join(out, name + '.png'), await page.screenshot());
    return state;
  }
  return {camera, settled, screen};
}
