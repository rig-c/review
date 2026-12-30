import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JOB_API_V3_SCHEMA, JOB_RECORD_READER_ID, startJobHost, type JobApiResponseV3 } from '@rig-c/review/job-host';
import { prepareBrowserRecordArchiveFixture } from './job-record-browser-archive.ts';

export async function runRecordBrowserPreflightSetupCheck(): Promise<void> {
  const preflightScratch = await mkdtemp(join(realpathSync(tmpdir()), 'review-job-record-preflight-'));
  const preflightRoot = join(preflightScratch, 'record-project');
  const preflightState = join(preflightScratch, 'record-state');
  const { projectSha, readRecordPublished } = await prepareBrowserRecordArchiveFixture(preflightRoot);
  let host: Awaited<ReturnType<typeof startJobHost>> | undefined;
  try {
    host = await startJobHost({
      root: preflightRoot,
      stateDir: preflightState,
      fingerprint: 'b'.repeat(64),
      reviewer: { id: 'declared-record-owner', role: 'owner' },
      publicationMode: 'record-and-package',
      readRecordPublished,
      recordReaderId: JOB_RECORD_READER_ID,
    });
    const token = host.session.hostCredentials().agent;
    const call = async (body: Record<string, unknown>): Promise<JobApiResponseV3> => {
      const res = await fetch(`${host!.origin}/jobs/${host!.session.jobId}/api`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          schema: JOB_API_V3_SCHEMA,
          jobId: host!.session.jobId,
          requestId: randomUUID(),
          ...body,
        }),
      });
      assert.equal(res.status, 200);
      const json = (await res.json()) as JobApiResponseV3;
      assert.equal(json.schema, JOB_API_V3_SCHEMA);
      assert.equal(json.ok, true);
      return json;
    };
    const pubOpt = await call({
      verb: 'publish',
      expectedGeneration: 0,
      idempotencyKey: 'preflight-publish-option-set',
      result: { kind: 'option-set', questionId: 'bones', setId: 'chain-bones' },
      freeze: { kind: 'producer-held', holdId: 'preflight-hold-opt', record: { path: 'project.json', sha256: projectSha } },
    });
    if (pubOpt.verb !== 'publish' || !pubOpt.ok) throw new Error('Preflight option-set publish failed');
    // #1230: the declared picks subject parses on publish, but a fresh picks ask refuses by name.
    const picksRes = await fetch(`${host!.origin}/jobs/${host!.session.jobId}/api`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        schema: JOB_API_V3_SCHEMA,
        jobId: host!.session.jobId,
        requestId: randomUUID(),
        verb: 'ask',
        expectedGeneration: pubOpt.generation,
        idempotencyKey: 'preflight-ask-option-set',
        publicationId: pubOpt.value.publicationId,
        subject: { kind: 'interview-picks', questionId: 'bones', setId: 'chain-bones' },
      }),
    });
    assert.equal(picksRes.status, 400);
    const askOpt = (await picksRes.json()) as JobApiResponseV3;
    if (askOpt.ok) throw new Error('Preflight option-set picks ask unexpectedly succeeded');
    assert.equal(askOpt.error.code, 'JOB_REQUEST_INVALID');
    assert.equal(askOpt.error.message, 'Unknown job verb: ask');

    const pubPlan = await call({
      verb: 'publish',
      expectedGeneration: pubOpt.generation,
      idempotencyKey: 'preflight-publish-plan',
      result: { kind: 'plan' },
      freeze: { kind: 'producer-held', holdId: 'preflight-hold-plan', record: { path: 'project.json', sha256: projectSha } },
    });
    if (pubPlan.verb !== 'publish' || !pubPlan.ok) throw new Error('Preflight plan publish failed');
    // #1229: the declared checkpoint subject parses on publish, while a fresh checkpoint ask refuses JOB_REQUEST_INVALID.
    const cpRes = await fetch(`${host!.origin}/jobs/${host!.session.jobId}/api`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        schema: JOB_API_V3_SCHEMA,
        jobId: host!.session.jobId,
        requestId: randomUUID(),
        verb: 'ask',
        expectedGeneration: pubPlan.generation,
        idempotencyKey: 'preflight-ask-checkpoint',
        publicationId: pubPlan.value.publicationId,
        subject: { kind: 'checkpoint', checkpointId: 'seethrough' },
      }),
    });
    assert.equal(cpRes.status, 400);
    const askCp = (await cpRes.json()) as JobApiResponseV3;
    assert.equal(askCp.schema, JOB_API_V3_SCHEMA);
    assert.equal(askCp.ok, false);
    if (askCp.ok) throw new Error('Preflight checkpoint ask unexpectedly succeeded');
    assert.equal(askCp.error.code, 'JOB_REQUEST_INVALID');
    assert.equal(askCp.error.message, 'Unknown job verb: ask');
    const signoffRes = await fetch(`${host!.origin}/jobs/${host!.session.jobId}/api`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        schema: JOB_API_V3_SCHEMA,
        jobId: host!.session.jobId,
        requestId: randomUUID(),
        verb: 'ask',
        expectedGeneration: pubPlan.generation,
        idempotencyKey: 'preflight-ask-signoff',
        publicationId: pubPlan.value.publicationId,
        subject: { kind: 'signoff', stage: 'rigging-interview' },
      }),
    });
    assert.equal(signoffRes.status, 400);
    const askSignoff = (await signoffRes.json()) as JobApiResponseV3;
    assert.equal(askSignoff.schema, JOB_API_V3_SCHEMA);
    assert.equal(askSignoff.ok, false);
    if (askSignoff.ok) throw new Error('Preflight signoff ask unexpectedly succeeded');
    assert.equal(askSignoff.error.code, 'JOB_REQUEST_INVALID');
    assert.equal(askSignoff.error.message, 'Unknown job verb: ask');
    const reopenRes = await fetch(`${host!.origin}/jobs/${host!.session.jobId}/api`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        schema: JOB_API_V3_SCHEMA,
        jobId: host!.session.jobId,
        requestId: randomUUID(),
        verb: 'ask',
        expectedGeneration: pubPlan.generation,
        idempotencyKey: 'preflight-ask-reopen',
        publicationId: pubPlan.value.publicationId,
        subject: { kind: 'reopen', stage: 'plan-approved' },
      }),
    });
    assert.equal(reopenRes.status, 400);
    const askReopen = (await reopenRes.json()) as JobApiResponseV3;
    assert.equal(askReopen.schema, JOB_API_V3_SCHEMA);
    assert.equal(askReopen.ok, false);
    if (askReopen.ok) throw new Error('Preflight reopen ask unexpectedly succeeded');
    assert.equal(askReopen.error.code, 'JOB_REQUEST_INVALID');
    assert.equal(askReopen.error.message, 'Unknown job verb: ask');
  } finally {
    try {
      host?.stop();
    } finally {
      await rm(preflightScratch, { recursive: true, force: true });
    }
  }
}
