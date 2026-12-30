import {afterEach} from 'bun:test';
import {cp, mkdir, readFile, unlink, writeFile} from 'node:fs/promises';
import {dirname, join} from 'node:path';
import * as api from '../../src/job-api.ts';
import {jobFixture, syntheticJobParts} from './job-api-fixture.ts';
import {useTemporaryReviewState} from './temporary-review-state.ts';

export function useCurrentFixtures() {
  useTemporaryReviewState();

  const fixtures: Awaited<ReturnType<typeof jobFixture>>[] = [];
  afterEach(async () => {
    for (const f of fixtures.splice(0)) await f.close();
  });

  async function createCurrentFixture() {
    const f = await jobFixture();
    fixtures.push(f);
    const projectText = '{"schema":"rig-create/project@0","interview":{}}\n';
    await writeFile(join(f.root, 'project.json'), projectText);
    f.setRecordPath('project.json');
    const recordHash = api.jobHash(projectText);
    return {f, recordHash};
  }
  return createCurrentFixture;
}

export const createFixtureDir = 'tests/fixtures/create-example-current';
export const createDirectionSha = '590bcbcba19148cd0bb90fe66a8a7c9d3a3017e76fd4d8f1075499d5e1133259';
export const createModelSha = '69c07b3493f2eff0cba41870b39ed147214590fb4c69740cda55c33c8febfb5c';
export const createAtlasSha = '528f05d78f47751321efa1281fdc74dc9f8248891561ac8be196d918b66cdd3e';
export const createPngSha = '3cbaab9dc4c5dac0dcd5163221070ef7d17e52a905a0bc977bbddf32b3dec776';

/** Synthetic direction@1 for numbered `post` controls and `@1-refused-on-current` checks only; never used as a `current` fixture. */
export function numberedDirectionV1Document(modelSha: string) {
  return {
    schema: 'rig-create/direction@1',
    rig: {version: 1, model: {path: 'skeleton.model.json', sha256: modelSha}},
    take: {duration: 1, loop: true},
    camera: {space: 'rig-world-y-up', keys: [{time: 0, easing: 'hold', box: {x: 0, y: 0, width: 80, height: 64}}]},
    timing: {keys: [{time: 0, source_time: 0, easing: 'linear'}, {time: 1, source_time: 1, easing: 'linear'}]},
  };
}

export async function preparePartsOnlyPackage(f: Awaited<ReturnType<typeof jobFixture>>) {
  const parts = await syntheticJobParts(f);
  await unlink(join(f.root, 'out/skeleton.model.json'));
  const manifestPath = join(f.root, 'out/review.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  delete manifest.model;
  manifest.animations = [];
  manifest.checkpoints = [];
  await writeFile(manifestPath, JSON.stringify(manifest));
  return parts;
}

export async function prepareDirectionPackage(f: Awaited<ReturnType<typeof jobFixture>>, directionRelPath = 'direction.json') {
  const pkgRoot = join(f.root, 'out');
  for (const name of ['skeleton.model.json', 'skeleton.atlas', 'skeleton.png']) {
    await cp(join(createFixtureDir, name), join(pkgRoot, name));
  }
  const fullDirection = join(pkgRoot, directionRelPath);
  await mkdir(dirname(fullDirection), {recursive: true});
  await cp(join(createFixtureDir, 'direction.json'), fullDirection);
  const manifestPath = join(pkgRoot, 'review.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  manifest.model = 'skeleton.model.json';
  manifest.direction = directionRelPath;
  manifest.references = [];
  manifest.authoring = [];
  manifest.animations = [{id: 'idle', label: 'Idle', duration: 4}];
  manifest.checkpoints = [];
  await writeFile(manifestPath, JSON.stringify(manifest));
}
