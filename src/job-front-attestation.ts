import { JOB_API_SCHEMA, JOB_ACT_SCHEMA, type JobReviewerBinding } from './job-contract.ts';
import { jobId, jobPartsEnumeratorVersion } from './job-api.ts';
import type { JobSession } from './job-session.ts';
import { assertJobRoot } from './job-source.ts';
import { JobError } from './job-store.ts';
import { isAbsolute, join } from 'node:path';
import type {
  JobHostListenerIncarnation, JobHostReuseBinding, JobHostReuseExpectation, JobHostAttachField,
} from './job-front-types.ts';
import { exactKeys } from './job-front-input.ts';
import type { jobHostIdentity } from './job-front-identity.ts';

export class JobHostAttachError extends Error {
    readonly code = 'JOB_HOST_ATTACH_REFUSED' as const;
    constructor(
        readonly reason: 'missing' | 'closed' | 'incarnation-missing' | 'replaced' | 'read' | 'probe' | 'stopped' | 'race',
        readonly phase: 'input' | 'state' | 'record' | 'probe' | 'adoption' | 'acceptance',
    ) {
        super(`JOB_HOST_ATTACH_REFUSED: ${reason} (${phase})`);
        this.name = 'JobHostAttachError';
    }
}

export function reuseMismatch(field: JobHostAttachField, expected: string | null, actual: string | null):
    Error & {code: 'JOB_HOST_REUSE_MISMATCH'; field: JobHostAttachField; expected: string | null; actual: string | null} {
    return Object.assign(new Error(`JOB_HOST_REUSE_MISMATCH: ${field}`),
        {code: 'JOB_HOST_REUSE_MISMATCH' as const, field, expected, actual,
            ...(field === 'seeded' ? {option: 'seeded' as const} : {})});
}

export const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
function parseJobHostListenerIncarnation(value: unknown): JobHostListenerIncarnation {
    if (typeof value !== 'string' || !UUID_V4_RE.test(value)) throw new JobError('JOB_REQUEST_INVALID');
    return value;
}

export function parseLoopbackOrigin(raw: unknown): {port: string; origin: string} {
    if (typeof raw !== 'string') throw new JobError('JOB_REQUEST_INVALID');
    const match = /^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})$/.exec(raw);
    if (!match || Number(match[1]) > 65535) throw new JobError('JOB_REQUEST_INVALID');
    return {port: match[1]!, origin: new URL(raw).origin};
}

export function freezeExpectation(value: JobHostReuseExpectation): JobHostReuseExpectation {
    const reviewer: JobReviewerBinding = Object.freeze({
        id: value.binding.reviewer.id,
        role: value.binding.reviewer.role,
    });
    const binding: JobHostReuseBinding = Object.freeze({
        root: value.binding.root,
        stateDir: value.binding.stateDir,
        fingerprint: value.binding.fingerprint,
        reviewer,
        readerId: value.binding.readerId,
        bindingId: value.binding.bindingId,
        partsEnumeratorId: value.binding.partsEnumeratorId,
        partsEnumeratorVersion: value.binding.partsEnumeratorVersion,
        apiSchema: value.binding.apiSchema,
        actSchema: value.binding.actSchema,
    });
    return Object.freeze({
        jobId: value.jobId,
        origin: value.origin,
        listenerIncarnation: value.listenerIncarnation,
        binding,
    });
}

export function buildAttachment(session: JobSession, origin: string, listenerIncarnation: string,
    identity: ReturnType<typeof jobHostIdentity>): JobHostReuseExpectation {
    const live = session.attestation();
    assertJobRoot(live.root);
    if (live.status !== 'active') throw new JobHostAttachError('closed', 'acceptance');
    return freezeExpectation({jobId: session.jobId, origin, listenerIncarnation, binding: {
        root: live.root.path, stateDir: live.stateDir, fingerprint: live.fingerprint,
        reviewer: live.reviewer,
        readerId: identity.readerId ?? identity.recordReaderId,
        bindingId: identity.bindingId,
        partsEnumeratorId: identity.partsEnumeratorId,
        partsEnumeratorVersion: identity.partsEnumeratorVersion,
        apiSchema: live.apiSchema, actSchema: live.actSchema,
    }});
}

export function compareAttachment(expected: JobHostReuseExpectation, actual: JobHostReuseExpectation): void {
    for (const field of ['jobId', 'origin', 'listenerIncarnation'] as const) {
        if (expected[field] !== actual[field]) throw reuseMismatch(field, expected[field], actual[field]);
    }
    for (const field of ['root', 'stateDir', 'fingerprint'] as const) {
        if (expected.binding[field] !== actual.binding[field]) throw reuseMismatch(field, expected.binding[field], actual.binding[field]);
    }
    for (const field of ['id', 'role'] as const) {
        if (expected.binding.reviewer[field] !== actual.binding.reviewer[field]) {
            throw reuseMismatch(`reviewer.${field}`, expected.binding.reviewer[field], actual.binding.reviewer[field]);
        }
    }
    for (const field of ['readerId', 'bindingId', 'partsEnumeratorId', 'partsEnumeratorVersion', 'apiSchema', 'actSchema'] as const) {
        if (expected.binding[field] !== actual.binding[field]) throw reuseMismatch(field, expected.binding[field], actual.binding[field]);
    }
}

export function parseReuseOnlyExpectation(rawReuseOnly: unknown, requireSchemas = true): JobHostReuseExpectation {
    const wrapper = exactKeys(rawReuseOnly, ['expected']);
    const exp = exactKeys(wrapper.expected, ['jobId', 'origin', 'listenerIncarnation', 'binding']);
    const bind = exactKeys(exp.binding, [
        'root', 'stateDir', 'fingerprint', 'reviewer',
        'readerId', 'bindingId', 'partsEnumeratorId', 'partsEnumeratorVersion',
        'apiSchema', 'actSchema',
    ]);
    const rev = exactKeys(bind.reviewer, ['id', 'role']);
    const parsedJobId = jobId(exp.jobId);
    parseLoopbackOrigin(exp.origin);
    const incarnation = parseJobHostListenerIncarnation(exp.listenerIncarnation);
    if (typeof bind.root !== 'string' || !bind.root || bind.root.includes('\0') || !isAbsolute(bind.root) || join(bind.root) !== bind.root ||
        typeof bind.stateDir !== 'string' || !bind.stateDir || bind.stateDir.includes('\0') || !isAbsolute(bind.stateDir) || join(bind.stateDir) !== bind.stateDir ||
        typeof bind.fingerprint !== 'string' || !bind.fingerprint ||
        typeof rev.id !== 'string' || !rev.id ||
        (rev.role !== 'owner' && rev.role !== 'delegate')) {
        throw new JobError('JOB_REQUEST_INVALID');
    }
    for (const key of ['readerId', 'bindingId', 'partsEnumeratorId'] as const) {
        const val = bind[key];
        if (val !== null && (typeof val !== 'string' || !val)) {
            throw new JobError('JOB_REQUEST_INVALID');
        }
    }
    if (bind.partsEnumeratorId === null) {
        if (bind.partsEnumeratorVersion !== null) throw new JobError('JOB_REQUEST_INVALID');
    } else {
        if (typeof bind.partsEnumeratorVersion !== 'string' || !bind.partsEnumeratorVersion) {
            throw new JobError('JOB_REQUEST_INVALID');
        }
        try { jobPartsEnumeratorVersion(bind.partsEnumeratorVersion); }
        catch { throw new JobError('JOB_REQUEST_INVALID'); }
    }
    if (typeof bind.apiSchema !== 'string' || typeof bind.actSchema !== 'string' ||
        requireSchemas && (bind.apiSchema !== JOB_API_SCHEMA || bind.actSchema !== JOB_ACT_SCHEMA)) {
        throw new JobError('JOB_REQUEST_INVALID');
    }
    return freezeExpectation({
        jobId: parsedJobId,
        origin: exp.origin as string,
        listenerIncarnation: incarnation,
        binding: {
            root: bind.root,
            stateDir: bind.stateDir,
            fingerprint: bind.fingerprint,
            reviewer: { id: rev.id, role: rev.role },
            readerId: bind.readerId as string | null,
            bindingId: bind.bindingId as string | null,
            partsEnumeratorId: bind.partsEnumeratorId as string | null,
            partsEnumeratorVersion: bind.partsEnumeratorVersion as string | null,
            apiSchema: bind.apiSchema as typeof JOB_API_SCHEMA,
            actSchema: bind.actSchema as typeof JOB_ACT_SCHEMA,
        },
    });
}
