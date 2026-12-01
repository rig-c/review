import type { CdpPageEvent } from '../parts-explorer-browser.ts';

export function chromeRootEndpoint(text: string): string {
  const [port, path, ...extra] = text.trim().split(/\r?\n/);
  if (!port || !/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535 ||
      !path || !/^\/devtools\/browser\/[a-f0-9-]{36}$/i.test(path) || extra.length) {
    throw new Error('TEST_CHROME_ROOT_ENDPOINT: invalid owned DevToolsActivePort');
  }
  return `ws://127.0.0.1:${port}${path}`;
}

export function observeLiveSockets(openUrl: string) {
  const live = new URL('api/live', openUrl);
  live.protocol = 'ws:';
  const events: { method: string; requestId: string; timestamp?: number }[] = [];
  const ids = new Set<string>();
  let overflow = false;
  return {
    onEvent(event: CdpPageEvent) {
      const requestId = event.params?.requestId;
      if (typeof requestId !== 'string') return;
      if (event.method === 'Network.webSocketCreated') {
        if (event.params?.url !== live.href) return;
        if (ids.size === 64) { overflow = true; return; }
        ids.add(requestId);
      }
      if (!ids.has(requestId) || ![
        'Network.webSocketCreated', 'Network.webSocketHandshakeResponseReceived', 'Network.webSocketClosed',
      ].includes(event.method)) return;
      if (events.length === 192) { overflow = true; return; }
      const timestamp = event.params?.timestamp;
      events.push({ method: event.method, requestId, ...(typeof timestamp === 'number' ? { timestamp } : {}) });
    },
    snapshot: () => ({ events: [...events], overflow }),
  };
}
