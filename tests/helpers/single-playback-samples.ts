import type { InputCdpSession } from '../parts-explorer-browser.ts';

export interface SingleReviewMeasurement {
  width: number;
  height: number;
  frameSamples: number;
  distinct: {
    rigViewportHeights: number[];
    refViewportHeights: number[];
    stageFooterHeights: number[];
    footerHeights: number[];
    rigRootLefts: string[];
    rigRootTops: string[];
    rigRootTransforms: string[];
    rigCanvasWidths: number[];
    rigCanvasHeights: number[];
    rigCanvasTops: number[];
  };
  tabularNums: {
    timeLabel: string;
    frameLabel: string;
  };
}

export async function measureSinglePlayback(session: InputCdpSession, port: number | undefined) {
  // Measure Single-review page in Animate mode at 1440x900 and 780x900
  const singleResults: SingleReviewMeasurement[] = [];
  await session.setViewport(1440, 900);
  await session.goto(`http://127.0.0.1:${port}/`);
  for (const width of [1440, 780]) {
    const height = 900;
    await session.setViewport(width, height);

    const singleMeasurement = await session.evaluate<SingleReviewMeasurement>(`(async () => {
      for (let i = 0; i < 200; i++) {
        const playBtn = document.getElementById('play');
        const canvas = document.querySelector('#rig-root canvas, #rig-root img');
        const refEmpty = document.getElementById('reference-empty');
        if (playBtn && !playBtn.disabled && canvas && refEmpty && refEmpty.hidden) break;
        await new Promise(r => setTimeout(r, 25));
      }
      // Switch to Animate mode (Playback inspector)
      const animateBtn = document.querySelector('[data-mode="playback"], [data-inspector="playback"]');
      if (animateBtn instanceof HTMLElement) animateBtn.click();
      await new Promise(r => setTimeout(r, 80));
      const scrubReset = document.getElementById('scrub');
      scrubReset.value = '0';
      scrubReset.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise(r => setTimeout(r, 80));
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));

      const r1 = (n) => Math.round(n * 100) / 100;
      const rigViewportHeights = new Set();
      const refViewportHeights = new Set();
      const stageFooterHeights = new Set();
      const footerHeights = new Set();
      const rigRootLefts = new Set();
      const rigRootTops = new Set();
      const rigRootTransforms = new Set();
      const rigCanvasWidths = new Set();
      const rigCanvasHeights = new Set();
      const rigCanvasTops = new Set();

      let frameSamples = 0;
      const rigVp = document.getElementById('rig-viewport');
      const refVp = document.getElementById('reference-viewport');
      const stageFooter = document.querySelector('.stage-footer');
      const footer = document.querySelector('footer');
      const rigRoot = document.getElementById('rig-root');
      const timeLabel = document.getElementById('time-label');
      const frameLabel = document.getElementById('frame-label');

      const sample = () => {
        frameSamples++;
        rigViewportHeights.add(r1(rigVp.getBoundingClientRect().height));
        refViewportHeights.add(r1(refVp.getBoundingClientRect().height));
        if (stageFooter) stageFooterHeights.add(r1(stageFooter.getBoundingClientRect().height));
        footerHeights.add(r1(footer.getBoundingClientRect().height));

        rigRootLefts.add(rigRoot.style.left);
        rigRootTops.add(rigRoot.style.top);
        rigRootTransforms.add(rigRoot.style.transform);

        const drawn = rigRoot.querySelector('img') || rigRoot.querySelector('canvas');
        if (drawn) {
          const rect = drawn.getBoundingClientRect();
          rigCanvasWidths.add(r1(rect.width));
          rigCanvasHeights.add(r1(rect.height));
          rigCanvasTops.add(r1(rect.top));
        }
      };

      let sampling = true;
      sample();
      const rafLoop = () => {
        if (!sampling) return;
        sample();
        requestAnimationFrame(rafLoop);
      };
      requestAnimationFrame(rafLoop);

      await new Promise(r => setTimeout(r, 60));
      const playBtn = document.getElementById('play');
      playBtn.click();
      await new Promise(r => setTimeout(r, 1200));
      if (playBtn.getAttribute('aria-pressed') === 'true' || playBtn.textContent?.includes('Pause')) playBtn.click();
      await new Promise(r => setTimeout(r, 60));

      const scrub = document.getElementById('scrub');
      scrub.value = '0.5';
      scrub.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise(r => setTimeout(r, 100));

      sampling = false;
      return {
        width: ${width},
        height: ${height},
        frameSamples,
        distinct: {
          rigViewportHeights: [...rigViewportHeights],
          refViewportHeights: [...refViewportHeights],
          stageFooterHeights: [...stageFooterHeights],
          footerHeights: [...footerHeights],
          rigRootLefts: [...rigRootLefts],
          rigRootTops: [...rigRootTops],
          rigRootTransforms: [...rigRootTransforms],
          rigCanvasWidths: [...rigCanvasWidths],
          rigCanvasHeights: [...rigCanvasHeights],
          rigCanvasTops: [...rigCanvasTops],
        },
        tabularNums: {
          timeLabel: getComputedStyle(timeLabel).fontVariantNumeric,
          frameLabel: getComputedStyle(frameLabel).fontVariantNumeric,
        },
      };
    })()`);
    singleResults.push(singleMeasurement);
  }
  return singleResults;
}
