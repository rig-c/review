import { expect, test } from 'bun:test';
import { createLiveLifecycle } from '../src/live-lifecycle.ts';

test.each(['flush', 'onClose'])('explicit stop during %s cancels the pending automatic shutdown', async phase => {
  let now = 0;
  const events: string[] = [];
  const gate = Promise.withResolvers<void>();
  const hook = (name: string) => {
    events.push(name);
    if (phase === name) return gate.promise;
  };
  const live = createLiveLifecycle({
    now: () => now,
    graceMs: 100,
    flush: () => hook('flush'),
    onClose: () => hook('onClose'),
    stopServer: () => { events.push('stopServer'); },
    log: () => { events.push('log'); },
  });
  try {
    live.attachSocket().close();
    live.onRequestStart('/api/rebuild');
    now = 100;
    live.onRequestEnd('/api/rebuild');
    await Promise.resolve();
    const before = phase === 'flush' ? ['flush'] : ['flush', 'onClose'];
    expect(events).toEqual(before);
    live.stop();
    expect(await live.exited).toBeNull();
    gate.resolve();
    await Bun.sleep(0);
    expect(events).toEqual(before);
  } finally {
    gate.resolve();
    live.stop();
  }
});
