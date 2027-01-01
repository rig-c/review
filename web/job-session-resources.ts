/** One request per resource per preparation (#1050). Every caller in one preparation passes the same signal; a
 * later preparation (a republish, a reload) brings a new signal and so a new request. The URL carries the
 * publication id and instance key, so a republished resource never shares an older promise. */
const jobBytesBySignal = new WeakMap<AbortSignal, Map<string, Promise<Uint8Array<ArrayBuffer>>>>();
export async function jobBytes(url: string, signal: AbortSignal, maximum: number, refusal?: { status: number; code: string }): Promise<Uint8Array<ArrayBuffer>> {
    let shared = jobBytesBySignal.get(signal);
    if (!shared) jobBytesBySignal.set(signal, shared = new Map());
    const key = `${url}\n${maximum}\n${refusal ? `${refusal.status}:${refusal.code}` : ''}`;
    let pending = shared.get(key);
    if (!pending) shared.set(key, pending = readJobBytes(url, signal, maximum, refusal));
    return (await pending).slice();
}
async function readJobBytes(url: string, signal: AbortSignal, maximum: number, refusal?: { status: number; code: string }): Promise<Uint8Array<ArrayBuffer>> {
    const response = await fetch(url, { signal });
    if (!response.ok || !response.body) {
        void response.body?.cancel().catch(() => {});
        throw new Error(response.status === refusal?.status ? refusal.code : 'JOB_PRELOAD_FAILED');
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
        for (;;) {
            const next = await reader.read();
            if (next.done)
                break;
            size += next.value.length;
            if (size > maximum)
                throw new Error('JOB_BODY_LIMIT', {cause: 'client: preload'});
            chunks.push(next.value);
        }
    }
    finally {
        void reader.cancel().catch(() => { });
        reader.releaseLock();
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.length;
    }
    return bytes;
}
export async function jobDigest(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
    return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
        .map(value => value.toString(16).padStart(2, '0')).join('');
}
export async function jobJson<Value>(url: string, signal: AbortSignal, refusal?: { status: number; code: string }): Promise<Value> {
    const bytes = await jobBytes(url, signal, 2 * 1024 * 1024, refusal);
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as Value;
}
export function mediaReady(media: HTMLVideoElement, name: 'loadeddata' | 'seeked', signal: AbortSignal): Promise<void> {
    return waitForMedia(media, name, signal);
}

/** Bind before starting a load or seek. A synchronous setter failure must also release the wait. */
function waitForMedia(media: HTMLVideoElement, name: 'loadeddata' | 'seeked', signal: AbortSignal, start?: () => void): Promise<void> {
    return new Promise((resolve, reject) => {
        const cleanup = () => {
            clearTimeout(timer);
            media.removeEventListener(name, loaded);
            media.removeEventListener('error', failed);
            signal.removeEventListener('abort', failed);
        };
        const loaded = () => { cleanup(); resolve(); };
        const failed = () => { cleanup(); reject(new Error('JOB_VISUAL_UNAVAILABLE')); };
        const timer = setTimeout(failed, 10000);
        media.addEventListener(name, loaded, { once: true });
        media.addEventListener('error', failed, { once: true });
        signal.addEventListener('abort', failed, { once: true });
        if (signal.aborted) return failed();
        try {
            start?.();
        } catch (error) {
            cleanup();
            reject(error);
        }
    });
}

export function loadJobVideo(element: HTMLVideoElement, blob: string, signal: AbortSignal): Promise<void> {
    return waitForMedia(element, 'loadeddata', signal, () => { element.src = blob; });
}

export async function seekJobVideo(element: HTMLVideoElement, time: number, abort: AbortSignal): Promise<void> {
    if (!Number.isFinite(time) || !Number.isFinite(element.duration) || time < 0 || time > element.duration)
        throw new Error('REFERENCE_OUT_OF_DOMAIN');
    if (element.currentTime === time && element.readyState >= 2 && !element.seeking)
        return;
    await waitForMedia(element, 'seeked', abort, () => { element.currentTime = time; });
    while (element.seeking) await mediaReady(element, 'seeked', abort);
}

export function referenceHash(hashes: Record<string, string> | undefined, id: string): string | undefined {
    return hashes && Object.hasOwn(hashes, id) ? hashes[id] : undefined;
}
