import { expect, test } from 'bun:test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type PublicationV3 } from '../src/job-contract.ts';
import { jobHash } from '../src/job-api.ts';
import { assertStoredCheckpointEvidence } from '../src/job-source.ts';
import { retainedPublicationRoutes } from '../src/job-front.ts';
import { JobSession } from '../src/job-session.ts';
import { JobError } from '../src/job-store.ts';
import { seedHistoricalCheckpointAsk } from './helpers/historical-checkpoint-act.ts';
import { writeWorkspaceFile } from './helpers/job-record-fixture.ts';
import { checkpointFixtures } from './helpers/job-checkpoint-evidence-fixtures.ts';

const { packageFixture, evidence, contextWithEvidence, recordFixture, metadata, tamper } = checkpointFixtures();

function expectSourceMismatch(read: () => unknown) {
  let refusal: unknown;
  try {read();} catch (error) {refusal = error;}
  expect(refusal).toBeInstanceOf(JobError);
  expect(refusal).toMatchObject({code: 'JOB_SOURCE_MISMATCH'});
}

test('v3 package table route returns exact pinned raw JSON for authenticated projection comparison', async () => {
  const f = await packageFixture(), {packet, context, document} = contextWithEvidence(f);
  const raw = Buffer.from(JSON.stringify(document, null, 2) + '\n');
  const table = {...packet.table, ...writeWorkspaceFile(f.root, packet.table.path, raw)};
  f.setContext({...context, checkpointEvidence: [{...packet, table}],
    files: context.files.map(file => file.path === table.path ? {path: table.path, sha256: table.sha256} : file)});
  const publication = await f.publish(), body = await (await metadata(f.session, publication)).json();
  const projected = body.checkpointEvidence[0].table;
  expect(projected.url).toBe('/api/checkpoint-evidence/step-one/table');
  expect(publication.source.checkpointEvidence![0]!.table).toEqual(table);
  expect(Object.hasOwn(publication.source.checkpointEvidence![0]!.table, 'url')).toBe(false);
  writeFileSync(join(f.root, table.path), '{}');
  const response = await metadata(f.session, publication, projected.url.slice(1));
  expect(response.status).toBe(200);
  const retainedBytes = Buffer.from(await response.arrayBuffer());
  expect(retainedBytes).toEqual(raw);
  expect(jobHash(retainedBytes)).toBe(publication.source.checkpointEvidence![0]!.table.sha256);
  const sealed = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(retainedBytes));
  expect({schema: projected.schema, columns: projected.columns, rows: projected.rows}).toEqual(sealed);
  expect(sealed.rows.length).toBe(103);
  const routes = retainedPublicationRoutes(f.session), path = projected.url.slice(1);
  const head = await routes(f.session.jobId, publication.publicationId, publication.instanceKey, path,
    new Request('http://127.0.0.1/' + path, {method: 'HEAD'}));
  expect(head.status).toBe(200);
  expect(head.headers.get('content-length')).toBe(String(raw.length));
  expect(await head.text()).toBe('');
});

test('v3 record table route enforces checkpoint association, instance and retained SHA', async () => {
  const f = recordFixture(), publication = await f.session.execute(f.request, new AbortController().signal) as PublicationV3;
  const body = await (await metadata(f.session, publication)).json(), table = body.checkpointEvidence[0].table;
  expect(table.url).toBe('/api/checkpoint-evidence/step_layout/table');
  const response = await metadata(f.session, publication, table.url.slice(1));
  expect(response.status).toBe(200);
  const bytes = Buffer.from(await response.arrayBuffer());
  expect(jobHash(bytes)).toBe(publication.source.checkpointEvidence![0]!.table.sha256);
  expect(JSON.parse(bytes.toString())).toEqual(f.packet.document);
  for (const path of ['api/checkpoint-evidence/step_weights/table', 'api/checkpoint-evidence/undeclared/table',
    'api/checkpoint-evidence/step_layout/table/evidence/table.json', 'api/checkpoint-evidence/step_layout/table?path=project.json']) {
    const refusal = await metadata(f.session, publication, path);
    expect(refusal.status).toBe(404); await refusal.text();
  }
  const routes = retainedPublicationRoutes(f.session), path = table.url.slice(1);
  const wrong = await routes(f.session.jobId, publication.publicationId, '0'.repeat(64), path, new Request('http://127.0.0.1/' + path));
  expect(wrong.status).toBe(409); await wrong.text();
  const retained = f.session.retainedSourceV3(publication.publicationId);
  writeFileSync(join(retained.snapshotRoot, f.packet.packet.table.path), '{}');
  const mismatch = await metadata(f.session, publication, path);
  expect(mismatch.status).toBe(409);
  expect(await mismatch.json()).toMatchObject({error: {code: 'JOB_SOURCE_MISMATCH', message: 'CHECKPOINT_EVIDENCE_HASH_MISMATCH'}});
});

test('v3 sealed raw table exposes same-source metadata row and column corruption without another grammar', async () => {
  const f = await packageFixture(); contextWithEvidence(f);
  const publication = await f.publish(), original = await (await metadata(f.session, publication)).json();
  const table = original.checkpointEvidence[0].table;
  expect(table.url).toBe('/api/checkpoint-evidence/step-one/table');
  const raw = Buffer.from(await (await metadata(f.session, publication, table.url.slice(1))).arrayBuffer());
  expect(jobHash(raw)).toBe(publication.source.checkpointEvidence![0]!.table.sha256);
  const sealed = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(raw));
  for (const change of [
    (value: any) => {value.rows[0][2] = 'corrupted classification';},
    (value: any) => {value.rows.reverse();},
    (value: any) => {value.columns[0] = 'corrupted column';},
    (value: any) => {value.schema = 'corrupted schema';},
  ]) {
    const corrupted = structuredClone(original);
    change(corrupted.checkpointEvidence[0].table);
    expect(corrupted.sourceHash).toBe(publication.source.sourceHash);
    expect(corrupted.checkpointEvidence[0].table.sha256).toBe(publication.source.checkpointEvidence![0]!.table.sha256);
    const projected = corrupted.checkpointEvidence[0].table;
    expect({schema: projected.schema, columns: projected.columns, rows: projected.rows}).not.toEqual(sealed);
  }
});

test('v3 absent legacy package and record evidence have no table route', async () => {
  const f = await packageFixture(), publication = await f.publish();
  const pkg = await metadata(f.session, publication, 'api/checkpoint-evidence/step-one/table');
  expect(pkg.status).toBe(404); await pkg.text();
  const r = recordFixture(), {checkpointEvidence: _checkpointEvidence, ...legacy} = r.context(); r.setContext(legacy);
  const record = await r.session.execute(r.request, new AbortController().signal) as PublicationV3;
  const absent = await metadata(r.session, record, 'api/checkpoint-evidence/step_layout/table');
  expect(absent.status).toBe(404); await absent.text();
});

for (const target of ['retained', 'publication', 'ask', 'act', 'event', 'replay'] as const) {
  for (const missing of [null, undefined]) {
    test(`v3 malformed ${target} source ${String(missing)} yields named JobError with bound evidence`, async () => {
      const f = recordFixture(), signal = new AbortController().signal;
      const publication = await f.session.execute(f.request, signal) as PublicationV3;
      const ask = seedHistoricalCheckpointAsk(f.session, publication.publicationId, {kind: 'checkpoint', checkpointId: 'step_layout'});
      tamper(f.state, f.session.jobId, data => {
        const stored = data.publications[publication.publicationId];
        if (target === 'retained') stored.retained.source = missing;
        if (target === 'publication') stored.publication.source = missing;
        if (target === 'ask') data.asks[ask.askId].source = missing;
        if (target === 'act') data.acts.corrupt = {publicationId: publication.publicationId, source: missing};
        if (target === 'event') data.events[0].publication.source = missing;
        if (target === 'replay') data.replays['agent:publish'].value.source = missing;
      });
      expectSourceMismatch(() => f.session.status());
      expectSourceMismatch(() => JobSession.openReadOnly(f.options, f.session.jobId));
    });
  }
}

for (const missing of [null, undefined]) test(`v3 direct retained source ${String(missing)} yields named JobError`, async () => {
  const f = await packageFixture(); contextWithEvidence(f);
  const publication = await f.publish(), retained = structuredClone(f.session.retainedSource(publication.publicationId));
  (retained as any).source = missing;
  expectSourceMismatch(() => assertStoredCheckpointEvidence(retained));
});

test('v3 package table route follows the admitted checkpoint alias rather than the plan step ID', async () => {
  const f = await packageFixture(), packet = evidence(f.root, 'motion-card', 'step-one');
  const {context} = contextWithEvidence(f, packet);
  f.setContext({...context, subjects: [{kind: 'checkpoint', checkpointId: 'motion-card', planStepId: 'step-one'}]});
  const publication = await f.publish(), body = await (await metadata(f.session, publication)).json();
  expect(body.checkpointEvidence[0].table.url).toBe('/api/checkpoint-evidence/motion-card/table');
  const correct = await metadata(f.session, publication, 'api/checkpoint-evidence/motion-card/table');
  expect(correct.status).toBe(200);
  expect(jobHash(new Uint8Array(await correct.arrayBuffer()))).toBe(packet.packet.table.sha256);
  const wrong = await metadata(f.session, publication, 'api/checkpoint-evidence/step-one/table');
  expect(wrong.status).toBe(404); await wrong.text();
});
