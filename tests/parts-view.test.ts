import { useTemporaryReviewState } from './helpers/temporary-review-state.ts';
import { afterEach, expect, test } from 'bun:test';
import { createCanvas } from '@napi-rs/canvas';
import { mkdtemp, readFile, realpath, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertPartsUnchanged, buildVerdict, checkFlags, loadPartsView, meshReportFlags, partsDifference, partsViewJson, readVerdict, sourceSha256, verdictSource } from '../src/parts-view.ts';
import { preparePartsComment } from '../src/parts-comment-crops.ts';
import { startPartsServer } from '../src/parts-server.ts';
import { candidate, partsIssueSubmission } from './helpers/parts-comments-package.ts';
import { BACK_CONTROL, BACK_DEFECT, FAINT, FRONT, writePartsPackage } from './helpers/parts-package.ts';
import { seedPartsVerdictFixture } from './helpers/parts-verdict-fixture.ts';
import { registerPartsAcquisition } from './parts-view-acquisition.ts';

useTemporaryReviewState();

const roots: string[] = [];
afterEach(async () => { for (const r of roots.splice(0)) await rm(r, { recursive: true, force: true }); });
async function planted(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'parts-view-'));
  roots.push(root);
  await writePartsPackage(root);
  return root;
}

test('#348: a parts package opens in parts mode, in draw order, with every producer flag on the part it names', async () => {
  const root = await planted(), pkg = await loadPartsView(root);
  expect(pkg.mode).toBe('parts');
  expect(pkg.items.map(i => [i.name, i.index, i.x, i.y, i.w, i.h])).toEqual([BACK_DEFECT, BACK_CONTROL, FRONT].map((p, i) => [p.name, i, p.x, p.y, p.w, p.h]));
  // Bar 2: the planted faint island from mesh_report is listed on its part, as the producer wrote it.
  const faint = pkg.flags.filter(f => f.kind === 'faint');
  expect(faint).toEqual([{ id: 'faint:0', item: 'back_defect', source: 'mesh_report', kind: 'faint', art: FAINT.art, maxAlpha: FAINT.maxAlpha, box: FAINT.box }]);
  expect(pkg.flags.filter(f => f.kind === 'check').map(f => [f.id, f.item]).sort()).toEqual([['check:seam_pairs[0]', 'back_control'], ['check:seam_pairs[0]', 'front']]);
  // The page sees no local path.
  expect(JSON.stringify(partsViewJson(pkg, { verdict: null, stale: null }))).not.toContain(root);
});

test('#348: flag readers keep only parts the view holds, and skip malformed rows rather than repair them', () => {
  const names = new Set(['a']);
  expect(meshReportFlags([{ part: 'a', contour: { bridges: { faint: [{ art: 3, maxAlpha: 9, box: [0, 0, 1, 1] }, { art: 'x' }] } } }, { part: 'b', contour: { bridges: { faint: [{ art: 3, maxAlpha: 9, box: [0, 0, 1, 1] }] } } }], names).map(f => f.id)).toEqual(['faint:0']);
  expect(() => meshReportFlags({}, names)).toThrow('PARTS_FLAGS_MALFORMED');
  // A passing gate, a population figure and a bone that shares the part's name are not flags; a failing gate is.
  // CLEAR, SKIP and REPORTED are rig-parts statuses that report no problem; WARN does.
  const doc = { OK_GATE: { status: 'PASS', parts: ['a'] }, CLEAR_GATE: { status: 'CLEAR', parts: ['a'] }, SKIP_GATE: { status: 'SKIP', parts: ['a'] }, REPORTED_GATE: { status: 'REPORTED', parts: ['a'] }, WARN_GATE: { status: 'WARN', parts: ['a'] }, BAD_GATE: { status: 'FAIL', rows: [{ part: 'a' }, { bone: 'a' }] }, seam_scope: { population: { pairs: [{ parts: ['a'] }] } }, loop_physics: [{ name: 'a_phys', bone: 'a' }], seam_pairs: [{ parts: ['a', 'z'], px_over_40: 3 }] };
  const read = checkFlags(doc, names);
  expect(read.map(f => f.id)).toEqual(['check:WARN_GATE', 'check:BAD_GATE.rows[0]', 'check:seam_pairs[0]']);
  expect(read.map(f => f.kind === 'check' ? [f.root, f.status] : null)).toEqual([['WARN_GATE', 'WARN'], ['BAD_GATE', 'FAIL'], ['seam_pairs', null]]);
});

test('#348: source.sha256 is sha256 over "<path>\\t<sha256>\\n" lines sorted by path bytewise (pinned)', () => {
  const a = 'a'.repeat(64), b = 'b'.repeat(64);
  expect(sourceSha256([{ path: 'parts/a.png', sha256: b }, { path: 'parts.json', sha256: a }])).toBe('a09d7097efe0d87e9043b441fa9e9312fac7c7249e250f1b77be9275ec41571f');
  // Bytewise, not locale order: "B" (0x42) sorts before "a" (0x61).
  expect(sourceSha256([{ path: 'a', sha256: a }, { path: 'B', sha256: b }])).toBe(sourceSha256([{ path: 'B', sha256: b }, { path: 'a', sha256: a }]));
});

test('#348: the verdict records parts.json and every PNG relative to the verdict file, and buildVerdict refuses invalid inputs by name', async () => {
  const root = await planted(), elsewhere = await mkdtemp(join(tmpdir(), 'parts-verdict-'));
  roots.push(elsewhere);
  const pkg = await loadPartsView(root, { verdict: join(elsewhere, 'v.json') });
  const source = verdictSource(pkg), base = root.split('/').pop()!;
  expect(source.files.map(f => f.path)).toEqual([`../${base}/rig/parts.json`, `../${base}/rig/parts/back_defect.png`, `../${base}/rig/parts/back_control.png`, `../${base}/rig/parts/front.png`]);
  expect(source.flags.map(f => f.path)).toEqual([`../${base}/rig/mesh_report.json`, `../${base}/check/check.json`]);
  expect(source.sha256).toBe(sourceSha256(source.files));
  const raw = candidate(pkg);
  raw.rigRegion = { x: pkg.items[0]!.x + raw.imageRegion!.x, y: pkg.items[0]!.y + raw.imageRegion!.y, width: raw.imageRegion!.width, height: raw.imageRegion!.height };
  const issue = await preparePartsComment(pkg, raw);
  expect(() => buildVerdict(pkg, { status: 'approved', issues: [issue] }, '0')).toThrow('PARTS_VERDICT_NOT_CLEAN');
  expect(() => buildVerdict(pkg, { status: 'changes-requested', issues: [] }, '0')).toThrow('PARTS_VERDICT_NOTHING_FLAGGED');
  expect(() => buildVerdict(pkg, { status: 'pending' as never, issues: [] }, '0')).toThrow('PARTS_VERDICT_INVALID');
  expect(() => buildVerdict(pkg, { status: 'changes-requested', issues: [{ ...issue, parts: [{ name: 'ghost', imageHash: issue.parts[0]!.imageHash }] }] }, '0')).toThrow('PARTS_COMMENT_PART_MISMATCH');
  const ok = buildVerdict(pkg, { status: 'approved', issues: [] }, '9.9.9');
  expect(ok.issues).toEqual([]);
  expect(ok.schema).toBe('rig-review-parts-verdict/4');
  expect(ok.mode).toBe('parts');
});

test('#348: a historical verdict beside parts.json reloads while the files hold and goes stale once a part changes', async () => {
  const root = await planted(), pkg = await loadPartsView(root);
  // A build root opens on its rig/ (assemble's output) and looks for the verdict beside parts.json.
  expect(pkg.verdictPath).toBe(join(await realpath(root), 'rig', 'parts-review.json'));
  expect((await loadPartsView(join(root, 'rig'))).verdictPath).toBe(pkg.verdictPath);
  const raw = candidate(pkg);
  raw.rigRegion = { x: pkg.items[0]!.x + raw.imageRegion!.x, y: pkg.items[0]!.y + raw.imageRegion!.y, width: raw.imageRegion!.width, height: raw.imageRegion!.height };
  const issue = await preparePartsComment(pkg, raw);
  const saved = await seedPartsVerdictFixture(pkg, { status: 'changes-requested', issues: [issue] });
  const before = await readFile(pkg.verdictPath, 'utf8');
  const reopened = await readVerdict(await loadPartsView(root));
  expect(reopened).toEqual({ verdict: saved, stale: null });
  expect(reopened.verdict?.source.files[0]).toMatchObject({ path: 'parts.json' });
  await writeFile(join(root, 'rig', 'parts', 'front.png'), Buffer.from('changed'));
  await expect(assertPartsUnchanged(pkg)).rejects.toThrow('PARTS_VIEW_SOURCE_CHANGED');
  expect(await readVerdict(await loadPartsView(root))).toEqual({ verdict: null, stale: 'files' });
  expect(await readFile(pkg.verdictPath, 'utf8')).toBe(before);
});

test('#348 atlas bar: atlas mode on the public example shows every region named in the atlas file, with its box', async () => {
  const pkg = await loadPartsView('examples/demo');
  const model = JSON.parse(await readFile('examples/demo/skeleton.model.json', 'utf8')) as { pages: { name: string; regions: { name: string; x: number; y: number; width: number; height: number }[] }[] };
  expect(pkg.mode).toBe('atlas');
  expect(pkg.items.map(i => [i.page, i.name, i.x, i.y, i.w, i.h])).toEqual(model.pages.flatMap(p => p.regions.map(r => [p.name, r.name, r.x, r.y, r.width, r.height])));
  expect(pkg.pages.map(p => p.name)).toEqual(model.pages.map(p => p.name));
  expect(pkg.verdictPath.endsWith('examples/demo/parts-review.json')).toBe(true);
});

test('#348: the server serves saved /4 verdicts and refuses standalone writes', async () => {
  const root = await planted(), pkg = await loadPartsView(root), capability = 'c'.repeat(64);
  const saved = await seedPartsVerdictFixture(pkg, await partsIssueSubmission(pkg));
  const before = await readFile(pkg.verdictPath);
  const server = await startPartsServer(pkg, { port: 0, capability });
  try {
    const origin = `http://127.0.0.1:${server.port}`;
    const view = await (await fetch(origin + '/api/parts')).json() as { mode: string; items: unknown[]; flags: unknown[]; verdict: unknown };
    expect([view.mode, view.items.length, view.flags.length]).toEqual(['parts', 3, 3]);
    expect(view.verdict).toEqual(saved);
    const session = await fetch(origin + '/api/session');
    expect(await session.json()).toEqual({subject: 'parts', issues: saved.issues});
    expect((await fetch(origin + '/api/parts/image/2')).headers.get('content-type')).toContain('image/png');
    expect((await fetch(origin + '/api/parts/image/9')).status).toBe(404);
    expect((await fetch(origin + '/')).status).toBe(200);
    expect((await fetch(origin + '/main.js')).status).toBe(200);
    const body = JSON.stringify({ status: 'approved', issues: [] });
    expect((await fetch(origin + '/api/parts/verdict', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body })).status).toBe(403);
    const removed = await fetch(origin + '/api/parts/verdict', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, 'X-Review-Capability': capability }, body });
    expect(removed.status).toBe(404);
    expect(await removed.json()).toEqual({error: 'Not found'});
    expect(await readFile(pkg.verdictPath)).toEqual(before);
  } finally { server.stop(true); }
});

test('#348 P1: a part image or a discovered producer file that symlinks outside the package is refused by name, never hashed or served', async () => {
  const root = await planted(), outside = await mkdtemp(join(tmpdir(), 'parts-outside-'));
  roots.push(outside);
  await writeFile(join(outside, 'secret.png'), 'not part of the package');
  // Control: the package as written loads.
  expect((await loadPartsView(root)).items.length).toBe(3);
  await unlink(join(root, 'rig', 'parts', 'front.png'));
  await symlink(join(outside, 'secret.png'), join(root, 'rig', 'parts', 'front.png'));
  await expect(loadPartsView(root)).rejects.toThrow('PARTS_IMAGE_OUTSIDE');
  // The same for a discovered check.json; a link that stays inside the package is fine.
  const second = await planted();
  await unlink(join(second, 'check', 'check.json'));
  await symlink(join(outside, 'secret.png'), join(second, 'check', 'check.json'));
  await expect(loadPartsView(second)).rejects.toThrow('PARTS_FLAGS_OUTSIDE');
  const third = await planted();
  await unlink(join(third, 'rig', 'parts', 'front.png'));
  await writeFile(join(third, 'rig', 'front-real.png'), 'a file inside the package');
  await symlink(join(third, 'rig', 'front-real.png'), join(third, 'rig', 'parts', 'front.png'));
  const inside = await loadPartsView(third);
  expect(inside.imagePaths[2]).toBe(join(await realpath(third), 'rig', 'front-real.png'));
});

test('#348 P1: a saved sign-off is not restored when only the producer flags changed, and the page is told why', async () => {
  const root = await planted();
  await seedPartsVerdictFixture(await loadPartsView(root), { status: 'approved', issues: [] });
  const same = await loadPartsView(root);
  expect(await readVerdict(same)).toMatchObject({ stale: null, verdict: { status: 'approved' } });
  // Only check.json changes: the part files, and so source.sha256 (what create gates on), are the same.
  await writeFile(join(root, 'check', 'check.json'), JSON.stringify({ seam_pairs: [{ parts: ['front', 'back_defect'], px_over_40: 9, px_over_80: 2 }] }) + '\n');
  const changed = await loadPartsView(root);
  expect(verdictSource(changed).sha256).toBe(verdictSource(same).sha256);
  const read = await readVerdict(changed);
  expect(read).toEqual({ verdict: null, stale: 'flags' });
  expect(partsViewJson(changed, read)).toMatchObject({ verdict: null, verdictStale: 'flags' });
  // A part file change reads as other files.
  await writeFile(join(root, 'rig', 'parts', 'front.png'), Buffer.from('changed'));
  expect((await readVerdict(await loadPartsView(root))).stale).toBe('files');
});

registerPartsAcquisition(roots, planted);

test('#623: standalone loadPartsView defaults painting containment to parts root, while explicit paintingRoot contains painting inside snapshot root and keeps size and Difference checks unchanged', async () => {
  const root = await planted(), ext = await mkdtemp(join(tmpdir(), 'parts-painting-ext-'));
  roots.push(ext);
  const realRoot = await realpath(root);
  const paintingCanvas = createCanvas(64, 64), pCtx = paintingCanvas.getContext('2d');
  pCtx.fillStyle = '#204060'; pCtx.fillRect(0, 0, 64, 64);
  const paintingBytes = paintingCanvas.toBuffer('image/png');
  const paintingHash = new Bun.CryptoHasher('sha256').update(paintingBytes).digest('hex');
  const paintingPath = join(realRoot, 'painting.png');
  await writeFile(paintingPath, paintingBytes);

  // Standalone defaults to parts root (<root>/rig), refusing a sibling painting outside <root>/rig.
  await expect(loadPartsView(realRoot, { painting: paintingPath })).rejects.toThrow('PARTS_PAINTING_OUTSIDE: painting resolves outside rig/');

  // Explicit paintingRoot accepts the painting inside realRoot while outside <root>/rig, and hashes it into pkg.files.
  const pkg = await loadPartsView(realRoot, { painting: paintingPath, paintingRoot: realRoot });
  const expectedPainting = { abs: paintingPath, bytes: paintingBytes.length, sha256: paintingHash, width: 64, height: 64 };
  expect(pkg.painting).toEqual(expectedPainting);
  expect(pkg.files).toContainEqual({ abs: paintingPath, bytes: paintingBytes.length, sha256: paintingHash });

  // Difference-unavailable stays unchanged when painting_in_rig is absent.
  expect(pkg.paintingInRig).toBeUndefined();
  const view = partsViewJson(pkg, { verdict: null, stale: null });
  expect(view.painting).toEqual({ sha256: paintingHash, width: 64, height: 64 });
  expect(view.differenceAvailable).toBe(false);
  const baseIssue = candidate(pkg);
  const overlayIssue = await preparePartsComment(pkg, {
    ...baseIssue,
    rigRegion: { x: 2, y: 11, width: 8, height: 9 },
    imageRegion: null,
    view: { ...baseIssue.view, mode: 'assembled', comparison: { mode: 'overlay', opacity: 0.5 } },
  });
  expect(overlayIssue.view.comparison).toEqual({ mode: 'overlay', opacity: 0.5 });
  await expect(preparePartsComment(pkg, {
    ...baseIssue,
    rigRegion: { x: 2, y: 11, width: 8, height: 9 },
    imageRegion: null,
    view: { ...baseIssue.view, mode: 'assembled', comparison: { mode: 'difference', opacity: 0.5, threshold: 8 } },
  })).rejects.toThrow('PARTS_DIFFERENCE_UNAVAILABLE');

  // Escape outside paintingRoot (direct or symlink) is still refused by insideRoot.
  const outsidePainting = join(await realpath(ext), 'outside.png');
  await writeFile(outsidePainting, paintingBytes);
  await expect(loadPartsView(realRoot, { painting: outsidePainting, paintingRoot: realRoot })).rejects.toThrow('PARTS_PAINTING_OUTSIDE:');
  const linkPainting = join(realRoot, 'escape-painting.png');
  await symlink(outsidePainting, linkPainting);
  await expect(loadPartsView(realRoot, { painting: linkPainting, paintingRoot: realRoot })).rejects.toThrow('PARTS_PAINTING_OUTSIDE:');

  // assertOriginalPaintingSize remains enforced under paintingRoot.
  const wrongSizePath = join(realRoot, 'wrong-size.png');
  await writeFile(wrongSizePath, createCanvas(32, 32).toBuffer('image/png'));
  await expect(loadPartsView(realRoot, { painting: wrongSizePath, paintingRoot: realRoot })).rejects.toThrow('PARTS_PAINTING_SIZE:');
});

test('#626: loadPartsView with nested rig.json containing mixed inline and generator meshes preserves original painting, source hashes, inline mesh overlay, and Difference boundary', async () => {
  const root = await planted();
  const realRoot = await realpath(root);
  const { mkdir } = await import('node:fs/promises');
  await mkdir(join(realRoot, 'rig/images'), { recursive: true });
  await writeFile(join(realRoot, 'rig/images/back_defect.png'), await readFile(join(realRoot, 'rig/parts/back_defect.png')));
  const rigDoc = {
    images: 'images',
    skins: {
      default: {
        back_defect: {
          back_defect: {
            type: 'mesh',
            image: 'back_defect.png',
            width: BACK_DEFECT.w,
            height: BACK_DEFECT.h,
            uvs: [0, 0, 1, 0, 1, 1, 0, 1],
            triangles: [0, 1, 2, 0, 2, 3],
          },
        },
        front: {
          front: {
            type: 'mesh',
            image: 'front.png',
            width: FRONT.w,
            height: FRONT.h,
            generator: { kind: 'grid', cols: 13, rows: 16, depth: { image: 'front_depth.png', near: 'white', zScale: 120 } },
          },
        },
      },
    },
  };
  await writeFile(join(realRoot, 'rig/rig.json'), JSON.stringify(rigDoc, null, 2) + '\n');

  const paintingCanvas = createCanvas(64, 64), pCtx = paintingCanvas.getContext('2d');
  pCtx.fillStyle = '#204060'; pCtx.fillRect(0, 0, 64, 64);
  const paintingBytes = paintingCanvas.toBuffer('image/png');
  const paintingHash = new Bun.CryptoHasher('sha256').update(paintingBytes).digest('hex');
  const paintingPath = join(realRoot, 'painting.png');
  await writeFile(paintingPath, paintingBytes);

  const pkg = await loadPartsView(realRoot, {
    rig: join(realRoot, 'rig/rig.json'),
    meshReport: join(realRoot, 'rig/mesh_report.json'),
    painting: paintingPath,
    paintingRoot: realRoot,
  });

  const expectedPainting = { abs: paintingPath, bytes: paintingBytes.length, sha256: paintingHash, width: 64, height: 64 };
  expect(pkg.painting).toEqual(expectedPainting);
  expect(pkg.paintingInRig).toBeUndefined();
  expect(pkg.items.map(i => ({ name: i.name, hasMesh: Boolean(i.mesh), meshUnavailable: i.meshUnavailable }))).toEqual([
    { name: 'back_defect', hasMesh: true, meshUnavailable: undefined },
    { name: 'back_control', hasMesh: false, meshUnavailable: undefined },
    { name: 'front', hasMesh: false, meshUnavailable: 'PARTS_MESH_GENERATED' },
  ]);
  const view = partsViewJson(pkg, { verdict: null, stale: null });
  expect(view.painting).toEqual({ sha256: paintingHash, width: 64, height: 64 });
  expect(view.differenceAvailable).toBe(false);
  expect(view.items.find(i => i.name === 'front')?.meshUnavailable).toBe('PARTS_MESH_GENERATED');
  await expect(partsDifference(pkg, 2, 0, false)).rejects.toThrow('PARTS_DIFFERENCE_UNAVAILABLE');
});
