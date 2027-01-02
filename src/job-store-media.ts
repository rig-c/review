import type { Database } from 'bun:sqlite';
import { createHash } from 'node:crypto';
import { jobCropReferences, storageFailure } from './job-store-codec.ts';
import { restoreJobCropReferences } from './job-store-crop-codec.ts';
import type { JobStoredStill } from './job-store-schema.ts';
import { JobError } from './job-validation.ts';

export function readJobCrop(db: Database, sha256: string): Buffer {
  try {
    const row = db.query<{png: Uint8Array}, [string]>('SELECT png FROM job_comment_crops WHERE sha256=?').get(sha256);
    if (row?.png instanceof Uint8Array && createHash('sha256').update(row.png).digest('hex') === sha256) {
      return Buffer.from(row.png);
    }
  } catch { throw new JobError('JOB_STORAGE_FAILED'); }
  throw new JobError('JOB_STORAGE_FAILED');
}

export function saveJobCrops(db: Database, value: unknown): string {
  db.exec('CREATE TABLE IF NOT EXISTS job_comment_crops (sha256 TEXT PRIMARY KEY, png BLOB NOT NULL)');
  const saved = new Set<string>();
  return jobCropReferences(value, (sha256, bytes) => {
    if (saved.has(sha256)) return;
    saved.add(sha256);
    db.query('INSERT OR IGNORE INTO job_comment_crops(sha256,png) VALUES(?,?)').run(sha256, bytes);
    if (!readJobCrop(db, sha256).equals(bytes)) throw new JobError('JOB_STORAGE_FAILED');
  });
}

export function restoreJobCrops<T>(db: Database, value: T): T {
  return restoreJobCropReferences(value, sha256 => readJobCrop(db, sha256), storageFailure);
}

export function insertJobStill(db: Database, jobId: string, still: JobStoredStill): void {
  const insert = db.query(`INSERT INTO job_act_stills
    (job_id,act_id,page_id,submission_id,sha256,binding,png,act_bytes) VALUES(?,?,?,?,?,?,?,?)`)
    .run(jobId, still.actId, still.pageId, still.submissionId, still.sha256, still.binding, still.png,
      Buffer.from(saveJobCrops(db, JSON.parse(Buffer.from(still.actBytes).toString()))));
  if (insert.changes !== 1) throw new JobError('JOB_STORAGE_FAILED');
}

export function readJobStill(db: Database, jobId: string, actId: string): Pick<JobStoredStill, 'sha256' | 'png' | 'actBytes'> | null {
  const stored = db.query<{sha256: string; png: Uint8Array; actBytes: Uint8Array}, [string, string]>(
    'SELECT sha256,png,act_bytes AS actBytes FROM job_act_stills WHERE job_id=? AND act_id=?',
  ).get(jobId, actId);
  if (!stored) return null;
  if (typeof stored.sha256 !== 'string' || !stored.sha256 ||
      !(stored.png instanceof Uint8Array) || !(stored.actBytes instanceof Uint8Array)) {
    throw new JobError('JOB_STILL_CAPTURE_FAILED');
  }
  let parsed: unknown;
  try { parsed = JSON.parse(Buffer.from(stored.actBytes).toString()); }
  catch { throw new JobError('JOB_STILL_CAPTURE_FAILED'); }
  if (!Buffer.from(JSON.stringify(parsed)).equals(Buffer.from(stored.actBytes))) throw new JobError('JOB_STILL_CAPTURE_FAILED');
  return {...stored, actBytes: Buffer.from(JSON.stringify(restoreJobCrops(db, parsed)))};
}
