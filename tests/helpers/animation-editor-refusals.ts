import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CdpSession } from './animation-editor-cdp.ts';

export async function checkProducerRefusals(session: CdpSession, screenshotDir: string | null) {
  // Bar 8 + Slice 3c Bar 4: Producer/compiler refusal verbatim (t > duration -> CE_COMPILE_KEY_AFTER_DURATION),
  // readable in full without hovering, and 0 px shift of stage and lanes!
  const bar8Result = await session.evaluate<{
    durationUnchangedAfterEdit: boolean;
    clipDuration: number;
    statusAfterRefusedApply: string;
    stageBuildPreserved: boolean;
    refusalReadableInFull: boolean;
    refusalLines: number;
    stageShiftPx: number;
    lanesShiftPx: number;
  }>(`(async () => {
      const ed = window.rigReviewEditor;
      const animSelect = document.getElementById('animation-select');
      animSelect.value = 'tilt';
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
      const buildBefore = ed.stage().modelHash;
      // Move last key (index 4) on track 0 past duration 1.6s -> 2.5s
      ed.animation.setKeyTime(0, 4, 2.5);
      // Duration of tilt must remain 1.6s (no auto-duration!)
      const scrubMax = Number(document.getElementById('scrub').max);
      await ed.animation.apply();
      const statusAfterRefusedApply = ed.animation.status();
      const buildAfter = ed.stage().modelHash;
      const stageDuring = rectOf('#stage-layout');
      const lanesDuring = rectOf('.animation-lanes');
      const statusEl = document.querySelector('[data-animation-editor-status]');
      const dockStatusEl = document.querySelector('.animation-dock-status');
      const cs = getComputedStyle(statusEl);
      const refusalReadableInFull =
        !!statusEl &&
        cs.textOverflow !== 'ellipsis' &&
        statusEl.scrollWidth <= statusEl.clientWidth + 1 &&
        statusEl.scrollHeight <= statusEl.clientHeight + 2 &&
        dockStatusEl.scrollHeight <= dockStatusEl.clientHeight + 2;
      const refusalLines = Math.round(statusEl.getBoundingClientRect().height / 11);

      return {
        durationUnchangedAfterEdit: Math.abs(scrubMax - 1.6) < 1e-6,
        clipDuration: scrubMax,
        statusAfterRefusedApply,
        stageBuildPreserved: buildAfter === buildBefore,
        refusalReadableInFull,
        refusalLines,
        stageShiftPx: deltaOf(stageBefore, stageDuring),
        lanesShiftPx: deltaOf(lanesBefore, lanesDuring),
      };
    })()`);

  if (screenshotDir) {
    await writeFile(join(screenshotDir, 'slice3c-dock-refusal-1600x1000.png'), await session.screenshot());
  }

  if (
    !bar8Result.durationUnchangedAfterEdit ||
    !bar8Result.statusAfterRefusedApply.includes('CE_COMPILE_KEY_AFTER_DURATION') ||
    !bar8Result.stageBuildPreserved ||
    !bar8Result.refusalReadableInFull ||
    bar8Result.stageShiftPx !== 0 ||
    bar8Result.lanesShiftPx !== 0
  ) {
    throw new Error(`Bar 8 / Slice 3c Bar 4 verification failed: ${JSON.stringify(bar8Result, null, 2)}`);
  }

  // #1034: the compiler refusal stays in the act row while the footer keeps its status at every width.
  const refusalFooterGeometry = [];
  for (const width of [1600, 1440, 1280, 900]) {
    await session.setViewport(width, 1000);
    const geometry = await session.evaluate<any>(`(() => {
        const footer = document.querySelector('footer.status-bar');
        const message = footer.querySelector('.status-message');
        const readouts = footer.querySelector('.status-readouts');
        const style = getComputedStyle(message);
        const rect = node => node.getBoundingClientRect().toJSON();
        const range = document.createRange();range.selectNodeContents(message);
        return {width:innerWidth, footer:rect(footer), message:rect(message), readouts:rect(readouts),
          text:range.getBoundingClientRect().toJSON(), status:message.textContent, title:message.title,
          refusal:document.querySelector('#workspace-act-row #review-message')?.textContent,
          whiteSpace:style.whiteSpace, overflow:style.overflowX, ellipsis:style.textOverflow};
      })()`);
    refusalFooterGeometry.push(geometry);
    const {footer, message, readouts, text} = geometry;
    if (!geometry.refusal?.includes('CE_COMPILE_KEY_AFTER_DURATION') ||
        geometry.status.includes('CE_COMPILE_KEY_AFTER_DURATION') || geometry.title.includes('CE_COMPILE_KEY_AFTER_DURATION') ||
        geometry.whiteSpace !== 'nowrap' || geometry.overflow !== 'hidden' || geometry.ellipsis !== 'ellipsis' ||
        message.left < footer.left || message.right > footer.right ||
        message.top < footer.top || message.bottom > footer.bottom ||
        text.top < footer.top || text.bottom > footer.bottom ||
        message.right > readouts.left) {
      throw new Error('Footer status overlaps, escapes, or repeats the refusal: ' + JSON.stringify(geometry));
    }
  }
  await session.setViewport(1600, 1000);
  console.log('REFUSAL_FOOTER_GEOMETRY ' + JSON.stringify(refusalFooterGeometry));
  await session.evaluate(`(() => { window.rigReviewEditor.animation.clearPending(); })()`);

  // PR #255 Review Findings 1 & 2 live browser verification:
  // - Reset to clean baseline, edit head.rotate key 1 on 'tilt' from 10 to 22.5, and Apply.
  // - Finding 1: Click [data-animation-undo-op] so builder returns to baseText (0 ops, builder.dirty=false) while
  //   stage still holds the applied build (22.5). Verify hasPreview()===true and stage head local rotation at t=0.35s
  //   immediately previews the undone original value (10) instead of staying at 22.5!
  // - Finding 2: Re-edit key 1 to 22.5 and Apply, then displace the stage build via ed.reset() (stage returns to
  //   inspected build, appliedOnStage=null). Verify ops() still holds the edit (not wiped!), hasPreview()===true,
  //   [data-animation-apply] is enabled, opsSummary does NOT say 'applied on stage', and stage previews 22.5!
  const pr255Findings = await session.evaluate<{
    finding1: {
      appliedRotationAt035: number;
      opsAfterUndoOp: number;
      hasPreviewAfterUndoOp: boolean;
      undoneRotationAt035: number;
      inspectorChannelVal: string;
    };
    finding2: {
      opsAfterStageDisplaced: number;
      hasPreviewAfterStageDisplaced: boolean;
      applyBtnDisabled: boolean;
      opsSummaryText: string;
      previewRotationAt035: number;
    };
  }>(`(async () => {
      const ed = window.rigReviewEditor;
      await ed.animation.reset();
      const animSelect = document.getElementById('animation-select');
      animSelect.value = 'tilt';
      animSelect.dispatchEvent(new Event('change'));
      await new Promise((r) => setTimeout(r, 40));

      const scrub = document.getElementById('scrub');
      const seekTo = (t) => {
        scrub.value = String(t);
        scrub.dispatchEvent(new Event('input'));
      };
      const headLocalRot = () =>
        Math.round((ed.bone('head').rotationX - ed.bone('chest').rotationX) * 100) / 100;

      ed.animation.selectKey(0, 1);
      ed.animation.setKeyValue(0, 1, 0, 22.5);
      await ed.animation.apply();
      seekTo(0.35);
      const appliedRotationAt035 = headLocalRot();

      // Finding 1: Undo op after Apply
      const undoOpBtn = document.querySelector('[data-animation-undo-op]');
      undoOpBtn.click();
      seekTo(0.35);
      const opsAfterUndoOp = ed.animation.ops().length;
      const hasPreviewAfterUndoOp = ed.animation.hasPreview();
      const undoneRotationAt035 = headLocalRot();
      const inspectorChannelVal = document.querySelector('[data-key-channel="0"]')?.value ?? '';

      // Finding 2: Re-apply 22.5 on stage, then displace the stage build so appliedOnStage becomes null
      ed.animation.setKeyValue(0, 1, 0, 22.5);
      await ed.animation.apply();
      await ed.reset();
      seekTo(0.35);
      const opsAfterStageDisplaced = ed.animation.ops().length;
      const hasPreviewAfterStageDisplaced = ed.animation.hasPreview();
      const applyBtnDisabled = document.querySelector('[data-animation-apply]').disabled;
      const opsSummaryText = document.querySelector('[data-animation-ops-summary]')?.textContent ?? '';
      const previewRotationAt035 = headLocalRot();

      ed.animation.clearPending();
      return {
        finding1: {
          appliedRotationAt035,
          opsAfterUndoOp,
          hasPreviewAfterUndoOp,
          undoneRotationAt035,
          inspectorChannelVal,
        },
        finding2: {
          opsAfterStageDisplaced,
          hasPreviewAfterStageDisplaced,
          applyBtnDisabled,
          opsSummaryText,
          previewRotationAt035,
        },
      };
    })()`);

  if (
    pr255Findings.finding1.appliedRotationAt035 !== 22.5 ||
    pr255Findings.finding1.opsAfterUndoOp !== 0 ||
    pr255Findings.finding1.hasPreviewAfterUndoOp !== true ||
    pr255Findings.finding1.undoneRotationAt035 !== 10 ||
    pr255Findings.finding1.inspectorChannelVal !== '10' ||
    pr255Findings.finding2.opsAfterStageDisplaced !== 1 ||
    pr255Findings.finding2.hasPreviewAfterStageDisplaced !== true ||
    pr255Findings.finding2.applyBtnDisabled !== false ||
    pr255Findings.finding2.opsSummaryText.includes('applied on stage') ||
    pr255Findings.finding2.previewRotationAt035 !== 22.5
  ) {
    throw new Error(`PR #255 Finding 1 / Finding 2 browser verification failed: ${JSON.stringify(pr255Findings, null, 2)}`);
  }

  // PR #257 Findings 2 & 3 live browser verification:
  // - Finding 2: Retime key (0, 1) on 'tilt' in place from 0.35s to 0.5s, then click the retained .animation-key button
  //   and verify the player seeks to 0.5s (not stale 0.35s).
  // - Finding 3: Retime the last key (0, 4) on 'tilt' in place from 1.6s to 3.2s, and verify .animation-axis updates
  //   to '0 s → 3.2 s' and the last .animation-ruler-tick updates to '3.2 s'.
  const pr257Findings = await session.evaluate<{
    finding2SeekTimeAfterClick: number;
    finding3AxisAfterStretch: string;
    finding3LastTickAfterStretch: string;
  }>(`(async () => {
      const ed = window.rigReviewEditor;
      await ed.animation.reset();
      const animSelect = document.getElementById('animation-select');
      animSelect.value = 'tilt';
      animSelect.dispatchEvent(new Event('change'));
      await new Promise((r) => setTimeout(r, 40));

      const mark1 = document.querySelector('.animation-key[data-source-track="0"][data-key-index="1"]');
      ed.animation.setKeyTime(0, 1, 0.5);
      mark1.click();
      const finding2SeekTimeAfterClick = Math.round(Number(document.getElementById('scrub').value) * 1000) / 1000;

      ed.animation.setKeyTime(0, 4, 3.2);
      const finding3AxisAfterStretch = document.querySelector('.animation-axis')?.textContent ?? '';
      const ticks = [...document.querySelectorAll('.animation-ruler-tick')].map((t) => t.textContent ?? '');
      const finding3LastTickAfterStretch = ticks.at(-1) ?? '';

      ed.animation.clearPending();
      return {
        finding2SeekTimeAfterClick,
        finding3AxisAfterStretch,
        finding3LastTickAfterStretch,
      };
    })()`);

  if (
    pr257Findings.finding2SeekTimeAfterClick !== 0.5 ||
    pr257Findings.finding3AxisAfterStretch !== '0 s → 3.2 s' ||
    pr257Findings.finding3LastTickAfterStretch !== '3.2 s'
  ) {
    throw new Error(`PR #257 Findings 2 & 3 browser verification failed: ${JSON.stringify(pr257Findings, null, 2)}`);
  }

  return { bar8Result, pr255Findings, pr257Findings };
}
