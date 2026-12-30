import { expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { APPLIED_ANIMATION_SCHEMA, MAX_ANIMATION_OPS, parseAppliedContext } from '../src/applied-context.ts';
import {
  buildRecordSource, jobBody, jobBodyLimit, jobHash, parseCommentsAct, parseJobRequest, parseRecordAct, parseRecordSource,
} from '../src/job-api.ts';
import { JOB_API_V3_SCHEMA, JOB_COMMENTS_ACT_SCHEMA, JOB_RECORD_ACT_SCHEMA } from '../src/job-contract.ts';
import { captureJobRoot, prepareJobRecordSource, verifyJobRecordSourceFresh } from '../src/job-source.ts';
import { optionFile, optionSelection, recordIdentity, sealedParts, sha } from './helpers/job-record-contract-fixture.ts';
import { createSyntheticPlanRecordWorkspace, createSyntheticRecordReader } from './helpers/job-record-fixture.ts';

// Valid identifiers as values, never extra fields on a closed object.
const second = { questionId: 'constructor', setId: 'prototype' };
const sets = [{ questionId: optionSelection.questionId, setId: optionSelection.setId }, second];
const extraKeys = ['__proto__', 'constructor', 'prototype', 'unexpected'];

function publication(secondHash: string) {
  const otherFile = { path: 'evidence/interview/set_current_2.json', sha256: secondHash };
  return buildRecordSource({
    record: recordIdentity, selection: { ...optionSelection, sets },
    context: {
      label: 'Two sets', parts: sealedParts, inputs: [], files: [optionFile, otherFile, recordIdentity], plan: null,
      subjects: sets.map(set => ({ kind: 'interview-picks' as const, ...set })),
    },
    optionSetFile: optionFile, optionSetFiles: [optionFile, otherFile],
  });
}

const published = publication(sha('c'));
const binding = published.optionSets![1]!;
const source = {
  ...published, selection: { ...published.selection, ...second },
  optionSet: binding.optionSet, optionSetFile: binding.optionSetFile,
};

for (const [schema, decode] of [[JOB_RECORD_ACT_SCHEMA, parseRecordAct], [JOB_COMMENTS_ACT_SCHEMA, parseCommentsAct]] as const) {
  const act = {
    schema, actId: 'act', jobId: 'job', askId: 'ask', publicationId: 'publication', kind: 'interview-picks',
    authority: { actor: 'human', channel: 'review-ui', reviewer: { id: 'reviewer', role: 'owner' } },
    at: '2026-01-01T00:00:00Z', source,
    value: {
      questionId: second.questionId, selections: [{ itemId: 'item', optionId: 'other', otherText: '  original  ' }],
      note: '  note\n', ...(schema === JOB_RECORD_ACT_SCHEMA ? { words: '  words\t' } : { comments: [] }),
    },
  };

  test(`#1432 ${schema} preserves second-set bytes and refuses extra binding keys before restoring set zero`, () => {
    const bytes = JSON.stringify(act);
    expect(JSON.stringify(decode(JSON.parse(bytes)))).toBe(bytes);
    for (const field of ['optionSet', 'optionSetFile'] as const) {
      for (const key of extraKeys) {
        const changed = { ...source[field], [key]: { id: 'other' } };
        const wire = JSON.stringify({ ...act, source: { ...source, [field]: changed } });
        expect(() => decode(JSON.parse(wire)), `${field}.${key}`).toThrow('JOB_ACT_INVALID');
      }
    }
    expect(() => decode({ ...act, source: { ...source, optionSets: [null, binding] } })).toThrow('JOB_ACT_INVALID');
  });
}

test('#1432 coherent replacement of the second sealed file still needs a fresh sourceHash', () => {
  const updated = publication(sha('d'));
  expect(updated.sourceHash).not.toBe(published.sourceHash);
  expect(parseRecordSource(updated)).toEqual(updated);
  expect(() => parseRecordSource({ ...updated, sourceHash: published.sourceHash })).toThrow('JOB_SOURCE_MISMATCH');
  expect(() => parseRecordSource({ ...published, projectHash: sha('e') })).toThrow('JOB_SOURCE_MISMATCH');
  for (const key of extraKeys) {
    const files = [{ ...optionFile, [key]: true }, ...published.files.slice(1)];
    expect(() => parseRecordSource({ ...published, files }), key).toThrow('JOB_SOURCE_MISMATCH');
  }
});

test('#1432 publish checks the frozen project hash and finalize checks step hashes even when both readers agree', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'record-hash-'));
  try {
    const plan = createSyntheticPlanRecordWorkspace(join(scratch, 'input'));
    const request = { result: plan.result, freeze: { kind: 'producer-held', holdId: 'hold', record: plan.record } } as const;
    const { reader, calls } = createSyntheticRecordReader({ onPlan: () => plan.context });
    const options = {
      root: captureJobRoot(plan.root), stateRoot: join(scratch, 'state'), fingerprint: 'audit', request, readRecordPublished: reader,
    };
    const stale = { ...request.freeze, record: { ...plan.record, sha256: sha('0') } };
    await expect(prepareJobRecordSource({ ...options, request: { ...request, freeze: stale } }))
      .rejects.toMatchObject({ code: 'JOB_RECORD_MOVED' });
    expect(calls).toHaveLength(0);
    const retained = await prepareJobRecordSource(options);
    const verify = (readRecordPublished: typeof reader) =>
      verifyJobRecordSourceFresh({ retained, phase: 'finalize', readRecordPublished });
    expect(await verify(reader)).toEqual(retained.source);
    const steps = plan.context.plan.steps.map((step, i) => i === 0 ? { ...step, hash: sha('f') } : step);
    const changed = createSyntheticRecordReader({ onPlan: () => ({ ...plan.context, plan: { steps } }) });
    await expect(verify(changed.reader)).rejects.toMatchObject({ code: 'JOB_ACT_SOURCE_STALE' });
    expect(changed.calls.map(call => call.phase)).toEqual(['inventory', 'retained']);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});

test('#1432 publish distinguishes malformed JSON, oversized bodies and too many sets', async () => {
  const read = async (body: string) => {
    const request = new Request('https://example.invalid/jobs', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body,
    });
    return parseJobRequest(await jobBody(request), JOB_API_V3_SCHEMA);
  };
  const refs = Array.from({ length: 65 }, (_, i) => ({ questionId: `q${i}`, setId: `s${i}` }));
  const publish = (count: number) => ({
    schema: JOB_API_V3_SCHEMA, verb: 'publish', jobId: 'job', requestId: 'request', expectedGeneration: 0,
    idempotencyKey: 'publish', result: { kind: 'option-set', ...refs[0]!, sets: refs.slice(0, count) },
    freeze: { kind: 'producer-held', holdId: 'hold', record: recordIdentity },
  } as const);
  const json = JSON.stringify(publish(64));
  const padded = json + ' '.repeat(jobBodyLimit - Buffer.byteLength(json));
  expect(await read(padded)).toEqual(publish(64));
  await expect(read(padded + ' ')).rejects.toMatchObject({ code: 'JOB_BODY_LIMIT', byteLimit: jobBodyLimit });
  await expect(read(json.slice(0, -1))).rejects.toMatchObject({ code: 'JOB_REQUEST_INVALID' });
  await expect(read(JSON.stringify(publish(65)))).rejects.toMatchObject({ code: 'JOB_REQUEST_INVALID' });
});

test('#1432 applied animation records validate the final op at the cap and refuse the next op', () => {
  const ops = Array.from({ length: MAX_ANIMATION_OPS }, (_, key) => ({
    op: 'set_key_time', animation: 'clip', track: 0, key, time: key / 10,
  }));
  const record = (entries: readonly unknown[]) => ({
    schema: APPLIED_ANIMATION_SCHEMA, buildId: sha('1'), configHash: sha('2'), modelHash: sha('3'),
    animationsFrom: { path: 'motion.json', beforeSha256: sha('4'), afterSha256: sha('5') },
    ops: entries, opsSha256: jobHash(JSON.stringify(entries)), args: [], check: null, files: null, line: null,
    producer: { package: '@rig-c/parts', version: '2.0.0' }, compiler: { package: 'rig-c', version: '3.0.0' },
  });
  expect(() => parseAppliedContext(record(ops))).not.toThrow();
  expect(() => parseAppliedContext(record([...ops, ops[0]]))).toThrow(`feedback.context.applied.ops: 1–${MAX_ANIMATION_OPS}`);
  for (const key of extraKeys) {
    const changed = [...ops.slice(0, -1), { ...ops.at(-1), [key]: true }];
    expect(() => parseAppliedContext(record(changed)), key).toThrow(`feedback.context.applied.ops[${MAX_ANIMATION_OPS - 1}]`);
  }
});
