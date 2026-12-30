import { launchChrome } from './software-capture.ts';
import { findBrowserBinary } from '../parts-explorer-browser.ts';

// jscpd:ignore-start -- standalone raw-CDP harness keeps clip-screenshot and 15s Target.attachToTarget session distinct from compare-mode/server-lifecycle harnesses
export interface CdpSession {
  setViewport(width: number, height: number): Promise<void>;
  goto(url: string): Promise<void>;
  evaluate<T>(expression: string): Promise<T>;
  dispatchMouseEvent(params: {
    type: 'mousePressed' | 'mouseMoved' | 'mouseReleased';
    x: number;
    y: number;
    button?: 'left' | 'none';
    buttons?: number;
    clickCount?: number;
    modifiers?: number;
  }): Promise<void>;
  screenshot(clip?: { x: number; y: number; width: number; height: number }): Promise<Buffer>;
  close(): Promise<void>;
}

export async function launchCdpSession(profileDir: string): Promise<CdpSession> {
  const bin = findBrowserBinary();
  const isHeadlessShell = bin.includes('headless');
  const childEnv: Record<string, string | undefined> = {
    ...process.env,
    DBUS_SESSION_BUS_ADDRESS: '/dev/null',
    DBUS_SYSTEM_BUS_ADDRESS: '/dev/null',
  };
  delete childEnv.DISPLAY;
  delete childEnv.WAYLAND_DISPLAY;
  const chrome = await launchChrome(
    [
      bin,
      isHeadlessShell ? '--headless' : '--headless=new',
      '--ozone-platform=headless',
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--in-process-gpu',
      '--use-gl=angle',
      '--use-angle=swiftshader-webgl',
      '--enable-unsafe-swiftshader',
      '--ignore-gpu-blocklist',
      `--user-data-dir=${profileDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--autoplay-policy=no-user-gesture-required',
      '--mute-audio',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
    ],
    {
      env: childEnv,
    },
  );

  try {
    const { endpoint: wsUrl } = chrome;

    const ws = new WebSocket(wsUrl);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out opening CDP WebSocket')), 15000);
      ws.onopen = () => {
        clearTimeout(timer);
        resolve();
      };
      ws.onerror = (err) => {
        clearTimeout(timer);
        reject(err);
      };
    });

    let nextId = 1;
    const pending = new Map<
      number,
      { method: string; timer: ReturnType<typeof setTimeout>; resolve: (val: any) => void; reject: (err: Error) => void }
    >();
    ws.onmessage = (event) => {
      const msg = JSON.parse(String(event.data));
      if (typeof msg.id === 'number') {
        const entry = pending.get(msg.id);
        if (entry) {
          clearTimeout(entry.timer);
          pending.delete(msg.id);
          if (msg.error) entry.reject(new Error(`${entry.method}: ${msg.error.message || JSON.stringify(msg.error)}`));
          else entry.resolve(msg.result);
        }
      }
    };
    ws.onclose = () => {
      for (const entry of pending.values()) {
        clearTimeout(entry.timer);
        entry.reject(new Error(`WebSocket closed during ${entry.method} (bin=${bin}): ${chrome.stderrTail}`));
      }
      pending.clear();
    };

    // Every CDP command has an explicit 15s timeout
    const send = (method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<any> =>
      new Promise((resolve, reject) => {
        const id = nextId++;
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`CDP timeout (15000ms) on ${method}`));
        }, 15000);
        pending.set(id, { method, timer, resolve, reject });
        ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
      });

    const { targetInfos } = await send('Target.getTargets');
    const pageTarget =
      targetInfos.find((t: any) => t.type === 'page') ?? (await send('Target.createTarget', { url: 'about:blank' }));
    const targetId = pageTarget.targetId;
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    await send('Page.enable', {}, sessionId);
    await send('Runtime.enable', {}, sessionId);

    return {
      async setViewport(width: number, height: number) {
        await send(
          'Emulation.setDeviceMetricsOverride',
          { width, height, deviceScaleFactor: 1, mobile: false },
          sessionId,
        );
      },
      // jscpd:ignore-end
      async goto(url: string) {
        await send('Page.navigate', { url }, sessionId);
        await Bun.sleep(100);
        for (let i = 0; i < 100; i++) {
          const res = await send(
            'Runtime.evaluate',
            {
              expression: 'document.readyState === "complete" && window.location.href === ' + JSON.stringify(url),
              returnByValue: true,
            },
            sessionId,
          );
          if (res?.result?.value === true) break;
          await Bun.sleep(50);
        }
      },
      async evaluate<T>(expression: string): Promise<T> {
        const res = await send(
          'Runtime.evaluate',
          { expression, awaitPromise: true, returnByValue: true },
          sessionId,
        );
        if (res?.exceptionDetails) {
          const desc =
            res.exceptionDetails.exception?.description ||
            res.exceptionDetails.text ||
            JSON.stringify(res.exceptionDetails);
          throw new Error(`Browser evaluate error: ${desc}`);
        }
        return res?.result?.value as T;
      },
      async dispatchMouseEvent(params) {
        await send(
          'Input.dispatchMouseEvent',
          {
            type: params.type,
            x: params.x,
            y: params.y,
            button: params.button ?? 'left',
            buttons: params.buttons ?? (params.type === 'mouseReleased' ? 0 : 1),
            clickCount: params.clickCount ?? 1,
            modifiers: params.modifiers ?? 0,
          },
          sessionId,
        );
      },
      async screenshot(clip?: { x: number; y: number; width: number; height: number }): Promise<Buffer> {
        const res = await send(
          'Page.captureScreenshot',
          {
            format: 'png',
            ...(clip ? { clip: { ...clip, scale: 1 } } : {}),
          },
          sessionId,
        );
        return Buffer.from(res.data, 'base64');
      },
      async close() {
        try {
          ws.close();
        } catch {}
        try {
          await chrome.close();
        } catch {}
      },
    };
  } catch (error) {
    await chrome.close();
    throw error;
  }
}
