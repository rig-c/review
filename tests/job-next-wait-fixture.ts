import {afterEach} from 'bun:test';
import {join} from 'node:path';
import {writeFile} from 'node:fs/promises';
import {JOB_API_SCHEMA} from '../src/job-contract.ts';
import {type JobCLIOptions} from '../src/job-cli.ts';
import {jobFixture} from './helpers/job-api-fixture.ts';

// Every UI submission here is an explicitly synthetic test fixture. No real
// owner's review or producer acceptance is represented by these acts.
export function waitFixture() {
  const fixtures: Awaited<ReturnType<typeof jobFixture>>[] = [];
  const previousExit = process.exitCode;
  afterEach(async () => {
    process.exitCode = previousExit ?? 0;
    for (const f of fixtures.splice(0)) await f.close();
  });
  async function fixture(options: Parameters<typeof jobFixture>[0] = {}) {
    const f = await jobFixture(options);
    fixtures.push(f);
    return f;
  }
  async function prepared() {
    const f = await fixture();
    const publication = await f.publish();
    // #1235: the sample act is the comment-only act@10; it needs no ask.
    const page = await f.display(publication);
    const input = {...page, expectedGeneration: f.session.status().generation,
      submissionId: 'synthetic-wait-act', kind: 'comments',
      value: {comments: [{text: ' \n원문 그대로🙂\t '}]}};
    return {f, publication, page, input};
  }
  return {fixture, prepared};
}

export const locator = 'http://127.0.0.1:4100/jobs/job-1';
export const waitArgs = ['next', locator, '--until', 'act', '--wait-ms', '100'];
export function envelope(value: unknown, requestId = 'request-one') {
  return {schema: JOB_API_SCHEMA, verb: 'next', jobId: 'job-1', requestId, generation: 1, ok: true, value};
}
export const empty = () => envelope({events: [], cursor: null, status: 'timeout'});
export function options(fetcher: (url: string | URL | Request, init?: RequestInit) => Promise<Response>, output: string[] = []): JobCLIOptions {
  return {agentCapability: 'synthetic-agent', write: text => output.push(text), fetch: fetcher as typeof fetch};
}
export async function recordControl(name: string, value: unknown) {
  const text = JSON.stringify({probe: name, value});
  console.error(text);
  const directory = process.env.REVIEW568_EVIDENCE_DIR;
  if (directory) await writeFile(join(directory, name + '.json'), text + '\n');
}

export async function waitForMonotonicTarget(monotonicStarted: number, targetMs: number,
  onTimer: (handle: ReturnType<typeof setTimeout>) => void): Promise<void> {
  for (;;) {
    const remainingMs = targetMs - (performance.now() - monotonicStarted);
    if (remainingMs <= 0) return;
    await new Promise<void>(resolve => {onTimer(setTimeout(resolve, Math.ceil(remainingMs)));});
  }
}
