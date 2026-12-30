import {expect, test} from 'bun:test';
import {symlink, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {jobHash} from '../src/job-api.ts';
import {
  JOB_PANEL_COMPOSITION_SCHEMA, JOB_PLAN_TEXT_SCHEMA, parseJobPlanTextProjection, parsePanelComposition,
} from '../src/job-contract.ts';
import {createJobFront, startJobHost, type JobHostOptions, type JobOwnerHost} from '../src/job-front.ts';
import {parseAnsweredDirectionFeedbackReferences, readPreviousDraftBytes} from '../src/job-source.ts';
import {jobFixture} from './helpers/job-api-fixture.ts';

const unavailable = {record: null, status: 'unavailable', reason: 'PLAN_TEXT_STEPS_ABSENT'} as const;

test('plan text requires its own schema even when inherited fields look valid', () => {
  const schema: typeof JOB_PLAN_TEXT_SCHEMA = JOB_PLAN_TEXT_SCHEMA;
  const inherited = Object.assign(Object.create({schema}), unavailable);
  expect(() => parseJobPlanTextProjection(inherited)).toThrow('PLAN_TEXT_METADATA_INVALID');
  expect(parseJobPlanTextProjection({...unavailable, schema})).toEqual({...unavailable, schema});
});

test('contract versions cannot cross panel and plan envelopes', () => {
  const slots = {stage: ['rig.playback'], side: []} as const;
  expect(() => parsePanelComposition({...slots, schema: JOB_PLAN_TEXT_SCHEMA})).toThrow('JOB_PANELS_INVALID');
  expect(() => parseJobPlanTextProjection({...unavailable, schema: 'rig-review/job-plan-text@0'}))
    .toThrow('PLAN_TEXT_METADATA_INVALID');
  expect(parsePanelComposition({...slots, schema: JOB_PANEL_COMPOSITION_SCHEMA}).stage).toEqual(slots.stage);
});

test('source references require own identifiers', () => {
  const ref = {jobId: 'job', actId: 'act'};
  expect(parseAnsweredDirectionFeedbackReferences([ref])).toEqual([ref]);
  expect(() => parseAnsweredDirectionFeedbackReferences([Object.create(ref)]))
    .toThrow('JOB_ANSWERED_DIRECTION_FEEDBACK_INVALID');
});

test('sealed draft rejects missing, escaping, symlink and digest substitutions', async () => {
  const f = await jobFixture();
  try {
    const sha256 = jobHash('operand');
    const read = (path: string) => readPreviousDraftBytes(f.root, {path, sha256}, 'previous');
    await writeFile(join(f.root, 'operand'), 'operand');
    await symlink('operand', join(f.root, 'alias'));
    expect(read('operand').toString()).toBe('operand');
    for (const path of ['missing', '../outside', 'alias']) {
      expect(() => read(path)).toThrow('PREVIOUS_DRAFT_MISSING');
    }
    await writeFile(join(f.root, 'operand'), 'changed');
    expect(() => read('operand')).toThrow('PREVIOUS_DRAFT_HASH_MISMATCH');
  } finally { await f.close(); }
});

for (const [kind, status, code] of [
  ['wrong digest', 409, 'JOB_DISPLAY_MISMATCH'],
  ['duplicate decoded key', 400, 'JOB_REQUEST_INVALID'],
  ['ambiguous media type', 400, 'JOB_REQUEST_INVALID'],
] as const) {
  test('front refuses ' + kind + ' with a non-cacheable JSON response', async () => {
    const f = await jobFixture();
    const front = createJobFront({origin: f.origin, ports: f.ports, resource: async () => ''});
    try {
      const {publicationId, source} = await f.publish();
      const endpoint = f.origin + '/jobs/' + f.session.jobId + '/ui/displayed';
      const valid = JSON.stringify({publicationId, sourceHash: source.sourceHash, pageId: 'page'});
      const send = (body: string, type = 'application/json') => front.fetch(new Request(endpoint, {
        method: 'POST', body, headers: {Origin: f.origin, 'X-Review-Capability': f.credentials.ui, 'Content-Type': type},
      }));
      const before = f.session.status();
      const response = await (kind === 'wrong digest' ? send(valid.replace(source.sourceHash, '0'.repeat(64)))
        : kind === 'duplicate decoded key' ? send('{"page\\u0049d":"other",' + valid.slice(1))
        : send(valid, 'application/json, text/plain'));
      expect(response?.status).toBe(status);
      expect(response?.headers.get('content-type')).toMatch(/^application\/json(?:;|$)/);
      expect(response?.headers.get('cache-control')).toBe('no-store');
      expect(response?.headers.get('x-content-type-options')).toBe('nosniff');
      expect(await response?.json()).toMatchObject({ok: false, error: {code}});
      expect(f.session.status()).toEqual(before);
      expect((await send(valid))?.status).toBe(200);
    } finally { front.stop(); await f.close(); }
  });
}

for (const [status, type] of [[202, 'application/json'], [200, 'text/plain'], [200, 'application/json, text/plain']] as const) {
  test(`strict host probe refuses HTTP ${status} with ${type} despite valid attachment`, async () => {
    const f = await jobFixture();
    const options: JobHostOptions = {
      root: f.root, stateDir: join(f.scratch, 'probe'), reviewer: {id: 'owner', role: 'owner'},
      fingerprint: 'b'.repeat(64), readerId: 'reader/1', readPublished: async () => f.getContext(),
      partsEnumerator: f.partsEnumerator, partsEnumeratorId: 'parts/1', bindingId: 'writer/1',
      installWriterBinding: () => {},
    };
    const original = globalThis.fetch;
    const hosts: JobOwnerHost[] = [];
    try {
      const owner = await startJobHost(options);
      hosts.push(owner);
      const strict = {...options, reuseOnly: {expected: owner.attachment!}};
      const control = await startJobHost(strict);
      hosts.push(control);
      expect(control.attachment).toEqual(owner.attachment);
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const real = await original(input, init);
        return new Response(await real.arrayBuffer(), {status, headers: {'Content-Type': type}});
      }) as typeof fetch;
      const probe = startJobHost(strict).then(host => {hosts.push(host); return host.reused;});
      await expect(probe).rejects.toMatchObject({code: 'JOB_HOST_ATTACH_REFUSED', reason: 'probe', phase: 'probe'});
    } finally {
      globalThis.fetch = original;
      for (const host of hosts.reverse()) host.stop();
      await f.close();
    }
  });
}
