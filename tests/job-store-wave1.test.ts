import { Database } from 'bun:sqlite';
import { expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { copyFileSync, linkSync, mkdtempSync, renameSync, rmSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { JobError, JobStore, jobCropReferences, type JobClosure, type StoredJob } from '../src/job-store.ts';

function withStore(run: (store: JobStore<Record<string, unknown>>, id: string) => void): void {
  const root = mkdtempSync(join(tmpdir(), 'review-store-wave1-'));
  const store = new JobStore<Record<string, unknown>>(root);
  const job = store.open('root', () => ({ step: 0 }));
  try {
    run(store, job.jobId);
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
}

function errorCode(fn: () => unknown): string | null {
  try {
    fn();
    return null;
  } catch (err) {
    if (!(err instanceof JobError)) throw err;
    return err.code;
  }
}

function samplePngCrop() {
  const bytes = PNG.sync.write(new PNG({ width: 1, height: 1 }));
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  return {
    bytes,
    sha256,
    crop: {
      sha256, width: 1, height: 1,
      path: `comment-crops/${sha256}.png`,
      png: 'data:image/png;base64,' + bytes.toString('base64'),
    },
  };
}

test('job-store preserves expected value exports', () => {
  expect(typeof JobStore).toBe('function');
  expect(typeof JobError).toBe('function');
  expect(typeof jobCropReferences).toBe('function');
});

test('decode refuses corrupt job_id, root_key, document size, non-finite numbers, and malformed closure rows', () => withStore((store, id) => {
  const db = new Database(join(store.root, 'jobs.sqlite'));
  try {
    const oversized = JSON.stringify({ pad: 'x'.repeat(16 * 1024 * 1024) });
    db.query('UPDATE jobs SET document=? WHERE job_id=?').run(oversized, id);
    expect(errorCode(() => store.get(id))).toBe('JOB_STORAGE_FAILED');

    db.query('UPDATE jobs SET document=? WHERE job_id=?').run('{"bad":1e500}', id);
    expect(errorCode(() => store.get(id))).toBe('JOB_STORAGE_FAILED');

    db.query('UPDATE jobs SET document=?, root_key=? WHERE job_id=?').run('{"step":0}', '', id);
    expect(errorCode(() => store.get(id))).toBe('JOB_STORAGE_FAILED');

    db.query('UPDATE jobs SET document=?, root_key=? WHERE job_id=?').run('{"step":0}', Buffer.from('root'), id);
    expect(errorCode(() => store.get(id))).toBe('JOB_STORAGE_FAILED');

    db.query("UPDATE jobs SET root_key='root', active=0 WHERE job_id=?").run(id);
    db.query('INSERT INTO job_closures(job_id,document) VALUES(?,?)').run(id, '[]');
    expect(errorCode(() => store.get(id))).toBe('JOB_STORAGE_FAILED');

    db.query('UPDATE job_closures SET document=? WHERE job_id=?').run(JSON.stringify(123), id);
    expect(errorCode(() => store.get(id))).toBe('JOB_STORAGE_FAILED');

    const mismatched: JobClosure = {
      generation: 1,
      event: { type: 'closed', jobId: 'other-job', generation: 1, cursor: 'end', reason: 'done' },
      replayKey: 'k',
      replay: { digest: 'd', value: { status: 'closed', cursor: 'end' } },
    };
    db.query('UPDATE job_closures SET document=? WHERE job_id=?').run(JSON.stringify(mismatched), id);
    expect(errorCode(() => store.get(id))).toBe('JOB_STORAGE_FAILED');
  } finally { db.close(); }
}));

test('readStill refuses non-BLOB png/act_bytes and empty sha256 with JOB_STILL_CAPTURE_FAILED', () => withStore((store, id) => {
  const { bytes, sha256, crop } = samplePngCrop();
  store.update(id, 0, ({ data }) => ({
    data,
    still: {
      actId: 'act', pageId: 'page', submissionId: 'sub', sha256, binding: 'b',
      png: bytes, actBytes: Buffer.from(JSON.stringify({ crop })),
    },
  }));
  const db = new Database(join(store.root, 'jobs.sqlite'));
  try {
    db.query('UPDATE job_act_stills SET act_bytes=? WHERE job_id=? AND act_id=?').run('{"crop":1}', id, 'act');
    expect(errorCode(() => store.readStill(id, 'act'))).toBe('JOB_STILL_CAPTURE_FAILED');

    db.query('UPDATE job_act_stills SET act_bytes=?, png=? WHERE job_id=? AND act_id=?').run(bytes, 'not-a-blob', id, 'act');
    expect(errorCode(() => store.readStill(id, 'act'))).toBe('JOB_STILL_CAPTURE_FAILED');

    db.query('UPDATE job_act_stills SET png=?, sha256=? WHERE job_id=? AND act_id=?').run(bytes, '', id, 'act');
    expect(errorCode(() => store.readStill(id, 'act'))).toBe('JOB_STILL_CAPTURE_FAILED');
  } finally { db.close(); }
}));

test('readCrop refuses mismatched SHA-256 BLOB bytes', () => withStore(store => {
  const db = new Database(join(store.root, 'jobs.sqlite'));
  try {
    const expected = 'a'.repeat(64);
    db.query('INSERT INTO job_comment_crops(sha256,png) VALUES(?,?)').run(expected, Buffer.from('tampered'));
    expect(errorCode(() => store.readCrop(expected))).toBe('JOB_STORAGE_FAILED');
  } finally { db.close(); }
}));

test('failed read-only adoption on SQLITE_ABORT preserves readonly state and retry guard', () => withStore((store, id) => {
  const db = new Database(join(store.root, 'jobs.sqlite'));
  const reader = new JobStore<Record<string, unknown>>(store.root, { readonly: true });
  let checks = 0;
  try {
    db.exec("CREATE TRIGGER abort_write BEFORE UPDATE ON jobs BEGIN SELECT RAISE(ABORT, 'blocked'); END");
    reader.allowExistingWrites(() => { checks += 1; });
    expect(errorCode(() => reader.update(id, 0, () => ({ data: { step: 1 } })))).toBe('JOB_STORAGE_FAILED');
    expect(reader.isReadonly).toBe(true);
    expect(checks).toBe(1);
    db.exec('DROP TRIGGER abort_write');
    const updated: StoredJob<Record<string, unknown>> = reader.update(id, 0, () => ({ data: { step: 1 } }));
    expect(updated.revision).toBe(1);
    expect(reader.isReadonly).toBe(false);
    expect(checks).toBe(2);
  } finally { reader.close(); db.close(); }
}));

test('failed transaction on writable store restores writeAdoption guard', () => withStore((store, id) => {
  let checks = 0;
  store.allowExistingWrites(() => { checks += 1; });
  expect(() => store.update(id, 0, () => { throw new Error('abort-op'); })).toThrow('abort-op');
  expect(checks).toBe(1);
  expect(store.update(id, 0, () => ({ data: { step: 2 } })).data).toEqual({ step: 2 });
  expect(checks).toBe(2);
}));

test('update refuses non-object callback results with JOB_STORAGE_FAILED', () => withStore((store, id) => {
  const bad = null as unknown as { readonly data: Record<string, unknown> };
  expect(errorCode(() => store.update(id, 0, () => bad))).toBe('JOB_STORAGE_FAILED');
  expect(store.revision(id)).toBe(0);
}));

test('snapshotReferenced handles corrupt JSON rows and does not treat empty ids as a sentinel exclusion', () => withStore((store, id) => {
  const db = new Database(join(store.root, 'jobs.sqlite'));
  try {
    db.query('INSERT INTO jobs(job_id,root_key,revision,active,document) VALUES(?,?,0,0,?)').run(
      '', 'empty-key', JSON.stringify({ publications: { '': { retained: { snapshotRoot: 'snap-root' } } } }),
    );
    expect(store.snapshotReferenced('snap-root')).toBe(true);
    expect(store.snapshotReferenced('snap-root', { jobId: '', publicationId: '' })).toBe(false);

    db.query('UPDATE jobs SET active=0, document=? WHERE job_id=?').run('{corrupt', id);
    expect(errorCode(() => store.snapshotReferenced('snap-root'))).toBe('JOB_STORAGE_FAILED');
  } finally { db.close(); }
}));

test('replaced and hardlinked database files refuse before running write callbacks', () => withStore((store, id) => {
  const path = join(store.root, 'jobs.sqlite');
  const replacement = path + '.replacement';
  const alias = path + '.hardlink';
  const probe = () => store.update(id, 0, () => { throw new Error('callback must not run'); });

  copyFileSync(path, replacement);
  renameSync(path, path + '.orig');
  renameSync(replacement, path);
  try {
    expect(errorCode(() => store.assertStorage())).toBe('JOB_STORAGE_FAILED');
    expect(errorCode(probe)).toBe('JOB_STORAGE_FAILED');
  } finally {
    unlinkSync(path);
    renameSync(path + '.orig', path);
  }

  linkSync(path, alias);
  try {
    expect(errorCode(() => store.assertStorage())).toBe('JOB_STORAGE_FAILED');
    expect(errorCode(probe)).toBe('JOB_STORAGE_FAILED');
  } finally {
    unlinkSync(alias);
  }
  store.assertStorage();
}));
