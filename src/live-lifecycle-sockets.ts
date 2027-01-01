/** Bun transport for live windows. The lifecycle owns the countdown and the logical connections. */
import type { ServerWebSocket, WebSocketHandler } from 'bun';

const KEEPALIVE_INTERVAL_MS = 5_000;

export interface LiveSocketData {
  key?: string;
  release?: () => void;
}

export interface UpgradableServer {
  upgrade(req: Request, options: { data: LiveSocketData; headers?: HeadersInit }): boolean;
}

export function createLiveSockets(attachSocket: () => { close(): void }, closing: () => boolean) {
  const activeSockets = new Set<ServerWebSocket<LiveSocketData>>();

  function disconnect(ws: ServerWebSocket<LiveSocketData>, dropped = false): void {
    try {
      if (dropped) ws.close(1012, 'dropped');
      else ws.close();
    } catch { /* the transport may already be closed */ }
    ws.data?.release?.();
  }

  const keepaliveTimer = setInterval(() => {
    if (closing() || activeSockets.size === 0) return;
    for (const ws of [...activeSockets]) {
      try {
        if (ws.send('keepalive') === 0) { disconnect(ws); continue; }
        ws.ping?.();
      } catch {
        disconnect(ws);
      }
    }
  }, KEEPALIVE_INTERVAL_MS);
  keepaliveTimer.unref?.();

  function upgrade(req: Request, srv: UpgradableServer, baseHeaders: Record<string, string>, key?: string): Response | undefined {
    if (closing()) {
      return new Response('Server is closing', { status: 503, headers: baseHeaders });
    }
    if (req.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('WebSocket upgrade required', { status: 426, headers: baseHeaders });
    }
    const upgraded = srv.upgrade(req, {
      data: { key },
      headers: baseHeaders,
    });
    if (upgraded) return undefined;
    return new Response('WebSocket upgrade failed', { status: 400, headers: baseHeaders });
  }

  const websocket: WebSocketHandler<LiveSocketData> = {
    idleTimeout: 0,
    open(ws) {
      if (closing()) {
        try { ws.close(); } catch {}
        return;
      }
      const handle = attachSocket();
      activeSockets.add(ws);
      ws.data = {
        ...ws.data,
        release: () => {
          activeSockets.delete(ws);
          handle.close();
        },
      };
      try {
        const status = ws.send(ws.data.key ? JSON.stringify({ type: 'live', key: ws.data.key }) : 'live');
        // Bun returns zero for a dropped frame and -1 for queued backpressure.
        if (status === 0) disconnect(ws);
      } catch {
        disconnect(ws);
      }
    },
    message() {},
    close(ws) {
      ws.data?.release?.();
    },
  };

  function dropSockets(): number {
    const list = [...activeSockets];
    for (const ws of list) disconnect(ws, true);
    return list.length;
  }

  function stop(): void {
    clearInterval(keepaliveTimer);
    for (const ws of [...activeSockets]) disconnect(ws);
  }

  return { upgrade, websocket, dropSockets, stop };
}
