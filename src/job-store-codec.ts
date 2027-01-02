import { validatePngCrop, type PngCrop } from './comment-crops.ts';
import type { JobEvent } from './job-contract.ts';
import { assertSerializableJobValue, assertUnpackedJobCrops, packJobCropReferences } from './job-store-crop-codec.ts';
import type { JobRow } from './job-store-schema.ts';
import { JobError, validEventCursor } from './job-validation.ts';
import { record } from './value-checks.ts';

export interface StoredJob<Data> {
  readonly jobId: string;
  readonly rootKey: string;
  readonly revision: number;
  readonly active: boolean;
  readonly data: Data;
  readonly closure?: JobClosure;
}

export interface JobClosure {
  readonly generation: number;
  readonly event: JobEvent;
  readonly replayKey: string;
  readonly replay: { readonly digest: string; readonly value: unknown };
}

const maximumDocumentBytes = 16 * 1024 * 1024;
export const storageFailure = (): never => { throw new JobError('JOB_STORAGE_FAILED'); };

/** Private representation only. Public act bytes are reconstructed without changing key order. */
export function jobCropReferences(value: unknown, save?: (sha256: string, bytes: Buffer) => void): string {
  return packJobCropReferences(value, owner => {
    const crop = owner as PngCrop;
    if (crop.path !== `comment-crops/${crop.sha256}.png`) return;
    if (save) save(crop.sha256, validatePngCrop(crop));
    return crop.sha256;
  }, save ? storageFailure : undefined);
}

export function encodeJobDocument(value: unknown, unpackedDocument = false): string {
  try {
    let root = true;
    const text = JSON.stringify(value, function(this: object, key, item: unknown) {
      assertSerializableJobValue(this, key, item, storageFailure);
      if (root && unpackedDocument) assertUnpackedJobCrops(item, storageFailure);
      root = false;
      return item;
    });
    if (text === undefined || Buffer.byteLength(text) > maximumDocumentBytes) {
      throw new JobError('JOB_STORAGE_FAILED');
    }
    return text;
  } catch {
    throw new JobError('JOB_STORAGE_FAILED', 'Job state could not be serialized within its bound');
  }
}

function finiteValue(_key: string, value: unknown): unknown {
  if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('Invalid stored number');
  return value;
}

export function decodeJobRow<Data>(row: JobRow): StoredJob<Data> {
  try {
    if (typeof row.job_id !== 'string' || !row.job_id ||
        typeof row.root_key !== 'string' || !row.root_key ||
        typeof row.document !== 'string' || Buffer.byteLength(row.document) > maximumDocumentBytes ||
        (row.closure != null && (typeof row.closure !== 'string' || Buffer.byteLength(row.closure) > maximumDocumentBytes)) ||
        !Number.isSafeInteger(row.revision) ||
        row.revision < 0 || ![0, 1].includes(row.active)) throw new Error('Invalid row');
    const closure: JobClosure | undefined = row.closure == null ? undefined : JSON.parse(row.closure, finiteValue);
    if (closure !== undefined) {
      const closureRecord = record(closure);
      const generation = closureRecord?.generation;
      const event = record(closureRecord?.event);
      const replay = record(closureRecord?.replay);
      const value = record(replay?.value);
      if (row.active || !closureRecord || typeof generation !== 'number' ||
          !Number.isSafeInteger(generation) || generation < 1 || !event ||
          event.type !== 'closed' || event.jobId !== row.job_id ||
          event.generation !== generation || !validEventCursor(event.cursor) ||
          typeof event.reason !== 'string' || typeof closureRecord.replayKey !== 'string' || !closureRecord.replayKey ||
          !replay || typeof replay.digest !== 'string' || value?.status !== 'closed' || value.cursor !== event.cursor)
        throw new Error('Invalid closure');
    }
    return {
      jobId: row.job_id,
      rootKey: row.root_key,
      revision: row.revision,
      active: row.active === 1,
      data: JSON.parse(row.document, finiteValue) as Data,
      ...(closure ? {closure} : {}),
    };
  } catch {
    throw new JobError('JOB_STORAGE_FAILED', 'Stored job state is invalid');
  }
}
