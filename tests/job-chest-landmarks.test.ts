import {expect, test} from 'bun:test';
import {Database} from 'bun:sqlite';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {dirname, join} from 'node:path';
import {canonicalJson} from '../src/canonical-json.ts';
import * as api from '../src/job-api.ts';
import {
  JOB_COMMENT_ONLY_ACT_SCHEMA,
  type JobChestLandmarkValue, type JobCommentCarrier, type JobMeshEditValue, type JobNextValue, type JobRigReviewAct, type JobSelector,
} from '../src/job-contract.ts';
import {assertStoredCheckpointEvidence, captureJobRoot, prepareJobRecordSource} from '../src/job-source.ts';
import {attachmentHashText} from '../src/mesh-edit.ts';
import legacy from './fixtures/comments-contract-legacy.json';
import model from './fixtures/viewport-387/package/skeleton.model.json';
import {jobFixture, jobInputHashes} from './helpers/job-api-fixture.ts';
import {createSyntheticPlanRecordWorkspace, createSyntheticRecordReader} from './helpers/job-record-fixture.ts';

const schema = 'rig-review/act@9';
const meshSchema = 'rig-review/act@8';
const currentCommit = '0123456789abcdef0123456789abcdef01234567';
const attachment = model.skins.find(({name}) => name === 'default')!.attachments.mesh.mesh;
const hash = api.jobHash(attachmentHashText(attachment));
const frame = {width: model.stage.width, height: model.stage.height};
const edit: JobChestLandmarkValue = {
  skin: 'default', slot: 'mesh', attachment: 'mesh', basis: 'setup',
  source: {hash, frame},
  bust: {apex_r: [16 + 1 / 256, 20], apex_l: [56, 20], alpha: 0.22},
};
const meshEdit: JobMeshEditValue = {
  skin: 'default', slot: 'mesh', attachment: 'mesh', basis: 'setup',
  source: {hash, frame, vertexCount: 4, triangleCount: 2, hullLength: 4,
    positions: [[48, 42], [48, 22], [68, 22], [68, 42]]},
  ops: [{op: 'add', at: [60.12, 29.57]}],
};
const bind = <T>(edit: T) => ({edit, sha256: api.jobHash(canonicalJson(edit))});
const {value: _oldValue, ...rig} = JSON.parse(legacy.records['@3'].raw) as JobRigReviewAct;
const value = {stage: 'rig-review', verdict: 'changes-requested', comments: [], chestLandmarks: [bind(edit)]};

test('#990 decodes landmark-only and combined acts, preserving the point and comment bytes', () => {
  for (const fields of [value, {...value, meshEdits: [bind(meshEdit)],
    comments: [{text: '  가슴\n', context: {mode: 'setup'}}]}]) {
    const raw = {...rig, schema, value: fields};
    const bytes = JSON.stringify(raw);
    expect(JSON.stringify(api.parseChestLandmarksAct(JSON.parse(bytes)))).toBe(bytes);
    expect(api.parseChestLandmarksAct(raw).value.chestLandmarks[0]!.edit.bust).toEqual(edit.bust);
  }
});

test('#990 legacy @8 decoder rejects the new schema and refuses the chest field relabeled as @8', () => {
  expect(() => api.parseMeshEditsAct({...rig, schema, value})).toThrow('JOB_ACT_INVALID');
  expect(() => api.parseMeshEditsAct({...rig, schema: meshSchema, value})).toThrow('JOB_ACT_INVALID');
});

test('#990 refuses unknown fields, bad digests, off-grid and out-of-frame points, and bad ordering', () => {
  const first = bind({...edit, skin: '𐀀'}), last = bind({...edit, skin: '\uE000'});
  const raw = {...rig, schema};
  expect(api.parseChestLandmarksAct({...raw, value: {...value, chestLandmarks: [first, last]}}).value.chestLandmarks)
    .toEqual([first, last]);
  const invalid = [undefined, [], Array.from({length: 5}, (_, index) => bind({...edit, slot: String(index)})),
    [last, first], [first, first], [{...bind(edit), sha256: '1'.repeat(64)}],
    [bind({...edit, bust: {...edit.bust, cleavage: [0.1, 20]}})],
    [bind({...edit, bust: {...edit.bust, cleavage: [frame.width + 1, 20]}})],
    [bind({...edit, bust: {...edit.bust, cleavage: null}})],
    [bind({...edit, bust: {...edit.bust, regions: []}})],
    [bind({...edit, source: {...edit.source, configHash: '2'.repeat(64)}})]];
  for (const chestLandmarks of invalid) {
    expect(() => api.parseChestLandmarksAct({...raw, value: {...value, chestLandmarks}})).toThrow('JOB_ACT_INVALID');
  }
  expect(() => api.parseChestLandmarksAct({...raw, value: {...value, verdict: 'approved'}})).toThrow('JOB_ACT_INVALID');
  expect(() => api.parseChestLandmarksAct({...raw, value: {...value, stage: 'direction-review'}})).toThrow('JOB_ACT_INVALID');
  expect(() => api.parseChestLandmarksAct({...raw, kind: 'signoff', value: {stage: 'rig-review',
    decision: 'approved', comments: [], chestLandmarks: [bind(edit)]}})).toThrow('JOB_ACT_INVALID');
});

async function seedChest(f: Awaited<ReturnType<typeof jobFixture>>, path = 'producer-config.json') {
  const bytes = JSON.stringify({meshes: {mesh: {contour: {bust: edit.bust}}}});
  const file = join(f.root, path);
  await mkdir(dirname(file), {recursive: true});
  await writeFile(file, bytes);
  const config = {path, sha256: api.jobHash(bytes)};
  const seed = {...edit, source: {...edit.source, configHash: config.sha256}};
  const context = {...f.getContext(), files: [config], chestLandmarks: [seed]};
  f.setContext(context);
  return {config, context, seed};
}

async function selectCurrentRig(f: Awaited<ReturnType<typeof jobFixture>>, commit?: string) {
  const project = '{"schema":"rig-create/project@0","interview":{}}\n';
  await writeFile(join(f.root, 'project.json'), project);
  f.setRecordPath('project.json');
  const selector = {kind: 'current', output: 'rig', record: api.jobHash(project)} as const satisfies JobSelector;
  f.setContext({selector, plan: null, parts: null, subjects: [], partIds: [], files: [], ...(commit ? {commit} : {})});
  return selector;
}

test('#990 publication retains the published spec, including its source config hash, across read and replay', async () => {
  const f = await jobFixture();
  try {
    const {config, context, seed} = await seedChest(f);
    const request = await f.publishRequest();
    const result = await (await f.call(request)).json();
    expect(result.ok).toBe(true);
    const publication = result.value;
    expect(publication.chestLandmarks).toEqual([seed]);
    expect(await f.ports.readPublication(f.session.jobId, publication.publicationId))
      .toMatchObject({ok: true, value: {publication}});
    expect(f.session.status().publication).toEqual(publication);
    expect(await (await f.call(request)).json()).toEqual(result);
    const retained = f.session.retainedSource(publication.publicationId);
    expect(api.jobHash(await readFile(join(retained.snapshotRoot, config.path)))).toBe(config.sha256);

    const bytes = JSON.stringify({meshes: {mesh: {contour: {bust: edit.bust}}}}, null, 2);
    const changed = {...config, sha256: api.jobHash(bytes)};
    await writeFile(join(f.root, config.path), bytes);
    f.setContext({...context, files: [changed], chestLandmarks: [{...seed, source: {...seed.source, configHash: changed.sha256}}]});
    const successor = await f.publish();
    expect(successor.source.model).toEqual(publication.source.model);
    expect(successor.source.sourceHash).not.toBe(publication.source.sourceHash);
    expect(successor.instanceKey).not.toBe(publication.instanceKey);
  } finally { await f.close(); }
});

test('#990 publication refuses missing or unsealed config hashes and seeds that differ from retained bytes', async () => {
  const f = await jobFixture();
  try {
    const {context, seed} = await seedChest(f);
    const wrongConfig = {...seed, source: {...seed.source, configHash: '1'.repeat(64)}};
    const wrongMesh = {...seed, source: {...seed.source, hash: '1'.repeat(64)}};
    const wrongFrame = {...seed, source: {...seed.source, frame: {...frame, width: frame.width + 1}}};
    const changedBust = {...seed, bust: {...seed.bust, clearance: 4}};
    for (const candidate of [edit, wrongConfig, wrongMesh, wrongFrame, changedBust]) {
      f.setContext({...context, chestLandmarks: [candidate as typeof seed]});
      const response = await f.call(await f.publishRequest());
      expect(await response.json()).toMatchObject({ok: false, error: {code: 'JOB_SOURCE_MISMATCH'}});
      expect(f.session.status().publication).toBeNull();
    }
    f.setContext({...context, selector: {kind: 'post', version: 1, rigVersion: 1}});
    expect(await (await f.call(await f.publishRequest())).json())
      .toMatchObject({ok: false, error: {code: 'JOB_SOURCE_MISMATCH'}});
  } finally { await f.close(); }
});

test('#990 retained publication refuses corrupt seed copies', async () => {
  const f = await jobFixture();
  try {
    await seedChest(f);
    const publication = await f.publish();
    const db = new Database(join(f.state, 'jobs.sqlite'));
    try {
      const row = db.query<{document: string}, [string]>('SELECT document FROM jobs WHERE job_id=?').get(f.session.jobId)!;
      const update = db.query('UPDATE jobs SET document=? WHERE job_id=?');
      const stored = JSON.parse(row.document);
      const copies = [stored.publications[publication.publicationId].retained, stored.publications[publication.publicationId].publication,
        stored.events.find((event: {type: string}) => event.type === 'published').publication,
        ...Object.values(stored.replays).map(replay => (replay as {value: unknown}).value)];
      for (const copy of copies) {
        const original = copy.chestLandmarks[0].source.configHash;
        copy.chestLandmarks[0].source.configHash = '1'.repeat(64);
        update.run(JSON.stringify(stored), f.session.jobId);
        expect(() => f.session.status()).toThrow('JOB_SOURCE_MISMATCH');
        copy.chestLandmarks[0].source.configHash = original;
      }
      update.run(row.document, f.session.jobId);
      expect(f.session.status().publication).toEqual(publication);
    } finally { db.close(); }
  } finally { await f.close(); }
});

async function chestComment(f: Awaited<ReturnType<typeof jobFixture>>) {
  const publication = await f.publish();
  const page = await f.display(publication);
  const retained = f.session.retainedSource(publication.publicationId);
  const file = publication.source.model!;
  const chest = {kind: 'chest-landmarks', file, chestLandmarks: [bind(edit)]} as const;
  const mesh = {kind: 'mesh-edits', file, meshEdits: [bind(meshEdit)]} as const;
  const submission = {...page, expectedGeneration: f.session.status().generation, submissionId: 'chest-990',
    kind: 'comments', value: {comments: [], carriers: [chest]}} as const;
  const commit = (input: object) => f.ports.commitUIAct(f.session.jobId, f.uiRequest(input));
  return {retained, chest, mesh, submission, commit};
}

test('#990 a comment-only act with chest and mesh edits replays and exports without changing producer inputs', async () => {
  const f = await jobFixture();
  try {
    await seedChest(f);
    const original = await jobInputHashes(f.root);
    const {submission, commit, chest, mesh} = await chestComment(f);
    const input = {...submission, value: {comments: [], carriers: [chest, mesh]}};
    const saved = await commit(input);
    if (!saved.ok) throw new Error(saved.error.code);
    const act = api.parseCommentOnlyAct(saved.value);
    expect(act.value).toEqual(input.value);
    expect(await commit(input)).toEqual(saved);
    const expected = JSON.stringify(act);
    expect(f.session.readActExport(act.actId, false).toString()).toBe(expected);
    const fetched = await (await f.call({...f.base(), verb: 'fetch-act', actId: act.actId},
      f.session.writerGrant().fetchCapability)).json();
    expect(JSON.stringify(fetched.value)).toBe(expected);
    expect(await jobInputHashes(f.root)).toEqual(original);
  } finally { await f.close(); }
});

test('#990 the comment writer refuses unseeded, stale, invalid-frame and failed-clearance edits', async () => {
  const f = await jobFixture();
  try {
    const unseeded = await chestComment(f);
    expect(await unseeded.commit(unseeded.submission)).toMatchObject({ok: false, error: {code: 'JOB_ACT_INVALID'}});
    await seedChest(f);
    const {retained, submission, commit, chest} = await chestComment(f);
    const changed = (patch: Partial<JobChestLandmarkValue>) => ({comments: [],
      carriers: [{...chest, chestLandmarks: [bind({...edit, ...patch})]}]});
    const before = f.session.status();
    const invalid = [
      ['frame', {source: {...edit.source, frame: {...frame, height: 1 + frame.height}}}, 'JOB_ACT_INVALID'],
      ['hash', {source: {...edit.source, hash: '1'.repeat(64)}}, 'JOB_ACT_SOURCE_STALE'],
      ['clearance', {bust: {...edit.bust, cleavage: [36, 20], clearance: 0}}, 'JOB_ACT_INVALID'],
    ] as const satisfies readonly (readonly [string, Partial<JobChestLandmarkValue>, string])[];
    for (const [submissionId, patch, code] of invalid) {
      const result = await commit({...submission, submissionId, value: changed(patch)});
      expect(result).toMatchObject({ok: false, error: {code}});
      if (submissionId === 'clearance' && !result.ok) expect(result.error.message).toContain('CONFIG_BUST_CLEARANCE');
      expect(f.session.status()).toEqual(before);
    }
    const accepted = changed({bust: {...edit.bust, cleavage: [36, 20]}});
    const saved = await commit({...submission, submissionId: 'valid-cleavage', value: accepted});
    if (!saved.ok) throw new Error(saved.error.code);
    expect(api.parseCommentOnlyAct(saved.value).value).toEqual(accepted);
    const modelPath = join(retained.snapshotRoot, retained.source.model!.path);
    await writeFile(modelPath, (await readFile(modelPath, 'utf8')) + '\n');
    expect(await commit(submission)).toMatchObject({ok: false, error: {code: 'JOB_ACT_SOURCE_STALE'}});
  } finally { await f.close(); }
});

test('#990 a changed retained config refuses a comment act without consuming its submission', async () => {
  const f = await jobFixture();
  try {
    const {config} = await seedChest(f);
    const {retained, submission, commit} = await chestComment(f);
    const path = join(retained.snapshotRoot, config.path);
    const bytes = await readFile(path);
    const before = f.session.status();
    await writeFile(path, Buffer.concat([bytes, Buffer.from('\n')]));
    try {
      expect(await commit(submission)).toMatchObject({ok: false, error: {code: 'JOB_ACT_SOURCE_STALE'}});
      expect(f.session.status()).toEqual(before);
    } finally { await writeFile(path, bytes); }
    expect(await commit(submission)).toMatchObject({ok: true, value: {schema: 'rig-review/act@10'}});
  } finally { await f.close(); }
});

test('#990 comment carriers keep linked-mesh refusal and hash precedence', async () => {
  const f = await jobFixture();
  try {
    const path = 'out/skeleton.model.json';
    const linkedModel = JSON.parse(await readFile(join(f.root, path), 'utf8'));
    const entries = linkedModel.skins.find((skin: {name: string}) => skin.name === 'default').attachments.mesh;
    const linked = {kind: 'linkedmesh', skin: 'default', slot: 'mesh', source: 'mesh-source'};
    entries['mesh-source'] = entries.mesh;
    entries.mesh = linked;
    await writeFile(join(f.root, path), JSON.stringify(linkedModel));
    const {submission, commit, mesh} = await chestComment(f);
    expect(await commit({...submission, value: {comments: [], carriers: [mesh]}}))
      .toMatchObject({ok: false, error: {code: 'JOB_ACT_SOURCE_STALE'}});
    const linkedEdit = {...meshEdit, source: {...meshEdit.source, hash: api.jobHash(attachmentHashText(linked))}};
    expect(await commit({...submission, value: {comments: [], carriers: [{...mesh, meshEdits: [bind(linkedEdit)]}]}}))
      .toMatchObject({ok: false, error: {code: 'JOB_ACT_INVALID'}});
  } finally { await f.close(); }
});

test('#1344 current rig publishes a non-default config seed, pins it for display, and returns the submitted carrier via next', async () => {
  const f = await jobFixture();
  try {
    const selector = await selectCurrentRig(f, currentCommit);
    const {config, context, seed} = await seedChest(f, 'derived/rig/contour-config.json');
    const {chestLandmarks: _seeds, ...unseededContext} = context;
    f.setContext(unseededContext);
    const unseeded = await f.publish();
    expect(unseeded).not.toHaveProperty('chestLandmarks');

    f.setContext(context);
    const publication = await f.publish();
    const modelPath = 'out/skeleton.model.json';
    const file = {path: modelPath, sha256: api.jobHash(await readFile(join(f.root, modelPath)))};
    expect(publication.source).toMatchObject({selector, projectHash: selector.record, model: file, plan: null, commit: currentCommit});
    expect(publication.chestLandmarks).toEqual([seed]);
    expect(publication.source.sourceHash).not.toBe(unseeded.source.sourceHash);
    const retained = f.session.retainedSource(publication.publicationId);
    expect(retained.seals).toEqual(f.session.retainedSource(unseeded.publicationId).seals);
    expect(retained.seals).toContainEqual(config);
    expect(api.jobHash(await readFile(join(retained.snapshotRoot, config.path)))).toBe(config.sha256);

    expect(await f.ports.readPublication(f.session.jobId, publication.publicationId)).toMatchObject({
      ok: true, value: {publication, routes: {
        apiBase: `/jobs/${f.session.jobId}/publications/${publication.publicationId}/instances/${publication.instanceKey}/api/`,
      }},
    });
    const page = await f.display(publication);
    const chest: JobCommentCarrier = {
      kind: 'chest-landmarks', file, chestLandmarks: [bind({...edit, bust: {...edit.bust, alpha: 0.25}})],
    };
    const value = {comments: [{text: '  꼭짓점 조정\n'}], carriers: [chest]};
    const saved = await f.ports.commitUIAct(f.session.jobId, f.uiRequest({
      ...page, expectedGeneration: f.session.status().generation, submissionId: 'chest-1344', kind: 'comments', value,
    }));
    if (!saved.ok) throw new Error(saved.error.code);
    if (saved.value.schema !== JOB_COMMENT_ONLY_ACT_SCHEMA) throw new Error(`Unexpected act schema: ${saved.value.schema}`);

    const response = await f.call({...f.base(), verb: 'next', after: null, waitMs: 0});
    expect(response.status).toBe(200);
    const next = await response.json() as {ok: boolean; value: JobNextValue};
    expect(next.ok).toBe(true);
    const acts = next.value.events.flatMap(event => event.type === 'act' ? [event.act] : []);
    expect(acts).toEqual([saved.value]);
    const act = api.parseCommentOnlyAct(acts[0]);
    expect(act.publicationId).toBe(publication.publicationId);
    const files = f.session.retainedSource(publication.publicationId).seals.map(({path, sha256}) => ({path, sha256}));
    expect(act.source).toEqual({...publication.source, files});
    expect(act.value).toEqual(value);
  } finally { await f.close(); }
});

test('#1344 current rig refuses bad seed rows, config hashes, and retained contour mismatches', async () => {
  const f = await jobFixture();
  try {
    await selectCurrentRig(f);
    const {config, context, seed} = await seedChest(f, 'derived/rig/contour-config.json');
    for (const chestLandmarks of [
      [], [edit], [seed, seed],
      [{...seed, attachment: 'z'}, seed],
      Array.from({length: 5}, (_, index) => ({...seed, attachment: `mesh-${index}`})),
      [{...seed, source: {...seed.source, configHash: '1'.repeat(64)}}],
      [{...seed, source: {...seed.source, hash: '2'.repeat(64)}}],
      [{...seed, source: {...seed.source, frame: {...frame, width: frame.width + 1}}}],
      [{...seed, bust: {...seed.bust, clearance: 4}}],
    ]) {
      f.setContext({...context, chestLandmarks: chestLandmarks as typeof context.chestLandmarks});
      const response = await f.call(await f.publishRequest());
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ok: false, error: {code: 'JOB_SOURCE_MISMATCH'}});
    }

    f.setContext({...context, files: [{...config, sha256: '3'.repeat(64)}]});
    const response = await f.call(await f.publishRequest());
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ok: false, error: {code: 'JOB_SOURCE_MISMATCH'}});
    expect(f.session.status().generation).toBe(0);
    expect(f.session.status().publication).toBeNull();
  } finally { await f.close(); }
});

test('#1344 current rig binds the producer handoff config ahead of the reader files', async () => {
  const f = await jobFixture();
  try {
    await selectCurrentRig(f);
    const {config, context, seed} = await seedChest(f, 'out/producer/rig-config.json');
    const manifestPath = join(f.root, 'out/review.json');
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    manifest.producer = {config: 'producer/rig-config.json'};
    await writeFile(manifestPath, JSON.stringify(manifest));

    const alternatePath = 'derived/rig/other-config.json';
    const alternateBytes = (await readFile(join(f.root, config.path), 'utf8')) + '\n';
    await mkdir(dirname(join(f.root, alternatePath)), {recursive: true});
    await writeFile(join(f.root, alternatePath), alternateBytes);
    const alternate = {path: alternatePath, sha256: api.jobHash(alternateBytes)};
    f.setContext({...context, files: [alternate], chestLandmarks: [{...seed, source: {...seed.source, configHash: alternate.sha256}}]});
    const refused = await f.call(await f.publishRequest());
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ok: false, error: {code: 'JOB_SOURCE_MISMATCH'}});

    f.setContext({...context, files: [alternate]});
    const publication = await f.publish();
    expect(publication.chestLandmarks).toEqual([seed]);
    expect(publication.source).not.toHaveProperty('commit');
    expect(f.session.retainedSource(publication.publicationId).seals).toContainEqual(config);
  } finally { await f.close(); }
});

test('#1344 retained current rig requires a model and a seal for each seed config hash', async () => {
  const f = await jobFixture();
  try {
    await selectCurrentRig(f, currentCommit);
    const {config} = await seedChest(f);
    const publication = await f.publish();
    const retained = f.session.retainedSource(publication.publicationId);
    expect(retained.seals).toContainEqual(config);
    expect(() => assertStoredCheckpointEvidence(retained)).not.toThrow();
    expect(() => assertStoredCheckpointEvidence({...retained, source: {...retained.source, model: null}}))
      .toThrow('JOB_SOURCE_MISMATCH');

    // Keep the digest valid so only the missing config seal can cause the refusal.
    const {source, record, chestLandmarks, checkpointEvidencePackageHash: packageSourceHash} = retained;
    const {selector, plan, parts, commit} = source;
    expect(commit).toBe(currentCommit);
    const digest = (files: typeof retained.seals) => api.jobHash(JSON.stringify({
      schema: 'rig-review-job-source/2', packageSourceHash, record, selector, plan, parts, files, chestLandmarks, commit,
    }));
    expect(digest(retained.seals)).toBe(source.sourceHash);
    const seals = retained.seals.filter(file => file.sha256 !== config.sha256);
    expect(() => assertStoredCheckpointEvidence({...retained, seals, source: {...source, sourceHash: digest(seals)}}))
      .toThrow('JOB_SOURCE_MISMATCH');
  } finally { await f.close(); }
});

test('#1344 a record-kind retained source still refuses chest landmark seeds', async () => {
  const f = await jobFixture();
  try {
    const {seed} = await seedChest(f);
    const fixture = createSyntheticPlanRecordWorkspace(f.root);
    const {reader} = createSyntheticRecordReader({onPlan: () => structuredClone(fixture.context)});
    const retained = await prepareJobRecordSource({
      root: captureJobRoot(f.root), stateRoot: f.state, fingerprint: '1344-record',
      request: {result: fixture.result, freeze: {kind: 'producer-held', holdId: '1344-record', record: fixture.record}},
      readRecordPublished: reader,
    });
    expect(retained.kind).toBe('record');
    expect(() => assertStoredCheckpointEvidence(retained)).not.toThrow();
    const seeded = {...retained, chestLandmarks: [seed]};
    expect(() => assertStoredCheckpointEvidence(seeded)).toThrow('JOB_SOURCE_MISMATCH');
  } finally { await f.close(); }
});
