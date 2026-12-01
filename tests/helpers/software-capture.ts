/** Test-only CDP launcher: explicit capture configuration, with actual browser command line retained. */

// Hosted runners can take longer than 15s to start Chrome before any page exists.
export const CHROME_START_TIMEOUT_MS = 60_000;
const CHROME_DEBUGGING_FLAG = '--remote-debugging-port=0';

/** Shared process startup only: callers retain their renderer flags and CDP checks. */
export async function launchChrome(command: readonly string[], options: {
  env?: Record<string, string | undefined>;
  startTimeoutMs?: number;
} = {}) {
  const timeoutMs = options.startTimeoutMs ?? CHROME_START_TIMEOUT_MS;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new Error('Invalid Chrome start timeout');
  const proc = Bun.spawn([...command, CHROME_DEBUGGING_FLAG, 'about:blank'], {
    stdout: 'ignore', stderr: 'pipe', env: options.env,
  });
  const reader = proc.stderr.getReader();
  const decoder = new TextDecoder();
  let stderrTail = '';
  let ready = false;
  let resolveEndpoint!: (endpoint: string) => void;
  let rejectEndpoint!: (error: unknown) => void;
  const endpointPromise = new Promise<string>((resolve, reject) => {
    resolveEndpoint = resolve; rejectEndpoint = reject;
  });
  const timer = setTimeout(() => rejectEndpoint(new Error(
    `Timed out waiting for DevTools listening URL (${timeoutMs}ms): ${stderrTail}`,
  )), timeoutMs);
  const pump = (async () => {
    try {
      for (;;) {
        const { value, done } = await reader.read();
        stderrTail = (stderrTail + decoder.decode(value, { stream: !done })).slice(-4000);
        // Wait for a complete line so a URL split between stderr chunks stays intact.
        const match = /^DevTools listening on (ws:\/\/[^\s]+)(?:\s|$)/m.exec(
          done ? stderrTail : stderrTail.slice(0, stderrTail.lastIndexOf('\n') + 1),
        );
        if (!ready && match) {
          ready = true;
          clearTimeout(timer);
          resolveEndpoint(match[1]!);
        }
        if (done) {
          if (!ready) rejectEndpoint(new Error(`Browser exited before printing DevTools URL: ${stderrTail}`));
          return;
        }
      }
    } catch (error) {
      if (!ready) rejectEndpoint(error);
    } finally {
      reader.releaseLock();
    }
  })();
  void proc.exited.then(code => {
    if (!ready) rejectEndpoint(new Error(`Browser exited (${code}) before printing DevTools URL: ${stderrTail}`));
  });
  let closing: Promise<void> | undefined;
  const close = () => closing ??= (async () => {
    clearTimeout(timer);
    try { proc.kill(9); } catch {}
    await proc.exited;
    try { await reader.cancel(); } catch {}
    await pump;
  })();
  try {
    const endpoint = await endpointPromise;
    return { proc, endpoint, get stderrTail() { return stderrTail; }, close };
  } catch (error) {
    await close();
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
