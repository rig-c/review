import { lstatSync, statSync, type Stats } from 'node:fs';
import { join, parse, sep } from 'node:path';
import { destinationDirectory, DestinationDirectoryError } from './destination-directory.ts';
import { canonicalStatePath, within } from './state-dir.ts';
import { jobHash } from './job-api.ts';
import { assertJobRoot, captureJobRoot, type JobRootIdentity } from './job-source.ts';
import type { JobData } from './job-session-types.ts';
import { JobError, JobStore, type StoredJob } from './job-store.ts';
import type { JobHostReuseExpectation } from './job-front-types.ts';
import { JobHostAttachError, reuseMismatch } from './job-front-attestation.ts';
import { assertPrivateStat, assertNoSqliteSidecars, sameFile } from './job-front-descriptor.ts';

// A trailing separator or /. forces lstat to follow the final link. Keep all parent
// components as written (including ..) so the filesystem still resolves them.
function directoryEntry(path: string): string {
    const root = parse(path).root.length;
    const separator = (c: string) => c === sep || c === '/';
    let end = path.length;
    while (end > root) {
        if (separator(path[end - 1])) end--;
        else if (path[end - 1] === '.' && separator(path[end - 2])) end--;
        else break;
    }
    return path.slice(0, end);
}

export function attachDirectories(rootInput: string, stateInput: string) {
    const root = captureJobRoot(directoryEntry(rootInput));
    const stateCandidate = canonicalStatePath(stateInput);
    if (within(root.path, stateCandidate)) {
        throw new JobError('JOB_SOURCE_UNRETAINABLE', 'Job state must be outside the designated work root');
    }
    if (within(stateCandidate, root.path)) {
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
        stateInfo = lstatSync(directoryEntry(stateInput));
        stateRealInfo = statSync(state);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new JobHostAttachError('missing', 'state');
        throw new JobHostAttachError('read', 'state');
    }
    if (stateInfo.isSymbolicLink() || !sameFile(stateInfo, stateRealInfo)) {
        throw new JobError('JOB_SOURCE_UNRETAINABLE', 'STATE_DIRECTORY_INVALID');
    }
    assertPrivateStat(stateInfo, true, 'state');
    return {root, state, stateInfo};
}

export function privateAttachEntry(path: string, directory: boolean, phase: 'state' | 'record'): Stats {
    let info: Stats;
    try { info = lstatSync(path); }
    catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new JobHostAttachError('missing', phase);
        throw new JobHostAttachError('read', phase);
    }
    assertPrivateStat(info, directory, phase);
    return info;
}

export function checkAttachSeed(recorded: unknown, requested: string | null, phase: 'state' | 'record') {
    if (recorded !== null && typeof recorded !== 'string') throw new JobHostAttachError('read', phase);
    if (recorded !== requested) throw reuseMismatch('seeded', recorded, requested);
}

/** Read the existing job without allocating a job or recovering a SQLite journal. */
export function inspectAttachStore(state: string, root: JobRootIdentity, expected: JobHostReuseExpectation,
    requestedSeeded: string | null) {
    const sqliteFile = join(state, 'jobs.sqlite');
    const sqliteInfo = privateAttachEntry(sqliteFile, false, 'state');
    assertNoSqliteSidecars(sqliteFile, 'state');

    const rootKey = jobHash(JSON.stringify([root.path, expected.binding.fingerprint]));
    let store: JobStore<JobData>;
    try {
        store = new JobStore<JobData>(state, { readonly: true });
    } catch {
        throw new JobHostAttachError('read', 'state');
    }
    try {
        let row: StoredJob<JobData>;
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
        checkAttachSeed(Object.hasOwn(data, 'seededIdentity') ? data.seededIdentity : null, requestedSeeded, 'state');
        if (data.root.path !== expected.binding.root) throw reuseMismatch('root', expected.binding.root, data.root.path);
        if (data.fingerprint !== expected.binding.fingerprint) throw reuseMismatch('fingerprint', expected.binding.fingerprint, data.fingerprint);
        if (data.reviewer.id !== expected.binding.reviewer.id) throw reuseMismatch('reviewer.id', expected.binding.reviewer.id, data.reviewer.id);
        if (data.reviewer.role !== expected.binding.reviewer.role) throw reuseMismatch('reviewer.role', expected.binding.reviewer.role, data.reviewer.role);
        if (data.apiSchema !== expected.binding.apiSchema) {
            throw reuseMismatch('apiSchema', expected.binding.apiSchema, data.apiSchema);
        }
        if (data.actSchema !== expected.binding.actSchema) {
            throw reuseMismatch('actSchema', expected.binding.actSchema, data.actSchema);
        }
        if (!sameFile(data.root, root)) {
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
        return {sqliteFile, sqliteInfo, uiCapability: data.uiCapability, inspectedRevision: row.revision};
    } finally {
        store.close();
    }
}
