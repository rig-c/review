import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CdpSession } from './animation-editor-cdp.ts';
import { measureBottomPanel } from './animation-editor-panel.ts';

export async function checkKeyEditsAndApply(
  session: CdpSession,
  screenshotDir: string | null,
  resizedPanel: Awaited<ReturnType<typeof measureBottomPanel>>,
) {
  // Slice 3b Bar 5 & Bar 6 + Slice 3 Bar 1 & Bar 2:
  // - Confirm selectedKey is currently null (unselected!).
  // - Record bounding rects of stage, dock, key inspector, lanes, ruler, and EVERY .animation-key BEFORE gesture.
  // - Perform a SINGLE-GESTURE press-and-drag on unselected key 1 of track 0 without any scrollIntoView or pre-click.
  // - Measure bounding rects AFTER drag and AFTER inspector value edit: prove 0.00px layout jitter!
  const preDragSnapshot = await session.evaluate<{
    selectedKeyBefore: any;
    inspectorScrollTop: number;
    x: number;
    y: number;
    laneLeft: number;
    laneWidth: number;
    stageRect: any;
    lanesRect: any;
    keyInspectorRect: any;
    keyRects: Array<{ id: string; left: number; top: number; width: number; height: number }>;
  }>(`(() => {
      const ed = window.rigReviewEditor.animation;
      const inspPanel = document.querySelector('[data-inspector-panel="playback"]');
      const mark = document.querySelector('.animation-key[data-source-track="0"][data-key-index="1"]');
      const r = mark.getBoundingClientRect();
      const lane = mark.parentElement.getBoundingClientRect();
      const rectOf = (el) => {
        const b = el.getBoundingClientRect();
        return { left: b.left, top: b.top, width: b.width, height: b.height };
      };
      const keyRects = [...document.querySelectorAll('.animation-key')].map((k) => ({
        id: (k.dataset.sourceTrack ?? k.dataset.track) + ':' + k.dataset.keyIndex,
        ...rectOf(k),
      }));
      return {
        selectedKeyBefore: ed.selectedKey(),
        inspectorScrollTop: inspPanel?.scrollTop ?? -1,
        x: r.left + r.width / 2,
        y: r.top + r.height / 2,
        laneLeft: lane.left,
        laneWidth: lane.width,
        stageRect: rectOf(document.getElementById('stage-layout')),
        lanesRect: rectOf(document.querySelector('.animation-lanes')),
        keyInspectorRect: rectOf(document.querySelector('[data-key-inspector]')),
        keyRects,
      };
    })()`);

  if (preDragSnapshot.selectedKeyBefore !== null || preDragSnapshot.inspectorScrollTop !== 0) {
    throw new Error(`Expected unselected state with scrollTop=0 before single-gesture drag: ${JSON.stringify(preDragSnapshot)}`);
  }

  // Single-gesture press-and-drag on UNSELECTED key 1 from t=0.35s to ~t=0.45s across two pointermove steps
  const targetX1 = preDragSnapshot.laneLeft + (0.42 / 1.6) * preDragSnapshot.laneWidth;
  const targetX2 = preDragSnapshot.laneLeft + (0.45 / 1.6) * preDragSnapshot.laneWidth;
  await session.dispatchMouseEvent({ type: 'mousePressed', x: preDragSnapshot.x, y: preDragSnapshot.y, button: 'left', buttons: 1 });
  await session.dispatchMouseEvent({ type: 'mouseMoved', x: targetX1, y: preDragSnapshot.y, button: 'left', buttons: 1 });
  await session.dispatchMouseEvent({ type: 'mouseMoved', x: targetX2, y: preDragSnapshot.y, button: 'left', buttons: 1 });
  await session.dispatchMouseEvent({ type: 'mouseReleased', x: targetX2, y: preDragSnapshot.y, button: 'left', buttons: 0 });

  const bar1And2Result = await session.evaluate<{
    afterDragOps: any[];
    selectedAfterDrag: any;
    jitterAfterDrag: {
      stageDeltaPx: number;
      lanesDeltaPx: number;
      keyInspectorDeltaPx: number;
      maxUneditedKeyDeltaPx: number;
      draggedKeyVerticalDeltaPx: number;
      inspectorScrollTop: number;
    };
    afterExactTimeOps: any[];
    afterInspectorValOps: any[];
    jitterAfterValueEdit: {
      stageDeltaPx: number;
      lanesDeltaPx: number;
      keyInspectorDeltaPx: number;
      maxUneditedKeyDeltaPx: number;
    };
    afterInsertOps: any[];
    afterDeleteOps: any[];
    previewBadgeVisible: boolean;
    previewBadgeText: string;
  }>(`(async () => {
      const pre = ${JSON.stringify(preDragSnapshot)};
      const ed = window.rigReviewEditor.animation;
      const afterDragOps = ed.ops();
      const selectedAfterDrag = ed.selectedKey();
      const rectOf = (el) => {
        const b = el.getBoundingClientRect();
        return { left: b.left, top: b.top, width: b.width, height: b.height };
      };
      const boxDiff = (a, b) =>
        Math.max(
          Math.abs(a.left - b.left),
          Math.abs(a.top - b.top),
          Math.abs(a.width - b.width),
          Math.abs(a.height - b.height),
        );
      const measureJitter = () => {
        const stageDeltaPx = boxDiff(pre.stageRect, rectOf(document.getElementById('stage-layout')));
        const lanesDeltaPx = boxDiff(pre.lanesRect, rectOf(document.querySelector('.animation-lanes')));
        const keyInspectorDeltaPx = boxDiff(pre.keyInspectorRect, rectOf(document.querySelector('[data-key-inspector]')));
        let maxUneditedKeyDeltaPx = 0;
        let draggedKeyVerticalDeltaPx = 0;
        const currentKeys = [...document.querySelectorAll('.animation-key')];
        for (let i = 0; i < pre.keyRects.length; i++) {
          const pk = pre.keyRects[i];
          const ck = rectOf(currentKeys[i]);
          if (pk.id === '0:1') {
            draggedKeyVerticalDeltaPx = Math.max(Math.abs(pk.top - ck.top), Math.abs(pk.height - ck.height));
          } else {
            const d = boxDiff(pk, ck);
            if (d > maxUneditedKeyDeltaPx) maxUneditedKeyDeltaPx = d;
          }
        }
        const inspPanel = document.querySelector('[data-inspector-panel="playback"]');
        return {
          stageDeltaPx: Math.round(stageDeltaPx * 1000) / 1000,
          lanesDeltaPx: Math.round(lanesDeltaPx * 1000) / 1000,
          keyInspectorDeltaPx: Math.round(keyInspectorDeltaPx * 1000) / 1000,
          maxUneditedKeyDeltaPx: Math.round(maxUneditedKeyDeltaPx * 1000) / 1000,
          draggedKeyVerticalDeltaPx: Math.round(draggedKeyVerticalDeltaPx * 1000) / 1000,
          inspectorScrollTop: inspPanel?.scrollTop ?? -1,
        };
      };

      const jitterAfterDrag = measureJitter();

      // Set exact key time via inspector [data-key-time-input] to 0.42s (coalesces with the drag set_key_time!)
      const timeInput = document.querySelector('[data-key-time-input]');
      timeInput.value = '0.42';
      timeInput.dispatchEvent(new Event('change'));
      const afterExactTimeOps = ed.ops();

      // Bar 2: Edit channel 0 value via inspector [data-key-channel="0"] to 14.5 deg
      const chInput = document.querySelector('[data-key-channel="0"]');
      chInput.value = '14.5';
      chInput.dispatchEvent(new Event('change'));
      const afterInspectorValOps = ed.ops();
      const jitterAfterValueEdit = measureJitter();

      // Bar 1: Add a key on track 1 (head.translate) at t=0.65s via [+ Add key] in inspector
      const trackSel = document.querySelector('[data-insert-track]');
      const timeIn = document.querySelector('[data-insert-time]');
      const addBtn = document.querySelector('[data-insert-key]');
      trackSel.value = '1';
      timeIn.value = '0.65';
      addBtn.click();
      const afterInsertOps = ed.ops();

      // Bar 1: Delete key #2 on track 2 (chest.rotate) by selecting it and clicking [Delete key]
      ed.selectKey(2, 2);
      const delBtn = document.querySelector('[data-delete-key]');
      delBtn.click();
      // Re-select track 0 key 1 so the screenshot shows its active fields in the key bar
      ed.selectKey(0, 1);
      const afterDeleteOps = ed.ops();

      const badge = document.querySelector('[data-animation-preview-badge]');
      return {
        afterDragOps,
        selectedAfterDrag,
        jitterAfterDrag,
        afterExactTimeOps,
        afterInspectorValOps,
        jitterAfterValueEdit,
        afterInsertOps,
        afterDeleteOps,
        previewBadgeVisible: badge ? !badge.hidden : false,
        previewBadgeText: badge?.textContent ?? '',
      };
    })()`);

  if (
    bar1And2Result.afterDragOps.length !== 1 ||
    bar1And2Result.afterDragOps[0].op !== 'set_key_time' ||
    bar1And2Result.selectedAfterDrag?.trackIndex !== 0 ||
    bar1And2Result.selectedAfterDrag?.keyIndex !== 1 ||
    bar1And2Result.jitterAfterDrag.stageDeltaPx !== 0 ||
    bar1And2Result.jitterAfterDrag.lanesDeltaPx !== 0 ||
    bar1And2Result.jitterAfterDrag.keyInspectorDeltaPx !== 0 ||
    bar1And2Result.jitterAfterDrag.maxUneditedKeyDeltaPx !== 0 ||
    bar1And2Result.jitterAfterDrag.draggedKeyVerticalDeltaPx !== 0 ||
    bar1And2Result.jitterAfterDrag.inspectorScrollTop !== 0 ||
    bar1And2Result.jitterAfterValueEdit.stageDeltaPx !== 0 ||
    bar1And2Result.jitterAfterValueEdit.lanesDeltaPx !== 0 ||
    bar1And2Result.jitterAfterValueEdit.keyInspectorDeltaPx !== 0 ||
    bar1And2Result.jitterAfterValueEdit.maxUneditedKeyDeltaPx !== 0 ||
    bar1And2Result.afterExactTimeOps.length !== 1 ||
    bar1And2Result.afterExactTimeOps[0].time !== 0.42 ||
    bar1And2Result.afterInspectorValOps.length !== 2 ||
    bar1And2Result.afterInspectorValOps[1].op !== 'set_key_value' ||
    bar1And2Result.afterInspectorValOps[1].value !== 14.5 ||
    bar1And2Result.afterInsertOps.length !== 3 ||
    bar1And2Result.afterInsertOps[2].op !== 'insert_key' ||
    bar1And2Result.afterDeleteOps.length !== 4 ||
    bar1And2Result.afterDeleteOps[3].op !== 'delete_key' ||
    !bar1And2Result.previewBadgeVisible
  ) {
    throw new Error(`Bar 1 / Bar 2 / Slice 3b Bar 5 & 6 verification failed: ${JSON.stringify(bar1And2Result, null, 2)}`);
  }

  if (screenshotDir) {
    const demoPng = await session.screenshot();
    await writeFile(join(screenshotDir, 'slice3-dopesheet-preview.png'), demoPng);
    await writeFile(join(screenshotDir, 'slice3b-dock-demo-1600x1000.png'), demoPng);
  }

  // Bar 3: Measure pending preview stage pose BEFORE Apply vs compiled build pose AFTER Apply across sample times
  const bar3And4Result = await session.evaluate<{
    sampleTimes: number[];
    comparedBoneFields: number;
    comparedSlotVertices: number;
    maxFroundDiff: number;
    firstApplyOpsCount: number;
    firstApplySchema: string;
    hasPreviewAfterFirstApply: boolean;
    secondApplyOps: any[];
    secondApplySchema: string;
    hasPreviewAfterSecondApply: boolean;
  }>(`(async () => {
      const ed = window.rigReviewEditor;
      const sampleTimes = [0, 0.2, 0.42, 0.65, 0.8, 1.1, 1.4, 1.6];
      const boneNames = ['root', 'hip', 'chest', 'head', 'rigid', 'mesh'];
      const scrub = document.getElementById('scrub');
      const seekTo = (t) => {
        scrub.value = String(t);
        scrub.dispatchEvent(new Event('input'));
      };

      // Capture pending preview poses before Apply
      const previewSnapshots = [];
      for (const t of sampleTimes) {
        seekTo(t);
        const bones = {};
        for (const b of boneNames) bones[b] = ed.bone(b);
        previewSnapshots.push({
          t,
          bones,
          rigidSlot: ed.posed('rigid'),
          meshSlot: ed.posed('mesh'),
        });
      }

      // Click Apply · Rebuild for the 4 pending ops on 'tilt'
      const applyBtn = document.querySelector('[data-animation-apply]');
      applyBtn.click();
      for (let i = 0; i < 400; i++) {
        if (!ed.stage().busy && ed.stage().applied?.schema === 'rig-review-applied/5') break;
        await new Promise((r) => setTimeout(r, 25));
      }

      const hasPreviewAfterFirstApply = ed.animation.hasPreview();
      const firstApplied = ed.stage().applied;

      // Capture compiled build poses after Apply at the exact same sample times
      let maxFroundDiff = 0;
      let comparedBoneFields = 0;
      let comparedSlotVertices = 0;

      for (let idx = 0; idx < sampleTimes.length; idx++) {
        const t = sampleTimes[idx];
        seekTo(t);
        const prev = previewSnapshots[idx];
        for (const b of boneNames) {
          const pb = prev.bones[b];
          const cb = ed.bone(b);
          for (const f of ['x', 'y', 'rotationX', 'rotationY', 'scaleX', 'scaleY', 'a', 'b', 'c', 'd']) {
            if (typeof pb?.[f] === 'number' && typeof cb?.[f] === 'number') {
              const diff = Math.abs(Math.fround(pb[f]) - Math.fround(cb[f]));
              if (diff > maxFroundDiff) maxFroundDiff = diff;
              comparedBoneFields++;
            }
          }
        }
        const pRigid = prev.rigidSlot?.corners ?? [];
        const cRigid = ed.posed('rigid')?.corners ?? [];
        for (let k = 0; k < pRigid.length; k++) {
          const diff = Math.abs(Math.fround(pRigid[k]) - Math.fround(cRigid[k]));
          if (diff > maxFroundDiff) maxFroundDiff = diff;
          comparedSlotVertices++;
        }
        const pMesh = prev.meshSlot?.vertices ?? [];
        const cMesh = ed.posed('mesh')?.vertices ?? [];
        for (let k = 0; k < pMesh.length; k++) {
          const diff = Math.abs(Math.fround(pMesh[k]) - Math.fround(cMesh[k]));
          if (diff > maxFroundDiff) maxFroundDiff = diff;
          comparedSlotVertices++;
        }
      }

      // Bar 4: Make a second edit on 'hop' track 2 (hip.scale) and press Apply · Rebuild a second time
      const animSelect = document.getElementById('animation-select');
      animSelect.value = 'hop';
      animSelect.dispatchEvent(new Event('change'));
      await new Promise((r) => setTimeout(r, 40));

      ed.animation.selectKey(2, 1);
      const ch0 = document.querySelector('[data-key-channel="0"]');
      const ch1 = document.querySelector('[data-key-channel="1"]');
      ch0.value = '1.08';
      ch0.dispatchEvent(new Event('change'));
      ch1.value = '0.94';
      ch1.dispatchEvent(new Event('change'));

      applyBtn.click();
      const firstBuildId = firstApplied.buildId;
      for (let i = 0; i < 400; i++) {
        const st = ed.stage();
        if (!st.busy && st.applied?.buildId && st.applied.buildId !== firstBuildId) break;
        await new Promise((r) => setTimeout(r, 25));
      }
      const secondApplied = ed.stage().applied;
      const hasPreviewAfterSecondApply = ed.animation.hasPreview();

      return {
        sampleTimes,
        comparedBoneFields,
        comparedSlotVertices,
        maxFroundDiff,
        firstApplyOpsCount: firstApplied?.ops?.length ?? 0,
        firstApplySchema: firstApplied?.schema ?? '',
        hasPreviewAfterFirstApply,
        secondApplyOps: secondApplied?.ops ?? [],
        secondApplySchema: secondApplied?.schema ?? '',
        hasPreviewAfterSecondApply,
      };
    })()`);

  if (
    bar3And4Result.maxFroundDiff !== 0 ||
    bar3And4Result.comparedBoneFields === 0 ||
    bar3And4Result.hasPreviewAfterFirstApply !== false ||
    bar3And4Result.firstApplyOpsCount !== 4 ||
    bar3And4Result.secondApplyOps.length !== 5 ||
    bar3And4Result.hasPreviewAfterSecondApply !== false
  ) {
    throw new Error(`Bar 3 / Bar 4 verification failed: ${JSON.stringify(bar3And4Result, null, 2)}`);
  }

  if (screenshotDir) {
    await writeFile(join(screenshotDir, 'slice3-applied-cumulative.png'), await session.screenshot());
  }

  const postApplyPanel = await measureBottomPanel(session);
  if (Math.abs(postApplyPanel.height - resizedPanel.height) > 1) {
    throw new Error(`Apply changed user panel height: ${JSON.stringify({ resizedPanel, postApplyPanel })}`);
  }

  return { preDragSnapshot, bar1And2Result, bar3And4Result, postApplyPanel };
}
