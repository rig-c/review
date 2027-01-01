import { expect, test } from 'bun:test';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadPartsAtlas } from '../src/parts-view-load.ts';
import { loadReview } from '../src/manifest.ts';

test('atlas reload checks literal page names and finite rotation on the newly read model', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'parts-view-load-atlas-')));
  try {
    const model = (name: string) => JSON.stringify({ spec: 'rigc-compiled/3', pages: [{
      name, width: 1, height: 1, regions: [{ name: 'tile', x: 0, y: 0, width: 1, height: 1, degrees: 'overflow' }],
    }] }).replace('"overflow"', '1e400');
    await mkdir(join(root, 'model'));
    await writeFile(join(root, 'model/page.png'), 'page');
    await writeFile(join(root, 'page.png'), 'parent page');
    await mkdir(join(root, 'build'));
    await writeFile(join(root, 'build/skeleton.model.json'), model('../page.png'));
    await writeFile(join(root, 'model/source.json'), model('/page.png'));
    const pkg = await loadReview(root);
    await expect(loadPartsAtlas({ ...pkg, manifest: { ...pkg.manifest, model: 'model/source.json' } }))
      .rejects.toThrow('model.pages[].name');
    const atlas = await loadPartsAtlas(pkg);
    expect(atlas.items[0]?.degrees).toBe(0);
    expect(atlas.pagePaths).toEqual([join(root, 'page.png')]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
