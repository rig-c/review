import { withDeadline } from './walk-deadline.ts';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { existsSync, readdirSync } from 'node:fs';
import { launchChrome } from './software-capture.ts';

export interface CdpSession {
  setViewport(width: number, height: number, deviceScaleFactor?: number): Promise<void>;
  goto(url: string, locale?: 'en' | 'ko', observe?: (result: {loaderId?: string}) => void): Promise<void>;
  evaluate<T>(expression: string): Promise<T>;
  screenshot(clip?: { x: number; y: number; width: number; height: number }): Promise<Buffer>;
  close(): Promise<void>;
}

export interface InputCdpSession extends CdpSession {
  mouse(type:'mouseMoved'|'mousePressed'|'mouseReleased'|'mouseWheel',x:number,y:number,deltaY?:number):Promise<void>;
  touch(type:'touchStart'|'touchMove'|'touchEnd',points:{x:number;y:number;id:number}[]):Promise<void>;
}

export type CdpPageEvent = {method:string; params?:Record<string, unknown>; sessionId?:string};
type CdpEventHandler = (event: CdpPageEvent, send: (method: string, params?: Record<string, unknown>) => Promise<unknown>) => void | Promise<void>;

interface EvaluationReply {
  result?: {value?: unknown};
  exceptionDetails?: {exception?: {description?: string}; text?: string};
}

export function cdpRequests(sendMessage: (message: string) => void, timeout?: number, onEvent?: CdpEventHandler) {
  let nextId = 1;
  let failure: ((method: string) => Error) | undefined;
  const pending = new Map<number, {method:string; resolve:(value:unknown)=>void; reject:(error:Error)=>void}>();
  function stop(errorForMethod: (method: string) => Error) {
    const first = failure ??= errorForMethod;
    for (const entry of pending.values()) entry.reject(first(entry.method));
    pending.clear();
  }
  function fail(error: unknown) {
    const cause = error instanceof Error ? error : new Error(String(error));
    stop(() => cause);
  }
  async function send(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<unknown> {
    if (failure) throw failure(method);
    const id = nextId++;
    try {
      const request = () => new Promise((resolve, reject) => {
        pending.set(id, {method, resolve, reject});
        sendMessage(JSON.stringify({id, method, params, ...(sessionId ? {sessionId} : {})}));
      });
      return await (timeout === undefined ? request() : withDeadline('CDP.' + method, timeout, request));
    } finally {
      pending.delete(id);
    }
  }
  return {
    send,
    receive(message: {id?:number; result?:unknown; error?:{message?:string}; method?:string; params?:Record<string, unknown>; sessionId?:string}) {
      if (typeof message.method === 'string' && onEvent) {
        try {
          const result = onEvent({method:message.method, params:message.params, sessionId:message.sessionId},
            (method, params) => send(method, params, message.sessionId));
          if (result) void result.catch(fail);
        } catch (error) {
          fail(error);
        }
        return;
      }
      const entry = typeof message.id === 'number' ? pending.get(message.id) : undefined;
      if (!entry) return;
      if (message.error) entry.reject(new Error(`${entry.method}: ${message.error.message || JSON.stringify(message.error)}`));
      else entry.resolve(message.result);
    },
    disconnect(detail: string) {
      stop(method => new Error(`WebSocket closed during ${method}: ${detail}`));
    }
  };
}

export function navigationReadyExpression(url: string, locale?: 'en' | 'ko'): string {
  const target = new URL(url);
  const query = locale ? [] : [...target.searchParams];
  return `document.readyState === 'complete' &&
    location.origin === ${JSON.stringify(target.origin)} &&
    location.pathname === ${JSON.stringify(target.pathname)} &&
    ${JSON.stringify(query)}.every(([key,value]) => new URLSearchParams(location.search).getAll(key).includes(value))` +
    (locale ? ` && document.documentElement?.lang === ${JSON.stringify(locale)}` : '');
}

export async function navigateCdpPage(
  send: ReturnType<typeof cdpRequests>['send'],
  sessionId: string,
  url: string,
  locale?: 'en' | 'ko',
  observe?: (result: {loaderId?: string}) => void,
): Promise<void> {
  const navigation = await send('Page.navigate', { url }, sessionId) as {errorText?: string; loaderId?: string};
  if (navigation?.errorText) throw new Error('CDP_NAVIGATE_FAILED: ' + navigation.errorText);
  observe?.({loaderId: navigation?.loaderId});
  const expression = navigationReadyExpression(url, locale);
  await Bun.sleep(100);
  for (let i = 0; i < 100; i++) {
    const res = await send('Runtime.evaluate', { expression, returnByValue: true }, sessionId) as EvaluationReply;
    if (res?.result?.value === true) return;
    await Bun.sleep(50);
  }
  throw new Error('CDP_NAVIGATION_NOT_READY');
}

export function findBrowserBinary(): string {
  const macCandidates: string[] = [];
  if (process.platform === 'darwin') {
    const cache = join(homedir(), 'Library', 'Caches', 'ms-playwright');
    if (existsSync(cache)) {
      try {
        const entries = readdirSync(cache).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
        for (const entry of entries.filter(name => /^chromium_headless_shell-\d+$/.test(name))) {
          macCandidates.push(join(cache, entry, `chrome-headless-shell-mac-${process.arch}`, 'chrome-headless-shell'));
        }
        for (const entry of entries.filter(name => /^chromium-\d+$/.test(name))) {
          for (const layout of [`chrome-mac-${process.arch}`, 'chrome-mac']) {
            macCandidates.push(
              join(cache, entry, layout, 'Chromium.app', 'Contents', 'MacOS', 'Chromium'),
              join(cache, entry, layout, 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'),
            );
          }
        }
      } catch {}
    }
  }
  const pwRoot = join(homedir(), '.cache', 'ms-playwright');
  const pwCandidates: string[] = [];
  if (existsSync(pwRoot)) {
    try {
      const entries = readdirSync(pwRoot).sort();
      for (const entry of [
        ...entries.filter(e => e.startsWith('chromium-')),
        ...entries.filter(e => e.startsWith('chromium_headless_shell')),
      ]) {
        pwCandidates.push(
          join(pwRoot, entry, 'chrome-linux', 'chrome'),
          join(pwRoot, entry, 'chrome-linux64', 'chrome'),
          join(pwRoot, entry, 'chrome-headless-shell-linux64', 'chrome-headless-shell'),
          join(pwRoot, entry, 'chrome-linux', 'headless_shell'),
        );
      }
    } catch {}
  }
  const candidates = [
    process.env.CHROME_BIN,
    ...macCandidates,
    ...pwCandidates,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter((item): item is string => !!item);
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  const whichCmd = process.platform === 'win32' ? 'where.exe' : 'which';
  for (const name of ['chrome', 'msedge', 'google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']) {
    const res = Bun.spawnSync([whichCmd, name], { stdout: 'pipe', stderr: 'pipe' });
    if (res.exitCode === 0) {
      const line = new TextDecoder().decode(res.stdout).split(/\r?\n/)[0]?.trim();
      if (line) return line;
    }
  }
  throw new Error('No headless Chromium/Chrome/Edge binary found');
}

export async function launchCdpSession(profileDir: string, options: {sendDeadlineMs?: number; onEvent?: CdpEventHandler; browserArgs?: readonly string[]} = {}): Promise<InputCdpSession> {
  const bin = findBrowserBinary();
  const isHeadlessShell = bin.includes('headless');
  let mouseButtons = 0;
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
      ...(options.browserArgs ?? []),
    ],
    {
      env: childEnv,
    },
  );

  const { endpoint: wsUrl } = chrome;
  let ws: WebSocket | undefined;
  const close = async () => {
    try { ws?.close(); } catch {}
    await chrome.close();
  };
  try {
    const socket = ws = new WebSocket(wsUrl);
    await withDeadline('CDP.connect', 10000, () => new Promise<void>((resolve, reject) => {
      socket.onopen = () => resolve();
      socket.onerror = err => reject(err);
      socket.onclose = () => reject(new Error('WebSocket closed during CDP.connect'));
    }));
    const requests = cdpRequests(message => socket.send(message), options.sendDeadlineMs, options.onEvent);
    socket.onmessage = event => requests.receive(JSON.parse(String(event.data)));
    socket.onclose = socket.onerror = () => requests.disconnect(`bin=${bin}: ${chrome.stderrTail}`);
    const {send} = requests;

    const { targetInfos } = await send('Target.getTargets') as {targetInfos: {type: string; targetId: string}[]};
    const pageTarget = targetInfos.find(t => t.type === 'page') ?? (await send('Target.createTarget', { url: 'about:blank' }) as {targetId: string});
    const targetId = pageTarget.targetId;
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true }) as {sessionId: string};
    await send('Page.enable', {}, sessionId);
    await send('Runtime.enable', {}, sessionId);

    return {
      async setViewport(width: number, height: number, deviceScaleFactor = 1) {
        await send(
          'Emulation.setDeviceMetricsOverride',
          { width, height, deviceScaleFactor, mobile: false },
          sessionId,
        );
      },
      goto: (url, locale, observe) => navigateCdpPage(send, sessionId, url, locale, observe),
      async evaluate<T>(expression: string): Promise<T> {
        const res = await send(
          'Runtime.evaluate',
          { expression, awaitPromise: true, returnByValue: true },
          sessionId,
        ) as EvaluationReply;
        if (res?.exceptionDetails) {
          const desc =
            res.exceptionDetails.exception?.description ||
            res.exceptionDetails.text ||
            JSON.stringify(res.exceptionDetails);
          throw new Error(`Browser evaluate error: ${desc}`);
        }
        return res?.result?.value as T;
      },
      async mouse(type, x, y, deltaY = 0) {
        if (type === 'mousePressed') mouseButtons = 1;
        if (type === 'mouseReleased') mouseButtons = 0;
        let event = {};
        if (type === 'mouseWheel') event = { deltaX: 0, deltaY };
        else if (type === 'mouseMoved') {
          if (mouseButtons === 1) event = { button: 'left' };
        } else event = { button: 'left', clickCount: 1 };
        await send('Input.dispatchMouseEvent', { type, x, y, buttons: mouseButtons, ...event }, sessionId);
      },
      async touch(type,points){await send('Input.dispatchTouchEvent',{type,touchPoints:points},sessionId);},
      async screenshot(clip?: { x: number; y: number; width: number; height: number }): Promise<Buffer> {
        const res = await send(
          'Page.captureScreenshot',
          {
            format: 'png',
            ...(clip ? { clip: { ...clip, scale: 1 } } : {}),
          },
          sessionId,
        ) as {data: string};
        return Buffer.from(res.data, 'base64');
      },
      async close() { await close(); },
    };
  } catch (error) {
    await close();
    throw error;
  }
}
