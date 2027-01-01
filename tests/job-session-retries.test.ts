import { expect, test } from 'bun:test';
import { mkdtemp, readFile, writeFile, mkdir } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { JobStore } from '../src/job-store.ts';
import {seedHistoricalDecisionAct} from './helpers/historical-decision-act.ts';
import historicalRig from './fixtures/job-decision-1233/rig.json';
import { createHash } from 'node:crypto';
import { JobSession } from '../src/job-session.ts';
import { createJobHostPorts } from '../src/job-api.ts';
import { JOB_API_V3_SCHEMA, jobRawActMediaType } from '../src/job-contract.ts';
import { createSyntheticOptionRecordWorkspace, createSyntheticRecordReader } from './helpers/job-record-fixture.ts';
import { seedHistoricalPicksAsks } from './helpers/historical-picks-act.ts';
import {seedHistoricalVerdictAsk} from './helpers/historical-verdict-ask.ts';
import { useJobSessionFixtures } from './helpers/job-session-fixture.ts';

const { fixture, directories } = useJobSessionFixtures();

// #1022: publish retries depend on the head, while historical history remains readable.
test('#1022 superseded publish retries name the head and recorded verdict bytes survive', async () => {
  const f = await fixture();
  const publishA = await f.publishRequest('publish-a');
  const first = await (await f.call(publishA)).json();
  expect(first.ok).toBe(true);
  const publicationId = first.value.publicationId;
  const subject = {kind: 'review-verdict', stage: 'rig-review'} as const;
  const removed = {...f.base(), verb: 'ask', expectedGeneration: first.generation,
    idempotencyKey: 'ask-a', publicationId, subject};
  const pending = seedHistoricalVerdictAsk(f.session, publicationId, subject, removed.idempotencyKey);
  const finalized = seedHistoricalVerdictAsk(f.session, publicationId, subject);
  const act = seedHistoricalDecisionAct(f.session, finalized, historicalRig.receipt.value);
  const original = JSON.stringify(act);
  const {store} = f.session as unknown as {store: JobStore<unknown>};
  store.update(f.session.jobId, null, ({data}) => ({data, still: {
    actId: act.actId, pageId: historicalRig.request.pageId, submissionId: historicalRig.request.submissionId,
    sha256: historicalRig.still.sha256, binding: historicalRig.still.binding,
    png: Buffer.from(historicalRig.still.png, 'base64'), actBytes: Buffer.from(original),
  }}));
  const next = () => f.call({...f.base(), verb: 'next', after: null, waitMs: 0}).then(response => response.json());
  const before = await next();
  expect(before.value.events).toContainEqual(expect.objectContaining({type: 'pending', ask: pending}));
  expect((await (await f.call(publishA)).json()).value).toEqual(first.value);

  const publicationB = await f.publish();
  const publishReplay = await (await f.call(publishA)).json();
  expect(publishReplay).toMatchObject({ok: false, error: {code: 'JOB_ACT_SOURCE_STALE',
    message: `publication ${publicationId} is superseded; head ${publicationB.publicationId}`}});
  expect(await (await f.call(removed)).json()).toMatchObject({
    ok: false, error: {code: 'JOB_REQUEST_INVALID', message: 'Unknown job verb: ask'},
  });
  const after = await next();
  expect(after.value.events.slice(0, before.value.events.length)).toEqual(before.value.events);
  const fetchAct = await f.ports.handleJobApi(new Request(f.origin + `/jobs/${f.session.jobId}/api`, {
    method: 'POST', headers: {'Content-Type': 'application/json', Accept: jobRawActMediaType,
      Authorization: 'Bearer ' + f.session.writerGrant().fetchCapability},
    body: JSON.stringify({...f.base(), verb: 'fetch-act', actId: act.actId}),
  }));
  expect([fetchAct.status, await fetchAct.text()]).toEqual([200, original]);
  expect(JSON.stringify(after.value.events.find((event: {type: string}) => event.type === 'act')?.act)).toBe(original);
  expect(f.session.status().publication?.publicationId).toBe(publicationB.publicationId);
  expect(f.session.status().pending).toEqual([]);
});

test('#1022 a replaced option-set publish retries by name while its historical pending event stays readable', async () => {
  const scratch = await mkdtemp(join(realpathSync(tmpdir()), 'review-1021-')), root = join(scratch, 'input');
  directories.push(scratch);
  await mkdir(root);
  const b = createSyntheticOptionRecordWorkspace(root, { questionId: 'q_b', setId: 'set_b' });
  const a = createSyntheticOptionRecordWorkspace(root, { questionId: 'q_a', setId: 'set_a' });
  const project = JSON.parse(await readFile(join(root, 'project.json'), 'utf8'));
  project.interview.framing = [{ id: 'q_a', pending_options: a.optionSetFile }, { id: 'q_b', pending_options: b.optionSetFile }];
  const bytes = JSON.stringify(project, null, 2) + '\n';
  await writeFile(join(root, 'project.json'), bytes);
  const record = { path: 'project.json', sha256: createHash('sha256').update(bytes).digest('hex') };
  const files = [a.inputImage, a.inputSpec, a.optionSetFile, b.optionSetFile, record].sort((x, y) => x.path < y.path ? -1 : 1);
  const reader = createSyntheticRecordReader({ onOption: input => ({ ...(input.result.setId === 'set_a' ? a : b).context, files }) });
  const firstTime = '2026-12-04T03:40:00.000Z', secondTime = '2026-12-04T03:41:00.000Z';
  let now = Date.parse(firstTime);
  const session = new JobSession({ root, stateDir: join(scratch, 'state'), fingerprint: 'a'.repeat(64),
    reviewer: { id: 'synthetic-owner', role: 'owner' }, publicationMode: 'record-and-package',
    readRecordPublished: reader.reader, now: () => now });
  try {
    const origin = 'http://127.0.0.1:19102', ports = createJobHostPorts(session, origin), agent = session.hostCredentials().agent;
    const call = async (body: object) => (await ports.handleJobApi(new Request(origin + `/jobs/${session.jobId}/api`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + agent },
      body: JSON.stringify({ schema: JOB_API_V3_SCHEMA, jobId: session.jobId, requestId: 'r', ...body }) }))).json();
    const requests = (set: typeof a, key: string) => ({
      publish: { verb: 'publish', expectedGeneration: session.status().generation, idempotencyKey: 'publish-' + key, result: set.result,
        freeze: { kind: 'producer-held', holdId: key, record } },
      removedAsk: (publicationId: string) => ({ verb: 'ask', expectedGeneration: session.status().generation, idempotencyKey: 'ask-' + key,
        publicationId, subject: set.context.subjects[0] }) });
    const first = requests(a, 'a'), publishedA = await call(first.publish), askBodyA = first.removedAsk(publishedA.value.publicationId);
    expect(publishedA.value.publishedAt).toBe(firstTime);
    expect(session.status().publication).toEqual(publishedA.value);
    expect(await call(askBodyA)).toMatchObject({ok: false, error: {code: 'JOB_REQUEST_INVALID', message: 'Unknown job verb: ask'}});
    const [storedAskA] = seedHistoricalPicksAsks(session, publishedA.value.publicationId, [a.context.subjects[0]!]);
    const next = () => call({verb: 'next', after: null, waitMs: 0});
    const history = (await next()).value.events;
    expect(history[0]).toMatchObject({type: 'published', publication: publishedA.value});
    const original = history.find((event: {type: string}) => event.type === 'pending');
    expect(original.ask).toEqual(storedAskA);
    now = Date.parse(secondTime);
    expect((await call(first.publish)).value).toEqual(publishedA.value);
    const second = requests(b, 'b'), publishedB = await call(second.publish);
    expect(publishedB.value.publishedAt).toBe(secondTime);
    expect(await ports.readPublication(session.jobId, publishedA.value.publicationId))
      .toMatchObject({ok: true, value: {publication: publishedA.value}});
    expect(await call(second.removedAsk(publishedB.value.publicationId)))
      .toMatchObject({ok: false, error: {code: 'JOB_REQUEST_INVALID', message: 'Unknown job verb: ask'}});
    const head = 'head ' + publishedB.value.publicationId;
    expect(await call(first.publish)).toMatchObject({ ok: false, error: { code: 'JOB_ACT_SOURCE_STALE',
      message: `publication ${publishedA.value.publicationId} is superseded; ${head}` } });
    expect(JSON.stringify((await next()).value.events.find((event: {type: string}) => event.type === 'pending')))
      .toBe(JSON.stringify(original));
    expect(session.status().pending).toEqual([]);
  } finally { session.dispose(); }
});
