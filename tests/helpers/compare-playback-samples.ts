import type { InputCdpSession } from '../parts-explorer-browser.ts';

export const COMPARE_WIDTH_BREAKPOINTS = [1600, 1440, 1100, 1050, 850, 780, 700, 550, 540, 460] as const;

export interface BreakpointMeasurement {
  width: number;
  height: number;
  frameSamples: number;
  distinct: {
    aViewportHeights: number[];
    bViewportHeights: number[];
    refViewportHeights: number[];
    refPaneHeights: number[];
    paneLabelHeights: number[];
    statusHeights: number[];
    retiredPaneFooters: number[];
    sharedTimeWidths: number[];
    aRootLefts: string[];
    aRootTops: string[];
    aRootTransforms: string[];
    aCanvasWidths: number[];
    aCanvasHeights: number[];
    aCanvasTops: number[];
    aCanvasRelTops: number[];
    bRootLefts: string[];
    bRootTops: string[];
    bRootTransforms: string[];
    bCanvasWidths: number[];
    bCanvasHeights: number[];
    bCanvasTops: number[];
    bCanvasRelTops: number[];
  };
  seenRendererLabels: string[];
  seenFrameLabels: string[];
  seenTimeLabels: string[];
  tabularNums: string;
  singleLineEllipsisOk: boolean;
  titlesMatchTextOk: boolean;
  titleMismatches: string[];
  wrappingItems: string[];
}

export async function measureComparePlayback(session: InputCdpSession, port: number | undefined) {
  const compareResults: BreakpointMeasurement[] = [];

  await session.setViewport(1600, 900);
  await session.goto(`http://127.0.0.1:${port}/`);

  for (const width of COMPARE_WIDTH_BREAKPOINTS) {
    console.error(`[step] measuring compare@${width}x900`);
    const height = 900;
    await session.setViewport(width, height);

    const measurement = await session.evaluate<BreakpointMeasurement>(`(async () => {
      const waitReady = async () => {
        for (let i = 0; i < 650; i++) {
          const playBtn = document.getElementById('play');
          const aCanvas = document.querySelector('#a-root canvas, #a-root img');
          const bCanvas = document.querySelector('#b-root canvas, #b-root img');
          if (playBtn && !playBtn.disabled && aCanvas && bCanvas) return;
          const msg = document.getElementById('message')?.textContent || '';
          if (msg.includes('Comparison unavailable')) break;
          await new Promise(r => setTimeout(r, 25));
        }
        const v = document.getElementById('reference-video');
        const msg = document.getElementById('message')?.textContent;
        const aEmp = document.getElementById('a-empty')?.textContent;
        const bEmp = document.getElementById('b-empty')?.textContent;
        const rEmp = document.getElementById('reference-empty')?.textContent;
        const rHidden = document.getElementById('reference-empty')?.hidden;
        const aHidden = document.getElementById('a-empty')?.hidden;
        const bHidden = document.getElementById('b-empty')?.hidden;
        const vInfo = v ? { src: v.currentSrc, duration: v.duration, readyState: v.readyState, networkState: v.networkState, errCode: v.error?.code, errMsg: v.error?.message, rHidden, aHidden, bHidden } : null;
        throw new Error('Timed out waiting for compare page readiness at ' + ${width} + ': msg=' + msg + ' a=' + aEmp + ' b=' + bEmp + ' ref=' + rEmp + ' v=' + JSON.stringify(vInfo));
      };
      await waitReady();
      document.querySelector('.mode-switch [data-mode="playback"]').click();
      // First let viewport resize, workspace-ui apply(), ResizeObserver, and fit() settle completely
      window.dispatchEvent(new Event('resize'));
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r)))));
      await new Promise(r => setTimeout(r, 80));

      const waitSettled = async () => {
        for (let i = 0; i < 200; i++) {
          const v = document.getElementById('reference-video');
          const trace = document.getElementById('trace')?.textContent || '';
          if (v && !v.seeking && v.paused && trace.startsWith('{') && JSON.parse(trace).presentation?.inspection) return true;
          await new Promise(r => setTimeout(r, 15));
        }
        return false;
      };
      if (!await waitSettled()) throw new Error('Initial pair did not settle');
      // Reset to t=0 before starting this breakpoint's measurement if not already at 0
      const scrubReset = document.getElementById('scrub');
      if (Number(scrubReset.value) !== 0) {
        scrubReset.value = '0';
        scrubReset.dispatchEvent(new Event('input', { bubbles: true }));
        if (!await waitSettled()) throw new Error('Pair reset did not settle');
      }
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));

      const r1 = (n) => Math.round(n * 100) / 100;
      const aViewportHeights = new Set();
      const bViewportHeights = new Set();
      const refViewportHeights = new Set();
      const refPaneHeights = new Set();
      const paneLabelHeights = new Set();
      const statusHeights = new Set();
      const retiredPaneFooters = new Set();
      const sharedTimeWidths = new Set();

      const aRootLefts = new Set();
      const aRootTops = new Set();
      const aRootTransforms = new Set();
      const aCanvasWidths = new Set();
      const aCanvasHeights = new Set();
      const aCanvasTops = new Set();
      const aCanvasRelTops = new Set();

      const bRootLefts = new Set();
      const bRootTops = new Set();
      const bRootTransforms = new Set();
      const bCanvasWidths = new Set();
      const bCanvasHeights = new Set();
      const bCanvasTops = new Set();
      const bCanvasRelTops = new Set();

      const seenRendererLabels = new Set();
      const seenFrameLabels = new Set();
      const seenTimeLabels = new Set();
      const titleMismatches = new Set();
      const wrappingItems = new Set();

      let frameSamples = 0;

      const aVp = document.getElementById('a-viewport');
      const bVp = document.getElementById('b-viewport');
      const refVp = document.getElementById('reference-viewport');
      const refPane = document.getElementById('reference-pane');
      const paneLabels = ['reference-label', 'a-label', 'b-label'].map(id => document.getElementById(id));
      const status = document.getElementById('message').closest('.status-bar') || document.getElementById('message');
      const sharedTime = document.getElementById('time');
      const aRenderer = document.getElementById('a-renderer');
      const bRenderer = document.getElementById('b-renderer');
      const aRoot = document.getElementById('a-root');
      const bRoot = document.getElementById('b-root');

      const rigLabels = paneLabels.slice(1);

      const sample = () => {
        frameSamples++;
        const aVpRect = aVp.getBoundingClientRect();
        const bVpRect = bVp.getBoundingClientRect();
        const refVpRect = refVp.getBoundingClientRect();
        const refPaneRect = refPane.getBoundingClientRect();

        aViewportHeights.add(r1(aVpRect.height));
        bViewportHeights.add(r1(bVpRect.height));
        refViewportHeights.add(r1(refVpRect.height));
        refPaneHeights.add(r1(refPaneRect.height));

        for (const label of paneLabels) paneLabelHeights.add(r1(label.getBoundingClientRect().height));
        statusHeights.add(r1(status.getBoundingClientRect().height));
        retiredPaneFooters.add(document.querySelectorAll('.pane-foot').length);
        sharedTimeWidths.add(r1(sharedTime.getBoundingClientRect().width));

        aRootLefts.add(aRoot.style.left);
        aRootTops.add(aRoot.style.top);
        aRootTransforms.add(aRoot.style.transform);

        bRootLefts.add(bRoot.style.left);
        bRootTops.add(bRoot.style.top);
        bRootTransforms.add(bRoot.style.transform);

        // Sample static drawn image (or canvas) inside #a-root and #b-root
        const aDrawn = aRoot.querySelector('img') || aRoot.querySelector('canvas');
        const bDrawn = bRoot.querySelector('img') || bRoot.querySelector('canvas');
        if (aDrawn) {
          const rect = aDrawn.getBoundingClientRect();
          aCanvasWidths.add(r1(rect.width));
          aCanvasHeights.add(r1(rect.height));
          aCanvasTops.add(r1(rect.top));
          aCanvasRelTops.add(r1(rect.top - aVpRect.top));
        }
        if (bDrawn) {
          const rect = bDrawn.getBoundingClientRect();
          bCanvasWidths.add(r1(rect.width));
          bCanvasHeights.add(r1(rect.height));
          bCanvasTops.add(r1(rect.top));
          bCanvasRelTops.add(r1(rect.top - bVpRect.top));
        }

        for (const renderer of [aRenderer, bRenderer]) {
          const text = renderer.textContent.trim();
          if (text) seenRendererLabels.add(text);
        }
        for (const label of rigLabels) if (label.textContent.includes(' · F')) seenFrameLabels.add(label.textContent);
        if (sharedTime.textContent.trim()) seenTimeLabels.add(sharedTime.textContent);

        for (const item of rigLabels) {
          const txt = item.textContent || '';
          const title = item.getAttribute('title') || '';
          if (txt && title !== txt) {
            titleMismatches.add(item.id + ': text=' + JSON.stringify(txt) + ' title=' + JSON.stringify(title));
          }
          const cs = getComputedStyle(item);
          if (cs.whiteSpace !== 'nowrap' || cs.textOverflow !== 'ellipsis' || cs.overflow !== 'hidden') {
            wrappingItems.add(item.id + ': whiteSpace=' + cs.whiteSpace + ' textOverflow=' + cs.textOverflow + ' overflow=' + cs.overflow);
          }
        }
      };

      // Include intermediate label and status mutations between animation frames.
      const mo = new MutationObserver(() => sample());
      for (const node of [...paneLabels, status]) mo.observe(node, { childList: true, subtree: true, characterData: true });

      let sampling = true;
      sample();
      const rafLoop = () => {
        if (!sampling) return;
        sample();
        requestAnimationFrame(rafLoop);
      };
      requestAnimationFrame(rafLoop);

      // 1. Sample initial paused state at t=0
      await new Promise(r => setTimeout(r, 80));

      // 2. Play one full loop
      const video = document.getElementById('reference-video');
      const playBtn = document.getElementById('play');
      playBtn.click();

      // Wait for playback to advance through frames and complete one loop (or wrap around)
      const startWait = performance.now();
      while (performance.now() - startWait < 1300) {
        if (video.paused && performance.now() - startWait > 300) break;
        await new Promise(r => setTimeout(r, 20));
      }
      if (!video.paused) playBtn.click();
      await new Promise(r => setTimeout(r, 50));

      // 3. Perform seeks across both t<0.3 (both meshes fresh) and t>=0.3 (rigid mesh cached, mesh fresh)
      // plus #seek button (triggers synchronizing state + decoded timestamp message)
      const scrub = document.getElementById('scrub');
      for (const seekT of ['0.08', '0.16', '0.45', '0.65', '0.85']) {
        scrub.value = seekT;
        scrub.dispatchEvent(new Event('input', { bubbles: true }));
        if (!await waitSettled()) throw new Error('Pair seek did not settle');
        sample();
      }

      const timeInput = document.getElementById('time-input');
      const seekBtn = document.getElementById('seek');
      timeInput.value = '0.1234';
      seekBtn.click();
      if (!await waitSettled()) throw new Error('Pair seconds seek did not settle');
      sample();

      // Placeholder text also must leave stage dimensions and camera transforms fixed.
      const [firstRigLabel] = rigLabels;
      const prevText = firstRigLabel.textContent, prevTitle = firstRigLabel.title;
      firstRigLabel.textContent = '— s';
      firstRigLabel.title = '— s';
      sample();
      firstRigLabel.textContent = prevText;
      firstRigLabel.title = prevTitle;
      sample();

      sampling = false;
      mo.disconnect();

      return {
        width: ${width},
        height: ${height},
        frameSamples,
        distinct: {
          aViewportHeights: [...aViewportHeights],
          bViewportHeights: [...bViewportHeights],
          refViewportHeights: [...refViewportHeights],
          refPaneHeights: [...refPaneHeights],
          paneLabelHeights: [...paneLabelHeights],
          statusHeights: [...statusHeights],
          retiredPaneFooters: [...retiredPaneFooters],
          sharedTimeWidths: [...sharedTimeWidths],
          aRootLefts: [...aRootLefts],
          aRootTops: [...aRootTops],
          aRootTransforms: [...aRootTransforms],
          aCanvasWidths: [...aCanvasWidths],
          aCanvasHeights: [...aCanvasHeights],
          aCanvasTops: [...aCanvasTops],
          aCanvasRelTops: [...aCanvasRelTops],
          bRootLefts: [...bRootLefts],
          bRootTops: [...bRootTops],
          bRootTransforms: [...bRootTransforms],
          bCanvasWidths: [...bCanvasWidths],
          bCanvasHeights: [...bCanvasHeights],
          bCanvasTops: [...bCanvasTops],
          bCanvasRelTops: [...bCanvasRelTops],
        },
        seenRendererLabels: [...seenRendererLabels],
        seenFrameLabels: [...seenFrameLabels],
        seenTimeLabels: [...seenTimeLabels],
        tabularNums: getComputedStyle(sharedTime).fontVariantNumeric,
        singleLineEllipsisOk: wrappingItems.size === 0,
        titlesMatchTextOk: titleMismatches.size === 0,
        titleMismatches: [...titleMismatches].slice(0, 5),
        wrappingItems: [...wrappingItems].slice(0, 5),
      };
    })()`);

    compareResults.push(measurement);
  }
  return compareResults;
}
