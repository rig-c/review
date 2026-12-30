import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CdpSession } from './animation-editor-cdp.ts';
import { ANIMATION_APPLY_ISOLATION_NOTE } from '../../web/animation-inspection.ts';

export async function checkDockAndReadOnlyTracks(session: CdpSession, screenshotDir: string | null) {
  // Slice 3b Bar 1, Bar 2, Bar 7: Verify at 1600x1000 with zero page/inspector scroll:
  // - stage is visible above the dock
  // - Play, scrub, time ruler with ticks, playhead, track names column, key lanes, key inspector fields, pending/Apply bar are ALL in viewport without scrolling
  // - time labels have zero Float32 noise
  const slice3bDockCheck = await session.evaluate<{
    viewportWidth: number;
    viewportHeight: number;
    windowScrollY: number;
    docScrollTop: number;
    inspectorScrollTop: number;
    stageRect: { top: number; bottom: number; height: number };
    dockRect: { top: number; bottom: number; height: number };
    visibleLanesAfterUserResize: number;
    totalLanesOnTilt: number;
    allInViewport: boolean;
    rects: Record<string, { left: number; top: number; right: number; bottom: number; width: number; height: number } | null>;
    axisText: string;
    rulerTicks: string[];
    keyTitles: string[];
    hasFloat32Noise: boolean;
  }>(`(() => {
      const box = (sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return {
          left: Math.round(r.left * 100) / 100,
          top: Math.round(r.top * 100) / 100,
          right: Math.round(r.right * 100) / 100,
          bottom: Math.round(r.bottom * 100) / 100,
          width: Math.round(r.width * 100) / 100,
          height: Math.round(r.height * 100) / 100,
        };
      };
      const selectors = {
        stage: '#stage-layout',
        dock: '.inspector',
        play: '#play',
        scrub: '#scrub',
        ruler: '[data-animation-ruler]',
        rulerTick: '[data-ruler-tick]',
        playhead: '.animation-key-lane [data-playhead]',
        trackHead: '[data-lane-head]',
        keyLane: '.animation-key-lane',
        keyMark: '.animation-key[data-source-track="0"][data-key-index="1"]',
        keyInspector: '[data-key-inspector]',
        keyTimeInput: '[data-key-time-input]',
        keyChannelInput: '[data-key-channel="0"]',
        pendingSummary: '[data-animation-ops-summary]',
        applyButton: '[data-animation-apply]',
      };
      const rects = {};
      let allInViewport = true;
      for (const [k, sel] of Object.entries(selectors)) {
        const r = box(sel);
        rects[k] = r;
        if (!r || r.width <= 0 || r.height <= 0 || r.left < 0 || r.top < 0 || r.right > 1600 || r.bottom > 1000) {
          allInViewport = false;
        }
      }
      const lanesBox = document.querySelector('.animation-lanes').getBoundingClientRect();
      const dockBox = document.querySelector('.inspector').getBoundingClientRect();
      const rulerBox = document.querySelector('[data-animation-ruler]').getBoundingClientRect();
      const allLaneEls = [...document.querySelectorAll('.animation-lanes .animation-lane, .animation-lanes .animation-readonly-lane')];
      const visibleLanesAfterUserResize = allLaneEls.filter((el) => {
        const lr = el.getBoundingClientRect();
        return lr.height > 0 && lr.top >= rulerBox.bottom - 1.5 && lr.bottom <= Math.min(lanesBox.bottom, dockBox.bottom) + 1.5;
      }).length;
      const inspPanel = document.querySelector('[data-inspector-panel="playback"]');
      const axisText = document.querySelector('.animation-axis')?.textContent ?? '';
      const rulerTicks = [...document.querySelectorAll('[data-ruler-tick]')].map((n) => n.textContent ?? '');
      const keyTitles = [...document.querySelectorAll('.animation-key')].map((n) => n.getAttribute('title') ?? '');
      const hasFloat32Noise = [axisText, ...rulerTicks, ...keyTitles].some((s) => /\\d\\.\\d{5,}/.test(s));
      return {
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        windowScrollY: window.scrollY,
        docScrollTop: document.documentElement.scrollTop,
        inspectorScrollTop: inspPanel?.scrollTop ?? -1,
        stageRect: rects.stage,
        dockRect: rects.dock,
        visibleLanesAfterUserResize,
        totalLanesOnTilt: allLaneEls.length,
        allInViewport,
        rects,
        axisText,
        rulerTicks,
        keyTitles,
        hasFloat32Noise,
      };
    })()`);

  // #781: preserve stage/control checks after the user enlarges the existing bottom panel.
  if (
    slice3bDockCheck.viewportWidth !== 1600 ||
    slice3bDockCheck.viewportHeight !== 1000 ||
    slice3bDockCheck.windowScrollY !== 0 ||
    slice3bDockCheck.docScrollTop !== 0 ||
    slice3bDockCheck.inspectorScrollTop !== 0 ||
    !slice3bDockCheck.allInViewport ||
    slice3bDockCheck.stageRect.height < slice3bDockCheck.dockRect.height ||
    slice3bDockCheck.stageRect.bottom > slice3bDockCheck.dockRect.top ||
    slice3bDockCheck.hasFloat32Noise
  ) {
    throw new Error(`Slice 3b/3c 1600x1000 dock verification failed: ${JSON.stringify(slice3bDockCheck, null, 2)}`);
  }

  // #838 replaces the fixed two-column dock: each tab owns the entire body.
  // Keep the actual timeline nodes and their geometry when returning to Timeline.
  const slice3cTabsResult = await session.evaluate<any>(`(async () => {
      const section = document.getElementById('inspector-playback');
      const dock = document.getElementById('animation-dock');
      const buttons = [...document.querySelectorAll('.inspector-heading .block-row:not([hidden]) button[data-block-target]')];
      const timeline = buttons.find(button => button.dataset.blockTarget === 'animation-dock');
      timeline.click();
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const tracked = ['#play','#scrub','[data-animation-ruler]','.animation-lanes','[data-animation-apply]'].map(selector => document.querySelector(selector));
      const measure = () => tracked.map(node => {
        const rect = node.getBoundingClientRect();
        return [rect.left,rect.top,rect.width,rect.height];
      });
      const baselineRects = measure(), tabsMeasured = [];
      for (const button of buttons) {
        button.click();
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const targetId = button.dataset.blockTarget, target = document.getElementById(targetId);
        const rect = target.getBoundingClientRect(), body = section.getBoundingClientRect();
        tabsMeasured.push({targetId,ariaSelected:button.getAttribute('aria-selected'),
          shown:[...section.querySelectorAll(':scope > [role="tabpanel"]')].filter(panel => !panel.hidden && getComputedStyle(panel).display !== 'none').map(panel => panel.id),
          inView:rect.height > 0 && rect.top < body.bottom && rect.bottom > body.top,
          selectedVisible:button.getBoundingClientRect().width > 0 && !button.hasAttribute('data-tab-overflow'),
          timelineHidden:dock.hidden});
      }
      timeline.click();
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const restoredRects = measure();
      return {timelineIsPanel:dock.parentElement === section && dock.getAttribute('role') === 'tabpanel',
        oldSplitPresent:!!document.getElementById('animate-blocks'),tabsMeasured,baselineRects,restoredRects,
        retained:tracked.every(node => node.isConnected && (node.id === 'play' ? !!node.closest('.workspace-main-toolbar') : dock.contains(node)))};
    })()`);
  if (!slice3cTabsResult.timelineIsPanel || slice3cTabsResult.oldSplitPresent || !slice3cTabsResult.retained ||
    slice3cTabsResult.tabsMeasured.length !== 10 ||
    slice3cTabsResult.tabsMeasured.some((tab:any) => tab.ariaSelected !== 'true' || !tab.inView || !tab.selectedVisible ||
      tab.shown.length !== 1 || tab.shown[0] !== tab.targetId || tab.timelineHidden !== (tab.targetId !== 'animation-dock')) ||
    JSON.stringify(slice3cTabsResult.baselineRects) !== JSON.stringify(slice3cTabsResult.restoredRects)) {
    throw new Error('Slice 3c whole-panel tab verification failed: '+JSON.stringify(slice3cTabsResult,null,2));
  }
  if (screenshotDir) {
    await writeFile(join(screenshotDir, 'slice3c-full-panel-timeline-1600x1000.png'), await session.screenshot());
  }

  // Bar 6: Verify Apply isolation note (Ruling H2)
  const bar6Note = await session.evaluate<{ text: string; matchesConstant: boolean }>(`(() => {
      const el = document.querySelector('[data-animation-apply-note]');
      const text = el?.textContent ?? '';
      return {
        text,
        matchesConstant: text === ${JSON.stringify(ANIMATION_APPLY_ISOLATION_NOTE)},
      };
    })()`);
  if (!bar6Note.matchesConstant) {
    throw new Error(`Bar 6 failed: expected "${ANIMATION_APPLY_ISOLATION_NOTE}", got "${bar6Note.text}"`);
  }

  // Bar 5: Verify read-only tracks on 'tilt' and 'idle' gate
  const bar5Result = await session.evaluate<{
    tiltGate: any;
    tiltEditableTracks: number;
    tiltReadOnlyBadges: string[];
    readOnlySelectRefused: boolean;
    readOnlyStatusText: string;
    idleGate: any;
    idleEditableLanes: number;
    idleReadOnlyBadges: string[];
  }>(`(async () => {
      const ed = window.rigReviewEditor.animation;
      const tiltGate = ed.gate();
      const tiltEditableTracks = document.querySelectorAll('.animation-lane[data-editable="true"]').length;
      const tiltReadOnlyBadges = [...document.querySelectorAll('[data-readonly-badge]')].map((n) => n.textContent ?? '');
      // Attempt to select a key on read-only track 3 (head.inherit)
      const readOnlySelectOk = ed.selectKey(3, 0);
      const readOnlyStatusText = ed.status();

      // Switch to 'idle' clip and verify ANIMATION_IDLE_NOT_KEY_EDITABLE gate
      const animSelect = document.getElementById('animation-select');
      animSelect.value = 'idle';
      animSelect.dispatchEvent(new Event('change'));
      await new Promise((r) => setTimeout(r, 40));
      const idleGate = ed.gate();
      const idleEditableLanes = document.querySelectorAll('.animation-lane[data-editable="true"]').length;
      const idleReadOnlyBadges = [...document.querySelectorAll('[data-readonly-badge]')].map((n) => n.textContent ?? '');
      const idleBadgesInsideKeyLane = document.querySelectorAll('.animation-key-lane [data-readonly-badge]').length;
      const gateEl = document.querySelector('[data-animation-gate]');
      const emptyEl = document.querySelector('[data-key-inspector-empty]');
      const readable = (el) => {
        if (!el) return false;
        const cs = getComputedStyle(el);
        return cs.textOverflow !== 'ellipsis' && el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 2;
      };
      const idleRefusalReadable = readable(gateEl) && readable(emptyEl) && idleBadgesInsideKeyLane === 0;

      return {
        tiltGate,
        tiltEditableTracks,
        tiltReadOnlyBadges,
        readOnlySelectRefused: readOnlySelectOk === false,
        readOnlyStatusText,
        idleGate,
        idleEditableLanes,
        idleReadOnlyBadges,
        idleRefusalReadable,
      };
    })()`);

  if (screenshotDir) {
    await writeFile(join(screenshotDir, 'slice3c-dock-idle-1600x1000.png'), await session.screenshot());
  }

  await session.evaluate(`(async () => {
      const animSelect = document.getElementById('animation-select');
      animSelect.value = 'tilt';
      animSelect.dispatchEvent(new Event('change'));
      await new Promise((r) => setTimeout(r, 40));
    })()`);

  if (!bar5Result.tiltGate.editable || bar5Result.tiltEditableTracks !== 3 || !(bar5Result as any).idleRefusalReadable) {
    throw new Error(`Bar 5 failed on tilt: ${JSON.stringify(bar5Result)}`);
  }
  if (
    !bar5Result.readOnlySelectRefused ||
    !bar5Result.readOnlyStatusText.startsWith('ANIMATION_TRACK_READ_ONLY:') ||
    bar5Result.idleGate.code !== 'ANIMATION_IDLE_NOT_KEY_EDITABLE' ||
    bar5Result.idleEditableLanes !== 0
  ) {
    throw new Error(`Bar 5 failed on read-only / idle checks: ${JSON.stringify(bar5Result)}`);
  }

  return { slice3bDockCheck, slice3cTabsResult, bar6Note, bar5Result };
}
