import {lstatSync} from 'node:fs';
import {readFile, readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {
  JOB_API_SCHEMA,
  type JobFailure,
  type JobHostOptions,
  type JobHostReuseExpectation,
  type JobOwnerHost,
  type JobResponseValues,
} from '../../src/job-host.ts';
import {jobFixture} from './job-api-fixture.ts';

export const originalFetch = globalThis.fetch;

export function createJobHostAttachFixtures() {
  const fixtures: Awaited<ReturnType<typeof jobFixture>>[] = [];
  const hosts: JobOwnerHost[] = [];
  const servers: ReturnType<typeof Bun.serve>[] = [];

  async function cleanup() {
    globalThis.fetch = originalFetch;
    for (const server of servers.splice(0)) server.stop(true);
    for (const host of hosts.splice(0)) host.stop();
    for (const f of fixtures.splice(0)) await f.close();
  }

  async function createFixture() {
    const f = await jobFixture();
    fixtures.push(f);
    return f;
  }

  return {createFixture, hosts, servers, cleanup};
}

export function baseOptions(f: Awaited<ReturnType<typeof jobFixture>>): JobHostOptions {
  return {
    root: f.root,
    stateDir: join(f.scratch, 'host-state'),
    fingerprint: 'f'.repeat(64),
    reviewer: {id: 'declared-owner', role: 'owner'},
    readPublished: async () => f.getContext(),
    readerId: 'reader/1',
    installWriterBinding: () => {},
    bindingId: 'writer/1',
    partsEnumerator: f.partsEnumerator,
    partsEnumeratorId: 'parts/1',
  };
}

export function cloneExpected(expected: JobHostReuseExpectation): JobHostReuseExpectation {
  return {
    jobId: expected.jobId,
    origin: expected.origin,
    listenerIncarnation: expected.listenerIncarnation,
    binding: {
      ...expected.binding,
      reviewer: {...expected.binding.reviewer},
    },
  };
}

// CP1 independent repair controls. Their original RED input is frozen separately.
export function observed(expected: JobHostReuseExpectation) {
  const paths = {root: expected.binding.root, stateDir: expected.binding.stateDir,
    store: join(expected.binding.stateDir, 'jobs.sqlite'),
    record: join(expected.binding.stateDir, 'job-ui', expected.jobId + '.json')};
  return Object.fromEntries(Object.entries(paths).map(([key, path]) => {
    const {dev, ino} = lstatSync(path); return [key, {dev, ino}];
  }));
}

export function probeRequest(owner: JobOwnerHost, body: unknown, signal?: AbortSignal) {
  return new Request(owner.origin + `/jobs/${owner.session.jobId}/host`, {method: 'POST',
    headers: {'Content-Type': 'application/json', Origin: new URL(owner.origin).origin,
      'X-Review-Capability': owner.session.hostCredentials().ui},
    body: JSON.stringify(body), signal});
}

type SemanticValues = JobResponseValues & {ask: never};

type SemanticReply<Value> = (
  | {ok: true; value: Value; error?: never}
  | (JobFailure & {value?: never})
) & {generation: number};

export async function semantic<Verb extends keyof SemanticValues>(
  host: JobOwnerHost,
  verb: Verb,
  fields: Record<string, unknown> = {},
  agentCapability = host.session.hostCredentials().agent,
): Promise<SemanticReply<SemanticValues[Verb]>> {
  const response = await host.ports.handleJobApi(new Request(host.origin + `/jobs/${host.session.jobId}/api`, {
    method: 'POST', headers: {'Content-Type': 'application/json',
      Authorization: 'Bearer ' + agentCapability},
    body: JSON.stringify({schema: JOB_API_SCHEMA, jobId: host.session.jobId,
      requestId: verb + '-repair', verb, ...fields})}));
  return await response.json() as SemanticReply<SemanticValues[Verb]>;
}

export async function stateImage(path: string): Promise<Record<string, unknown>> {
  const image: Record<string, unknown> = {};
  async function visit(path: string, label: string) {
    const info = lstatSync(path);
    image[label] = {dev: info.dev, ino: info.ino, mode: info.mode, mtime: info.mtimeMs,
      ...(info.isFile() ? {bytes: (await readFile(path)).toString('base64')} : {})};
    if (info.isDirectory()) for (const name of (await readdir(path)).sort()) await visit(join(path, name), label + '/' + name);
  }
  await visit(path, '.'); return image;
}
