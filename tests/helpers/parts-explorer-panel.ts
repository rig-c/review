import { type CdpSession } from './parts-explorer-cdp.ts';
import { withDeadline, WalkDeadlineError } from './walk-deadline.ts';

interface RectSnapshot {
  top: number;
  left: number;
  width: number;
  height: number;
  bottom: number;
}

interface CompareState {
  mode: string | null;
  comparePressed: string | null;
  visibleSides: string[];
  rows: number;
  sideARows: number;
  sideBRows: number;
}

export interface PanelMeasurement {
  caseId: string;
  pageKind: 'compare' | 'single';
  viewport: { width: number; height: number };
  compareModeTransition?: { before: CompareState; after: CompareState };
  explorerOverflowY: string;
  explorerClientHeight: number;
  explorerScrollHeight: number;
  listOverflowY: string;
  listClientHeight: number;
  listScrollHeight: number;
  listScrollTopBefore: number;
  listScrollTopAfter: number;
  toolsBefore: Record<string, RectSnapshot | null>;
  toolsAfter: Record<string, RectSnapshot | null>;
  maxToolDeltaPx: number;
  lastRowReached: boolean;
  lastRowRectAfter: RectSnapshot | null;
  listRectAfter: RectSnapshot | null;
  rowCount: number;
  distinctRowHeights: number[];
  longestSlotName: string;
  longestSlotRowHeight: number | null;
  labelStyleSummary: {
    allNowrap: boolean;
    allOverflowHidden: boolean;
    allTextOverflowEllipsis: boolean;
    allTitlesHaveFullText: boolean;
    allAriaLabelsHaveFullText: boolean;
  };
  thumbnails: {
    sideARows: number;
    sideAImageRows: number;
    sideADrawnCanvases: number;
    sideBRows: number;
    sideBImageRows: number;
    sideBDrawnCanvases: number;
    singleRows: number;
    singleImageRows: number;
    singleDrawnCanvases: number;
    fallbackGlyphRows: Array<{ slot: string; glyph: string; title: string }>;
  };
  interactionsOk: {
    selection: boolean;
    secondRowClick: boolean;
    soloToggle: boolean;
    searchFilter: boolean;
    wholeRigReset: boolean;
  };
}

export const PARTS_EXPLORER_DEADLINES = {
  PARTS_EXPLORER_READY: 15_000,
  // Four times the longest combined post-#469 baseline envelope, rounded up to a second.
  PARTS_EXPLORER_MEASURE: 4_000,
} as const;

export const PARTS_EXPLORER_READINESS = {
  compare: `(() => {
    const rows = document.querySelectorAll('[data-part-list] li button[data-slot]');
    const playBtn = document.getElementById('play');
    const aReady = document.querySelector('#a-root canvas, #a-root img');
    const bReady = document.querySelector('#b-root canvas, #b-root img');
    const failed = [];
    if (!playBtn) failed.push('missing Play');
    if (playBtn?.disabled) failed.push('disabled Play');
    if (!aReady) failed.push('missing A render');
    if (!bReady) failed.push('missing B render');
    if (!rows.length) failed.push('no part rows');
    return { ready: failed.length === 0, failed };
  })()`,
  single: `(() => {
    const rows = document.querySelectorAll('[data-part-list] li button[data-slot]');
    const rigReady = document.querySelector('#rig-root canvas, #rig-root img');
    const failed = [];
    if (!rigReady) failed.push('missing rig render');
    if (!rows.length) failed.push('no part rows');
    return { ready: failed.length === 0, failed };
  })()`,
} as const;

export interface PanelEnvelope {
  caseId: string;
  readinessMs: number;
  measureMs: number;
  combinedMs: number;
}

export async function waitForPartsExplorerReady(
  session: Pick<CdpSession, 'evaluate'>,
  pageKind: PanelMeasurement['pageKind'],
  ms: number = PARTS_EXPLORER_DEADLINES.PARTS_EXPLORER_READY,
): Promise<void> {
  const name = 'PARTS_EXPLORER_READY';
  const expires = performance.now() + ms;
  let lastFailed: string[] = [];
  try {
    await withDeadline(name, ms, async signal => {
      const check = () => {
        signal.throwIfAborted();
        if (performance.now() >= expires) throw new WalkDeadlineError(name, ms);
      };
      for (;;) {
        check();
        const { ready, failed } = await session.evaluate<{ ready: boolean; failed: string[] }>(PARTS_EXPLORER_READINESS[pageKind]);
        lastFailed = failed;
        check();
        if (ready === true) return;
        await Bun.sleep(Math.min(25, Math.max(0, expires - performance.now())));
      }
    });
  } catch (error) {
    if (error instanceof WalkDeadlineError && lastFailed.length) {
      error.message += '; last readiness failures: ' + lastFailed.join(', ');
    }
    throw error;
  }
}

export async function evaluatePanelInBrowser(
  session: CdpSession,
  caseId: string,
  pageKind: 'compare' | 'single',
  viewport: { width: number; height: number },
  longestSlotName: string,
  envelopes?: PanelEnvelope[],
): Promise<PanelMeasurement> {
  await session.setViewport(viewport.width, viewport.height);
  const start = performance.now();
  await waitForPartsExplorerReady(session, pageKind);
  const ready = performance.now();
  const measurement = await measurePartsExplorerPanel(session, caseId, pageKind, viewport, longestSlotName);
  const measured = performance.now();
  envelopes?.push({ caseId, readinessMs: ready - start, measureMs: measured - ready, combinedMs: measured - start });
  return measurement;
}

export function measurePartsExplorerPanel(
  session: Pick<CdpSession, 'evaluate'>,
  caseId: string,
  pageKind: PanelMeasurement['pageKind'],
  viewport: PanelMeasurement['viewport'],
  longestSlotName: string,
  ms: number = PARTS_EXPLORER_DEADLINES.PARTS_EXPLORER_MEASURE,
): Promise<PanelMeasurement> {
  const name = 'PARTS_EXPLORER_MEASURE';
  const expires = performance.now() + ms;
  return withDeadline(name, ms, async () => {
    const measurement = await session.evaluate<PanelMeasurement>(`(async () => {
    const caseId = ${JSON.stringify(caseId)};
    const pageKind = ${JSON.stringify(pageKind)};
    const viewport = ${JSON.stringify(viewport)};
    const longestSlotName = ${JSON.stringify(longestSlotName)};

    const compareButton = pageKind === 'compare' ? document.querySelector('.mode-switch [data-mode="compare"]') : null;
    const readCompareState = buttons => ({
      mode: document.getElementById('stage-layout')?.dataset.workspaceMode ?? null,
      comparePressed: compareButton?.getAttribute('aria-pressed') ?? null,
      visibleSides: [...new Set(buttons.map(btn => btn.dataset.side ?? ''))].sort(),
      rows: buttons.length,
      sideARows: buttons.filter(btn => btn.dataset.side === 'a').length,
      sideBRows: buttons.filter(btn => btn.dataset.side === 'b').length,
    });
    const assertCompareState = ({ mode, comparePressed, visibleSides, sideBRows }) => {
      if (mode !== 'compare' || comparePressed !== 'true' ||
          visibleSides.length !== 2 || visibleSides[0] !== 'a' || visibleSides[1] !== 'b') {
        const missingB = sideBRows === 0 ? '; side B rows/images/drawn=0/0/0' : '';
        throw new Error(caseId + ': PARTS_EXPLORER_COMPARE_PRECONDITION: mode=' + mode +
          ', comparePressed=' + comparePressed + ', visibleSides=' + JSON.stringify(visibleSides) + missingB);
      }
    };
    let compareModeTransition;
    if (pageKind === 'compare') {
      const liveRows = () => [...document.querySelectorAll('#parts-explorer [data-part-list] li > button[data-slot]')];
      const before = readCompareState(liveRows());
      compareButton?.click();
      const after = readCompareState(liveRows());
      compareModeTransition = { before, after };
      if (caseId === 'self-compare-1440x900' && JSON.stringify(before) !== JSON.stringify(after)) {
        throw new Error(caseId + ': PARTS_EXPLORER_COMPARE_PRESS_CHANGED_WIDE: ' + JSON.stringify(compareModeTransition));
      }
      assertCompareState(after);
    }

    // If in compact drawer mode, let the workspace dock Parts before finding its trigger.
    window.dispatchEvent(new Event('resize'));
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));

    const explorer = (document.getElementById('parts-explorer')??document.getElementById('workspace-left'));
    const list = explorer?.querySelector('[data-part-list]');
    if (!explorer || !list) {
      throw new Error('Missing #parts-explorer or [data-part-list]');
    }
    const drawer = list.closest('dialog.workspace-drawer');
    if (drawer && !drawer.open) {
      const trigger = document.querySelector('.workspace-drawer-triggers [aria-controls="' + CSS.escape(drawer.id) + '"]');
      if (trigger && !trigger.hidden && trigger.getClientRects().length) trigger.click();
    }
    await new Promise(r => setTimeout(r, 120));
    if (drawer && (!drawer.open || !list.getClientRects().length)) {
      throw new Error(caseId + ': PARTS_EXPLORER_DRAWER_NOT_VISIBLE: ' + drawer.id);
    }

    // Ensure list starts scrolled to top
    list.scrollTop = 0;
    explorer.scrollTop = 0;
    const workspaceSources = document.querySelector('.workspace-sources');
    if (workspaceSources) workspaceSources.scrollTop = 0;
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    await new Promise(r => setTimeout(r, 80));

    const r2 = (n) => Math.round(n * 100) / 100;
    const snapRect = (el) => {
      if (!el) return null;
      const b = el.getBoundingClientRect();
      return { top: r2(b.top), left: r2(b.left), width: r2(b.width), height: r2(b.height), bottom: r2(b.bottom) };
    };

    const getToolElements = () => ({
      heading: explorer.querySelector('h2') || document.querySelector('.parts-header h2'),
      wholeBtn: explorer.querySelector('[data-part-whole]'),
      searchInput: explorer.querySelector('[data-part-search]') || document.getElementById('part-search'),
      soloToggle: explorer.querySelector('.part-solo') || explorer.querySelector('[data-part-solo]'),
      statusCount: explorer.querySelector('[data-part-status]'),
    });

    const collectToolsSnapshot = () => {
      const els = getToolElements();
      return {
        heading: snapRect(els.heading),
        wholeBtn: snapRect(els.wholeBtn),
        searchInput: snapRect(els.searchInput),
        soloToggle: snapRect(els.soloToggle),
        statusCount: snapRect(els.statusCount),
      };
    };

    const canvasHasPixels = (canvas) => {
      if (!canvas || canvas.width === 0 || canvas.height === 0) return false;
      const ctx = canvas.getContext('2d');
      if (!ctx) return false;
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      for (let i = 3; i < data.length; i += 4) {
        if (data[i] > 0) return true;
      }
      return false;
    };

    const buttons = [...list.querySelectorAll('li > button[data-slot]')];
    if (pageKind === 'compare') {
      assertCompareState(readCompareState(buttons));
    }

    const toolsBefore = collectToolsSnapshot();
    const listScrollTopBefore = r2(list.scrollTop);

    // Count drawn canvases at top of scroll + scroll through to let IntersectionObserver / scroll listener paint all rows
    const rowHeightsSet = new Set();
    let longestSlotRowHeight = null;
    let allNowrap = true;
    let allOverflowHidden = true;
    let allTextOverflowEllipsis = true;
    let allTitlesHaveFullText = true;
    let allAriaLabelsHaveFullText = true;

    for (const btn of buttons) {
      const h = r2(btn.getBoundingClientRect().height);
      rowHeightsSet.add(h);
      const slot = btn.getAttribute('data-slot') || '';
      if (slot === longestSlotName) {
        longestSlotRowHeight = h;
      }
      const labelEl = btn.querySelector('.part-label');
      if (!labelEl) {
        allNowrap = false;
        allOverflowHidden = false;
        allTextOverflowEllipsis = false;
      } else {
        const cs = getComputedStyle(labelEl);
        if (cs.whiteSpace !== 'nowrap') allNowrap = false;
        if (cs.overflow !== 'hidden' && cs.overflowX !== 'hidden') allOverflowHidden = false;
        if (cs.textOverflow !== 'ellipsis') allTextOverflowEllipsis = false;
        const fullText = labelEl.textContent || '';
        const title = btn.getAttribute('title') || '';
        const aria = btn.getAttribute('aria-label') || '';
        // row.title starts with slot (without "A · " prefix), while aria-label includes the full label
        if (!slot || !title.startsWith(slot)) allTitlesHaveFullText = false;
        if (!fullText || !aria.includes(fullText)) allAriaLabelsHaveFullText = false;
      }
    }

    // Now scroll the active scroller to its bottom to test Change 1 Bar:
    // If list itself is scrollable (after fix), scroll list; if before fix list is not scrollable, scroll whichever ancestor scrolls (#parts-explorer or .workspace-sources)
    const listIsScrollable = list.scrollHeight > list.clientHeight + 1;
    if (listIsScrollable) {
      // Step through scroll positions so any lazy thumbnails paint, ending at scrollHeight
      const steps = 4;
      for (let s = 1; s <= steps; s++) {
        list.scrollTop = Math.ceil((list.scrollHeight * s) / steps);
        list.dispatchEvent(new Event('scroll'));
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        await new Promise(r => setTimeout(r, 30));
      }
    } else if (explorer.scrollHeight > explorer.clientHeight + 1) {
      explorer.scrollTop = explorer.scrollHeight;
      explorer.dispatchEvent(new Event('scroll'));
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      await new Promise(r => setTimeout(r, 40));
    } else if (workspaceSources && workspaceSources.scrollHeight > workspaceSources.clientHeight + 1) {
      workspaceSources.scrollTop = workspaceSources.scrollHeight;
      workspaceSources.dispatchEvent(new Event('scroll'));
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      await new Promise(r => setTimeout(r, 40));
    }

    const toolsAfter = collectToolsSnapshot();
    const listScrollTopAfter = r2(list.scrollTop);

    let maxToolDeltaPx = 0;
    for (const key of Object.keys(toolsBefore)) {
      const b = toolsBefore[key];
      const a = toolsAfter[key];
      if (!b || !a) continue;
      for (const prop of ['top', 'left', 'width', 'height', 'bottom']) {
        const diff = Math.abs(a[prop] - b[prop]);
        if (diff > maxToolDeltaPx) maxToolDeltaPx = r2(diff);
      }
    }

    const lastBtn = buttons[buttons.length - 1] || null;
    const lastRowRectAfter = snapRect(lastBtn);
    const listRectAfter = snapRect(list);
    const explorerRectAfter = snapRect(explorer);
    const containerRect = listIsScrollable ? listRectAfter : explorerRectAfter;
    const lastRowReached = !!(
      lastRowRectAfter &&
      containerRect &&
      lastRowRectAfter.bottom <= containerRect.bottom + 1.5 &&
      lastRowRectAfter.top >= containerRect.top - 1.5
    );

    // Inspect thumbnails across all rows
    let sideARows = 0;
    let sideAImageRows = 0;
    let sideADrawnCanvases = 0;
    let sideBRows = 0;
    let sideBImageRows = 0;
    let sideBDrawnCanvases = 0;
    let singleRows = 0;
    let singleImageRows = 0;
    let singleDrawnCanvases = 0;
    const fallbackGlyphRows = [];

    for (const btn of buttons) {
      const side = btn.getAttribute('data-side');
      const slot = btn.getAttribute('data-slot') || '';
      const thumb = btn.querySelector('.part-thumb');
      const isImg = thumb?.getAttribute('data-thumbnail') === 'image';
      const canvas = thumb?.querySelector('canvas');
      const drawn = canvasHasPixels(canvas);
      if (side === 'a') {
        sideARows++;
        if (isImg) sideAImageRows++;
        if (drawn) sideADrawnCanvases++;
      } else if (side === 'b') {
        sideBRows++;
        if (isImg) sideBImageRows++;
        if (drawn) sideBDrawnCanvases++;
      } else {
        singleRows++;
        if (isImg) singleImageRows++;
        if (drawn) singleDrawnCanvases++;
      }
      if (!isImg) {
        fallbackGlyphRows.push({
          slot,
          glyph: thumb?.textContent || '',
          title: btn.getAttribute('title') || '',
        });
      }
    }

    // Verify interactions: first and second row clicks, Solo, search, and Whole rig reset
    let selectionOk = false;
    let secondRowClickOk = false;
    let soloToggleOk = false;
    let searchFilterOk = false;
    let wholeRigResetOk = false;

    const isLiveSelection = ({ side, slot }) =>
      [...list.querySelectorAll('li > button[data-slot][aria-pressed="true"]')]
        .some(btn => btn.dataset.side === side && btn.dataset.slot === slot);

    if (buttons.length >= 2) {
      const { side: firstSide, slot: firstSlot } = buttons[0].dataset;
      buttons[0].click();
      selectionOk = isLiveSelection({ side: firstSide, slot: firstSlot });

      // Selection can replace or reorder rows. Use the second row in the current list.
      const secondButton = list.querySelectorAll('li > button[data-slot]')[1];
      if (!secondButton?.isConnected) {
        throw new Error(caseId + ': PARTS_EXPLORER_SECOND_ROW_DISCONNECTED');
      }
      const { side, slot } = secondButton.dataset;
      secondButton.click();
      secondRowClickOk = isLiveSelection({ side, slot });

      const soloInput = explorer.querySelector('[data-part-solo]');
      if (soloInput) {
        soloInput.click();
        soloToggleOk = soloInput.checked === true;
        soloInput.click();
      }

      const searchInput = explorer.querySelector('[data-part-search]') || document.getElementById('part-search');
      if (searchInput) {
        const targetSlot = buttons[0].getAttribute('data-slot') || '';
        searchInput.value = targetSlot;
        searchInput.dispatchEvent(new Event('input', { bubbles: true }));
        const afterFilterButtons = [...list.querySelectorAll('li > button[data-slot]')];
        searchFilterOk = afterFilterButtons.length > 0 && afterFilterButtons.length < buttons.length;
        searchInput.value = '';
        searchInput.dispatchEvent(new Event('input', { bubbles: true }));
      }

      const wholeBtn = explorer.querySelector('[data-part-whole]');
      if (wholeBtn) {
        wholeBtn.click();
        wholeRigResetOk = wholeBtn.getAttribute('aria-pressed') === 'true';
      }
    }

    // Scroll back to top so screenshots show the top of the panel with tools + initial rows cleanly
    list.scrollTop = 0;
    list.dispatchEvent(new Event('scroll'));
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    await new Promise(r => setTimeout(r, 40));

    return {
      caseId,
      pageKind,
      viewport,
      ...(compareModeTransition ? { compareModeTransition } : {}),
      explorerOverflowY: getComputedStyle(explorer).overflowY,
      explorerClientHeight: explorer.clientHeight,
      explorerScrollHeight: explorer.scrollHeight,
      listOverflowY: getComputedStyle(list).overflowY,
      listClientHeight: list.clientHeight,
      listScrollHeight: list.scrollHeight,
      listScrollTopBefore,
      listScrollTopAfter,
      toolsBefore,
      toolsAfter,
      maxToolDeltaPx,
      lastRowReached,
      lastRowRectAfter,
      listRectAfter,
      rowCount: buttons.length,
      distinctRowHeights: [...rowHeightsSet],
      longestSlotName,
      longestSlotRowHeight,
      labelStyleSummary: {
        allNowrap,
        allOverflowHidden,
        allTextOverflowEllipsis,
        allTitlesHaveFullText,
        allAriaLabelsHaveFullText,
      },
      thumbnails: {
        sideARows,
        sideAImageRows,
        sideADrawnCanvases,
        sideBRows,
        sideBImageRows,
        sideBDrawnCanvases,
        singleRows,
        singleImageRows,
        singleDrawnCanvases,
        fallbackGlyphRows,
      },
      interactionsOk: {
        selection: selectionOk,
        secondRowClick: secondRowClickOk,
        soloToggle: soloToggleOk,
        searchFilter: searchFilterOk,
        wholeRigReset: wholeRigResetOk,
      },
    };
  })()`);
    if (performance.now() >= expires) throw new WalkDeadlineError(name, ms);
    return measurement;
  });
}
