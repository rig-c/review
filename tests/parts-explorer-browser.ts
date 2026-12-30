/**
 * Browser verification for issue #233:
 * - Fixed tool area (.parts-tools / .parts-header) + scrolling [data-part-list] in both compare and single-review panels.
 * - Scrolling [data-part-list] to its last row does not move the tools' bounding rectangles (maxToolDeltaPx === 0)
 *   and brings the last row into view inside the list scroller.
 * - Every row in [data-part-list] has one height across the full list, including the longest slot name in the fixture,
 *   with single-line ellipsis on .part-label and full text preserved in title and aria-label.
 * - Compare page registers PartThumbnails for both sides (a and b) from each side's build (model + loaded.pageImages),
 *   drawing canvas thumbnails and keeping the type glyph + tooltip reason note when no thumbnail can be cut.
 * - First and second row clicks, search, Solo, and Whole rig reset remain intact.
 */
import { type PanelEnvelope, type PanelMeasurement, evaluatePanelInBrowser } from './helpers/parts-explorer-panel.ts';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { PROBE_MP4_BASE64, buildTwentySlotModel } from './helpers/parts-explorer-fixture.ts';
import { loadCompare } from '../src/compare.ts';
import { startCompareServer } from '../src/compare-server.ts';
import { loadReview } from '../src/manifest.ts';
import { startServer } from '../src/server.ts';
import { type CdpSession, launchCdpSession } from './helpers/parts-explorer-cdp.ts';

export { type CdpSession, type InputCdpSession, type CdpPageEvent, cdpRequests, navigationReadyExpression, navigateCdpPage, findBrowserBinary, launchCdpSession } from './helpers/parts-explorer-cdp.ts';
export { buildTwentySlotModel } from './helpers/parts-explorer-fixture.ts';
export { type PanelMeasurement, PARTS_EXPLORER_DEADLINES, PARTS_EXPLORER_READINESS, waitForPartsExplorerReady, evaluatePanelInBrowser, measurePartsExplorerPanel } from './helpers/parts-explorer-panel.ts';

export async function runPartsExplorerVerification(options?: {
  screenshotDir?: string;
  assertBars?: boolean;
  envelopes?: PanelEnvelope[];
}): Promise<{
  measurements: PanelMeasurement[];
  failures: string[];
  screenshots: string[];
}> {
  const root = await mkdtemp(join(tmpdir(), 'review-233-'));
  const profileDir = join(root, 'chrome-profile');
  await mkdir(profileDir, { recursive: true });

  const refPath = join(root, 'ref.mp4');
  await writeFile(refPath, Buffer.from(PROBE_MP4_BASE64, 'base64'));

  // 1. Prepare self-contained 20-slot fixture (includes longest slot name + 1 fallback slot with no declared page region)
  const modelJsonA = await buildTwentySlotModel('a');
  const modelJsonB = await buildTwentySlotModel('b');
  const rigidPng = await readFile(new URL('./fixtures/strip-probe/images/rigid.png', import.meta.url));
  const meshPng = await readFile(new URL('./fixtures/strip-probe/images/mesh.png', import.meta.url));
  const motionJson = await readFile(new URL('./fixtures/strip-probe/motion.json', import.meta.url), 'utf8');
  const gateRaw = JSON.parse(await readFile(new URL('./fixtures/strip-probe/gate.json', import.meta.url), 'utf8'));

  for (const side of ['a', 'b'] as const) {
    await mkdir(join(root, 'self', side, 'build'), { recursive: true });
    await mkdir(join(root, 'self', side, 'images'), { recursive: true });
    await writeFile(join(root, 'self', side, 'build/skeleton.model.json'), side === 'a' ? modelJsonA : modelJsonB);
    await writeFile(join(root, 'self', side, 'build/rigid.png'), rigidPng);
    await writeFile(join(root, 'self', side, 'build/mesh.png'), meshPng);
    await writeFile(join(root, 'self', side, 'build/no_region.png'), rigidPng);
    await writeFile(join(root, 'self', side, 'images/rigid.png'), rigidPng);
    await writeFile(join(root, 'self', side, 'images/mesh.png'), meshPng);
    await writeFile(join(root, 'self', side, 'images/no_region.png'), rigidPng);
    await writeFile(join(root, 'self', side, 'motion.json'), motionJson);
    await writeFile(join(root, 'self', side, 'gate.json'), JSON.stringify(gateRaw));
  }

  const singleSelfDir = join(root, 'self-single');
  await mkdir(join(singleSelfDir, 'build'), { recursive: true });
  await mkdir(join(singleSelfDir, 'images'), { recursive: true });
  await writeFile(join(singleSelfDir, 'build/skeleton.model.json'), modelJsonA);
  await writeFile(join(singleSelfDir, 'build/rigid.png'), rigidPng);
  await writeFile(join(singleSelfDir, 'build/mesh.png'), meshPng);
  await writeFile(join(singleSelfDir, 'build/no_region.png'), rigidPng);
  await writeFile(join(singleSelfDir, 'images/rigid.png'), rigidPng);
  await writeFile(join(singleSelfDir, 'images/mesh.png'), meshPng);
  await writeFile(join(singleSelfDir, 'images/no_region.png'), rigidPng);
  await writeFile(join(singleSelfDir, 'motion.json'), motionJson);
  await writeFile(join(singleSelfDir, 'gate.json'), JSON.stringify(gateRaw));
  await writeFile(join(singleSelfDir, 'ref.mp4'), Buffer.from(PROBE_MP4_BASE64, 'base64'));
  await writeFile(
    join(singleSelfDir, 'review.json'),
    JSON.stringify({
      schema: 'rig-review/1',
      id: 'single-probe-233',
      title: 'Single Probe #233',
      revision: '1',
      model: 'build/skeleton.model.json',
      motion: 'motion.json',
      animations: [{ id: 'inspect', label: 'Inspect' }],
      references: [{ id: 'ref-video', label: 'Reference Video', type: 'video', path: 'ref.mp4' }],
      checkpoints: [],
      axes: [],
    }),
  );

  const selfComparePkg = await loadCompare({
    a: join(root, 'self/a'),
    b: join(root, 'self/b'),
    reference: refPath,
    animation: 'inspect',
  });
  const selfCompareServer = await startCompareServer(selfComparePkg, { port: 0, stateDir: join(root, 'state-self-compare') });

  const selfSinglePkg = await loadReview(singleSelfDir);
  const selfSingleServer = await startServer(selfSinglePkg, { port: 0, stateDir: join(root, 'state-self-single') });

  const measurements: PanelMeasurement[] = [];
  const screenshots: string[] = [];
  let session: CdpSession | null = null;

  try {
    session = await launchCdpSession(profileDir);

    await session.setViewport(1440, 900);
    await session.goto(`http://127.0.0.1:${selfCompareServer.port}/`);
    measurements.push(
      await evaluatePanelInBrowser(
        session,
        'self-compare-1440x900',
        'compare',
        { width: 1440, height: 900 },
        'hem_ownership_lower_back_drape_panel',
        options?.envelopes,
      ),
    );
    if (options?.screenshotDir) {
      await mkdir(options.screenshotDir, { recursive: true });
      const panelRect = await session.evaluate<{ x: number; y: number; width: number; height: number }>(`(() => {
        const el = (document.getElementById('parts-explorer')??document.getElementById('workspace-left'));
        const r = el.getBoundingClientRect();
        return { x: Math.max(0, Math.floor(r.left - 4)), y: Math.max(0, Math.floor(r.top - 4)), width: Math.ceil(r.width + 8), height: Math.ceil(r.height + 8) };
      })()`);
      const panelPng = await session.screenshot(panelRect);
      const panelPath = join(options.screenshotDir, 'compare-parts-panel.png');
      await writeFile(panelPath, panelPng);
      screenshots.push(panelPath);
    }

    measurements.push(
      await evaluatePanelInBrowser(
        session,
        'self-compare-460x900',
        'compare',
        { width: 460, height: 900 },
        'hem_ownership_lower_back_drape_panel',
        options?.envelopes,
      ),
    );

    await session.setViewport(1440, 900);
    await session.goto(`http://127.0.0.1:${selfSingleServer.port}/`);
    measurements.push(
      await evaluatePanelInBrowser(
        session,
        'self-single-1440x900',
        'single',
        { width: 1440, height: 900 },
        'hem_ownership_lower_back_drape_panel',
        options?.envelopes,
      ),
    );
  } finally {
    if (session) await session.close();
    selfCompareServer.stop();
    selfSingleServer.stop();
    await rm(root, { recursive: true, force: true });
  }

  const failures: string[] = [];
  for (const m of measurements) {
    if (m.listOverflowY !== 'auto' && m.listOverflowY !== 'scroll') {
      failures.push(`${m.caseId}: expected [data-part-list] overflow-y auto/scroll, got ${m.listOverflowY}`);
    }
    if (m.listScrollTopAfter <= m.listScrollTopBefore) {
      failures.push(`${m.caseId}: expected [data-part-list] to scroll (${m.listScrollTopBefore} -> ${m.listScrollTopAfter})`);
    }
    if (m.maxToolDeltaPx !== 0) {
      failures.push(`${m.caseId}: tools moved during list scroll (maxToolDeltaPx=${m.maxToolDeltaPx})`);
    }
    if (!m.lastRowReached) {
      failures.push(`${m.caseId}: scrolling to end did not bring last row into view`);
    }
    if (m.distinctRowHeights.length !== 1) {
      failures.push(`${m.caseId}: expected 1 distinct row height across full list, got ${JSON.stringify(m.distinctRowHeights)}`);
    }
    if (m.longestSlotRowHeight !== m.distinctRowHeights[0]) {
      failures.push(`${m.caseId}: longest slot "${m.longestSlotName}" height ${m.longestSlotRowHeight} !== ${m.distinctRowHeights[0]}`);
    }
    if (
      !m.labelStyleSummary.allNowrap ||
      !m.labelStyleSummary.allOverflowHidden ||
      !m.labelStyleSummary.allTextOverflowEllipsis ||
      !m.labelStyleSummary.allTitlesHaveFullText ||
      !m.labelStyleSummary.allAriaLabelsHaveFullText
    ) {
      failures.push(`${m.caseId}: label ellipsis/title/aria-label bar failed: ${JSON.stringify(m.labelStyleSummary)}`);
    }
    if (m.pageKind === 'compare') {
      if (m.thumbnails.sideAImageRows === 0 || m.thumbnails.sideADrawnCanvases === 0) {
        failures.push(`${m.caseId}: side A thumbnails not drawn (${JSON.stringify(m.thumbnails)})`);
      }
      if (m.thumbnails.sideBImageRows === 0 || m.thumbnails.sideBDrawnCanvases === 0) {
        failures.push(`${m.caseId}: side B thumbnails not drawn (${JSON.stringify(m.thumbnails)})`);
      }
    } else {
      if (m.thumbnails.singleImageRows === 0 || m.thumbnails.singleDrawnCanvases === 0) {
        failures.push(`${m.caseId}: single-review thumbnails not drawn (${JSON.stringify(m.thumbnails)})`);
      }
    }
    if (m.caseId.startsWith('self-')) {
      const hasFallback = m.thumbnails.fallbackGlyphRows.some(
        r =>
          r.slot === 'no_region_fallback_slot' &&
          (r.glyph === '◈' || r.glyph === '◇') &&
          r.title.includes('type icon:'),
      );
      if (!hasFallback) {
        failures.push(`${m.caseId}: fallback glyph + tooltip reason note missing for no_region_fallback_slot`);
      }
    }
    if (
      !m.interactionsOk.selection ||
      !m.interactionsOk.secondRowClick ||
      !m.interactionsOk.soloToggle ||
      !m.interactionsOk.searchFilter ||
      !m.interactionsOk.wholeRigReset
    ) {
      failures.push(`${m.caseId}: interaction check failed: ${JSON.stringify(m.interactionsOk)}`);
    }
  }

  if (options?.assertBars !== false && failures.length > 0) {
    throw new Error(`Parts explorer browser verification failed:\n${failures.join('\n')}`);
  }

  return { measurements, failures, screenshots };
}

if (import.meta.main) {
  const assertBars = process.env.NO_ASSERT !== '1';
  const emitBase64 = process.env.SCREENSHOT_BASE64 === '1';
  const screenshotDir = process.env.SCREENSHOT_DIR || (emitBase64 ? await mkdtemp(join(tmpdir(), 'review-233-shots-')) : undefined);
  const outJson = process.env.OUT_JSON || undefined;
  const envelopes = outJson ? [] as PanelEnvelope[] : undefined;
  const result = await runPartsExplorerVerification({ screenshotDir, assertBars, envelopes });
  const screenshotBase64: Record<string, string> = {};
  if (emitBase64 && screenshotDir) {
    for (const p of result.screenshots) {
      const name = p.split(/[\\/]/).pop()!;
      screenshotBase64[name] = (await readFile(p)).toString('base64');
    }
    if (!process.env.SCREENSHOT_DIR) {
      await rm(screenshotDir, { recursive: true, force: true });
    }
  }
  if (outJson) {
    await writeFile(outJson, JSON.stringify({ ...result, envelopes }, null, 2));
  }
  console.log(JSON.stringify({
    failures: result.failures,
    screenshots: result.screenshots,
    ...(emitBase64 ? { screenshotBase64 } : {}),
    summary: result.measurements.map(m => ({
      caseId: m.caseId,
      explorerOverflowY: m.explorerOverflowY,
      explorerScrollHeight: m.explorerScrollHeight,
      explorerClientHeight: m.explorerClientHeight,
      listOverflowY: m.listOverflowY,
      listScrollHeight: m.listScrollHeight,
      listClientHeight: m.listClientHeight,
      maxToolDeltaPx: m.maxToolDeltaPx,
      lastRowReached: m.lastRowReached,
      distinctRowHeights: m.distinctRowHeights,
      longestSlotRowHeight: m.longestSlotRowHeight,
      sideAImageRows: m.thumbnails.sideAImageRows,
      sideADrawnCanvases: m.thumbnails.sideADrawnCanvases,
      sideBImageRows: m.thumbnails.sideBImageRows,
      sideBDrawnCanvases: m.thumbnails.sideBDrawnCanvases,
      singleImageRows: m.thumbnails.singleImageRows,
      singleDrawnCanvases: m.thumbnails.singleDrawnCanvases,
    })),
  }, null, 2));
}
