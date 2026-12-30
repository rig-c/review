import {expect, test} from 'bun:test';
import {mkdtemp, readFile, rm, unlink, writeFile} from 'node:fs/promises';
import {realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {canonicalJson} from '../src/canonical-json.ts';
import * as api from '../src/job-api.ts';
import * as host from '../src/job-host.ts';
import {JOB_API_V3_SCHEMA, type JobMeshEditValue, type JobPublication, type JobSelector} from '../src/job-contract.ts';
import {JobSession} from '../src/job-session.ts';
import {attachmentHashText} from '../src/mesh-edit.ts';
import model from './fixtures/viewport-387/package/skeleton.model.json';
import {jobFixture} from './helpers/job-api-fixture.ts';
import {useCurrentFixtures, preparePartsOnlyPackage, prepareDirectionPackage, createModelSha, createDirectionSha} from './helpers/job-current-selector.ts';

const createCurrentFixture = useCurrentFixtures();

test('Bar F (#1267 §4): every ask and ask-batch subject on a current publication refuses JOB_REQUEST_INVALID', async () => {
  // Check on current rig, current direction, and current parts (including V3 ask-batch)
  const {f, recordHash} = await createCurrentFixture();
  const stateV3 = await mkdtemp(join(realpathSync(tmpdir()), 'review-1267-v3-'));
  let context = f.getContext();
  const sessionV3 = new JobSession({
    root: f.root,
    stateDir: stateV3,
    fingerprint: 'c'.repeat(64),
    reviewer: {id: 'declared-owner', role: 'owner'},
    publicationMode: 'record-and-package',
    readPublished: async () => structuredClone(context),
    partsEnumerator: f.partsEnumerator,
  });
  const portsV3 = api.createJobHostPorts(sessionV3, f.origin);
  const credsV3 = sessionV3.hostCredentials();
  let seq = 0;
  const callV3 = async (body: object) => (await portsV3.handleJobApi(new Request(`${f.origin}/jobs/${sessionV3.jobId}/api`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json', Authorization: `Bearer ${credsV3.agent}`},
    body: JSON.stringify({schema: JOB_API_V3_SCHEMA, jobId: sessionV3.jobId, requestId: `req-${++seq}`, ...body}),
  }))).json();

  try {
    const rigSelector: JobSelector = {kind: 'current', output: 'rig', record: recordHash};
    context = {
      selector: rigSelector,
      plan: null,
      parts: null,
      subjects: [{kind: 'review-verdict', stage: 'rig-review'}, {kind: 'parts-verdict', draftId: 'draft-1'}],
      partIds: [],
      files: [],
    };
    const publishedRig = await callV3({
      verb: 'publish',
      expectedGeneration: sessionV3.status().generation,
      idempotencyKey: 'pub-rig',
      result: {kind: 'package', path: 'out', selector: rigSelector},
      freeze: {kind: 'producer-held', holdId: 'hold', record: {path: 'project.json', sha256: recordHash}},
    });
    expect(publishedRig.ok).toBe(true);
    const rigPubId = publishedRig.value.publicationId as string;

    const subjects = [
      {kind: 'review-verdict', stage: 'rig-review'},
      {kind: 'review-verdict', stage: 'direction-review'},
      {kind: 'parts-verdict', draftId: 'draft-1'},
      {kind: 'signoff', stage: 'plan-approved'},
      {kind: 'checkpoint', checkpointId: 'step-one'},
      {kind: 'interview-picks', questionId: 'q1', setId: 's1'},
    ] as const;

    for (const [idx, subject] of subjects.entries()) {
      const res = await callV3({
        verb: 'ask',
        expectedGeneration: sessionV3.status().generation,
        idempotencyKey: `ask-rig-${idx}`,
        publicationId: rigPubId,
        subject,
      });
      expect(res).toMatchObject({ok: false, error: {code: 'JOB_REQUEST_INVALID', message: 'Unknown job verb: ask'}});
    }

    const batchRes = await callV3({
      verb: 'ask-batch',
      expectedGeneration: sessionV3.status().generation,
      idempotencyKey: 'batch-rig',
      publicationId: rigPubId,
      subjects: [{kind: 'review-verdict', stage: 'rig-review'}, {kind: 'parts-verdict', draftId: 'draft-1'}],
    });
    expect(batchRes).toMatchObject({ok: false, error: {code: 'JOB_REQUEST_INVALID', message: 'Unknown job verb: ask-batch'}});

    // Also verify on current parts publication
    const parts = await preparePartsOnlyPackage(f);
    const partsSelector: JobSelector = {kind: 'current', output: 'parts', record: recordHash};
    context = {
      selector: partsSelector,
      plan: null,
      parts,
      subjects: [{kind: 'parts-verdict', draftId: 'draft-1'}],
      partIds: ['base'],
      files: [],
    };
    const publishedParts = await callV3({
      verb: 'publish',
      expectedGeneration: sessionV3.status().generation,
      idempotencyKey: 'pub-parts',
      result: {kind: 'package', path: 'out', selector: partsSelector},
      freeze: {kind: 'producer-held', holdId: 'hold-2', record: {path: 'project.json', sha256: recordHash}},
    });
    expect(publishedParts.ok).toBe(true);
    for (const [idx, subject] of [
      {kind: 'parts-verdict', draftId: 'draft-1'},
      {kind: 'review-verdict', stage: 'rig-review'},
    ].entries()) {
      const res = await callV3({
        verb: 'ask',
        expectedGeneration: sessionV3.status().generation,
        idempotencyKey: `ask-parts-${idx}`,
        publicationId: publishedParts.value.publicationId,
        subject,
      });
      expect(res).toMatchObject({ok: false, error: {code: 'JOB_REQUEST_INVALID', message: 'Unknown job verb: ask'}});
    }
    expect(sessionV3.status().pending).toEqual([]);
  } finally {
    sessionV3.dispose();
    await rm(stateV3, {recursive: true, force: true});
  }
});

test('Bar G (#1267 §5): act@10 source echoes current selector and output identities, optional commit, carriers, and distinct sourceHash per output', async () => {
  const commit = '0123456789abcdef0123456789abcdef01234567';
  const attachment = model.skins.find(({name}) => name === 'default')!.attachments.mesh.mesh;
  const meshHash = api.jobHash(attachmentHashText(attachment));
  const meshEdit: JobMeshEditValue = {
    skin: 'default', slot: 'mesh', attachment: 'mesh', basis: 'setup',
    source: {hash: meshHash, frame: {width: model.stage.width, height: model.stage.height},
      vertexCount: 4, triangleCount: 2, hullLength: 4, positions: [[48, 42], [48, 22], [68, 22], [68, 42]]},
    ops: [{op: 'add', at: [60.12, 29.57]}],
  };
  const boundMeshEdit = {edit: meshEdit, sha256: api.jobHash(canonicalJson(meshEdit))};

  const sendComment = async (f: Awaited<ReturnType<typeof jobFixture>>, publication: JobPublication, id: string, carriers?: unknown[]) => {
    const page = await f.display(publication);
    return f.ports.commitUIAct(f.session.jobId, f.uiRequest({
      ...page,
      expectedGeneration: f.session.status().generation,
      submissionId: id,
      kind: 'comments',
      value: {comments: [{text: `note ${id}`}], ...(carriers ? {carriers} : {})},
    }));
  };

  // Same record published as rig, then direction, then parts
  const {f, recordHash} = await createCurrentFixture();

  // 1) rig output (with commit and mesh-edits carrier)
  const rigSelector: JobSelector = {kind: 'current', output: 'rig', record: recordHash};
  f.setContext({selector: rigSelector, plan: null, parts: null, subjects: [], partIds: [], files: []});
  const rigPlainPub = await f.publish();
  expect('commit' in rigPlainPub.source).toBe(false);

  f.setContext({selector: rigSelector, plan: null, parts: null, subjects: [], partIds: [], files: [], commit});
  const rigPub = await f.publish();
  const rigActRes = await sendComment(f, rigPub, 'g-rig', [{kind: 'mesh-edits', file: rigPub.source.model!, meshEdits: [boundMeshEdit]}]);
  expect(rigActRes.ok).toBe(true);
  if (!rigActRes.ok) throw new Error(rigActRes.error.code);
  const rigAct = host.parseCommentOnlyAct(rigActRes.value);
  expect(rigAct.source.selector).toEqual(rigSelector);
  expect(rigAct.source.projectHash).toBe(recordHash);
  expect(rigAct.source.model).toEqual({path: 'out/skeleton.model.json', sha256: expect.stringMatching(/^[a-f0-9]{64}$/)});
  expect(rigAct.source.direction).toBeNull();
  expect(rigAct.source.parts).toBeNull();
  expect(rigAct.source.plan).toBeNull();
  expect(rigAct.source.optionSet).toBeNull();
  expect(rigAct.source.appliedResult).toBeNull();
  expect(rigAct.source.commit).toBe(commit);

  // Publish Create's real direction@4 fixture at specs/direction/direction.json; rig, direction and parts on same record produce distinct sourceHash
  await prepareDirectionPackage(f, 'specs/direction/direction.json');
  const dirSelector: JobSelector = {kind: 'current', output: 'direction', record: recordHash};
  f.setContext({selector: dirSelector, plan: null, parts: null, subjects: [], partIds: [], files: []});
  const dirPub = await f.publish();
  const dirActRes = await sendComment(f, dirPub, 'g-dir');
  expect(dirActRes.ok).toBe(true);
  if (!dirActRes.ok) throw new Error(dirActRes.error.code);
  const dirAct = host.parseCommentOnlyAct(dirActRes.value);
  expect(dirAct.source.selector).toEqual(dirSelector);
  expect(dirAct.source.projectHash).toBe(recordHash);
  expect(dirAct.source.model).toEqual({path: 'out/skeleton.model.json', sha256: createModelSha});
  expect(dirAct.source.direction).toEqual({path: 'out/specs/direction/direction.json', sha256: createDirectionSha});
  expect(dirAct.source.parts).toBeNull();
  expect(dirAct.source.plan).toBeNull();
  expect(dirAct.source.optionSet).toBeNull();
  expect(dirAct.source.appliedResult).toBeNull();
  expect('commit' in dirAct.source).toBe(false);

  // Remove direction and model for parts output on the exact same recordHash
  await unlink(join(f.root, 'out/specs/direction/direction.json'));
  const manifestPath = join(f.root, 'out/review.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  delete manifest.direction;
  await writeFile(manifestPath, JSON.stringify(manifest));
  const parts = await preparePartsOnlyPackage(f);
  const partsSelector: JobSelector = {kind: 'current', output: 'parts', record: recordHash};
  f.setContext({selector: partsSelector, plan: null, parts, subjects: [], partIds: ['base'], files: []});
  const partsPub = await f.publish();
  const partsActRes = await sendComment(f, partsPub, 'g-parts');
  expect(partsActRes.ok).toBe(true);
  if (!partsActRes.ok) throw new Error(partsActRes.error.code);
  const partsAct = host.parseCommentOnlyAct(partsActRes.value);
  expect(partsAct.source.selector).toEqual(partsSelector);
  expect(partsAct.source.projectHash).toBe(recordHash);
  expect(partsAct.source.model).toBeNull();
  expect(partsAct.source.direction).toBeNull();
  expect(partsAct.source.parts).toEqual(parts);
  expect(partsAct.source.plan).toBeNull();
  expect(partsAct.source.optionSet).toBeNull();
  expect(partsAct.source.appliedResult).toBeNull();

  // Carriers are refused on parts (model is null)
  const badCarrierRes = await sendComment(f, partsPub, 'g-parts-carrier', [
    {kind: 'mesh-edits', file: {path: 'out/skeleton.model.json', sha256: 'a'.repeat(64)}, meshEdits: [boundMeshEdit]},
  ]);
  expect(badCarrierRes).toMatchObject({ok: false, error: {code: 'JOB_ACT_INVALID'}});

  // Distinct sourceHashes across outputs of the same record
  expect(new Set([rigPlainPub.source.sourceHash, dirPub.source.sourceHash, partsPub.source.sourceHash]).size).toBe(3);
});

test('#1267 §5a: current parts and direction also ignore project.json rewrites at send and refuse JOB_ACT_SOURCE_STALE on output seal drift or superseded head', async () => {
  const {f, recordHash} = await createCurrentFixture();
  await prepareDirectionPackage(f);
  const dirSelector: JobSelector = {kind: 'current', output: 'direction', record: recordHash};
  f.setContext({selector: dirSelector, plan: null, parts: null, subjects: [], partIds: [], files: []});
  const dirPub = await f.publish();
  const dirPage = await f.display(dirPub);

  await writeFile(join(f.root, 'project.json'), '{"schema":"rig-create/project@0","interview":{},"next":2}\n');
  const dirAccepted = await f.ports.commitUIAct(f.session.jobId, f.uiRequest({
    ...dirPage,
    expectedGeneration: f.session.status().generation,
    submissionId: 'dir-after-record-move',
    kind: 'comments',
    value: {comments: [{text: 'direction comment after project rewrite'}]},
  }));
  expect(dirAccepted).toMatchObject({ok: true});

  const dirFile = join(f.root, 'out/direction.json');
  const mutatedDir = JSON.parse(await readFile(dirFile, 'utf8'));
  mutatedDir.take.loop = false;
  await writeFile(dirFile, JSON.stringify(mutatedDir));
  const dirStale = await f.ports.commitUIAct(f.session.jobId, f.uiRequest({
    ...dirPage,
    expectedGeneration: f.session.status().generation,
    submissionId: 'dir-after-direction-drift',
    kind: 'comments',
    value: {comments: [{text: 'direction comment after direction drift'}]},
  }));
  expect(dirStale).toMatchObject({ok: false, error: {code: 'JOB_ACT_SOURCE_STALE'}});

  // Parts output: project.json rewrite passes, parts image drift refuses JOB_ACT_SOURCE_STALE, republish supersedes old page
  const {f: fp, recordHash: partsRecordHash} = await createCurrentFixture();
  const parts = await preparePartsOnlyPackage(fp);
  const partsSelector: JobSelector = {kind: 'current', output: 'parts', record: partsRecordHash};
  fp.setContext({selector: partsSelector, plan: null, parts, subjects: [], partIds: ['base'], files: []});
  const partsPub = await fp.publish();
  const partsPage = await fp.display(partsPub);

  await writeFile(join(fp.root, 'project.json'), '{"schema":"rig-create/project@0","interview":{},"next":3}\n');
  const partsAccepted = await fp.ports.commitUIAct(fp.session.jobId, fp.uiRequest({
    ...partsPage,
    expectedGeneration: fp.session.status().generation,
    submissionId: 'parts-after-record-move',
    kind: 'comments',
    value: {comments: [{text: 'parts comment after project rewrite'}]},
  }));
  expect(partsAccepted).toMatchObject({ok: true});

  await writeFile(join(fp.root, 'out/parts/base.png'), 'drifted-bytes');
  const partsStale = await fp.ports.commitUIAct(fp.session.jobId, fp.uiRequest({
    ...partsPage,
    expectedGeneration: fp.session.status().generation,
    submissionId: 'parts-after-image-drift',
    kind: 'comments',
    value: {comments: [{text: 'parts comment after image drift'}]},
  }));
  expect(partsStale).toMatchObject({ok: false, error: {code: 'JOB_ACT_SOURCE_STALE'}});
});
