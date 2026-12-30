import { createJobHostPorts } from './job-api.ts';
import { JobSession } from './job-session.ts';
import { JobError } from './job-store.ts';
import { join } from 'node:path';
import { lstat, mkdir, rename, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { acquireClaim, releaseClaim, running, smallJson } from './open.ts';
import { canonicalStatePath } from './state-dir.ts';
import type { JobHostRecord, JobHostReuseExpectation, JobHostOptions, JobOwnerHost } from './job-front-types.ts';
import { UUID_V4_RE, buildAttachment } from './job-front-attestation.ts';
import { jobHostIdentity, installJobWriterBinding, assertJobHostCompatible } from './job-front-identity.ts';
import { createJobRequestContext } from './job-front-context.ts';
import { attachJobHost } from './job-front-attach.ts';
import { snapshotHostOptions, reuseOnlyDescriptor } from './job-front-input.ts';

/** Full standing owner host. #489 can publish this seam after its own contract review. */
export async function startJobHost(options: JobHostOptions): Promise<JobOwnerHost> {
    if (!options || typeof options !== 'object') throw new JobError('JOB_REQUEST_INVALID');
    const reuseOnly = reuseOnlyDescriptor(options);
    if (reuseOnly && !('value' in reuseOnly)) throw new JobError('JOB_REQUEST_INVALID');
    if (reuseOnly?.value !== undefined) return attachJobHost(snapshotHostOptions(options));
    const {seeded, ...ordinary} = {...options};
    // Ordinary hosts accept prototype-backed options. Only own reviewer fields bind the session.
    const sessionOptions = {...ordinary, reviewer: {...ordinary.reviewer}};
    const identity = jobHostIdentity({...sessionOptions, seeded});
    const startup = {...sessionOptions, ...(identity.seeded ? {seeded: {seed: identity.seeded.seed, at: identity.seeded.at}} : {})};
    const session = new JobSession(sessionOptions, undefined, identity.seeded);
    const installBinding = (origin: string) => installJobWriterBinding(session, startup, origin);
    const credentials = session.hostCredentials();
    const control = join(canonicalStatePath(startup.stateDir), 'job-ui');
    await mkdir(control, {recursive: true, mode: 0o700}).catch(error => {session.dispose(); throw error;});
    const recordPath = join(control, session.jobId + '.json');
    const deadline = performance.now() + 20_000;
    let previousPort = 0;
    let recordedPid = 0;
    const reuse = async (): Promise<JobHostRecord | null> => {
        try {
            const info = await lstat(recordPath);
            if (!info.isFile() || (info.mode & 0o077) !== 0) throw new JobError('JOB_AUTHORITY_REFUSED');
            const row = await smallJson(recordPath) as JobHostRecord;
            const origin = new URL(row.origin);
            if (row.schema !== 'rig-review-job-host/1' || row.jobId !== session.jobId || row.fingerprint !== startup.fingerprint ||
                origin.origin !== row.origin || origin.protocol !== 'http:' || origin.hostname !== '127.0.0.1' ||
                !Number.isSafeInteger(row.pid) || row.pid <= 0) throw new JobError('JOB_STORAGE_FAILED');
            previousPort = Number(origin.port);
            recordedPid = row.pid;
            for (;;) {
                if (!running(row.pid)) return null;
                const remaining = deadline - performance.now();
                let probeError: unknown = null;
                let value: JobHostRecord | null = null;
                if (remaining > 0) {
                    const response = await fetch(row.origin + `/jobs/${session.jobId}/host`, {
                        headers: {'X-Review-Capability': credentials.ui}, redirect: 'error',
                        signal: AbortSignal.timeout(Math.min(1500, Math.max(1, Math.ceil(remaining)))),
                    }).catch((error: unknown) => {probeError = error; return null;});
                    if (!response) {
                        if ((probeError as NodeJS.ErrnoException | null)?.code === 'ECONNREFUSED') return null;
                    } else if (!response.ok) {
                        void response.body?.cancel();
                        return null;
                    } else {
                        value = await response.json().catch((error: unknown) => {probeError = error; return null;}) as JobHostRecord | null;
                        if (!value && probeError instanceof SyntaxError) return null;
                    }
                }
                if (value) {
                    if (value.schema !== row.schema || value.jobId !== row.jobId || value.fingerprint !== row.fingerprint) return null;
                    assertJobHostCompatible(row, identity);
                    assertJobHostCompatible(value, identity);
                    return row;
                }
                if (!running(row.pid)) return null;
                if (performance.now() >= deadline) {
                    throw new JobError('JOB_STORAGE_FAILED', `JOB_HOST_UNRESPONSIVE: pid=${row.pid} port=${previousPort}`);
                }
                await Bun.sleep(Math.min(30, Math.max(1, Math.ceil(deadline - performance.now()))));
            }
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
            throw error;
        }
    };
    const nonce = randomUUID();
    let claim: string | null = null;
    let stop: (() => void) | null = null;
    try {
        const ready = await reuse();
        let acquired: {row: JobHostRecord} | {claim: string};
        try {
            acquired = ready ? {row: ready} : await acquireClaim(control, 'job-' + session.jobId, nonce, reuse,
                deadline, 'JOB_STORAGE_FAILED');
        } catch (error) {
            if (!(error instanceof JobError) && (error as Error)?.message === 'JOB_STORAGE_FAILED') {
                throw new JobError('JOB_STORAGE_FAILED',
                    recordedPid > 0 && running(recordedPid) ? `JOB_HOST_UNRESPONSIVE: pid=${recordedPid} port=${previousPort}` : undefined);
            }
            throw error;
        }
        if ('row' in acquired) {
            const origin = acquired.row.origin;
            const ports = createJobHostPorts(session, new URL(origin).origin);
            await installBinding(origin);
            // Preserve the GET decision. A separate explicit POST may supply complete attestation.
            let attachment: JobHostReuseExpectation | null = null;
            if (typeof acquired.row.listenerIncarnation === 'string' && UUID_V4_RE.test(acquired.row.listenerIncarnation)) {
                try {
                    const expected = buildAttachment(session, origin, acquired.row.listenerIncarnation, identity);
                    const attached = await attachJobHost({...startup, reviewer: expected.binding.reviewer, reuseOnly: {expected}});
                    attachment = attached.attachment; attached.stop();
                } catch { /* Added metadata never changes ordinary reuse's existing decision. */ }
            }
            return {session, ports, origin, ownerUrl: origin + `/jobs/${session.jobId}/#cap=${credentials.ui}`,
                reused: true, attachment, stop: () => session.dispose()};
        }
        claim = acquired.claim;
        let context: ReturnType<typeof createJobRequestContext>;
        const preferredPort = startup.port ?? previousPort;
        let server: ReturnType<typeof Bun.serve>;
        try {
            server = Bun.serve({hostname: '127.0.0.1', port: preferredPort, idleTimeout: 0,
                fetch(request) {return context.fetch(request);},
            });
        } catch (error) {
            if ((error as NodeJS.ErrnoException)?.code === 'EADDRINUSE' && preferredPort > 0 && recordedPid > 0 && running(recordedPid)) {
                throw new JobError('JOB_STORAGE_FAILED', `JOB_HOST_PORT_IN_USE: pid=${recordedPid} port=${preferredPort}`);
            }
            throw error;
        }
        const origin = `http://127.0.0.1:${server.port}`;
        context = createJobRequestContext(session, startup, origin, identity);
        const {ports} = context;
        const closed = new AbortController();
        let stopped = false;
        stop = () => {
            if (stopped) return;
            stopped = true;
            closed.abort();
            context.stop();
            server.stop(true);
            session.dispose();
        };
        await installBinding(origin);
        const desc = context.descriptor();
        const temporary = recordPath + '.' + nonce + '.tmp';
        await writeFile(temporary, JSON.stringify(desc.record), {flag: 'wx', mode: 0o600});
        await rename(temporary, recordPath);
        context.publish();
        const attachment = context.attachment();
        void (async () => {
            try {
                for await (const event of session.subscribe({jobId: session.jobId, after: null, signal: closed.signal})) {
                    if (event.type === 'closed') {
                        while (session.busy && !closed.signal.aborted) await Bun.sleep(25);
                        if (!closed.signal.aborted) setTimeout(() => stop?.(), 250);
                        return;
                    }
                }
            } catch { /* Shutdown aborts the subscription. */ }
        })();
        return {session, ports, origin, ownerUrl: origin + `/jobs/${session.jobId}/#cap=${credentials.ui}`,
            reused: false, attachment, stop};
    } catch (error) {
        if (stop) stop(); else session.dispose();
        throw error;
    } finally {
        if (claim) await releaseClaim(claim, nonce);
    }
}
