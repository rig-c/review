import { JOB_API_SCHEMA, JOB_ACT_SCHEMA } from './job-contract.ts';
import { createJobHostPorts, jobBody } from './job-api.ts';
import type { JobSession } from './job-session.ts';
import { seededIdentity } from './job-seeded.ts';
import { JobError } from './job-store.ts';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { WORKSPACE_BODY_LIMIT } from './open-workspace-contract.ts';
import { headers, failure } from './job-front-responses.ts';
import { createJobFront, jobWindowResources } from './job-front-routes.ts';
import { retainedPublicationRoutes } from './job-front-publications.ts';
import type {
  JobHostRecord, JobHostReuseExpectation, JobHostAttachFailure, JobHostOptions,
} from './job-front-types.ts';
import {
  JobHostAttachError, buildAttachment, compareAttachment, parseReuseOnlyExpectation,
} from './job-front-attestation.ts';
import { exactKeys } from './job-front-input.ts';
import type { jobHostIdentity } from './job-front-identity.ts';
import {
  type ObservedFiles, observedFields, sameFile, observeFiles, parseObserved, readDescriptor,
} from './job-front-descriptor.ts';

function attachFailure(error: unknown): Response {
    if (error instanceof JobHostAttachError) return Response.json({ok: false,
        error: {code: error.code, reason: error.reason, phase: error.phase}},
        {status: error.reason === 'stopped' ? 503 : 409, headers});
    if ((error as {code?: string})?.code === 'JOB_HOST_REUSE_MISMATCH') {
        const {field, expected, actual} = error as Extract<JobHostAttachFailure, {field: unknown}>;
        return Response.json({ok: false, error: {code: 'JOB_HOST_REUSE_MISMATCH', field, expected, actual}}, {status: 409, headers});
    }
    const code = error instanceof JobError ? error.code : 'JOB_REQUEST_INVALID';
    return failure(code, code === 'JOB_BODY_LIMIT' ? 413 : ['JOB_CAPABILITY_REQUIRED', 'JOB_AUTHORITY_REFUSED'].includes(code) ? 403 : 400);
}

/** One live job request context. Its caller publishes it only after descriptor installation. */
export function createJobRequestContext(session: JobSession, startup: JobHostOptions, origin: string,
    identity: ReturnType<typeof jobHostIdentity>, resource = jobWindowResources(),
    listenerIncarnation: string = randomUUID(), accepting: () => boolean = () => true) {
    const ports = createJobHostPorts(session, new URL(origin).origin);
    // This legacy GET projection and its property order are deliberately unchanged.
    const record: JobHostRecord = {
        schema: 'rig-review-job-host/1',
        apiSchema: JOB_API_SCHEMA,
        actSchema: JOB_ACT_SCHEMA,
        readerId: identity.readerId,
        bindingId: identity.bindingId,
        partsEnumeratorId: identity.partsEnumeratorId,
        partsEnumeratorVersion: identity.partsEnumeratorVersion,
        ...(identity.publicationMode === 'record-and-package' ? {
            publicationMode: identity.publicationMode,
            recordReaderId: identity.recordReaderId,
        } : {}),
        ...(identity.seeded ? {seeded: seededIdentity(identity.seeded)!} : {}),
        jobId: session.jobId,
        origin,
        fingerprint: startup.fingerprint,
        pid: process.pid,
    };
    const front = createJobFront({origin, ports, resource, publication: retainedPublicationRoutes(session),
        onRefusal: startup.onRefusal ?? (event => console.log(JSON.stringify(event)))});
    let requests = 0, stopped = false, published = false;
    let captured: ObservedFiles;
    let descriptorBytes: string;
    const normalizedOrigin = new URL(origin).origin;
    function descriptor(): {readonly record: JobHostRecord; readonly hasIncarnation: boolean} {
        const withIncarnation = {...record, listenerIncarnation};
        if (Buffer.byteLength(JSON.stringify(withIncarnation)) <= WORKSPACE_BODY_LIMIT) return {record: withIncarnation, hasIncarnation: true};
        return {record: {...record}, hasIncarnation: false};
    }
    function attachment(): JobHostReuseExpectation | null {
        if (!published || stopped || !accepting() || !descriptor().hasIncarnation) return null;
        try {
            const value = buildAttachment(session, origin, listenerIncarnation, identity);
            return Buffer.byteLength(JSON.stringify({expected: value, observed: captured})) <= WORKSPACE_BODY_LIMIT &&
                Buffer.byteLength(JSON.stringify({ok: true, attachment: value, pid: process.pid})) <= WORKSPACE_BODY_LIMIT ? value : null;
        } catch {return null;}
    }
    return {
        ports, record, listenerIncarnation, descriptor, attachment,
        // Embedded owners already hold the binding; its public tuple remains available
        // even when a compact descriptor cannot carry strict transport metadata.
        ownerAttachment: () => buildAttachment(session, origin, listenerIncarnation, identity),
        publish() {
            if (!descriptor().hasIncarnation) {published = true; return;}
            const value = buildAttachment(session, origin, listenerIncarnation, identity);
            captured = observeFiles(value);
            descriptorBytes = readDescriptor(join(value.binding.stateDir, 'job-ui', value.jobId + '.json')).bytes;
            published = true;
        },
        get busy() {return requests > 0 || session.busy;},
        async fetch(request: Request): Promise<Response> {
            requests++;
            try {
                const url = new URL(request.url);
                if (url.pathname === `/jobs/${session.jobId}/host`) {
                    if (url.origin !== normalizedOrigin || url.search) return failure('JOB_REQUEST_INVALID', 403);
                    if (request.method === 'GET') {
                        try {session.authorize('ui', request.headers.get('X-Review-Capability'));}
                        catch {return failure('JOB_CAPABILITY_REQUIRED', 403);}
                        return Response.json(record, {headers});
                    }
                    if (request.method === 'POST') {
                        try {
                            if (request.headers.get('content-type') !== 'application/json') throw new JobError('JOB_REQUEST_INVALID');
                            const body = exactKeys(await jobBody(request, WORKSPACE_BODY_LIMIT), ['expected', 'observed']);
                            const expected = parseReuseOnlyExpectation({expected: body.expected}), observed = parseObserved(body.observed);
                            const live = () => {if (stopped || !published || !accepting()) throw new JobHostAttachError('stopped', 'acceptance');
                                if (request.signal.aborted) throw new JobHostAttachError('probe', 'acceptance');};
                            live();
                            const payload = session.inspectAttach(() => {
                                live();
                                try {session.authorize('ui', request.headers.get('X-Review-Capability'));}
                                catch (error) {if (error instanceof JobError && error.code === 'JOB_CLOSED') throw new JobHostAttachError('closed', 'acceptance'); throw error;}
                                const actual = buildAttachment(session, origin, listenerIncarnation, identity);
                                compareAttachment(expected, actual);
                                if (!descriptor().hasIncarnation) throw new JobHostAttachError('incarnation-missing', 'acceptance');
                                const current = observeFiles(actual);
                                for (const key of observedFields) {
                                    if (!sameFile(current[key], captured[key]) || !sameFile(observed[key], captured[key])) throw new JobHostAttachError('replaced', 'acceptance');
                                }
                                const path = join(actual.binding.stateDir, 'job-ui', actual.jobId + '.json');
                                if (readDescriptor(path).bytes !== descriptorBytes) throw new JobHostAttachError('replaced', 'acceptance');
                                live();
                                const value = Object.freeze({ok: true as const, attachment: actual, pid: process.pid});
                                if (Buffer.byteLength(JSON.stringify(value)) > WORKSPACE_BODY_LIMIT) throw new JobError('JOB_BODY_LIMIT');
                                return value;
                            });
                            return Response.json(payload, {headers});
                        } catch (error) {
                            if (error instanceof JobError && ['JOB_STORAGE_FAILED', 'JOB_ROOT_REPLACED'].includes(error.code) ||
                                ['ENOENT', 'ENOTDIR', 'ELOOP'].includes((error as NodeJS.ErrnoException)?.code ?? '')) {
                                return attachFailure(new JobHostAttachError('replaced', 'acceptance'));
                            }
                            return attachFailure(error);
                        }
                    }
                    return failure('JOB_REQUEST_INVALID', 403);
                }
                return await front.fetch(request) ?? failure('JOB_REQUEST_INVALID', 404);
            } finally {requests--;}
        },
        stop() {stopped = true; front.stop();},
    };
}
