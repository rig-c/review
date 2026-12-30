import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CdpSession } from './animation-editor-cdp.ts';

/** Measure dock clipping at both the legacy entry size and #741's ruling size, in both languages. */
export async function captureDockEvidence(session: CdpSession, directory: string, phase: string) {
  for (const [width, height] of [[1440, 900], [1600, 1000]]) {
    await session.setViewport(width!, height!);
    for (const language of ['en', 'ko']) {
      await session.evaluate(`(async () => {
        const select = document.getElementById('settings-language');
        select.value = '${language}'; select.dispatchEvent(new Event('change'));
        await new Promise((resolve) => setTimeout(resolve, 100));
      })()`);
      const measurement = await session.evaluate(`(() => {
        const dock = document.querySelector('.inspector').getBoundingClientRect();
        const lanes = document.querySelector('.animation-lanes').getBoundingClientRect();
        const ruler = document.querySelector('[data-animation-ruler]').getBoundingClientRect();
        const rows = [...document.querySelectorAll('.animation-lanes .animation-lane, .animation-lanes .animation-readonly-lane')].map(node => node.getBoundingClientRect()).filter(rect => rect.height > 0);
        const nodes = [...document.querySelectorAll('.inspector, .inspector-heading, .applied-records, #animation-dock, #animation-dock *')];
        return {width: innerWidth, height: innerHeight, language: document.documentElement.lang,
          visibleRows: rows.filter(rect => rect.top >= ruler.bottom - 1.5 && rect.bottom <= Math.min(lanes.bottom, dock.bottom) + 1.5).length,
          rowRects: rows.slice(0, 6).map(rect => ({top: rect.top, bottom: rect.bottom, height: rect.height})),
          rectangles: nodes.filter(node => node.closest('.animation-inspection') === null || node.parentElement?.classList.contains('animation-inspection') || node.parentElement?.classList.contains('animation-dock-status')).map(node => {
            const rect = node.getBoundingClientRect(), style = getComputedStyle(node);
            return {node: node.id || node.className, text: node.textContent?.slice(0, 1200), top: rect.top, bottom: rect.bottom, height: rect.height, overflowY: style.overflowY, scrollHeight: node.scrollHeight, clientHeight: node.clientHeight};
          })};
      })()`);
      const name = `${phase}-${width}x${height}-${language}`;
      await writeFile(join(directory, `${name}.json`), JSON.stringify(measurement, null, 2));
      await writeFile(join(directory, `${name}.png`), await session.screenshot());
    }
  }
  await session.setViewport(1600, 1000);
  await session.evaluate(`(async () => { const select = document.getElementById('settings-language'); select.value = 'en'; select.dispatchEvent(new Event('change')); await new Promise(resolve => setTimeout(resolve, 100)); })()`);
}

// Read geometry only: resizing is driven through the shared separator's pointer handlers.
export async function measureBottomPanel(session: CdpSession) {
  return session.evaluate<{ height: number; visibleRows: number }>(`(() => {
    const dock = document.querySelector('.inspector').getBoundingClientRect();
    const lanes = document.querySelector('.animation-lanes').getBoundingClientRect();
    const ruler = document.querySelector('[data-animation-ruler]').getBoundingClientRect();
    const rows = [...document.querySelectorAll('.animation-lanes .animation-lane, .animation-lanes .animation-readonly-lane')];
    return { height: dock.height, visibleRows: rows.filter(el => {
      const r = el.getBoundingClientRect();
      return r.height > 0 && r.top >= Math.max(ruler.bottom, lanes.top, dock.top) - 1.5 &&
        r.bottom <= Math.min(lanes.bottom, dock.bottom, innerHeight) + 1.5;
    }).length };
  })()`);
}

export async function checkPanelResize(
  session: CdpSession,
  screenshotDir: string | null,
  server: { readonly port: number | undefined },
) {
  // #781 measures the existing shared panel at 1600x1000 before user resizing.
  await session.setViewport(1600, 1000);
  await session.goto(`http://127.0.0.1:${server.port}`);

  // Wait for player and rebuild status (animations_from source) to load, and switch to Animate (playback) inspector
  const initDiag = await session.evaluate<{
    playerState: string;
    message: string;
    animOptions: string[];
    sourceAvailable: boolean;
  }>(`(async () => {
      for (let i = 0; i < 400; i++) {
        const ed = window.rigReviewEditor;
        const pState = document.getElementById('player-state')?.textContent ?? '';
        if (pState === 'Rig load failed') break;
        const rigReady = document.querySelector('#rig-root canvas, #rig-root img');
        const animSelect = document.getElementById('animation-select');
        if (ed && rigReady && animSelect?.options?.length > 0 && ed.animation.source()?.available) break;
        await new Promise((r) => setTimeout(r, 25));
      }
      const playbackTab = document.querySelector('[data-inspector="playback"]');
      if (playbackTab) playbackTab.click();
      const animSelect = document.getElementById('animation-select');
      if (animSelect && animSelect.value !== 'tilt') {
        animSelect.value = 'tilt';
        animSelect.dispatchEvent(new Event('change'));
      }
      await new Promise((r) => setTimeout(r, 60));
      return {
        playerState: document.getElementById('player-state')?.textContent ?? '',
        rigEmpty: document.getElementById('rig-empty')?.textContent ?? '',
        message: document.getElementById('message')?.textContent ?? '',
        animOptions: animSelect ? [...animSelect.options].map((o) => o.value) : [],
        sourceAvailable: !!window.rigReviewEditor?.animation?.source()?.available,
      };
    })()`);
  if (initDiag.playerState === 'Rig load failed' || !initDiag.animOptions.includes('tilt')) {
    throw new Error(`Player initialization failed: ${JSON.stringify(initDiag)}`);
  }

  if (screenshotDir) await captureDockEvidence(session, screenshotDir, 'default');
  const defaultPanel = await measureBottomPanel(session);
  const separator = await session.evaluate<{ x: number; y: number }>(`(() => {
      const r = document.querySelector('.workspace-inspectorHeight[role="separator"]').getBoundingClientRect();
      if (!r.width || !r.height) throw new Error('Bottom-panel separator is not visible');
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
  await session.dispatchMouseEvent({ type: 'mouseMoved', ...separator });
  await session.dispatchMouseEvent({ type: 'mousePressed', ...separator, button: 'left', buttons: 1 });
  await session.dispatchMouseEvent({ type: 'mouseMoved', x: separator.x, y: separator.y - 100, button: 'left', buttons: 1 });
  await session.dispatchMouseEvent({ type: 'mouseReleased', x: separator.x, y: separator.y - 100, button: 'left', buttons: 0 });
  await Bun.sleep(100);
  const resizedPanel = await measureBottomPanel(session);
  if (resizedPanel.height <= defaultPanel.height || resizedPanel.visibleRows < 3) {
    throw new Error(`User resize failed: ${JSON.stringify({ defaultPanel, resizedPanel })}`);
  }
  if (screenshotDir) await captureDockEvidence(session, screenshotDir, 'user-resized');

  // The shared workspace already persists the committed size; verify a real navigation reload.
  await session.goto(`http://127.0.0.1:${server.port}`);
  await session.evaluate(`(async () => {
      for (let i = 0; i < 400; i++) {
        if (window.rigReviewEditor?.animation?.source()?.available && document.querySelector('[data-animation-ruler]')) return;
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      throw new Error('Animation editor did not become ready after reload');
    })()`);
  const reloadedPanel = await measureBottomPanel(session);
  if (Math.abs(reloadedPanel.height - resizedPanel.height) > 1) {
    throw new Error(`Reload changed user panel height: ${JSON.stringify({ resizedPanel, reloadedPanel })}`);
  }

  return { defaultPanel, resizedPanel, reloadedPanel };
}
