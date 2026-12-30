import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {PNG} from 'pngjs';
import type {ControlNumericCamera} from '../../src/control.ts';
import {jobHash} from '../../src/job-api.ts';
import {type JobPublishedChestLandmark} from '../../src/job-contract.ts';
import {clickPartsViewControl as click} from './parts-view-shots.ts';
import {realJobWindowFixture} from './job-window-fixture.ts';
import {type InputCdpSession} from '../parts-explorer-browser.ts';

export type BrowserMode = 'with-comment' | 'mesh-only' | 'no-mesh' | 'stale-draft' | 'chest-only' | 'chest-optional' | 'chest-readonly';
type BrowserFixtureModel = {
  stage: {x: number; y: number; width: number; height: number};
  bones: {name: string; parent?: string; x?: number; y?: number}[];
  skins: {name: string; attachments: {mesh: {mesh: {vertices: {xy: number[]}}}}}[];
  pages: {name: string; regions: object[]}[];
  animations: {name: string; bones: {name: string; timelines: {name: string; keys: {time: number; value: number}[]}[]}[]}[];
};

const chestPoseX = 7;
export const correctedApex: [number, number] = [49, 41];

export async function createFixture(mode: BrowserMode) {
  const seededChest = mode === 'chest-only' || mode === 'chest-optional';
  let fetchCapability: string | undefined;
  const fixture = await realJobWindowFixture(seededChest ? {
    installWriterBinding: binding => { fetchCapability = binding.fetchCapability; },
  } : {});
  try {
    const path = join(fixture.input.root, 'out/skeleton.model.json');
    const model: BrowserFixtureModel = await Bun.file(path).json();
    // Match the editor's crop mapping without mutating the checked-in viewport fixture.
    model.stage.x = -model.stage.width / 2;
    const bone = model.bones.find(item => item.name === 'mesh');
    assert.ok(bone);
    bone.y = 24;
    const entry = model.skins.find(skin => skin.name === 'default')?.attachments.mesh.mesh;
    assert.ok(entry);
    if (mode === 'mesh-only') {
      // A larger textured mesh makes the real fixed-camera still exceed 256 KiB.
      Object.assign(bone, {x: 0, y: 32});
      entry.vertices.xy = entry.vertices.xy.map(coordinate => coordinate * 2.4);
      const size = 512, png = new PNG({width: size, height: size});
      let seed = 952;
      for (let i = 0; i < png.data.length; i++) {
        seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
        png.data[i] = i % 4 === 3 ? 255 : seed & 255;
      }
      const page = model.pages.find(row => row.name === 'mesh.png');
      assert.ok(page?.regions[0]);
      Object.assign(page, {width: size, height: size});
      Object.assign(page.regions[0], {width: size, height: size, originalWidth: size, originalHeight: size});
      await writeFile(join(fixture.input.root, 'out/mesh.png'), PNG.sync.write(png));
    }
    const {width, height} = model.stage;
    let chestSeed: JobPublishedChestLandmark | undefined;
    if (seededChest) {
      // The carrier moves with a chest bone by a known amount at the paused inspection frame.
      model.bones.splice(model.bones.indexOf(bone), 0, {name: 'chest', parent: 'root'});
      bone.parent = 'chest';
      const inspect = model.animations.find(animation => animation.name === 'inspect');
      assert.ok(inspect);
      inspect.bones.push({name: 'chest', timelines: [{name: 'translatex', keys: [{time: 0, value: 0},
        {time: 0.5, value: chestPoseX}, {time: 1, value: 0}]}]});
      const bust: JobPublishedChestLandmark['bust'] = {apex_r: [50.25, 39.5], apex_l: [66.5, 39.5],
        ...(mode === 'chest-only' ? {cleavage: [58.5, 38.25]} : {}), alpha: 0.46, clearance: 2.6};
      const configPath = 'out/mesh-config.json';
      const config = JSON.stringify({meshes: {mesh: {contour: {bust}}}});
      const configHash = jobHash(config);
      await writeFile(join(fixture.input.root, configPath), config);
      chestSeed = {slot: 'mesh', skin: 'default', attachment: 'mesh', basis: 'setup',
        source: {hash: jobHash(JSON.stringify(entry)), frame: {width, height}, configHash}, bust};
      const context = fixture.input.getContext();
      fixture.input.setContext({...context, files: [...context.files, {path: configPath, sha256: configHash}],
        chestLandmarks: [chestSeed]});
    }
    await writeFile(path, JSON.stringify(model));
    const publication = await fixture.publish();
    assert.deepEqual(publication.chestLandmarks, chestSeed ? [chestSeed] : undefined);
    const owner = (language: 'en' | 'ko') => {
      const url = new URL(fixture.host.ownerUrl);
      url.searchParams.set('lang', language);
      return url.href;
    };
    return {...fixture, owner, entry, publication, stage: model.stage, chestSeed, fetchCapability};
  } catch (error) {
    await fixture.close();
    throw error;
  }
}

type LandmarkFields = {
  apex_r: [string, string]; apex_l: [string, string]; cleavage: [string, string];
  alpha: string; clearance: string;
};

export function readLandmarkFields(screen: InputCdpSession): Promise<LandmarkFields> {
  return screen.evaluate<LandmarkFields>(`(() => {
    const value = id => document.getElementById('lm-' + id).value;
    const point = key => [value(key + '-x'), value(key + '-y')];
    return {apex_r: point('apex_r'), apex_l: point('apex_l'), cleavage: point('cleavage'),
      alpha: value('alpha'), clearance: value('clearance')};
  })()`);
}

export async function placePosedApex(screen: InputCdpSession, stage: BrowserFixtureModel['stage']) {
  await click(screen, '[data-mode="playback"]');
  await screen.evaluate<void>(`(() => {
    const animation = document.querySelector('#animation-select');
    animation.value = 'inspect';
    animation.dispatchEvent(new Event('change', {bubbles: true}));
    const scrub = document.querySelector('#scrub');
    scrub.value = '0.5';
    scrub.dispatchEvent(new Event('input', {bubbles: true}));
  })()`);
  await click(screen, '[data-landmark="apex_r"]');
  const {animation, time, camera, overlay} = await screen.evaluate<{
    animation: string; time: number; camera: ControlNumericCamera | null;
    overlay: {left: number; top: number; width: number; height: number};
  }>(`(() => ({animation: document.querySelector('#animation-select').value,
    time: Number(document.querySelector('#scrub').value),
    camera: JSON.parse(document.querySelector('#view-coordinates').textContent).cameras.rig,
    overlay: document.querySelector('#rig-overlay').getBoundingClientRect().toJSON()}))()`);
  assert.equal(animation, 'inspect');
  assert.equal(time, 0.5);
  assert.equal(camera?.space, 'world');
  // Project the known setup point plus the fixture's independently authored pose translation.
  const scale = camera.viewport.width / camera.visible.width;
  const worldX = stage.x + correctedApex[0] + chestPoseX;
  const worldY = stage.y + stage.height - correctedApex[1];
  const x = overlay.left + camera.viewport.width / 2 + (worldX - camera.center.x) * scale;
  const y = overlay.top + camera.viewport.height / 2 - (worldY - camera.center.y) * scale;
  assert.ok(x > overlay.left && x < overlay.left + overlay.width && y > overlay.top && y < overlay.top + overlay.height);
  await screen.mouse('mouseMoved', x, y);
  await screen.mouse('mousePressed', x, y);
  await screen.mouse('mouseReleased', x, y);
}
