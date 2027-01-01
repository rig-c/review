import { expect, test } from 'bun:test';
import { symlinkSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { buildRecordSource, parseRecordSource } from '../src/job-api.ts';
import { checkpointEvidenceFields, readCheckpointEvidenceBytes } from '../src/job-checkpoint-evidence.ts';
import { parseCommentsAct } from '../src/job-host.ts';
import { parseJobPartsIdentity } from '../src/job-source.ts';
import commentsLegacy from './fixtures/comments-contract-legacy.json';
import { checkpointFixtures } from './helpers/job-checkpoint-evidence-fixtures.ts';
import { sourceFixtures } from './helpers/job-source-fixtures.ts';

const { recordFixture, evidence, temp } = checkpointFixtures();
const { fixture } = sourceFixtures();
const inheritedNames = ['constructor', '__proto__', 'toString'];

test('checkpoint packets reject inherited names as own keys, wrong versions and duplicate IDs', () => {
  const { packet, files } = evidence(temp());
  const plan = { steps: [{ id: packet.planStepId, hash: '1'.repeat(64) }] };
  const parse = (...checkpointEvidence: unknown[]) => checkpointEvidenceFields({ checkpointEvidence }, plan, [], files);
  expect(parse(packet).checkpointEvidence).toEqual([packet]);
  for (const key of inheritedNames) {
    expect(() => parse({ ...packet, [key]: true })).toThrow('CHECKPOINT_EVIDENCE_INVALID');
  }
  expect(() => parse({ ...packet, schema: 'rig-review-checkpoint-evidence/0' })).toThrow('CHECKPOINT_EVIDENCE_INVALID');
  expect(() => parse(packet, packet)).toThrow('CHECKPOINT_EVIDENCE_INVALID');
});

test('raw evidence rejects stale hashes, traversal and a symlink to identical bytes', () => {
  const root = temp(), { packet } = evidence(root);
  const read = (file: typeof packet.table) => readCheckpointEvidenceBytes(root, file, 256 * 1024);
  expect(read(packet.table).length).toBeGreaterThan(0);
  expect(() => read({ ...packet.table, sha256: '0'.repeat(64) })).toThrow('CHECKPOINT_EVIDENCE_HASH_MISMATCH');
  expect(() => read({ ...packet.table, path: 'evidence/../evidence/table.json' })).toThrow('CHECKPOINT_EVIDENCE_PATH_REFUSED');
  const link = join(root, 'alias.json');
  symlinkSync(join(root, packet.table.path), link);
  expect(() => read({ ...packet.table, path: 'alias.json' })).toThrow('CHECKPOINT_EVIDENCE_PATH_REFUSED');
  unlinkSync(link);
});

const legacy = JSON.parse(commentsLegacy.records['@5'].raw);
test('package source rejects inherited names, missing revision and unknown act version', () => {
  const act = { ...legacy, schema: 'rig-review/act@6', value: { verdict: 'approved', comments: [] } };
  const { source } = act;
  expect(parseCommentsAct(act).source).toEqual(source);
  for (const key of inheritedNames) {
    expect(() => parseCommentsAct({ ...act, source: { ...source, [key]: true } })).toThrow('JOB_ACT_INVALID');
  }
  const missing = { ...source, package: { id: source.package.id } };
  expect(() => parseCommentsAct({ ...act, source: missing })).toThrow('JOB_ACT_INVALID');
  expect(() => parseCommentsAct({ ...act, schema: 'rig-review/act@999' })).toThrow('JOB_ACT_INVALID');
});

test('parts source rejects a missing manifest digest and unsupported enumerator', () => {
  const { parts } = legacy.source;
  expect(parseJobPartsIdentity(parts)).toEqual(parts);
  expect(() => parseJobPartsIdentity({ ...parts, manifest: { path: parts.manifest.path } }))
    .toThrow('PARTS_REFERENCE_PATH_REFUSED manifest');
  expect(() => parseJobPartsIdentity({ ...parts, enumeratorVersion: '0.0.0' }))
    .toThrow('PARTS_ENUMERATOR_VERSION_MISMATCH');
});

test('record source rejects inherited names, stale identity and malformed project records', () => {
  const f = recordFixture();
  const source = buildRecordSource({ record: f.fixture.record, selection: f.fixture.result, context: f.context() });
  expect(parseRecordSource(source)).toEqual(source);
  for (const key of inheritedNames) {
    expect(() => parseRecordSource({ ...source, [key]: true })).toThrow('JOB_SOURCE_MISMATCH');
  }
  for (const record of [{ path: 'project.json' }, { ...source.record, path: '../project.json' }]) {
    expect(() => parseRecordSource({ ...source, record })).toThrow('JOB_REQUEST_INVALID');
  }
  for (const change of [
    { sourceHash: '0'.repeat(64) }, { projectHash: '0'.repeat(64) },
    { files: [...source.files, source.files[0]] },
  ]) expect(() => parseRecordSource({ ...source, ...change })).toThrow('JOB_SOURCE_MISMATCH');
});

test('package publishing refuses malformed producer plan steps without moving the head', async () => {
  const f = await fixture();
  const context = f.getContext();
  const valid = await f.publish();
  for (const plan of [{}, {steps: null}, {steps: new Array<unknown>(1)}]) {
    f.setContext({...context, plan: plan as typeof context.plan});
    const result = await (await f.call(await f.publishRequest())).json();
    expect(result).toMatchObject({ok: false, error: {code: 'JOB_SOURCE_MISMATCH'}});
    expect(f.session.status().publication).toEqual(valid);
  }
});
