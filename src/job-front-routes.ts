import {validEventCursor} from './job-validation.ts';
import { buildWeb, entryHtml } from './build.ts';
import type { JobErrorCode, JobHostPorts } from './job-contract.ts';
import { observeJobBody } from './job-api.ts';
import { jobCropReferences } from './job-store.ts';
import { matchReviewWrite } from './review-route-response.ts';
import { headers, shippedResource, failure, result } from './job-front-responses.ts';
import type { JobHostOptions } from './job-front-types.ts';

function reportOwnerRefusal(onRefusal: NonNullable<JobHostOptions['onRefusal']>, code: JobErrorCode,
    {bytes, limit}: {bytes: number; limit?: number}): void {
    try {
        void Promise.resolve(onRefusal({code, route: '/jobs/:jobId/ui/acts', bytes,
            ...(limit === undefined ? {} : {limit})})).catch(() => {});
    } catch { /* The observer cannot alter the refusal or cause a second report. */ }
}

/** A host supplies only shipped web resources. No request becomes a filesystem path. */
export function createJobFront(options: {
    origin: string;
    ports: JobHostPorts;
    resource: (name: 'index.html' | 'main.js' | 'styles.css') => Promise<BodyInit>;
    publication?: (jobId: string, publicationId: string, instanceKey: string, path: string, request: Request) => Promise<Response>;
    onRefusal?: JobHostOptions['onRefusal'];
}) {
    const origin = new URL(options.origin);
    if (origin.protocol !== 'http:' || origin.hostname !== '127.0.0.1' ||
        origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) {
        throw new Error('JOB_LOOPBACK_REQUIRED');
    }
    const streams = new Set<AbortController>();
    async function fetchJob(request: Request): Promise<Response | null> {
        const url = new URL(request.url);
        if (!url.pathname.startsWith('/jobs/'))
            return null;
        const match = /^\/jobs\/([A-Za-z0-9][A-Za-z0-9._-]{0,127})\/(.*)$/.exec(url.pathname);
        const ownerAct = match && matchReviewWrite('job', request, match[2]!);
        const onRefusal = ownerAct?.request.method === 'POST' ? options.onRefusal : undefined;
        function reject(code: JobErrorCode, status: number): Response {
            if (onRefusal) reportOwnerRefusal(onRefusal, code, {bytes: 0});
            return failure(code, status);
        }
        if (url.origin !== origin.origin)
            return reject('JOB_LOOPBACK_REQUIRED', 403);
        if (!match)
            return failure('JOB_REQUEST_INVALID', 404);
        const jobId = match[1]!;
        const route = match[2]!;
        const read = request.method === 'GET' || request.method === 'HEAD';
        if (route === 'api' || route === 'ui/displayed' || ownerAct) {
            if (request.method !== 'POST' || url.search)
                return reject('JOB_REQUEST_INVALID', 405);
            // Each method owns streaming size bounds and actual capability authentication.
            // A bearer agent request never gets reclassified as an authenticated UI act.
            if (route === 'api')
                return options.ports.handleJobApi(request);
            if (route === 'ui/displayed')
                return result(await options.ports.ackDisplayed(jobId, request));
            if (ownerAct) {
                const observation = onRefusal && observeJobBody(ownerAct.request);
                const act = await options.ports.commitUIAct(jobId, ownerAct.request);
                if (!act.ok && onRefusal && observation) reportOwnerRefusal(onRefusal, act.error.code, observation);
                return result(act);
            }
        }
        const partsCrop = request.method === 'POST' &&
            /^publications\/[A-Za-z0-9][A-Za-z0-9._-]{0,127}\/instances\/[a-f0-9]{64}\/api\/stage-parts\/comment$/.test(route);
        if (!read && !partsCrop)
            return failure('JOB_REQUEST_INVALID', 405);
        const liveness = await options.ports.jobLiveness(jobId);
        if (!liveness.ok)
            return result(liveness);
        if (/^comment-crops\/[a-f0-9]{64}\.png$/.test(route) && request.method === 'GET') return options.ports.handleJobApi(request);
        if (route === 'events' && request.method === 'GET') {
            const keys = [...url.searchParams.keys()];
            if (keys.length > 1 || keys.some(key => key !== 'after'))
                return failure('JOB_CURSOR_INVALID', 400);
            const after = url.searchParams.get('after');
            if (after !== null && !validEventCursor(after))
                return failure('JOB_CURSOR_INVALID', 400);
            const abort = new AbortController();
            streams.add(abort);
            const stop = () => { abort.abort(); streams.delete(abort); request.signal.removeEventListener('abort', stop); };
            request.signal.addEventListener('abort', stop, { once: true });
            if (request.signal.aborted)
                stop();
            const subscription = { jobId, after, signal: abort.signal };
            const iterator = (options.ports.subscribeJobPage?.(subscription) ?? options.ports.subscribeJob(subscription))[Symbol.asyncIterator]();
            const encoder = new TextEncoder();
            const body = new ReadableStream<Uint8Array>({
                async pull(controller) {
                    try {
                        const next = await iterator.next();
                        if (next.done) {
                            stop();
                            controller.close();
                        }
                        else {
                            controller.enqueue(encoder.encode(jobCropReferences(next.value) + '\n'));
                            if (next.value.type === 'closed') {
                                stop();
                                controller.close();
                                await iterator.return?.();
                            }
                        }
                    }
                    catch {
                        stop();
                        controller.error(new Error('JOB_STREAM_FAILED'));
                    }
                },
                async cancel() { stop(); await iterator.return?.(); },
            });
            return new Response(body, { headers: { ...headers, 'Content-Type': 'application/x-ndjson' } });
        }
        const partsDifferenceQuery = /^publications\/[A-Za-z0-9][A-Za-z0-9._-]{0,127}\/instances\/[a-f0-9]{64}\/api\/stage-parts\/difference\/(0|[1-9]\d*)$/.test(route);
        if (url.search && !partsDifferenceQuery && !(route === '' && ['?lang=en', '?lang=ko'].includes(url.search))) {
            return failure('JOB_REQUEST_INVALID', 400);
        }
        const instance = /^publications\/([A-Za-z0-9][A-Za-z0-9._-]{0,127})\/instances\/([a-f0-9]{64})\/(.*)$/.exec(route);
        if (instance && options.publication) {
            return options.publication(jobId, instance[1]!, instance[2]!, instance[3]!, request);
        }
        const publication = /^publications\/([A-Za-z0-9][A-Za-z0-9._-]{0,127})$/.exec(route);
        if (publication)
            return result(await options.ports.readPublication(jobId, publication[1]!));
        const name = route === '' ? 'index.html' : route === 'main.js' ? 'main.js' : route === 'styles.css' ? 'styles.css' : null;
        if (!name)
            return failure('JOB_REQUEST_INVALID', 404);
        const type = name === 'index.html' ? 'text/html; charset=utf-8' : name === 'main.js' ? 'text/javascript' : 'text/css';
        return shippedResource(request, await options.resource(name), type);
    }
    return {
        fetch: fetchJob,
        stop() { for (const stream of streams)
            stream.abort(); streams.clear(); },
    };
}
/** Installed files are fixed here. A job request never selects a local pathname. */
export function jobWindowResources() {
    let bundle: Promise<Blob> | null = null;
    return async (name: 'index.html' | 'main.js' | 'styles.css'): Promise<BodyInit> => {
        if (name === 'index.html') return await entryHtml('job');
        if (name === 'styles.css')return await Bun.file(new URL('../web/styles.css', import.meta.url)).text();
        bundle ??= buildWeb();
        return bundle;
    };
}
