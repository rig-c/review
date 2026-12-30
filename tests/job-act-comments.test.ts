import { expect, test } from 'bun:test';
import { seedHistoricalCheckpointAct, seedHistoricalCheckpointAsk } from './helpers/historical-checkpoint-act.ts';
import { jobHash } from '../src/job-api.ts';
import { parseCommentsAct, parseContextCommentsAct, projectComments, parseRecordAct } from '../src/job-host.ts';
import { legacyFeedbackComments } from '../src/feedback-export.ts';
import legacyComments from './fixtures/comments-contract-legacy.json';
import { commentsAct, useActFixture } from './helpers/job-act-fixture.ts';

const fixture = useActFixture();

const feedbackAnchor = (id = 'feedback-one') => ({id, frameStart: 3, frameEnd: 3,
  target: {kind: 'slot' as const, name: 'sleeve'}, category: 'defect' as const});

test('#653 P1 checkpoint comment and top-level checkpoint share declared evidence mapping validation', () => {
  const act = commentsAct();
  act.source.plan.steps.push({id: 'step-two', hash: '2'.repeat(64)});
  act.source.checkpointEvidence = [{schema: 'rig-review-checkpoint-evidence/1', checkpointId: 'checkpoint-c', planStepId: 'step-one',
    tiles: [{id: 'tile', label: 'Declared tile', path: 'evidence/tile.png', sha256: 'a'.repeat(64)}],
    table: {path: 'evidence/table.json', sha256: 'b'.repeat(64)}, routesText: 'Pass or fail', recommendationText: 'Inspect this'}];
  act.value = {checkpointId: 'checkpoint-c', planStepId: 'step-one', outcome: 'pass',
    comments: [{text: 'Inspect checkpoint', anchor: {checkpointId: 'checkpoint-c', planStepId: 'step-one'}}]};
  expect(parseCommentsAct(act).value.comments).toEqual(act.value.comments);
  const contradictory = structuredClone(act);
  contradictory.value.comments[0].anchor.planStepId = 'step-two';
  expect(() => parseCommentsAct(contradictory)).toThrow('JOB_ACT_INVALID');
  const wrongTopLevel = structuredClone(act); wrongTopLevel.value.planStepId = 'step-two';
  expect(() => parseCommentsAct(wrongTopLevel)).toThrow('JOB_ACT_INVALID');
  const absent = structuredClone(act); delete absent.source.checkpointEvidence;
  absent.value.planStepId = 'step-two'; absent.value.comments[0].anchor.planStepId = 'step-two';
  expect(parseCommentsAct(absent).schema).toBe('rig-review/act@6');
});

test('#646 empty-comments: fresh blank refuses, historical empty/whitespace fields remain display-only', () => {
  expect(projectComments(parseCommentsAct(commentsAct()).value.comments)).toBe('');
  expect(() => parseCommentsAct({...commentsAct(), value: {...commentsAct().value, comments: [{text: ' \n'}]}})).toThrow('JOB_ACT_INVALID');
});

test('#646 parts-same-action: verdict and signoff retain separate identities and identical comments', () => {
  const old = JSON.parse(legacyComments.records['@5'].raw), comments = [{text: 'Approve overall'}];
  const verdict = parseCommentsAct({...old, schema: 'rig-review/act@6', value: {verdict: 'approved', comments}});
  const signoff = parseCommentsAct({...old, schema: 'rig-review/act@6', actId: 'separate-signoff', kind: 'signoff',
    value: {stage: 'parts-approved', decision: 'approved', comments}});
  expect(signoff.actId).not.toBe(verdict.actId);
  expect(projectComments(signoff.value.comments)).toBe('[general]\nApprove overall');
  expect(projectComments(signoff.value.comments)).toBe(projectComments(verdict.value.comments));
});

test('#646 legacy-fields-display: each old field yields one unmodified general display entry', () => {
  expect(legacyFeedbackComments(['  old\n', '', 'mesh'])).toEqual([{text: '  old\n'}, {text: ''}, {text: 'mesh'}]);
  for (const record of Object.values(legacyComments.records)) expect(jobHash(record.raw)).toBe(record.sha256);
  expect(parseRecordAct(JSON.parse(legacyComments.records['@4'].raw)).schema).toBe('rig-review/act@4');
});

test('#646 closed-key-negative: mixed anchors, historical words and browser plan mapping refuse', () => {
  const act = commentsAct();
  for (const value of [{...act.value, words: ''}, {...act.value, comments: [{text: 'x', note: ''}]},
    {...act.value, outcome: ['pass']},
    {...act.value, comments: [{summary: 'x'}]}, {...act.value, comments: [{text: 'x', anchor: {kind: 'region'}}]},
    {...act.value, comments: [{text: 'x', anchor: {...feedbackAnchor(), checkpointId: 'step-one', planStepId: 'step-one'}}]}]) {
    expect(() => parseCommentsAct({...act, value})).toThrow('JOB_ACT_INVALID');
  }
  expect(() => parseCommentsAct({...act, kind: ['checkpoint']})).toThrow('JOB_ACT_INVALID');
  // The request wrapper defers value validation to the ordinary finalizer/commit port.
  // The existing pending-checkpoint test below proves that port refuses browser planStepId.
});

// #1229: checkpoint asks and submissions are retired; historical act@6 checkpoint acts still replay and check digest conflicts.
test('#646 and #1229 source-and-replay-negative: fresh checkpoint submissions refuse while historical act@6 replay digest stays authoritative', async () => {
  const f = await fixture(), publication = await f.publish(),
    ask = seedHistoricalCheckpointAsk(f.session, publication.publicationId, {kind: 'checkpoint', checkpointId: 'step-one'}),
    page = await f.display(publication);
  const base = {...page, askId: ask.askId, expectedGeneration: f.session.status().generation, submissionId: '646-writer-off',
    kind: 'checkpoint', value: {checkpointId: 'step-one', outcome: 'pass', comments: [{text: 'one'}, {text: 'two'}]}};
  const generation = f.session.status().generation;
  expect(await f.ports.commitUIAct(f.session.jobId, f.uiRequest(base))).toMatchObject({ok: false, error: {code: 'JOB_ACT_KIND_DISABLED'}});
  expect(f.session.status().generation).toBe(generation);
  const stored = seedHistoricalCheckpointAct(f.session, {
    ...page, expectedGeneration: generation, submissionId: '646-replayed',
    checkpointId: 'step-one', value: {checkpointId: 'step-one', outcome: 'pass', words: 'one\ntwo'},
  });
  const input = {...page, askId: stored.askId, expectedGeneration: generation, submissionId: '646-replayed',
    kind: 'checkpoint', value: {checkpointId: 'step-one', outcome: 'pass', words: 'one\ntwo'}};
  expect(stored.schema).toBe('rig-review/act@6');
  expect(stored.value).toEqual({checkpointId: 'step-one', planStepId: 'step-one', outcome: 'pass',
    comments: [{text: 'one\ntwo', anchor: {checkpointId: 'step-one', planStepId: 'step-one'}}]});
  expect(await f.ports.commitUIAct(f.session.jobId, f.uiRequest(input))).toEqual({ok: true, value: stored});
  const changed = await f.ports.commitUIAct(f.session.jobId, f.uiRequest({...input, value: {...input.value, words: 'two\none'}}));
  expect(changed).toMatchObject({ok: false, error: {code: 'JOB_IDEMPOTENCY_CONFLICT'}});
  expect(f.session.readActExport(stored.actId, false).toString()).toBe(JSON.stringify(stored));
});

test('#646 parts-and-feedback-text-limits: reuse existing feedback and scalar limits', () => {
  const act = commentsAct();
  const withText = (text: string) => ({...act, value: {...act.value, comments: [{text, anchor: feedbackAnchor()}]}});
  expect(parseCommentsAct(withText('x'.repeat(1000))).value.comments[0]!.text).toHaveLength(1000);
  for (const text of ['x'.repeat(1001), 'line\nline']) expect(() => parseCommentsAct(withText(text))).toThrow('JOB_ACT_INVALID');
  expect(() => projectComments([{text: 'x'.repeat(10000)}])).toThrow('JOB_ACT_INVALID');
});

test('#646 later-Apply-stable-wording: changing capture identity preserves logical target label', () => {
  const before = {text: 'Fix this', anchor: feedbackAnchor('old')}, after = {text: 'Fix this', anchor: feedbackAnchor('new')};
  expect(projectComments([before])).toBe('[["slot","sleeve",3,3,null]]\nFix this');
  expect(projectComments([after])).toBe(projectComments([before]));
});

test('#646 survey bytes stay readable and incomplete act@6 picks refuse', () => {
  const act = commentsAct();
  expect(() => parseCommentsAct({...act, kind: 'interview-picks', value: {comments: []}})).toThrow('JOB_ACT_INVALID');
  expect(jobHash(legacyComments.records.survey.raw)).toBe(legacyComments.records.survey.sha256);
  const survey = JSON.parse(legacyComments.records.survey.raw);
  expect(survey.picks[0].other_text).toBe('한글\r\nKeep spaces  \ne\u0301');
  expect(survey.note).toBe('  \n');
});

test('#646 question-answer-anchor-excluded: no question/ask feedback arm is invented', () => {
  const act = commentsAct();
  for (const anchor of [{questionId: 'framing', itemId: 'palette'}, {ask: 'palette'}]) {
    expect(() => parseCommentsAct({...act, value: {...act.value, comments: [{text: 'Answer text', anchor}]}})).toThrow('JOB_ACT_INVALID');
  }
});

function packagePicksCommentsAct() {
  const {source, ...envelope} = commentsAct();
  const sha256 = 'a'.repeat(64);
  const crop = {path: `comment-crops/${sha256}.png`, sha256, width: 2, height: 3};
  return {...envelope, source: {...source, optionSet: {id: 'set-one', sha256}}, kind: 'interview-picks', value: {
    questionId: 'question-one', note: '  Survey note\r\n', selections: [
      {itemId: 'palette', optionId: 'other', otherText: '한글\r\n  '},
      {itemId: 'framing', optionId: 'wide', otherText: null},
    ],
    comments: [
      {text: '  첫 번째\r\n'},
      {text: 'Second\t ', anchor: {name: 'reference.png'}},
      {text: 'e\u0301\nThird', anchor: {name: 'reference.png', imageRegion: {x: 1, y: 2, width: 2, height: 3}, crop, nativeCrop: crop}},
    ],
  }};
}

test('#646 act@6 decodes package picks with exact comment text, order and image anchors', () => {
  const input = packagePicksCommentsAct();
  const decoded = parseCommentsAct(input);
  const {questionId, selections, note, comments} = input.value;
  expect(JSON.stringify(decoded)).toBe(JSON.stringify({...input, value: {questionId, selections, note, comments}}));
  expect(projectComments(decoded.value.comments)).toBe('[general]\n  첫 번째\r\n\n\n[["reference.png"]]\nSecond\t \n\n[["reference.png"]]\ne\u0301\nThird');
});

test('#646 act@6 picks refuses words, unknown members and checkpoint anchors by name', () => {
  const act = packagePicksCommentsAct();
  for (const extra of [
    {words: ''},
    {selections: [{...act.value.selections[0], extra: true}]},
    {comments: [{text: 'x', anchor: {name: 'reference.png', extra: true}}]},
    {comments: [{text: 'x', anchor: {checkpointId: 'step-one', planStepId: 'step-one'}}]},
    {comments: [{text: 'x', anchor: {questionId: 'question-one', itemId: 'palette'}}]},
  ]) expect(() => parseCommentsAct({...act, value: {...act.value, ...extra}})).toThrow('JOB_ACT_INVALID');
});

test('#646 picks requires an option-set identity and keeps act@7 closed', () => {
  const act = packagePicksCommentsAct();
  expect(() => parseCommentsAct({...act, source: {...act.source, optionSet: null}})).toThrow('JOB_ACT_INVALID');
  expect(() => parseContextCommentsAct({...act, schema: 'rig-review/act@7'})).toThrow('JOB_ACT_INVALID');
});
