import { launchChrome } from './software-capture.ts';
import { findBrowserBinary } from '../parts-explorer-browser.ts';

interface CdpResult {
 result?:{value?:unknown};
 exceptionDetails?:{text:string;exception?:{description?:string}};
 data?:string;
}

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
  screenshot(): Promise<Buffer>;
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
    { env: childEnv },
  );

  try {
    const wsUrl = new URL(chrome.endpoint), deadline = performance.now() + 10_000;
    let pageTarget: { type: string; webSocketDebuggerUrl?: string } | undefined;
    while (performance.now() < deadline && !pageTarget?.webSocketDebuggerUrl) {
      const targets = (await (await fetch(`http://${wsUrl.host}/json/list`)).json()) as Array<{ type: string; webSocketDebuggerUrl?: string }>;
      pageTarget = targets.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
      if (!pageTarget?.webSocketDebuggerUrl) await Bun.sleep(25);
    }
    if (!pageTarget?.webSocketDebuggerUrl) {
      await chrome.close();
      throw new Error('No page target found in DevTools JSON list');
    }

    const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
    await new Promise<void>((resolve, reject) => {
      ws.onopen = () => resolve();
      ws.onerror = err => reject(err);
    });

    let nextId = 0;
    const pending = new Map<number, { resolve: (val: CdpResult) => void; reject: (err: Error) => void }>();
    ws.onmessage = event => {
      const msg = JSON.parse(String(event.data));
      if (typeof msg.id === 'number' && pending.has(msg.id)) {
        const entry = pending.get(msg.id)!;
        pending.delete(msg.id);
        if (msg.error) entry.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else entry.resolve(msg.result);
      }
    };

    const send = (method: string, params: Record<string, unknown> = {}): Promise<CdpResult> => {
      const id = ++nextId;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          if (pending.delete(id)) {
            reject(new Error(`CDP ${method} timed out after 60s`));
          }
        }, 60_000);
        pending.set(id, {
          resolve: val => { clearTimeout(timer); resolve(val); },
          reject: err => { clearTimeout(timer); reject(err); },
        });
        ws.send(JSON.stringify({ id, method, params }));
      });
    };

    await send('Page.enable');
    await send('Runtime.enable');

    return {
      async setViewport(width: number, height: number) {
        await send('Emulation.setDeviceMetricsOverride', {
          width,
          height,
          deviceScaleFactor: 1,
          mobile: false,
        });
      },
      async goto(url: string) {
        await send('Page.navigate', { url });
        for (let i = 0; i < 100; i++) {
          const res = await send('Runtime.evaluate', {
            expression: 'document.readyState',
            returnByValue: true,
          });
          if (res?.result?.value === 'complete') break;
          await new Promise(r => setTimeout(r, 50));
        }
        await send('Page.bringToFront');
        const focus = await send('Runtime.evaluate', { expression: 'document.hasFocus()', returnByValue: true });
        if (focus?.result?.value !== true) await send('Emulation.setFocusEmulationEnabled', { enabled: true });
      },
      async evaluate<T>(expression: string): Promise<T> {
        const res = await send('Runtime.evaluate', {
          expression,
          awaitPromise: true,
          returnByValue: true,
        });
        if (res?.exceptionDetails) {
          throw new Error(
            `Runtime.evaluate exception: ${res.exceptionDetails.text} ${res.exceptionDetails.exception?.description || ''}`,
          );
        }
        return res?.result?.value as T;
      },
      async dispatchMouseEvent(params) {
        await send('Input.dispatchMouseEvent', {
          type: params.type,
          x: params.x,
          y: params.y,
          button: params.button ?? 'left',
          buttons: params.buttons ?? (params.type === 'mouseReleased' ? 0 : 1),
          clickCount: params.clickCount ?? 1,
          modifiers: params.modifiers ?? 0,
        });
      },
      async screenshot(): Promise<Buffer> {
        const res = await send('Page.captureScreenshot', { format: 'png' });
        if (!res.data) throw new Error('Missing CDP screenshot data');
        return Buffer.from(res.data, 'base64');
      },
      async close() {
        try { ws.close(); } catch {}
        await chrome.close();
      },
    };
  } catch (error) {
    await chrome.close();
    throw error;
  }
}
