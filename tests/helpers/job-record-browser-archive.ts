import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  type JobOptionContext,
  type JobPlanContext,
  type JobRecordPartsIdentity,
  type JobRecordPublicationReader,
  type JobRecordReaderInput,
} from '@rig-c/review/job-host';

export const sha256 = (bytes: string | Uint8Array) => createHash('sha256').update(bytes).digest('hex');

interface BrowserRecordArchiveFixture {
  readonly projectSha: string;
  readonly closureFiles: { path: string; sha256: string }[];
  readonly planSteps: { id: string; hash: string }[];
  readonly readerPhases: { phase: string; kind: string; root: string }[];
  readonly readRecordPublished: JobRecordPublicationReader;
}

export async function prepareBrowserRecordArchiveFixture(recordRoot: string): Promise<BrowserRecordArchiveFixture> {
  await mkdir(recordRoot, { recursive: true });
  const archivePath = new URL('../fixtures/create-pre-rig/2-rigging-answers.tar.gz', import.meta.url).pathname;
  const sidecarPath = new URL('../fixtures/create-pre-rig/2-rigging-answers.json', import.meta.url).pathname;
  const sidecar = JSON.parse(await readFile(sidecarPath, 'utf8')) as {
    project_sha256: string;
    files: { path: string; sha256: string }[];
  };
  const tarProc = Bun.spawnSync(['tar', '-xzf', archivePath, '-C', recordRoot]);
  assert.equal(tarProc.exitCode, 0, tarProc.stderr.toString());

  const projectBytes = await readFile(join(recordRoot, 'project.json'));
  const projectSha = sha256(projectBytes);
  assert.equal(projectSha, sidecar.project_sha256);
  const projectDoc = JSON.parse(projectBytes.toString('utf8')) as {
    inputs: { path: string; sha256: string }[];
    plan: { steps: { id: string }[] };
  };

  const closureFiles = [
    ...sidecar.files.filter(
      f => !f.path.startsWith('derived/') && !f.path.startsWith('outputs/') && f.path !== 'project.json',
    ),
    { path: 'project.json', sha256: projectSha },
  ].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  assert.equal(
    new Set(closureFiles.map(f => f.path)).size,
    closureFiles.length,
    'closureFiles inventory must be duplicate-free',
  );

  const planSteps = projectDoc.plan.steps.map((step, index) => ({
    id: step.id,
    hash: sha256(`synthetic-step-${index}-${step.id}`),
  }));

  // Explicit synthetic archive-backed reader double (distinct from official installed Create reader/consumer conformance).
  const syntheticPartsIdentity: JobRecordPartsIdentity = {
    name: '@rig-c/parts',
    version: '2.35.0',
    integrity: `sha256-${sha256('synthetic-archive-reader-double-parts')}`,
  };

  const readerPhases: { phase: string; kind: string; root: string }[] = [];
  const readRecordPublished: JobRecordPublicationReader = (async (input: JobRecordReaderInput) => {
    readerPhases.push({ phase: input.phase, kind: input.result.kind, root: input.root });
    if (input.result.kind === 'option-set') {
      const optionContext: JobOptionContext = {
        label: 'Synthetic archive rigging interview · bones',
        parts: input.phase === 'retained' ? (input.parts ?? syntheticPartsIdentity) : syntheticPartsIdentity,
        inputs: projectDoc.inputs.map(({ path, sha256: h }) => ({ path, sha256: h })),
        files: closureFiles,
        plan: null,
        subjects: [{ kind: 'interview-picks', questionId: 'bones', setId: 'chain-bones' }],
      };
      return optionContext;
    }
    const planContext: JobPlanContext = {
      label: 'Synthetic archive rigging interview · plan',
      parts: input.phase === 'retained' ? (input.parts ?? syntheticPartsIdentity) : syntheticPartsIdentity,
      inputs: projectDoc.inputs.map(({ path, sha256: h }) => ({ path, sha256: h })),
      files: closureFiles,
      plan: { steps: planSteps },
      subjects: [
        { kind: 'checkpoint', checkpointId: 'seethrough' },
        { kind: 'signoff', stage: 'rigging-interview' },
        { kind: 'reopen', stage: 'plan-approved' },
      ],
    };
    return planContext;
  }) as JobRecordPublicationReader;

  return {
    projectSha,
    closureFiles,
    planSteps,
    readerPhases,
    readRecordPublished,
  };
}
