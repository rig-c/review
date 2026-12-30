import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CdpSession } from './compare-mode-cdp.ts';
import { activeBottomTabs, requireAnimationControl, focusCompareSide } from './compare-mode-controls.ts';

interface Pose { x:number; y:number; rotationX:number }

export async function editPair(session:CdpSession) {
    // Slice 4c (#235): Per-side keyed animation editing in Compare mode on Side B while Side A stays untouched:
    // - Pick Build B in Animate mode, reset Build B to clean baseline, seek to t = 0.5s.
    // - Edit key time & value on track 0 (rigid.translatex), drag curve handle in Curves view on track 1 (rigid.rotate),
    //   and drag bone 'rigid' on #b-viewport stage in Pose: Rotate mode.
    // - Verify Side A's stage pose, pending ops, and applied record stay untouched across side switches.
    // - Run Apply · Rebuild on Side B (/api/compare/b/rebuild), verify Math.fround parity (maxFroundDiff === 0) and Side A untouched.
    // - Run Undo op on Side B to return to baseline.
    const compareAnimPreDrag = await session.evaluate<{
      aPoseBaseline: Pose;
      bPoseBaseline: Pose;
      aModelHashBaseline: string;
      curveHandle1Center: { x: number; y: number };
    }>(`(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const ed = window.rigReviewEditor;
      const focusSide = ${focusCompareSide};
      const control = ${requireAnimationControl};
      control('.mode-switch [data-mode="playback"]').click();
      await sleep(60);
      // #838 retains the last selected block; editing starts on the existing Timeline tab.
      const timeline = control('${activeBottomTabs} button[data-block-target="animation-dock"]');
      timeline.click();
      await sleep(30);
      const dockHidden = control('#animation-dock').hidden;
      const selected = timeline.getAttribute('aria-selected');
      if (dockHidden || selected !== 'true') {
        throw new Error('COMPARE_TIMELINE_TAB_NOT_VISIBLE ' + JSON.stringify({ dockHidden, selected, disabled: timeline.disabled }));
      }
      focusSide('b');
      await sleep(80);
      const wholeBtn = document.querySelector('[data-part-whole]');
      if (wholeBtn && wholeBtn.getAttribute('aria-pressed') !== 'true') {
        wholeBtn.click();
        await sleep(60);
      }
      await ed.reset('b');
      if (ed.pickedSide() !== 'b') throw Error('COMPARE_ANIMATION_RESET_EDIT_SIDE');
      await ed.animation.reset();
      await sleep(60);

      const scrub = control('#scrub');
      scrub.value = '0.5';
      scrub.dispatchEvent(new Event('input', { bubbles: true }));
      await sleep(60);

      const aPoseBaseline = ed.bone('rigid', 'a');
      const bPoseBaseline = ed.bone('rigid', 'b');
      const aModelHashBaseline = ed.stage('a').modelHash;

      // 1. Edit key time & value on track 0 (rigid.translatex key 1: 0.5s -> 0.55s, value 12 -> 24)
      ed.animation.selectKey(0, 1);
      ed.animation.setKeyTime(0, 1, 0.55);
      ed.animation.setKeyValue(0, 1, 0, 24);

      // 2. Switch to Curves view, select track 1 key 0 (rigid.rotate segment 0..0.5s), set cubic mode, and get handle 1 center
      control('#animation-inspection [data-animation-view="curve"]').click();
      await sleep(40);
      ed.animation.selectKey(1, 0);
      const easeSel = control('#animation-inspection [data-curve-ease]');
      easeSel.value = 'cubic';
      easeSel.dispatchEvent(new Event('change'));
      await sleep(30);
      const handle = control('#animation-inspection [data-curve-handle="1"]');
      handle.scrollIntoView({ block: 'center', inline: 'nearest' });
      const h1 = handle.getBoundingClientRect();
      const hit = document.elementFromPoint(h1.left + h1.width / 2, h1.top + h1.height / 2);
      if (!handle.contains(hit)) {
        throw new Error('COMPARE_CURVE_HANDLE_NOT_HITTABLE ' + JSON.stringify({ rect: h1, hit: hit?.outerHTML.slice(0, 120) }));
      }
      return {
        aPoseBaseline,
        bPoseBaseline,
        aModelHashBaseline,
        curveHandle1Center: { x: h1.left + h1.width / 2, y: h1.top + h1.height / 2 },
      };
    })()`);

    // Drag curve handle 1 on Build B
    const chx = compareAnimPreDrag.curveHandle1Center.x;
    const chy = compareAnimPreDrag.curveHandle1Center.y;
    await session.dispatchMouseEvent({ type: 'mousePressed', x: chx, y: chy, button: 'left', buttons: 1 });
    await session.dispatchMouseEvent({ type: 'mouseMoved', x: chx + 18, y: chy - 16, button: 'left', buttons: 1 });
    await session.dispatchMouseEvent({ type: 'mouseReleased', x: chx + 18, y: chy - 16, button: 'left', buttons: 0 });

    const compareAnimStagePre = await session.evaluate<{
      rigidPickCenterB: { x: number; y: number };
    }>(`(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const control = ${requireAnimationControl};
      control('#animation-inspection [data-animation-view="timeline"]').click();
      control('#inspector-playback').scrollTop = 0;
      const layerBones = control('#layer-bones');
      if (!layerBones.checked) layerBones.click();
      control('#animation-inspection [data-stage-pose-mode="rotate"]').click();
      const scrub = control('#scrub');
      scrub.value = '0.5';
      scrub.dispatchEvent(new Event('input', { bubbles: true }));
      await sleep(40);
      const target = control('#b-viewport .animation-bone-pick[data-bone="rigid"]');
      const pick = target.getBoundingClientRect();
      const hit = document.elementFromPoint(pick.left + pick.width / 2, pick.top + pick.height / 2);
      if (!target.contains(hit)) {
        throw new Error('COMPARE_BONE_PICK_NOT_HITTABLE ' + JSON.stringify({ rect: pick, hit: hit?.outerHTML.slice(0, 120) }));
      }
      return {
        rigidPickCenterB: { x: pick.left + pick.width / 2, y: pick.top + pick.height / 2 },
      };
    })()`);

    // 3. Drag bone 'rigid' on #b-viewport stage in Pose: Rotate mode
    const bpx = compareAnimStagePre.rigidPickCenterB.x;
    const bpy = compareAnimStagePre.rigidPickCenterB.y;
    await session.dispatchMouseEvent({ type: 'mousePressed', x: bpx, y: bpy, button: 'left', buttons: 1 });
    await session.dispatchMouseEvent({ type: 'mouseMoved', x: bpx + 24, y: bpy - 18, button: 'left', buttons: 1 });
    await session.dispatchMouseEvent({ type: 'mouseReleased', x: bpx + 24, y: bpy - 18, button: 'left', buttons: 0 });

    const compareAnimationEditCheck = await session.evaluate<{
      bOpsBeforeSwitch: unknown[];
      bPosePreviewAt05: Pose;
      aPoseDuringBPreviewAt05: Pose;
      aOpsWhenSwitchedToA: number;
      aHasPreviewWhenSwitchedToA: boolean;
      bOpsWhenSwitchedBackToB: number;
      bHasPreviewWhenSwitchedBackToB: boolean;
      windowScrollY: number;
      inspectorScrollTop: number;
      toolbarGapPx: number;
      deleteKeyRightClipPx: number;
    }>(`(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const ed = window.rigReviewEditor;
      const focusSide = ${focusCompareSide};
      const control = ${requireAnimationControl};
      const scrub = control('#scrub');
      scrub.value = '0.5';
      scrub.dispatchEvent(new Event('input', { bubbles: true }));
      await sleep(30);

      const bOpsBeforeSwitch = ed.animation.ops();
      const bPosePreviewAt05 = ed.bone('rigid', 'b');
      const aPoseDuringBPreviewAt05 = ed.bone('rigid', 'a');

      // Switch picker to Build A -> verify Build A has 0 pending ops and no preview
      focusSide('a');
      await sleep(60);
      const aOpsWhenSwitchedToA = ed.animation.ops().length;
      const aHasPreviewWhenSwitchedToA = ed.animation.hasPreview();

      // Switch picker back to Build B -> verify Build B retains its pending ops and preview
      focusSide('b');
      await sleep(60);
      const bOpsWhenSwitchedBackToB = ed.animation.ops().length;
      const bHasPreviewWhenSwitchedBackToB = ed.animation.hasPreview();
      ed.animation.selectKey(1, 1);

      const insp = document.getElementById('inspector-playback');
      if (insp) insp.scrollTop = 0;
      const lanes = document.querySelector('#animation-inspection .animation-lanes');
      if (lanes) lanes.scrollTop = 0;
      await sleep(30);

      const moveBtn = control('#animation-inspection [data-stage-pose-mode="translate"]').getBoundingClientRect();
      const undoBtn = control('#animation-inspection [data-animation-undo-op]').getBoundingClientRect();
      const delKeyBtn = control('#animation-inspection [data-delete-key]').getBoundingClientRect();
      const keyInsp = control('#animation-inspection [data-key-inspector]').getBoundingClientRect();
      const toolbarGapPx = Math.round((undoBtn.left - moveBtn.right) * 100) / 100;
      const deleteKeyRightClipPx = Math.max(0, Math.round((delKeyBtn.right - keyInsp.right) * 100) / 100);

      return {
        bOpsBeforeSwitch,
        bPosePreviewAt05,
        aPoseDuringBPreviewAt05,
        aOpsWhenSwitchedToA,
        aHasPreviewWhenSwitchedToA,
        bOpsWhenSwitchedBackToB,
        bHasPreviewWhenSwitchedBackToB,
        windowScrollY: window.scrollY,
        inspectorScrollTop: insp ? insp.scrollTop : -1,
        toolbarGapPx,
        deleteKeyRightClipPx,
      };
    })()`);

    const screenshotDir = process.env.SCREENSHOT_DIR || null;
    if (screenshotDir) {
      await mkdir(screenshotDir, { recursive: true });
      await writeFile(join(screenshotDir, 'slice4c-compare-side-b-1440x900.png'), await session.screenshot());
      const beforeLanguage=await session.evaluate<string>(`JSON.stringify({side:window.rigReviewEditor.pickedSide?.(),a:window.rigReviewEditor.stage('a'),b:window.rigReviewEditor.stage('b'),ops:window.rigReviewEditor.animation.ops(),time:document.getElementById('scrub').value})`);
      await session.evaluate(`(()=>{const s=document.getElementById('settings-language');s.value='ko';s.dispatchEvent(new Event('change'))})()`);
      await writeFile(join(screenshotDir,'compare-stage3-ko.png'),await session.screenshot());
      await session.evaluate(`(()=>{const s=document.getElementById('settings-language');s.value='en';s.dispatchEvent(new Event('change'))})()`);
      const afterLanguage=await session.evaluate<string>(`JSON.stringify({side:window.rigReviewEditor.pickedSide?.(),a:window.rigReviewEditor.stage('a'),b:window.rigReviewEditor.stage('b'),ops:window.rigReviewEditor.animation.ops(),time:document.getElementById('scrub').value})`);
      if(beforeLanguage!==afterLanguage)throw new Error('COMPARE_LANGUAGE_STATE_LOST');

    }

    const compareAnimationApplyAndUndoCheck = await session.evaluate<{
      bAppliedSchema: string;
      bAppliedOpsCount: number;
      aAppliedAfterBApply: unknown;
      maxFroundDiffOnB: number;
      aPoseDeltaAfterBApply: number;
      bOpsAfterUndoAll: number;
      bHasPreviewAfterUndoAll: boolean;
      bPoseDeltaAfterUndoAllVsBaseline: number;
      aModelHashAfterAll: string;
      bOpsAfterConcurrentAReset: number;
      bHasPreviewAfterConcurrentAReset: boolean;
      aAppliedAfterConcurrentReset: unknown;
      aOpsAfterConcurrentReset: number;
    }>(`(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const ed = window.rigReviewEditor;
      const scrub = document.getElementById('scrub');
      const focusSide = ${focusCompareSide};
      const seekTo = async (t) => {
        scrub.value = String(t);
        scrub.dispatchEvent(new Event('input', { bubbles: true }));
        await sleep(25);
      };

      const sampleTimes = [0, 0.25, 0.5, 0.55, 0.8];
      const bPreviewPoses = [];
      for (const t of sampleTimes) {
        await seekTo(t);
        const b = ed.bone('rigid', 'b');
        bPreviewPoses.push([Math.fround(b.x), Math.fround(b.y), Math.fround(b.rotationX)]);
      }

      // Click Apply · Rebuild on Build B
      if (ed.pickedSide() !== 'b') throw Error('COMPARE_ANIMATION_APPLY_EDIT_SIDE');
      await ed.animation.apply();
      const bStage = ed.stage('b');
      const aStage = ed.stage('a');

      let maxFroundDiffOnB = 0;
      for (let i = 0; i < sampleTimes.length; i++) {
        await seekTo(sampleTimes[i]);
        const b = ed.bone('rigid', 'b');
        const cur = [Math.fround(b.x), Math.fround(b.y), Math.fround(b.rotationX)];
        for (let k = 0; k < cur.length; k++) {
          const diff = Math.abs(bPreviewPoses[i][k] - cur[k]);
          if (diff > maxFroundDiffOnB) maxFroundDiffOnB = diff;
        }
      }

      await seekTo(0.5);
      const aAfterApply = ed.bone('rigid', 'a');
      const aBase = ${JSON.stringify(compareAnimPreDrag.aPoseBaseline)};
      const bBase = ${JSON.stringify(compareAnimPreDrag.bPoseBaseline)};
      const aPoseDeltaAfterBApply = Math.hypot(
        aAfterApply.x - aBase.x,
        aAfterApply.y - aBase.y,
        aAfterApply.rotationX - aBase.rotationX,
      );

      // Click [data-animation-undo-op] until ops().length === 0
      const undoBtn = document.querySelector('#animation-inspection [data-animation-undo-op]');
      while (ed.animation.ops().length > 0 && undoBtn && !undoBtn.disabled) {
        undoBtn.click();
      }
      await seekTo(0.5);
      const bOpsAfterUndoAll = ed.animation.ops().length;
      const bHasPreviewAfterUndoAll = ed.animation.hasPreview();
      const bAfterUndoAll = ed.bone('rigid', 'b');
      const bPoseDeltaAfterUndoAllVsBaseline = Math.hypot(
        Math.fround(bAfterUndoAll.x) - Math.fround(bBase.x),
        Math.fround(bAfterUndoAll.y) - Math.fround(bBase.y),
        Math.fround(bAfterUndoAll.rotationX) - Math.fround(bBase.rotationX),
      );

      // Reset Build B back to inspected build before testing PR #262 Finding 2 concurrent reset
      if (ed.pickedSide() !== 'b') throw Error('COMPARE_ANIMATION_RESET_EDIT_SIDE');
      await ed.animation.reset();

      // PR #262 Finding 2: Apply on Build A, start reset() on Build A, switch to Build B during the reset await
      // and make a pending edit on Build B -> Build B's pending edit must survive and Build A must end with 0 ops.
      focusSide('a');
      await sleep(30);
      ed.animation.setKeyValue(1, 1, 0, 19);
      await ed.animation.apply();
      if (ed.pickedSide() !== 'a') throw Error('COMPARE_CONCURRENT_RESET_EDIT_SIDE');
      const resetAPromise = ed.animation.reset();
      focusSide('b');
      ed.animation.setKeyValue(1, 1, 0, 27);
      await resetAPromise;
      const bOpsAfterConcurrentAReset = ed.animation.ops().length;
      const bHasPreviewAfterConcurrentAReset = ed.animation.hasPreview();
      const aAppliedAfterConcurrentReset = ed.stage('a').applied;
      focusSide('a');
      await sleep(20);
      const aOpsAfterConcurrentReset = ed.animation.ops().length;
      focusSide('b');
      await ed.animation.reset();

      return {
        bAppliedSchema: bStage.applied?.schema ?? '',
        bAppliedOpsCount: bStage.applied?.ops?.length ?? 0,
        aAppliedAfterBApply: aStage.applied,
        maxFroundDiffOnB,
        aPoseDeltaAfterBApply: Math.round(aPoseDeltaAfterBApply * 1000) / 1000,
        bOpsAfterUndoAll,
        bHasPreviewAfterUndoAll,
        bPoseDeltaAfterUndoAllVsBaseline: Math.round(bPoseDeltaAfterUndoAllVsBaseline * 1000) / 1000,
        aModelHashAfterAll: ed.stage('a').modelHash,
        bOpsAfterConcurrentAReset,
        bHasPreviewAfterConcurrentAReset,
        aAppliedAfterConcurrentReset,
        aOpsAfterConcurrentReset,
      };
    })()`);

    return {compareAnimPreDrag,compareAnimationEditCheck,compareAnimationApplyAndUndoCheck};
}
