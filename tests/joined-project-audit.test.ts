import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { joinProject, type ProjectDesignation } from '../src/joined-project.ts';
import { loadReview, type ReviewPackage } from '../src/manifest.ts';
import { joinedVerdictFixture } from './helpers/joined-verdict-fixture.ts';

let root: string;
let pkg: ReviewPackage;
let draft: ReviewPackage;
let fixture: Awaited<ReturnType<typeof joinedVerdictFixture>>;
const mismatch = 'INTERVIEW_SOURCE_MISMATCH';

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'joined-audit-'));
  fixture = await joinedVerdictFixture(root, 'reopened');
  pkg = await loadReview(join(root, 'derived/review/v2/out'));
  draft = await loadReview(fixture.input);
});

afterAll(async () => {
  if (root) await rm(root, {recursive: true, force: true});
});

test('the recorded version and draft retain separate complete inventories', () => {
  const joined = joinProject(pkg, {root, version: 2});
  expect(joined.review).toBe(pkg);
  expect(joinProject(draft, fixture.project).draft?.record.id).toBe(fixture.project.draftId);
  for (const version of [0, -1, NaN, Infinity, 2.1, Number.MAX_SAFE_INTEGER + 1]) {
    expect(() => joinProject(pkg, {root, version})).toThrow(mismatch);
  }
});

test('an inherited version is not an explicit project designation', () => {
  const designation = Object.assign(Object.create({version: 2}) as ProjectDesignation, {root});
  expect(() => joinProject(pkg, designation)).toThrow(mismatch);
});

test('a version cannot silently discard a draft verdict destination', () => {
  const mixed = {root, version: 2, partsVerdictDir: 'reviewer-verdicts'};
  expect(() => joinProject(pkg, mixed as unknown as ProjectDesignation)).toThrow(mismatch);
});

test('a draft cannot silently discard a selected version', () => {
  const mixed = {...fixture.project, version: 2};
  expect(() => joinProject(draft, mixed as unknown as ProjectDesignation)).toThrow(mismatch);
});

test('the draft model path must match even when the digest agrees', () => {
  const rig = {...draft.reviewedSource.rig!, path: 'other.model.json'};
  const revised = {...draft, reviewedSource: {...draft.reviewedSource, rig}};
  expect(() => joinProject(revised, fixture.project)).toThrow(mismatch);
});

test('draft model evidence cannot inherit the recorded path or digest', () => {
  for (const field of ['path', 'sha256'] as const) {
    const rig = {...draft.reviewedSource.rig!};
    Object.setPrototypeOf(rig, {[field]: rig[field]});
    Reflect.deleteProperty(rig, field);
    const revised = {...draft, reviewedSource: {...draft.reviewedSource, rig}};
    expect(() => { joinProject(revised, fixture.project); }).toThrow(mismatch);
  }
});

test('a reviewed model path must agree with the inspected asset even for the same digest', () => {
  const rig = {...pkg.reviewedSource.rig!, path: '../other.model.json'};
  const revised = {...pkg, reviewedSource: {...pkg.reviewedSource, rig}};
  expect(() => joinProject(revised, {root, version: 2})).toThrow(mismatch);
});

test('a missing model digest cannot downgrade a match to path-only coverage', () => {
  const rig = {...pkg.reviewedSource.rig!};
  Reflect.deleteProperty(rig, 'sha256');
  expect(() => joinProject({...pkg, reviewedSource: {...pkg.reviewedSource, rig}}, {root, version: 2})).toThrow(mismatch);
});

for (const defect of ['hole', 'missing digest', 'inherited digest', 'empty inventory', 'config mismatch']) {
  test('handoff coverage refuses ' + defect, () => {
    const handoff = structuredClone(pkg.handoff!);
    const {files, config} = handoff.record;
    expect(files.length).toBeGreaterThan(1);
    const first = files[0]!;
    switch (defect) {
      case 'hole': delete files[0]; break;
      case 'missing digest': Reflect.deleteProperty(first, 'sha256'); break;
      case 'inherited digest':
        Object.setPrototypeOf(first, {sha256: first.sha256});
        Reflect.deleteProperty(first, 'sha256');
        break;
      case 'empty inventory': files.length = 0; break;
      case 'config mismatch': config.sha256 = '0'.repeat(64); break;
    }
    expect(() => joinProject({...pkg, handoff}, {root, version: 2})).toThrow(mismatch);
  });
}

test('both inventory walks refuse unrecorded files and recover after removal', async () => {
  const joined = joinProject(pkg, {root, version: 2});
  for (const [source, directory] of [[joined, pkg.buildRoot!], [fixture.joined, fixture.input]] as const) {
    const extra = join(directory, 'unrecorded.txt');
    await writeFile(extra, 'unexpected', {flag: 'wx'});
    try {
      await expect(source.assertCurrent()).rejects.toThrow('INTERVIEW_OPTIONS_STALE');
    } finally {
      await rm(extra);
    }
    await source.assertCurrent();
  }
});
