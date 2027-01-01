import {expect, test} from 'bun:test';
import {Database} from 'bun:sqlite';
import {createHash} from 'node:crypto';
import {PNG} from 'pngjs';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {JobStore, jobCropReferences, type JobClosure} from '../src/job-store.ts';

function withStore(probe: (store: JobStore<{step: number}>, id: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), 'job-integrity-'));
  try {
    const store = new JobStore<{step: number}>(dir);
    try {
      probe(store, store.open('root', () => ({step: 0})).jobId);
    } finally { store.close(); }
  } finally { rmSync(dir, {recursive: true, force: true}); }
}

test('sealClose rolls back a mismatched receipt before releasing the active root', () => {
  withStore((store, jobId) => {
    const initial = store.get(jobId);
    const prepare = (cursor: string): JobClosure => ({
      generation: 1, replayKey: 'close',
      event: {type: 'closed', reason: 'done', jobId, cursor: 'end', generation: 1},
      replay: {digest: 'b'.repeat(64), value: {status: 'closed', cursor}},
    });
    const seal = (cursor: string) => store.sealClose(jobId, initial.revision, () => null, () => prepare(cursor));
    expect(() => seal('other')).toThrow('Stored job state is invalid');
    expect(store.activeByRootKey('root')).toEqual(initial);
    expect(seal('end').replay).toEqual(prepare('end').replay);
    expect(store.get(jobId).closure).toEqual(prepare('end'));
    expect(store.activeByRootKey('root')).toBeNull();
  });
});

test('sealClose refuses revision overflow and leaves the last safe revision readable', () => {
  withStore((store, jobId) => {
    const db = new Database(join(store.root, 'jobs.sqlite'));
    try {
      db.query('UPDATE jobs SET revision=? WHERE job_id=?').run(Number.MAX_SAFE_INTEGER - 1, jobId);
      const last = store.update(jobId, Number.MAX_SAFE_INTEGER - 1, () => ({data: {step: 1}}));
      expect(last.revision).toBe(Number.MAX_SAFE_INTEGER);
      expect(() => store.sealClose(jobId, last.revision, () => null, () => ({
        generation: 2, replayKey: 'stop',
        event: {jobId, generation: 2, cursor: 'final', type: 'closed', reason: 'finished'},
        replay: {digest: 'a'.repeat(64), value: {cursor: 'final', status: 'closed'}},
      }))).toThrow('Stored job state is invalid');
      expect(store.get(jobId)).toEqual(last);
    } finally { db.close(); }
  });
});

test('a callback failure cannot leak a mutation into the next writer', () => {
  withStore((store, id) => {
    const before = store.get(id);
    expect(() => store.update(id, before.revision, current => {
      current.data.step = 99;
      throw new Error('cancel publication');
    })).toThrow('cancel publication');
    expect(store.get(id)).toEqual(before);
    const next = store.update(id, before.revision, ({data}) => ({data: {step: data.step + 1}}));
    expect(next.data.step).toBe(1);
  });
});

for (const skipped of ['INSERT ON job_snapshot_owners', 'INSERT ON job_act_stills', 'UPDATE ON jobs']) {
  test(`ignored ${skipped} rolls back the entire publication and permits a clean retry`, () => {
    withStore((store, id) => {
      const db = new Database(join(store.root, 'jobs.sqlite'));
      const initial = store.get(id);
      const snapshot = {publicationId: 'p', snapshotHash: 'c'.repeat(64), snapshotRoot: 's', dev: 3, ino: 4};
      const png = PNG.sync.write(new PNG({width: 1, height: 1, fill: true}));
      const sha256 = createHash('sha256').update(png).digest('hex');
      const crop = {sha256, width: 1, height: 1, path: `comment-crops/${sha256}.png`,
        png: 'data:image/png;base64,' + png.toString('base64')};
      const still = {
        actId: 'act', pageId: 'page', submissionId: 'submission', binding: 'binding',
        sha256, png, actBytes: Buffer.from(JSON.stringify({actId: 'act', crop})),
      };
      const publish = () => store.update(id, initial.revision, () => ({data: {step: 1}, snapshot, still}));
      try {
        db.exec(`CREATE TRIGGER skip_write BEFORE ${skipped} BEGIN SELECT RAISE(IGNORE); END`);
        expect(publish).toThrow('JOB_STORAGE_FAILED');
        expect(store.get(id)).toEqual(initial);
        expect(store.snapshotOwner(id, 'p')).toBeNull();
        expect(store.readStill(id, 'act')).toBeNull();
        expect(() => store.readCrop(sha256)).toThrow('JOB_STORAGE_FAILED');
        db.exec('DROP TRIGGER skip_write');
        const saved = publish();
        expect(saved.revision).toBe(initial.revision + 1);
        expect(saved.data).toEqual({step: 1});
        expect(store.snapshotOwner(id, 'p')).toEqual(snapshot);
        const capture = store.readStill(id, 'act');
        expect(capture?.sha256).toBe(still.sha256);
        expect(Buffer.from(capture!.png).equals(png)).toBe(true);
        expect(store.readCrop(sha256)).toEqual(png);
        expect(capture?.actBytes).toEqual(still.actBytes);
      } finally { db.close(); }
    });
  });
}

test('crop references distinguish the root from empty and shadowing object keys', () => {
  const sha256 = 'd'.repeat(64);
  const crop = {path: `comment-crops/${sha256}.png`, sha256, png: 'data:image/png;base64,AA=='};
  for (const key of ['ordinary', '__proto__', 'constructor', '']) {
    const packed = JSON.parse(jobCropReferences({byId: {[key]: crop}}));
    expect(packed._jobCommentCrops).toEqual([[['byId', key, 'png'], sha256]]);
    expect(Object.hasOwn(packed.byId, key)).toBe(true);
    expect(packed.byId[key].png).toBe('job-crop:' + sha256);
  }
});

test('a snapshot read and reclamation require durable evidence before returning', () => {
  withStore((store, id) => {
    const db = new Database(join(store.root, 'jobs.sqlite'));
    const snapshot = {publicationId: 'take', snapshotHash: 'a'.repeat(64), snapshotRoot: 'take', dev: 1, ino: 2};
    const begin = () => store.beginSnapshotRead(id, 'take', snapshot.snapshotHash, snapshot.snapshotRoot);
    const reclaim = () => store.markSnapshotReclaimed(id, 'take', snapshot.snapshotHash, () => false);
    try {
      const published = store.update(id, 0, ({data}) => ({data, snapshot}));
      db.exec('CREATE TRIGGER skip_pin BEFORE INSERT ON job_snapshot_reads BEGIN SELECT RAISE(IGNORE); END');
      expect(begin).toThrow('JOB_STORAGE_FAILED');
      db.exec('DROP TRIGGER skip_pin');
      const read = begin();
      store.update(id, published.revision, ({data}) => ({data, active: false}));
      db.exec('CREATE TRIGGER skip_release BEFORE DELETE ON job_snapshot_reads BEGIN SELECT RAISE(IGNORE); END');
      expect(() => store.endSnapshotRead(read)).toThrow('JOB_STORAGE_FAILED');
      expect(reclaim()).toBeNull();
      db.exec('DROP TRIGGER skip_release');
      store.endSnapshotRead(read);
      store.endSnapshotRead(read);
      db.exec('CREATE TRIGGER skip_mark BEFORE INSERT ON job_snapshot_tombstones BEGIN SELECT RAISE(IGNORE); END');
      expect(reclaim).toThrow('JOB_STORAGE_FAILED');
      expect(store.snapshotTombstone(id, 'take')).toBeNull();
      db.exec('DROP TRIGGER skip_mark');
      expect(reclaim()).toEqual(snapshot);
      expect(store.snapshotTombstone(id, 'take')?.snapshotHash).toBe(snapshot.snapshotHash);
      expect(reclaim()).toEqual(snapshot);
      expect(begin).toThrow('JOB_SNAPSHOT_RECLAIMED');
    } finally { db.close(); }
  });
});
