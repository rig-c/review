import { expect, test } from 'bun:test';
import { cp, mkdtemp, mkdir, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { entryHtml } from '../src/build.ts';
import { expandViewportPair } from '../web/viewport-pair.ts';
import { rigWorkspaceMarkup } from '../src/rig-workspace-markup.ts';
import { frontRoute } from '../src/front.ts';
import { openReview } from '../src/open.ts';
import { decodeBookmark, encodeBookmark, parseBookmark, type InspectionBinding, type InspectionBookmark } from '../web/inspection-persistence.ts';
import { stageCommentMode } from '../src/stage-comment.ts';

export function registerCompareWorkspace(dirs: string[]) {
  test('Compare keeps eight canonical workspace regions in the shared entry composition, with missing and duplicate controls', async () => {
    const [entry, main, panes] = await Promise.all([
      entryHtml('compare'),
      readFile(new URL('../web/main.ts', import.meta.url), 'utf8'),
      readFile(new URL('../web/viewport-pair.ts', import.meta.url), 'utf8'),
    ]);
    expect(entry).not.toContain('id="package-title"');
    expect(entry).not.toContain('id="inspector-rig"');
    expect(entry).toContain('<div id="app" data-review-screen="compare"></div>');
    expect(main).toContain("const paired=screenRoot.dataset.reviewScreen==='compare';");
    expect(main).toContain('mountRigStagePanes(el,paired,()=>editSide)');
    const stagePanes = panes.slice(panes.indexOf('export function mountRigStagePanes('), panes.indexOf('export function bindRigStageViewport('));
    expect(stagePanes).toContain("mountViewportPair(el('stage-layout'),{ordered:paired})");
    const landmarks = {
      stageBars: 'id="chest-editor-bar"',
      stageHandles: 'id="idle-handles"',
      appliedRecords: 'id="applied-records"',
      setupBlockRow: 'aria-label="Setup blocks"',
      setupPanels: 'id="modeling-tools"',
      animateBlockRow: 'aria-label="Animate blocks"',
      transportStrips: 'id="reading-ticks"',
      animatePanels: 'id="motion-tools"',
    };
    const checkMarkup = (html: string) => {
      for (const [region, landmark] of Object.entries(landmarks)) {
        if (!html.includes(landmark)) throw new Error('WORKSPACE_REGION_MISSING: ' + region);
      }
      const ids = new Set<string>();
      for (const [, id] of html.matchAll(/\bid="([^"]+)"/g)) {
        if (ids.has(id!)) throw new Error('WORKSPACE_DUPLICATE_ID: ' + id);
        ids.add(id!);
      }
      if (html.includes('<!-- shared:')) throw new Error('WORKSPACE_PLACEHOLDER_UNEXPANDED');
    };
    const markup = expandViewportPair(rigWorkspaceMarkup);
    expect(() => checkMarkup(markup)).not.toThrow();
    for (const [region, landmark] of Object.entries(landmarks)) {
      expect(() => checkMarkup(markup.replace(landmark, ''))).toThrow('WORKSPACE_REGION_MISSING: ' + region);
    }
    expect(() => checkMarkup(markup + '<div id="selected-part"></div>')).toThrow('WORKSPACE_DUPLICATE_ID: selected-part');
    expect(() => checkMarkup(markup + '<!-- shared:setup-panels -->')).toThrow('WORKSPACE_PLACEHOLDER_UNEXPANDED');
  });

  test('compare bookmarks and stage comments carry setup, animate and compare modes and reject mismatched mode/inspector pairs', () => {
    const compareBinding: InspectionBinding = { mode: 'compare', sourceHash: 'a'.repeat(64), rigs: ['b'.repeat(64), 'c'.repeat(64)] };
    const singleBinding: InspectionBinding = { mode: 'single', sourceHash: 'a'.repeat(64), rigs: ['b'.repeat(64)] };
    const cam = (space: 'world' | 'image') => ({ space, center: { x: 0, y: 0 }, zoom: 1, viewport: { width: 100, height: 100 }, visible: { x: -50, y: -50, width: 100, height: 100 } });
    const baseView = {
      schema: 'rig-review-view/1' as const,
      cameraSync: true,
      activeCamera: 'a' as const,
      cameras: { rig: null, a: cam('world'), b: cam('world'), reference: cam('image') },
    };
    for (const [mode, inspector, side] of [['setup', 'rig', 'a'], ['animate', 'playback', 'b'], ['compare', 'view', 'a']] as const) {
      const bm: InspectionBookmark = {
        schema: 'rig-review-inspection/1',
        binding: compareBinding,
        animation: 'inspect',
        time: 0.5,
        theme: 'dark',
        layers: { images: true, meshes: false, bones: false },
        view: baseView,
        selection: { reference: 'd'.repeat(64), inspector, mode, side },
      };
      const parsed = decodeBookmark(encodeBookmark(bm), compareBinding)!;
      expect(parsed.selection.mode).toBe(mode);
      expect(parsed.selection.side).toBe(side);
      expect(stageCommentMode({ mode, viewport: 'a', bookmark: parsed })).toBe(mode);
    }
    // Legacy compare link without selection.mode or selection.side still parses cleanly.
    const legacyParsed = parseBookmark({
      schema: 'rig-review-inspection/1',
      binding: compareBinding,
      animation: 'inspect',
      time: 0.25,
      theme: 'system',
      layers: { images: true, meshes: false, bones: false },
      view: baseView,
      selection: { reference: 'd'.repeat(64), inspector: 'view' },
    }, compareBinding);
    expect(legacyParsed.selection.mode).toBeUndefined();
    expect(stageCommentMode({ mode: 'compare', viewport: 'a', bookmark: legacyParsed })).toBe('compare');
    // Mismatched mode and inspector in compare session is rejected.
    expect(() => stageCommentMode({ mode: 'setup', viewport: 'a', bookmark: legacyParsed })).toThrow('COMMENT_MODE_MISMATCH');
    // Single session rejects compare mode or side in bookmark.
    expect(() => parseBookmark(
      {
        schema: 'rig-review-inspection/1',
        binding: singleBinding,
        animation: 'inspect',
        time: 0,
        theme: 'dark',
        layers: { images: true, meshes: false, bones: false },
        view: { schema: 'rig-review-view/1', cameraSync: true, activeCamera: 'rig', cameras: { rig: cam('world'), a: null, b: null, reference: null } },
        selection: { inspector: 'rig', mode: 'compare' },
      },
      singleBinding,
    )).toThrow('Compare mode is unavailable without a second build');
  });

  test('managed front allowlists /api/compare/(a|b)/* and /compare-rebuild/(a|b)/:id/*, and Apply through the front rebuilds only the picked side', async () => {
    const id = 'a'.repeat(64), cid = 'b'.repeat(64);
    expect(frontRoute('compare', 'GET', '/api/compare/a/rebuild')).toMatchObject({ limit: 0, mutation: false });
    expect(frontRoute('compare', 'POST', '/api/compare/b/rebuild')).toMatchObject({ mutation: true, limit: 64 * 1024 });
    expect(frontRoute('compare', 'GET', `/api/compare/a/rebuild/${id}`)).toMatchObject({ limit: 0, mutation: false });
    expect(frontRoute('compare', 'GET', '/api/compare/b/rebuild/history')).toMatchObject({ limit: 0, mutation: false });
    expect(frontRoute('compare', 'POST', '/api/compare/a/rebuild/undo')).toMatchObject({ mutation: true });
    expect(frontRoute('compare', 'GET', `/compare-rebuild/a/${id}/skeleton.model.json`)).toMatchObject({ limit: 0, mutation: false });
    expect(frontRoute('compare', 'GET', `/compare-density-strip/b/${id}/${cid}/skeleton.model.json`)).toMatchObject({ limit: 0, mutation: false });
    expect(frontRoute('compare', 'POST', '/api/rebuild')).toBeNull();
    expect(frontRoute('compare', 'GET', '/api/compare/c/rebuild')).toBeNull();
    expect(frontRoute('single', 'GET', '/api/compare/a/rebuild')).toBeNull();

    const root = await realpath(await mkdtemp(join(tmpdir(), 'review-compare-rebuild-')));
    dirs.push(root);
    const bust = { name: 'bust', shape: 'circle' as const, cx: 414, cy: 342, r: 50, bone: 'probe', spacing: 13, band: 30 };
    const makeCfg = (r: number) => ({ key: 'k', meshes: { topwear: { contour: { tolerance: 2, margin: 2, spacing: 28, maxEdge: 45, stray: 300, bridges: true, regions: [{ ...bust, r }] }, r: 15, segments: [['probe', [416, 230], [416, 600]]] } } });
    const fakeParts = `const fs=require('fs'),path=require('path');const a=process.argv.slice(2);const f=n=>a[a.indexOf(n)+1];
if(a[0]==='--version'){console.log('1.42.0');process.exit(0);}
if(a[0]==='rig'){const out=f('--out'),src=path.join(f('--parts'),'rig');fs.mkdirSync(out,{recursive:true});for(const n of fs.readdirSync(src))fs.copyFileSync(path.join(src,n),path.join(out,n));console.log('rig-parts rig: wrote '+out);process.exit(0);}
const out=f('--out');fs.mkdirSync(out,{recursive:true});const mesh=fs.readFileSync(f('--mesh'),'utf8');
fs.writeFileSync(path.join(out,'rig.json'),JSON.stringify({mesh:JSON.parse(mesh)}));fs.writeFileSync(path.join(out,'motion.json'),'{}');
fs.writeFileSync(path.join(out,'remesh.json'),JSON.stringify({spec:'rig-parts-remesh/1',request:{part:f('--part'),page_edges:'free',pack_shape:'polygon'},target:{before:{vertices:10,triangles:8,hull:4},after:{vertices:12,triangles:10,hull:4}}}));
console.log('rig-parts remesh: wrote 3 file(s) under '+out);`;
    const fakeRigc = `const fs=require('fs'),path=require('path');const a=process.argv.slice(2);const f=n=>a[a.indexOf(n)+1];
if(a[0]==='--version'){console.log('2.64.1');process.exit(0);}
const out=f('--out');fs.mkdirSync(out,{recursive:true});const rig=JSON.parse(fs.readFileSync(f('--rig'),'utf8'));
fs.writeFileSync(path.join(out,'skeleton.model.json'),JSON.stringify({spec:'rigc-compiled/3',pages:[{name:'page.png'}],animations:[{name:'inspect',duration:2}],bones:[{name:'probe'}],slots:[],regions:rig.mesh.contour.regions}));
fs.writeFileSync(path.join(out,'page.png'),'rebuilt-png');console.log('rigc: wrote '+path.join(out,'skeleton.model.json'));`;

    await mkdir(join(root, 'node_modules/@rig-c/parts/bin'), { recursive: true });
    await mkdir(join(root, 'node_modules/rig-c/bin'), { recursive: true });
    await writeFile(join(root, 'node_modules/@rig-c/parts/package.json'), JSON.stringify({ name: '@rig-c/parts', version: '1.42.0', bin: { 'rig-parts': './bin/rig-parts.cjs' } }));
    await writeFile(join(root, 'node_modules/@rig-c/parts/bin/rig-parts.cjs'), fakeParts);
    await writeFile(join(root, 'node_modules/rig-c/package.json'), JSON.stringify({ name: 'rig-c', version: '2.64.1', bin: { rigc: './bin/rigc.cjs' } }));
    await writeFile(join(root, 'node_modules/rig-c/bin/rigc.cjs'), fakeRigc);

    for (const [side, r] of [['a', 50], ['b', 55]] as const) {
      const pkg = join(root, side);
      await cp(join(import.meta.dir, 'fixtures/strip-probe/build'), join(pkg, 'build'), { recursive: true });
      await mkdir(join(pkg, 'rig/out/rig'), { recursive: true });
      await mkdir(join(pkg, 'rig/out/parts'), { recursive: true });
      await writeFile(join(pkg, 'rig/config.json'), JSON.stringify(makeCfg(r), null, 1));
      await writeFile(join(pkg, 'rig/out/parts.json'), '{}');
      for (const n of ['rig.json', 'motion.json', 'mesh_report.json']) await writeFile(join(pkg, 'rig/out/rig', n), '{}');
      const modelPath = join(pkg, 'build/skeleton.model.json');
      const modelDoc = JSON.parse(await readFile(modelPath, 'utf8'));
      modelDoc.bones.push({ name: 'probe', parent: 'root', x: 0, y: 0 });
      modelDoc.spine = { sha256: (side === 'a' ? 'a' : 'b').repeat(64) };
      await writeFile(modelPath, JSON.stringify(modelDoc));
      await writeFile(join(pkg, 'motion.json'), JSON.stringify({ side }));
    }
    const refPath = join(root, 'ref.mp4');
    await writeFile(refPath, '0123456789');
    const treeHash = async (dir: string): Promise<string> => {
      const h = createHash('sha256');
      for (const name of (await readdir(dir, { recursive: true })).sort()) {
        const full = join(dir, name);
        try { h.update(name); h.update(await readFile(full)); } catch {}
      }
      return h.digest('hex');
    };
    const beforeA = await treeHash(join(root, 'a')), beforeB = await treeHash(join(root, 'b'));
    const stateDir = join(root, 'state');

    const opened = await openReview({ input: join(root, 'a'), compare: join(root, 'b'), reference: refPath, animation: 'inspect' }, { stateDir, direct: true });
    const frontOrigin = new URL(opened.url).origin;
    const base = frontOrigin + new URL(opened.url).pathname;
    const cap = new URL(opened.url).hash.slice(5);
    const headers = { Origin: frontOrigin, 'Content-Type': 'application/json', 'X-Review-Capability': cap };
    try {
      const landing = await fetch(opened.url);
      expect(landing.status).toBe(200);
      expect(await landing.text()).toBe(await entryHtml('compare'));

      const statusA = await (await fetch(base + 'api/compare/a/rebuild')).json();
      const statusB = await (await fetch(base + 'api/compare/b/rebuild')).json();
      expect(statusA.available).toBe(true);
      expect(statusB.available).toBe(true);

      // Apply on picked Build A through the managed front.
      const movedA = { ...bust, cx: 430 };
      const startA = await fetch(base + 'api/compare/a/rebuild', {
        method: 'POST',
        headers,
        body: JSON.stringify({ part: 'topwear', regions: [movedA], configHash: statusA.inputs.configHash }),
      });
      expect(startA.status).toBe(202);
      let jobA = await startA.json();
      for (let i = 0; jobA.status === 'running' && i < 200; i++) {
        await Bun.sleep(25);
        jobA = await (await fetch(`${base}api/compare/a/rebuild/${jobA.id}`)).json();
      }
      expect(jobA.status).toBe('built');
      expect(jobA.build.modelUrl).toBe(`/compare-rebuild/a/${jobA.id}/skeleton.model.json`);
      const modelResA = await fetch(base + jobA.build.modelUrl.slice(1));
      expect(modelResA.status).toBe(200);
      expect((await modelResA.json()).regions).toEqual([movedA]);

      // Build B's history is still empty and both input packages on disk are untouched.
      const histA = await (await fetch(base + 'api/compare/a/rebuild/history')).json();
      const histB = await (await fetch(base + 'api/compare/b/rebuild/history')).json();
      expect(histA.depth).toBe(1);
      expect(histB.depth).toBe(0);
      expect(await treeHash(join(root, 'a'))).toBe(beforeA);
      expect(await treeHash(join(root, 'b'))).toBe(beforeB);
    } finally {
      for (const name of await readdir(join(stateDir, 'open')).catch(() => [])) {
        if (!name.endsWith('.json')) continue;
        try {
          const rec = JSON.parse(await readFile(join(stateDir, 'open', name), 'utf8'));
          if (rec.pid) process.kill(rec.pid, 'SIGTERM');
        } catch {}
      }
    }
  }, 60000);
}
