import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'bun:test';
import {
  createJobWindow,
  createJobWindowTransport,
  jobWindowAccess,
  prepareJobForms,
  prepareJobInspection,
} from '../web/job-session.ts';
import * as publicJobHost from '@rig-c/review/job-host';
import {
  JOB_API_V3_SCHEMA as HOST_JOB_API_V3_SCHEMA,
  JOB_RECORD_READER_ID as HOST_JOB_RECORD_READER_ID,
  startJobHost,
} from '@rig-c/review/job-host';
import { type OptionContext, type PlanContext, type RecordPartsIdentity } from '../src/job-contract.ts';
import { sha } from './helpers/job-record-contract-fixture.ts';

test('#588 normal owner URL model-free record inspection: retainedPublicationRoutes and prepareJobInspection prepare option-set and plan record publications without fabricated package/model metadata and finalize act@4 through createJobWindow', async () => {
  // jscpd:ignore-start -- isolated #588 owner-window archive extraction and plan/parts closure setup kept per test case
  const scratch = await mkdtemp(join(realpathSync(tmpdir()), 'review-588-owner-window-'));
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
  const closureFiles = sidecar.files
    .filter(f => f.path === 'project.json' || f.path.startsWith('inputs/') || f.path.startsWith('evidence/'))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const createInputs = projectDoc.inputs.map(({ path, sha256 }) => ({ path, sha256 }));
  const partsIdentity: RecordPartsIdentity = {
    name: '@rig-c/parts',
    version: '2.25.1',
    integrity: 'sha512-create-project-record-parts',
  };
  // jscpd:ignore-end

  const readRecordPublished = (async (input: publicJobHost.JobRecordReaderInput) => {
    if (input.result.kind === 'option-set') {
      return {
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
      } satisfies OptionContext;
    }
    return {
      label: projectDoc.name,
      parts: input.parts ?? partsIdentity,
      inputs: createInputs,
      files: closureFiles,
      plan: { steps: planSteps },
      subjects: [
        { kind: 'checkpoint', checkpointId: 'seethrough' },
        { kind: 'signoff', stage: 'rigging-interview' },
      ],
    } satisfies PlanContext;
  }) as publicJobHost.JobRecordPublicationReader;

  const host = await startJobHost({
    root,
    stateDir,
    fingerprint: 'd'.repeat(64),
    reviewer: { id: 'reviewer-owner-window', role: 'owner' },
    publicationMode: 'record-and-package',
    readerId: HOST_JOB_RECORD_READER_ID,
    readRecordPublished,
    bindingId: 'record-writer/1',
    installWriterBinding: () => {},
  });

  const savedLocation = Object.getOwnPropertyDescriptor(globalThis, 'location');
  const savedDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  try {
    Object.defineProperty(globalThis, 'location', {
      value: new URL(host.ownerUrl),
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'document', {
      value: { createElement: () => ({ id: '' }) },
      configurable: true,
      writable: true,
    });

    const credentials = host.session.hostCredentials();
    let seq = 0;
    const callApi = async (body: Record<string, unknown>, token = credentials.agent) =>
      host.ports.handleJobApi(
        new Request(`${host.origin}/jobs/${host.session.jobId}/api`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(body),
        }),
      );

    // 1. Publish plan record and verify fresh checkpoint (#1229) and signoff (#1227) asks refuse JOB_REQUEST_INVALID
    const pubPlanRes = await callApi({
      schema: HOST_JOB_API_V3_SCHEMA,
      jobId: host.session.jobId,
      requestId: `req-${++seq}`,
      verb: 'publish',
      expectedGeneration: 0,
      idempotencyKey: 'window-publish-plan',
      result: { kind: 'plan' },
      freeze: {
        kind: 'producer-held',
        holdId: 'hold-window-plan',
        record: { path: 'project.json', sha256: projectSha },
      },
    });
    const planPublication = (await pubPlanRes.json()).value as publicJobHost.JobPublicationV3;

    const askCpRes = await callApi({
      schema: HOST_JOB_API_V3_SCHEMA,
      jobId: host.session.jobId,
      requestId: `req-${++seq}`,
      verb: 'ask',
      expectedGeneration: host.session.status().generation,
      idempotencyKey: 'window-ask-cp',
      publicationId: planPublication.publicationId,
      subject: { kind: 'checkpoint', checkpointId: 'seethrough' },
    });
    expect(askCpRes.status).toBe(400);
    expect(await askCpRes.json()).toMatchObject({
      schema: HOST_JOB_API_V3_SCHEMA,
      ok: false,
      error: { code: 'JOB_REQUEST_INVALID', message: 'Unknown job verb: ask' },
    });

    const askSignoffRes = await callApi({
      schema: HOST_JOB_API_V3_SCHEMA,
      jobId: host.session.jobId,
      requestId: `req-${++seq}`,
      verb: 'ask',
      expectedGeneration: host.session.status().generation,
      idempotencyKey: 'window-ask-signoff',
      publicationId: planPublication.publicationId,
      subject: { kind: 'signoff', stage: 'rigging-interview' },
    });
    expect(askSignoffRes.status).toBe(400);
    expect(await askSignoffRes.json()).toMatchObject({
      schema: HOST_JOB_API_V3_SCHEMA,
      ok: false,
      error: { code: 'JOB_REQUEST_INVALID', message: 'Unknown job verb: ask' },
    });

    // 2. Drive normal owner URL access -> transport -> createJobWindow -> prepareJobInspection -> comment-only act@10 submit
    const slots = new Map<string, string>();
    const access = jobWindowAccess(
      host.ownerUrl,
      {
        getItem: key => slots.get(key) ?? null,
        setItem: (key, val) => {
          slots.set(key, val);
        },
      },
      () => {},
    );
    expect(access.capability).toBe(credentials.ui);

    const ownerFetcher: typeof fetch = Object.assign(
      (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' || input instanceof URL ? new URL(input, host.origin).href : input.url;
        const headers = new Headers(init?.headers);
        if (!headers.has('Origin') && init?.method === 'POST') {
          headers.set('Origin', host.origin);
        }
        return fetch(url, { ...init, headers });
      },
      { preconnect: fetch.preconnect },
    );
    const transport = createJobWindowTransport(access, ownerFetcher);

    // Direct check of the retainedPublicationRoutes api/review response: no fabricated manifest or package
    const displayResult = await transport.readPublication(planPublication.publicationId);
    expect(displayResult.ok).toBe(true);
    if (!displayResult.ok) throw new Error(displayResult.error.code);
    const reviewRouteRes = await fetch(`${host.origin}${displayResult.value.routes.apiBase}review`);
    expect(reviewRouteRes.status).toBe(200);
    const reviewMetadata = await reviewRouteRes.json();
    expect(reviewMetadata.manifest).toBeUndefined();
    expect(reviewMetadata.reviewedSource).toBeUndefined();
    expect(reviewMetadata.recordSource).toEqual(planPublication.source);
    expect(reviewMetadata.capabilities).toEqual({
      playback: false,
      interview: false,
      preRig: false,
      modeling: false,
      motion: false,
      feedback: true,
      audio: false,
    });
    expect(reviewMetadata.feedbackCatalog).toEqual({ slots: null });

    type PreparedWindowView = {
      inspection: Awaited<ReturnType<typeof prepareJobInspection>>;
      forms: Map<string, { askId: string; kind: string }>;
    };
    let preparedPlanInspection: Awaited<ReturnType<typeof prepareJobInspection>> | null = null;
    let preparedPlanForms: Map<string, { askId: string; kind: string }> | null = null;
    const window = createJobWindow<PreparedWindowView>({
      jobId: host.session.jobId,
      pageId: 'owner-window-page-1',
      transport,
      adapter: {
        async prepare(display, signal): Promise<PreparedWindowView> {
          const inspection = await prepareJobInspection(display, signal);
          const forms = prepareJobForms(display, [], ask => ({ askId: ask.askId, kind: ask.subject.kind }));
          return { inspection, forms };
        },
        captureDraft: () => null,
        commit(prepared) {
          preparedPlanInspection = prepared.inspection;
          preparedPlanForms = prepared.forms;
          return {
            rollback() {},
            finalize() {},
          };
        },
        async painted() {},
        discard(prepared) {
          prepared.inspection.dispose();
        },
        changed() {},
      },
    });

    window.event({
      type: 'published',
      jobId: host.session.jobId,
      generation: planPublication.generation,
      cursor: 'c-1',
      publication: planPublication,
    });
    await window.settled();

    expect(window.state().error).toBeNull();
    expect(window.state().receipt?.publicationId).toBe(planPublication.publicationId);
    expect(preparedPlanInspection).not.toBeNull();
    const committedPlanInspection = preparedPlanInspection!;
    const committedPlanForms = preparedPlanForms!;
    expect(committedPlanInspection.player).toBeNull();
    expect(committedPlanInspection.assets).toBeNull();
    expect(committedPlanInspection.metadata.manifest).toBeUndefined();
    expect(committedPlanInspection.metadata.recordSource).toEqual(
      planPublication.source as publicJobHost.JobRecordSource,
    );
    expect(committedPlanForms.size).toBe(0);

    const receipt = window.state().receipt!;
    for (const [kind, value] of [
      ['signoff', { stage: 'rigging-interview', decision: 'approved', words: 'Approved via owner window' }],
      ['checkpoint', { checkpointId: 'seethrough', outcome: 'pass', words: 'Checked via owner window' }],
    ] as const) {
      const refused = await host.ports.commitUIAct(
        host.session.jobId,
        new Request(`${host.origin}/jobs/${host.session.jobId}/ui/acts`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: host.origin,
            'X-Review-Capability': host.session.hostCredentials().ui,
          },
          body: JSON.stringify({
            publicationId: planPublication.publicationId,
            askId: `legacy-${kind}-ask`,
            pageId: 'owner-window-page-1',
            displayedNonce: receipt.displayedNonce,
            expectedGeneration: host.session.status().generation,
            submissionId: `owner-window-${kind}-1`,
            kind,
            value,
          }),
        }),
      );
      expect(refused).toEqual({
        ok: false,
        error: { code: 'JOB_ACT_KIND_DISABLED', message: 'JOB_ACT_KIND_DISABLED' },
      });
    }

    const submitComments = await window.submit({
      publicationId: planPublication.publicationId,
      pageId: 'owner-window-page-1',
      displayedNonce: receipt.displayedNonce,
      expectedGeneration: window.state().generation,
      submissionId: 'owner-window-comments-1',
      kind: 'comments',
      value: { comments: [{ text: 'Checked via owner window' }] },
    });
    expect(submitComments.ok).toBe(true);
    if (!submitComments.ok) throw new Error(submitComments.error.code);
    expect(submitComments.value.schema).toBe('rig-review/act@10');

    // 3. Publish option-set record and verify prepareJobInspection loads retained interview questions
    const pubOptRes = await callApi({
      schema: HOST_JOB_API_V3_SCHEMA,
      jobId: host.session.jobId,
      requestId: `req-${++seq}`,
      verb: 'publish',
      expectedGeneration: host.session.status().generation,
      idempotencyKey: 'window-publish-opt',
      result: { kind: 'option-set', questionId: 'bones', setId: 'chain-bones' },
      freeze: {
        kind: 'producer-held',
        holdId: 'hold-window-opt',
        record: { path: 'project.json', sha256: projectSha },
      },
    });
    const optPublication = (await pubOptRes.json()).value as publicJobHost.JobPublicationV3;
    const optDisplayRes = await transport.readPublication(optPublication.publicationId);
    expect(optDisplayRes.ok).toBe(true);
    if (!optDisplayRes.ok) throw new Error(optDisplayRes.error.code);
    const optInspection = await prepareJobInspection(optDisplayRes.value, new AbortController().signal);
    expect(optInspection.metadata.manifest).toBeUndefined();
    expect(optInspection.metadata.recordSource).toEqual(
      optPublication.source as publicJobHost.JobRecordSource,
    );
    expect(optInspection.interview?.questions.map(q => q.set.id)).toEqual(['chain-bones']);
    optInspection.dispose();

    // 4. A model-less package reaches retained-publication lookup; a fabricated missing publication still refuses.
    window.event({
      type: 'published',
      jobId: host.session.jobId,
      generation: host.session.status().generation + 1,
      cursor: 'c-unavailable',
      publication: {
        publicationId: 'unavailable-pkg-pub',
        generation: host.session.status().generation + 1,
        previousPublicationId: null,
        label: 'Unavailable package model',
        instanceKey: sha('9'),
        visual: { status: 'unavailable', code: 'MODEL_UNAVAILABLE' },
        source: {
          sourceHash: sha('a'),
          projectHash: sha('b'),
          package: { id: 'pkg-id', revision: 'rev-1' },
          selector: { kind: 'rig', version: 1 },
          model: null,
          direction: null,
          optionSet: null,
          appliedResult: null,
          plan: null,
          parts: null,
        },
      },
    });
    await window.settled();
    expect(window.state().error).toBe('JOB_PUBLICATION_UNKNOWN');
    window.stop();
  } finally {
    if (savedLocation) Object.defineProperty(globalThis, 'location', savedLocation);
    else Reflect.deleteProperty(globalThis, 'location');
    if (savedDocument) Object.defineProperty(globalThis, 'document', savedDocument);
    else Reflect.deleteProperty(globalThis, 'document');
    host.stop();
    await rm(scratch, { recursive: true, force: true });
  }
});
