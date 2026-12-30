import { seedHistoricalVerdictAsk } from './helpers/historical-verdict-ask.ts';
import { expect, test } from 'bun:test';
import { parseUISubmission } from '../src/job-act.ts';
import { JOB_API_SCHEMA, JOB_API_V3_SCHEMA, JOB_ENABLED_ACT_KINDS, JOB_RESERVED_ACT_KINDS, type JobUISubmission } from '../src/job-contract.ts';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { seedHistoricalCheckpointAct, seedHistoricalCheckpointAsk } from './helpers/historical-checkpoint-act.ts';
import { JobSession } from '../src/job-session.ts';
import { createJobHostPorts } from '../src/job-api.ts';
import { parseCommentsAct } from '../src/job-host.ts';
import { useActFixture } from './helpers/job-act-fixture.ts';

const fixture = useActFixture();

for (const schema of [JOB_API_SCHEMA, JOB_API_V3_SCHEMA]) {
  test(`#1319 fixture A: status omits act kind lists and only comments commit (${schema})`, async () => {
    const f = await fixture();
    const session = schema === JOB_API_SCHEMA ? f.session : new JobSession({
      root: f.root, stateDir: join(f.scratch, 'state-v3'), fingerprint: 'f'.repeat(64),
      reviewer: {id: 'declared-owner', role: 'owner'}, publicationMode: 'record-and-package',
      readPublished: async () => f.getContext(),
    });
    try {
      expect(session.apiSchema).toBe(schema);
      const ports = session === f.session ? f.ports : createJobHostPorts(session, f.origin);
      const {agent, ui} = session.hostCredentials();
      const url = `${f.origin}/jobs/${session.jobId}`;
      const call = async (body: object) => (await ports.handleJobApi(new Request(url + '/api', {
        method: 'POST', headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + agent},
        body: JSON.stringify({...body, ...f.base(), schema, jobId: session.jobId}),
      }))).json();
      const uiPost = (path: 'displayed' | 'acts', body: object) => new Request(`${url}/ui/${path}`, {
        method: 'POST', headers: {'Content-Type': 'application/json', Origin: f.origin, 'X-Review-Capability': ui},
        body: JSON.stringify(body),
      });

      const publish = await f.publishRequest();
      if (publish.verb !== 'publish') throw new Error('Expected a package publish request');
      const published = await call({...publish, expectedGeneration: session.status().generation,
        result: schema === JOB_API_V3_SCHEMA ? {kind: 'package', ...publish.result} : publish.result});
      expect(published).toMatchObject({ok: true, schema});
      const {publicationId, source} = published.value;
      const displayed = await ports.ackDisplayed(session.jobId, uiPost('displayed', {
        publicationId, pageId: 'page-1319', sourceHash: source.sourceHash,
      }));
      if (!displayed.ok) throw new Error(displayed.error.code);
      const before = session.status();
      expect(before.pending).toEqual([]);
      const submit = (body: object) => ports.commitUIAct(session.jobId, uiPost('acts', {
        ...displayed.value, expectedGeneration: before.generation, ...body,
      }));

      // Fresh legacy envelopes reach the replay-miss refusal. Reserved kinds can refuse during parsing.
      for (const kind of ['interview-picks', 'checkpoint', 'parts-verdict', 'review-verdict', 'signoff',
        'described-correction', 'mesh-edit']) {
        const refused = await submit({kind, askId: 'ask-1319', submissionId: `fresh-${kind}`, value: {}});
        expect(refused, kind).toMatchObject({ok: false, error: {code: 'JOB_ACT_KIND_DISABLED'}});
        expect(session.status()).toEqual(before);
      }

      const value = {comments: [{text: 'Current comment'}]};
      const saved = await submit({submissionId: 'comments-1319', kind: 'comments', value});
      expect(saved).toMatchObject({ok: true, value: {schema: 'rig-review/act@10', kind: 'comments', publicationId, value}});
      if (!saved.ok) throw new Error(saved.error.code);
      expect(Object.hasOwn(saved.value, 'askId')).toBe(false);
      const after = session.status();
      expect(after.generation).toBe(before.generation + 1);
      expect(after.pending).toEqual([]);
      const next = await call({verb: 'next', after: before.cursor, waitMs: 0});
      expect(next).toMatchObject({ok: true, schema});
      expect(next.value.events).toHaveLength(1);
      expect(next.value.events[0]).toMatchObject({type: 'act', act: saved.value});

      // Baseline is red here because status still owns enabledActKinds.
      const statusKeys = ['cursor', 'generation', 'jobId', 'pending', 'publication', 'status'];
      expect(Object.keys(before).sort()).toEqual(statusKeys);
      expect(Object.keys(after).sort()).toEqual(statusKeys);
    } finally {
      if (session !== f.session) session.dispose();
    }
  });
}

test('actual UI ports finalize exact whitespace-bearing comment text with host-declared authority and idempotent act IDs', async () => {
  const f = await fixture(), publication = await f.publish();
  // #1235: the sample act is the comment-only act@10; an act with no comment refuses (JOB_ACT_INVALID).
  for (const [index, text] of [' \n원문\t ', '원문\nline two'].entries()) {
    const page = await f.display(publication);
    const input = { ...page, expectedGeneration: f.session.status().generation,
      submissionId: 'submit-' + index, kind: 'comments', value: { comments: [{ text }] } };
    const saved = await f.ports.commitUIAct(f.session.jobId, f.uiRequest(input));
    expect(saved.ok).toBe(true);
    if (!saved.ok) throw new Error(saved.error.code);
    expect(saved.value.value).toEqual({ comments: [{ text }] });
    expect(saved.value.authority).toEqual({ actor: 'human', channel: 'review-ui', reviewer: { id: 'declared-owner', role: 'owner' } });
    expect((await f.ports.commitUIAct(f.session.jobId, f.uiRequest(input)))).toEqual(saved);
    const fetched = await (await f.call({ ...f.base(), verb: 'fetch-act', actId: saved.value.actId }, f.session.writerGrant().fetchCapability)).json();
    expect(fetched.value).toEqual(saved.value);
  }
});

// #1229: fresh checkpoint submissions refuse JOB_ACT_KIND_DISABLED while browser-supplied authority still refuses JOB_REQUEST_INVALID
// and historical fail acts remain distinct nonapproval acts.
test('browser-supplied authority and fresh checkpoint submissions are refused; historical fail is a distinct nonapproval act', async () => {
  const f = await fixture(), publication = await f.publish(), page = await f.display(publication);
  const ask = seedHistoricalCheckpointAsk(f.session, publication.publicationId, { kind: 'checkpoint', checkpointId: 'step-one' });
  const input = { ...page, askId: ask.askId, expectedGeneration: f.session.status().generation,
    submissionId: 'checkpoint', kind: 'checkpoint', value: { checkpointId: 'step-one', outcome: 'pending', words: '' } };
  expect(await f.ports.commitUIAct(f.session.jobId, f.uiRequest(input))).toMatchObject({ ok: false, error: { code: 'JOB_ACT_KIND_DISABLED' } });
  expect(await f.ports.commitUIAct(f.session.jobId, f.uiRequest({ ...input, authority: { actor: 'human' } }))).toMatchObject({ ok: false, error: { code: 'JOB_REQUEST_INVALID' } });
  expect(await f.ports.commitUIAct(f.session.jobId, f.uiRequest({ ...input,
    value: { ...input.value, outcome: 'pass', planStepId: 'different' } }))).toMatchObject({ ok: false, error: { code: 'JOB_ACT_KIND_DISABLED' } });
  const failed = seedHistoricalCheckpointAct(f.session, { ...page, expectedGeneration: f.session.status().generation,
    submissionId: 'historical-fail', checkpointId: 'step-one', value: { checkpointId: 'step-one', outcome: 'fail', words: '' } });
  expect(failed.kind).toBe('checkpoint');
  expect(parseCommentsAct(failed).value).toHaveProperty('outcome', 'fail');
});

test('P1 unrelated agent ask does not stale a captured pending UI act and future generations still refuse', async () => {
  const f = await fixture(), publication = await f.publish();
  // #1235: the captured sample is the comment-only act@10; it answers no ask.
  const page = await f.display(publication);
  const input = { ...page, expectedGeneration: f.session.status().generation,
    submissionId: 'captured-ui', kind: 'comments', value: { comments: [{ text: 'captured' }] } };
  const unrelated = seedHistoricalVerdictAsk(f.session, publication.publicationId, { kind: 'review-verdict', stage: 'rig-review' });
  const future = await f.ports.commitUIAct(f.session.jobId, f.uiRequest({ ...input,
    submissionId: 'future-ui', expectedGeneration: f.session.status().generation + 1 }));
  expect(future.ok).toBe(false);
  if (!future.ok) expect(future.error.code).toBe('JOB_GENERATION_STALE');
  const agentGeneration = f.session.status().generation;
  const saved = await f.ports.commitUIAct(f.session.jobId, f.uiRequest(input));
  if (!saved.ok) console.log(JSON.stringify({ pendingUIRefusal: saved.error }));
  expect(saved.ok).toBe(true);
  if (!saved.ok) throw new Error(saved.error.code);
  expect(saved.value).not.toHaveProperty('askId');
  expect(f.session.status().pending.map(item => item.askId)).toContain(unrelated.askId);
  expect(await f.ports.commitUIAct(f.session.jobId, f.uiRequest(input))).toEqual(saved);
  const staleAgent = await (await f.call({ ...f.base(), verb: 'close', expectedGeneration: agentGeneration,
    idempotencyKey: 'stale-agent-cas', reason: 'stale CAS control' })).json();
  expect(staleAgent.error.code).toBe('JOB_GENERATION_STALE');
});

test('pending UI act still refuses a rotated nonce, changed source and superseded publication', async () => {
  const f = await fixture(), publication = await f.publish();
  // #1235: the sample act is the comment-only act@10.
  const page = await f.display(publication);
  const input = { ...page, expectedGeneration: f.session.status().generation,
    submissionId: 'pending-bindings', kind: 'comments' as const, value: { comments: [{ text: 'pending bindings' }] } };
  const freshPage = await f.display(publication);
  seedHistoricalVerdictAsk(f.session, publication.publicationId, { kind: 'review-verdict', stage: 'rig-review' });
  const wrongNonce = await f.ports.commitUIAct(f.session.jobId, f.uiRequest(input));
  expect(wrongNonce.ok).toBe(false);
  if (!wrongNonce.ok) expect(wrongNonce.error.code).toBe('JOB_DISPLAY_MISMATCH');
  const manifestPath = join(f.root, 'out/review.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  await writeFile(manifestPath, JSON.stringify({ ...manifest, revision: 'changed-source' }));
  const changed = await f.ports.commitUIAct(f.session.jobId, f.uiRequest({ ...input, ...freshPage }));
  expect(changed.ok).toBe(false);
  if (!changed.ok) expect(changed.error.code).toBe('JOB_SOURCE_MISMATCH');
  const newer = await f.publish();
  expect(newer.publicationId).not.toBe(publication.publicationId);
  const oldPublication = await f.ports.commitUIAct(f.session.jobId, f.uiRequest({ ...input, ...freshPage }));
  expect(oldPublication.ok).toBe(false);
  if (!oldPublication.ok) expect(oldPublication.error.code).toBe('JOB_ACT_SOURCE_STALE');
});

test('parseUISubmission accepts all 5 enabled act kinds, preserves String(kind) conversion, refuses reserved kinds first and rejects invalid kinds', async () => {
  const base = { publicationId: 'publication-one', askId: 'ask-one', pageId: 'page-one', displayedNonce: 'nonce-one',
    expectedGeneration: 0, submissionId: 'submit-one', value: {} };
  expect(JOB_ENABLED_ACT_KINDS).toEqual(['interview-picks', 'checkpoint', 'parts-verdict', 'review-verdict', 'signoff']);
  for (const kind of JOB_ENABLED_ACT_KINDS) {
    const input = { ...base, kind };
    expect(parseUISubmission(input)).toEqual(input as unknown as JobUISubmission);
  }
  const stringified = { ...base, kind: ['checkpoint'] };
  expect(parseUISubmission(stringified)).toEqual(stringified as unknown as JobUISubmission);
  for (const kind of JOB_RESERVED_ACT_KINDS) {
    expect(() => parseUISubmission({ ...base, kind })).toThrow('JOB_ACT_KIND_DISABLED');
    expect(() => parseUISubmission({ ...base, publicationId: '', expectedGeneration: -1, kind })).toThrow('JOB_ACT_KIND_DISABLED');
  }
  for (const kind of ['unknown-kind', '', null, undefined, 42, ['unknown-kind']]) {
    expect(() => parseUISubmission({ ...base, kind })).toThrow('JOB_ACT_INVALID');
  }
  const f = await fixture(), publication = await f.publish(), page = await f.display(publication);
  for (const kind of JOB_RESERVED_ACT_KINDS) {
    const reserved = await f.ports.commitUIAct(f.session.jobId, f.uiRequest({ ...page, askId: 'ask-one',
      expectedGeneration: f.session.status().generation, submissionId: 'reserved-' + kind, kind, value: {} }));
    expect(reserved).toEqual({ ok: false, error: { code: 'JOB_ACT_KIND_DISABLED', message: 'JOB_ACT_KIND_DISABLED' } });
  }
  for (const kind of ['unknown-kind', '']) {
    const invalid = await f.ports.commitUIAct(f.session.jobId, f.uiRequest({ ...page, askId: 'ask-one',
      expectedGeneration: f.session.status().generation, submissionId: 'invalid-' + kind, kind, value: {} }));
    expect(invalid).toEqual({ ok: false, error: { code: 'JOB_ACT_INVALID', message: 'JOB_ACT_INVALID' } });
  }
});
