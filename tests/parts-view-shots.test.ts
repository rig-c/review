import { describe, expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import type { InputCdpSession } from './parts-explorer-browser.ts';
import {
  clickPartsViewControl,
  measurePartsViewShot,
  preparePartsViewShot,
  type PartsViewShotState,
} from './helpers/parts-view-shots.ts';
import { atlas, demoSourceBinding, parts, targets } from './helpers/parts-view-shot-fixtures.ts';
import { pageFixture } from './helpers/parts-view-shot-page.ts';

describe('parts screenshot normal controls', () => {
  for (const target of targets) {
    test(`${target.mode}/${target.language} uses native reset then an exact one-pointer pinch`, async () => {
      const fixture = pageFixture(target);
      await preparePartsViewShot(fixture.page, target);
      const state = await measurePartsViewShot(fixture.page, target);
      expect(state.zoomX).toBe(target.zoom);
      expect(fixture.actions).toEqual([
        target.mode === 'parts' ? 'footprints' : 'page', 'native', 'touchStart', 'touchMove', 'touchEnd',
      ]);
      expect(fixture.touches[1]![0]).toEqual(fixture.touches[0]![0]);
      expect(fixture.touches[1]![1]!.x - fixture.touches[1]![0]!.x).toBe(32 * target.zoom);
    });
  }
  test('measurePartsViewShot refuses a wrong-pinch fixture with PARTS_SHOT_ZOOM_MISMATCH', async () => {
    for (const target of targets) {
      const fixture = pageFixture(target, 0.75);
      await preparePartsViewShot(fixture.page, target);
      await expect(measurePartsViewShot(fixture.page, target)).rejects.toThrow('PARTS_SHOT_ZOOM_MISMATCH');
    }
  });
  test('measurePartsViewShot persists raw geometry to callback before throwing PARTS_SHOT_FRAME_CLIPPED', async () => {
    const fixture = pageFixture(atlas, 1, { offsetX: 192 });
    await preparePartsViewShot(fixture.page, atlas);
    let persisted: PartsViewShotState | undefined;
    await expect(measurePartsViewShot(fixture.page, { ...atlas, source: demoSourceBinding() }, raw => {
      persisted = raw;
    })).rejects.toThrow('PARTS_SHOT_FRAME_CLIPPED');
    expect(persisted).toBeDefined();
    expect(persisted?.atlasFrame?.envelope.right).toBeGreaterThan(persisted?.atlasFrame?.usablePaneRect.right ?? 0);
    expect(persisted?.atlasFrame?.source?.sourceHash).toBe(demoSourceBinding().sourceHash);
  });
  test('missing and disabled controls refuse before input', async () => {
    const fixture = pageFixture(parts);
    await expect(clickPartsViewControl(fixture.page, '#absent')).rejects.toThrow('PARTS_SHOT_CONTROL_MISSING');
    fixture.nodes['native-one'].disabled = true;
    await expect(clickPartsViewControl(fixture.page, '#native-one')).rejects.toThrow('PARTS_SHOT_CONTROL_UNAVAILABLE');
    expect(fixture.actions).toEqual([]);
    expect(fixture.mouseEvents).toEqual([]);
    fixture.nodes['native-one'].disabled = false;
    await clickPartsViewControl(fixture.page, '#native-one');
    expect(fixture.mouseEvents.map(event => event.type)).toEqual(['mouseMoved', 'mousePressed', 'mouseReleased']);
    expect(fixture.actions).toEqual(['native']);
  });
});

test('#614 actual comment mark refuses old pins and controls before press and accepts one empty-pane start',async()=>{
  const source=await readFile('tests/parts-comments-browser.ts','utf8');
  const begin=source.indexOf('const camera='),end=source.indexOf('const commentState=',begin);
  const camera=new Function(source.slice(begin,end)+';return camera;')() as string;
  const markBegin=source.indexOf('async function mark('),markEnd=source.indexOf('\nasync function atlasClick',markBegin);
  const code=new Bun.Transpiler({loader:'ts',target:'bun'}).transformSync(source.slice(markBegin,markEnd));
  const mark=new Function('camera','assert','wait',code+';return mark;')(camera,
    (value:unknown,message:string)=>{if(!value)throw Error(message);},()=>{throw Error('UNEXPECTED_COMPOSER_WAIT');}) as
    (page:InputCdpSession,from:{x:number;y:number},to:{x:number;y:number},summary:string,onStart:(state:any)=>void)=>Promise<void>;
  for(const blockedClass of ['stage-comment-pin stage-comment-ui','control','outside']){
    const fixture=pageFixture(parts);fixture.nodes['rig-root'].style.transform='1';
    const target={tagName:'BUTTON',id:'old-target',className:blockedClass,closest:()=>target};
    fixture.nodes['rig-viewport'].contains=(node:unknown)=>node===fixture.nodes['rig-viewport']||node===target;
    if(blockedClass==='outside')fixture.nodes['rig-viewport'].panBlocked=true;
    else fixture.nodes['rig-viewport'].hitTarget=target;
    let observed:any;
    await expect(mark(fixture.page,{x:12,y:12},{x:25,y:24},'guard',state=>{observed=state;})).rejects.toThrow('PARTS_COMMENT_DRAG_START_BLOCKED');
    expect(observed.hit.allowed).toBe(false);
    expect(fixture.mouseEvents.map(event=>event.type)).toEqual(['mouseMoved']);
    expect(fixture.actions).toEqual([]);
  }
  const fixture=pageFixture(parts);fixture.nodes['rig-root'].style.transform='1';
  const originalMouse=fixture.page.mouse.bind(fixture.page);
  fixture.page.mouse=async(type,x,y,delta)=>{await originalMouse(type,x,y,delta);if(type==='mousePressed')throw Error('CONTROLLED_ALLOWED_PRESS');};
  let observed:any;
  await expect(mark(fixture.page,{x:25,y:24},{x:12,y:12},'guard',state=>{observed=state;})).rejects.toThrow('CONTROLLED_ALLOWED_PRESS');
  expect(observed.hit.allowed).toBe(true);
  expect(observed.from).toEqual({x:25,y:24});expect(observed.to).toEqual({x:12,y:12});
  expect(fixture.mouseEvents.map(event=>event.type)).toEqual(['mouseMoved','mousePressed']);
});
