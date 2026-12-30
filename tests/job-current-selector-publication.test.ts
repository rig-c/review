import {expect, test} from 'bun:test';
import {Database} from 'bun:sqlite';
import {cp, mkdir, readFile, unlink, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import * as api from '../src/job-api.ts';
import {JOB_COMMENT_ONLY_ACT_SCHEMA, JOB_ERROR_CODES, JOB_PREVIOUS_BUILD_SCHEMA, JOB_PREVIOUS_DRAFT_SCHEMA, type JobPublishedChestLandmark, type JobPublishRequest, type JobSelector} from '../src/job-contract.ts';
import {retainedPublicationRoutes} from '../src/job-front.ts';
import {attachmentHashText} from '../src/mesh-edit.ts';
import {enCatalog} from '../web/catalog-en.ts';
import {koCatalog} from '../web/catalog-ko.ts';
import model from './fixtures/viewport-387/package/skeleton.model.json';
import {syntheticJobParts} from './helpers/job-api-fixture.ts';
import {useCurrentFixtures, prepareDirectionPackage, createDirectionSha, createModelSha, preparePartsOnlyPackage, createFixtureDir} from './helpers/job-current-selector.ts';

const createCurrentFixture = useCurrentFixtures();

test('Bar A (#1267 §5a, #1394): current rig comments carry the ordered seals, ignore project.json drift, and refuse other seal drift without writing', async () => {
  const {f, recordHash} = await createCurrentFixture();
  const selector: JobSelector = {kind: 'current', output: 'rig', record: recordHash};
  await mkdir(join(f.root, 'inputs'));
  const specBytes = '{"kind":"spec"}\n', configBytes = '{"density":1}\n';
  const spec = {path: 'inputs/spec.json', sha256: api.jobHash(specBytes)};
  const config = {path: 'inputs/Z-config.json', sha256: api.jobHash(configBytes)};
  await writeFile(join(f.root, spec.path), specBytes);
  await writeFile(join(f.root, config.path), configBytes);
  // Declared order is not seal order, which uses code-unit ordering, not localeCompare.
  f.setContext({selector, plan: null, parts: null, subjects: [], partIds: [], files: [spec, config]});

  // 1. Publish {current, rig, record}.
  const publication = await f.publish();
  expect(publication.source).not.toHaveProperty('files');
  const files = f.session.retainedSource(publication.publicationId).seals.map(({path, sha256}) => ({path, sha256}));
  expect(files).toEqual(expect.arrayContaining([spec, config, {path: 'project.json', sha256: recordHash}]));
  const page = await f.display(publication);
  const submit = (text: string, submissionId: string) =>
    f.ports.commitUIAct(f.session.jobId, f.uiRequest({
      ...page,
      expectedGeneration: f.session.status().generation,
      submissionId,
      kind: 'comments',
      value: {comments: [{text}]},
    }));

  // 2. Send act@10 comment 1; it is accepted.
  const first = await submit('comment one', 'bar-a-1');
  expect(first).toMatchObject({ok: true, value: {schema: JOB_COMMENT_ONLY_ACT_SCHEMA, publicationId: publication.publicationId}});
  if (!first.ok) throw new Error(first.error.code);
  expect(first.value.source).toEqual({...publication.source, files});

  // 3. Rewrite project.json on disk.
  await writeFile(join(f.root, 'project.json'), '{"schema":"rig-create/project@0","interview":{},"step":"advanced"}\n');

  // 4. Send comment 2 from the same page; it is accepted.
  const second = await submit('comment two after project rewrite', 'bar-a-2');
  expect(second).toMatchObject({ok: true, value: {schema: JOB_COMMENT_ONLY_ACT_SCHEMA, publicationId: publication.publicationId}});
  if (!second.ok) throw new Error(second.error.code);
  expect(second.value.source).toEqual({...publication.source, files});
  expect(second.value.source.projectHash).toBe(recordHash);

  // 5. Drift the model and the producer config independently in the disposable fixture.
  const modelPath = 'out/skeleton.model.json';
  const mutatedModel = JSON.parse(await readFile(join(f.root, modelPath), 'utf8'));
  mutatedModel.bones[0].x = (mutatedModel.bones[0].x ?? 0) + 5;
  const db = new Database(join(f.state, 'jobs.sqlite'), {readonly: true});
  try {
    const stored = db.query<{document: string}, [string]>('SELECT document FROM jobs WHERE job_id = ?');
    const before = stored.get(f.session.jobId)!.document;
    for (const [path, changed] of [[modelPath, JSON.stringify(mutatedModel)], [config.path, '{"density":2}\n']] as const) {
      const fullPath = join(f.root, path);
      const original = await readFile(fullPath);
      try {
        await writeFile(fullPath, changed);
        const refused = await submit('comment after seal drift', 'bar-a-drift-' + path.replaceAll('/', '-'));
        expect(refused).toMatchObject({ok: false, error: {code: 'JOB_ACT_SOURCE_STALE'}});
        expect(stored.get(f.session.jobId)!.document).toBe(before);
      } finally { await writeFile(fullPath, original); }
    }
  } finally { db.close(); }
});

test('Bar B (#1267 §5a control): numbered {rig, version} publication with project.json rewritten after publish still refuses JOB_RECORD_MOVED', async () => {
  const {f} = await createCurrentFixture();
  f.setContext({selector: {kind: 'rig', version: 1}, plan: null, parts: null, subjects: [], partIds: [], files: []});
  const publication = await f.publish();
  const page = await f.display(publication);

  await writeFile(join(f.root, 'project.json'), '{"schema":"rig-create/project@0","interview":{},"moved":true}\n');
  const refused = await f.ports.commitUIAct(f.session.jobId, f.uiRequest({
    ...page,
    expectedGeneration: f.session.status().generation,
    submissionId: 'bar-b-1',
    kind: 'comments',
    value: {comments: [{text: 'numbered comment after record move'}]},
  }));
  expect(refused).toMatchObject({ok: false, error: {code: 'JOB_RECORD_MOVED'}});
});

test('Bar C (#1267 §1): parseJobSelector accepts exact current shapes and refuses bad shapes with JOB_REQUEST_INVALID', () => {
  const record = '0123456789abcdef'.repeat(4);
  expect(api.parseJobSelector(null)).toBeNull();
  for (const output of ['parts', 'rig', 'direction'] as const) {
    const good = {kind: 'current' as const, output, record};
    expect(api.parseJobSelector(good)).toEqual(good);
  }
  for (const bad of [
    {kind: 'current'},
    {kind: 'current', output: 'rig'},
    {kind: 'current', record},
    {kind: 'current', output: 'scene', record},
    {kind: 'current', output: 'post', record},
    {kind: 'current', output: '', record},
    {kind: 'current', output: 1, record},
    {kind: 'current', output: 'rig', record: record.toUpperCase()},
    {kind: 'current', output: 'rig', record: record.slice(1)},
    {kind: 'current', output: 'rig', record: record + '0'},
    {kind: 'current', output: 'rig', record: 'g'.repeat(64)},
    {kind: 'current', output: 'rig', record: null},
    {kind: 'current', output: 'rig', record, version: 1},
    {kind: 'current', output: 'parts', record, id: 'draft-1'},
    {kind: 'current', output: 'direction', record, rigVersion: 1},
    {kind: 'current', output: 'rig', record, extra: true},
  ]) {
    expect(() => api.parseJobSelector(bad)).toThrow('JOB_REQUEST_INVALID');
  }
});

test('Bar D (#1267 §2): publish checks refuse missing project record with JOB_CURRENT_RECORD_MISSING and mismatched sha with JOB_CURRENT_RECORD_MISMATCH', async () => {
  const {f, recordHash} = await createCurrentFixture();
  const selector: JobSelector = {kind: 'current', output: 'rig', record: recordHash};
  f.setContext({selector, plan: null, parts: null, subjects: [], partIds: [], files: []});

  const baseReq = await f.publishRequest('bar-d-base') as JobPublishRequest;
  const nullRecordRes = await f.call({...baseReq, idempotencyKey: 'bar-d-null', freeze: {...baseReq.freeze, record: null}});
  expect(nullRecordRes.status).toBe(409);
  expect(await nullRecordRes.json()).toMatchObject({ok: false, error: {code: 'JOB_CURRENT_RECORD_MISSING'}});

  const nonProjectRecordRes = await f.call({
    ...baseReq,
    idempotencyKey: 'bar-d-other-record',
    freeze: {...baseReq.freeze, record: {path: 'record.json', sha256: api.jobHash(await readFile(join(f.root, 'record.json')))}},
  });
  expect(nonProjectRecordRes.status).toBe(409);
  expect(await nonProjectRecordRes.json()).toMatchObject({ok: false, error: {code: 'JOB_CURRENT_RECORD_MISSING'}});

  const otherSha = 'f'.repeat(64);
  const wrongSelector: JobSelector = {kind: 'current', output: 'rig', record: otherSha};
  f.setContext({selector: wrongSelector, plan: null, parts: null, subjects: [], partIds: [], files: []});
  const mismatchRes = await f.call({
    ...baseReq,
    idempotencyKey: 'bar-d-mismatch',
    result: {path: 'out', selector: wrongSelector},
  });
  expect(mismatchRes.status).toBe(409);
  expect(await mismatchRes.json()).toMatchObject({ok: false, error: {code: 'JOB_CURRENT_RECORD_MISMATCH'}});
  expect(f.session.status().generation).toBe(0);
});

test('Bar E (#1267 §3, §8): output checks refuse JOB_CURRENT_OUTPUT_MISMATCH, plan and numbered-only declarations refuse JOB_SOURCE_MISMATCH, and catalog entries match', async () => {
  for (const code of ['JOB_CURRENT_RECORD_MISSING', 'JOB_CURRENT_RECORD_MISMATCH', 'JOB_CURRENT_OUTPUT_MISMATCH'] as const) {
    expect(JOB_ERROR_CODES).toContain(code);
    expect(enCatalog[code]).toBe(code);
    expect(koCatalog[code]).toBe(code);
    expect(enCatalog[`job.refusal.${code}`]).toContain('The producer must publish');
    expect(koCatalog[`job.refusal.${code}`]).toContain('제작 도구에서');
  }

  // 1) rig without direction vs rig with direction; direction without direction
  {
    const {f, recordHash} = await createCurrentFixture();
    const rigSelector: JobSelector = {kind: 'current', output: 'rig', record: recordHash};
    const dirSelector: JobSelector = {kind: 'current', output: 'direction', record: recordHash};
    const partsSelector: JobSelector = {kind: 'current', output: 'parts', record: recordHash};

    // parts without parts -> JOB_CURRENT_OUTPUT_MISMATCH
    f.setContext({selector: partsSelector, plan: null, parts: null, subjects: [], partIds: [], files: []});
    const partsMissingRes = await f.call(await f.publishRequest('bar-e-parts-missing'));
    expect(partsMissingRes.status).toBe(409);
    expect(await partsMissingRes.json()).toMatchObject({ok: false, error: {code: 'JOB_CURRENT_OUTPUT_MISMATCH'}});

    // direction without direction file -> JOB_CURRENT_OUTPUT_MISMATCH
    f.setContext({selector: dirSelector, plan: null, parts: null, subjects: [], partIds: [], files: []});
    const dirMissingRes = await f.call(await f.publishRequest('bar-e-dir-missing'));
    expect(dirMissingRes.status).toBe(409);
    expect(await dirMissingRes.json()).toMatchObject({ok: false, error: {code: 'JOB_CURRENT_OUTPUT_MISMATCH'}});

    // Non-null plan and numbered-only declarations on current -> JOB_SOURCE_MISMATCH
    const badContexts = {
      plan: {steps: [{id: 'step-1', hash: '1'.repeat(64)}]},
      previousDraft: {schema: JOB_PREVIOUS_DRAFT_SCHEMA, draft: {id: 'd1', revision: '2'.repeat(64)},
        composites: {current: {path: 'a.png', sha256: '3'.repeat(64)}, previous: {path: 'b.png', sha256: '4'.repeat(64)}}},
      previousBuild: {schema: JOB_PREVIOUS_BUILD_SCHEMA, label: 'v1', currentLabel: 'v2',
        model: {path: 'skeleton.model.json', sha256: '1'.repeat(64)}, atlas: {path: 'skeleton.atlas', sha256: '2'.repeat(64)},
        pages: [], clipMap: {}},
      answeredDirectionFeedback: [],
      checkpointEvidence: [],
    };
    for (const [field, value] of Object.entries(badContexts)) {
      f.setContext({selector: rigSelector, plan: null, parts: null, subjects: [], partIds: [], files: [], [field]: value});
      const res = await f.call(await f.publishRequest(`bar-e-decl-${field}`));
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ok: false, error: {code: 'JOB_SOURCE_MISMATCH'}});
    }

    // Add a direction file: rig with a direction file -> JOB_CURRENT_OUTPUT_MISMATCH
    await prepareDirectionPackage(f);
    f.setContext({selector: rigSelector, plan: null, parts: null, subjects: [], partIds: [], files: []});
    const rigWithDirRes = await f.call(await f.publishRequest('bar-e-rig-with-dir'));
    expect(rigWithDirRes.status).toBe(409);
    expect(await rigWithDirRes.json()).toMatchObject({ok: false, error: {code: 'JOB_CURRENT_OUTPUT_MISMATCH'}});

    // Direction with Create direction@4 fixture -> accepted as composed build, no postVersion or rigVersion
    f.setContext({selector: dirSelector, plan: null, parts: null, subjects: [], partIds: [], files: []});
    const dirPub = await f.publish();
    const routes = retainedPublicationRoutes(f.session);
    const metaRes = await routes(f.session.jobId, dirPub.publicationId, dirPub.instanceKey, 'api/review', new Request(f.origin + '/api/review'));
    expect(metaRes.status).toBe(200);
    const meta = await metaRes.json() as {direction?: Record<string, unknown>; capabilities: {preRig: boolean}};
    expect(meta.direction).toBeDefined();
    expect('postVersion' in (meta.direction ?? {})).toBe(false);
    expect('rigVersion' in (meta.direction ?? {})).toBe(false);
    expect(meta.direction).toEqual({
      file: {path: 'direction.json', sha256: createDirectionSha},
      model: {path: 'skeleton.model.json', sha256: createModelSha},
      composed: true,
      camera: {space: 'rig-world-y-up', keys: []},
      take: {duration: 4, loop: true},
      timing: [],
    });
    expect(meta.capabilities.preRig).toBe(false);
  }

  // 2) parts with a model -> JOB_CURRENT_OUTPUT_MISMATCH; parts without model + empty partIds -> JOB_CURRENT_OUTPUT_MISMATCH; valid parts -> preRig: true
  {
    const {f, recordHash} = await createCurrentFixture();
    const partsSelector: JobSelector = {kind: 'current', output: 'parts', record: recordHash};
    const partsWithModel = await syntheticJobParts(f);
    f.setContext({selector: partsSelector, plan: null, parts: partsWithModel, subjects: [], partIds: ['base'], files: []});
    const withModelRes = await f.call(await f.publishRequest('bar-e-parts-with-model'));
    expect(withModelRes.status).toBe(409);
    expect(await withModelRes.json()).toMatchObject({ok: false, error: {code: 'JOB_CURRENT_OUTPUT_MISMATCH'}});

    await unlink(join(f.root, 'out/skeleton.model.json'));
    const manifestPath = join(f.root, 'out/review.json');
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    delete manifest.model;
    manifest.animations = [];
    manifest.checkpoints = [];
    await writeFile(manifestPath, JSON.stringify(manifest));

    f.setContext({selector: partsSelector, plan: null, parts: partsWithModel, subjects: [], partIds: [], files: []});
    const emptyPartIdsRes = await f.call(await f.publishRequest('bar-e-parts-empty-ids'));
    expect(emptyPartIdsRes.status).toBe(409);
    expect(await emptyPartIdsRes.json()).toMatchObject({ok: false, error: {code: 'JOB_CURRENT_OUTPUT_MISMATCH'}});

    // Valid parts with real parts.json for retainedPublicationRoutes preRig check
    await writeFile(join(f.root, 'out/parts.json'), JSON.stringify({
      rig_size: [80, 64],
      scale_rig_per_source: 1,
      parts: [{name: 'base', from: 'full:base', x: 0, y: 0, w: 16, h: 16}],
    }));
    const validParts = {
      enumeratorVersion: f.partsEnumerator.version,
      manifest: {path: 'out/parts.json', sha256: api.jobHash(await readFile(join(f.root, 'out/parts.json')))},
      images: [{path: 'parts/base.png', role: 'part', sha256: api.jobHash(await readFile(join(f.root, 'out/parts/base.png')))}],
    };
    f.setPartsReferences([{path: 'parts/base.png', role: 'part'}]);
    f.setContext({selector: partsSelector, plan: null, parts: validParts, subjects: [], partIds: ['base'], files: []});
    const partsPub = await f.publish();
    const routes = retainedPublicationRoutes(f.session);
    const metaRes = await routes(f.session.jobId, partsPub.publicationId, partsPub.instanceKey, 'api/review', new Request(f.origin + '/api/review'));
    expect(metaRes.status).toBe(200);
    const meta = await metaRes.json() as {capabilities: {preRig: boolean; playback: boolean}};
    expect(meta.capabilities.preRig).toBe(true);
    expect(meta.capabilities.playback).toBe(false);
  }
});

test('#1344 otherwise valid current parts and direction publications refuse a chest landmark declaration', async () => {
  const bust: JobPublishedChestLandmark['bust'] = {apex_r: [16, 20], apex_l: [56, 20], alpha: 0.22};
  const attachment = model.skins.find(({name}) => name === 'default')!.attachments.mesh.mesh;
  const configBytes = JSON.stringify({meshes: {mesh: {contour: {bust}}}});
  const config = {path: 'producer-config.json', sha256: api.jobHash(configBytes)};
  const seed: JobPublishedChestLandmark = {
    skin: 'default', slot: 'mesh', attachment: 'mesh', basis: 'setup', bust,
    source: {hash: api.jobHash(attachmentHashText(attachment)), configHash: config.sha256,
      frame: {width: model.stage.width, height: model.stage.height}},
  };

  for (const output of ['parts', 'direction'] as const) {
    const {f, recordHash} = await createCurrentFixture();
    const selector = {kind: 'current', output, record: recordHash} as const;
    const parts = output === 'parts' ? await preparePartsOnlyPackage(f) : null;
    if (output === 'direction') {
      // Keep the mesh used by the seed; direction@4's take binds to the package model.
      await cp(join(createFixtureDir, 'direction.json'), join(f.root, 'out/direction.json'));
      const manifestPath = join(f.root, 'out/review.json');
      const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
      manifest.direction = 'direction.json';
      await writeFile(manifestPath, JSON.stringify(manifest));
    }
    await writeFile(join(f.root, config.path), configBytes);
    f.setContext({selector, plan: null, parts, subjects: [], partIds: parts ? ['base'] : [], files: [config]});
    const publication = await f.publish();
    const head = f.session.status();
    expect(publication.source.selector).toEqual(selector);
    expect(publication).not.toHaveProperty('chestLandmarks');

    f.setContext({...f.getContext(), chestLandmarks: [seed]});
    const response = await f.call(await f.publishRequest(`1344-chest-on-${output}`));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ok: false, error: {code: 'JOB_SOURCE_MISMATCH'}});
    expect(f.session.status()).toEqual(head);
  }
});
