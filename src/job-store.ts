import { Database, constants as sqliteConstants } from 'bun:sqlite';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { JOB_API_SCHEMA, JOB_ACT_SCHEMA } from './job-contract.ts';
import {
  decodeJobRow, encodeJobDocument, type JobClosure, type StoredJob,
} from './job-store-codec.ts';
import {
  insertJobStill, readJobCrop, readJobStill, restoreJobCrops, saveJobCrops,
} from './job-store-media.ts';
import {
  requiredJobTables, type JobRow, type JobSnapshotOwner, type JobSnapshotTombstone, type JobStoredStill,
} from './job-store-schema.ts';
import {
  insertSnapshotOwner, isSnapshotReferenced, pinSnapshotRead,
  readSnapshotOwner, readSnapshotTombstone, reclaimJobSnapshot, releaseSnapshotRead,
} from './job-store-snapshots.ts';
import { privateEntryIdentity, openJobStorage } from './job-store-storage.ts';
import { record } from './value-checks.ts';
import { JobError } from './job-validation.ts';

export { JobError } from './job-validation.ts';
export { jobCropReferences } from './job-store-codec.ts';
export type { JobClosure, StoredJob } from './job-store-codec.ts';
export type { JobSnapshotOwner, JobSnapshotTombstone, JobStoredStill } from './job-store-schema.ts';

export interface JobStoreOpenOptions {
  readonly readonly?: boolean;
}

/** One SQLite transaction seals the entire job, including its events, acts and
 * idempotency receipts. IMMEDIATE transactions serialize independent daemons.
 * FULL synchronous durability and the rollback journal survive process death.
 * Callbacks are synchronous and must not perform external writes.
 */
export class JobStore<Data> {
  readonly root: string;
  private readOnly: boolean;
  get isReadonly(): boolean { return this.readOnly; }
  private db: Database;
  private identities: {directory: {dev: number; ino: number}; file: {dev: number; ino: number}};
  private writeAdoption?: () => void;

  constructor(directory: string, options: JobStoreOpenOptions = {}) {
    this.readOnly = options.readonly === true;
    try {
      const {root, db, identities} = openJobStorage(directory, this.isReadonly);
      this.root = root;
      this.db = db;
      this.identities = identities;
      if (this.isReadonly) {
        try {
          this.db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=1000;');
          this.assertStorage();
          const tables = new Set(
            this.db.query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type='table'")
              .all().map(row => row.name),
          );
          for (const required of requiredJobTables) {
            if (!tables.has(required)) throw new JobError('JOB_STORAGE_FAILED', 'Required job table missing');
          }
        } catch (error) {
          this.db.close();
          throw error;
        }
      }
    } catch {
      throw new JobError('JOB_STORAGE_FAILED', 'Private job storage could not be opened');
    }
  }

  assertStorage(): void {
    for (const [path, captured, directory] of [
      [this.root, this.identities.directory, true],
      [join(this.root, 'jobs.sqlite'), this.identities.file, false],
    ] as const) {
      let current: ReturnType<typeof privateEntryIdentity>;
      try { current = privateEntryIdentity(path, directory); }
      catch { throw new JobError('JOB_STORAGE_FAILED'); }
      if (!current) throw new JobError('JOB_STORAGE_FAILED', 'Job state requires private owned regular storage');
      if (current.dev !== captured.dev || current.ino !== captured.ino) throw new JobError('JOB_STORAGE_FAILED');
    }
  }

  /** Install the exact-job guard without opening a writable connection. */
  allowExistingWrites(verify: () => void): void { this.writeAdoption = verify; }

  /** Deferred snapshot: acceptance performs SELECTs only, ordered against sealClose. */
  inspect<Value>(operation: () => Value): Value {
    return this.db.transaction(operation).deferred();
  }

  private transaction<Value>(operation: () => Value): Value {
    const verify = this.writeAdoption;
    let readonlyDb: Database | undefined;
    let result: Value;
    try {
      this.assertStorage();
      if (this.readOnly) {
        if (!verify) throw new JobError('JOB_STORAGE_FAILED');
        const writable = new Database(join(this.root, 'jobs.sqlite'), sqliteConstants.SQLITE_OPEN_READWRITE | sqliteConstants.SQLITE_OPEN_NOFOLLOW);
        try {
          this.assertStorage();
          writable.exec('PRAGMA synchronous=FULL; PRAGMA busy_timeout=1000;');
        } catch (error) { writable.close(); throw error; }
        readonlyDb = this.db;
        this.db = writable;
        this.readOnly = false;
      }
      result = this.db.transaction(() => {
        if (verify) {
          this.assertStorage(); verify(); this.writeAdoption = undefined;
        }
        return operation();
      }).immediate();
    } catch (error) {
      if (readonlyDb) {
        const writable = this.db;
        this.db = readonlyDb;
        this.readOnly = true;
        this.writeAdoption = verify;
        writable.close();
      } else if (verify) {
        this.writeAdoption = verify;
      }
      const code = record(error)?.code;
      if (typeof code === 'string' && code.startsWith('SQLITE_')) {
        throw new JobError('JOB_STORAGE_FAILED', 'Job transaction could not be committed');
      }
      throw error;
    }
    readonlyDb?.close();
    return result;
  }

  /** Observe committed writes to one job without decoding its document or crops. */
  revision(jobId: string): number {
    try {
      const row = this.db.query<{ revision: number }, [string]>('SELECT revision FROM jobs WHERE job_id=?').get(jobId);
      if (!row) throw new JobError('JOB_UNKNOWN');
      if (!Number.isSafeInteger(row.revision) || row.revision < 0) throw new JobError('JOB_STORAGE_FAILED');
      return row.revision;
    } catch (error) {
      if (error instanceof JobError) throw error;
      throw new JobError('JOB_STORAGE_FAILED', 'Stored job state is invalid');
    }
  }

  get(jobId: string): StoredJob<Data> {
    try {
      const row = this.db.query<JobRow, [string]>(`SELECT jobs.*, job_closures.document AS closure
        FROM jobs LEFT JOIN job_closures USING(job_id) WHERE job_id=?`).get(jobId);
      if (!row) throw new JobError('JOB_UNKNOWN');
      const stored = decodeJobRow<Data>(row);
      return {...stored, data: restoreJobCrops(this.db, stored.data)};
    } catch (error) {
      if (error instanceof JobError) throw error;
      throw new JobError('JOB_STORAGE_FAILED', 'Stored job state is invalid');
    }
  }

  activeByRootKey(rootKey: string): StoredJob<Data> | null {
    try {
      const row = this.db.query<JobRow, [string]>('SELECT * FROM jobs WHERE root_key=? AND active=1').get(rootKey);
      return row ? this.get(row.job_id) : null;
    } catch {
      throw new JobError('JOB_STORAGE_FAILED', 'Stored job state is invalid');
    }
  }

  open(rootKey: string, initialize: (jobId: string) => Data, canonicalRoot?: string, derivedId?: string): StoredJob<Data> {
    return this.transaction(() => {
      if (derivedId !== undefined) {
        const owner = this.db.query<{root: string; active: number}, [string]>(
          "SELECT json_extract(document, '$.root.path') AS root, active FROM jobs WHERE job_id=?",
        ).get(derivedId);
        if (owner) {
          if (owner.root !== canonicalRoot) throw new JobError('JOB_HOST_SEED_CONFLICT');
          if (!owner.active) throw new JobError('JOB_CLOSED');
          return this.get(derivedId);
        }
      }
      if (canonicalRoot !== undefined) {
        // Inspect only bounded scalar details. The guard and allocation share
        // this IMMEDIATE transaction, including across different fingerprints.
        const incompatible = this.db.query<{api_schema: string; act_schema: string}, [string, string, string]>(`
          SELECT substr(json_quote(json_extract(document, '$.apiSchema')), 1, 160) AS api_schema,
                 substr(json_quote(json_extract(document, '$.actSchema')), 1, 160) AS act_schema
          FROM jobs
          WHERE active=1 AND json_extract(document, '$.root.path')=?
            AND (json_extract(document, '$.apiSchema') IS NOT ? OR json_extract(document, '$.actSchema') IS NOT ?)
          LIMIT 1
        `).get(canonicalRoot, JOB_API_SCHEMA, JOB_ACT_SCHEMA);
        if (incompatible) {
          throw new JobError('JOB_SOURCE_UNRETAINABLE',
            `JOB_STORED_SCHEMA_MISMATCH root=${JSON.stringify(canonicalRoot)} storedApi=${incompatible.api_schema} storedAct=${incompatible.act_schema} currentApi=${JSON.stringify(JOB_API_SCHEMA)} currentAct=${JSON.stringify(JOB_ACT_SCHEMA)}. Close the old job with the matching older installation.`);
        }
      }
      const current = this.db.query<JobRow, [string]>(
        'SELECT * FROM jobs WHERE root_key=? AND active=1',
      ).get(rootKey);
      if (current) return this.get(current.job_id);
      const jobId = derivedId ?? randomUUID();
      const document = encodeJobDocument(initialize(jobId), true);
      const insert = this.db.query('INSERT INTO jobs(job_id,root_key,revision,active,document) VALUES(?,?,0,1,?)')
        .run(jobId, rootKey, document);
      if (insert.changes !== 1) throw new JobError('JOB_STORAGE_FAILED');
      return this.get(jobId);
    });
  }

  /** Re-read under the write transaction. A callback failure rolls everything
   * back. A successful callback publishes its complete data and replay receipt
   * together. A durable replay returns before CAS without rewriting the row.
   * A null revision delegates freshness to the UI's in-transaction predicates.
   * Closing releases the active-root slot in the same commit.
   */
  update(jobId: string, expectedRevision: number | null, operation: (current: StoredJob<Data>) => {
    readonly data: Data;
    readonly active?: boolean;
    readonly snapshot?: JobSnapshotOwner;
    readonly still?: JobStoredStill;
  }, replay?: (current: StoredJob<Data>) => boolean, sameSemanticRevision?: (current: StoredJob<Data>) => boolean): StoredJob<Data> {
    return this.transaction(() => {
      const current = this.get(jobId);
      if (replay?.(current)) return current;
      if (expectedRevision !== null && current.revision !== expectedRevision && !sameSemanticRevision?.(current)) {
        throw new JobError('JOB_GENERATION_STALE');
      }
      const next = operation(current);
      if (!record(next) || !Object.hasOwn(next, 'data')) throw new JobError('JOB_STORAGE_FAILED');
      const active = (Object.hasOwn(next, 'active') ? next.active : undefined) ?? current.active;
      const snapshot = Object.hasOwn(next, 'snapshot') ? next.snapshot : undefined;
      const still = Object.hasOwn(next, 'still') ? next.still : undefined;
      const document = encodeJobDocument(JSON.parse(saveJobCrops(this.db, next.data)));
      if (snapshot) insertSnapshotOwner(this.db, jobId, snapshot);
      if (still) insertJobStill(this.db, jobId, still);
      const write = this.db.query('UPDATE jobs SET revision=?,active=?,document=? WHERE job_id=?')
        .run(current.revision + 1, active ? 1 : 0, document, jobId);
      if (write.changes !== 1) throw new JobError('JOB_STORAGE_FAILED');
      return this.get(jobId);
    });
  }

  readStill(jobId: string, actId: string): Pick<JobStoredStill, 'sha256' | 'png' | 'actBytes'> | null {
    return readJobStill(this.db, jobId, actId);
  }

  readCrop(sha256: string): Buffer {
    return readJobCrop(this.db, sha256);
  }

  /** Close never grows or rewrites the bounded historical document. */
  sealClose(jobId: string, expectedRevision: number,
    replay: (current: StoredJob<Data>) => Pick<JobClosure, 'replay'> | null,
    prepare: (current: StoredJob<Data>) => JobClosure,
    sameSemanticRevision?: (current: StoredJob<Data>) => boolean): Pick<JobClosure, 'replay'> {
    return this.transaction(() => {
      const current = this.get(jobId);
      const previous = replay(current);
      if (previous) return previous;
      if (current.revision !== expectedRevision && !sameSemanticRevision?.(current)) throw new JobError('JOB_GENERATION_STALE');
      if (!current.active) throw new JobError('JOB_CLOSED');
      const closure = prepare(current), document = encodeJobDocument(closure);
      this.db.query('INSERT INTO job_closures(job_id,document) VALUES(?,?)').run(jobId, document);
      this.db.query('UPDATE jobs SET revision=revision+1,active=0 WHERE job_id=?').run(jobId);
      // Validate the actual row with the same rules as the next reader, before commit.
      const sealed = this.get(jobId);
      if (!sealed.closure || sealed.revision !== current.revision + 1) throw new JobError('JOB_STORAGE_FAILED');
      return closure;
    });
  }

  snapshotOwner(jobId: string, publicationId: string): JobSnapshotOwner | null {
    return readSnapshotOwner(this.db, jobId, publicationId);
  }

  snapshotTombstone(jobId: string, publicationId: string): JobSnapshotTombstone | null {
    return readSnapshotTombstone(this.db, jobId, publicationId);
  }

  snapshotReferenced(snapshotRoot: string, except?: { jobId: string; publicationId: string }): boolean {
    return isSnapshotReferenced(this.db, snapshotRoot, except);
  }

  /** These are internal file-I/O counts, never a consumer grant or a lease.
   * Only explicit completion removes a count. A crashed reader pins its bytes.
   */
  beginSnapshotRead(jobId: string, publicationId: string, snapshotHash: string, snapshotRoot: string): string {
    return this.transaction(() =>
      pinSnapshotRead(this.db, jobId, publicationId, snapshotHash, snapshotRoot, () => this.get(jobId).active));
  }

  endSnapshotRead(readId: string): void {
    this.transaction(() => releaseSnapshotRead(this.db, readId));
  }

  markSnapshotReclaimed(jobId: string, publicationId: string, snapshotHash: string,
    finalized: (data: Data) => boolean): JobSnapshotOwner | null {
    return this.transaction(() =>
      reclaimJobSnapshot(this.db, jobId, publicationId, snapshotHash, () => this.get(jobId), finalized));
  }

  close(): void {
    this.db.close();
  }
}
