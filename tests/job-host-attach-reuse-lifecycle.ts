import {expect, test} from 'bun:test';
import {readFile, unlink, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {JobError} from '../src/job-store.ts';
import {startJobHost} from '../src/job-host.ts';
import {baseOptions, type createJobHostAttachFixtures, originalFetch} from './helpers/job-host-attach.ts';

export function registerHostReuseLifecycle({createFixture, hosts}: ReturnType<typeof createJobHostAttachFixtures>) {
  test('stop and restart on same jobId, port, and PID rotates listenerIncarnation and refuses stale expected', async () => {
    const f = await createFixture();
    const options = baseOptions(f);
    const first = await startJobHost(options);
    hosts.push(first);
    const staleExpected = first.attachment!;
    first.stop();

    // Stopped host refuses strict attach.
    await expect(startJobHost({...options, reuseOnly: {expected: staleExpected}}))
      .rejects.toMatchObject({code: 'JOB_HOST_ATTACH_REFUSED', reason: 'probe', phase: 'probe'});

    const restarted = await startJobHost(options);
    hosts.push(restarted);
    expect(restarted.reused).toBe(false);
    expect(restarted.session.jobId).toBe(staleExpected.jobId);
    expect(restarted.origin).toBe(staleExpected.origin);
    expect(restarted.attachment).not.toBeNull();
    expect(restarted.attachment!.listenerIncarnation).not.toBe(staleExpected.listenerIncarnation);

    // Stale listenerIncarnation is rejected with JOB_HOST_REUSE_MISMATCH.
    await expect(startJobHost({...options, reuseOnly: {expected: staleExpected}})).rejects.toMatchObject({
      code: 'JOB_HOST_REUSE_MISMATCH',
      field: 'listenerIncarnation',
      expected: staleExpected.listenerIncarnation,
      actual: restarted.attachment!.listenerIncarnation,
    });

    // Fresh listenerIncarnation attaches cleanly.
    const attached = await startJobHost({...options, reuseOnly: {expected: restarted.attachment!}});
    hosts.push(attached);
    expect(attached.reused).toBe(true);
    expect(attached.attachment).toEqual(restarted.attachment);
  });

  test('CP1 ordinary reuse ignores unavailable added metadata and retains callback timing and descriptor bytes', async () => {
    const f = await createFixture(); let calls = 0;
    const options = {...baseOptions(f), installWriterBinding: () => {calls++;}};
    const owner = await startJobHost(options); hosts.push(owner);
    const expected = owner.attachment!, record = join(options.stateDir, 'job-ui', expected.jobId + '.json'), bytes = await readFile(record);
    for (const token of [undefined, 'MALFORMED', '00000000-0000-4000-8000-000000000099']) {
      const value = {...JSON.parse(bytes.toString()), listenerIncarnation: token};
      const frozen = JSON.stringify(value); await writeFile(record, frozen);
      const reused = await startJobHost(options); hosts.push(reused);
      expect(reused.reused).toBe(true); expect(reused.ownerUrl).toBe(owner.ownerUrl); expect(reused.attachment).toBeNull();
      expect(await readFile(record, 'utf8')).toBe(frozen);
    }
    await writeFile(record, bytes);
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'POST') return Response.json({ok: true, attachment: {}, pid: process.pid});
      return originalFetch(input, init);
    }) as typeof fetch;
    const reused = await startJobHost(options); hosts.push(reused);
    expect(reused.reused).toBe(true); expect(reused.attachment).toBeNull(); expect(calls).toBe(5);
    expect(await readFile(record)).toEqual(bytes);
  });

  test('#1105 slow live host delayed past 1.5s reuses the existing host instead of re-binding its port', async () => {
    const f = await createFixture(), options = baseOptions(f);
    const owner = await startJobHost(options); hosts.push(owner);
    const hostPath = `/jobs/${owner.session.jobId}/host`;
    const startedAt = performance.now();
    let getProbes = 0;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if ((init?.method ?? 'GET') === 'GET' && url.endsWith(hostPath)) {
        getProbes++;
        const waitMs = 1750 - (performance.now() - startedAt);
        if (waitMs > 0) {
          await new Promise<void>((resolve, reject) => {
            const timer = setTimeout(resolve, waitMs);
            init?.signal?.addEventListener('abort', () => {
              clearTimeout(timer);
              reject(init.signal!.reason ?? Object.assign(new Error('The operation timed out.'), {name: 'TimeoutError'}));
            }, {once: true});
          });
        }
      }
      return originalFetch(input, init);
    }) as typeof fetch;
    const reused = await startJobHost(options); hosts.push(reused);
    expect(reused.reused).toBe(true);
    expect(reused.origin).toBe(owner.origin);
    expect(reused.ownerUrl).toBe(owner.ownerUrl);
    expect(reused.session.jobId).toBe(owner.session.jobId);
    expect(reused.attachment).toEqual(owner.attachment);
    expect(getProbes).toBeGreaterThanOrEqual(2);
  });

  test('#1105 live host that never answers within the bounded deadline or holds preferredPort refuses with named JobError naming pid and port', async () => {
    const f = await createFixture(), options = baseOptions(f);
    const owner = await startJobHost(options); hosts.push(owner);
    const port = Number(new URL(owner.origin).port);
    const hostPath = `/jobs/${owner.session.jobId}/host`;
    const origNow = performance.now.bind(performance);
    let clockOffset = 0;
    performance.now = () => origNow() + clockOffset;
    try {
      let hungProbes = 0;
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if ((init?.method ?? 'GET') === 'GET' && url.endsWith(hostPath)) {
          hungProbes++;
          clockOffset += 20_000;
          return await new Promise<Response>((_resolve, reject) => {
            const timer = setTimeout(() => {
              const err = new Error('The operation timed out.');
              err.name = 'TimeoutError';
              reject(err);
            }, 50);
            init?.signal?.addEventListener('abort', () => {
              clearTimeout(timer);
              reject(init.signal!.reason ?? Object.assign(new Error('The operation timed out.'), {name: 'TimeoutError'}));
            }, {once: true});
          });
        }
        return originalFetch(input, init);
      }) as typeof fetch;

      let unresponsiveErr: unknown;
      try {
        await startJobHost(options);
      } catch (error) {
        unresponsiveErr = error;
      }
      expect(hungProbes).toBeGreaterThanOrEqual(1);
      expect(unresponsiveErr).toBeInstanceOf(JobError);
      expect(unresponsiveErr).toMatchObject({code: 'JOB_STORAGE_FAILED'});
      expect((unresponsiveErr as Error).message).toContain(`pid=${process.pid}`);
      expect((unresponsiveErr as Error).message).toContain(`port=${port}`);
    } finally {
      performance.now = origNow;
      globalThis.fetch = originalFetch;
    }

    // EADDRINUSE on preferredPort while recorded pid is alive (e.g. non-OK probe response on a live listener) is a named refusal naming pid and port.
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if ((init?.method ?? 'GET') === 'GET' && url.endsWith(hostPath)) {
        return new Response(null, {status: 503});
      }
      return originalFetch(input, init);
    }) as typeof fetch;
    let inUseErr: unknown;
    try {
      await startJobHost(options);
    } catch (error) {
      inUseErr = error;
    }
    expect(inUseErr).toBeInstanceOf(JobError);
    expect(inUseErr).toMatchObject({code: 'JOB_STORAGE_FAILED'});
    expect((inUseErr as Error).message).toContain(`pid=${process.pid}`);
    expect((inUseErr as Error).message).toContain(`port=${port}`);
    globalThis.fetch = originalFetch;

    // Controls: closed listener (ECONNREFUSED with live pid), dead pid, missing record, and mismatched fingerprint.
    const recordPath = join(options.stateDir, 'job-ui', `${owner.session.jobId}.json`);
    const recordBytes = await readFile(recordPath, 'utf8');
    owner.stop();

    // Closed listener (live pid, ECONNREFUSED) re-binds a fresh host on the preferred port immediately.
    const afterClosedListener = await startJobHost(options); hosts.push(afterClosedListener);
    expect(afterClosedListener.reused).toBe(false);
    expect(afterClosedListener.origin).toBe(owner.origin);
    afterClosedListener.stop();

    // Dead pid → fresh host.
    await writeFile(recordPath, JSON.stringify({...JSON.parse(recordBytes), pid: 999_999}), {mode: 0o600});
    const afterDeadPid = await startJobHost(options); hosts.push(afterDeadPid);
    expect(afterDeadPid.reused).toBe(false);
    expect(afterDeadPid.origin).toBe(owner.origin);
    afterDeadPid.stop();

    // Missing record → fresh host.
    await unlink(recordPath);
    const afterMissingRecord = await startJobHost(options); hosts.push(afterMissingRecord);
    expect(afterMissingRecord.reused).toBe(false);

    // Mismatched fingerprint → not reused.
    const otherFingerprint = await startJobHost({...options, fingerprint: 'e'.repeat(64)}); hosts.push(otherFingerprint);
    expect(otherFingerprint.reused).toBe(false);
    expect(otherFingerprint.session.jobId).not.toBe(afterMissingRecord.session.jobId);
  });
}
