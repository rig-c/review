import { afterEach } from 'bun:test';
import { Database } from 'bun:sqlite';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { type JobCheckpointEvidence, type PlanContext, type JobPublication, type PublicationV3, JOB_RECORD_READER_ID } from '../../src/job-contract.ts';
import { retainedPublicationRoutes } from '../../src/job-front.ts';
import { JobSession } from '../../src/job-session.ts';
import { jobFixture } from './job-api-fixture.ts';
import { createSyntheticPlanRecordWorkspace, createSyntheticRecordReader, makeSyntheticPngBytes, writeWorkspaceFile } from './job-record-fixture.ts';

export function checkpointFixtures() {
  const cleanups: (() => void | Promise<void>)[] = [];
  afterEach(async () => {for (const close of cleanups.splice(0).reverse()) await close();});
  function temp() {
    const path = realpathSync(mkdtempSync(join(tmpdir(), 'review629-synthetic-')));
    cleanups.push(() => rmSync(path, {recursive: true, force: true}));
    return path;
  }
  async function packageFixture() {
    const f = await jobFixture();
    cleanups.push(() => f.close());
    return f;
  }
  function evidence(root: string, checkpointId = 'step-one', planStepId = checkpointId) {
    const tiles = Array.from({length: 4}, (_, index) => ({id: `pair-${index}`, label: `Pair ${index} frame 0 / worst <marked>`,
      ...writeWorkspaceFile(root, `evidence/pair-${index}.png`, makeSyntheticPngBytes(index, 100, 200))}));
    const document = {schema: 'rig-review-checkpoint-table/1', columns: ['Pair', 'Frame', 'Classification', 'Accepted'],
      rows: Array.from({length: 103}, (_, index) => [`pair-${102 - index}`, index, index === 0 ? '<script>& 한글\nraw' : 'FAIL', index % 2 === 0])};
    const table = {...writeWorkspaceFile(root, 'evidence/table.json', JSON.stringify(document)), label: 'Full ordered table'};
    const packet: JobCheckpointEvidence = {schema: 'rig-review-checkpoint-evidence/1', checkpointId, planStepId,
      tiles, table, routesText: '(i) accept\n(ii) repair\n(iii) stop', recommendationText: 'Prefer (ii)\nraw producer FAIL'};
    return {packet, document, files: [...tiles.map(({path, sha256}) => ({path, sha256})), {path: table.path, sha256: table.sha256}]};
  }
  function contextWithEvidence(f: Awaited<ReturnType<typeof packageFixture>>, packet = evidence(f.root)) {
    const context = {...f.getContext(), checkpointEvidence: [packet.packet], files: packet.files};
    f.setContext(context);
    return {context, ...packet};
  }
  function recordFixture() {
    const root = temp(), state = temp();
    const fixture = createSyntheticPlanRecordWorkspace(root);
    const packet = evidence(root, 'step_layout');
    let context: PlanContext = {...fixture.context, checkpointEvidence: [packet.packet],
      files: [...fixture.files, ...packet.files].sort((a, b) => a.path < b.path ? -1 : 1)};
    const {reader} = createSyntheticRecordReader({onPlan: () => structuredClone(context)});
    const options = {root, stateDir: state, fingerprint: 'record-evidence', reviewer: {id: 'owner', role: 'owner' as const},
      publicationMode: 'record-and-package' as const, recordReaderId: JOB_RECORD_READER_ID, readRecordPublished: reader};
    const session = new JobSession(options);
    cleanups.push(() => session.dispose());
    const request = {schema: 'rig-review/job-api@3' as const, jobId: session.jobId, requestId: 'publish', verb: 'publish' as const,
      expectedGeneration: 0, idempotencyKey: 'publish', freeze: {kind: 'producer-held' as const, holdId: 'synthetic', record: fixture.record},
      result: fixture.result};
    return {root, state, fixture, packet, reader, options, session, request,
      context: () => context, setContext: (value: PlanContext) => {context = value;}};
  }
  async function metadata(session: JobSession, publication: JobPublication | PublicationV3, path = 'api/review') {
    const routes = retainedPublicationRoutes(session);
    return routes(session.jobId, publication.publicationId, publication.instanceKey, path,
      new Request('http://127.0.0.1/' + path));
  }
  function tamper(state: string, jobId: string, mutate: (value: any) => void) {
    const db = new Database(join(state, 'jobs.sqlite'));
    try {
      const row = db.query<{document: string}, [string]>('SELECT document FROM jobs WHERE job_id=?').get(jobId)!;
      const document = JSON.parse(row.document);
      mutate(document);
      db.query('UPDATE jobs SET document=? WHERE job_id=?').run(JSON.stringify(document), jobId);
    } finally {db.close();}
  }
  return { cleanups, temp, packageFixture, evidence, contextWithEvidence, recordFixture, metadata, tamper };
}
