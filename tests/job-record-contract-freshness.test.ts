import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'bun:test';
import { createSyntheticOptionRecordWorkspace } from './helpers/job-record-fixture.ts';
import * as publicJobHost from '@rig-c/review/job-host';
import {
  JOB_API_V3_SCHEMA as HOST_JOB_API_V3_SCHEMA,
  JOB_RECORD_READER_ID as HOST_JOB_RECORD_READER_ID,
  startJobHost,
} from '@rig-c/review/job-host';
import { type PlanContext } from '../src/job-contract.ts';
import { sha, sealedParts } from './helpers/job-record-contract-fixture.ts';

test('#588 record-move and freshness boundaries: publish and commitUIAct report JOB_RECORD_MOVED when project.json moves during reader phases or before synchronous store commit', async () => {
  const scratch = await mkdtemp(join(realpathSync(tmpdir()), 'review-588-move-boundary-'));
  const root = join(scratch, 'project');
  const stateDir = join(scratch, 'state');
  await mkdir(join(root, 'inputs'), { recursive: true });

  const originalProject = '{"schema":"rig-create/project@0","plan":{"steps":[{"id":"step-1"}]}}\n';
  const inputBytes = 'reference-image-bytes\n';
  await writeFile(join(root, 'project.json'), originalProject);
  await writeFile(join(root, 'inputs/ref.png'), inputBytes);

  const hashBytes = (content: string | Buffer) => createHash('sha256').update(content).digest('hex');
  const initialProjectSha = hashBytes(originalProject);
  const inputSha = hashBytes(inputBytes);

  let mode: 'normal' | 'move-on-retained-throw-generic' | 'move-after-retained-read' = 'normal';
  let afterSnapshotHook: (() => Promise<void>) | undefined;

  const readRecordPublished = (async (input: publicJobHost.JobRecordReaderInput) => {
    if (input.phase === 'retained' && mode === 'move-on-retained-throw-generic') {
      await writeFile(join(root, 'project.json'), '{"schema":"rig-create/project@0","plan":{"steps":[{"id":"step-1"}]},"moved":"during-retained"}\n');
      throw new Error('Untagged reader parse error after concurrent project.json write');
    }
    const planContext: PlanContext = {
      label: 'Move boundary plan',
      parts: sealedParts,
      inputs: [{ path: 'inputs/ref.png', sha256: inputSha }],
      files: [
        { path: 'inputs/ref.png', sha256: inputSha },
        { path: 'project.json', sha256: input.record.sha256 },
      ],
      plan: { steps: [{ id: 'step-1', hash: sha('1') }] },
      subjects: [
        { kind: 'checkpoint', checkpointId: 'step-1' },
        { kind: 'signoff', stage: 'plan-approved' },
      ],
    };
    if (input.phase === 'retained' && mode === 'move-after-retained-read') {
      await writeFile(join(root, 'project.json'), '{"schema":"rig-create/project@0","plan":{"steps":[{"id":"step-1"}]},"moved":"after-retained-read"}\n');
    }
    return planContext;
  }) as publicJobHost.JobRecordPublicationReader;

  const host = await startJobHost({
    root,
    stateDir,
    fingerprint: 'e'.repeat(64),
    reviewer: { id: 'reviewer-move-boundary', role: 'owner' },
    publicationMode: 'record-and-package',
    readerId: HOST_JOB_RECORD_READER_ID,
    readRecordPublished,
    afterSnapshot: async () => {
      await afterSnapshotHook?.();
    },
  });

  try {
    const credentials = host.session.hostCredentials();
    let seq = 0;
    const callApi = async (body: Record<string, unknown>) =>
      host.ports.handleJobApi(
        new Request(`${host.origin}/jobs/${host.session.jobId}/api`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${credentials.agent}`,
          },
          body: JSON.stringify(body),
        }),
      );

    // 1. Move during retained phase + untagged reader error must report JOB_RECORD_MOVED (never flattened to JOB_RECORD_INCOMPLETE)
    mode = 'move-on-retained-throw-generic';
    const moveRetainedRes = await callApi({
      schema: HOST_JOB_API_V3_SCHEMA,
      jobId: host.session.jobId,
      requestId: `req-${++seq}`,
      verb: 'publish',
      expectedGeneration: 0,
      idempotencyKey: 'publish-move-retained',
      result: { kind: 'plan' },
      freeze: {
        kind: 'producer-held',
        holdId: 'hold-1',
        record: { path: 'project.json', sha256: initialProjectSha },
      },
    });
    expect(moveRetainedRes.status).toBe(409);
    expect(await moveRetainedRes.json()).toMatchObject({
      schema: HOST_JOB_API_V3_SCHEMA,
      ok: false,
      error: { code: 'JOB_RECORD_MOVED' },
    });
    expect(host.session.status().generation).toBe(0);

    // Restore project.json and test move in afterSnapshot (right before synchronous store.update commit)
    await writeFile(join(root, 'project.json'), originalProject);
    mode = 'normal';
    afterSnapshotHook = async () => {
      await writeFile(join(root, 'project.json'), '{"schema":"rig-create/project@1","step":"moved-before-store-commit"}\n');
    };
    const moveBeforeCommitRes = await callApi({
      schema: HOST_JOB_API_V3_SCHEMA,
      jobId: host.session.jobId,
      requestId: `req-${++seq}`,
      verb: 'publish',
      expectedGeneration: 0,
      idempotencyKey: 'publish-move-before-commit',
      result: { kind: 'plan' },
      freeze: {
        kind: 'producer-held',
        holdId: 'hold-1',
        record: { path: 'project.json', sha256: initialProjectSha },
      },
    });
    expect(moveBeforeCommitRes.status).toBe(409);
    expect(await moveBeforeCommitRes.json()).toMatchObject({
      schema: HOST_JOB_API_V3_SCHEMA,
      ok: false,
      error: { code: 'JOB_RECORD_MOVED' },
    });
    expect(host.session.status().generation).toBe(0);

    // 2. Restore project.json and publish cleanly
    await writeFile(join(root, 'project.json'), originalProject);
    afterSnapshotHook = undefined;
    const cleanPublishRes = await callApi({
      schema: HOST_JOB_API_V3_SCHEMA,
      jobId: host.session.jobId,
      requestId: `req-${++seq}`,
      verb: 'publish',
      expectedGeneration: 0,
      idempotencyKey: 'publish-clean',
      result: { kind: 'plan' },
      freeze: {
        kind: 'producer-held',
        holdId: 'hold-1',
        record: { path: 'project.json', sha256: initialProjectSha },
      },
    });
    expect(cleanPublishRes.status).toBe(200);
    const publication = (await cleanPublishRes.json()).value as publicJobHost.JobPublicationV3;
    expect(host.session.status().generation).toBe(1);

    // 3. #1229 / #1230: all fresh record asks refuse JOB_REQUEST_INVALID at bindJobRecordAsk before reader invocation, without advancing generation
    const optScratch = await mkdtemp(join(realpathSync(tmpdir()), 'review-588-ask-move-'));
    try {
      const optRoot = join(optScratch, 'project');
      await mkdir(optRoot, { recursive: true });
      const optWorkspace = createSyntheticOptionRecordWorkspace(optRoot);
      let optReads = 0;
      const optHost = await startJobHost({
        root: optRoot,
        stateDir: join(optScratch, 'state'),
        fingerprint: 'e'.repeat(64),
        reviewer: { id: 'reviewer-move-boundary', role: 'owner' },
        publicationMode: 'record-and-package',
        readerId: HOST_JOB_RECORD_READER_ID,
        readRecordPublished: (async () => {
          optReads++;
          return structuredClone(optWorkspace.context);
        }) as unknown as publicJobHost.JobRecordPublicationReader,
      });
      try {
        const optToken = optHost.session.hostCredentials().agent;
        const callOpt = (body: Record<string, unknown>) =>
          optHost.ports.handleJobApi(new Request(`${optHost.origin}/jobs/${optHost.session.jobId}/api`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${optToken}` },
            body: JSON.stringify(body),
          }));
        const optPubRes = await callOpt({
          schema: HOST_JOB_API_V3_SCHEMA, jobId: optHost.session.jobId, requestId: 'opt-pub',
          verb: 'publish', expectedGeneration: 0, idempotencyKey: 'opt-pub',
          result: optWorkspace.result,
          freeze: { kind: 'producer-held', holdId: 'opt-hold', record: optWorkspace.record },
        });
        expect(optPubRes.status).toBe(200);
        const optPub = (await optPubRes.json()).value as publicJobHost.JobPublicationV3;
        const readsAfterPublish = optReads;
        const refusedAskRes = await callOpt({
          schema: HOST_JOB_API_V3_SCHEMA, jobId: optHost.session.jobId, requestId: 'opt-ask-move',
          verb: 'ask', expectedGeneration: 1, idempotencyKey: 'ask-move-after-retained',
          publicationId: optPub.publicationId,
          subject: optWorkspace.context.subjects[0]!,
        });
        expect(refusedAskRes.status).toBe(400);
        expect(await refusedAskRes.json()).toMatchObject({
          schema: HOST_JOB_API_V3_SCHEMA,
          ok: false,
          error: { code: 'JOB_REQUEST_INVALID', message: 'Unknown job verb: ask' },
        });
        expect(optReads).toBe(readsAfterPublish);
        expect(optHost.session.status().generation).toBe(1);
        expect(optHost.session.status().pending).toHaveLength(0);
      } finally {
        optHost.stop();
      }
    } finally {
      await rm(optScratch, { recursive: true, force: true });
    }

    // 4. Restore project.json, acknowledge display, then move project.json during commitUIAct retained check (#1229: comments act@10 exercises the live record UI commit boundary)
    await writeFile(join(root, 'project.json'), originalProject);
    mode = 'normal';

    const ackRes = await host.ports.ackDisplayed(
      host.session.jobId,
      new Request(`${host.origin}/jobs/${host.session.jobId}/ui/displayed`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: host.origin,
          'X-Review-Capability': credentials.ui,
        },
        body: JSON.stringify({
          publicationId: publication.publicationId,
          pageId: 'page-move-boundary',
          sourceHash: publication.source.sourceHash,
        }),
      }),
    );
    expect(ackRes.ok).toBe(true);
    if (!ackRes.ok) throw new Error(ackRes.error.code);

    mode = 'move-after-retained-read';
    const moveActRes = await host.ports.commitUIAct(
      host.session.jobId,
      new Request(`${host.origin}/jobs/${host.session.jobId}/ui/acts`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: host.origin,
          'X-Review-Capability': credentials.ui,
        },
        body: JSON.stringify({
          publicationId: publication.publicationId,
          pageId: 'page-move-boundary',
          displayedNonce: ackRes.value.displayedNonce,
          expectedGeneration: 1,
          submissionId: 'sub-move-after-retained',
          kind: 'comments',
          value: { comments: [{ text: 'Should refuse' }] },
        }),
      }),
    );
    expect(moveActRes).toEqual({
      ok: false,
      error: { code: 'JOB_RECORD_MOVED', message: 'JOB_RECORD_MOVED' },
    });
    expect(host.session.status().generation).toBe(1);
  } finally {
    host.stop();
    await rm(scratch, { recursive: true, force: true });
  }
});
