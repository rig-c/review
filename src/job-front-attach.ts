import type { JobReviewerBinding } from './job-contract.ts';
import { createJobHostPorts, jobHash, jobPartsEnumeratorVersion } from './job-api.ts';
import { JobSession } from './job-session.ts';
import { seededIdentity } from './job-seeded.ts';
import { assertJobRoot, captureJobRoot, type JobRootIdentity } from './job-source.ts';
import { JobError, JobStore } from './job-store.ts';
import { destinationDirectory, DestinationDirectoryError } from './destination-directory.ts';
import { isAbsolute, join, relative, sep } from 'node:path';
import { lstatSync, statSync, type Stats } from 'node:fs';
import { readOpenStatus, running } from './open.ts';
import { WORKSPACE_BODY_LIMIT } from './open-workspace-contract.ts';
import { canonicalStatePath } from './state-dir.ts';
import type {
  JobHostReuseExpectation, JobHostAttachField, JobHostOptions, JobOwnerHost,
} from './job-front-types.ts';
import {
  JobHostAttachError, reuseMismatch, UUID_V4_RE, parseLoopbackOrigin, freezeExpectation,
  buildAttachment, compareAttachment, parseReuseOnlyExpectation,
} from './job-front-attestation.ts';
import { isPlainObject, exactKeys } from './job-front-input.ts';
import { jobHostIdentity } from './job-front-identity.ts';
import {
  type ObservedFiles, observedFields, fileIdentity, sameFile, observeFiles, readDescriptor,
  assertPrivateStat, assertNoSqliteSidecars,
} from './job-front-descriptor.ts';

function withinPath(root: string, target: string): boolean {
    const rel = relative(root, target);
    return !rel || rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel);
}

interface StoredAttachJobData {
    seededIdentity?: string;
    apiSchema: string;
    actSchema: string;
    root: JobRootIdentity;
    fingerprint: string;
    reviewer: JobReviewerBinding;
    agentCapability: string;
    uiCapability: string;
    fetchCapability: string | null;
}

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
    const root = captureJobRoot(rootInput);
    const stateCandidate = canonicalStatePath(stateInput);
    if (withinPath(root.path, stateCandidate)) {
        throw new JobError('JOB_SOURCE_UNRETAINABLE', 'Job state must be outside the designated work root');
    }
    if (withinPath(stateCandidate, root.path)) {
        throw new JobError('JOB_SOURCE_UNRETAINABLE', 'The designated work root must be outside job state');
    }
    let state: string;
    try {
        state = destinationDirectory(stateInput, 'STATE_DIRECTORY_INVALID', false);
    } catch (error) {
        if (error instanceof DestinationDirectoryError) {
            const causeCode = (error.cause as NodeJS.ErrnoException | undefined)?.code;
            if (causeCode === 'ENOENT') throw new JobHostAttachError('missing', 'state');
            throw new JobError('JOB_SOURCE_UNRETAINABLE', error.message);
        }
        throw error;
    }
    let stateInfo: Stats;
    let stateRealInfo: Stats;
    try {
        stateInfo = lstatSync(stateInput);
        stateRealInfo = statSync(state);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new JobHostAttachError('missing', 'state');
        throw new JobHostAttachError('read', 'state');
    }
    if (stateInfo.isSymbolicLink() || stateInfo.dev !== stateRealInfo.dev || stateInfo.ino !== stateRealInfo.ino) {
        throw new JobError('JOB_SOURCE_UNRETAINABLE', 'STATE_DIRECTORY_INVALID');
    }
    assertPrivateStat(stateInfo, true, 'state');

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
    const sqliteFile = join(state, 'jobs.sqlite');
    let sqliteInfo: Stats;
    try {
        sqliteInfo = lstatSync(sqliteFile);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new JobHostAttachError('missing', 'state');
        throw new JobHostAttachError('read', 'state');
    }
    assertPrivateStat(sqliteInfo, false, 'state');
    assertNoSqliteSidecars(sqliteFile, 'state');

    const rootKey = jobHash(JSON.stringify([root.path, expected.binding.fingerprint]));
    let store: JobStore<StoredAttachJobData>;
    try {
        store = new JobStore<StoredAttachJobData>(state, { readonly: true });
    } catch {
        throw new JobHostAttachError('read', 'state');
    }
    let uiCapability: string, inspectedRevision: number;
    try {
        let row: ReturnType<JobStore<StoredAttachJobData>['get']>;
        try {
            row = store.inspect(() => store.get(expected.jobId));
        } catch (error) {
            if (error instanceof JobError && error.code === 'JOB_UNKNOWN') {
                throw new JobHostAttachError('missing', 'state');
            }
            throw new JobHostAttachError('read', 'state');
        }
        const data = row.data;
        if (!data || typeof data !== 'object' || !data.root || typeof data.root.path !== 'string' ||
            typeof data.fingerprint !== 'string' || typeof data.apiSchema !== 'string' || typeof data.actSchema !== 'string' || !data.reviewer ||
            typeof data.reviewer.id !== 'string' || typeof data.reviewer.role !== 'string') {
            throw new JobHostAttachError('read', 'state');
        }
        if ((data.seededIdentity ?? null) !== requestedSeeded) {
            throw reuseMismatch('seeded', data.seededIdentity ?? null, requestedSeeded);
        }
        if (data.root.path !== expected.binding.root) throw reuseMismatch('root', expected.binding.root, data.root.path);
        if (data.fingerprint !== expected.binding.fingerprint) throw reuseMismatch('fingerprint', expected.binding.fingerprint, data.fingerprint);
        if (data.reviewer.id !== expected.binding.reviewer.id) throw reuseMismatch('reviewer.id', expected.binding.reviewer.id, data.reviewer.id);
        if (data.reviewer.role !== expected.binding.reviewer.role) throw reuseMismatch('reviewer.role', expected.binding.reviewer.role, data.reviewer.role);
        if (data.apiSchema !== expected.binding.apiSchema) {
            throw reuseMismatch('apiSchema', expected.binding.apiSchema, typeof data.apiSchema === 'string' ? data.apiSchema : null);
        }
        if (data.actSchema !== expected.binding.actSchema) {
            throw reuseMismatch('actSchema', expected.binding.actSchema, typeof data.actSchema === 'string' ? data.actSchema : null);
        }
        if (data.root.dev !== root.dev || data.root.ino !== root.ino) {
            throw new JobHostAttachError('replaced', 'state');
        }
        try { assertJobRoot(data.root); }
        catch { throw new JobHostAttachError('replaced', 'state'); }
        if (!row.active) throw new JobHostAttachError('closed', 'state');
        if (row.rootKey !== rootKey ||
            typeof data.uiCapability !== 'string' || !/^[a-f0-9]{64}$/.test(data.uiCapability) ||
            typeof data.agentCapability !== 'string' || !/^[a-f0-9]{64}$/.test(data.agentCapability)) {
            throw new JobHostAttachError('read', 'state');
        }
        uiCapability = data.uiCapability; inspectedRevision = row.revision;
    } finally {
        store.close();
    }

    // Step 4 (phase: 'record'): Verify job-ui/<jobId>.json metadata, fields, and PID liveness.
    const control = join(state, 'job-ui');
    let controlInfo: Stats;
    try {
        controlInfo = lstatSync(control);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new JobHostAttachError('missing', 'record');
        throw new JobHostAttachError('read', 'record');
    }
    assertPrivateStat(controlInfo, true, 'record');
    const recordPath = join(control, expected.jobId + '.json');
    let recordInfo: Stats;
    try {
        recordInfo = lstatSync(recordPath);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new JobHostAttachError('missing', 'record');
        throw new JobHostAttachError('read', 'record');
    }
    assertPrivateStat(recordInfo, false, 'record');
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
    let descriptorOrigin: ReturnType<typeof parseLoopbackOrigin>;
    try { descriptorOrigin = parseLoopbackOrigin(descriptor.origin); }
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
    if ((descriptor.seeded ?? null) !== requestedSeeded) {
        throw reuseMismatch('seeded', typeof descriptor.seeded === 'string' ? descriptor.seeded : null, requestedSeeded);
    }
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
    if (port !== undefined && descriptorOrigin.port !== String(port)) {
        throw reuseMismatch('port', expectedPort, descriptorOrigin.port);
    }
    const descriptorPid = descriptor.pid;
    if (!running(descriptorPid)) throw new JobHostAttachError('probe', 'record');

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
