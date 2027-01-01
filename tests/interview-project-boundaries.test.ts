import { expect, test } from 'bun:test';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { digest, partsDraftEditable, readProject, type SetRef } from '../src/interview-project.ts';
import { interviewOpenFixture } from './helpers/interview-open-fixture.ts';

const at = '2020-01-04T00:00:00Z';
const now = Date.parse(at);

test('a malformed stage or evaluation time cannot enable corrections to a parts draft', () => {
  const draft = { stage: 'parts-review' };
  const signed = { ...draft, signoffs: [{ stage: draft.stage, by: 'user', at }] };
  expect(partsDraftEditable(draft, now)).toBe(true);
  expect(partsDraftEditable(signed, now)).toBe(false);
  expect(partsDraftEditable(signed, NaN)).toBe(false);
  expect(partsDraftEditable(draft, Infinity)).toBe(false);
  expect(partsDraftEditable(Object.create(draft), now)).toBe(false);
  expect(partsDraftEditable({ stage: [draft.stage] }, now)).toBe(false);
  expect(partsDraftEditable({ ...draft, signoffs: {} }, now)).toBe(false);
  expect(partsDraftEditable({ ...signed, reopens: [{ stage: [draft.stage], at }] }, now)).toBe(false);
  for (const field of ['signoffs', 'reopens', 'amendments']) {
    expect(partsDraftEditable({ ...draft, [field]: new Array(1) }, now)).toBe(false);
  }
});

test('the retained set hash binds one path even when the first historical file is missing', async () => {
  const { root, close } = await interviewOpenFixture();
  try {
    const { project, questions } = readProject(root, now);
    const { ref, set } = questions[0]!;
    const missing = { ...ref, path: 'evidence/missing.json' };
    const value = { ['__proto__']: 'original', constructor: 'answer' };
    const answer = (binding: SetRef) => ({
      at, by: 'user', verbatim: 'Keep', choice: { spec: 'rig-create/interview-choice@1', set: { ...binding } },
      value,
    });
    const history = async (refs: SetRef[]) => {
      const framing = [{ id: set.question, history: refs.map(answer) }];
      await writeFile(join(root, 'project.json'), JSON.stringify({ ...project, interview: { framing } }));
    };
    await history([missing, missing]);
    const { records } = readProject(root, now).interview;
    expect(records.map(row => row.observedSet)).toEqual([null, null]);
    expect(records[0]!.original).toEqual(answer(missing));
    for (const pair of [[ref, missing], [missing, ref]]) {
      await history(pair);
      expect(() => readProject(root, now)).toThrow('INTERVIEW_CHOICE_INVALID: A retained set hash has conflicting paths');
    }
  } finally {
    await close();
  }
});

for (const field of ['stage', 'rule', 'kind'] as const) {
  test(`a one-element array cannot stand in for an interview option ${field}`, async () => {
    const { root, close } = await interviewOpenFixture();
    try {
      const { project, questions } = readProject(root, now);
      const { ref, set } = questions[0]!;
      const ask = set.asks[0]!;
      // A non-string kind bypasses the value fragment requirement and the kind counts.
      const withoutFragment = { ...ask.options.find(option => option.kind === 'other')!, id: 'extra', kind: ['value'] };
      const overrides = {
        stage: { stage: [set.stage] },
        rule: { assembly: { rule: ['single'] }, asks: [ask, { ...ask, id: 'second' }] },
        kind: { asks: [{ ...ask, options: [...ask.options, withoutFragment] }] },
      };
      const bytes = JSON.stringify({ ...set, ...overrides[field] });
      await writeFile(join(root, ref.path), bytes);
      const framing = [{ id: set.question, pending_options: { ...ref, sha256: digest(bytes) } }];
      await writeFile(join(root, 'project.json'), JSON.stringify({ ...project, interview: { framing } }));
      expect(() => readProject(root, now, 'package')).toThrow('INTERVIEW_OPTIONS_INVALID');
    } finally {
      await close();
    }
  });
}
