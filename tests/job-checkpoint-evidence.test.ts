import { expect, test } from 'bun:test';
import { mkdirSync, rmSync, writeFileSync, symlinkSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { checkpointEvidenceFields, checkpointEvidenceMetadata, parseCheckpointTable } from '../src/job-checkpoint-evidence.ts';
import { buildRecordSource, jobHash, parseRecordPublishedContext, parseRecordSource, serializeRecordSourceDigestPayload } from '../src/job-api.ts';
import { loadReview } from '../src/manifest.ts';
import { createSyntheticPlanRecordWorkspace, makeSyntheticPngBytes, writeWorkspaceFile } from './helpers/job-record-fixture.ts';
import { checkpointFixtures } from './helpers/job-checkpoint-evidence-fixtures.ts';

const { temp, packageFixture, evidence, contextWithEvidence, metadata } = checkpointFixtures();

test('optional declarations omit legacy fields and preserve literal record digest bytes', async () => {
  const root = temp(), f = createSyntheticPlanRecordWorkspace(root);
  const source = buildRecordSource({record: f.record, selection: f.result, context: f.context});
  const historical = JSON.stringify({schema: 'rig-review-job-record-source/1', record: f.record,
    selection: {kind: 'plan'}, inputs: f.context.inputs, optionSet: null, optionSetFile: null,
    plan: f.context.plan, subjects: f.context.subjects, files: f.context.files});
  expect(serializeRecordSourceDigestPayload(source)).toBe(historical);
  expect(source.sourceHash).toBe(jobHash(historical));
  expect(parseRecordSource(source)).toEqual(source);
  expect(Object.hasOwn(source, 'checkpointEvidence')).toBe(false);
  expect(Object.hasOwn(parseRecordPublishedContext(f.context, f.result), 'checkpointEvidence')).toBe(false);
  expect(checkpointEvidenceFields({}, null, [], [])).toEqual({});
  const pkg = await packageFixture(), publication = await pkg.publish();
  const retained = pkg.session.retainedSource(publication.publicationId), review = await loadReview(retained.manifestPath);
  const expected = jobHash(JSON.stringify({schema: 'rig-review-job-source/2', packageSourceHash: review.sourceHash,
    record: retained.record, selector: retained.source.selector, plan: retained.source.plan, parts: null, files: retained.seals}));
  expect(publication.source.sourceHash).toBe(expected);
  expect(Object.hasOwn(publication.source, 'checkpointEvidence')).toBe(false);
  expect(Object.hasOwn(await (await metadata(pkg.session, publication)).json(), 'checkpointEvidence')).toBe(false);
  expect((await metadata(pkg.session, publication, 'api/checkpoint-evidence/step-one/tiles/0')).status).toBe(404);
});

test('metadata-only edits change package identity with identical sealed asset bytes', async () => {
  const f = await packageFixture(), {context} = contextWithEvidence(f);
  const first = await f.publish(), seals = f.session.retainedSource(first.publicationId).seals;
  for (const mutate of [
    (p: any) => {p.tiles[0].label += '!';},
    (p: any) => {p.table.label += '!';},
    (p: any) => {p.routesText += '!';},
    (p: any) => {p.recommendationText += '!';},
    (p: any) => {p.tiles.reverse();},
  ]) {
    const changed = structuredClone(context); mutate(changed.checkpointEvidence[0]); f.setContext(changed);
    const next = await f.publish();
    expect(next.source.sourceHash).not.toBe(first.source.sourceHash);
    expect(next.instanceKey).not.toBe(first.instanceKey);
    expect(f.session.retainedSource(next.publicationId).seals).toEqual(seals);
  }
});

test('canonical declaration key order ignores input object order while preserving exact text', () => {
  const root = temp(), {packet, files} = evidence(root);
  const plan = {steps: [{id: 'step-one', hash: '1'.repeat(64)}]}, subjects = [{kind: 'checkpoint' as const, checkpointId: 'step-one'}];
  const reordered = Object.fromEntries(Object.entries(packet).reverse());
  const parsed = checkpointEvidenceFields({checkpointEvidence: [reordered]}, plan, subjects, files);
  expect(JSON.stringify(parsed.checkpointEvidence)).toBe(JSON.stringify([packet]));
});

test('closed declaration keys, required fields, null/undefined, duplicate IDs, association and literal paths refuse', () => {
  const {packet, files} = evidence(temp());
  const plan = {steps: [{id: 'step-one', hash: '1'.repeat(64)}]}, subjects = [{kind: 'checkpoint' as const, checkpointId: 'step-one'}];
  for (const raw of [undefined, null, [], [packet, packet], [{...packet, routes: []}],
    [{...packet, routesText: undefined}], [{...packet, planStepId: 'other'}],
    [{...packet, tiles: [packet.tiles[0], packet.tiles[0]]}], [{...packet, table: {...packet.table, rows: []}}],
    [{...packet, table: {...packet.table, label: undefined}}], [{...packet, table: {...packet.table, label: null}}],
    [{...packet, recommendationText: 'x'.repeat(4097)}]]) {
    expect(() => checkpointEvidenceFields({checkpointEvidence: raw}, plan, subjects, files)).toThrow('CHECKPOINT_EVIDENCE_INVALID');
  }
  for (const path of ['../escape.png', '/absolute.png', 'https://example/image', 'a\\b', 'a//b', 'a/%2e', 'a?x', 'a#x']) {
    expect(() => checkpointEvidenceFields({checkpointEvidence: [{...packet, table: {...packet.table, path}}]}, plan, subjects, files)).toThrow();
  }
  for (const key of Object.keys(packet)) {
    const copy: any = {...packet}; delete copy[key];
    expect(() => checkpointEvidenceFields({checkpointEvidence: [copy]}, plan, subjects, files)).toThrow();
  }
  expect(() => checkpointEvidenceFields({checkpointEvidence: [packet]}, plan, subjects, [])).toThrow();
});

test('#1229 a packet is an ordinary comparison: admitted without a checkpoint subject, refused only on a contradicting one', () => {
  const {packet, files} = evidence(temp());
  const plan = {steps: [{id: 'step-one', hash: '1'.repeat(64)}]};
  for (const subjects of [[], [{kind: 'signoff' as const, stage: 'plan-approved'}], [{kind: 'checkpoint' as const, checkpointId: 'other'}]]) {
    expect(checkpointEvidenceFields({checkpointEvidence: [packet]}, plan, subjects, files)).toEqual({checkpointEvidence: [packet]});
  }
  const alias = {...packet, checkpointId: 'alias'};
  expect(checkpointEvidenceFields({checkpointEvidence: [alias]}, plan, [], files)).toEqual({checkpointEvidence: [alias]});
  expect(() => checkpointEvidenceFields({checkpointEvidence: [alias]}, plan,
    [{kind: 'checkpoint' as const, checkpointId: 'alias', planStepId: 'step-two'}], files)).toThrow('CHECKPOINT_EVIDENCE_INVALID');
  expect(() => checkpointEvidenceFields({checkpointEvidence: [alias]}, plan, [], files, true)).toThrow('CHECKPOINT_EVIDENCE_INVALID');
  expect(checkpointEvidenceFields({checkpointEvidence: [packet]}, plan, [], files, true)).toEqual({checkpointEvidence: [packet]});
});

test('sealed table validates bounds, scalar widths and preserves rows including null and empty strings', () => {
  const base = {schema: 'rig-review-checkpoint-table/1' as const, columns: ['c'], rows: [[null], [''], [true], [12.5], ['<b>']]};
  expect(parseCheckpointTable(Buffer.from(JSON.stringify(base)))).toEqual(base);
  for (const bad of [{...base, extra: 1}, {...base, schema: 'wrong'}, {...base, columns: []}, {...base, columns: Array(33).fill('x')},
    {...base, rows: [[{}]]}, {...base, rows: [[[]]]}, {...base, rows: [[]]}, {...base, rows: [[1, 2]]},
    {...base, rows: [['x'.repeat(2049)]]}, {...base, rows: Array(2049).fill([1])},
    {...base, columns: Array(32).fill('x'), rows: Array(513).fill(Array(32).fill(null))}]) {
    expect(() => parseCheckpointTable(Buffer.from(JSON.stringify(bad)))).toThrow('CHECKPOINT_EVIDENCE_TABLE_INVALID');
  }
  for (const bytes of [Buffer.from('x'.repeat(256 * 1024 + 1)), Buffer.from('{"schema":"rig-review-checkpoint-table/1","columns":["c"],"rows":[[1e999]]}'),
    Buffer.from([0xff])]) expect(() => parseCheckpointTable(bytes)).toThrow('CHECKPOINT_EVIDENCE_TABLE_INVALID');
});

test('regular files, no symlinks, actual hash and full PNG decoding are enforced', () => {
  const root = temp(), {packet} = evidence(root), tile = packet.tiles[0]!;
  writeFileSync(join(root, tile.path), 'changed');
  expect(() => checkpointEvidenceMetadata(root, [packet])).toThrow('CHECKPOINT_EVIDENCE_HASH_MISMATCH');
  unlinkSync(join(root, tile.path)); symlinkSync(join(root, packet.tiles[1]!.path), join(root, tile.path));
  expect(() => checkpointEvidenceMetadata(root, [packet])).toThrow('CHECKPOINT_EVIDENCE_PATH_REFUSED');
  unlinkSync(join(root, tile.path)); mkdirSync(join(root, tile.path));
  expect(() => checkpointEvidenceMetadata(root, [packet])).toThrow('CHECKPOINT_EVIDENCE_PATH_REFUSED');
  rmSync(join(root, tile.path), {recursive: true});
  const bytes = makeSyntheticPngBytes(); bytes[bytes.length - 1] ^= 1; writeFileSync(join(root, tile.path), bytes);
  expect(() => checkpointEvidenceMetadata(root, [{...packet, tiles: [{...tile, sha256: jobHash(bytes)}]}])).toThrow('CHECKPOINT_EVIDENCE_PNG_INVALID');
});

test('declaration count, byte, text and table aggregate bounds reject without truncation', () => {
  const root = temp(), {packet, files} = evidence(root);
  const plan = {steps: [{id: 'step-one', hash: '1'.repeat(64)}]}, subjects = [{kind: 'checkpoint' as const, checkpointId: 'step-one'}];
  for (const change of [
    {...packet, tiles: Array.from({length: 9}, (_, i) => ({...packet.tiles[0], id: `tile-${i}`}))},
    {...packet, tiles: [{...packet.tiles[0], label: 'x'.repeat(513)}]},
    {...packet, routesText: '\r'}, {...packet, routesText: ''}, {...packet, routesText: null},
  ]) expect(() => checkpointEvidenceFields({checkpointEvidence: [change]}, plan, subjects, files)).toThrow();
  const packets = Array.from({length: 8}, (_, index) => ({...packet, checkpointId: `step-${index}`, planStepId: `step-${index}`,
    routesText: '한'.repeat(4096), recommendationText: '한'.repeat(4096)}));
  const steps = packets.map(p => ({id: p.planStepId, hash: '1'.repeat(64)}));
  const asks = packets.map(p => ({kind: 'checkpoint' as const, checkpointId: p.checkpointId}));
  expect(() => checkpointEvidenceFields({checkpointEvidence: packets}, {steps}, asks, files)).toThrow();
  expect(() => checkpointEvidenceFields({checkpointEvidence: [...packets, packet]}, {steps}, asks, files)).toThrow();
  const largeTable = {schema: 'rig-review-checkpoint-table/1', columns: ['large'], rows: Array.from({length: 120}, () => ['x'.repeat(2000)])};
  const table = writeWorkspaceFile(root, 'evidence/large.json', JSON.stringify(largeTable));
  expect(() => checkpointEvidenceMetadata(root, Array(3).fill({...packet, table}))).toThrow('CHECKPOINT_EVIDENCE_TABLE_LIMIT');
});

test('tile and table declarations retain closed required and optional key semantics', () => {
  const {packet, files} = evidence(temp()), plan = {steps: [{id: 'step-one', hash: '1'.repeat(64)}]};
  const subjects = [{kind: 'checkpoint' as const, checkpointId: 'step-one'}];
  for (const key of Object.keys(packet.tiles[0]!)) {
    const tile: any = {...packet.tiles[0]}; delete tile[key];
    expect(() => checkpointEvidenceFields({checkpointEvidence: [{...packet, tiles: [tile]}]}, plan, subjects, files)).toThrow();
  }
  for (const key of ['path', 'sha256']) {
    const table: any = {...packet.table}; delete table[key];
    expect(() => checkpointEvidenceFields({checkpointEvidence: [{...packet, table}]}, plan, subjects, files)).toThrow();
  }
  for (const key of ['schema', 'columns', 'rows']) {
    const table: any = {schema: 'rig-review-checkpoint-table/1', columns: ['c'], rows: []}; delete table[key];
    expect(() => parseCheckpointTable(Buffer.from(JSON.stringify(table)))).toThrow();
  }
  const {label: _label, ...table} = packet.table;
  const parsed = checkpointEvidenceFields({checkpointEvidence: [{...packet, table}]}, plan, subjects, files);
  expect(Object.hasOwn(parsed.checkpointEvidence![0]!.table, 'label')).toBe(false);
  expect(() => checkpointEvidenceFields({checkpointEvidence: [{...packet, tiles: [{...packet.tiles[0], frame0: 'duplicate'}]}]}, plan, subjects, files)).toThrow();
});

test('accepted table and declaration count boundaries retain exact values', () => {
  const root = temp(), {packet, files} = evidence(root);
  const packets = Array.from({length: 8}, (_, index) => ({...packet, checkpointId: `step-${index}`, planStepId: `step-${index}`}));
  const plan = {steps: packets.map(p => ({id: p.planStepId, hash: '1'.repeat(64)}))};
  const subjects = packets.map(p => ({kind: 'checkpoint' as const, checkpointId: p.checkpointId}));
  expect(checkpointEvidenceFields({checkpointEvidence: packets}, plan, subjects, files).checkpointEvidence).toEqual(packets);
  const rows = Array.from({length: 2048}, () => Array(8).fill(null));
  expect(parseCheckpointTable(Buffer.from(JSON.stringify({schema: 'rig-review-checkpoint-table/1', columns: Array(8).fill('c'), rows}))).rows).toEqual(rows);
  const boundary = {schema: 'rig-review-checkpoint-table/1' as const, columns: Array(32).fill('x'.repeat(512)), rows: []};
  expect(parseCheckpointTable(Buffer.from(JSON.stringify(boundary)))).toEqual(boundary);
});
