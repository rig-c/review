import type { JobReviewerBinding } from './job-contract.ts';
import { createJobHostPorts, jobPartsEnumeratorVersion } from './job-api.ts';
import { JobSession } from './job-session.ts';
import { seededIdentity } from './job-seeded.ts';
import { assertJobRoot } from './job-source.ts';
import { JobError } from './job-store.ts';
import { lstatSync } from 'node:fs';
import { readOpenStatus } from './open.ts';
import { WORKSPACE_BODY_LIMIT } from './open-workspace-contract.ts';
import type {
  JobHostReuseExpectation, JobHostAttachField, JobHostOptions, JobOwnerHost,
} from './job-front-types.ts';
import {
  JobHostAttachError, reuseMismatch, parseLoopbackOrigin, freezeExpectation,
  buildAttachment, compareAttachment, parseReuseOnlyExpectation,
} from './job-front-attestation.ts';
import { isPlainObject, exactKeys } from './job-front-input.ts';
import { jobHostIdentity } from './job-front-identity.ts';
import {
  type ObservedFiles, observedFields, fileIdentity, sameFile, observeFiles, readDescriptor,
  assertNoSqliteSidecars,
} from './job-front-descriptor.ts';
import { attachDirectories, inspectAttachStore } from './job-front-attach-state.ts';
import { inspectAttachRecord } from './job-front-attach-record.ts';

export async function attachJobHost(options: JobHostOptions): Promise<JobOwnerHost> {
    // Step 1 (phase: 'input'): Validate reuseOnly and top-level options before any filesystem or store work.
    const expected = parseReuseOnlyExpectation(options.reuseOnly);
    const rootInput = options.root;
    const stateInput = options.stateDir;
    const fingerprint = options.fingerprint;
    if (typeof rootInput !== 'string' || !rootInput || rootInput.includes('\0') ||
        typeof stateInput !== 'string' || !stateInput || stateInput.includes('\0') ||
        typeof fingerprint !== 'string' || !fingerprint) {
        throw new JobError('JOB_REQUEST_INVALID');
    }
    if (!options.reviewer || typeof options.reviewer !== 'object' ||
        typeof options.reviewer.id !== 'string' || !options.reviewer.id ||
        !['owner', 'delegate'].includes(options.reviewer.role)) {
        throw new JobError('JOB_AUTHORITY_REFUSED');
    }
    const reviewerData = exactKeys(options.reviewer, ['id', 'role']);
    const reviewer: JobReviewerBinding = {id: reviewerData.id as string, role: reviewerData.role as JobReviewerBinding['role']};
    const port = options.port;
    if (port !== undefined && (!Number.isSafeInteger(port) || port < 0 || port > 65535)) {
        throw new JobError('JOB_REQUEST_INVALID');
    }
    const identity = jobHostIdentity(options);
    const requestedSeeded = seededIdentity(identity.seeded);
    if (options.partsEnumerator) jobPartsEnumeratorVersion(options.partsEnumerator.version);
    const sanitizedStartup: JobHostOptions = {
        root: rootInput,
        stateDir: stateInput,
        fingerprint,
        reviewer,
        ...(port !== undefined ? { port } : {}),
        ...(options.publicationMode !== undefined ? { publicationMode: options.publicationMode } : {}),
        ...(options.readPublished ? { readPublished: options.readPublished, readerId: identity.readerId! } : {}),
        ...(options.readRecordPublished ? {
            readRecordPublished: options.readRecordPublished,
            recordReaderId: identity.recordReaderId!,
            ...(options.readerId !== undefined && !options.readPublished ? { readerId: options.readerId } : {}),
        } : {}),
        ...(options.installWriterBinding ? { installWriterBinding: options.installWriterBinding, bindingId: identity.bindingId! } : {}),
        ...(options.partsEnumerator ? { partsEnumerator: {...options.partsEnumerator}, partsEnumeratorId: identity.partsEnumeratorId! } : {}),
        ...(options.afterSnapshot ? { afterSnapshot: options.afterSnapshot } : {}),
        ...(options.afterDirectorySync ? { afterDirectorySync: options.afterDirectorySync } : {}),
    };

    // Step 2 (phase: 'input' / 'state'): Canonical path resolution, disjointness, and options vs expected comparison.
    const {root, state, stateInfo} = attachDirectories(rootInput, stateInput);
    if (root.path !== expected.binding.root) throw reuseMismatch('root', expected.binding.root, root.path);
    if (state !== expected.binding.stateDir) throw reuseMismatch('stateDir', expected.binding.stateDir, state);
    if (fingerprint !== expected.binding.fingerprint) throw reuseMismatch('fingerprint', expected.binding.fingerprint, fingerprint);
    if (reviewer.id !== expected.binding.reviewer.id) throw reuseMismatch('reviewer.id', expected.binding.reviewer.id, reviewer.id);
    if (reviewer.role !== expected.binding.reviewer.role) throw reuseMismatch('reviewer.role', expected.binding.reviewer.role, reviewer.role);
    const requestedBindingReaderId = identity.readerId ?? identity.recordReaderId;
    if (requestedBindingReaderId !== expected.binding.readerId) {
        throw reuseMismatch('readerId', expected.binding.readerId, requestedBindingReaderId);
    }
    if (identity.bindingId !== expected.binding.bindingId) throw reuseMismatch('bindingId', expected.binding.bindingId, identity.bindingId);
    if (identity.partsEnumeratorId !== expected.binding.partsEnumeratorId) {
        throw reuseMismatch('partsEnumeratorId', expected.binding.partsEnumeratorId, identity.partsEnumeratorId);
    }
    if (identity.partsEnumeratorVersion !== expected.binding.partsEnumeratorVersion) {
        throw reuseMismatch('partsEnumeratorVersion', expected.binding.partsEnumeratorVersion, identity.partsEnumeratorVersion);
    }
    const expectedPort = parseLoopbackOrigin(expected.origin).port;
    if (port !== undefined && String(port) !== expectedPort) {
        throw reuseMismatch('port', expectedPort, String(port));
    }

    // Step 3 (phase: 'state'): Read-only SQLite inspection without WAL/SHM/journal side effects.
    const {sqliteFile, sqliteInfo, uiCapability, inspectedRevision} = inspectAttachStore(state, root, expected, requestedSeeded);

    // Step 4 (phase: 'record'): Verify job-ui/<jobId>.json metadata, fields, and PID liveness.
    const {control, controlInfo, recordPath, recordInfo, recordBytes, descriptorPid} =
        inspectAttachRecord(expected, identity, requestedSeeded);

    // Stage the exact job on its own readonly handle BEFORE the single final probe.
    let session: JobSession;
    try {session = JobSession.openReadOnly(sanitizedStartup, expected.jobId, identity.seeded);}
    catch (error) {
        if (error instanceof JobError && error.code === 'JOB_CLOSED') throw new JobHostAttachError('closed', 'adoption');
        throw new JobHostAttachError('race', 'adoption');
    }
    try {
        const observed: ObservedFiles = {root: fileIdentity(root), stateDir: fileIdentity(stateInfo),
            store: fileIdentity(sqliteInfo), record: fileIdentity(recordInfo)};
        try {
            assertJobRoot(root);
            const current = observeFiles(expected);
            for (const field of observedFields) if (!sameFile(current[field], observed[field])) throw new JobHostAttachError('race', 'adoption');
            if (!sameFile(lstatSync(control), controlInfo) || readDescriptor(recordPath).bytes !== recordBytes) throw new JobHostAttachError('race', 'adoption');
            assertNoSqliteSidecars(sqliteFile, 'adoption');
            session.inspectAttach(() => {
                const live = session.attestation();
                if (live.revision !== inspectedRevision || session.hostCredentials().ui !== uiCapability) throw new JobHostAttachError('race', 'adoption');
                compareAttachment(expected, buildAttachment(session, expected.origin, expected.listenerIncarnation, identity));
            });
        } catch (error) {
            if (error instanceof JobHostAttachError) throw error;
            throw new JobHostAttachError('race', 'adoption');
        }
        const body = JSON.stringify({expected, observed});
        if (Buffer.byteLength(body) > WORKSPACE_BODY_LIMIT) throw new JobError('JOB_BODY_LIMIT');
        const start = performance.now();
        let response: Response, remote: unknown;
        try {
            response = await fetch(expected.origin + `/jobs/${expected.jobId}/host`, {
                method: 'POST', headers: {'Content-Type': 'application/json', Origin: new URL(expected.origin).origin,
                    'X-Review-Capability': uiCapability}, body, redirect: 'error', signal: AbortSignal.timeout(1500),
            });
            const remaining = 1500 - (performance.now() - start);
            if (remaining <= 0) {void response.body?.cancel(); throw new Error('deadline');}
            // A successful attestation is exactly the host's HTTP 200 JSON envelope.
            if (response.ok && (response.status !== 200 ||
                !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(response.headers.get('content-type') ?? ''))) {
                void response.body?.cancel();
                throw new Error('invalid host response');
            }
            remote = await readOpenStatus(response, remaining);
        } catch {throw new JobHostAttachError('probe', 'probe');}
        if (!response.ok) {
            const refusal = validatedHostRefusal(remote, response.status);
            if (refusal) throw refusal;
            throw new JobHostAttachError('probe', 'probe');
        }
        if (!isPlainObject(remote)) throw new JobHostAttachError('read', 'probe');
        let actual: JobHostReuseExpectation;
        try {
            const success = exactKeys(remote, ['ok', 'attachment', 'pid']);
            if (success.ok !== true || success.pid !== descriptorPid) throw new JobHostAttachError('read', 'probe');
            if (isPlainObject(success.attachment) && !Object.hasOwn(success.attachment, 'listenerIncarnation')) {
                throw new JobHostAttachError('incarnation-missing', 'probe');
            }
            actual = parseReuseOnlyExpectation({expected: success.attachment}, false);
        } catch (error) {
            if (error instanceof JobHostAttachError) throw error;
            throw new JobHostAttachError('read', 'probe');
        }
        compareAttachment(expected, actual);
        // No filesystem work or new session adoption follows accepted validation.
        return {session, ports: createJobHostPorts(session, new URL(expected.origin).origin), origin: expected.origin,
            ownerUrl: expected.origin + `/jobs/${expected.jobId}/#cap=${uiCapability}`, reused: true,
            attachment: freezeExpectation(actual), stop: () => session.dispose()};
    } catch (error) {session.dispose(); throw error;}
}

function validatedHostRefusal(raw: unknown, status: number): Error | null {
    try {
        const value = exactKeys(raw, ['ok', 'error']); if (value.ok !== false) return null;
        if (!isPlainObject(value.error)) return null;
        if (value.error.code === 'JOB_HOST_ATTACH_REFUSED') {
            const item = exactKeys(value.error, ['code', 'reason', 'phase']);
            if (!['missing', 'closed', 'incarnation-missing', 'replaced', 'read', 'probe', 'stopped', 'race'].includes(item.reason as string) ||
                !['input', 'state', 'record', 'probe', 'adoption', 'acceptance'].includes(item.phase as string) ||
                status !== (item.reason === 'stopped' ? 503 : 409)) return null;
            return new JobHostAttachError(item.reason as JobHostAttachError['reason'], item.phase as JobHostAttachError['phase']);
        }
        if (value.error.code === 'JOB_HOST_REUSE_MISMATCH' && status === 409) {
            const item = exactKeys(value.error, ['code', 'field', 'expected', 'actual']);
            if (!['jobId', 'origin', 'listenerIncarnation', 'root', 'stateDir', 'fingerprint', 'reviewer.id', 'reviewer.role',
                'readerId', 'bindingId', 'partsEnumeratorId', 'partsEnumeratorVersion', 'apiSchema', 'actSchema', 'port', 'seeded'].includes(item.field as string) ||
                [item.expected, item.actual].some(v => v !== null && typeof v !== 'string')) return null;
            return reuseMismatch(item.field as JobHostAttachField, item.expected as string | null, item.actual as string | null);
        }
    } catch { /* A malformed failure is a transport refusal, never trusted host evidence. */ }
    return null;
}
