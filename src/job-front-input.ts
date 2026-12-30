import type { ValidatedJobSeed } from './job-seeded.ts';
import { JobError } from './job-store.ts';
import type { JobHostOptions } from './job-front-types.ts';

export function isPlainObject(value: unknown): value is Record<string, unknown> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
}

export function exactKeys(value: unknown, allowed: readonly string[]): Record<string, unknown> {
    if (!isPlainObject(value)) throw new JobError('JOB_REQUEST_INVALID');
    const keys = Reflect.ownKeys(value);
    if (keys.length !== allowed.length || keys.some(key => typeof key !== 'string' || !allowed.includes(key))) {
        throw new JobError('JOB_REQUEST_INVALID');
    }
    return ownData(value);
}

function ownData(value: unknown): Record<string, unknown> {
    if (!isPlainObject(value)) throw new JobError('JOB_REQUEST_INVALID');
    const copy: Record<string, unknown> = {};
    for (const key of Reflect.ownKeys(value)) {
        const descriptor = Object.getOwnPropertyDescriptor(value, key)!;
        if (typeof key !== 'string' || !('value' in descriptor)) throw new JobError('JOB_REQUEST_INVALID');
        Object.defineProperty(copy, key, {value: descriptor.value, enumerable: true, configurable: true, writable: true});
    }
    return copy;
}

export function parseSeededOptions(raw: unknown): ValidatedJobSeed | undefined {
    if (raw === undefined) return undefined;
    const {seed, at} = exactKeys(raw, ['seed', 'at']);
    if (typeof seed !== 'string' || !/^[A-Za-z0-9._-]{1,128}(?![\s\S])/.test(seed) ||
        typeof at !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|\+00:00)(?![\s\S])/.test(at)) {
        throw new JobError('JOB_REQUEST_INVALID');
    }
    const epoch = Date.parse(at);
    if (!Number.isFinite(epoch) || new Date(epoch).toISOString().slice(0, 19) !== at.slice(0, 19)) {
        throw new JobError('JOB_REQUEST_INVALID');
    }
    return Object.freeze({seed, at, epoch});
}

export function snapshotHostOptions(options: JobHostOptions): JobHostOptions {
    const copy = ownData(options);
    if (copy.reuseOnly !== undefined && Object.keys(copy).some(key => ![
        'root', 'stateDir', 'fingerprint', 'reviewer', 'publicationMode', 'readPublished', 'readerId',
        'readRecordPublished', 'recordReaderId', 'installWriterBinding',
        'bindingId', 'partsEnumerator', 'partsEnumeratorId', 'port', 'reuseOnly', 'afterSnapshot', 'afterDirectorySync', 'onRefusal', 'seeded',
    ].includes(key))) throw new JobError('JOB_REQUEST_INVALID');
    if (copy.partsEnumerator !== undefined) copy.partsEnumerator = {...exactKeys(copy.partsEnumerator, ['version', 'enumerate'])};
    if (copy.reviewer !== undefined) copyReviewer();
    function copyReviewer() {
        const data = ownData(copy.reviewer);
        Object.defineProperty(copy, 'reviewer', {value: {...data}, enumerable: true, configurable: true});
    }
    return copy as unknown as JobHostOptions;
}

export function reuseOnlyDescriptor(value: object): PropertyDescriptor | undefined {
    for (let current: object | null = value; current; current = Object.getPrototypeOf(current)) {
        const descriptor = Object.getOwnPropertyDescriptor(current, 'reuseOnly');
        if (descriptor) return descriptor;
    }
    return undefined;
}
