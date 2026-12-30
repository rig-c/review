import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'bun:test';
import { parseRecordAct } from '../src/job-api.ts';
import { jobFixture } from './helpers/job-api-fixture.ts';
import * as publicJobHost from '@rig-c/review/job-host';
import {
  JOB_API_V3_SCHEMA as HOST_JOB_API_V3_SCHEMA,
  JOB_RECORD_ACT_SCHEMA as HOST_JOB_RECORD_ACT_SCHEMA,
  JOB_RECORD_READER_ID as HOST_JOB_RECORD_READER_ID,
  parseRecordAct as parseRecordActFromHost,
  prepareJobRecordSource as prepareJobRecordSourceFromHost,
  startJobHost,
} from '@rig-c/review/job-host';
import {
  JOB_API_SCHEMA,
  JOB_API_V3_SCHEMA,
  JOB_CAPABILITIES_V3,
  JOB_RECORD_ACT_SCHEMA,
  JOB_RECORD_READER_ID,
} from '../src/job-contract.ts';
import { recordIdentity, optionSelection, planSelection } from './helpers/job-record-contract-fixture.ts';

test('CP1 default normal host (createJobHostPorts + JobSession) refuses API@3 record publish with HTTP 400 JOB_API_SCHEMA_MISMATCH, leaving generation/head unchanged and doing no reader or snapshot work', async () => {
  let snapshotCalls = 0;
  const f = await jobFixture({
    afterSnapshot: () => {
      snapshotCalls++;
    },
  });
  try {
    expect(f.session.status().generation).toBe(0);
    expect(f.session.status().publication).toBeNull();

    const optRes = await f.call({
      schema: JOB_API_V3_SCHEMA,
      jobId: f.session.jobId,
      requestId: 'req-v3-opt',
      verb: 'publish',
      expectedGeneration: 0,
      idempotencyKey: 'idem-v3-opt',
      result: optionSelection,
      freeze: { kind: 'producer-held', holdId: 'hold-opt', record: recordIdentity },
    });
    expect(optRes.status).toBe(400);
    expect(await optRes.json()).toEqual({
      schema: JOB_API_SCHEMA,
      verb: null,
      jobId: f.session.jobId,
      requestId: null,
      generation: 0,
      ok: false,
      error: { code: 'JOB_REQUEST_INVALID', message: 'JOB_API_SCHEMA_MISMATCH' },
    });
    expect(f.session.status().generation).toBe(0);
    expect(f.session.status().publication).toBeNull();
    expect(snapshotCalls).toBe(0);
    expect(existsSync(join(f.state, 'snapshots'))).toBe(false);

    const committedPublication = await f.publish();
    expect(f.session.status().generation).toBe(1);
    expect(f.session.status().publication).toEqual(committedPublication);
    const snapshotCallsAfterPackagePublish = snapshotCalls;
    const snapshotsAfterPackagePublish = readdirSync(join(f.state, 'snapshots')).sort();

    const planRes = await f.call({
      schema: JOB_API_V3_SCHEMA,
      jobId: f.session.jobId,
      requestId: 'req-v3-plan',
      verb: 'publish',
      expectedGeneration: 1,
      idempotencyKey: 'idem-v3-plan',
      result: planSelection,
      freeze: { kind: 'producer-held', holdId: 'hold-plan', record: recordIdentity },
    });
    expect(planRes.status).toBe(400);
    expect(await planRes.json()).toEqual({
      schema: JOB_API_SCHEMA,
      verb: null,
      jobId: f.session.jobId,
      requestId: null,
      generation: 1,
      ok: false,
      error: { code: 'JOB_REQUEST_INVALID', message: 'JOB_API_SCHEMA_MISMATCH' },
    });
    expect(f.session.status().generation).toBe(1);
    expect(f.session.status().publication).toEqual(committedPublication);
    expect(snapshotCalls).toBe(snapshotCallsAfterPackagePublish);
    expect(readdirSync(join(f.state, 'snapshots')).sort()).toEqual(snapshotsAfterPackagePublish);
  } finally {
    await f.close();
  }
});

test('#588 @rig-c/review/job-host exports the record-mode constants, types and record readers', () => {
  expect(HOST_JOB_API_V3_SCHEMA).toBe('rig-review/job-api@3');
  expect(HOST_JOB_RECORD_ACT_SCHEMA).toBe('rig-review/act@4');
  expect(HOST_JOB_RECORD_READER_ID).toBe('rig-create/publication-reader/2');
  expect(typeof parseRecordActFromHost).toBe('function');
  expect('prepareJobRecordAct' in publicJobHost).toBe(false);
  expect(typeof prepareJobRecordSourceFromHost).toBe('function');
  expect(publicJobHost.JOB_API_V3_SCHEMA).toBe(JOB_API_V3_SCHEMA);
  expect(publicJobHost.JOB_RECORD_ACT_SCHEMA).toBe(JOB_RECORD_ACT_SCHEMA);
  expect(publicJobHost.JOB_RECORD_READER_ID).toBe(JOB_RECORD_READER_ID);
  expect(publicJobHost.parseRecordAct).toBe(parseRecordAct);
});

test('#588 record host compatibility: cold start hook pairing, ordinary reuse, and strict reuseOnly prevent silent mode or reader substitution while preserving the 10-field reuse binding', async () => {
  const f = await jobFixture();
  try {
    const base: publicJobHost.JobHostOptions = {
      root: f.root,
      stateDir: f.state,
      fingerprint: 'f'.repeat(64),
      reviewer: { id: 'declared-owner', role: 'owner' },
    };
    const dummyRecordReader = (async () => {
      throw new Error('unused');
    }) as unknown as publicJobHost.JobRecordPublicationReader;

    // 1. Invalid or unpaired record hook options refuse JOB_HOST_OPTION_ID_INVALID on cold start
    for (const invalid of [
      { readRecordPublished: dummyRecordReader },
      { recordReaderId: HOST_JOB_RECORD_READER_ID },
      { readRecordPublished: dummyRecordReader, recordReaderId: '' },
      { publicationMode: 'record-and-package' as const },
      { publicationMode: 'package-only' as const, readRecordPublished: dummyRecordReader, recordReaderId: HOST_JOB_RECORD_READER_ID },
      { publicationMode: 'invalid-mode' as unknown as publicJobHost.JobPublicationMode },
    ]) {
      await expect(startJobHost({ ...base, ...invalid })).rejects.toMatchObject({
        code: 'JOB_HOST_OPTION_ID_INVALID',
        option: 'readPublished',
      });
    }

    // 2. Package-only listener refuses ordinary reuse and strict reuseOnly from record-mode callers
    const pkgOptions: publicJobHost.JobHostOptions = {
      ...base,
      readPublished: async () => f.getContext(),
      readerId: 'pkg-reader/1',
    };
    const pkgHost = await startJobHost(pkgOptions);
    try {
      expect(pkgHost.reused).toBe(false);
      expect(pkgHost.attachment).not.toBeNull();
      expect(Object.keys(pkgHost.attachment!.binding)).toEqual([
        'root', 'stateDir', 'fingerprint', 'reviewer',
        'readerId', 'bindingId', 'partsEnumeratorId', 'partsEnumeratorVersion',
        'apiSchema', 'actSchema',
      ]);

      // Descriptor for package-only host keeps exact legacy keys without publicationMode/recordReaderId
      const hostDescRes = await fetch(`${pkgHost.origin}/jobs/${pkgHost.session.jobId}/host`, {
        headers: { 'X-Review-Capability': pkgHost.session.hostCredentials().ui },
      });
      expect(hostDescRes.status).toBe(200);
      const pkgDesc = await hostDescRes.json();
      expect(pkgDesc).not.toHaveProperty('publicationMode');
      expect(pkgDesc).not.toHaveProperty('recordReaderId');

      const recordCallerOptions: publicJobHost.JobHostOptions = {
        ...base,
        publicationMode: 'record-and-package',
        readPublished: async () => f.getContext(),
        readRecordPublished: dummyRecordReader,
        readerId: 'pkg-reader/1',
      };
      await expect(startJobHost(recordCallerOptions)).rejects.toMatchObject({
        code: 'JOB_HOST_REUSE_MISMATCH',
        option: 'readPublished',
      });
      await expect(
        startJobHost({ ...recordCallerOptions, reuseOnly: { expected: pkgHost.attachment! } }),
      ).rejects.toMatchObject({
        code: 'JOB_HOST_REUSE_MISMATCH',
        field: 'readerId',
      });
    } finally {
      pkgHost.stop();
    }

    // 3. Stopped package-only host can restart in record-and-package mode; record listener enforces mode & reader ID on reuse and reuseOnly
    const recordOptions: publicJobHost.JobHostOptions = {
      ...base,
      publicationMode: 'record-and-package',
      readPublished: async () => f.getContext(),
      readRecordPublished: dummyRecordReader,
      readerId: HOST_JOB_RECORD_READER_ID,
    };
    const recordHost = await startJobHost(recordOptions);
    try {
      expect(recordHost.reused).toBe(false);
      expect(recordHost.attachment).not.toBeNull();
      expect(Object.keys(recordHost.attachment!.binding)).toEqual([
        'root', 'stateDir', 'fingerprint', 'reviewer',
        'readerId', 'bindingId', 'partsEnumeratorId', 'partsEnumeratorVersion',
        'apiSchema', 'actSchema',
      ]);
      expect(recordHost.attachment!.binding.readerId).toBe(HOST_JOB_RECORD_READER_ID);

      // Package-only caller cannot silently reuse the record-mode listener (even with same readerId string)
      const pkgSameIdCaller: publicJobHost.JobHostOptions = {
        ...base,
        readPublished: async () => f.getContext(),
        readerId: HOST_JOB_RECORD_READER_ID,
      };
      await expect(startJobHost(pkgSameIdCaller)).rejects.toMatchObject({
        code: 'JOB_HOST_REUSE_MISMATCH',
        option: 'readPublished',
      });
      await expect(
        startJobHost({ ...pkgSameIdCaller, reuseOnly: { expected: recordHost.attachment! } }),
      ).rejects.toMatchObject({
        code: 'JOB_HOST_REUSE_MISMATCH',
        field: 'readerId',
      });

      // Record caller with a different recordReaderId or missing readPublished refuses reuse
      for (const mismatch of [
        {
          ...base,
          publicationMode: 'record-and-package' as const,
          readPublished: async () => f.getContext(),
          readRecordPublished: dummyRecordReader,
          readerId: 'other-record-reader/2',
        },
        {
          ...base,
          publicationMode: 'record-and-package' as const,
          readRecordPublished: dummyRecordReader,
          recordReaderId: HOST_JOB_RECORD_READER_ID,
        },
      ]) {
        await expect(startJobHost(mismatch)).rejects.toMatchObject({
          code: 'JOB_HOST_REUSE_MISMATCH',
          option: 'readPublished',
        });
        await expect(
          startJobHost({ ...mismatch, reuseOnly: { expected: recordHost.attachment! } }),
        ).rejects.toMatchObject({
          code: 'JOB_HOST_REUSE_MISMATCH',
          field: 'readerId',
        });
      }

      // Matching record-mode caller succeeds in both ordinary reuse and strict reuseOnly
      const reusedRecord = await startJobHost(recordOptions);
      try {
        expect(reusedRecord.reused).toBe(true);
        expect(reusedRecord.ownerUrl).toBe(recordHost.ownerUrl);
        expect(reusedRecord.attachment).toEqual(recordHost.attachment);
      } finally {
        reusedRecord.stop();
      }

      const attachedRecord = await startJobHost({
        ...recordOptions,
        reuseOnly: { expected: recordHost.attachment! },
      });
      try {
        expect(attachedRecord.reused).toBe(true);
        expect(attachedRecord.attachment).toEqual(recordHost.attachment);
        const nextRes = await attachedRecord.ports.handleJobApi(
          new Request(`${attachedRecord.origin}/jobs/${attachedRecord.session.jobId}/api`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${recordHost.session.hostCredentials().agent}`,
            },
            body: JSON.stringify({
              schema: HOST_JOB_API_V3_SCHEMA,
              jobId: attachedRecord.session.jobId,
              requestId: 'req-attached-next',
              verb: 'next',
              after: null,
              waitMs: 0,
            }),
          }),
        );
        expect(nextRes.status).toBe(200);
        expect(await nextRes.json()).toMatchObject({
          schema: HOST_JOB_API_V3_SCHEMA,
          ok: true,
          value: { capabilities: JOB_CAPABILITIES_V3 },
        });
      } finally {
        attachedRecord.stop();
      }
    } finally {
      recordHost.stop();
    }
  } finally {
    await f.close();
  }
});
