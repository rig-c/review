import type { Feedback } from '../src/session.ts';
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'bun:test';
import { feedbackItemComments } from '../src/stage-comment.ts';
import backdropPins from './fixtures/record-backdrop-rig-pins-1068.json';
import { parseCommentsAct } from '../src/job-api.ts';
import { seedHistoricalCheckpointAct } from './helpers/historical-checkpoint-act.ts';
import { seedHistoricalPicksAct } from './helpers/historical-picks-act.ts';
import { runRecordBrowserPreflightSetupCheck } from './job-record-browser.ts';
import * as publicJobHost from '@rig-c/review/job-host';
import {
  JOB_API_V3_SCHEMA as HOST_JOB_API_V3_SCHEMA,
  JOB_RECORD_ACT_SCHEMA as HOST_JOB_RECORD_ACT_SCHEMA,
  JOB_RECORD_READER_ID as HOST_JOB_RECORD_READER_ID,
  parseRecordAct as parseRecordActFromHost,
  startJobHost,
  type JobActV3,
  type JobFetchActRequestV3,
  type JobPlanSource,
  type JobRecordAct,
  type JobRecordHostHooks,
} from '@rig-c/review/job-host';
import {
  JOB_CAPABILITIES_V3,
  type OptionContext,
  type PlanContext,
  type RecordPartsIdentity,
} from '../src/job-contract.ts';

// Archive-backed reader-double evidence using 2-rigging-answers.tar.gz with a local
// readRecordPublished double and synthetic parts integrity (distinct from official
// installed Create reader/consumer conformance in Create #278 and Create #317).
test('#588 archive-backed reader-double evidence: host started with readRecordPublished serves a Create project archive under job-api@3, reads historical checkpoint and signoff subjects, fetches rig-review/act@4 acts via parseRecordAct, and refuses undeclared subjects by name', async () => {
  // jscpd:ignore-start -- isolated #588 archive extraction and synthetic readRecordPublished double kept per test case
  const scratch = await mkdtemp(join(realpathSync(tmpdir()), 'review-588-create-record-'));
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
  const projectBytes = await readFile(join(root, 'project.json'));
  const projectSha = createHash('sha256').update(projectBytes).digest('hex');
  expect(projectSha).toBe(sidecar.project_sha256);

  const projectDoc = JSON.parse(projectBytes.toString('utf8')) as {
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
  expect(planSteps.slice(0, 2).map(s => s.id)).toEqual(['seethrough', 'assemble']);

  const closureFiles = sidecar.files
    .filter(f => f.path === 'project.json' || f.path.startsWith('inputs/') || f.path.startsWith('evidence/'))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const createInputs = projectDoc.inputs.map(({ path, sha256 }) => ({ path, sha256 }));
  const partsIdentity: RecordPartsIdentity = {
    name: '@rig-c/parts',
    version: '2.25.1',
    integrity: 'sha512-create-project-record-parts',
  };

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
      label: projectDoc.name,
      // jscpd:ignore-end
      parts: input.parts ?? partsIdentity,
      inputs: createInputs,
      files: closureFiles,
      plan: { steps: planSteps },
      subjects: [
        { kind: 'checkpoint', checkpointId: 'seethrough' },
        { kind: 'checkpoint', checkpointId: 'assemble' },
        { kind: 'signoff', stage: 'plan-approved' },
        { kind: 'signoff', stage: 'rigging-interview' },
      ],
    };
    return planContext;
  }) as publicJobHost.JobRecordPublicationReader;

  const hooks: JobRecordHostHooks = {
    publicationMode: 'record-and-package',
    readerId: HOST_JOB_RECORD_READER_ID,
    readPublished: async () => {
      throw new Error('Unexpected package reader call on record publication');
    },
    readRecordPublished,
  };

  let consumerGrant: { jobId: string; fetchCapability: string; origin: string } | null = null;
  const host = await startJobHost({
    root,
    stateDir,
    fingerprint: 'f'.repeat(64),
    reviewer: { id: 'reviewer-create-588', role: 'owner' },
    ...hooks,
    bindingId: 'record-writer/1',
    installWriterBinding: grant => {
      consumerGrant = grant;
    },
  });

  try {
    expect(consumerGrant).not.toBeNull();
    const credentials = host.session.hostCredentials();
    let seq = 0;
    const callApi = async (body: Record<string, unknown>, token = credentials.agent, accept?: string) => {
      return host.ports.handleJobApi(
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
    };

    // 1. next over job-api@3 reports record capabilities
    const nextInitialRes = await callApi({
      schema: HOST_JOB_API_V3_SCHEMA,
      jobId: host.session.jobId,
      requestId: `req-${++seq}`,
      verb: 'next',
      after: null,
      waitMs: 0,
    });
    expect(nextInitialRes.status).toBe(200);
    const nextInitialJson = await nextInitialRes.json();
    expect(nextInitialJson).toMatchObject({
      schema: HOST_JOB_API_V3_SCHEMA,
      verb: 'next',
      jobId: host.session.jobId,
      ok: true,
      value: {
        status: 'timeout',
        capabilities: JOB_CAPABILITIES_V3,
        events: [],
      },
    });

    // 2. Publish plan record publication from the Create project over job-api@3
    const publishPlanRes = await callApi({
      schema: HOST_JOB_API_V3_SCHEMA,
      jobId: host.session.jobId,
      requestId: `req-${++seq}`,
      verb: 'publish',
      expectedGeneration: 0,
      idempotencyKey: 'publish-create-plan-1',
      result: { kind: 'plan' },
      freeze: {
        kind: 'producer-held',
        holdId: 'hold-create-plan-1',
        record: { path: 'project.json', sha256: projectSha },
      },
    });
    expect(publishPlanRes.status).toBe(200);
    const publishPlanJson = await publishPlanRes.json();
    expect(publishPlanJson.schema).toBe(HOST_JOB_API_V3_SCHEMA);
    expect(publishPlanJson.ok).toBe(true);
    const planPublication = publishPlanJson.value as publicJobHost.JobPublicationV3;
    const planSource = planPublication.source as JobPlanSource;
    expect(planSource.subject).toBe('plan');
    expect(planSource.projectHash).toBe(projectSha);
    expect(planSource.plan.steps).toEqual(planSteps);

    // 3. The removed ask verb refuses undeclared subjects by name
    for (const undeclaredSubject of [
      { kind: 'checkpoint', checkpointId: 'undeclared_step' },
      { kind: 'signoff', stage: 'post-interview' },
      { kind: 'interview-picks', questionId: 'bones', setId: 'chain-bones' },
    ]) {
      const badAskRes = await callApi({
        schema: HOST_JOB_API_V3_SCHEMA,
        jobId: host.session.jobId,
        requestId: `req-${++seq}`,
        verb: 'ask',
        expectedGeneration: host.session.status().generation,
        idempotencyKey: `bad-ask-${seq}`,
        publicationId: planPublication.publicationId,
        subject: undeclaredSubject,
      });
      expect(badAskRes.status).toBe(400);
      const badAskJson = await badAskRes.json();
      expect(badAskJson).toMatchObject({
        schema: HOST_JOB_API_V3_SCHEMA,
        ok: false,
        error: { code: 'JOB_REQUEST_INVALID', message: 'Unknown job verb: ask' },
      });
    }

    // Acknowledge display of the plan publication
    const ackPlanRes = await host.ports.ackDisplayed(
      host.session.jobId,
      new Request(`${host.origin}/jobs/${host.session.jobId}/ui/displayed`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: host.origin,
          'X-Review-Capability': credentials.ui,
        },
        body: JSON.stringify({
          publicationId: planPublication.publicationId,
          pageId: 'page-create-plan',
          sourceHash: planPublication.source.sourceHash,
        }),
      }),
    );
    expect(ackPlanRes.ok).toBe(true);
    if (!ackPlanRes.ok) throw new Error(ackPlanRes.error.code);
    const displayedNonce = ackPlanRes.value.displayedNonce;

    // 4. Declared checkpoint subjects still parse on the published source (#1229), while fresh asks refuse JOB_REQUEST_INVALID,
    // fresh submissions refuse JOB_ACT_KIND_DISABLED, and stored rig-review/act@4 checkpoint acts fetch and validate over job-api@3.
    const askCheckpointRes = await callApi({
      schema: HOST_JOB_API_V3_SCHEMA,
      jobId: host.session.jobId,
      requestId: `req-${++seq}`,
      verb: 'ask',
      expectedGeneration: host.session.status().generation,
      idempotencyKey: 'ask-checkpoint-seethrough',
      publicationId: planPublication.publicationId,
      subject: { kind: 'checkpoint', checkpointId: 'seethrough' },
    });
    expect(askCheckpointRes.status).toBe(400);
    const askCheckpointJson = await askCheckpointRes.json();
    expect(askCheckpointJson).toMatchObject({
      schema: HOST_JOB_API_V3_SCHEMA,
      ok: false,
      error: { code: 'JOB_REQUEST_INVALID', message: 'Unknown job verb: ask' },
    });

    const replayGen = host.session.status().generation;
    const finalizedCheckpointAct = seedHistoricalCheckpointAct(host.session, {
      publicationId: planPublication.publicationId,
      pageId: 'page-create-plan',
      displayedNonce,
      expectedGeneration: replayGen,
      submissionId: 'sub-checkpoint-seethrough',
      checkpointId: 'seethrough',
      value: {
        checkpointId: 'seethrough',
        outcome: 'pass',
        words: 'Seethrough checkpoint verified.',
      },
    }) as JobRecordAct;
    expect(finalizedCheckpointAct.schema).toBe(HOST_JOB_RECORD_ACT_SCHEMA);
    const checkpointAsk = { askId: finalizedCheckpointAct.askId };

    const freshCheckpointActRes = await host.ports.commitUIAct(
      host.session.jobId,
      new Request(`${host.origin}/jobs/${host.session.jobId}/ui/acts`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: host.origin,
          'X-Review-Capability': credentials.ui,
        },
        body: JSON.stringify({
          publicationId: planPublication.publicationId,
          askId: checkpointAsk.askId,
          pageId: 'page-create-plan',
          displayedNonce,
          expectedGeneration: host.session.status().generation,
          submissionId: 'sub-fresh-checkpoint',
          kind: 'checkpoint',
          value: {
            checkpointId: 'seethrough',
            outcome: 'pass',
            words: 'Fresh checkpoint refused',
          },
        }),
      }),
    );
    expect(freshCheckpointActRes).toEqual({
      ok: false,
      error: { code: 'JOB_ACT_KIND_DISABLED', message: 'JOB_ACT_KIND_DISABLED' },
    });

    const fetchCheckpointReq: JobFetchActRequestV3 = {
      schema: HOST_JOB_API_V3_SCHEMA,
      jobId: host.session.jobId,
      requestId: `req-${++seq}`,
      verb: 'fetch-act',
      actId: finalizedCheckpointAct.actId,
    };
    const fetchCheckpointRes = await callApi(fetchCheckpointReq, consumerGrant!.fetchCapability);
    expect(fetchCheckpointRes.status).toBe(200);
    const fetchCheckpointJson = await fetchCheckpointRes.json();
    expect(fetchCheckpointJson.schema).toBe(HOST_JOB_API_V3_SCHEMA);
    expect(fetchCheckpointJson.ok).toBe(true);
    const parsedCheckpointAct: JobActV3 = parseRecordActFromHost(fetchCheckpointJson.value);
    expect(parsedCheckpointAct).toEqual(finalizedCheckpointAct);
    expect(parsedCheckpointAct.kind).toBe('checkpoint');
    if (parsedCheckpointAct.kind === 'checkpoint') {
      expect(parsedCheckpointAct.value).toEqual({
        checkpointId: 'seethrough',
        planStepId: 'seethrough',
        outcome: 'pass',
        words: 'Seethrough checkpoint verified.',
      });
    }

    // Raw act export succeeds while PNG still export refuses JOB_STILL_UNAVAILABLE
    const rawCheckpointRes = await callApi(
      fetchCheckpointReq,
      consumerGrant!.fetchCapability,
      'application/vnd.rig-review.act+json',
    );
    expect(rawCheckpointRes.status).toBe(200);
    expect(parseRecordActFromHost(JSON.parse(await rawCheckpointRes.text()))).toEqual(finalizedCheckpointAct);

    const pngCheckpointRes = await callApi(fetchCheckpointReq, consumerGrant!.fetchCapability, 'image/png');
    expect(pngCheckpointRes.status).toBe(409);
    expect(await pngCheckpointRes.json()).toMatchObject({
      schema: HOST_JOB_API_V3_SCHEMA,
      ok: false,
      error: { code: 'JOB_STILL_UNAVAILABLE' },
    });

    // Undeclared subject inside a forged RecordAct also refuses JOB_ACT_INVALID via exported parseRecordAct
    expect(() =>
      parseRecordActFromHost({
        ...finalizedCheckpointAct,
        value: {
          checkpointId: 'undeclared_step',
          planStepId: 'undeclared_step',
          outcome: 'pass',
          words: '',
        },
      }),
    ).toThrow('JOB_ACT_INVALID');

    // 5. Declared signoff subjects still parse on the published source, while fresh asks refuse JOB_REQUEST_INVALID,
    // page submissions refuse JOB_ACT_KIND_DISABLED, and stored rig-review/act@4 signoff acts keep reading (#1227).
    if (planPublication.source.subject !== 'plan') throw new Error('Expected plan source');
    expect(planPublication.source.subjects).toContainEqual({ kind: 'signoff', stage: 'rigging-interview' });
    const generationBeforeSignoff = host.session.status().generation;
    const askSignoffRes = await callApi({
      schema: HOST_JOB_API_V3_SCHEMA,
      jobId: host.session.jobId,
      requestId: `req-${++seq}`,
      verb: 'ask',
      expectedGeneration: generationBeforeSignoff,
      idempotencyKey: 'ask-signoff-rigging-interview',
      publicationId: planPublication.publicationId,
      subject: { kind: 'signoff', stage: 'rigging-interview' },
    });
    expect(askSignoffRes.status).toBe(400);
    const askSignoffJson = await askSignoffRes.json();
    expect(askSignoffJson).toMatchObject({
      schema: HOST_JOB_API_V3_SCHEMA,
      ok: false,
      generation: generationBeforeSignoff,
      error: { code: 'JOB_REQUEST_INVALID', message: 'Unknown job verb: ask' },
    });

    const disabledSignoffActRes = await host.ports.commitUIAct(
      host.session.jobId,
      new Request(`${host.origin}/jobs/${host.session.jobId}/ui/acts`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: host.origin,
          'X-Review-Capability': credentials.ui,
        },
        body: JSON.stringify({
          publicationId: planPublication.publicationId,
          askId: checkpointAsk.askId,
          pageId: 'page-create-plan',
          displayedNonce,
          expectedGeneration: host.session.status().generation,
          submissionId: 'sub-signoff-rigging-interview',
          kind: 'signoff',
          value: {
            stage: 'rigging-interview',
            decision: 'approved',
            words: 'Approve rigging-interview plan.\n',
          },
        }),
      }),
    );
    expect(disabledSignoffActRes).toEqual({
      ok: false,
      error: { code: 'JOB_ACT_KIND_DISABLED', message: 'JOB_ACT_KIND_DISABLED' },
    });

    const historicalSignoffAct = parseRecordActFromHost({
      schema: HOST_JOB_RECORD_ACT_SCHEMA,
      actId: 'historical-signoff-act',
      jobId: host.session.jobId,
      askId: 'historical-signoff-ask',
      publicationId: planPublication.publicationId,
      kind: 'signoff',
      authority: finalizedCheckpointAct.authority,
      at: finalizedCheckpointAct.at,
      source: finalizedCheckpointAct.source,
      value: {
        stage: 'rigging-interview',
        decision: 'approved',
        words: 'Approve rigging-interview plan.\n',
      },
    });
    expect(historicalSignoffAct.kind).toBe('signoff');
    if (historicalSignoffAct.kind === 'signoff') {
      expect(historicalSignoffAct.value).toEqual({
        stage: 'rigging-interview',
        decision: 'approved',
        words: 'Approve rigging-interview plan.\n',
      });
    }

    // 6. Publish option-set record publication from the same Create project and finalize interview-picks
    const publishOptionRes = await callApi({
      schema: HOST_JOB_API_V3_SCHEMA,
      jobId: host.session.jobId,
      requestId: `req-${++seq}`,
      verb: 'publish',
      expectedGeneration: host.session.status().generation,
      idempotencyKey: 'publish-create-option-bones',
      result: { kind: 'option-set', questionId: 'bones', setId: 'chain-bones' },
      freeze: {
        kind: 'producer-held',
        holdId: 'hold-create-option-bones',
        record: { path: 'project.json', sha256: projectSha },
      },
    });
    expect(publishOptionRes.status).toBe(200);
    const publishOptionJson = await publishOptionRes.json();
    expect(publishOptionJson.schema).toBe(HOST_JOB_API_V3_SCHEMA);
    expect(publishOptionJson.ok).toBe(true);
    const optionPublication = publishOptionJson.value as publicJobHost.JobPublicationV3;
    expect(optionPublication.source.subject).toBe('option-set');

    const ackOptionRes = await host.ports.ackDisplayed(
      host.session.jobId,
      new Request(`${host.origin}/jobs/${host.session.jobId}/ui/displayed`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: host.origin,
          'X-Review-Capability': credentials.ui,
        },
        body: JSON.stringify({
          publicationId: optionPublication.publicationId,
          pageId: 'page-create-option',
          sourceHash: optionPublication.source.sourceHash,
        }),
      }),
    );
    expect(ackOptionRes.ok).toBe(true);
    if (!ackOptionRes.ok) throw new Error(ackOptionRes.error.code);

    // #1230: a fresh picks ask on the declared set refuses by name; the publication itself still parses.
    const askOptionRes = await callApi({
      schema: HOST_JOB_API_V3_SCHEMA,
      jobId: host.session.jobId,
      requestId: `req-${++seq}`,
      verb: 'ask',
      expectedGeneration: host.session.status().generation,
      idempotencyKey: 'ask-option-bones',
      publicationId: optionPublication.publicationId,
      subject: { kind: 'interview-picks', questionId: 'bones', setId: 'chain-bones' },
    });
    expect(askOptionRes.status).toBe(400);
    expect(await askOptionRes.json()).toMatchObject({ ok: false, error: { code: 'JOB_REQUEST_INVALID', message: 'Unknown job verb: ask' } });

    const [rigPoint] = feedbackItemComments(backdropPins.rows as unknown as Feedback[]);
    const referencePoint = structuredClone(rigPoint!);
    const mark = (referencePoint.anchor.context as {comment: Record<string, unknown>}).comment;
    Object.assign(mark, {viewport: 'reference', referenceId: 'inputs/reference.png', referenceHash: 'f'.repeat(64)});
    referencePoint.text = 'Point · 점';
    referencePoint.anchor = {...referencePoint.anchor, id: 'reference-point'};
    const sha256 = 'a'.repeat(64);
    const crop = {path: `comment-crops/${sha256}.png`, sha256, width: 2, height: 3};
    const region = {text: 'Region · 영역', anchor: {name: 'reference.png',
      imageRegion: {x: 1, y: 2, width: 2, height: 3}, crop, nativeCrop: crop}};
    const comments = [referencePoint, region, {text: '  First line\n둘째 줄  '}, rigPoint!];
    const optionValue = {
      questionId: 'bones',
      selections: [
        { itemId: 'chains', optionId: 'keep', otherText: null },
        { itemId: 'placement', optionId: 'keep', otherText: null },
        { itemId: 'length', optionId: 'keep', otherText: null },
      ],
      note: 'Keep synthetic bones options.', comments,
    };
    // Committed before the refusal (Review 4.21.0 or earlier).
    const committedGeneration = host.session.status().generation;
    const finalizedOptionAct = seedHistoricalPicksAct(host.session, {
      publicationId: optionPublication.publicationId, pageId: 'page-create-option',
      displayedNonce: ackOptionRes.value.displayedNonce, expectedGeneration: committedGeneration,
      submissionId: 'sub-option-bones', value: optionValue, questionId: 'bones', setId: 'chain-bones', optionSetSha256: '',
    }) as unknown as JobActV3;
    const submission = (submissionId: string) => JSON.stringify({
      publicationId: optionPublication.publicationId,
      askId: finalizedOptionAct.askId,
      pageId: 'page-create-option',
      displayedNonce: ackOptionRes.value.displayedNonce,
      expectedGeneration: committedGeneration,
      submissionId,
      kind: 'interview-picks',
      value: optionValue,
    });
    const commit = (submissionId = 'sub-option-bones') => host.ports.commitUIAct(
      host.session.jobId,
      new Request(`${host.origin}/jobs/${host.session.jobId}/ui/acts`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: host.origin,
          'X-Review-Capability': credentials.ui,
        },
        body: submission(submissionId),
      }),
    );
    const parsed = parseCommentsAct(finalizedOptionAct);
    expect(parsed.kind).toBe('interview-picks');
    expect(JSON.stringify(parsed.value.comments)).toBe(JSON.stringify(comments));
    expect(JSON.stringify(parsed)).toBe(JSON.stringify(finalizedOptionAct));
    const replay = await commit();
    if (!replay.ok) throw new Error(replay.error.code);
    expect(JSON.stringify(replay.value)).toBe(JSON.stringify(finalizedOptionAct));
    expect(await commit('sub-option-bones-fresh')).toMatchObject({ ok: false, error: { code: 'JOB_ACT_KIND_DISABLED' } });
    const fetchOptionRes = await callApi(
      {
        schema: HOST_JOB_API_V3_SCHEMA,
        jobId: host.session.jobId,
        requestId: `req-${++seq}`,
        verb: 'fetch-act',
        actId: finalizedOptionAct.actId,
      },
      consumerGrant!.fetchCapability,
      'application/vnd.rig-review.act+json',
    );
    expect(fetchOptionRes.status).toBe(200);
    expect(await fetchOptionRes.text()).toBe(JSON.stringify(finalizedOptionAct));

    // 7. Close over job-api@3 succeeds and revokes consumer fetch
    const closeRes = await callApi({
      schema: HOST_JOB_API_V3_SCHEMA,
      jobId: host.session.jobId,
      requestId: `req-${++seq}`,
      verb: 'close',
      expectedGeneration: host.session.status().generation,
      idempotencyKey: 'close-create-record-job',
      reason: 'completed record review',
    });
    expect(closeRes.status).toBe(200);
    expect(await closeRes.json()).toMatchObject({
      schema: HOST_JOB_API_V3_SCHEMA,
      verb: 'close',
      ok: true,
      value: { status: 'closed' },
    });

    const postCloseFetchRes = await callApi(fetchCheckpointReq, consumerGrant!.fetchCapability);
    expect(postCloseFetchRes.status).toBe(409);
    expect(await postCloseFetchRes.json()).toMatchObject({
      schema: HOST_JOB_API_V3_SCHEMA,
      ok: false,
      error: { code: 'JOB_CLOSED' },
    });
  } finally {
    host.stop();
    await rm(scratch, { recursive: true, force: true });
  }
});

test('#588 browser packet preflight: shared archive reader fixture passes non-browser publish and retired-verb setup check with duplicate-free closureFiles', async () => {
  await runRecordBrowserPreflightSetupCheck();
});
