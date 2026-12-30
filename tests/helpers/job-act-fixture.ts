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

export {commentsAct};

export function useActFixture() {
  useTemporaryReviewState();
  const fixtures: Awaited<ReturnType<typeof jobFixture>>[] = [];
  afterEach(async () => { for (const fixture of fixtures.splice(0)) await fixture.close(); });
  async function fixture() { const f = await jobFixture(); fixtures.push(f); return f; }
  return fixture;
}
