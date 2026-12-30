import { seedHistoricalVerdictAsk } from './helpers/historical-verdict-ask.ts';
import { expect, test } from 'bun:test';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { syntheticJobParts } from './helpers/job-api-fixture.ts';
import { JobSession } from '../src/job-session.ts';
import { Database } from 'bun:sqlite';
import { loadPartsView } from '../src/parts-view.ts';
import { preparePartsComment, validateStoredPartsComment } from '../src/parts-comment-crops.ts';
import { commentPartsIssues, parsePartsIssue, partsIssueComments } from '../src/parts-comment.ts';
import { jobHash, parseCommentOnlyAct } from '../src/job-api.ts';
import { PNG } from 'pngjs';
import { parseCommentsAct, projectComments } from '../src/job-host.ts';
import { packagePicksCommentsAct, useActFixture } from './helpers/job-act-fixture.ts';

const fixture = useActFixture();

test('comment-only acts preserve pointed Parts comments and general text, validate issue bindings and bind all referenced bytes', async () => {
  const f = await fixture(), parts = await syntheticJobParts(f, { project: true, painting: true });
  await writeFile(join(f.root,'out/parts.json'),JSON.stringify({rig_size:[30,20],parts:[
    {name:'body',x:0,y:0,w:20,h:20},{name:'head',x:10,y:0,w:20,h:20},
  ]}));
  parts.manifest.sha256=jobHash(await readFile(join(f.root,'out/parts.json')));
  f.setContext({...f.getContext(),parts});
  const publication = await f.publish();
  const retained=f.session.retainedSource(publication.publicationId);
  const pkg=await loadPartsView(join(retained.snapshotRoot,'out'));
  const ask = seedHistoricalVerdictAsk(f.session, publication.publicationId, { kind: 'parts-verdict', draftId: 'synthetic-draft' });
  const page = await f.display(publication);
  const bodyHash = parts.images.find(img => img.path === 'parts/body.png' && img.role === 'part')!.sha256;
  const headHash = parts.images.find(img => img.path === 'parts/head.png' && img.role === 'part')!.sha256;
  const cropPng=PNG.sync.write(new PNG({width:3,height:4})),cropSha=jobHash(cropPng);
  const unpreparedIssue = {
    schema: 'rig-review-parts-comment/2' as const,
    id: 'issue-item',
    summary: 'Seam gap on body',
    parts: [{ name: 'body', imageHash: bodyHash }],
    sourceHash: publication.source.sourceHash,
    imageRegion: { x: 1, y: 2, width: 3, height: 4 },
    rigRegion: { x: 1, y: 2, width: 3, height: 4 },
    view: {
      mode: 'item' as const,
      cameraSync: false,
      referenceCamera: null,
      camera: { zoom: 1, center: { x: 10, y: 10 }, viewport: { width: 100, height: 100 } },
      background: 'checker' as const,
      alpha: false,
      footprints: true,
      mesh: false,
    },
    crop: { path: `comment-crops/${cropSha}.png`, sha256: cropSha, width: 3, height: 4, png:'data:image/png;base64,'+cropPng.toString('base64') },
    nativeCrop: null,
  };
  const prepared = await preparePartsComment(pkg, unpreparedIssue, false, {sourceHash: publication.source.sourceHash});
  const {png: _inlinePng, ...storedCrop} = prepared.crop;
  const itemIssue = {...prepared, crop: storedCrop};
  expect(itemIssue.nativeCrop).not.toBeNull();
  const assembledIssue = {
    ...itemIssue,
    nativeCrop:null,
    id: 'issue-assembled',
    summary: 'Overlap between body and head',
    parts: [{ name: 'body', imageHash: bodyHash }, { name: 'head', imageHash: headHash }],
    imageRegion: null,
    view: { ...itemIssue.view, mode: 'assembled' as const },
  };
  const issues = [itemIssue, assembledIssue];
  const pinned = partsIssueComments(issues);
  const general = [' \n원문 ', '  Parts general 한글  ', 'Another observation'];
  const comments = [...pinned, ...general.map(text => ({text}))];
  const input = {...page, expectedGeneration: f.session.status().generation,
    submissionId: 'parts-submit', kind: 'comments', value: {comments}};
  const invalidIssues = [
    {...itemIssue, parts: []},
    {...itemIssue, parts: [{name: 'body', imageHash: bodyHash}, {name: 'body', imageHash: bodyHash}],
      imageRegion: null, view: {...itemIssue.view, mode: 'assembled'}},
    {...itemIssue, parts: [{name: 'unknown', imageHash: bodyHash}]},
    {...itemIssue, parts: [{name: 'body', imageHash: '0'.repeat(64)}]},
    {...itemIssue, sourceHash: '0'.repeat(64)},
    {...itemIssue, imageRegion: null},
    {...assembledIssue, imageRegion: {x: 1, y: 2, width: 3, height: 4}},
    {...assembledIssue, rigRegion: {x: 1.5, y: 2, width: 3, height: 4}},
    {...itemIssue, nativeCrop: null},
    {...itemIssue, crop: {...storedCrop, path: 'comment-crops/' + 'b'.repeat(64) + '.png', sha256: 'b'.repeat(64)}},
    {...itemIssue, nativeCrop: {...itemIssue.nativeCrop!, path: 'comment-crops/' + 'c'.repeat(64) + '.png', sha256: 'c'.repeat(64)}},
    {...itemIssue, rigRegion: {...itemIssue.rigRegion, x: itemIssue.rigRegion.x + 1}},
    {...itemIssue, nativeCrop: {...itemIssue.nativeCrop!, width: 4}},
  ];
  const db = new Database(join(f.state, 'jobs.sqlite'), {readonly: true});
  const document = () => db.query<{document: string}, [string]>('SELECT document FROM jobs WHERE job_id=?')
    .get(f.session.jobId)!.document;
  const before = document();
  try {
    for (const {summary: text, ...anchor} of invalidIssues) {
      const rejected = await f.ports.commitUIAct(f.session.jobId, f.uiRequest({...input, value: {comments: [{text, anchor}]}}));
      expect(rejected, JSON.stringify(anchor)).toMatchObject({ok: false, error: {code: 'JOB_ACT_INVALID'}});
      expect(document()).toBe(before);
    }
  } finally { db.close(); }
  const [saved, replayed] = await Promise.all([
    f.ports.commitUIAct(f.session.jobId, f.uiRequest(input)),
    f.ports.commitUIAct(f.session.jobId, f.uiRequest(input)),
  ]);
  expect(replayed).toEqual(saved);
  if (!saved.ok) throw new Error(saved.error.code);
  const act = parseCommentOnlyAct(saved.value);
  expect(act.value).toEqual({comments});
  if ('record' in act.source || !act.source.projectHash) throw new Error('Expected a project-bound Parts act');
  expect(act.source.parts).toEqual(parts);
  expect(act.source.projectHash).toMatch(/^[a-f0-9]{64}$/);
  expect(f.session.status().pending.map(pending => pending.askId)).toContain(ask.askId);
  const raw = f.session.readActExport(act.actId, false).toString();
  expect(raw).toBe(JSON.stringify(saved.value));
  expect(JSON.stringify(act)).toBe(raw);
  expect(projectComments(act.value.comments)).toBe(projectComments(pinned) + '\n\n[general]\n' + general.join('\n\n[general]\n'));
  const fetched = await (await f.call({...f.base(), verb: 'fetch-act', actId: act.actId}, f.session.writerGrant().fetchCapability)).json();
  expect(fetched.value).toEqual(act);
  const reopened = new JobSession({root: f.root, stateDir: f.state, fingerprint: 'f'.repeat(64),
    reviewer: {id: 'declared-owner', role: 'owner'}});
  try {
    expect(await reopened.execute({...f.base(), verb: 'fetch-act', actId: act.actId}, new AbortController().signal)).toEqual(act);
    expect(commentPartsIssues(act.value.comments)).toEqual(issues);
    for (const issue of commentPartsIssues(act.value.comments)) {
      expect(parsePartsIssue(issue, true, false, false)).toEqual(issue);
      expect(await validateStoredPartsComment(pkg, issue, false, {sourceHash: publication.source.sourceHash})).toEqual(issue);
    }
  } finally { reopened.dispose(); }
  const picks = packagePicksCommentsAct();
  expect(JSON.stringify(parseCommentsAct({...picks, value: {...picks.value, comments: pinned}}).value.comments))
    .toBe(JSON.stringify(pinned));
  const { parseManifest, parsePanelComposition } = await import('../src/manifest.ts');
  const panels = {
    schema: 'rig-review/panels@1' as const,
    left: ['parts.list' as const],
    stage: ['parts.canvas' as const],
    toolbar: ['parts.layers' as const],
    side: ['parts.issues' as const, 'act.submit' as const],
  };
  const withPanels = parseManifest({
    schema: 'rig-review/1', id: 'pkg', title: 'Test Package', revision: 'r1', model: 'rig.model.json', panels,
  });
  expect(withPanels.panels).toEqual(panels);
  const withoutPanels = parseManifest({
    schema: 'rig-review/1', id: 'pkg', title: 'Test Package', revision: 'r1', model: 'rig.model.json',
  });
  expect(withoutPanels.panels).toBeUndefined();
  for (const side of [['parts.issues'], []] as const) {
    const accepted = {...panels, side};
    expect(parsePanelComposition(accepted)).toEqual(accepted);
    expect(parseManifest({
      schema: 'rig-review/1', id: 'pkg', title: 'Test Package', revision: 'r1', model: 'rig.model.json',
      panels: accepted,
    }).panels).toEqual(accepted);
  }
  for (const invalidPanels of [
    { ...panels, schema: 'rig-review/panels@0' },
    { ...panels, stage: ['parts.canvas', 'rig.playback'] },
    { ...panels, unknownSlot: ['parts.list'] },
  ]) {
    expect(() => parsePanelComposition(invalidPanels)).toThrow('JOB_PANELS_INVALID');
    expect(parseManifest({
      schema: 'rig-review/1', id: 'pkg', title: 'Test Package', revision: 'r1', model: 'rig.model.json',
      panels: invalidPanels,
    }).panels).toBeUndefined();
  }
  const withUnknownComponent = parseManifest({
    schema: 'rig-review/1', id: 'pkg', title: 'Test Package', revision: 'r1', model: 'rig.model.json',
    panels: { ...panels, stage: ['unknown-component'] },
  });
  expect(withUnknownComponent.panels?.stage as readonly string[]).toEqual(['unknown-component']);
  await writeFile(join(f.root, 'out/parts/depth.png'), 'changed depth only');
  const stale = await f.ports.commitUIAct(f.session.jobId, f.uiRequest({ ...input,
    submissionId: 'stale-parts', expectedGeneration: f.session.status().generation }));
  expect(stale.ok).toBe(false);
  if (!stale.ok) expect(stale.error.code).toBe('JOB_SOURCE_MISMATCH');
});
