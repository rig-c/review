import { test, expect } from 'bun:test';
import { setupJobFixtures, consumerCLI, seedHistoricalRigStill } from './helpers/job-api-support.ts';
import { JOB_API_SCHEMA, jobActDeliveryLimit } from '../src/job-contract.ts';
import { jobBodyLimit, createJobHostPorts } from '../src/job-api.ts';
import { join } from 'node:path';
import { mkdir, writeFile, readFile, readdir } from 'node:fs/promises';
import { rigStillInput } from './helpers/job-rig-still.ts';
import { padSyntheticPng } from './helpers/job-api-fixture.ts';
import { createJobFront } from '../src/job-front.ts';
import { jobCommand } from '../src/job-cli.ts';

const fixture = setupJobFixtures();

test('#557 control default comment fetch keeps the API envelope and exact reviewer value', async () => {
  const f = await fixture();
  const publication = await f.publish();
  const page = await f.display(publication);
  const value = {comments: [{text: ' \n원문 그대로\t '}]};
  const saved = await f.ports.commitUIAct(f.session.jobId, f.uiRequest({...page,
    expectedGeneration: f.session.status().generation, submissionId: '557-default', kind: 'comments', value}));
  expect(saved.ok).toBe(true);
  if (!saved.ok) throw new Error(saved.error.code);
  const request = {...f.base(), verb: 'fetch-act', actId: saved.value.actId};
  const response = await f.call(request, f.session.writerGrant().fetchCapability);
  expect(await response.text()).toBe(JSON.stringify({schema: JOB_API_SCHEMA, verb: 'fetch-act',
    jobId: f.session.jobId, requestId: request.requestId, generation: f.session.status().generation,
    ok: true, value: saved.value}));
  expect(saved.value.schema).toBe('rig-review/act@10');
  expect(saved.value).not.toHaveProperty('still');
  expect(saved.value.value).toEqual(value);
});

test('#557 R08 raw negotiation returns the act bytes while the default envelope remains separate', async () => {
  const f = await fixture();
  const publication = await f.publish();
  const page = await f.display(publication);
  const saved = await f.ports.commitUIAct(f.session.jobId, f.uiRequest({...page,
    expectedGeneration: f.session.status().generation, submissionId: '557-raw', kind: 'comments',
    value: {comments: [{text: ' \n원문\t '}]}}));
  expect(saved.ok).toBe(true);
  if (!saved.ok) throw new Error(saved.error.code);
  const response = await f.ports.handleJobApi(new Request(f.origin + `/jobs/${f.session.jobId}/api`, {
    method: 'POST', headers: {'Content-Type': 'application/json', Accept: 'application/vnd.rig-review.act+json',
      Authorization: 'Bearer ' + f.session.writerGrant().fetchCapability},
    body: JSON.stringify({...f.base(), verb: 'fetch-act', actId: saved.value.actId}),
  }));
  expect(response.status).toBe(200);
  expect(await response.text()).toBe(JSON.stringify(saved.value));
});

test('#557 control unauthorized capture refuses before reading a larger request stream', async () => {
  const f = await fixture();
  let pulls = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulls++;
      controller.enqueue(new Uint8Array(jobBodyLimit + 1));
      controller.close();
    },
  }, {highWaterMark: 0});
  const response = await f.ports.commitUIAct(f.session.jobId, new Request(f.origin + `/jobs/${f.session.jobId}/ui/acts`, {
    method: 'POST', headers: {'Content-Type': 'application/json', Origin: f.origin,
      'X-Review-Capability': f.credentials.agent}, body,
  }));
  expect(response.ok).toBe(false);
  if (!response.ok) expect(response.error.code).toBe('JOB_CAPABILITY_REQUIRED');
  expect(pulls).toBe(0);
});

test('#557 control an agent bearer cannot negotiate raw act or PNG consumer reads', async () => {
  const f = await fixture();
  for (const accept of ['application/vnd.rig-review.act+json', 'image/png']) {
    const response = await f.ports.handleJobApi(new Request(f.origin + `/jobs/${f.session.jobId}/api`, {
      method: 'POST', headers: {'Content-Type': 'application/json', Accept: accept,
        Authorization: 'Bearer ' + f.credentials.agent},
      body: JSON.stringify({...f.base(), verb: 'fetch-act', actId: 'missing'}),
    }));
    expect(response.status).toBe(403);
    expect((await response.json()).error.code).toBe('JOB_CAPABILITY_REQUIRED');
  }
});

test('#557 R09 production CLI consumes its existing grant on stdin and writes only raw act bytes', async () => {
  const f = await fixture();
  const publication = await f.publish();
  const page = await f.display(publication);
  const saved = await f.ports.commitUIAct(f.session.jobId, f.uiRequest({...page,
    expectedGeneration: f.session.status().generation, submissionId: '557-cli', kind: 'comments',
    value: {comments: [{text: ' \n원문\t '}]}}));
  expect(saved.ok).toBe(true);
  if (!saved.ok) throw new Error(saved.error.code);
  const server = Bun.serve({hostname: '127.0.0.1', port: 0,
    fetch: request => f.ports.handleJobApi(new Request(f.origin + new URL(request.url).pathname, request))});
  try {
    const grant = f.session.writerGrant().fetchCapability;
    const output = await consumerCLI(server.url.origin + `/jobs/${f.session.jobId}`, saved.value.actId, grant);
    expect(output.exit).toBe(0);
    expect(output.stdout).toBe(JSON.stringify(saved.value));
    expect(output.stderr).toBe('');
    expect(output.stdout + output.stderr).not.toContain(grant);
  } finally {
    await server.stop(true);
  }
});

test('#557 control oversized stdin grant fails before any request or stdout', async () => {
  let requests = 0;
  const server = Bun.serve({hostname: '127.0.0.1', port: 0, fetch: () => {
    requests++;
    return new Response('unexpected request', {status: 500});
  }});
  try {
    const output = await consumerCLI(server.url.origin + '/jobs/oversized-input', 'absent', 'x'.repeat(4097));
    expect(output.exit).not.toBe(0);
    expect(output.stdout).toBe('');
    expect(output.stderr).toContain('JOB_');
    expect(requests).toBe(0);
  } finally {
    await server.stop(true);
  }
});

test('#557 R10 one production CLI call writes the PNG before emitting exact act bytes', async () => {
  const f = await fixture();
  const {act, bytes, sha256} = seedHistoricalRigStill(f);
  const destination = join(f.scratch, 'consumer-output');
  await mkdir(destination);
  await writeFile(join(destination, 'consumer-owned.txt'), 'preserve');
  const server = Bun.serve({hostname: '127.0.0.1', port: 0,
    fetch: request => f.ports.handleJobApi(new Request(f.origin + new URL(request.url).pathname, request))});
  try {
    const output = await consumerCLI(server.url.origin + `/jobs/${f.session.jobId}`, act.actId,
      f.session.writerGrant().fetchCapability, destination);
    expect(output.exit).toBe(0);
    expect(output.stdout).toBe(JSON.stringify(act));
    expect(output.stderr).toBe('');
    expect((await readFile(join(destination, sha256 + '.png'))).equals(bytes)).toBe(true);
    expect((await readdir(destination)).sort()).toEqual([sha256 + '.png', 'consumer-owned.txt'].sort());
  } finally {
    await server.stop(true);
  }
});

test('#557 R11 failed PNG read emits empty stdout and preserves consumer-owned files', async () => {
  const f = await fixture();
  const {act} = seedHistoricalRigStill(f);
  const destination = join(f.scratch, 'consumer-output');
  await mkdir(destination);
  await writeFile(join(destination, 'act.json'), 'consumer-owned-before-command');
  const server = Bun.serve({hostname: '127.0.0.1', port: 0, fetch: request => {
    if (request.headers.get('accept') === 'image/png') {
      return Response.json({schema: JOB_API_SCHEMA, ok: false,
        error: {code: 'JOB_STILL_CAPTURE_FAILED', message: 'JOB_STILL_CAPTURE_FAILED'}}, {status: 409});
    }
    return f.ports.handleJobApi(new Request(f.origin + new URL(request.url).pathname, request));
  }});
  try {
    const output = await consumerCLI(server.url.origin + `/jobs/${f.session.jobId}`, act.actId,
      f.session.writerGrant().fetchCapability, destination);
    expect(output.exit).not.toBe(0);
    expect(output.stdout).toBe('');
    expect(output.stderr).toContain('JOB_STILL_CAPTURE_FAILED');
    expect(await readdir(destination)).toEqual(['act.json']);
    expect(await readFile(join(destination, 'act.json'), 'utf8')).toBe('consumer-owned-before-command');
  } finally {
    await server.stop(true);
  }
});

test('#557 backend actual HTTP front reads a legacy 8 MiB capture request and exports both historical representations', async () => {
  const f = await fixture();
  const {input, bytes} = await rigStillInput(f);
  const png = padSyntheticPng(bytes, 8 * 1024 * 1024);
  const capture = {...input.capture, png: 'data:image/png;base64,' + png.toString('base64')};
  let front: ReturnType<typeof createJobFront>;
  const server = Bun.serve({hostname: '127.0.0.1', port: 0,
    fetch: async request => await front.fetch(request) ?? new Response(null, {status: 404})});
  const origin = server.url.origin;
  front = createJobFront({origin, ports: createJobHostPorts(f.session, origin), resource: async () => ''});
  try {
    const before = f.session.status();
    const response = await fetch(origin + `/jobs/${f.session.jobId}/ui/acts`, {method: 'POST',
      headers: {'Content-Type': 'application/json', Origin: origin, 'X-Review-Capability': f.credentials.ui},
      body: JSON.stringify({...input, capture})});
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ok: false, error: {code: 'JOB_ACT_KIND_DISABLED'}});
    expect(f.session.status()).toEqual(before);
    const {act} = seedHistoricalRigStill(f, png);
    const grant = f.session.writerGrant().fetchCapability;
    for (const accept of ['application/vnd.rig-review.act+json', 'image/png']) {
      const fetched = await fetch(origin + `/jobs/${f.session.jobId}/api`, {method: 'POST',
        headers: {'Content-Type': 'application/json', Accept: accept, Authorization: 'Bearer ' + grant},
        body: JSON.stringify({...f.base(), verb: 'fetch-act', actId: act.actId})});
      expect(fetched.status).toBe(200);
      expect(fetched.headers.get('content-type')).toBe(accept);
      expect(Buffer.from(await fetched.arrayBuffer()).equals(accept === 'image/png' ? png : Buffer.from(JSON.stringify(act)))).toBe(true);
    }
    const nonRig = await fetch(origin + `/jobs/${f.session.jobId}/ui/acts`, {method: 'POST',
      headers: {'Content-Type': 'application/json', Origin: origin, 'X-Review-Capability': f.credentials.ui},
      body: JSON.stringify({...input, kind: 'checkpoint', value: {words: 'x'.repeat(jobBodyLimit)}})});
    expect(nonRig.status).toBe(413);
    expect((await nonRig.json()).error.code).toBe('JOB_BODY_LIMIT');
  } finally {
    front.stop();
    await server.stop(true);
  }
}, 15000);

test('#557 backend consumer bounds stdin and raw streams before filesystem or stdout mutation', async () => {
  const f = await fixture();
  let requests = 0, cancelled = false, stdout = '';
  const input = new ReadableStream<Uint8Array>({
    pull(controller) {controller.enqueue(new Uint8Array(4097));},
    cancel() {cancelled = true;},
  }, {highWaterMark: 0});
  await expect(jobCommand(['fetch-act', f.origin + '/jobs/' + f.session.jobId, '--act', 'absent',
    '--consumer-capability-stdin'], {consumerInput: input,
    fetch: Object.assign(async () => {requests++; throw new Error('must not request');}, {preconnect: fetch.preconnect}),
    write: text => {stdout += text;}})).rejects.toThrow('JOB_BODY_LIMIT');
  expect(requests).toBe(0);
  expect(cancelled).toBe(true);
  const overflow = new ReadableStream<Uint8Array>({
    pull(controller) {controller.enqueue(new Uint8Array(jobActDeliveryLimit + 1));},
  }, {highWaterMark: 0});
  await expect(jobCommand(['fetch-act', f.origin + '/jobs/' + f.session.jobId, '--act', 'absent'], {
    consumerCapability: f.session.writerGrant().fetchCapability, write: text => {stdout += text;},
    fetch: Object.assign(async () => new Response(overflow, {headers: {'Content-Length': '1'}}), {preconnect: fetch.preconnect}),
  })).rejects.toThrow('JOB_BODY_LIMIT');
  expect(stdout).toBe('');
});
