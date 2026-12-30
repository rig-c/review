import { useTemporaryReviewState } from './temporary-review-state.ts';
import { afterEach } from 'bun:test';
import { jobFixture } from './job-api-fixture.ts';
import { type JobComment } from '../../src/job-host.ts';
import legacyComments from '../fixtures/comments-contract-legacy.json';

// Deliberately untyped fixture permits planted malformed packets at the public decoder.
function commentsAct(): any {
  const old = JSON.parse(legacyComments.records['@2'].raw);
  const {words: _words, ...value} = old.value;
  return {...old, schema: 'rig-review/act@6', value: {...value, comments: [] as JobComment[]}};
}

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

export {commentsAct, packagePicksCommentsAct};

export function useActFixture() {
  useTemporaryReviewState();
  const fixtures: Awaited<ReturnType<typeof jobFixture>>[] = [];
  afterEach(async () => { for (const fixture of fixtures.splice(0)) await fixture.close(); });
  async function fixture() { const f = await jobFixture(); fixtures.push(f); return f; }
  return fixture;
}
