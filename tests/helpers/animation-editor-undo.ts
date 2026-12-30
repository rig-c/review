import type { CdpSession } from './animation-editor-cdp.ts';

export async function checkUndoAndOverlappingBones(session: CdpSession) {
  // Slice 4c Browser Verification:
  // 1. PR #260 Finding 1: Real Shift-click with a 150 ms press-release hold does not undo itself on click.
  // 2. PR #260 Finding 2: Two separate group moves and two separate stage bone drags undo one gesture at a time.
  // 3. Eye Defect 1: Overlapping bone points on stage prioritize editable bones (head over head_up on tilt)
  //    and click-to-cycle reaches the next overlapping editable bone (head -> head_ctl on smile).
  // 4. Eye Defect 2: Box-drag selection has zero browser text selection, transparent fill, and z-index below keys.
  // -------------------------------------------------------------------------
  const slice4cSetup = await session.evaluate<{
    k01: { x: number; y: number };
    k11: { x: number; y: number };
    k21: { x: number; y: number };
    lane0Left: number;
    lane0Width: number;
  }>(`(async () => {
      const ed = window.rigReviewEditor;
      await ed.animation.reset();
      const animSelect = document.getElementById('animation-select');
      animSelect.value = 'tilt';
      animSelect.dispatchEvent(new Event('change'));
      document.querySelector('[data-animation-view="timeline"]').click();
      document.querySelector('[data-animation-zoom="1"]').click();
      const lanes = document.querySelector('.animation-lanes');
      lanes.scrollTop = 0;
      lanes.scrollLeft = 0;
      await new Promise((r) => setTimeout(r, 35));
      const centerOf = (sel) => {
        const r = document.querySelector(sel).getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      };
      const lane0 = document.querySelector('.animation-lane[data-source-track="0"] .animation-key-lane').getBoundingClientRect();
      return {
        k01: centerOf('.animation-key[data-source-track="0"][data-key-index="1"]'),
        k11: centerOf('.animation-key[data-source-track="1"][data-key-index="1"]'),
        k21: centerOf('.animation-key[data-source-track="2"][data-key-index="1"]'),
        lane0Left: lane0.left,
        lane0Width: lane0.width,
      };
    })()`);

  // 1. PR #260 Finding 1: Real Shift-click with 150 ms hold between mousePressed and mouseReleased
  await session.dispatchMouseEvent({ type: 'mousePressed', x: slice4cSetup.k01.x, y: slice4cSetup.k01.y, button: 'left', buttons: 1 });
  await Bun.sleep(150);
  await session.dispatchMouseEvent({ type: 'mouseReleased', x: slice4cSetup.k01.x, y: slice4cSetup.k01.y, button: 'left', buttons: 0 });

  await session.dispatchMouseEvent({ type: 'mousePressed', x: slice4cSetup.k11.x, y: slice4cSetup.k11.y, button: 'left', buttons: 1, modifiers: 8 });
  await Bun.sleep(150);
  await session.dispatchMouseEvent({ type: 'mouseReleased', x: slice4cSetup.k11.x, y: slice4cSetup.k11.y, button: 'left', buttons: 0, modifiers: 8 });
  const shiftHoldCountAfterAdd = await session.evaluate<number>('window.rigReviewEditor.animation.selectedKeys().length');

  await session.dispatchMouseEvent({ type: 'mousePressed', x: slice4cSetup.k21.x, y: slice4cSetup.k21.y, button: 'left', buttons: 1, modifiers: 8 });
  await Bun.sleep(150);
  await session.dispatchMouseEvent({ type: 'mouseReleased', x: slice4cSetup.k21.x, y: slice4cSetup.k21.y, button: 'left', buttons: 0, modifiers: 8 });
  const shiftHoldCountAfterThird = await session.evaluate<number>('window.rigReviewEditor.animation.selectedKeys().length');

  await session.dispatchMouseEvent({ type: 'mousePressed', x: slice4cSetup.k11.x, y: slice4cSetup.k11.y, button: 'left', buttons: 1, modifiers: 8 });
  await Bun.sleep(150);
  await session.dispatchMouseEvent({ type: 'mouseReleased', x: slice4cSetup.k11.x, y: slice4cSetup.k11.y, button: 'left', buttons: 0, modifiers: 8 });
  const shiftHoldCountAfterToggleOff = await session.evaluate<number>('window.rigReviewEditor.animation.selectedKeys().length');

  // 2a. PR #260 Finding 2 (group moves): Two separate group drags on [(0,1), (2,1)], then Undo op twice
  // Drag 1: move key (0,1) from 0.35s to 0.39s (+0.04s)
  const drag1X = slice4cSetup.lane0Left + (0.39 / 1.6) * slice4cSetup.lane0Width;
  await session.dispatchMouseEvent({ type: 'mousePressed', x: slice4cSetup.k01.x, y: slice4cSetup.k01.y, button: 'left', buttons: 1 });
  await session.dispatchMouseEvent({ type: 'mouseMoved', x: drag1X, y: slice4cSetup.k01.y, button: 'left', buttons: 1 });
  await session.dispatchMouseEvent({ type: 'mouseReleased', x: drag1X, y: slice4cSetup.k01.y, button: 'left', buttons: 0 });

  // Drag 2: move key (0,1) from 0.39s to 0.43s (+0.04s)
  const drag2X = slice4cSetup.lane0Left + (0.43 / 1.6) * slice4cSetup.lane0Width;
  await session.dispatchMouseEvent({ type: 'mousePressed', x: drag1X, y: slice4cSetup.k01.y, button: 'left', buttons: 1 });
  await session.dispatchMouseEvent({ type: 'mouseMoved', x: drag2X, y: slice4cSetup.k01.y, button: 'left', buttons: 1 });
  await session.dispatchMouseEvent({ type: 'mouseReleased', x: drag2X, y: slice4cSetup.k01.y, button: 'left', buttons: 0 });

  const twoGroupDragsUndo = await session.evaluate<{
    timesAfterDrag2: number[];
    timesAfterUndo1: number[];
    opsAfterUndo1: number;
    timesAfterUndo2: number[];
    opsAfterUndo2: number;
    rotBeforeStageDrag1: number;
    headPickAt035: { x: number; y: number };
    headUpPickAt035: { x: number; y: number };
    topHitBoneOnTilt: string;
    headZIndexOnTilt: number;
    headUpZIndexOnTilt: number;
  }>(`(async () => {
      const ed = window.rigReviewEditor;
      const readTimes = () => {
        const trs = ed.animation.overlaid().tracks;
        const t0 = Math.round(trs.find((t) => t.target === 'head' && t.name === 'rotate').keys[1].time * 1000) / 1000;
        const t2 = Math.round(trs.find((t) => t.target === 'chest' && t.name === 'rotate').keys[1].time * 1000) / 1000;
        return [t0, t2];
      };
      const timesAfterDrag2 = readTimes();
      document.querySelector('[data-animation-undo-op]').click();
      const timesAfterUndo1 = readTimes();
      const opsAfterUndo1 = ed.animation.ops().length;
      document.querySelector('[data-animation-undo-op]').click();
      const timesAfterUndo2 = readTimes();
      const opsAfterUndo2 = ed.animation.ops().length;

      // Seek to t=0.35s on tilt and inspect overlapping head / head_up bone points
      document.querySelector('[data-stage-pose-mode="rotate"]').click();
      const scrub = document.getElementById('scrub');
      scrub.value = '0.35';
      scrub.dispatchEvent(new Event('input'));
      await new Promise((r) => setTimeout(r, 25));
      const rotBeforeStageDrag1 = Math.round(ed.bone('head').rotationX * 100) / 100;
      const headEl = document.querySelector('.animation-bone-pick[data-bone="head"]');
      const headUpEl = document.querySelector('.animation-bone-pick[data-bone="head_up"]');
      const hr = headEl.getBoundingClientRect();
      const hur = headUpEl.getBoundingClientRect();
      const cx = hr.left + hr.width / 2;
      const cy = hr.top + hr.height / 2;
      const topHit = document.elementFromPoint(cx, cy);
      return {
        timesAfterDrag2,
        timesAfterUndo1,
        opsAfterUndo1,
        timesAfterUndo2,
        opsAfterUndo2,
        rotBeforeStageDrag1,
        headPickAt035: { x: cx, y: cy },
        headUpPickAt035: { x: hur.left + hur.width / 2, y: hur.top + hur.height / 2 },
        topHitBoneOnTilt: topHit?.getAttribute('data-bone') ?? '',
        headZIndexOnTilt: Number(getComputedStyle(headEl).zIndex) || 0,
        headUpZIndexOnTilt: Number(getComputedStyle(headUpEl).zIndex) || 0,
      };
    })()`);

  // 2b & 3a. PR #260 Finding 2 (stage drags) + Eye Defect 1 (overlapping head_up vs head on tilt):
  // Drag twice at head_up's exact center on tilt at t=0.35s -> reaches head (not head_up!), and Undo op steps back 1 drag at a time!
  const hp = twoGroupDragsUndo.headUpPickAt035;
  await session.dispatchMouseEvent({ type: 'mousePressed', x: hp.x, y: hp.y, button: 'left', buttons: 1 });
  await session.dispatchMouseEvent({ type: 'mouseMoved', x: hp.x + 20, y: hp.y - 12, button: 'left', buttons: 1 });
  await session.dispatchMouseEvent({ type: 'mouseReleased', x: hp.x + 20, y: hp.y - 12, button: 'left', buttons: 0 });
  const rotAfterStageDrag1 = await session.evaluate<number>('Math.round(window.rigReviewEditor.bone("head").rotationX * 100) / 100');

  await session.dispatchMouseEvent({ type: 'mousePressed', x: hp.x, y: hp.y, button: 'left', buttons: 1 });
  await session.dispatchMouseEvent({ type: 'mouseMoved', x: hp.x + 45, y: hp.y - 30, button: 'left', buttons: 1 });
  await session.dispatchMouseEvent({ type: 'mouseReleased', x: hp.x + 45, y: hp.y - 30, button: 'left', buttons: 0 });

  const stageOverlapAndTwoDrags = await session.evaluate<{
    rotAfterStageDrag2: number;
    rotAfterStageUndo1: number;
    opsAfterStageUndo1: number;
    rotAfterStageUndo2: number;
    opsAfterStageUndo2: number;
    smileHeadCenter: { x: number; y: number };
    smileInitialTopBone: string;
  }>(`(async () => {
      const ed = window.rigReviewEditor;
      const rotAfterStageDrag2 = Math.round(ed.bone('head').rotationX * 100) / 100;
      document.querySelector('[data-animation-undo-op]').click();
      const rotAfterStageUndo1 = Math.round(ed.bone('head').rotationX * 100) / 100;
      const opsAfterStageUndo1 = ed.animation.ops().length;
      document.querySelector('[data-animation-undo-op]').click();
      const rotAfterStageUndo2 = Math.round(ed.bone('head').rotationX * 100) / 100;
      const opsAfterStageUndo2 = ed.animation.ops().length;

      // Clear bone selection back to Whole rig before switching to 'smile' clip at t=0s where head (track 6), head_ctl (track 7), and head_up (no track) overlap at the exact same point
      document.querySelector('[data-animation-pane="tree"] button')?.click();
      const animSelect = document.getElementById('animation-select');
      animSelect.value = 'smile';
      animSelect.dispatchEvent(new Event('change'));
      const scrub = document.getElementById('scrub');
      scrub.value = '0';
      scrub.dispatchEvent(new Event('input'));
      await new Promise((r) => setTimeout(r, 30));
      const headEl = document.querySelector('.animation-bone-pick[data-bone="head"]');
      const hr = headEl.getBoundingClientRect();
      const cx = hr.left + hr.width / 2;
      const cy = hr.top + hr.height / 2;
      const topEl = document.elementFromPoint(cx, cy);
      return {
        rotAfterStageDrag2,
        rotAfterStageUndo1,
        opsAfterStageUndo1,
        rotAfterStageUndo2,
        opsAfterStageUndo2,
        smileHeadCenter: { x: cx, y: cy },
        smileInitialTopBone: topEl?.getAttribute('data-bone') ?? '',
      };
    })()`);

  // 3b. Eye Defect 1 (click-to-cycle overlapping editable bones on smile):
  // First click at smileHeadCenter selects 'head'; second click at the same point cycles to 'head_ctl' and promotes it to z-index 500;
  // then dragging at smileHeadCenter poses 'head_ctl.rotate' (track 7)!
  const sc = stageOverlapAndTwoDrags.smileHeadCenter;
  await session.dispatchMouseEvent({ type: 'mousePressed', x: sc.x, y: sc.y, button: 'left', buttons: 1 });
  await session.dispatchMouseEvent({ type: 'mouseReleased', x: sc.x, y: sc.y, button: 'left', buttons: 0 });
  const afterFirstOverlapClick = await session.evaluate<{ selectedBone: string; topBone: string }>(`(() => {
      const selectedBone = document.getElementById('animation-inspection')?.dataset.selectedName ?? '';
      const topEl = document.elementFromPoint(${sc.x}, ${sc.y});
      return { selectedBone, topBone: topEl?.getAttribute('data-bone') ?? '' };
    })()`);

  await session.dispatchMouseEvent({ type: 'mousePressed', x: sc.x, y: sc.y, button: 'left', buttons: 1 });
  await session.dispatchMouseEvent({ type: 'mouseReleased', x: sc.x, y: sc.y, button: 'left', buttons: 0 });
  const afterSecondOverlapClick = await session.evaluate<{ selectedBone: string; topBone: string; headCtlZIndex: number }>(`(() => {
      const selectedBone = document.getElementById('animation-inspection')?.dataset.selectedName ?? '';
      const topEl = document.elementFromPoint(${sc.x}, ${sc.y});
      const ctlEl = document.querySelector('.animation-bone-pick[data-bone="head_ctl"]');
      return {
        selectedBone,
        topBone: topEl?.getAttribute('data-bone') ?? '',
        headCtlZIndex: ctlEl ? Number(getComputedStyle(ctlEl).zIndex) || 0 : 0,
      };
    })()`);

  await session.dispatchMouseEvent({ type: 'mousePressed', x: sc.x, y: sc.y, button: 'left', buttons: 1 });
  await session.dispatchMouseEvent({ type: 'mouseMoved', x: sc.x + 25, y: sc.y - 15, button: 'left', buttons: 1 });
  await session.dispatchMouseEvent({ type: 'mouseReleased', x: sc.x + 25, y: sc.y - 15, button: 'left', buttons: 0 });
  const afterCycledOverlapDrag = await session.evaluate<{ ops: any[] }>(`(() => {
      const ed = window.rigReviewEditor.animation;
      const ops = ed.ops();
      ed.clearPending();
      return { ops };
    })()`);

  if (
    shiftHoldCountAfterAdd !== 2 ||
    shiftHoldCountAfterThird !== 3 ||
    shiftHoldCountAfterToggleOff !== 2 ||
    twoGroupDragsUndo.timesAfterDrag2[0] !== 0.43 ||
    twoGroupDragsUndo.timesAfterDrag2[1] !== 0.58 ||
    twoGroupDragsUndo.timesAfterUndo1[0] !== 0.39 ||
    twoGroupDragsUndo.timesAfterUndo1[1] !== 0.54 ||
    twoGroupDragsUndo.opsAfterUndo1 !== 2 ||
    twoGroupDragsUndo.timesAfterUndo2[0] !== 0.35 ||
    twoGroupDragsUndo.timesAfterUndo2[1] !== 0.5 ||
    twoGroupDragsUndo.opsAfterUndo2 !== 0 ||
    Math.hypot(
      twoGroupDragsUndo.headPickAt035.x - twoGroupDragsUndo.headUpPickAt035.x,
      twoGroupDragsUndo.headPickAt035.y - twoGroupDragsUndo.headUpPickAt035.y,
    ) > 0.01 ||
    twoGroupDragsUndo.topHitBoneOnTilt !== 'head' ||
    twoGroupDragsUndo.headZIndexOnTilt <= twoGroupDragsUndo.headUpZIndexOnTilt ||
    rotAfterStageDrag1 === twoGroupDragsUndo.rotBeforeStageDrag1 ||
    stageOverlapAndTwoDrags.rotAfterStageDrag2 === rotAfterStageDrag1 ||
    stageOverlapAndTwoDrags.rotAfterStageUndo1 !== rotAfterStageDrag1 ||
    stageOverlapAndTwoDrags.opsAfterStageUndo1 !== 1 ||
    stageOverlapAndTwoDrags.rotAfterStageUndo2 !== twoGroupDragsUndo.rotBeforeStageDrag1 ||
    stageOverlapAndTwoDrags.opsAfterStageUndo2 !== 0 ||
    stageOverlapAndTwoDrags.smileInitialTopBone !== 'head' ||
    afterFirstOverlapClick.selectedBone !== 'head' ||
    afterFirstOverlapClick.topBone !== 'head' ||
    afterSecondOverlapClick.selectedBone !== 'head_ctl' ||
    afterSecondOverlapClick.topBone !== 'head_ctl' ||
    afterSecondOverlapClick.headCtlZIndex !== 500 ||
    afterCycledOverlapDrag.ops.length !== 1 ||
    afterCycledOverlapDrag.ops[0].track !== 7
  ) {
    throw new Error(
      `Slice 4c browser verification failed: ${JSON.stringify(
          {
            shiftHoldCountAfterAdd,
            shiftHoldCountAfterThird,
            shiftHoldCountAfterToggleOff,
            twoGroupDragsUndo,
            rotAfterStageDrag1,
            stageOverlapAndTwoDrags,
            afterFirstOverlapClick,
            afterSecondOverlapClick,
            afterCycledOverlapDrag,
          },
          null,
          2,
        )}`,
    );
  }

  return {
    shiftHoldCountAfterAdd,
    shiftHoldCountAfterThird,
    shiftHoldCountAfterToggleOff,
    twoGroupDragsUndo,
    rotAfterStageDrag1,
    stageOverlapAndTwoDrags,
    afterFirstOverlapClick,
    afterSecondOverlapClick,
    afterCycledOverlapDrag,
  };
}
