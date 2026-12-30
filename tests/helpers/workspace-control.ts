import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {join} from 'node:path';
import {launchCdpSession, type InputCdpSession} from '../parts-explorer-browser.ts';
import {WORKSPACE_TARGET_DOMAIN} from '../../src/open-workspace-contract.ts';
import type {ControlInspection, ControlReceipt} from '../../src/control.ts';

interface ControlHost {
  inputs: string[];
  cli(args: string[]): Promise<{stdout: string}>;
  choose(index: number): Promise<unknown>;
  page: InputCdpSession;
  selectedAt(index: number): string;
  inside<T>(index: number, expression: string): Promise<T>;
  record(name: string, value: unknown): Promise<void>;
  targetInfo(index: number): Promise<{entry: {key: string}; url: URL}>;
  ownerURL: string;
  language: 'en' | 'ko';
  root: string;
}

type ControlPage = {pageId: string; revision: number; inspection: ControlInspection};

export function workspaceControl(host: ControlHost) {
  const {inputs,cli,choose,page,selectedAt,inside,record,targetInfo,ownerURL,language,root}=host;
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
    assert.ok(await page.evaluate(selectedAt(1)));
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
    assert.ok(await page.evaluate(selectedAt(1)));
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
      assert.ok(await page.evaluate(selectedAt(0)));
      await direct.goto('about:blank');
    } finally {await direct.close();}
    const after = await controlPage(0);
    assert.equal(after.pageId,ownerPage.pageId,'direct close leaves the owner control page available');
    assert.equal(after.revision,ownerPage.revision);
    await record('independent-direct-control',{directPageId:independentId,ownerPageId:ownerPage.pageId,ownerRevision:after.revision});
  }

  return {control,retainedControlRoundTrip,independentDirectControl};
}
