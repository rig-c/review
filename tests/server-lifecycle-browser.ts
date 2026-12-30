/**
 * Browser verification for issue #236:
 * - Single-review and compare servers exit 0 and free their port within the stated grace period + margin
 *   after the only open browser tab closes, printing one reason line.
 * - Reloading an open tab or closing one of two open tabs does not stop the server; closing the remaining
 *   tab stops it after the grace period.
 * - Killing the browser process with SIGKILL (-9, no pagehide or sendBeacon) tears down the loopback
 *   socket so the server exits 0 within the grace period + margin and frees its port.
 * - Opening 8 browser windows across 2 managed-front instances (sharing one front origin) does not exhaust
 *   the browser's 6-connection HTTP/1.1 pool: all 8 windows load promptly, comment send in the 8th window
 *   completes, and a 9th page loads cleanly.
 * - Dropping the live socket while the only browser window remains open reconnects within the grace period
 *   so the server survives.
 * - Uses generated fixtures only; never conditionally enters external directories.
 */
import { cp, mkdir, mkdtemp, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openReview } from '../src/open.ts';
import { LOCAL_COMMENTS_ROUTE } from '../src/local-comments.ts';
import {type CdpBrowser, isPortListening, launchCdpBrowser, r2, spawnServerProcess} from './helpers/lifecycle-processes.ts';

export interface CloseBarResult {
  pageKind: 'single' | 'compare';
  graceMs: number;
  marginMs: number;
  elapsedMs: number;
  exitCode: number | null;
  portFreed: boolean;
  exitLine: string | null;
  passed: boolean;
}

export interface ReloadAndTwoTabsResult {
  pageKind: 'single' | 'compare';
  graceMs: number;
  aliveAfterReload: boolean;
  connectionsAfterReload: number;
  uiIntactAfterReload: boolean;
  connectionsWithTwoTabs: number;
  aliveAfterFirstTabClosed: boolean;
  connectionsAfterFirstTabClosed: number;
  exitedAfterSecondTabClosed: boolean;
  elapsedAfterSecondTabCloseMs: number;
  passed: boolean;
}

export interface KilledBrowserResult {
  graceMs: number;
  marginMs: number;
  pagehideUsed: false;
  elapsedMs: number;
  exitCode: number | null;
  portFreed: boolean;
  exitLine: string | null;
  passed: boolean;
}

export interface EightManagedFrontWindowsResult {
  frontOrigin: string;
  instancesCount: number;
  windowsOpened: number;
  windowLoadTimesMs: number[];
  allEightLoadedWithin3s: boolean;
  eighthWindowSendStatus: number;
  eighthWindowCommentAcknowledged: boolean;
  ninthPageLoaded: boolean;
  ninthPageLoadMs: number;
  workersExitedAfterAllClosed: boolean;
  passed: boolean;
}

export interface DroppedSocketReconnectResult {
  graceMs: number;
  droppedCount: number;
  reconnectedWithinGrace: boolean;
  reconnectElapsedMs: number;
  aliveAfterGrace: boolean;
  connectionsAfterGrace: number;
  uiIntactAfterGrace: boolean;
  passed: boolean;
}

export interface ServerLifecycleBrowserReport {
  browserBinary: string;
  closeBars: CloseBarResult[];
  reloadAndTwoTabs: ReloadAndTwoTabsResult[];
  killedBrowser: KilledBrowserResult;
  eightManagedFrontWindows: EightManagedFrontWindowsResult;
  droppedSocketReconnect: DroppedSocketReconnectResult;
  failures: string[];
}

export async function runServerLifecycleBrowserVerification(_options?: {
  assertBars?: boolean;
}): Promise<ServerLifecycleBrowserReport> {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'review-236-browser-')));
  const pkgA = join(root, 'pkg-a');
  const pkgB = join(root, 'pkg-b');
  const ref = join(root, 'reference.mov');
  await cp(join(import.meta.dir, 'fixtures/strip-probe'), pkgA, { recursive: true });
  await cp(pkgA, pkgB, { recursive: true });
  await cp(join(pkgA, 'reference.mov'), ref);

  const mainProfile = join(root, 'chrome-main');
  await mkdir(mainProfile, { recursive: true });

  const closeBars: CloseBarResult[] = [];
  const reloadAndTwoTabs: ReloadAndTwoTabsResult[] = [];
  const failures: string[] = [];
  let browser: CdpBrowser | null = null;
  let killedBrowserResult: KilledBrowserResult | null = null;
  let eightManagedFrontWindows: EightManagedFrontWindowsResult | null = null;
  let droppedSocketReconnect: DroppedSocketReconnectResult | null = null;

  try {
    browser = await launchCdpBrowser(mainProfile);

    // 1. Close-only-tab exit timing, exit code 0, freed port, and reason line (single & compare)
    for (const pageKind of ['single', 'compare'] as const) {
      const graceMs = 600;
      const marginMs = 1_000;
      const readySelector = pageKind === 'single' ? '#rig-root canvas, #rig-root img' : '#a-root canvas, #a-root img';
      const srv = await spawnServerProcess({
        mode: pageKind,
        pkgA,
        pkgB,
        ref,
        stateDir: join(root, `state-close-${pageKind}`),
        graceMs,
        unopenedTimeoutMs: 30_000,
      });
      try {
        const tab = await browser.openTab(srv.url, readySelector);
        await srv.waitForConnections(1);
        const closeAt = performance.now();
        await browser.closeTab(tab.targetId);
        const { exitCode, exitLine } = await srv.waitForExit(graceMs + marginMs);
        const elapsedMs = r2(performance.now() - closeAt);
        const portFreed = !(await isPortListening(srv.port));
        const expectedPrefix =
          pageKind === 'single'
            ? `review: exiting — last review window closed (0 live connections for ${graceMs}ms).`
            : `review compare: exiting — last review window closed (0 live connections for ${graceMs}ms).`;
        const passed =
          exitCode === 0 &&
          portFreed &&
          elapsedMs >= graceMs - 100 &&
          elapsedMs <= graceMs + marginMs &&
          exitLine === expectedPrefix;
        if (!passed) {
          failures.push(
            `Close bar (${pageKind}) failed: exitCode=${exitCode}, portFreed=${portFreed}, elapsedMs=${elapsedMs}, exitLine=${JSON.stringify(exitLine)}`,
          );
        }
        closeBars.push({
          pageKind,
          graceMs,
          marginMs,
          elapsedMs,
          exitCode,
          portFreed,
          exitLine,
          passed,
        });
      } finally {
        await srv.kill();
      }
    }

    // 2. Reload and two-tab behavior on both single and compare pages
    for (const pageKind of ['single', 'compare'] as const) {
      const graceMs = 500;
      const readySelector = pageKind === 'single' ? '#rig-root canvas, #rig-root img' : '#a-root canvas, #a-root img';
      const srv = await spawnServerProcess({
        mode: pageKind,
        pkgA,
        pkgB,
        ref,
        stateDir: join(root, `state-reload-${pageKind}`),
        graceMs,
        unopenedTimeoutMs: 30_000,
      });
      try {
        const tab1 = await browser.openTab(srv.url, readySelector);
        await srv.waitForConnections(1);

        // Reload tab 1 and wait past graceMs
        await browser.send('Page.reload', {}, tab1.sessionId);
        await Bun.sleep(graceMs + 250);
        const connectionsAfterReload = await srv.waitForConnections(1, 2_000);
        const aliveAfterReload = srv.proc.exitCode === null && (await isPortListening(srv.port));
        const uiIntactAfterReload = await browser.evaluate<boolean>(
          tab1.sessionId,
          `Boolean(document.querySelector(${JSON.stringify(readySelector)})) && Boolean(document.getElementById('scrub')) && Boolean(document.getElementById('layer-mesh'))`,
        );

        // Open tab 2 to the same URL
        const tab2 = await browser.openTab(srv.url, readySelector);
        const connectionsWithTwoTabs = await srv.waitForConnections(2, 3_000);

        // Close tab 1 and wait past graceMs: server must stay alive because tab 2 is still open
        await browser.closeTab(tab1.targetId);
        await Bun.sleep(graceMs + 250);
        const connectionsAfterFirstTabClosed = await srv.waitForConnections(1, 2_000);
        const aliveAfterFirstTabClosed = srv.proc.exitCode === null && (await isPortListening(srv.port));

        // Close tab 2: server must now exit 0 after graceMs
        const closeSecondAt = performance.now();
        await browser.closeTab(tab2.targetId);
        const { exitCode } = await srv.waitForExit(graceMs + 1_200);
        const elapsedAfterSecondTabCloseMs = r2(performance.now() - closeSecondAt);
        const exitedAfterSecondTabClosed = exitCode === 0 && !(await isPortListening(srv.port));

        const passed =
          aliveAfterReload &&
          connectionsAfterReload === 1 &&
          uiIntactAfterReload &&
          connectionsWithTwoTabs === 2 &&
          aliveAfterFirstTabClosed &&
          connectionsAfterFirstTabClosed === 1 &&
          exitedAfterSecondTabClosed;
        if (!passed) {
          failures.push(
            `Reload/2-tab bar (${pageKind}) failed: ${JSON.stringify({
              aliveAfterReload,
              connectionsAfterReload,
              uiIntactAfterReload,
              connectionsWithTwoTabs,
              aliveAfterFirstTabClosed,
              connectionsAfterFirstTabClosed,
              exitedAfterSecondTabClosed,
            })}`,
          );
        }
        reloadAndTwoTabs.push({
          pageKind,
          graceMs,
          aliveAfterReload,
          connectionsAfterReload,
          uiIntactAfterReload,
          connectionsWithTwoTabs,
          aliveAfterFirstTabClosed,
          connectionsAfterFirstTabClosed,
          exitedAfterSecondTabClosed,
          elapsedAfterSecondTabCloseMs,
          passed,
        });
      } finally {
        await srv.kill();
      }
    }

    // 3. Killed browser process (SIGKILL -9, no pagehide or sendBeacon)
    const killGraceMs = 500;
    const killMarginMs = 1_000;
    const killSrv = await spawnServerProcess({
      mode: 'single',
      pkgA,
      pkgB,
      ref,
      stateDir: join(root, 'state-kill'),
      graceMs: killGraceMs,
      unopenedTimeoutMs: 30_000,
    });
    const victimProfile = join(root, 'chrome-victim');
    await mkdir(victimProfile, { recursive: true });
    let victimBrowser: CdpBrowser | null = null;
    try {
      victimBrowser = await launchCdpBrowser(victimProfile);
      await victimBrowser.openTab(killSrv.url, '#rig-root canvas, #rig-root img');
      await killSrv.waitForConnections(1);

      const killAt = performance.now();
      await victimBrowser.killHard();
      victimBrowser = null;

      const { exitCode, exitLine } = await killSrv.waitForExit(killGraceMs + killMarginMs);
      const elapsedMs = r2(performance.now() - killAt);
      const portFreed = !(await isPortListening(killSrv.port));
      const expectedLine = `review: exiting — last review window closed (0 live connections for ${killGraceMs}ms).`;
      const passed =
        exitCode === 0 &&
        portFreed &&
        elapsedMs >= killGraceMs - 100 &&
        elapsedMs <= killGraceMs + killMarginMs &&
        exitLine === expectedLine;
      if (!passed) {
        failures.push(
          `Killed browser bar failed: exitCode=${exitCode}, portFreed=${portFreed}, elapsedMs=${elapsedMs}, exitLine=${JSON.stringify(exitLine)}`,
        );
      }
      killedBrowserResult = {
        graceMs: killGraceMs,
        marginMs: killMarginMs,
        pagehideUsed: false,
        elapsedMs,
        exitCode,
        portFreed,
        exitLine,
        passed,
      };
    } finally {
      if (victimBrowser) await victimBrowser.close();
      await killSrv.kill();
    }

    // 4. Eight windows across 2 managed-front instances (same front origin):
    //    comment send in the 8th window completes and a 9th page loads
    const frontPkg1 = join(root, 'front-pkg-1');
    const frontPkg2 = join(root, 'front-pkg-2');
    await mkdir(frontPkg1, { recursive: true });
    await mkdir(frontPkg2, { recursive: true });
    await cp(join(pkgA, 'build'), join(frontPkg1, 'build'), { recursive: true });
    await cp(join(pkgA, 'motion.json'), join(frontPkg1, 'motion.json'));
    await cp(join(pkgA, 'build'), join(frontPkg2, 'build'), { recursive: true });
    await cp(join(pkgA, 'motion.json'), join(frontPkg2, 'motion.json'));
    await writeFile(
      join(frontPkg2, 'report.json'),
      JSON.stringify({ spec: 'rig-pose-report/1', animation: 'inspect', frameTimes: [0, 0.5, 1] }),
    );
    const frontStateDir = join(root, 'state-front-8');
    const open1 = await openReview(
      { input: frontPkg1, animation: 'inspect', viewOnly: true },
      { stateDir: frontStateDir, direct: true, graceMs: 600, idleMs: 10_000 },
    );
    const open2 = await openReview(
      { input: frontPkg2, animation: 'inspect', viewOnly: true },
      { stateDir: frontStateDir, direct: true, graceMs: 600, idleMs: 10_000 },
    );
    const frontOrigin = new URL(open1.url).origin;
    const cap2 = new URL(open2.url).hash.slice(5);
    const base2Path = new URL(open2.url).pathname;

    const openedTabs: { targetId: string; sessionId: string; elapsedMs: number }[] = [];
    try {
      for (let i = 0; i < 8; i++) {
        const targetUrl = i < 4 ? open1.url : open2.url;
        const t = await browser.openTab(targetUrl, '#rig-root canvas, #rig-root img', 5_000);
        openedTabs.push(t);
      }
      const windowLoadTimesMs = openedTabs.map(t => t.elapsedMs);
      const allEightLoadedWithin3s = windowLoadTimesMs.length === 8 && windowLoadTimesMs.every(ms => ms < 3_000);

      // Send a comment from the 8th window while all sockets are active.
      const tab8 = openedTabs[7]!;
      const sendResult = await browser.evaluate<{ status: number; acknowledged: boolean; sessionStatus: string }>(
        tab8.sessionId,
        `(async () => {
          const sessionUrl = ${JSON.stringify(base2Path + 'api/session')};
          const cur = await (await fetch(sessionUrl)).json();
          const sendId = crypto.randomUUID();
          const response = await fetch(${JSON.stringify(base2Path + LOCAL_COMMENTS_ROUTE.slice(1))}, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Review-Capability': ${JSON.stringify(cap2)},
            },
            body: JSON.stringify({
              sendId,
              sourceHash: cur.sourceHash,
              value: {comments: [{text: 'Sent in the eighth browser window'}]},
            }),
          });
          const receipt = await response.json().catch(() => null);
          const after = await (await fetch(sessionUrl)).json();
          return {status: response.status,
            acknowledged: receipt?.sendId === sendId && typeof receipt?.at === 'string',
            sessionStatus: after.status};
        })()`,
      );

      // Open a 9th browser window while all 8 are still open
      const tab9 = await browser.openTab(open1.url, '#rig-root canvas, #rig-root img', 5_000);
      openedTabs.push(tab9);
      const ninthPageLoaded = true;
      const ninthPageLoadMs = tab9.elapsedMs;

      // Close all 9 windows and verify both workers exit cleanly
      for (const t of openedTabs.splice(0)) {
        await browser.closeTab(t.targetId);
      }
      let workersExitedAfterAllClosed = false;
      for (let i = 0; i < 80; i++) {
        const openFiles = (await readdir(join(frontStateDir, 'open'))).filter(n => /^[a-f0-9]{64}\.json$/.test(n));
        if (openFiles.length === 0) {
          workersExitedAfterAllClosed = true;
          break;
        }
        await Bun.sleep(50);
      }

      const passed =
        allEightLoadedWithin3s &&
        sendResult.status === 200 &&
        sendResult.acknowledged &&
        sendResult.sessionStatus === 'pending' &&
        ninthPageLoaded &&
        ninthPageLoadMs < 3_000 &&
        workersExitedAfterAllClosed;
      if (!passed) {
        failures.push(
          `Eight managed-front windows bar failed: ${JSON.stringify({
            windowLoadTimesMs,
            allEightLoadedWithin3s,
            sendResult,
            ninthPageLoaded,
            ninthPageLoadMs,
            workersExitedAfterAllClosed,
          })}`,
        );
      }
      eightManagedFrontWindows = {
        frontOrigin,
        instancesCount: 2,
        windowsOpened: 8,
        windowLoadTimesMs,
        allEightLoadedWithin3s,
        eighthWindowSendStatus: sendResult.status,
        eighthWindowCommentAcknowledged: sendResult.acknowledged,
        ninthPageLoaded,
        ninthPageLoadMs,
        workersExitedAfterAllClosed,
        passed,
      };
    } finally {
      for (const t of openedTabs.splice(0)) {
        await browser.closeTab(t.targetId).catch(() => {});
      }
    }

    // 5. Dropped live socket while the only browser window is open reconnects within graceMs and server survives
    const dropGraceMs = 700;
    const dropSrv = await spawnServerProcess({
      mode: 'single',
      pkgA,
      pkgB,
      ref,
      stateDir: join(root, 'state-drop'),
      graceMs: dropGraceMs,
      unopenedTimeoutMs: 30_000,
    });
    try {
      const dropTab = await browser.openTab(dropSrv.url, '#rig-root canvas, #rig-root img');
      await dropSrv.waitForConnections(1);

      const dropAt = performance.now();
      const droppedCount = await dropSrv.dropSockets();
      await dropSrv.waitForConnections(0, 200);
      const reconnectedCount = await dropSrv.waitForConnections(1, dropGraceMs - 20);
      const reconnectElapsedMs = r2(performance.now() - dropAt);
      const reconnectedWithinGrace = droppedCount === 1 && reconnectedCount === 1 && reconnectElapsedMs < dropGraceMs;

      // Wait well past graceMs after the drop to prove the server did not exit
      await Bun.sleep(dropGraceMs + 300);
      const connectionsAfterGrace = await dropSrv.getConnections();
      const aliveAfterGrace = dropSrv.proc.exitCode === null && (await isPortListening(dropSrv.port));
      const uiIntactAfterGrace = await browser.evaluate<boolean>(
        dropTab.sessionId,
        `Boolean(document.querySelector('#rig-root canvas, #rig-root img')) && Boolean(document.getElementById('scrub'))`,
      );

      await browser.closeTab(dropTab.targetId);
      await dropSrv.waitForExit(dropGraceMs + 1_000);

      const passed =
        reconnectedWithinGrace &&
        aliveAfterGrace &&
        connectionsAfterGrace === 1 &&
        uiIntactAfterGrace;
      if (!passed) {
        failures.push(
          `Dropped socket reconnect bar failed: ${JSON.stringify({
            droppedCount,
            reconnectedWithinGrace,
            reconnectElapsedMs,
            aliveAfterGrace,
            connectionsAfterGrace,
            uiIntactAfterGrace,
          })}`,
        );
      }
      droppedSocketReconnect = {
        graceMs: dropGraceMs,
        droppedCount,
        reconnectedWithinGrace,
        reconnectElapsedMs,
        aliveAfterGrace,
        connectionsAfterGrace,
        uiIntactAfterGrace,
        passed,
      };
    } finally {
      await dropSrv.kill();
    }

    return {
      browserBinary: browser.bin,
      closeBars,
      reloadAndTwoTabs,
      killedBrowser: killedBrowserResult!,
      eightManagedFrontWindows: eightManagedFrontWindows!,
      droppedSocketReconnect: droppedSocketReconnect!,
      failures,
    };
  } finally {
    if (browser) await browser.close();
    await rm(root, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const assertBars = process.env.NO_ASSERT !== '1';
  const outJson = process.env.OUT_JSON || undefined;
  const report = await runServerLifecycleBrowserVerification({ assertBars });
  if (outJson) {
    await writeFile(outJson, JSON.stringify(report, null, 2) + '\n');
  }
  console.log(JSON.stringify(report, null, 2));
  if (assertBars && report.failures.length > 0) {
    process.exit(1);
  }
}
