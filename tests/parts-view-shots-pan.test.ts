import { describe, expect, test } from 'bun:test';
import {
  assertPartsViewShotState,
  centerPartsViewShot,
  measurePartsViewShot,
  preparePartsViewShot,
} from './helpers/parts-view-shots.ts';
import { atlas, demoSourceBinding } from './helpers/parts-view-shot-fixtures.ts';
import { pageFixture } from './helpers/parts-view-shot-page.ts';

describe('atlas screenshot supported pointer pan', () => {
  for (const language of ['en', 'ko'] as const) {
    test(`${language} centers the complete frame with one clear held-pointer drag and preserves exact controls/source`, async () => {
      const target = { ...atlas, language, source: demoSourceBinding() };
      const fixture = pageFixture(target, 1, { offsetX: 192 });
      await preparePartsViewShot(fixture.page, target);
      const stages: string[] = [];
      const pan = await centerPartsViewShot(fixture.page, target, (_state, stage) => { stages.push(stage); });
      expect(stages).toEqual(['before-pan', 'after-pan']);
      expect(() => assertPartsViewShotState(pan.before, target)).toThrow('PARTS_SHOT_FRAME_CLIPPED');
      const final = await measurePartsViewShot(fixture.page, target);
      expect(final).toEqual(pan.after);
      const frame = final.atlasFrame!;
      expect(frame.envelope.left + frame.envelope.width / 2).toBe(frame.usablePaneRect.left + frame.usablePaneRect.width / 2);
      expect(frame.envelope.top + frame.envelope.height / 2).toBe(frame.usablePaneRect.top + frame.usablePaneRect.height / 2);
      expect([final.zoomX, final.zoomY, final.canvasZoomX, final.canvasZoomY, final.zoomLabel, final.nativeOne])
        .toEqual([4, 4, 4, 4, '400.0%', false]);
      expect([final.mode, final.view, final.language]).toEqual(['atlas', 'page', language]);
      expect(frame.source).toEqual(target.source);
      expect(frame.regions.map(r => [r.name, r.source, r.labelText]))
        .toEqual(pan.before.atlasFrame!.regions.map(r => [r.name, r.source, r.labelText]));
      expect(fixture.mouseEvents.slice(-4)).toEqual([
        { type: 'mouseMoved', ...pan.start },
        { type: 'mousePressed', ...pan.start },
        { type: 'mouseMoved', ...pan.end },
        { type: 'mouseReleased', ...pan.end },
      ]);
      expect(fixture.actions).toEqual(['page', 'native', 'touchStart', 'touchMove', 'touchEnd']);
      expect(fixture.pointerHeld).toBe(false);
    });
  }

  test('oversized width or height refuses by name before pan input', async () => {
    for (const dimensions of [{ canvasWidth: 100 }, { canvasHeight: 45 }]) {
      const fixture = pageFixture(atlas, 1, dimensions);
      await preparePartsViewShot(fixture.page, atlas);
      const inputsBefore = fixture.mouseEvents.length;
      await expect(centerPartsViewShot(fixture.page, atlas)).rejects.toThrow('PARTS_SHOT_FRAME_OVERSIZED');
      expect(fixture.mouseEvents.length).toBe(inputsBefore);
    }
  });

  test('wrong pinch refuses before pan without changing the existing zoom guard', async () => {
    const fixture = pageFixture(atlas, 0.75, { offsetX: 192 });
    await preparePartsViewShot(fixture.page, atlas);
    const inputsBefore = fixture.mouseEvents.length;
    await expect(centerPartsViewShot(fixture.page, atlas)).rejects.toThrow('PARTS_SHOT_ZOOM_MISMATCH');
    expect(fixture.mouseEvents.length).toBe(inputsBefore);
  });

  test('no-op and wrong-direction drags still fail strict final framing and persist after-pan geometry', async () => {
    for (const panScale of [0, -1]) {
      const fixture = pageFixture(atlas, 1, { offsetX: 192, panScale });
      await preparePartsViewShot(fixture.page, atlas);
      const stages: string[] = [];
      await expect(centerPartsViewShot(fixture.page, atlas, (_state, stage) => { stages.push(stage); }))
        .rejects.toThrow('PARTS_SHOT_FRAME_CLIPPED');
      expect(stages).toEqual(['before-pan', 'after-pan']);
      expect(fixture.pointerHeld).toBe(false);
    }
  });

  test('pan cannot hide a changed zoom or Pages selection', async () => {
    for (const change of [
      { options: { panZoomScale: 0.75 }, code: 'PARTS_SHOT_ZOOM_MISMATCH' },
      { options: { panView: 'item' }, code: 'PARTS_SHOT_VIEW_MISMATCH' },
    ]) {
      const fixture = pageFixture(atlas, 1, { offsetX: 192, ...change.options });
      await preparePartsViewShot(fixture.page, atlas);
      await expect(centerPartsViewShot(fixture.page, atlas)).rejects.toThrow(change.code);
      expect(fixture.pointerHeld).toBe(false);
    }
  });

  test('blocked hit targets and a translation without a safe span refuse before input', async () => {
    for (const offsetX of [192, 1000]) {
      const fixture = pageFixture(atlas, 1, { offsetX });
      await preparePartsViewShot(fixture.page, atlas);
      fixture.nodes['rig-viewport'].panBlocked = offsetX === 192;
      const inputsBefore = fixture.mouseEvents.length;
      await expect(centerPartsViewShot(fixture.page, atlas)).rejects.toThrow('PARTS_SHOT_PAN_UNAVAILABLE');
      expect(fixture.mouseEvents.length).toBe(inputsBefore);
    }
  });

  test('a move failure releases the held pointer', async () => {
    const fixture = pageFixture(atlas, 1, { offsetX: 192, failPanMove: true });
    await preparePartsViewShot(fixture.page, atlas);
    await expect(centerPartsViewShot(fixture.page, atlas)).rejects.toThrow('PLANTED_PAN_MOVE_FAILURE');
    expect(fixture.mouseEvents.at(-1)?.type).toBe('mouseReleased');
    expect(fixture.pointerHeld).toBe(false);
  });
});
