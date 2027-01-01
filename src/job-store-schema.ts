import type { Database } from 'bun:sqlite';

export interface JobSnapshotOwner {
  readonly publicationId: string;
  readonly snapshotHash: string;
  readonly snapshotRoot: string;
  readonly dev: number;
  readonly ino: number;
}

export interface JobSnapshotTombstone {
  readonly publicationId: string;
  readonly snapshotHash: string;
  readonly reclaimedAt: string;
  readonly reason: 'closed' | 'superseded';
}

export interface JobStoredStill {
  readonly actId: string;
  readonly pageId: string;
  readonly submissionId: string;
  readonly sha256: string;
  readonly binding: string;
  readonly png: Uint8Array;
  readonly actBytes: Uint8Array;
}

export interface JobRow {
  job_id: string;
  root_key: string;
  revision: number;
  active: number;
  document: string;
  closure?: string | null;
}

// Read-only opens also support databases created before comment crops were stored separately.
export const requiredJobTables = [
  'jobs', 'job_closures', 'job_snapshot_owners',
  'job_snapshot_reads', 'job_snapshot_tombstones', 'job_act_stills',
] as const;

export function initializeJobSchema(db: Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS jobs (
        job_id TEXT PRIMARY KEY,
        root_key TEXT NOT NULL,
        revision INTEGER NOT NULL CHECK(revision >= 0),
        active INTEGER NOT NULL CHECK(active IN (0,1)),
        document TEXT NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS jobs_active_root ON jobs(root_key) WHERE active=1;
      CREATE INDEX IF NOT EXISTS jobs_active_canonical_root
        ON jobs(json_extract(document, '$.root.path')) WHERE active=1;
      CREATE TABLE IF NOT EXISTS job_closures (
        job_id TEXT PRIMARY KEY, document TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS job_snapshot_owners (
        job_id TEXT NOT NULL, publication_id TEXT NOT NULL, snapshot_hash TEXT NOT NULL,
        snapshot_root TEXT NOT NULL, dev INTEGER NOT NULL, ino INTEGER NOT NULL,
        PRIMARY KEY(job_id, publication_id)
      );
      CREATE TABLE IF NOT EXISTS job_snapshot_reads (
        read_id TEXT PRIMARY KEY, job_id TEXT NOT NULL, snapshot_root TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS job_snapshot_tombstones (
        job_id TEXT NOT NULL, publication_id TEXT NOT NULL, snapshot_hash TEXT NOT NULL,
        reclaimed_at TEXT NOT NULL, reason TEXT NOT NULL CHECK(reason IN ('closed','superseded')),
        PRIMARY KEY(job_id, publication_id)
      );
      CREATE TABLE IF NOT EXISTS job_act_stills (
        job_id TEXT NOT NULL, act_id TEXT NOT NULL, page_id TEXT NOT NULL, submission_id TEXT NOT NULL,
        sha256 TEXT NOT NULL, binding TEXT NOT NULL, png BLOB NOT NULL, act_bytes BLOB NOT NULL,
        PRIMARY KEY(job_id, act_id), UNIQUE(job_id, page_id, submission_id)
      );
      CREATE TABLE IF NOT EXISTS job_comment_crops (
        sha256 TEXT PRIMARY KEY, png BLOB NOT NULL
      );`);
}
