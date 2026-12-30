import { seedHistoricalVerdictAsk } from './helpers/historical-verdict-ask.ts';
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'bun:test';
import {
  buildRecordSource,
  parseJobRequest,
  parseJobSubject,
  parseRecordAct,
  parseRecordPublishedContext,
  parseRecordSubject,
  recordSourceDigest,
  validateRecordAskSubject,
} from '../src/job-api.ts';
import { jobFixture } from './helpers/job-api-fixture.ts';
import * as publicJobHost from '@rig-c/review/job-host';
import {
  JOB_API_V3_SCHEMA as HOST_JOB_API_V3_SCHEMA,
  JOB_RECORD_ACT_SCHEMA as HOST_JOB_RECORD_ACT_SCHEMA,
  JOB_RECORD_READER_ID as HOST_JOB_RECORD_READER_ID,
  parseRecordAct as parseRecordActFromHost,
  startJobHost,
  type JobPlanSource,
} from '@rig-c/review/job-host';
import {
  JOB_API_SCHEMA,
  JOB_API_V3_SCHEMA,
  JOB_RECORD_ACT_SCHEMA,
  type OptionContext,
  type PlanContext,
  type RecordPartsIdentity,
} from '../src/job-contract.ts';
import {
  sha,
  recordIdentity,
  optionSelection,
  planSelection,
  optionFile,
  inputFileA,
  sealedParts,
} from './helpers/job-record-contract-fixture.ts';

test('#586 reopen subject and rig-review/act@4 contract enforce exact keys, declared plan subjects, and API@2 isolation', () => {
  expect(parseRecordSubject({ kind: 'reopen', stage: 'plan-approved' })).toEqual({
    kind: 'reopen',
    stage: 'plan-approved',
  });
  expect(parseRecordSubject({ kind: 'reopen', stage: 'design-interview' })).toEqual({
    kind: 'reopen',
    stage: 'design-interview',
  });

  // Alias, extra keys, and malformed stage IDs refuse with JOB_REQUEST_INVALID
  for (const invalid of [
    { kind: 'reopen' },
    { kind: 'reopen', stage: '' },
    { kind: 'reopen', stage: '   ' },
    { kind: 'reopen', stage: 'plan-approved', decision: 'reopen' },
    { kind: 'reopen', stage: 'plan-approved', checkpointId: 'step_1' },
    { kind: 'reopen', stage: 'plan-approved', version: 1 },
    { kind: 'reopen', step: 'plan-approved' },
    { kind: 'reopen', checkpoint: 'plan-approved' },
  ]) {
    expect(() => parseRecordSubject(invalid)).toThrow(
      expect.objectContaining({ code: 'JOB_REQUEST_INVALID' }),
    );
  }

  // The historical record subject parser still accepts reopen; neither wire schema accepts ask.
  const subject = {kind: 'reopen', stage: 'plan-approved'} as const;
  expect(() => parseJobSubject(subject)).toThrow(expect.objectContaining({code: 'JOB_ASK_INVALID'}));
  expect(parseRecordSubject(subject)).toEqual(subject);
  for (const schema of [JOB_API_SCHEMA, JOB_API_V3_SCHEMA]) {
    expect(() => parseJobRequest({
      schema, jobId: 'job-1', requestId: 'req-reopen', verb: 'ask',
      expectedGeneration: 1, idempotencyKey: 'idem-reopen', publicationId: 'pub-1', subject,
    }, schema)).toThrow(expect.objectContaining({code: 'JOB_REQUEST_INVALID', message: 'Unknown job verb: ask'}));
  }

  const baseOptionContext: OptionContext = {
    label: 'Interview',
    parts: sealedParts,
    inputs: [inputFileA],
    files: [optionFile, inputFileA, recordIdentity],
    plan: null,
    subjects: [{ kind: 'interview-picks', questionId: optionSelection.questionId, setId: optionSelection.setId }],
  };
  const baseOptionSource = buildRecordSource({
    record: recordIdentity,
    selection: optionSelection,
    context: baseOptionContext,
    optionSetFile: optionFile,
  });

  const basePlanContext: PlanContext = {
    label: 'Plan',
    parts: sealedParts,
    inputs: [inputFileA],
    files: [inputFileA, recordIdentity],
    plan: { steps: [{ id: 'step-1', hash: sha('1') }] },
    subjects: [
      { kind: 'checkpoint', checkpointId: 'step-1' },
      { kind: 'signoff', stage: 'post-interview' },
    ],
  };
  const basePlanSource = buildRecordSource({
    record: recordIdentity,
    selection: planSelection,
    context: basePlanContext,
  });

  // Plan context and source bind declared reopen subjects into sourceHash
  const reopenPlanContext = parseRecordPublishedContext(
    {
      ...basePlanContext,
      subjects: [
        ...basePlanContext.subjects,
        { kind: 'reopen', stage: 'plan-approved' },
        { kind: 'reopen', stage: 'design-interview' },
      ],
    },
    planSelection,
    recordIdentity,
  );
  const reopenPlanSource = buildRecordSource({
    record: recordIdentity,
    selection: planSelection,
    context: reopenPlanContext,
  });
  expect(reopenPlanSource.sourceHash).toBe(recordSourceDigest(reopenPlanSource));
  expect(reopenPlanSource.sourceHash).not.toBe(basePlanSource.sourceHash);

  // Duplicate reopen stage in published context refuses with JOB_SOURCE_MISMATCH
  expect(() =>
    parseRecordPublishedContext(
      {
        ...basePlanContext,
        subjects: [
          { kind: 'reopen', stage: 'plan-approved' },
          { kind: 'reopen', stage: 'plan-approved' },
        ],
      },
      planSelection,
      recordIdentity,
    ),
  ).toThrow(expect.objectContaining({ code: 'JOB_SOURCE_MISMATCH' }));

  // Option context refuses reopen subjects
  expect(() =>
    parseRecordPublishedContext(
      {
        ...baseOptionContext,
        subjects: [{ kind: 'reopen', stage: 'plan-approved' }],
      },
      optionSelection,
      recordIdentity,
    ),
  ).toThrow(expect.objectContaining({ code: 'JOB_SOURCE_MISMATCH' }));

  // validateRecordAskSubject checks declared reopen subjects on plan source only
  expect(
    validateRecordAskSubject({ kind: 'reopen', stage: 'plan-approved' }, reopenPlanSource),
  ).toEqual({ kind: 'reopen', stage: 'plan-approved' });
  expect(
    validateRecordAskSubject({ kind: 'reopen', stage: 'design-interview' }, reopenPlanSource),
  ).toEqual({ kind: 'reopen', stage: 'design-interview' });
  expect(() =>
    validateRecordAskSubject({ kind: 'reopen', stage: 'post-interview' }, reopenPlanSource),
  ).toThrow(expect.objectContaining({ code: 'JOB_ASK_INVALID' }));
  expect(() =>
    validateRecordAskSubject({ kind: 'reopen', stage: 'plan-approved' }, baseOptionSource),
  ).toThrow(expect.objectContaining({ code: 'JOB_ASK_INVALID' }));

  // parseRecordAct validates reopen act@4 and preserves verbatim words including empty/whitespace
  for (const verbatimWords of ['', '   \n\t  ', '다시 열어서 실루엣 확인 필요']) {
    const reopenAct = parseRecordAct({
      schema: JOB_RECORD_ACT_SCHEMA,
      actId: 'act-reopen-1',
      jobId: 'job-1',
      askId: 'ask-reopen-1',
      publicationId: 'pub-plan-1',
      kind: 'reopen',
      authority: {
        actor: 'human',
        channel: 'review-ui',
        reviewer: { id: 'reviewer-1', role: 'owner' },
      },
      at: '2026-11-09T09:00:00.000Z',
      source: reopenPlanSource,
      value: {
        stage: 'plan-approved',
        words: verbatimWords,
      },
    });
    expect(reopenAct.value).toEqual({
      stage: 'plan-approved',
      words: verbatimWords,
    });
  }

  // Undeclared reopen stage, extra value keys, > 10_000 words, or option-set source refuse with JOB_ACT_INVALID
  for (const badAct of [
    {
      source: reopenPlanSource,
      value: { stage: 'post-interview', words: 'undeclared stage' },
    },
    {
      source: reopenPlanSource,
      value: { stage: 'plan-approved', decision: 'reopened', words: 'extra key' },
    },
    {
      source: reopenPlanSource,
      value: { stage: 'plan-approved', words: 'x'.repeat(10_001) },
    },
    {
      source: baseOptionSource,
      value: { stage: 'plan-approved', words: 'wrong source' },
    },
  ]) {
    expect(() =>
      parseRecordAct({
        schema: JOB_RECORD_ACT_SCHEMA,
        actId: 'act-reopen-bad',
        jobId: 'job-1',
        askId: 'ask-reopen-1',
        publicationId: 'pub-plan-1',
        kind: 'reopen',
        authority: {
          actor: 'human',
          channel: 'review-ui',
          reviewer: { id: 'reviewer-1', role: 'owner' },
        },
        at: '2026-11-09T09:00:00.000Z',
        source: badAct.source,
        value: badAct.value,
      }),
    ).toThrow(expect.objectContaining({ code: 'JOB_ACT_INVALID' }));
  }
});

test('#586 live host and session reopen lifecycle: package-only host refuses reopen ask/act, record-and-package host enforces declared stage, display receipt, and source currentness, and finalizes/fetches rig-review/act@4 {stage, words} with verbatim words via parseRecordAct', async () => {
  // Part A: package-only default session/host rejects the removed ask verb and the reopen UI act
  const pkgFixture = await jobFixture();
  try {
    const pkgPub = await pkgFixture.publish();

    const badPkgAskRes = await pkgFixture.call({
      ...pkgFixture.base(),
      verb: 'ask',
      expectedGeneration: pkgFixture.session.status().generation,
      idempotencyKey: 'idem-pkg-reopen-ask',
      publicationId: pkgPub.publicationId,
      subject: { kind: 'reopen', stage: 'plan-approved' },
    });
    expect(badPkgAskRes.status).toBe(400);
    expect(await badPkgAskRes.json()).toMatchObject({
      schema: JOB_API_SCHEMA,
      ok: false,
      error: { code: 'JOB_REQUEST_INVALID', message: 'Unknown job verb: ask' },
    });

    const pkgReceipt = await pkgFixture.display(pkgPub);
    const validPkgAsk = seedHistoricalVerdictAsk(pkgFixture.session, pkgPub.publicationId, { kind: 'review-verdict', stage: 'rig-review' });

    const badPkgAct = await pkgFixture.ports.commitUIAct(
      pkgFixture.session.jobId,
      pkgFixture.uiRequest({
        publicationId: pkgPub.publicationId,
        askId: validPkgAsk.askId,
        pageId: pkgReceipt.pageId,
        displayedNonce: pkgReceipt.displayedNonce,
        expectedGeneration: pkgFixture.session.status().generation,
        submissionId: 'sub-pkg-reopen-rejected',
        kind: 'reopen',
        value: { stage: 'plan-approved', words: 'rejected on package-only session' },
      }),
    );
    expect(badPkgAct).toEqual({
      ok: false,
      error: { code: 'JOB_ACT_INVALID', message: 'JOB_ACT_INVALID' },
    });
  } finally {
    await pkgFixture.close();
  }

  // Part B: record-and-package host lifecycle for reopen ask, refusals, freshness, and verbatim act@4 fetch
  const scratch = await mkdtemp(join(realpathSync(tmpdir()), 'review-586-live-host-'));
  const root = join(scratch, 'project');
  const stateDir = join(scratch, 'state');
  await mkdir(root, { recursive: true });

  const archivePath = new URL('./fixtures/create-pre-rig/2-rigging-answers.tar.gz', import.meta.url).pathname;
  const sidecarPath = new URL('./fixtures/create-pre-rig/2-rigging-answers.json', import.meta.url).pathname;
  const archiveBytes = await readFile(archivePath);
  const extracted = Bun.spawnSync(['tar', '-xzf', '-', '-C', root], { stdin: archiveBytes });
  expect(extracted.exitCode).toBe(0);

  const sidecar = JSON.parse(await readFile(sidecarPath, 'utf8')) as {
    project_sha256: string;
    files: { path: string; sha256: string }[];
  };
  const originalProjectBytes = await readFile(join(root, 'project.json'));
  const projectSha = createHash('sha256').update(originalProjectBytes).digest('hex');
  expect(projectSha).toBe(sidecar.project_sha256);

  const projectDoc = JSON.parse(originalProjectBytes.toString('utf8')) as {
    name: string;
    inputs: { path: string; sha256: string }[];
    plan: { steps: { id: string; [key: string]: unknown }[] };
    signoffs: { stage: string; steps?: string[]; step_hashes?: Record<string, string> }[];
  };
  const planApprovedSignoff = projectDoc.signoffs.find(item => item.stage === 'plan-approved')!;
  const planSteps = projectDoc.plan.steps.map(step => ({
    id: step.id,
    hash:
      planApprovedSignoff.step_hashes?.[step.id] ??
      createHash('sha256').update(JSON.stringify(step)).digest('hex'),
  }));
  const closureFiles = sidecar.files
    .filter(f => f.path === 'project.json' || f.path.startsWith('inputs/') || f.path.startsWith('evidence/'))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const createInputs = projectDoc.inputs.map(({ path, sha256 }) => ({ path, sha256 }));
  const partsIdentity: RecordPartsIdentity = {
    name: '@rig-c/parts',
    version: '2.25.1',
    integrity: 'sha512-create-project-record-parts-586',
  };

  let tamperContextOnFinalize = false;
  const readRecordPublished = (async (input: publicJobHost.JobRecordReaderInput) => {
    const currentProjectBytes = await readFile(join(input.root, input.record.path));
    const currentSha = createHash('sha256').update(currentProjectBytes).digest('hex');
    if (currentSha !== input.record.sha256) {
      throw new Error('Project record hash mismatch');
    }
    if (input.result.kind === 'option-set') {
      const optionContext: OptionContext = {
        label: `${projectDoc.name}:${input.result.questionId}`,
        parts: input.parts ?? partsIdentity,
        inputs: createInputs,
        files: closureFiles,
        plan: null,
        subjects: [
          {
            kind: 'interview-picks',
            questionId: input.result.questionId,
            setId: input.result.setId,
          },
        ],
      };
      return optionContext;
    }
    const planContext: PlanContext = {
      label: tamperContextOnFinalize ? `${projectDoc.name}-drifted` : projectDoc.name,
      parts: input.parts ?? partsIdentity,
      inputs: createInputs,
      files: closureFiles,
      plan: { steps: planSteps },
      subjects: [
        { kind: 'checkpoint', checkpointId: 'seethrough' },
        { kind: 'signoff', stage: 'plan-approved' },
        { kind: 'reopen', stage: 'plan-approved' },
        { kind: 'reopen', stage: 'design-interview' },
      ],
    };
    return planContext;
  }) as publicJobHost.JobRecordPublicationReader;

  let consumerGrant: { jobId: string; fetchCapability: string; origin: string } | null = null;
  const host = await startJobHost({
    root,
    stateDir,
    fingerprint: 'e'.repeat(64),
    reviewer: { id: 'reviewer-live-586', role: 'owner' },
    publicationMode: 'record-and-package',
    readerId: HOST_JOB_RECORD_READER_ID,
    readPublished: async () => {
      throw new Error('Unexpected package reader call on record publication');
    },
    readRecordPublished,
    bindingId: 'record-writer-586/1',
    installWriterBinding: grant => {
      consumerGrant = grant;
    },
  });

  try {
    expect(consumerGrant).not.toBeNull();
    const credentials = host.session.hostCredentials();
    let seq = 0;
    const callApi = async (body: Record<string, unknown>, token = credentials.agent, accept?: string) =>
      host.ports.handleJobApi(
        new Request(`${host.origin}/jobs/${host.session.jobId}/api`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
            ...(accept ? { Accept: accept } : {}),
          },
          body: JSON.stringify(body),
        }),
      );

    // 1. Publish option-set and verify the removed ask verb refuses on an option-set
    const pubOptRes = await callApi({
      schema: HOST_JOB_API_V3_SCHEMA,
      jobId: host.session.jobId,
      requestId: `req-586-${++seq}`,
      verb: 'publish',
      expectedGeneration: host.session.status().generation,
      idempotencyKey: 'pub-opt-586',
      result: { kind: 'option-set', questionId: 'bones', setId: 'chain-bones' },
      freeze: {
        kind: 'producer-held',
        holdId: 'hold-opt-586',
        record: { path: 'project.json', sha256: projectSha },
      },
    });
    expect(pubOptRes.status).toBe(200);
    const optPub = ((await pubOptRes.json()) as { value: publicJobHost.JobPublicationV3 }).value;

    const badOptReopenAsk = await callApi({
      schema: HOST_JOB_API_V3_SCHEMA,
      jobId: host.session.jobId,
      requestId: `req-586-${++seq}`,
      verb: 'ask',
      expectedGeneration: host.session.status().generation,
      idempotencyKey: 'ask-opt-reopen-586',
      publicationId: optPub.publicationId,
      subject: { kind: 'reopen', stage: 'plan-approved' },
    });
    expect(badOptReopenAsk.status).toBe(400);
    expect(await badOptReopenAsk.json()).toMatchObject({
      schema: HOST_JOB_API_V3_SCHEMA,
      ok: false,
      error: { code: 'JOB_REQUEST_INVALID', message: 'Unknown job verb: ask' },
    });

    // 2. Publish plan with declared reopen stages ['plan-approved', 'design-interview']
    const pubPlanRes = await callApi({
      schema: HOST_JOB_API_V3_SCHEMA,
      jobId: host.session.jobId,
      requestId: `req-586-${++seq}`,
      verb: 'publish',
      expectedGeneration: host.session.status().generation,
      idempotencyKey: 'pub-plan-586',
      result: { kind: 'plan' },
      freeze: {
        kind: 'producer-held',
        holdId: 'hold-plan-586',
        record: { path: 'project.json', sha256: projectSha },
      },
    });
    expect(pubPlanRes.status).toBe(200);
    const planPub = ((await pubPlanRes.json()) as { value: publicJobHost.JobPublicationV3 }).value;
    const planSource = planPub.source as JobPlanSource;
    expect(planSource.subjects).toContainEqual({ kind: 'reopen', stage: 'plan-approved' });
    expect(planSource.subjects).toContainEqual({ kind: 'reopen', stage: 'design-interview' });

    // 3. Both undeclared and declared reopen stages receive the same removed-verb refusal
    for (const stage of ['post-interview', 'plan-approved', 'design-interview'] as const) {
      const beforeGen = host.session.status().generation;
      const askRes = await callApi({
        schema: HOST_JOB_API_V3_SCHEMA,
        jobId: host.session.jobId,
        requestId: `req-586-${++seq}`,
        verb: 'ask',
        expectedGeneration: beforeGen,
        idempotencyKey: `ask-reopen-refused-${stage}`,
        publicationId: planPub.publicationId,
        subject: { kind: 'reopen', stage },
      });
      expect(askRes.status).toBe(400);
      expect(await askRes.json()).toMatchObject({
        schema: HOST_JOB_API_V3_SCHEMA,
        ok: false,
        error: { code: 'JOB_REQUEST_INVALID', message: 'Unknown job verb: ask' },
      });
      expect(host.session.status().generation).toBe(beforeGen);
    }

    // 4. Stored reopen act@4 records with declared reopen subjects still decode unchanged via parseRecordAct (#989 Bar 3)
    for (const item of [
      { stage: 'plan-approved', words: '' },
      { stage: 'design-interview', words: '  \n\t  ' },
      { stage: 'plan-approved', words: 'Reopen plan-approved from live host\nsecond line' },
    ] as const) {
      const storedAct = {
        schema: HOST_JOB_RECORD_ACT_SCHEMA,
        actId: `act-stored-${item.stage}-${item.words.length}`,
        jobId: host.session.jobId,
        askId: `ask-stored-${item.stage}`,
        publicationId: planPub.publicationId,
        kind: 'reopen' as const,
        authority: {
          actor: 'human' as const,
          channel: 'review-ui' as const,
          reviewer: { id: 'reviewer-live-586', role: 'owner' as const },
        },
        at: '2026-11-09T09:00:00.000Z',
        source: planSource,
        value: { stage: item.stage, words: item.words },
      };
      expect(parseRecordActFromHost(storedAct)).toEqual(storedAct);
    }
  } finally {
    host.stop();
    await rm(scratch, { recursive: true, force: true });
  }
});
