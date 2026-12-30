import { expect, test } from 'bun:test';
import {
  buildRecordSource, optionSetRefs, parseCommentsAct, parseRecordAct, parseRecordSource, recordActSource,
} from '../src/job-api.ts';
import { JOB_COMMENTS_ACT_SCHEMA, JOB_RECORD_ACT_SCHEMA } from '../src/job-contract.ts';
import { optionFile, optionSelection, recordIdentity, sealedParts, sha } from './helpers/job-record-contract-fixture.ts';

const maxRecordFiles = 4096;
const maxActWords = 10_000;
const first = optionSetRefs(optionSelection)[0]!;
const second = { questionId: 'lighting', setId: 'set_current_2' };
const secondFile = { path: 'evidence/interview/set_current_2.json', sha256: sha('c') };
const sets = [first, second];
const context = {
  label: 'Interview', parts: sealedParts, inputs: [], plan: null,
  files: [optionFile, secondFile, recordIdentity],
  subjects: sets.map(set => ({ kind: 'interview-picks' as const, ...set })),
};
const publication = {
  record: recordIdentity, selection: { ...optionSelection, sets }, context,
  optionSetFile: optionFile, optionSetFiles: [optionFile, secondFile],
};
const published = buildRecordSource(publication);
const source = recordActSource(published, second);
const invalidAct = expect.objectContaining({ code: 'JOB_ACT_INVALID' });
const mismatch = expect.objectContaining({ code: 'JOB_SOURCE_MISMATCH' });

test('#1438 recordActSource binds the exact pair and preserves the publication', () => {
  const original = buildRecordSource(publication);
  expect(source).toEqual({
    ...original, selection: { ...original.selection, ...second },
    optionSet: { id: second.setId, sha256: secondFile.sha256 }, optionSetFile: secondFile,
  });
  expect(recordActSource(source, first)).toEqual(original);
  expect(published).toEqual(original);
  for (const pair of [{ ...second, setId: first.setId }, { ...second, questionId: first.questionId }]) {
    expect(() => recordActSource(published, pair)).toThrow(expect.objectContaining({
      code: 'JOB_ACT_INVALID', message: `act set ${pair.questionId}/${pair.setId} is not published`,
    }));
  }
});

test('#1438 record source rejects stale hashes and inconsistent set rows', () => {
  expect(parseRecordSource(published)).toEqual(published);
  for (const key of ['__proto__', 'constructor', 'prototype']) {
    expect(() => parseRecordSource({...published, [key]: true})).toThrow(mismatch);
  }
  expect(() => parseRecordSource(Object.create(published))).toThrow(mismatch);
  const [head, row] = published.optionSets!;
  const optionSet = published.optionSet;
  expect(() => parseRecordSource({ ...published, sourceHash: sha('0') })).toThrow(mismatch);
  expect(() => parseRecordSource({ ...published, optionSet: { ...optionSet, sha256: secondFile.sha256 } })).toThrow(mismatch);
  expect(() => parseRecordSource({ ...published, optionSetFile: secondFile })).toThrow(mismatch);
  for (const patch of [
    { setId: first.setId }, { questionId: first.questionId },
    { optionSet: { ...row!.optionSet, sha256: optionFile.sha256 } },
    { optionSetFile: { ...secondFile, path: optionFile.path } },
    { optionSetFile: { ...secondFile, sha256: optionFile.sha256 } },
    { optionSet: { ...row!.optionSet, extra: true } }, { optionSetFile: { ...secondFile, extra: true } },
  ]) {
    const optionSets = [head, { ...row, ...patch }];
    expect(() => parseRecordSource({ ...published, optionSets }), JSON.stringify(patch)).toThrow(mismatch);
  }
});

test('#1438 record closure accepts maxRecordFiles and rejects maxRecordFiles + 1', () => {
  // Build before hashing so a stale digest cannot account for the refusal.
  const files = Array.from({ length: maxRecordFiles + 1 - context.files.length }, (_, i) => ({
    path: `inputs/${String(i).padStart(4, '0')}.png`, sha256: sha('d'),
  }));
  const build = (count: number) => buildRecordSource({
    ...publication, context: { ...context, files: [optionFile, secondFile, ...files.slice(0, count), recordIdentity] },
  });
  const atLimit = build(files.length - 1);
  expect(parseRecordSource(atLimit).files).toHaveLength(maxRecordFiles);
  expect(() => build(files.length)).toThrow(mismatch);
});

for (const [schema, decode] of [[JOB_RECORD_ACT_SCHEMA, parseRecordAct], [JOB_COMMENTS_ACT_SCHEMA, parseCommentsAct]] as const) {
  const pick = { itemId: 'light', optionId: 'other', otherText: '  diffuse  ' };
  const value = {
    questionId: second.questionId, selections: [pick], note: '  keep\n',
    ...(schema === JOB_RECORD_ACT_SCHEMA ? { words: '  original  ' } : { comments: [] }),
  };
  const authority = { actor: 'human', channel: 'review-ui', reviewer: { id: 'reviewer', role: 'owner' } };
  const act = {
    schema, actId: 'act-2', jobId: 'job-1', askId: 'ask-2', publicationId: 'publication-1',
    kind: 'interview-picks', authority, at: '2026-01-01T00:00:00Z', source, value,
  };

  test(`#1438 ${schema} checks the publication hash and each per-set field`, () => {
    expect<unknown>(decode(act)).toEqual(act);
    const named = `${second.questionId}/${second.setId}`;
    const wrongSet = `act optionSet does not name set ${named}`;
    const wrongFile = `act optionSetFile is not the file of set ${named}`;
    const selection = { ...published.selection, ...second };
    const optionSet = { id: second.setId, sha256: secondFile.sha256 };
    expect(() => decode({ ...act, source: { ...source, sourceHash: sha('0') } })).toThrow(invalidAct);
    for (const [patch, message] of [
      [{ optionSet: { ...optionSet, sha256: optionFile.sha256 } }, wrongSet],
      [{ optionSet: { ...optionSet, id: first.setId } }, wrongSet],
      [{ optionSetFile: { ...secondFile, path: optionFile.path } }, wrongFile],
      [{ optionSetFile: { ...secondFile, sha256: optionFile.sha256 } }, wrongFile],
      [{ selection: { ...selection, setId: first.setId } }, `act set ${second.questionId}/${first.setId} is not published`],
      [{ selection: { ...selection, questionId: first.questionId } }, `act set ${first.questionId}/${second.setId} is not published`],
    ] as const) {
      expect(() => decode({ ...act, source: { ...source, ...patch } }), JSON.stringify(patch))
        .toThrow(expect.objectContaining({ code: 'JOB_ACT_INVALID', message }));
    }
    expect(() => decode({ ...act, value: { ...value, questionId: first.questionId } })).toThrow(expect.objectContaining({
      code: 'JOB_ACT_INVALID', message: `value.questionId ${first.questionId} is not the act set ${named}`,
    }));
  });

  test(`#1438 ${schema} rejects nested extra fields`, () => {
    for (const key of ['__proto__', 'constructor', 'prototype']) {
      expect(() => decode({...act, [key]: true})).toThrow(invalidAct);
    }
    expect(() => decode(Object.create(act))).toThrow(invalidAct);
    for (const [field, patch] of [
      ['reviewer', { authority: { ...authority, reviewer: { ...authority.reviewer, extra: true } } }],
      ['pick', { value: { ...value, selections: [{ ...pick, extra: true }] } }],
      ['selection', { source: { ...source, selection: { ...source.selection, extra: true } } }],
      ['sets', { source: { ...source, selection: { ...source.selection, sets: [first, { ...second, extra: true }] } } }],
      ['optionSet', { source: { ...source, optionSet: { ...source.optionSet, extra: true } } }],
      ['optionSetFile', { source: { ...source, optionSetFile: { ...source.optionSetFile, extra: true } } }],
    ] as const) {
      expect(() => decode({ ...act, ...patch }), field).toThrow(invalidAct);
    }
  });

  test(`#1438 ${schema} bounds selections and each text field independently`, () => {
    const selections = Array.from({ length: maxRecordFiles }, (_, i) => ({ ...pick, itemId: `item-${i}` }));
    const read = (patch: object) => decode({ ...act, value: { ...value, ...patch } }).value;
    expect(read({ selections })).toEqual({ ...value, selections });
    expect(() => read({ selections: [...selections, pick] })).toThrow(invalidAct);
    const limit = 'x'.repeat(maxActWords);
    for (const field of schema === JOB_RECORD_ACT_SCHEMA ? ['note', 'otherText', 'words'] : ['note', 'otherText']) {
      const patch = (text: string) => field === 'otherText' ? { selections: [{ ...pick, otherText: text }] } : { [field]: text };
      expect(read(patch(limit)), field).toEqual({ ...value, ...patch(limit) });
      expect(() => read(patch(limit + 'x')), field).toThrow(invalidAct);
    }
  });
}
