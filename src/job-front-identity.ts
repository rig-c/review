import { JOB_API_SCHEMA, JOB_ACT_SCHEMA, type JobPublicationMode } from './job-contract.ts';
import type { JobSession } from './job-session.ts';
import { seededIdentity } from './job-seeded.ts';
import { JobError } from './job-store.ts';
import type { JobHostRecord, JobHostAttachField, JobHostOptions } from './job-front-types.ts';
import { parseSeededOptions } from './job-front-input.ts';

type JobHostOptionName = 'readPublished' | 'installWriterBinding' | 'partsEnumerator' |
    'partsEnumeratorVersion' | 'apiSchema' | 'actSchema' | JobHostAttachField;

class JobHostOptionError extends Error {
    constructor(
        readonly code: 'JOB_HOST_OPTION_ID_INVALID' | 'JOB_HOST_REUSE_MISMATCH',
        readonly option: JobHostOptionName,
        readonly listenerId: string | null | undefined,
        readonly requestedId: string | null | undefined,
    ) {
        const previous = JSON.stringify(listenerId) ?? '<unrecorded>';
        const requested = JSON.stringify(requestedId) ?? '<unrecorded>';
        super(`${code}: ${option} (listener=${previous}, requested=${requested})`);
        this.name = 'JobHostOptionError';
    }
}

function declaredHostId(option: JobHostOptionName, hook: unknown, id: string | undefined): string | null {
    if (hook === undefined && id === undefined) return null;
    if (typeof hook !== 'function' || typeof id !== 'string' || id.length === 0) {
        throw new JobHostOptionError('JOB_HOST_OPTION_ID_INVALID', option, null, id);
    }
    return id;
}

export function jobHostIdentity(startup: JobHostOptions) {
    const seeded = parseSeededOptions(startup.seeded);
    if (startup.publicationMode !== undefined && startup.publicationMode !== 'package-only' && startup.publicationMode !== 'record-and-package') {
        throw new JobHostOptionError('JOB_HOST_OPTION_ID_INVALID', 'readPublished', null, String(startup.publicationMode));
    }
    const isRecordMode = startup.publicationMode === 'record-and-package' || startup.readRecordPublished !== undefined;
    let readerId: string | null;
    let recordReaderId: string | null;
    let publicationMode: JobPublicationMode;
    if (isRecordMode) {
        if (startup.publicationMode === 'package-only') {
            throw new JobHostOptionError('JOB_HOST_OPTION_ID_INVALID', 'readPublished', 'package-only', startup.recordReaderId ?? startup.readerId);
        }
        if (typeof startup.readRecordPublished !== 'function') {
            throw new JobHostOptionError('JOB_HOST_OPTION_ID_INVALID', 'readPublished', null, startup.recordReaderId ?? startup.readerId);
        }
        if (startup.recordReaderId !== undefined) {
            recordReaderId = declaredHostId('readPublished', startup.readRecordPublished, startup.recordReaderId);
            readerId = declaredHostId('readPublished', startup.readPublished, startup.readerId);
        } else {
            recordReaderId = declaredHostId('readPublished', startup.readRecordPublished, startup.readerId);
            if (startup.readPublished !== undefined && typeof startup.readPublished !== 'function') {
                throw new JobHostOptionError('JOB_HOST_OPTION_ID_INVALID', 'readPublished', null, startup.readerId);
            }
            readerId = startup.readPublished ? recordReaderId : null;
        }
        publicationMode = 'record-and-package';
    } else {
        if (startup.recordReaderId !== undefined) {
            throw new JobHostOptionError('JOB_HOST_OPTION_ID_INVALID', 'readPublished', null, startup.recordReaderId);
        }
        readerId = declaredHostId('readPublished', startup.readPublished, startup.readerId);
        recordReaderId = null;
        publicationMode = 'package-only';
    }
    const bindingId = declaredHostId('installWriterBinding', startup.installWriterBinding, startup.bindingId);
    const partsEnumeratorId = declaredHostId('partsEnumerator', startup.partsEnumerator?.enumerate, startup.partsEnumeratorId);
    const partsEnumeratorVersion = startup.partsEnumerator?.version ?? null;
    return {readerId, bindingId, partsEnumeratorId, partsEnumeratorVersion, publicationMode, recordReaderId, ...(seeded ? {seeded} : {})};
}

export async function installJobWriterBinding(session: JobSession, startup: JobHostOptions, origin: string): Promise<void> {
    try {await startup.installWriterBinding?.({...session.writerGrant(), origin});}
    catch {throw new JobError('JOB_AUTHORITY_REFUSED', 'Writer binding installation failed');}
}

export function assertJobHostCompatible(record: JobHostRecord, identity: ReturnType<typeof jobHostIdentity>): void {
    const recordMode: JobPublicationMode = record.publicationMode ?? 'package-only';
    const recordReaderId = record.recordReaderId ?? null;
    if (recordMode !== identity.publicationMode) {
        throw new JobHostOptionError(
            'JOB_HOST_REUSE_MISMATCH',
            'readPublished',
            recordReaderId ?? record.readerId ?? recordMode,
            identity.recordReaderId ?? identity.readerId ?? identity.publicationMode,
        );
    }
    if (recordReaderId !== identity.recordReaderId) {
        throw new JobHostOptionError('JOB_HOST_REUSE_MISMATCH', 'readPublished', recordReaderId, identity.recordReaderId);
    }
    for (const [option, actual, requested] of [
        ['seeded', record.seeded ?? null, seededIdentity(identity.seeded)],
        ['readPublished', record.readerId, identity.readerId],
        ['installWriterBinding', record.bindingId, identity.bindingId],
        ['partsEnumerator', record.partsEnumeratorId, identity.partsEnumeratorId],
        ['partsEnumeratorVersion', record.partsEnumeratorVersion, identity.partsEnumeratorVersion],
        ['apiSchema', record.apiSchema, JOB_API_SCHEMA],
        ['actSchema', record.actSchema, JOB_ACT_SCHEMA],
    ] as const) {
        if (actual !== requested) {
            throw new JobHostOptionError('JOB_HOST_REUSE_MISMATCH', option, actual, requested);
        }
    }
}
