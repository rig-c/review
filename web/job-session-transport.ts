import type {ActV3, DisplayPublicationV3, JobDisplayReceipt, JobResult, UISubmissionV3} from '../src/job-contract.ts';
import {hashCapabilityAccess} from './instance-access.ts';

export interface JobWindowTransport {
    readPublication(publicationId: string, signal?: AbortSignal): Promise<JobResult<DisplayPublicationV3>>;
    acknowledge(input: {
        publicationId: string;
        pageId: string;
        sourceHash: string;
    }, signal: AbortSignal): Promise<JobResult<JobDisplayReceipt>>;
    submit(input: UISubmissionV3): Promise<JobResult<ActV3>>;
}

export interface JobWindowAccess {
    readonly jobId: string;
    readonly base: string;
    readonly capability: string | null;
    route(path: string): string;
    headers(init?: HeadersInit): Headers;
}
/** The owner capability stays in this page's memory and its own job-scoped tab slot. */
export function jobWindowAccess(href: string, storage: Pick<Storage, 'getItem' | 'setItem'> | null, replace: (href: string) => void): JobWindowAccess {
    const url = new URL(href);
    const match = /^\/jobs\/([A-Za-z0-9][A-Za-z0-9._-]{0,127})\/$/.exec(url.pathname);
    if (!match)
        throw new Error('JOB_REQUEST_INVALID');
    const jobId = match[1]!;
    const base = url.pathname;
    const slot = 'rig-review-job-capability/1:' + jobId;
    const capability = hashCapabilityAccess(url, slot, () => storage, replace, {
        strip: 'cap-before-storage', storedValue: 'validate', fallback: null,
    });
    return {
        jobId, base, capability,
        route(path) {
            if (path.startsWith('/') || /[\\\x00-\x20]/.test(path) || path.split('?')[0]!.split('/').some(part => part === '..' || part === '.')) {
                throw new Error('JOB_REQUEST_INVALID');
            }
            return base + path;
        },
        headers(init) {
            const headers = new Headers(init);
            if (capability)
                headers.set('X-Review-Capability', capability);
            return headers;
        },
    };
}
/** Resolve only the publication's explicit immutable instance routes. */
export function jobPublicationRoutes(display: DisplayPublicationV3, origin: string) {
    const key = display.publication.instanceKey;
    if (!/^[a-f0-9]{64}$/.test(key))
        throw new Error('JOB_DISPLAY_MISMATCH');
    const match = /^\/jobs\/([A-Za-z0-9][A-Za-z0-9._-]{0,127})\/publications\/([A-Za-z0-9][A-Za-z0-9._-]{0,127})\/instances\/([a-f0-9]{64})\/$/.exec(display.routes.entry);
    if (!match || match[2] !== display.publication.publicationId || match[3] !== key) {
        throw new Error('JOB_DISPLAY_MISMATCH');
    }
    const prefix = display.routes.entry;
    function checked(path: string): URL {
        if (!path.startsWith(prefix) || /[\\?#]/.test(path) || /%(?:2e|2f|5c)/i.test(path)) {
            throw new Error('JOB_DISPLAY_MISMATCH');
        }
        const url = new URL(path, origin);
        if (url.origin !== origin || !url.pathname.startsWith(prefix))
            throw new Error('JOB_DISPLAY_MISMATCH');
        return url;
    }
    const entry = checked(display.routes.entry);
    const apiBase = checked(display.routes.apiBase);
    const assetsBase = checked(display.routes.assetsBase);
    if (!entry.pathname.endsWith('/') || !apiBase.pathname.endsWith('/') || !assetsBase.pathname.endsWith('/')) {
        throw new Error('JOB_DISPLAY_MISMATCH');
    }
    return {
        entry: entry.href,
        jobId: match[1]!,
        api(path: string) {
            if (!/^[A-Za-z0-9][A-Za-z0-9/._-]*$/.test(path) || path.includes('..'))
                throw new Error('JOB_DISPLAY_MISMATCH');
            return checked(apiBase.pathname + path).href;
        },
        asset(path: string) {
            if (!path || path.split('/').some(part => !part || part === '.' || part === '..') || /[\\\x00-\x1f]/.test(path)) {
                throw new Error('JOB_DISPLAY_MISMATCH');
            }
            return checked(assetsBase.pathname + path.split('/').map(encodeURIComponent).join('/')).href;
        },
        instance(path: string) {
            if (!path.startsWith('/') || path.startsWith('//'))
                throw new Error('JOB_DISPLAY_MISMATCH');
            return checked(prefix + path.slice(1)).href;
        },
        assertAsset(url: string): string {
            const requested = new URL(url);
            const value = checked(requested.pathname);
            if (requested.origin !== origin || requested.search || requested.hash || requested.username || requested.password ||
                !value.pathname.startsWith(assetsBase.pathname)) {
                throw new Error('JOB_DISPLAY_MISMATCH');
            }
            return value.href;
        },
    };
}
/** Raw UI-only mutations stay separate from the agent API. No capability is put in a URL. */
export function createJobWindowTransport(access: JobWindowAccess, fetcher: typeof fetch = fetch): JobWindowTransport {
    async function read<Value>(path: string, init?: RequestInit): Promise<JobResult<Value>> {
        const response = await fetcher(access.route(path), { ...init, headers: access.headers(init?.headers) });
        const value = await response.json() as JobResult<Value>;
        if (typeof value?.ok !== 'boolean')
            throw new Error('JOB_REQUEST_INVALID');
        // Publication, display receipt and act successes all carry an object.
        if (value.ok) {
            if (!response.ok || !value.value || typeof value.value !== 'object' || Array.isArray(value.value))
                throw new Error('JOB_REQUEST_INVALID');
        } else if (typeof value.error?.code !== 'string' || typeof value.error.message !== 'string') {
            throw new Error('JOB_REQUEST_INVALID');
        }
        if (!value.ok) Object.defineProperty(value.error, 'cause', {value:
            `${init?.method ?? 'GET'} ${new URL(access.route(path), 'http://127.0.0.1').pathname} · ${typeof init?.body === 'string' ? new TextEncoder().encode(init.body).byteLength : 0} bytes · HTTP ${response.status}`});
        return value;
    }
    function post<Value>(path: string, body: unknown, signal?: AbortSignal) {
        return read<Value>(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
    }
    return {
        readPublication: (id, signal) => read('publications/' + encodeURIComponent(id), { signal }),
        acknowledge: (body, signal) => post('ui/displayed', body, signal),
        submit: body => post('ui/acts', body),
    };
}
