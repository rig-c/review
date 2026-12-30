import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CdpSession } from './animation-editor-cdp.ts';
import { captureDockEvidence } from './animation-editor-panel.ts';

export async function checkOperationLimitAndScrolling(
  session: CdpSession,
  screenshotDir: string | null,
  slice3bDockCheck: { visibleLanesAfterUserResize: number },
) {
  // Bar 7 + Slice 3c Bar 3 & Bar 4 on 'hello': U2 measurement (MAX_ANIMATION_OPS = 200 on 'hello': 16 tracks × 115 keys = 1,840 keys),
  // visible lanes >= 3 after user resizing (#781), and ANIMATION_OPS_TOO_MANY + dense-track refusal readable in full with 0 px shift!
  const bar7Result = await session.evaluate<{
    totalTracks: number;
    editableTracks: number;
    readOnlyTracks: number;
    visibleHelloLanesAfterUserResize: number;
    layout: { dock: unknown; lanes: unknown; ruler: unknown; laneRects: unknown[] };
    move115Ok: boolean;
    move115OpsCount: number;
    move196Ok: boolean;
    move196OpsCount: number;
    move210Ok: boolean;
    move210Error: string;
    move230Ok: boolean;
    move230Error: string;
    move1610Ok: boolean;
    move1610Error: string;
    opsAfterRefusals: number;
    opsCapRefusalReadableInFull: boolean;
    denseTrackBadgeReadableInFull: boolean;
    stageShiftPxOnCapRefusal: number;
    lanesShiftPxOnCapRefusal: number;
  }>(`(async () => {
      const ed = window.rigReviewEditor;
      // Reset to clean state before measuring on hello
      await ed.animation.reset();
      const animSelect = document.getElementById('animation-select');
      animSelect.value = 'hello';
      animSelect.dispatchEvent(new Event('change'));
      await new Promise((r) => setTimeout(r, 40));

      const rectOf = (sel) => {
        const r = document.querySelector(sel).getBoundingClientRect();
        return { left: r.left, top: r.top, width: r.width, height: r.height };
      };
      const deltaOf = (a, b) =>
        Math.round(
          Math.max(
            Math.abs(a.left - b.left),
            Math.abs(a.top - b.top),
            Math.abs(a.width - b.width),
            Math.abs(a.height - b.height),
          ) * 100,
        ) / 100;

      const stageBefore = rectOf('#stage-layout');
      const lanesBefore = rectOf('.animation-lanes');
      const dockBox = document.querySelector('.inspector').getBoundingClientRect();
      const lanesBox = document.querySelector('.animation-lanes').getBoundingClientRect();
      const rulerBox = document.querySelector('[data-animation-ruler]').getBoundingClientRect();
      const visibleBottom = Math.min(lanesBox.bottom, dockBox.bottom);
      const allHelloLanes = [...document.querySelectorAll('.animation-lanes .animation-lane, .animation-lanes .animation-readonly-lane')];
      const visibleHelloLanesAfterUserResize = allHelloLanes.filter((el) => {
        const lr = el.getBoundingClientRect();
        return lr.height > 0 && lr.top >= rulerBox.bottom - 1.5 && lr.bottom <= visibleBottom + 1.5;
      }).length;

      const clss = ed.animation.tracks();
      const editable = clss.filter((c) => c.editable);
      const readOnly = clss.filter((c) => !c.editable);

      // 1. Move 1 editable track (115 keys <= 200)
      const sel115 = Array.from({ length: 115 }, (_, k) => ({ track: editable[0].trackIndex, key: k }));
      const res115 = ed.animation.moveSelection(sel115, 0.005);
      const move115OpsCount = ed.animation.ops().length;
      ed.animation.clearPending();

      // 2. Move 14-frame window across all 14 editable tracks (14 × 14 = 196 keys <= 200)
      const sel196 = editable.flatMap((et) =>
        Array.from({ length: 14 }, (_, i) => ({ track: et.trackIndex, key: 10 + i })),
      );
      const res196 = ed.animation.moveSelection(sel196, 0.005);
      const move196OpsCount = ed.animation.ops().length;
      ed.animation.clearPending();

      // 3. Move 15-frame window across all 14 editable tracks (14 × 15 = 210 keys > 200) -> refused
      const sel210 = editable.flatMap((et) =>
        Array.from({ length: 15 }, (_, i) => ({ track: et.trackIndex, key: 10 + i })),
      );
      const res210 = ed.animation.moveSelection(sel210, 0.005);

      // 4. Move 2 full editable tracks (2 × 115 = 230 keys > 200) -> refused
      const sel230 = [editable[0], editable[1]].flatMap((et) =>
        Array.from({ length: 115 }, (_, k) => ({ track: et.trackIndex, key: k })),
      );
      const res230 = ed.animation.moveSelection(sel230, 0.005);

      // 5. Move all 14 editable tracks (14 × 115 = 1,610 keys > 200) -> refused
      const sel1610 = editable.flatMap((et) =>
        Array.from({ length: 115 }, (_, k) => ({ track: et.trackIndex, key: k })),
      );
      const res1610 = ed.animation.moveSelection(sel1610, 0.005);

      const stageDuring = rectOf('#stage-layout');
      const lanesDuring = rectOf('.animation-lanes');
      const statusEl = document.querySelector('[data-animation-editor-status]');
      const dockStatusEl = document.querySelector('.animation-dock-status');
      const badgeEl = document.querySelector('[data-readonly-badge]');
      const opsCapRefusalReadableInFull =
        !!statusEl &&
        getComputedStyle(statusEl).textOverflow !== 'ellipsis' &&
        statusEl.scrollWidth <= statusEl.clientWidth + 1 &&
        statusEl.scrollHeight <= statusEl.clientHeight + 2 &&
        dockStatusEl.scrollHeight <= dockStatusEl.clientHeight + 2;
      const denseTrackBadgeReadableInFull =
        !!badgeEl &&
        getComputedStyle(badgeEl).textOverflow !== 'ellipsis' &&
        badgeEl.scrollWidth <= badgeEl.clientWidth + 1 &&
        badgeEl.scrollHeight <= badgeEl.clientHeight + 2;

      return {
        totalTracks: clss.length,
        editableTracks: editable.length,
        readOnlyTracks: readOnly.length,
        visibleHelloLanesAfterUserResize,
        layout: { dock: rectOf('.inspector'), lanes: lanesBefore, ruler: rectOf('[data-animation-ruler]'), laneRects: allHelloLanes.slice(0, 4).map((el) => ({top: el.getBoundingClientRect().top, bottom: el.getBoundingClientRect().bottom})) },
        move115Ok: res115.ok,
        move115OpsCount,
        move196Ok: res196.ok,
        move196OpsCount,
        move210Ok: res210.ok,
        move210Error: res210.error ?? '',
        move230Ok: res230.ok,
        move230Error: res230.error ?? '',
        move1610Ok: res1610.ok,
        move1610Error: res1610.error ?? '',
        opsAfterRefusals: ed.animation.ops().length,
        opsCapRefusalReadableInFull,
        denseTrackBadgeReadableInFull,
        stageShiftPxOnCapRefusal: deltaOf(stageBefore, stageDuring),
        lanesShiftPxOnCapRefusal: deltaOf(lanesBefore, lanesDuring),
      };
    })()`);

  if (screenshotDir) {
    await writeFile(join(screenshotDir, 'slice3c-dock-hello-1600x1000.png'), await session.screenshot());
    await captureDockEvidence(session, screenshotDir, 'post-apply-hello');
  }

  if (
    // Keep row visibility checks on the user-sized panel, including the post-Apply clip.
    slice3bDockCheck.visibleLanesAfterUserResize < 3 ||
    bar7Result.totalTracks !== 16 ||
    bar7Result.editableTracks !== 14 ||
    bar7Result.readOnlyTracks !== 2 ||
    bar7Result.visibleHelloLanesAfterUserResize < 3 ||
    !bar7Result.move115Ok ||
    bar7Result.move115OpsCount !== 115 ||
    !bar7Result.move196Ok ||
    bar7Result.move196OpsCount !== 196 ||
    bar7Result.move210Ok !== false ||
    !bar7Result.move210Error.startsWith('ANIMATION_OPS_TOO_MANY:') ||
    bar7Result.move230Ok !== false ||
    !bar7Result.move230Error.startsWith('ANIMATION_OPS_TOO_MANY:') ||
    bar7Result.move1610Ok !== false ||
    !bar7Result.move1610Error.startsWith('ANIMATION_OPS_TOO_MANY:') ||
    bar7Result.opsAfterRefusals !== 0 ||
    !bar7Result.opsCapRefusalReadableInFull ||
    !bar7Result.denseTrackBadgeReadableInFull ||
    bar7Result.stageShiftPxOnCapRefusal !== 0 ||
    bar7Result.lanesShiftPxOnCapRefusal !== 0
  ) {
    throw new Error(`Bar 7 / Slice 3c Bar 3/4 verification failed (user-resized visible rows: ${slice3bDockCheck.visibleLanesAfterUserResize}): ${JSON.stringify(bar7Result, null, 2)}`);
  }

  // Slice 3b Bar 3, Bar 4, Bar 9 on 'hello' (16 lanes × 115 keys):
  // - Test horizontal zoom 4×, internal lane vertical & horizontal scroll, sticky ruler at top, sticky track head at left.
  // - Test dragging the dock separator (.workspace-inspectorHeight) upward by 70px and verify dock + lanes height grow and preference saves.
  const sepBefore = await session.evaluate<{
    sepX: number;
    sepY: number;
    dockHeightBefore: number;
    lanesHeightBefore: number;
  }>(`(() => {
      const sep = document.querySelector('.workspace-inspectorHeight');
      const r = sep.getBoundingClientRect();
      const dock = document.querySelector('.inspector').getBoundingClientRect();
      const lanes = document.querySelector('.animation-lanes').getBoundingClientRect();
      return {
        sepX: r.left + r.width / 2,
        sepY: r.top + r.height / 2,
        dockHeightBefore: Math.round(dock.height),
        lanesHeightBefore: Math.round(lanes.height),
      };
    })()`);

  await session.dispatchMouseEvent({ type: 'mousePressed', x: sepBefore.sepX, y: sepBefore.sepY, button: 'left', buttons: 1 });
  await session.dispatchMouseEvent({ type: 'mouseMoved', x: sepBefore.sepX, y: sepBefore.sepY - 70, button: 'left', buttons: 1 });
  await session.dispatchMouseEvent({ type: 'mouseReleased', x: sepBefore.sepX, y: sepBefore.sepY - 70, button: 'left', buttons: 0 });

  const slice3bHelloResult = await session.evaluate<{
    totalRenderedLanes: number;
    zoomLevel: number;
    lanesScrollTop: number;
    lanesScrollLeft: number;
    inspectorScrollTop: number;
    rulerStickyTopDiffPx: number;
    headStickyLeftDiffPx: number;
    lastLaneVisibleInLanesBox: boolean;
    dockHeightBefore: number;
    dockHeightAfter: number;
    lanesHeightBefore: number;
    lanesHeightAfter: number;
    savedInspectorHeight: number;
  }>(`(async () => {
      const ed = window.rigReviewEditor.animation;
      // Click 4× horizontal zoom button
      const zoom4Btn = document.querySelector('[data-animation-zoom="4"]');
      zoom4Btn.click();
      ed.selectKey(0, 10);
      await new Promise((r) => setTimeout(r, 40));

      const lanes = document.querySelector('.animation-lanes');
      const allLanes = [...lanes.querySelectorAll('.animation-lane, .animation-readonly-lane')];
      // Scroll lanes vertically to bottom and horizontally by 160px
      lanes.scrollTop = lanes.scrollHeight;
      lanes.scrollLeft = 160;
      await new Promise((r) => setTimeout(r, 20));

      const lanesRect = lanes.getBoundingClientRect();
      const rulerRect = lanes.querySelector('[data-animation-ruler]').getBoundingClientRect();
      const lastLane = allLanes.at(-1);
      const lastLaneRect = lastLane.getBoundingClientRect();
      const lastHeadRect = lastLane.querySelector('[data-lane-head]').getBoundingClientRect();
      const dockRect = document.querySelector('.inspector').getBoundingClientRect();
      const inspPanel = document.querySelector('[data-inspector-panel="playback"]');
      const savedPrefs = JSON.parse(localStorage.getItem('rig-review-preferences/1') || '{}');

      return {
        totalRenderedLanes: allLanes.length,
        zoomLevel: ed.zoom(),
        lanesScrollTop: Math.round(lanes.scrollTop),
        lanesScrollLeft: Math.round(lanes.scrollLeft),
        inspectorScrollTop: inspPanel?.scrollTop ?? -1,
        rulerStickyTopDiffPx: Math.round(Math.abs(rulerRect.top - lanesRect.top) * 100) / 100,
        headStickyLeftDiffPx: Math.round(Math.abs(lastHeadRect.left - lanesRect.left) * 100) / 100,
        lastLaneVisibleInLanesBox: lastLaneRect.bottom <= lanesRect.bottom + 2 && lastLaneRect.top >= lanesRect.top,
        dockHeightBefore: ${sepBefore.dockHeightBefore},
        dockHeightAfter: Math.round(dockRect.height),
        lanesHeightBefore: ${sepBefore.lanesHeightBefore},
        lanesHeightAfter: Math.round(lanesRect.height),
        savedInspectorHeight: Math.round(savedPrefs?.panels?.inspectorHeight ?? 0),
      };
    })()`);

  if (
    slice3bHelloResult.totalRenderedLanes !== 16 ||
    slice3bHelloResult.zoomLevel !== 4 ||
    slice3bHelloResult.lanesScrollTop <= 0 ||
    slice3bHelloResult.lanesScrollLeft <= 0 ||
    slice3bHelloResult.inspectorScrollTop !== 0 ||
    slice3bHelloResult.rulerStickyTopDiffPx > 2 ||
    slice3bHelloResult.headStickyLeftDiffPx > 2 ||
    !slice3bHelloResult.lastLaneVisibleInLanesBox ||
    slice3bHelloResult.dockHeightAfter < slice3bHelloResult.dockHeightBefore + 50 ||
    slice3bHelloResult.lanesHeightAfter < slice3bHelloResult.lanesHeightBefore + 50 ||
    slice3bHelloResult.savedInspectorHeight !== slice3bHelloResult.dockHeightAfter
  ) {
    throw new Error(`Slice 3b Bar 3/4/9 hello verification failed: ${JSON.stringify(slice3bHelloResult, null, 2)}`);
  }

  if (screenshotDir) {
    const helloPng = await session.screenshot();
    await writeFile(join(screenshotDir, 'slice3-hello-cap-refusal.png'), helloPng);
    await writeFile(join(screenshotDir, 'slice3b-dock-hello-1600x1000.png'), helloPng);
  }

  return { bar7Result, slice3bHelloResult };
}
