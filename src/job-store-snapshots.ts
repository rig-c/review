import type { Database } from 'bun:sqlite';
import { randomUUID } from 'node:crypto';
import type { JobSnapshotOwner, JobSnapshotTombstone } from './job-store-schema.ts';
import { JobError } from './job-validation.ts';

export function readSnapshotOwner(db: Database, jobId: string, publicationId: string): JobSnapshotOwner | null {
  return db.query<JobSnapshotOwner, [string, string]>(`SELECT publication_id AS publicationId,
    snapshot_hash AS snapshotHash, snapshot_root AS snapshotRoot, dev, ino
    FROM job_snapshot_owners WHERE job_id=? AND publication_id=?`).get(jobId, publicationId);
}

export function readSnapshotTombstone(db: Database, jobId: string, publicationId: string): JobSnapshotTombstone | null {
  return db.query<JobSnapshotTombstone, [string, string]>(`SELECT publication_id AS publicationId,
    snapshot_hash AS snapshotHash, reclaimed_at AS reclaimedAt, reason
    FROM job_snapshot_tombstones WHERE job_id=? AND publication_id=?`).get(jobId, publicationId);
}

export function insertSnapshotOwner(db: Database, jobId: string, snapshot: JobSnapshotOwner): void {
  const insert = db.query(`INSERT INTO job_snapshot_owners
    (job_id,publication_id,snapshot_hash,snapshot_root,dev,ino) VALUES(?,?,?,?,?,?)`)
    .run(jobId, snapshot.publicationId, snapshot.snapshotHash, snapshot.snapshotRoot, snapshot.dev, snapshot.ino);
  if (insert.changes !== 1) throw new JobError('JOB_STORAGE_FAILED');
}

export function isSnapshotReferenced(db: Database, snapshotRoot: string, except?: { jobId: string; publicationId: string }): boolean {
  try {
    if (except) {
      return db.query<{ present: number }, [string, string, string]>(`SELECT 1 AS present FROM jobs,
        json_each(jobs.document, '$.publications') AS publication
        WHERE json_extract(publication.value, '$.retained.snapshotRoot')=?
          AND NOT (jobs.job_id=? AND publication.key=?) LIMIT 1`)
        .get(snapshotRoot, except.jobId, except.publicationId) !== null;
    }
    return db.query<{ present: number }, [string]>(`SELECT 1 AS present FROM jobs,
      json_each(jobs.document, '$.publications') AS publication
      WHERE json_extract(publication.value, '$.retained.snapshotRoot')=? LIMIT 1`)
      .get(snapshotRoot) !== null;
  } catch {
    throw new JobError('JOB_STORAGE_FAILED', 'Stored job state is invalid');
  }
}

export function pinSnapshotRead(
  db: Database,
  jobId: string,
  publicationId: string,
  snapshotHash: string,
  snapshotRoot: string,
  isActive: () => boolean,
): string {
  if (readSnapshotTombstone(db, jobId, publicationId)) throw new JobError('JOB_SNAPSHOT_RECLAIMED');
  if (!isActive()) throw new JobError('JOB_CLOSED');
  const owner = readSnapshotOwner(db, jobId, publicationId);
  if (owner && (owner.snapshotHash !== snapshotHash || owner.snapshotRoot !== snapshotRoot)) {
    throw new JobError('JOB_SOURCE_MISMATCH');
  }
  const readId = randomUUID();
  const pin = db.query('INSERT INTO job_snapshot_reads(read_id,job_id,snapshot_root) VALUES(?,?,?)')
    .run(readId, jobId, snapshotRoot);
  if (pin.changes !== 1) throw new JobError('JOB_STORAGE_FAILED');
  return readId;
}

export function releaseSnapshotRead(db: Database, readId: string): void {
  const release = db.query('DELETE FROM job_snapshot_reads WHERE read_id=?').run(readId);
  if (!release.changes && db.query('SELECT 1 FROM job_snapshot_reads WHERE read_id=?').get(readId)) {
    throw new JobError('JOB_STORAGE_FAILED');
  }
}

export function reclaimJobSnapshot<Data>(
  db: Database,
  jobId: string,
  publicationId: string,
  snapshotHash: string,
  readCurrent: () => { active: boolean; data: Data },
  finalized: (data: Data) => boolean,
): JobSnapshotOwner | null {
  const current = readCurrent(), owner = readSnapshotOwner(db, jobId, publicationId);
  if (!owner) throw new JobError('JOB_SOURCE_UNRETAINABLE', 'Snapshot ownership is unavailable');
  if (owner.snapshotHash !== snapshotHash) throw new JobError('JOB_SOURCE_MISMATCH');
  const reading = db.query<{ present: number }, [string]>(
    'SELECT 1 AS present FROM job_snapshot_reads WHERE snapshot_root=? LIMIT 1').get(owner.snapshotRoot);
  if (current.active || finalized(current.data) || reading ||
      isSnapshotReferenced(db, owner.snapshotRoot, {jobId, publicationId})) return null;
  db.query(`INSERT OR IGNORE INTO job_snapshot_tombstones
    (job_id,publication_id,snapshot_hash,reclaimed_at,reason) VALUES(?,?,?,?,?)`)
    .run(jobId, publicationId, snapshotHash, new Date().toISOString(), 'closed');
  // A retry may reuse the same tombstone. Never authorize removal without one.
  if (readSnapshotTombstone(db, jobId, publicationId)?.snapshotHash !== snapshotHash) {
    throw new JobError('JOB_STORAGE_FAILED');
  }
  return owner;
}
