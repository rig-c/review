import { jobFixture } from './job-api-fixture.ts';
import historicalRig from '../fixtures/job-decision-1233/rig.json';
import { jobHash } from '../../src/job-api.ts';
import { JobStore } from '../../src/job-store.ts';
import { afterEach } from 'bun:test';
import { join } from 'node:path';

/** Import the base writer's finalized envelope and still into this disposable host. */
export function seedHistoricalRigStill(f: Awaited<ReturnType<typeof jobFixture>>, png?: Buffer) {
  const fixture = historicalRig;
  const bytes = png ?? Buffer.from(fixture.still.png, 'base64');
  const sha256 = png ? jobHash(png) : fixture.still.sha256;
  const act = {...fixture.receipt.value, jobId: f.session.jobId,
    still: {...fixture.receipt.value.still, path: sha256 + '.png', sha256}};
  const {store} = f.session as unknown as {store: JobStore<{acts: Record<string, unknown>}>};
  store.update(f.session.jobId, null, ({data}) => {
    data.acts[act.actId] = act;
    return {data, still: {actId: act.actId, pageId: fixture.request.pageId, submissionId: fixture.request.submissionId,
      sha256, binding: fixture.still.binding, png: bytes, actBytes: Buffer.from(JSON.stringify(act))}};
  });
  return {act, bytes, sha256};
}

export function setupJobFixtures() {
  const fixtures: Awaited<ReturnType<typeof jobFixture>>[] = [];
  afterEach(async () => { for (const fixture of fixtures.splice(0)) await fixture.close(); });
  return async function fixture() { const f = await jobFixture(); fixtures.push(f); return f; };
}

export async function consumerCLI(locator: string, actId: string, grant: string, destination?: string) {
  const args = [process.execPath, join(import.meta.dir, '../../src/entry.ts'), 'session', 'fetch-act',
    locator, '--act', actId, '--consumer-capability-stdin'];
  if (destination !== undefined) args.push('--still-out', destination);
  const env = {...process.env};
  delete env.RIG_REVIEW_JOB_AGENT_CAPABILITY;
  const child = Bun.spawn(args, {stdin: 'pipe', stdout: 'pipe', stderr: 'pipe', env});
  const timeout = setTimeout(() => child.kill(), 4000);
  try {
    child.stdin.write(grant + '\n');
    child.stdin.end();
    const [stdout, stderr, exit] = await Promise.all([
      new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited,
    ]);
    console.error(JSON.stringify({probe: '#557 consumer CLI', argv: args, exit, stdout, stderr}));
    return {stdout, stderr, exit};
  } finally {
    clearTimeout(timeout);
    if (child.exitCode === null) child.kill();
    await child.exited;
  }
}
