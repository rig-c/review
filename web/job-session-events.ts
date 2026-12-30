import {validEventCursor} from '../src/job-validation.ts';
import type {EventV3, JobProgressLineV3, JobProgressV3} from '../src/job-contract.ts';
import type {JobWindowAccess} from './job-session-transport.ts';

/** A cursorless snapshot belongs to the page stream, alongside the replayable job events. */
function validateJobProgressLine(line: JobProgressLineV3, jobId: string): void {
    if (line.jobId !== jobId || 'cursor' in line || typeof line.now !== 'string' || !Number.isFinite(Date.parse(line.now)))
        throw new Error('JOB_STREAM_FAILED');
    const value = line.progress;
    if (value === null) return;
    if (!value || !Number.isSafeInteger(value.seq) || value.seq < 1 ||
        !Number.isSafeInteger(value.generation) || value.generation < 0 ||
        !['ingest', 'build', 'measure', 'publish', 'other'].includes(value.phase) ||
        typeof value.at !== 'string' || !Number.isFinite(Date.parse(value.at)))
        throw new Error('JOB_STREAM_FAILED');
    const {text, step} = value;
    if (text !== undefined && (typeof text !== 'string' || text.length > 120 || /[\x00-\x1f\x7f\u0085\u2028\u2029]/u.test(text)))
        throw new Error('JOB_STREAM_FAILED');
    if (step !== undefined && (!step || !Number.isSafeInteger(step.i) || !Number.isSafeInteger(step.n) ||
        step.i < 1 || step.i > step.n || step.n > 1000))
        throw new Error('JOB_STREAM_FAILED');
}
/** Bounded newline events. Reconnects resume after the last fully parsed event. */
export async function* jobWindowEvents(access: JobWindowAccess, after: string | null, signal: AbortSignal, fetcher: typeof fetch = fetch, connected?: () => void, progress?: (line: JobProgressLineV3) => void): AsyncGenerator<EventV3> {
    const path = 'events' + (after === null ? '' : '?after=' + encodeURIComponent(after));
    const response = await fetcher(access.route(path), { signal, headers: access.headers() });
    if (!response.ok || !response.body)
        throw new Error('JOB_STREAM_FAILED');
    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let buffered = '';
    const limit = 1024 * 1024;
    try {
        if (!signal.aborted) connected?.();
        for (;;) {
            const next = await reader.read();
            if (next.done) {
                buffered += decoder.decode();
                if (buffered.length)
                    throw new Error('JOB_STREAM_INCOMPLETE');
                return;
            }
            buffered += decoder.decode(next.value, { stream: true });
            let newline = buffered.indexOf('\n');
            while (newline >= 0) {
                if (newline > limit)
                    throw new Error('JOB_BODY_LIMIT', {cause: 'client: event stream'});
                const event = JSON.parse(buffered.slice(0, newline)) as EventV3 | JobProgressLineV3;
                buffered = buffered.slice(newline + 1);
                if (event?.type === 'progress') {
                    validateJobProgressLine(event, access.jobId);
                    if (!signal.aborted) progress?.(event);
                    newline = buffered.indexOf('\n');
                    continue;
                }
                if (!event || event.jobId !== access.jobId || !validEventCursor(event.cursor) ||
                    !Number.isSafeInteger(event.generation) || event.generation < 0 ||
                    !['published', 'pending', 'act', 'closed'].includes(event.type))
                    throw new Error('JOB_STREAM_FAILED');
                const crops = new Map<string, {owner: Record<string, unknown>; key: string}[]>();
                const packed = event as EventV3 & {_jobCommentCrops?: [string[], string][]};
                for (const [path, sha256] of packed._jobCommentCrops ?? []) {
                    if (!Array.isArray(path) || !path.every(key => typeof key === 'string') || path.at(-1) !== 'png' ||
                        typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sha256)) throw new Error('JOB_STREAM_FAILED');
                    let owner = event as unknown as Record<string, unknown>;
                    for (const key of path.slice(0, -1)) {
                        if (!owner || typeof owner !== 'object' || !Object.hasOwn(owner, key)) throw new Error('JOB_STREAM_FAILED');
                        owner = owner[key] as Record<string, unknown>;
                    }
                    if (owner?.png !== 'job-crop:' + sha256 || owner.sha256 !== sha256 ||
                        owner.path !== `comment-crops/${sha256}.png`) throw new Error('JOB_STREAM_FAILED');
                    const reference = 'job-crop:' + sha256, refs = crops.get(reference) ?? [];
                    refs.push({owner, key: 'png'}); crops.set(reference, refs);
                }
                delete packed._jobCommentCrops;
                for (const [reference, refs] of crops) {
                    try {
                        const crop = await fetcher(access.route('comment-crops/' + reference.slice(9) + '.png'),
                            {signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]), headers: access.headers()});
                        if (!crop.ok) throw new Error('JOB_STREAM_FAILED');
                        const bytes = new Uint8Array(await crop.arrayBuffer());
                        const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
                            byte => byte.toString(16).padStart(2, '0')).join('');
                        if (digest !== reference.slice(9)) throw new Error('JOB_STREAM_FAILED');
                        let binary = '';
                        for (const byte of bytes) binary += String.fromCharCode(byte);
                        for (const ref of refs) ref.owner[ref.key] = 'data:image/png;base64,' + btoa(binary);
                    } catch {
                        if (signal.aborted) return;
                        // A missing image is local presentation state, never a reason to replay an immutable act forever.
                        for (const ref of refs) {
                            ref.owner[ref.key] = null;
                            ref.owner.unavailable = 'COMMENT_CROP_STATE_UNAVAILABLE: stored crop cannot be read';
                        }
                    }
                }
                yield event;
                newline = buffered.indexOf('\n');
            }
            if (buffered.length > limit)
                throw new Error('JOB_BODY_LIMIT', {cause: 'client: event stream'});
        }
    }
    finally {
        void reader.cancel().catch(() => { });
        reader.releaseLock();
    }
}
/** One persistent reader per window, resumed from the last delivered cursor. */
export function startJobWindowEvents(options: {
    access: JobWindowAccess;
    signal: AbortSignal;
    event(value: EventV3): void;
    progress?(value: JobProgressV3 | null): void;
    refused(error: unknown): void;
    connected?(): void;
    fetcher?: typeof fetch;
}) {
    let cursor: string | null = null;
    const progressState: {latest: JobProgressV3 | null} = {latest: null};
    let replayGeneration = 0;
    let progressGenerationFloor = 0;
    function deliverProgress(value: JobProgressV3 | null): void {
        if (value && value.generation < progressGenerationFloor) return;
        progressState.latest = value;
        options.progress?.(value);
    }
    let reader: AbortController | null = null;
    let wake: (() => void) | null = null;
    let failed = false;
    const stopped = () => { reader?.abort(); wake?.(); };
    options.signal.addEventListener('abort', stopped, {once: true});
    function wait(milliseconds?: number): Promise<void> {
        return new Promise(resolve => {
            const timer = milliseconds === undefined ? undefined : setTimeout(finish, milliseconds);
            function finish() { clearTimeout(timer); wake = null; resolve(); }
            wake = finish;
            if (options.signal.aborted) finish();
        });
    }
    const done = (async () => {
        try {
            while (!options.signal.aborted) {
                const current = new AbortController();
                const replay: {progress: JobProgressV3 | null} = {progress: null};
                reader = current;
                try {
                    for await (const event of jobWindowEvents(options.access, cursor, current.signal, options.fetcher, () => {
                        if (failed && !current.signal.aborted && !options.signal.aborted) {
                            failed = false;
                            options.connected?.();
                        }
                    }, ({progress}) => {
                        // Restore durable asks before rendering a connect snapshot taken after those asks.
                        replay.progress = progress && progress.generation > replayGeneration ? progress : null;
                        if (!replay.progress) deliverProgress(progress);
                    })) {
                        if (event.type !== 'act') {
                            progressGenerationFloor = Math.max(progressGenerationFloor, event.generation);
                            const latestProgress = progressState.latest;
                            if (latestProgress && (event.type === 'closed' || latestProgress.generation < progressGenerationFloor))
                                deliverProgress(null);
                        }
                        // Only complete, delivered events advance replay, including a final event racing hide.
                        options.event(event);
                        cursor = event.cursor;
                        if (event.type === 'closed') return;
                        replayGeneration = Math.max(replayGeneration, event.generation);
                        if (replay.progress && replay.progress.generation <= replayGeneration) {
                            deliverProgress(replay.progress);
                            replay.progress = null;
                        }
                    }
                } catch (error) {
                    if (!current.signal.aborted && !options.signal.aborted) {
                        failed = true;
                        options.refused(error);
                    }
                } finally { reader = null; }
                if (!options.signal.aborted && !current.signal.aborted) await wait(500);
            }
        } finally { options.signal.removeEventListener('abort', stopped); }
    })();
    return {
        done,
    };
}
