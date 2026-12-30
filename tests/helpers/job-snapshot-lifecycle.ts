import {Database} from 'bun:sqlite';
import {join} from 'node:path';
import type {JobCloseRequest} from '../../src/job-contract.ts';
import {jobFixture} from './job-api-fixture.ts';

type Fixture = Awaited<ReturnType<typeof jobFixture>>;

export function createLifecycleFixtures() {
  const fixtures: Fixture[] = [];
  async function fixture() {
    const value = await jobFixture();
    fixtures.push(value);
    return value;
  }
  async function cleanup() {
    for (const fixture of fixtures.splice(0)) await fixture.close();
  }
  return {fixture, cleanup};
}

export function closeRequest(f: Fixture): JobCloseRequest {
  return {...f.base(), verb: 'close', expectedGeneration: f.session.status().generation,
    idempotencyKey: 'lifecycle-close', reason: 'explicit lifecycle control'};
}
export function stored(f: Fixture) {
  const database = new Database(join(f.state, 'jobs.sqlite'));
  try {
    return database.query<{document: string; active: number; revision: number}, [string]>(
      'SELECT document,active,revision FROM jobs WHERE job_id=?').get(f.session.jobId)!;
  } finally { database.close(); }
}
