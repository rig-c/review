/** Ordinary Nova browser verification for model-free record mode (job-api@3 / act@4 and act@6) and package normal-entry regression. Run with --lang en or --lang ko. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  JOB_API_V3_SCHEMA,
  JOB_RECORD_ACT_SCHEMA,
  JOB_COMMENTS_ACT_SCHEMA,
  JOB_COMMENT_ONLY_ACT_SCHEMA,
  JOB_RECORD_READER_ID,
  parseRecordAct,
  parseCommentsAct,
  parseCommentOnlyAct,
  startJobHost,
  type JobApiResponseV3,
  type JobEventV3,
  type JobPublicationV3,
  type JobRecordAct,
  type JobCommentsAct,
  type JobCommentOnlyAct,
} from '@rig-c/review/job-host';
import { jobFixture, jobInputHashes } from './helpers/job-api-fixture.ts';
import { seedHistoricalCheckpointAct } from './helpers/historical-checkpoint-act.ts';
import { launchCdpSession, type InputCdpSession } from './parts-explorer-browser.ts';
import { prepareBrowserRecordArchiveFixture } from './helpers/job-record-browser-archive.ts';
import { checkRecordOptions } from './helpers/job-record-browser-options.ts';
import { checkPackageEntry } from './helpers/job-record-browser-package.ts';

import { runRecordBrowserPreflightSetupCheck } from './helpers/job-record-browser-preflight.ts';

export { runRecordBrowserPreflightSetupCheck };

async function runJobRecordBrowser(): Promise<void> {
const argument = (key: string) => {
  const index = Bun.argv.indexOf(key);
  return index < 0 ? undefined : Bun.argv[index + 1];
};
const requestedLanguage = argument('--lang') ?? 'en';
assert.ok(requestedLanguage === 'en' || requestedLanguage === 'ko');
const language = requestedLanguage;
const output = argument('--out') ?? `evidence/job-record-${language}`;
await mkdir(output, { recursive: true });

const scratch = await mkdtemp(join(realpathSync(tmpdir()), `review-job-record-browser-${language}-`));
const profile = join(scratch, 'chrome');
const recordRoot = join(scratch, 'record-project');
const recordState = join(scratch, 'record-state');
const { projectSha, planSteps, readerPhases, readRecordPublished } =
  await prepareBrowserRecordArchiveFixture(recordRoot);

const redact = (value: string) =>
  value
    .replace(/#cap=[a-f0-9]{64}/gi, '#cap=<redacted>')
    .replace(/"(?:displayedNonce|capability|fetchCapability|agentCapability)"\s*:\s*"[^"]+"/g, m =>
      m.replace(/: "[^"]+"$/, ': "<redacted>"'),
    );

const observations: Record<string, unknown> = {};
async function record(name: string, value: unknown) {
  observations[name] = value;
  await writeFile(join(output, 'observations.json'), redact(JSON.stringify(observations, null, 2)));
  console.log(`job-record ${language} ${name}`);
}

let recordHost: Awaited<ReturnType<typeof startJobHost>> | undefined;
let pkgHost: Awaited<ReturnType<typeof startJobHost>> | undefined;
let pkgFixture: Awaited<ReturnType<typeof jobFixture>> | undefined;
let page: InputCdpSession | undefined;
let control: ((method: string, params?: Record<string, unknown>) => Promise<unknown>) | undefined;
const reviewApiPayloads: { url: string; status: number; body: Record<string, unknown> }[] = [];
const interviewApiPayloads: { url: string; status: number; body: Record<string, unknown> }[] = [];
const resourceRequests = new Map<string, string>();
const browserExceptions: unknown[] = [];
const browserEvents: unknown[] = [];
const navigationUrls: string[] = [];

async function captureFailure(error: unknown) {
  const captureErrors: string[] = [];
  const failure = {
    message: error instanceof Error ? error.message : String(error),
    stack: error instanceof Error ? error.stack : undefined,
    browserEvents,
    browserExceptions,
    navigationUrls,
    reviewApiPayloads,
    interviewApiPayloads,
    captureErrors,
  };
  if (page) {
    try {
      const { html, ...state } = await page.evaluate<{
        html: string;
        url: string;
        title: string;
        readyState: string;
        notice: unknown;
        alerts: string[];
        bodyText: string;
      }>(`(()=>{
        const notice=document.querySelector('#message');
        return {
          html:document.documentElement.outerHTML,
          url:location.href,
          title:document.title,
          readyState:document.readyState,
          notice:notice?{text:notice.textContent,failed:notice.dataset.failed}:null,
          alerts:[...document.querySelectorAll('[role=alert]')].map(node=>node.textContent),
          bodyText:document.body.innerText
        };
      })()`);
      await writeFile(join(output, 'failure-dom.html'), redact(html));
      await writeFile(join(output, 'failure-state.json'), redact(JSON.stringify(state, null, 2)));
    } catch (captureError) {
      captureErrors.push('DOM ' + String(captureError));
    }
    try {
      await writeFile(join(output, 'failure.png'), await page.screenshot());
    } catch (captureError) {
      captureErrors.push('Screenshot ' + String(captureError));
    }
  }
  await writeFile(join(output, 'observations.json'), redact(JSON.stringify(observations, null, 2)));
  await writeFile(join(output, 'failure.json'), redact(JSON.stringify(failure, null, 2)));
}

async function until(check: () => Promise<boolean> | boolean, what: string): Promise<void> {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (await check()) return;
    await Bun.sleep(25);
  }
  throw new Error(`JOB_RECORD_BROWSER_WAIT_FAILED ${what}`);
}

async function wait(expression: string, what: string): Promise<void> {
  await until(() => page!.evaluate<boolean>(expression), what);
}

try {
  const beforeRecordHashes = await jobInputHashes(recordRoot);
  let consumerGrant: { jobId: string; origin: string; fetchCapability: string } | undefined;
  recordHost = await startJobHost({
    root: recordRoot,
    stateDir: recordState,
    fingerprint: 'a'.repeat(64),
    reviewer: { id: 'declared-record-owner', role: 'owner' },
    publicationMode: 'record-and-package',
    readRecordPublished,
    recordReaderId: JOB_RECORD_READER_ID,
    bindingId: 'synthetic-record-writer/1',
    installWriterBinding: binding => {
      consumerGrant = binding;
    },
  });
  assert.ok(consumerGrant && /^[a-f0-9]{64}$/.test(consumerGrant.fetchCapability));

  const agentToken = recordHost.session.hostCredentials().agent;
  async function callRecordApi(body: Record<string, unknown>, token = agentToken): Promise<JobApiResponseV3> {
    const response = await fetch(`${recordHost!.origin}/jobs/${recordHost!.session.jobId}/api`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        schema: JOB_API_V3_SCHEMA,
        jobId: recordHost!.session.jobId,
        requestId: randomUUID(),
        ...body,
      }),
    });
    assert.equal(response.status, 200);
    const json = (await response.json()) as JobApiResponseV3;
    assert.equal(json.schema, JOB_API_V3_SCHEMA);
    assert.equal(json.ok, true);
    return json;
  }

  page = await launchCdpSession(profile, {
    async onEvent(event, send) {
      if (event.sessionId) control = send;
      if (event.method === 'Runtime.exceptionThrown') {
        browserExceptions.push(event.params);
      }
      if (event.method === 'Runtime.exceptionThrown' || event.method === 'Network.loadingFailed') {
        browserEvents.push(event);
      }
      if (event.method === 'Network.responseReceived') {
        const response = event.params!.response as { url: string; status: number; mimeType: string };
        const requestId = event.params!.requestId as string;
        if (response.url.endsWith('/api/review') || response.url.endsWith('/api/interview')) {
          resourceRequests.set(requestId, response.url);
        }
      }
      if (event.method === 'Network.loadingFinished') {
        const requestId = event.params!.requestId as string;
        const url = resourceRequests.get(requestId);
        if (url && control) {
          try {
            const raw = (await control('Network.getResponseBody', { requestId })) as {
              body: string;
              base64Encoded: boolean;
            };
            const text = raw.base64Encoded ? Buffer.from(raw.body, 'base64').toString('utf8') : raw.body;
            const parsed = JSON.parse(text) as Record<string, unknown>;
            if (url.endsWith('/api/review')) reviewApiPayloads.push({ url, status: 200, body: parsed });
            else if (url.endsWith('/api/interview')) interviewApiPayloads.push({ url, status: 200, body: parsed });
          } catch {
            // Ignore body read races on closed connections.
          }
        }
      }
      if (event.method === 'Page.frameNavigated') {
        const frame = event.params?.frame as { parentId?: string; url?: string } | undefined;
        if (frame && !frame.parentId && frame.url?.startsWith('http://127.0.0.1:')) {
          navigationUrls.push(redact(frame.url));
        }
      }
    },
  });

  await page.setViewport(1600, 1000);
  assert.ok(control);
  await control('Network.enable', {});

  const ownerUrl = new URL(recordHost.ownerUrl);
  ownerUrl.searchParams.set('lang', language);
  await page.goto(ownerUrl.href);
  const documentSentinel = await page.evaluate<string>('globalThis.__jobRecordOwnerSentinel = crypto.randomUUID()');

  const { optionCommentText, existingNote } = await checkRecordOptions({
    page, wait, language, record, recordHost, callRecordApi, agentToken, projectSha, recordRoot, output,
  });

  // 2. Publish model-free plan via job-api@3 (still carrying signoff + reopen subjects) and ask checkpoint on the same standing owner window
  const pubPlan = await callRecordApi({
    verb: 'publish',
    expectedGeneration: recordHost.session.status().generation,
    idempotencyKey: 'browser-publish-plan',
    result: { kind: 'plan' },
    freeze: {
      kind: 'producer-held',
      holdId: 'hold-browser-plan',
      record: { path: 'project.json', sha256: projectSha },
    },
  });
  assert.ok(pubPlan.verb === 'publish' && pubPlan.ok);
  const planPublication = pubPlan.value as JobPublicationV3;
  assert.equal(planPublication.source.subject, 'plan');

  // #1229: fresh checkpoint asks refuse JOB_REQUEST_INVALID; the plan record renders in comment mode without a checkpoint form,
  // while historical checkpoint acts remain readable via consumer fetch-act and parseRecordAct.
  const askCpRes = await fetch(`${recordHost.origin}/jobs/${recordHost.session.jobId}/api`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${agentToken}` },
    body: JSON.stringify({
      schema: JOB_API_V3_SCHEMA,
      jobId: recordHost.session.jobId,
      requestId: randomUUID(),
      verb: 'ask',
      expectedGeneration: pubPlan.generation,
      idempotencyKey: 'browser-ask-checkpoint',
      publicationId: planPublication.publicationId,
      subject: { kind: 'checkpoint', checkpointId: 'seethrough' },
    }),
  });
  const askCp = (await askCpRes.json()) as JobApiResponseV3;

  const askSignoffRes = await fetch(`${recordHost.origin}/jobs/${recordHost.session.jobId}/api`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${agentToken}` },
    body: JSON.stringify({
      schema: JOB_API_V3_SCHEMA,
      jobId: recordHost.session.jobId,
      requestId: randomUUID(),
      verb: 'ask',
      expectedGeneration: pubPlan.generation,
      idempotencyKey: 'browser-ask-signoff',
      publicationId: planPublication.publicationId,
      subject: { kind: 'signoff', stage: 'rigging-interview' },
    }),
  });
  const askSignoff = (await askSignoffRes.json()) as JobApiResponseV3;

  const askReopenRes = await fetch(`${recordHost.origin}/jobs/${recordHost.session.jobId}/api`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${agentToken}` },
    body: JSON.stringify({
      schema: JOB_API_V3_SCHEMA,
      jobId: recordHost.session.jobId,
      requestId: randomUUID(),
      verb: 'ask',
      expectedGeneration: pubPlan.generation,
      idempotencyKey: 'browser-ask-reopen',
      publicationId: planPublication.publicationId,
      subject: { kind: 'reopen', stage: 'plan-approved' },
    }),
  });
  const askReopen = (await askReopenRes.json()) as JobApiResponseV3;

  await wait(
    `document.body.dataset.ready === 'true' &&
     document.getElementById('package-title')?.textContent===${JSON.stringify(planPublication.label)} &&
     !!document.getElementById('send-comments') && !document.getElementById('send-comments').hidden`,
    'plan displayed in comment mode on normal owner URL',
  );

  // #715 / #796 / #989 / #1227 / #1228 / #1229: shared title; declared checkpoint, reopen and signoff subjects render no form or button; new asks refuse.
  const planDom = await page.evaluate<{
    sentinel: string;
    lang: string;
    headerTitle: string;
    sourceBinding: Record<string, unknown>;
    stageHidden: boolean;
    rigCanvasCount: number;
    formCount: number;
    retiredRecordDomCount: number;
    reopenButtonCount: number;
    signoffButtonCount: number;
  }>(`(async()=>{
    const sourceBinding = await (await fetch(${JSON.stringify(`/jobs/${recordHost.session.jobId}/publications/${planPublication.publicationId}/instances/${planPublication.instanceKey}/api/review`)})).json().then(body=>body.recordSource);
    const stage = document.getElementById('stage-layout');
    const reopenButtons = [...document.querySelectorAll('button')].filter(
      b => b.dataset.jobText === 'job.reopen' || b.textContent === 'Reopen stage' || b.textContent === '단계 다시 열기',
    );
    const signoffButtons = [...document.querySelectorAll('button')].filter(
      b => b.dataset.jobText === 'job.signoff' || b.textContent === 'Save stage approval' || b.textContent === '단계 승인 저장',
    );
    return {
      sentinel: globalThis.__jobRecordOwnerSentinel,
      lang: document.documentElement.lang,
      headerTitle: document.querySelector('#package-title').textContent,
      sourceBinding,
      stageHidden: !!stage && (stage.hidden || getComputedStyle(stage).display === 'none'),
      rigCanvasCount: document.querySelectorAll('#rig-root canvas').length,
      formCount: document.querySelectorAll('form[data-job-ask]').length,
      retiredRecordDomCount: document.querySelectorAll('[id="job-record-asks"], [id="workspace-pending-record-ask"]').length,
      reopenButtonCount: reopenButtons.length,
      signoffButtonCount: signoffButtons.length,
    };
  })()`);

  assert.equal(planDom.sentinel, documentSentinel, 'standing owner window swapped without document reload');
  assert.equal(navigationUrls.length, 1);
  assert.equal(planDom.lang, language);
  assert.equal(planDom.headerTitle, planPublication.label);
  assert.deepEqual(planDom.sourceBinding, planPublication.source);
  assert.equal(
    planPublication.source.subjects.some(s => s.kind === 'checkpoint' && s.checkpointId === 'seethrough'),
    true,
    'plan publication still carries checkpoint subject',
  );
  assert.equal(
    planPublication.source.subjects.some(s => s.kind === 'reopen' && s.stage === 'plan-approved'),
    true,
    'plan publication still carries reopen subject',
  );
  assert.equal(
    planPublication.source.subjects.some(s => s.kind === 'signoff' && s.stage === 'rigging-interview'),
    true,
    'plan publication still carries signoff subject',
  );
  assert.equal(Object.hasOwn(planDom.sourceBinding, 'package'), false);
  assert.equal(Object.hasOwn(planDom.sourceBinding, 'model'), false);
  assert.equal(Object.hasOwn(planDom.sourceBinding, 'selector'), false);
  assert.equal(planPublication.source.record.sha256,projectSha);
  assert.equal(planDom.rigCanvasCount, 0);
  assert.equal(planDom.formCount, 0, '#1229: plan publication carrying checkpoint, reopen and signoff subjects renders no record form');
  assert.equal(planDom.retiredRecordDomCount, 0, '#1229: retired #job-record-asks and #workspace-pending-record-ask are absent');
  assert.equal(planDom.reopenButtonCount, 0, 'Bar 1: plan publication carrying reopen subjects renders no reopen button');
  assert.equal(planDom.signoffButtonCount, 0, '#1228: plan publication carrying signoff subjects renders no signoff button');
  assert.equal(askCpRes.status, 400, '#1229: new checkpoint ask returns HTTP 400');
  assert.equal(askCp.ok, false);
  if (askCp.ok) throw new Error('Expected checkpoint ask to be refused');
  assert.equal(askCp.error.code, 'JOB_REQUEST_INVALID');
  assert.equal(askCp.error.message, 'Unknown job verb: ask');
  assert.equal(askSignoffRes.status, 400, '#1227: new signoff ask returns HTTP 400');
  assert.equal(askSignoff.ok, false);
  if (askSignoff.ok) throw new Error('Expected signoff ask to be refused');
  assert.equal(askSignoff.error.code, 'JOB_REQUEST_INVALID');
  assert.equal(askSignoff.error.message, 'Unknown job verb: ask');
  assert.equal(askReopenRes.status, 400, 'Bar 2: new reopen ask returns HTTP 400');
  assert.equal(askReopen.ok, false);
  if (askReopen.ok) throw new Error('Expected reopen ask to be refused');
  assert.equal(askReopen.error.code, 'JOB_REQUEST_INVALID');
  assert.equal(askReopen.error.message, 'Unknown job verb: ask');
  await runRecordBrowserPreflightSetupCheck();
  const expectedCpStep = planSteps.find(step => step.id === 'seethrough');
  assert.ok(expectedCpStep, 'declared seethrough step exists in planSteps');

  const planInstanceBase = `/jobs/${recordHost.session.jobId}/publications/${planPublication.publicationId}/instances/${planPublication.instanceKey}`;
  const planRoutes = await page.evaluate<{
    reviewStatus: number;
    reviewBody: Record<string, unknown>;
  }>(`(async () => {
    const reviewRes = await fetch(${JSON.stringify(`${planInstanceBase}/api/review`)});
    return {
      reviewStatus: reviewRes.status,
      reviewBody: await reviewRes.json(),
    };
  })()`);
  assert.equal(planRoutes.reviewStatus, 200, 'fetched api/review payload for plan publication');
  assert.equal(Object.hasOwn(planRoutes.reviewBody, 'manifest'), false);
  assert.equal(Object.hasOwn(planRoutes.reviewBody, 'reviewedSource'), false);
  assert.deepEqual(planRoutes.reviewBody.recordSource, planPublication.source);

  const checkpointWords = '';
  assert.equal(await page.evaluate(`document.querySelectorAll('textarea[name="note"],input[name="note"]').length`), 0);
  await writeFile(join(output, `record-plan-${language}.png`), await page.screenshot());

  // Seed a historical record checkpoint act (act@4) so authenticated consumer fetch-act and parseRecordAct remain verified end-to-end.
  seedHistoricalCheckpointAct(recordHost.session, {
    publicationId: planPublication.publicationId,
    pageId: 'historical-record-page',
    displayedNonce: 'historical-record-nonce',
    expectedGeneration: recordHost.session.status().generation,
    submissionId: 'historical-record-cp',
    checkpointId: 'seethrough',
    value: { checkpointId: 'seethrough', outcome: 'pass', words: checkpointWords },
  });

  // 3. Authenticated consumer fetch-act and exported parseRecordAct verification
  const nextRes = await callRecordApi({
    verb: 'next',
    after: null,
    waitMs: 0,
  });
  if (nextRes.verb !== 'next' || !nextRes.ok) {
    throw new Error('Expected next response to succeed');
  }
  const actEvents = nextRes.value.events.filter(
    (e): e is Extract<JobEventV3, { type: 'act' }> => e.type === 'act',
  );
  assert.equal(actEvents.length, 3);

  const fetchedActs: Record<string, JobRecordAct | JobCommentsAct | JobCommentOnlyAct> = {};
  for (const event of actEvents) {
    const jsonFetchRes: Response = await fetch(`${recordHost.origin}/jobs/${recordHost.session.jobId}/api`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${consumerGrant.fetchCapability}`,
      },
      body: JSON.stringify({
        schema: JOB_API_V3_SCHEMA,
        jobId: recordHost.session.jobId,
        requestId: randomUUID(),
        verb: 'fetch-act',
        actId: event.act.actId,
      }),
    });
    assert.equal(jsonFetchRes.status, 200);
    const jsonFetched = (await jsonFetchRes.json()) as JobApiResponseV3;
    if (jsonFetched.verb !== 'fetch-act' || !jsonFetched.ok) {
      throw new Error('Expected fetch-act response to succeed');
    }

    const rawFetchRes: Response = await fetch(`${recordHost.origin}/jobs/${recordHost.session.jobId}/api`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/vnd.rig-review.act+json',
        Authorization: `Bearer ${consumerGrant.fetchCapability}`,
      },
      body: JSON.stringify({
        schema: JOB_API_V3_SCHEMA,
        jobId: recordHost.session.jobId,
        requestId: randomUUID(),
        verb: 'fetch-act',
        actId: event.act.actId,
      }),
    });
    assert.equal(rawFetchRes.status, 200);
    const kind = event.act.kind;
    const parse = kind === 'comments' ? parseCommentOnlyAct : kind === 'interview-picks' ? parseCommentsAct : parseRecordAct;
    const expectedSchema = kind === 'comments' ? JOB_COMMENT_ONLY_ACT_SCHEMA : kind === 'interview-picks' ? JOB_COMMENTS_ACT_SCHEMA : JOB_RECORD_ACT_SCHEMA;
    const rawBytes = await rawFetchRes.text();
    const rawParsed = parse(JSON.parse(rawBytes));
    const envelopeParsed = parse(jsonFetched.value);
    assert.deepEqual(rawParsed, envelopeParsed);
    assert.equal(envelopeParsed.schema, expectedSchema);
    assert.equal(rawBytes, JSON.stringify(jsonFetched.value));
    assert.deepEqual(envelopeParsed.authority, {
      actor: 'human',
      channel: 'review-ui',
      reviewer: { id: 'declared-record-owner', role: 'owner' },
    });
    fetchedActs[envelopeParsed.kind] = envelopeParsed;
  }

  assert.equal((fetchedActs.comments?.source as JobRecordAct['source'] | undefined)?.subject, 'option-set');
  assert.deepEqual(fetchedActs.comments?.value, {
    comments: [{ text: optionCommentText }],
  });

  assert.equal((fetchedActs['interview-picks']?.source as JobRecordAct['source'] | undefined)?.subject, 'option-set');
  assert.deepEqual(fetchedActs['interview-picks']?.value, {
    questionId: 'bones',
    selections: [
      { itemId: 'chains', optionId: 'keep', otherText: null },
      { itemId: 'placement', optionId: 'keep', otherText: null },
      { itemId: 'length', optionId: 'keep', otherText: null },
    ],
    note: existingNote,
    comments: [],
  });

  assert.equal((fetchedActs.checkpoint?.source as JobRecordAct['source'] | undefined)?.subject, 'plan');
  assert.deepEqual(fetchedActs.checkpoint?.value, {
    checkpointId: 'seethrough',
    planStepId: 'seethrough',
    outcome: 'pass',
    words: checkpointWords,
  });

  assert.equal(fetchedActs.signoff, undefined);
  assert.equal(fetchedActs.reopen, undefined);

  assert.deepEqual(await jobInputHashes(recordRoot), beforeRecordHashes, 'supplied record project files remain immutable');
  await record('record-acts-verified', {
    planDom,
    planRoutes,
    acts: fetchedActs,
    readerPhasesCount: readerPhases.length,
  });

  // 4. Package normal-entry regression on default package-only startJobHost
  pkgFixture = await jobFixture();
  await mkdir(join(pkgFixture.root, 'out-empty'), { recursive: true });
  await writeFile(
    join(pkgFixture.root, 'out-empty/review.json'),
    JSON.stringify({
      schema: 'rig-review/1',
      id: 'empty-pkg',
      title: 'Model-less package control',
      revision: '1',
      references: [],
    }),
  );
  pkgHost = await startJobHost({
    root: pkgFixture.root,
    stateDir: join(scratch, 'pkg-state'),
    fingerprint: 'b'.repeat(64),
    reviewer: { id: 'declared-pkg-owner', role: 'owner' },
    readPublished: async () => pkgFixture!.getContext(),
    readerId: 'synthetic-pkg-reader/1',
  });

  await checkPackageEntry({ page, wait, language, record, pkgHost, pkgFixture, browserExceptions });
} catch (error) {
  try {
    await captureFailure(error);
  } catch (captureError) {
    console.error('JOB_RECORD_BROWSER_DIAGNOSTIC_FAILED', redact(String(captureError)));
  }
  throw error;
} finally {
  try {
    await writeFile(join(output, 'browser-events.json'), redact(JSON.stringify(browserEvents, null, 2)));
    if (page) await page.close();
  } finally {
    try {
      recordHost?.stop();
    } finally {
      try {
        pkgHost?.stop();
      } finally {
        try {
          await pkgFixture?.close();
        } finally {
          await rm(scratch, { recursive: true, force: true });
        }
      }
    }
  }
}
}

if (import.meta.main) {
  await runJobRecordBrowser();
}
