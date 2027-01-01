import { afterEach } from 'bun:test';
import { rm } from 'node:fs/promises';
import type { JobStore } from '../../src/job-store.ts';
import { jobFixture } from './job-api-fixture.ts';

export function useJobSessionFixtures() {
  const fixtures: Awaited<ReturnType<typeof jobFixture>>[] = [];
  const stores: JobStore<unknown>[] = [];
  const directories: string[] = [];
  afterEach(async () => {
    for (const store of stores.splice(0)) store.close();
    for (const fixture of fixtures.splice(0)) await fixture.close();
    for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true });
  });

  async function fixture(options?: Parameters<typeof jobFixture>[0]) {
    const result = await jobFixture(options);
    fixtures.push(result);
    return result;
  }

  return { fixture, stores, directories };
}
