import { afterEach } from 'bun:test';
import { jobFixture } from './job-api-fixture.ts';

export function sourceFixtures() {
  const fixtures: Awaited<ReturnType<typeof jobFixture>>[] = [];
  afterEach(async () => { for (const fixture of fixtures.splice(0)) await fixture.close(); });
  async function fixture(options?: Parameters<typeof jobFixture>[0]) { const f = await jobFixture(options); fixtures.push(f); return f; }
  return { fixture, fixtures };
}
