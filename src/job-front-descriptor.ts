import { JobError } from './job-store.ts';
import { join } from 'node:path';
import { constants, openSync, closeSync, readSync, fstatSync, lstatSync, type Stats } from 'node:fs';
import { WORKSPACE_BODY_LIMIT } from './open-workspace-contract.ts';
import type { JobHostReuseExpectation } from './job-front-types.ts';
import { JobHostAttachError } from './job-front-attestation.ts';
import { isPlainObject, exactKeys } from './job-front-input.ts';

type ObservedFileIdentity = {readonly dev: number; readonly ino: number};
export type ObservedFiles = {readonly root: ObservedFileIdentity; readonly stateDir: ObservedFileIdentity;
    readonly store: ObservedFileIdentity; readonly record: ObservedFileIdentity};
export const observedFields = ['root', 'stateDir', 'store', 'record'] as const;
export function fileIdentity(info: ObservedFileIdentity): ObservedFileIdentity { return {dev: info.dev, ino: info.ino}; }
export function sameFile(a: ObservedFileIdentity, b: ObservedFileIdentity): boolean {return a.dev === b.dev && a.ino === b.ino;}
export function observeFiles(expected: JobHostReuseExpectation): ObservedFiles {
    const paths = {root: expected.binding.root, stateDir: expected.binding.stateDir,
        store: join(expected.binding.stateDir, 'jobs.sqlite'),
        record: join(expected.binding.stateDir, 'job-ui', expected.jobId + '.json')};
    const values = {} as Record<typeof observedFields[number], ObservedFileIdentity>;
    for (const key of observedFields) {
        const info = lstatSync(paths[key]);
        if (key === 'root') {if (!info.isDirectory()) throw new JobHostAttachError('replaced', 'acceptance');}
        else assertPrivateStat(info, key === 'stateDir', 'acceptance');
        values[key] = fileIdentity(info);
    }
    return values;
}
export function parseObserved(raw: unknown): ObservedFiles {
    const input = exactKeys(raw, observedFields), output = {} as Record<typeof observedFields[number], ObservedFileIdentity>;
    for (const key of observedFields) {
        const item = exactKeys(input[key], ['dev', 'ino']);
        if (!Number.isSafeInteger(item.dev) || (item.dev as number) < 0 ||
            !Number.isSafeInteger(item.ino) || (item.ino as number) < 0) throw new JobError('JOB_REQUEST_INVALID');
        output[key] = {dev: item.dev as number, ino: item.ino as number};
    }
    return output;
}

export function readDescriptor(path: string): {value: Record<string, unknown>; bytes: string; info: Stats} {
    const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
        const before = fstatSync(fd); assertPrivateStat(before, false, 'record');
        if (!before.size || before.size > WORKSPACE_BODY_LIMIT) throw new JobHostAttachError('read', 'record');
        const buffer = Buffer.alloc(before.size + 1);
        let length = 0;
        while (length < buffer.length) {const count = readSync(fd, buffer, length, buffer.length - length, length); if (!count) break; length += count;}
        const after = fstatSync(fd);
        if (length !== before.size || before.size !== after.size || before.mtimeMs !== after.mtimeMs) throw new JobHostAttachError('read', 'record');
        const bytes = new TextDecoder('utf-8', {fatal: true}).decode(buffer.subarray(0, length)), value: unknown = JSON.parse(bytes);
        if (!isPlainObject(value)) throw new JobHostAttachError('read', 'record');
        return {value, bytes, info: before};
    } finally {closeSync(fd);}
}

export function assertPrivateStat(info: Stats, directory: boolean, phase: 'state' | 'record' | 'adoption' | 'acceptance'): void {
    if (info.isSymbolicLink() || !(directory ? info.isDirectory() : info.isFile()) ||
        (info.mode & 0o077) !== 0 || (!directory && info.nlink !== 1) ||
        (typeof process.getuid === 'function' && info.uid !== process.getuid())) {
        throw new JobHostAttachError('read', phase);
    }
}

export function assertNoSqliteSidecars(sqliteFile: string, phase: 'state' | 'adoption'): void {
    for (const suffix of ['-journal', '-wal', '-shm']) {
        try {
            lstatSync(sqliteFile + suffix);
            throw new JobHostAttachError('read', phase);
        } catch (error) {
            if (error instanceof JobHostAttachError) throw error;
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
                throw new JobHostAttachError('read', phase);
            }
        }
    }
}
