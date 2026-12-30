/**
 * Browser verification for issue #235 (Slice 3: Dopesheet Editing):
 * - Bar 1 (Dopesheet): select a key, drag it in time, add a key, delete a key; all edits extend the single client-held pending op list.
 * - Bar 2 (Inspector): edit a selected key's channel values -> set_key_value op (including multi-channel coalescing).
 * - Bar 3 (Pending preview): stage pose reflects pending edits before Apply without a build; measured pre-Apply preview pose vs post-Apply compiled build pose matches within Math.fround (0 ULP difference across bone locals, world transforms, and posed slot geometry).
 * - Bar 4 (Apply): sends the entire cumulative pending op list with handoff animationsFromHash; a second Apply sends the first edits too ([op1, op2]).
 * - Bar 5 (Read-only tracks): idle clip (ANIMATION_IDLE_NOT_KEY_EDITABLE) and read-only tracks (bone.inherit, derive, lag, slot, group, physics, path, slider) state their reason by name and never look editable.
 * - Bar 6 (Apply control note, Ruling H2): states that an animation Apply builds from the handoff config.json and animations_from file into scratch and does not carry another kind's Apply on the stage.
 * - Bar 7 (U2 measurement, MAX_ANIMATION_OPS = 200 on hello): 16 tracks × 115 keys = 1,840 keys (14 editable bone tracks = 1,610 keys, 2 read-only group tracks = 230 keys); moving <= 200 keys (115 or 196 keys) succeeds, moving > 200 keys (210, 230, or 1,610 keys) refuses by name with ANIMATION_OPS_TOO_MANY and rolls back atomically.
 * - Bar 8 (Producer/compiler refusals): t > duration is not auto-extended by the client and is refused by the compiler verbatim (CE_COMPILE_KEY_AFTER_DURATION), leaving the stage build intact.
 */
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadReview } from '../src/manifest.ts';
import { startServer } from '../src/server.ts';
import { launchCdpSession } from './helpers/animation-editor-cdp.ts';
import { setupBrowserFixture } from './helpers/animation-editor-fixture.ts';
import { checkPanelResize } from './helpers/animation-editor-panel.ts';
import { checkDockAndReadOnlyTracks } from './helpers/animation-editor-dock.ts';
import { checkKeyEditsAndApply } from './helpers/animation-editor-editing.ts';
import { checkProducerRefusals } from './helpers/animation-editor-refusals.ts';
import { checkOperationLimitAndScrolling } from './helpers/animation-editor-limits.ts';
import { checkCurves } from './helpers/animation-editor-curves.ts';
import { checkSelectionAndStageDrags } from './helpers/animation-editor-selection.ts';
import { checkUndoAndOverlappingBones } from './helpers/animation-editor-undo.ts';
import { recordEditor } from './helpers/animation-editor-recording.ts';

export { setupBrowserFixture };

async function main() {
  const root = await mkdtemp(join(tmpdir(), 'review-anim-browser-'));
  const profileDir = join(root, 'chrome-profile');
  await mkdir(profileDir, { recursive: true });
  const screenshotDir = process.env.SCREENSHOT_DIR || null;
  if (screenshotDir) await mkdir(screenshotDir, { recursive: true });

  const { pkgDir } = await setupBrowserFixture(root);
  const pkg = await loadReview(pkgDir);
  const server = await startServer(pkg, { port: 0, stateDir: join(root, 'state'), cwd: root });
  const session = await launchCdpSession(profileDir);

  try {
    // Each scenario continues from the preceding editor state.
    const { defaultPanel, resizedPanel, reloadedPanel } = await checkPanelResize(session, screenshotDir, server);
    const { slice3bDockCheck, slice3cTabsResult, bar6Note, bar5Result } = await checkDockAndReadOnlyTracks(session, screenshotDir);
    const { preDragSnapshot, bar1And2Result, bar3And4Result, postApplyPanel } = await checkKeyEditsAndApply(session, screenshotDir, resizedPanel);
    const { bar8Result, pr255Findings, pr257Findings } = await checkProducerRefusals(session, screenshotDir);
    const { bar7Result, slice3bHelloResult } = await checkOperationLimitAndScrolling(session, screenshotDir, slice3bDockCheck);
    const { slice4aPreDrag, slice4aPostDrag } = await checkCurves(session, screenshotDir);
    const {
      shiftClickCount3,
      shiftClickCount2,
      activeBoxRect,
      afterBoxSelect,
      afterEmptyLaneClick,
      slice4bDopesheetResult,
      afterExistingRotDrag,
      afterUnkeyedRotDrag,
      afterUnrotTranslate,
      slice4bStageResult,
    } = await checkSelectionAndStageDrags(session, screenshotDir);
    const {
      shiftHoldCountAfterAdd,
      shiftHoldCountAfterThird,
      shiftHoldCountAfterToggleOff,
      twoGroupDragsUndo,
      rotAfterStageDrag1,
      stageOverlapAndTwoDrags,
      afterFirstOverlapClick,
      afterSecondOverlapClick,
      afterCycledOverlapDrag,
    } = await checkUndoAndOverlappingBones(session);
    await recordEditor(session, root);

    console.log(
      JSON.stringify(
        {
          ok: true,
          userPanelSize: { defaultPanel, resizedPanel, postApplyPanel, reloadedPanel },
          slice4c: {
            shiftHoldCountAfterAdd,
            shiftHoldCountAfterThird,
            shiftHoldCountAfterToggleOff,
            twoGroupDragsUndo,
            rotAfterStageDrag1,
            stageOverlapAndTwoDrags,
            afterFirstOverlapClick,
            afterSecondOverlapClick,
            afterCycledOverlapDrag,
            boxSelectClean: {
              browserSelectionText: activeBoxRect.browserSelectionText,
              boxBgColor: activeBoxRect.boxBgColor,
              boxZIndex: activeBoxRect.boxZIndex,
              keyZIndex: activeBoxRect.keyZIndex,
              lanesUserSelect: activeBoxRect.lanesUserSelect,
            },
          },
          slice4a: {
            defect1And4: slice4aPreDrag.defect1And4,
            defect2: {
              gateCode: slice4aPreDrag.defect2LoadingGateCode,
              loadingAttr: slice4aPreDrag.defect2LoadingAttr,
              loadingText: slice4aPreDrag.defect2LoadingText,
            },
            defect3: slice4aPreDrag.defect3,
            curves: {
              easeOp: slice4aPreDrag.curveEaseOp,
              curveHandleLandingErrorPx: slice4aPostDrag.curveHandleLandingErrorPx,
              curveHandleLandedCenter: slice4aPostDrag.curveHandleLandedCenter,
              opsAfterHandleDrag: slice4aPostDrag.opsAfterHandleDrag,
              rotBeforeHandleDrag: slice4aPreDrag.rotBeforeHandleDrag,
              rotAfterHandleDrag: slice4aPostDrag.rotAfterHandleDrag,
              curveApplyMaxFroundDiff: slice4aPostDrag.curveApplyMaxFroundDiff,
              curveReadOnlyBannerVisible: slice4aPostDrag.curveReadOnlyBannerVisible,
            },
          },
          slice4b: {
            shiftClickCount3,
            shiftClickCount2,
            activeBoxRect,
            afterBoxSelect,
            afterEmptyLaneClick,
            dopesheet: slice4bDopesheetResult,
            stageExistingRotateOp: afterExistingRotDrag.ops[0],
            stageUnkeyedRotateOp: afterUnkeyedRotDrag.ops[0],
            unrotatedParentCursorErrorPx: afterUnrotTranslate.unrotatedParentCursorErrorPx,
            rotatedParentHeadDeg: afterUnrotTranslate.headRotDeg,
            rotatedParentCursorErrorPx: slice4bStageResult.rotatedParentCursorErrorPx,
            stageApplyMaxFroundDiff: slice4bStageResult.stageApplyMaxFroundDiff,
            refusals: {
              constrained: slice4bStageResult.constrainedRefusal,
              noTrack: slice4bStageResult.noTrackRefusal,
              readOnlyTrack: slice4bStageResult.readOnlyTrackRefusal,
            },
          },
          slice3bDock1600x1000: {
            viewport: `${slice3bDockCheck.viewportWidth}x${slice3bDockCheck.viewportHeight}`,
            windowScrollY: slice3bDockCheck.windowScrollY,
            inspectorScrollTop: slice3bDockCheck.inspectorScrollTop,
            allInViewport: slice3bDockCheck.allInViewport,
            stageRect: slice3bDockCheck.stageRect,
            dockRect: slice3bDockCheck.dockRect,
            visibleLanesAfterUserResize: slice3bDockCheck.visibleLanesAfterUserResize,
            totalLanesOnTilt: slice3bDockCheck.totalLanesOnTilt,
            axisText: slice3bDockCheck.axisText,
            hasFloat32Noise: slice3bDockCheck.hasFloat32Noise,
          },
          slice3cTabsResult,
          pr257Findings,
          slice3bZeroJitterAndSingleGestureDrag: {
            selectedKeyBefore: preDragSnapshot.selectedKeyBefore,
            selectedAfterDrag: bar1And2Result.selectedAfterDrag,
            jitterAfterDrag: bar1And2Result.jitterAfterDrag,
            jitterAfterValueEdit: bar1And2Result.jitterAfterValueEdit,
          },
          slice3bHelloScrollStickyZoomResize: slice3bHelloResult,
          pr255Findings,
          bar1And2: {
            dragCoalescedOps: bar1And2Result.afterDragOps.length,
            exactTimeVal: bar1And2Result.afterExactTimeOps[0].time,
            inspectorVal: bar1And2Result.afterInspectorValOps[1].value,
            cumulativePendingOps: bar1And2Result.afterDeleteOps.map((o) => o.op),
            previewBadgeText: bar1And2Result.previewBadgeText,
          },
          bar3: {
            sampleTimes: bar3And4Result.sampleTimes,
            comparedBoneFields: bar3And4Result.comparedBoneFields,
            comparedSlotVertices: bar3And4Result.comparedSlotVertices,
            maxFroundDiff: bar3And4Result.maxFroundDiff,
          },
          bar4: {
            firstApplyOpsCount: bar3And4Result.firstApplyOpsCount,
            secondApplyOpsCount: bar3And4Result.secondApplyOps.length,
            secondApplyAnimations: [...new Set(bar3And4Result.secondApplyOps.map((o: any) => o.animation))],
          },
          bar5: {
            tiltEditableTracks: bar5Result.tiltEditableTracks,
            tiltReadOnlyBadgesCount: bar5Result.tiltReadOnlyBadges.length,
            idleGateCode: bar5Result.idleGate.code,
            idleEditableLanes: bar5Result.idleEditableLanes,
          },
          bar6: bar6Note,
          bar7: bar7Result,
          bar8: bar8Result,
        },
        null,
        2,
      ),
    );
  } finally {
    await session.close();
    server.stop();
    await rm(root, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  await main();
}
