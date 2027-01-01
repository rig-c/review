import {expect, test} from 'bun:test';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {digest, partsDraftEditable, readProject} from '../src/interview-project.ts';

const now = Date.parse('2020-01-05T00:00:00Z');
const signedAt = '2020-01-02T00:00:00Z';
const changedAt = '2020-01-03T00:00:00Z';

test('a finite evaluation beyond the ISO instant range refuses by name', () => {
  const root = mkdtempSync(join(tmpdir(), 'interview-time-'));
  try {
    writeFileSync(join(root, 'project.json'), '{"schema":"rig-create/project@0"}');
    expect(readProject(root, 8.64e15).interview.evaluatedAt).toBe('+275760-09-13T00:00:00.000Z');
    expect(() => readProject(root, Infinity)).toThrow('INTERVIEW_CHOICE_INVALID: Evaluation instant must be finite');
    for (const instant of [8.64e15 + 1, -8.64e15 - 1, Number.MAX_VALUE]) {
      expect(() => readProject(root, instant)).toThrow('INTERVIEW_CHOICE_INVALID: Evaluation instant is outside the supported date range');
    }
  } finally { rmSync(root, {recursive: true, force: true}); }
});

test('inherited approval fields cannot reopen a signed parts draft or conceal a signature', () => {
  const signoff = {stage: 'parts-review', by: 'owner', at: signedAt};
  const project = {stage: 'parts-review', signoffs: [signoff]};
  const target = {stage: 'parts-review'};
  expect(partsDraftEditable(project, now)).toBe(false);
  expect(partsDraftEditable({...project, amendments: [{target, at: changedAt}]}, now)).toBe(true);
  const inheritedTarget = Object.assign(Object.create({target}), {at: changedAt});
  const inheritedCheckpoint = Object.assign(Object.create({checkpoint: 'masked'}), signoff);
  expect(partsDraftEditable({...project, amendments: [inheritedTarget]}, now)).toBe(false);
  expect(partsDraftEditable({...project, signoffs: [inheritedCheckpoint]}, now)).toBe(false);
  const inheritedSlot = new Array(1);
  Object.setPrototypeOf(inheritedSlot, [signoff]);
  expect(partsDraftEditable({...project, signoffs: inheritedSlot}, now)).toBe(false);
});

test('malformed UTF-8 option sets refuse pending reads and preserve historical rows and raw prototype keys', () => {
  const root = mkdtempSync(join(tmpdir(), 'interview-wire-'));
  try {
    const ref = {path: 'set.json', sha256: 'a'.repeat(64)};
    const bytes = Buffer.from([0xc0, 0xaf]);
    writeFileSync(join(root, ref.path), bytes);
    const observedSet = {...ref, sha256: digest(bytes)};
    const original = {
      at: signedAt, by: 'owner', verbatim: 'Keep  \n한글 e\u0301',
      choice: {spec: 'rig-create/interview-choice@1', set: observedSet},
      value: {['__proto__']: {constructor: 5}, constructor: 'literal'},
      agent_decision: {at: changedAt, fragments: [{['__proto__']: false}], text: '그대로'},
    };
    const save = (item: Record<string, unknown>) => writeFileSync(join(root, 'project.json'),
      JSON.stringify({schema: 'rig-create/project@0', interview: {framing: [{id: 'reference', ...item}]}}));
    save({pending_options: ref});
    expect(() => readProject(root, now, 'package')).toThrow('INTERVIEW_OPTIONS_STALE: set.json');
    save({pending_options: observedSet});
    expect(() => readProject(root, now, 'package')).toThrow('INTERVIEW_OPTIONS_FILE: set.json');
    save({answer: original});
    const {interview} = readProject(root, now);
    expect(interview.records.map(row => [row.record, row.at, row.observedSet])).toEqual([
      ['interview.framing[0].answer', signedAt, observedSet],
      ['interview.framing[0].answer.agent_decision', changedAt, observedSet],
    ]);
    expect(interview.records.map(row => row.original)).toEqual([original, original.agent_decision]);
    expect(interview.diagnostics.map(row => row.code)).toEqual(['INTERVIEW_OPTIONS_STALE', 'INTERVIEW_OPTIONS_STALE']);
  } finally { rmSync(root, {recursive: true, force: true}); }
});
