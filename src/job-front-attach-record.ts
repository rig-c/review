import { join } from 'node:path';
import { running } from './open.ts';
import { WORKSPACE_BODY_LIMIT } from './open-workspace-contract.ts';
import type { JobHostReuseExpectation } from './job-front-types.ts';
import type { jobHostIdentity } from './job-front-identity.ts';
import { JobHostAttachError, reuseMismatch, UUID_V4_RE, parseLoopbackOrigin } from './job-front-attestation.ts';
import { readDescriptor, sameFile } from './job-front-descriptor.ts';
import { checkAttachSeed, privateAttachEntry } from './job-front-attach-state.ts';

/** Check the published listener and capture the exact file observations for adoption. */
export function inspectAttachRecord(expected: JobHostReuseExpectation, identity: ReturnType<typeof jobHostIdentity>,
    requestedSeeded: string | null) {
    const control = join(expected.binding.stateDir, 'job-ui');
    const controlInfo = privateAttachEntry(control, true, 'record');
    const recordPath = join(control, expected.jobId + '.json');
    const recordInfo = privateAttachEntry(recordPath, false, 'record');
    if (recordInfo.size > WORKSPACE_BODY_LIMIT) throw new JobHostAttachError('read', 'record');
    let recordBytes: string, descriptor: Record<string, unknown>;
    try {
        const read = readDescriptor(recordPath);
        if (!sameFile(read.info, recordInfo)) throw new JobHostAttachError('replaced', 'record');
        recordBytes = read.bytes; descriptor = read.value;
    } catch (error) {
        if (error instanceof JobHostAttachError) throw error;
        throw new JobHostAttachError('read', 'record');
    }
    if (descriptor.schema !== 'rig-review-job-host/1' ||
        typeof descriptor.pid !== 'number' || !Number.isSafeInteger(descriptor.pid) || descriptor.pid <= 0 ||
        typeof descriptor.jobId !== 'string' || !descriptor.jobId ||
        typeof descriptor.origin !== 'string' || !descriptor.origin ||
        typeof descriptor.fingerprint !== 'string' || !descriptor.fingerprint) {
        throw new JobHostAttachError('read', 'record');
    }
    try { parseLoopbackOrigin(descriptor.origin); }
    catch { throw new JobHostAttachError('read', 'record'); }
    if (descriptor.jobId !== expected.jobId) throw reuseMismatch('jobId', expected.jobId, descriptor.jobId);
    if (descriptor.origin !== expected.origin) throw reuseMismatch('origin', expected.origin, descriptor.origin);
    if (!Object.hasOwn(descriptor, 'listenerIncarnation') || descriptor.listenerIncarnation === undefined) {
        throw new JobHostAttachError('incarnation-missing', 'record');
    }
    if (typeof descriptor.listenerIncarnation !== 'string' || !UUID_V4_RE.test(descriptor.listenerIncarnation)) throw new JobHostAttachError('read', 'record');
    if (descriptor.listenerIncarnation !== expected.listenerIncarnation) {
        throw reuseMismatch('listenerIncarnation', expected.listenerIncarnation, descriptor.listenerIncarnation);
    }
    if (descriptor.fingerprint !== expected.binding.fingerprint) {
        throw reuseMismatch('fingerprint', expected.binding.fingerprint, descriptor.fingerprint);
    }
    checkAttachSeed(Object.hasOwn(descriptor, 'seeded') ? descriptor.seeded : null, requestedSeeded, 'record');
    const descriptorMode = Object.hasOwn(descriptor, 'publicationMode') ? descriptor.publicationMode : 'package-only';
    if (descriptorMode !== 'package-only' && descriptorMode !== 'record-and-package') {
        throw new JobHostAttachError('read', 'record');
    }
    const descriptorRecordReaderId = Object.hasOwn(descriptor, 'recordReaderId') ? descriptor.recordReaderId : null;
    if (descriptorRecordReaderId !== null && (typeof descriptorRecordReaderId !== 'string' || !descriptorRecordReaderId)) {
        throw new JobHostAttachError('read', 'record');
    }
    if (descriptorMode === 'package-only' && descriptorRecordReaderId !== null ||
        descriptorMode === 'record-and-package' && descriptorRecordReaderId === null) {
        throw new JobHostAttachError('read', 'record');
    }
    for (const field of ['readerId', 'bindingId', 'partsEnumeratorId', 'partsEnumeratorVersion'] as const) {
        const val = descriptor[field];
        if (!Object.hasOwn(descriptor, field) || val !== null && (typeof val !== 'string' || !val)) {
            throw new JobHostAttachError('read', 'record');
        }
        const compareVal = field === 'readerId' ? (val ?? descriptorRecordReaderId) : val;
        if (compareVal !== expected.binding[field]) {
            throw reuseMismatch(field, expected.binding[field], (compareVal ?? null) as string | null);
        }
    }
    if (descriptorMode !== identity.publicationMode ||
        descriptor.readerId !== identity.readerId ||
        descriptorRecordReaderId !== identity.recordReaderId) {
        throw reuseMismatch(
            'readerId',
            (descriptor.readerId ?? descriptorRecordReaderId ?? descriptorMode) as string | null,
            identity.readerId ?? identity.recordReaderId ?? identity.publicationMode,
        );
    }
    for (const field of ['apiSchema', 'actSchema'] as const) {
        const val = descriptor[field];
        if (typeof val !== 'string' || !val) {
            throw new JobHostAttachError('read', 'record');
        }
        if (val !== expected.binding[field]) {
            throw reuseMismatch(field, expected.binding[field], (val ?? null) as string | null);
        }
    }
    const descriptorPid = descriptor.pid;
    if (!running(descriptorPid)) throw new JobHostAttachError('probe', 'record');
    return {control, controlInfo, recordPath, recordInfo, recordBytes, descriptorPid};
}
