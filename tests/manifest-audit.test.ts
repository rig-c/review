import {expect, test} from 'bun:test';
import {createHash} from 'node:crypto';
import * as fs from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {loadReview, parseManifest, parsePreviousBuild} from '../src/manifest.ts';
import {installSceneFixture} from './helpers/scene-inspection-fixture.ts';

const manifest = {schema: 'rig-review/1', id: 'audit', title: 'Audit', revision: 'v1'};

test('manifest limits reject overflow and inherited rows while retaining own constructor IDs', () => {
  const reference = {id: 'constructor', label: 'Audit', path: 'reference.png', type: 'image'};
  const checkpoint = {id: 'start', title: 'Start', reference: reference.id};
  const parse = (time: number, references: unknown[]) =>
    parseManifest({...manifest, checkpoints: [{...checkpoint, time}], references});
  expect(parse(0, [reference]).checkpoints[0]?.reference).toBe('constructor');
  expect(() => parse(JSON.parse('1e400'), [reference])).toThrow('checkpoints[0].time');
  const inherited = new Array<unknown>(1);
  Object.setPrototypeOf(inherited, [reference]);
  expect(() => parse(0, inherited)).toThrow('references[0]');
});

test('previous-build clip aliases preserve literal prototype-named own keys', () => {
  const sha256 = 'a'.repeat(64);
  const parsed = parsePreviousBuild({
    schema: 'rig-review-previous-build/1', label: 'Prior', currentLabel: 'Current',
    model: {path: 'prior.model.json', sha256}, atlas: {path: 'prior.atlas', sha256},
    pages: [{path: 'prior.png', sha256}], clipMap: {['__proto__']: 'idle', constructor: 'turn'},
  });
  expect(Object.entries(parsed.clipMap)).toEqual([['__proto__', 'idle'], ['constructor', 'turn']]);
  expect(Object.getPrototypeOf(parsed.clipMap)).toBe(Object.prototype);
});

const pose = {
  schema: 'rig-review-pose/1', coordinateSystem: 'image-pixels-y-down', width: 8, height: 8,
  joints: [{id: 'root', x: 0, y: 0}],
};

const raceCases = [
  ['standalone', 'review.json', 'Asset review.json changed while hashing; retry with stable package inputs'],
  ['standalone', 'pose.json', 'Asset pose.json changed while hashing; retry with stable package inputs'],
  ['candidate', 'review.json', 'JOB_SOURCE_MISMATCH'],
  ['previous', 'review.json', 'JOB_PREVIOUS_BUILD_INVALID: manifest changed during load'],
] as const;

for (const [mode, source, refusal] of raceCases) {
  test(mode + ' admission refuses a replaced ' + source + ' between decoding and hashing', async () => {
    const root = await fs.mkdtemp(join(tmpdir(), 'manifest-audit-'));
    try {
      const canonicalRoot = await fs.realpath(root);
      const target = join(canonicalRoot, source);
      const input = {...manifest, references: [{id: 'pose', label: 'Audit', path: 'pose.json', type: 'pose'}],
        ...(mode !== 'standalone' ? {model: 'audit.model.json'} : {}),
        ...(mode === 'candidate' ? {direction: 'take.json'} : {})};
      const seal = async (path: string, value: unknown) => {
        const bytes = JSON.stringify(value);
        await fs.writeFile(join(root, path), bytes);
        return {path, sha256: createHash('sha256').update(bytes).digest('hex')};
      };
      const model = mode !== 'standalone' ? await seal('audit.model.json',
        {spec: 'rigc-compiled/3', pages: [], animations: [{name: 'idle', duration: 1}]}) : undefined;
      if (mode === 'previous') await fs.writeFile(join(root, 'audit.atlas'), 'audit');
      const identity = {setSha256: 'a'.repeat(64), askId: 'framing', optionId: 'wide'};
      const take = mode === 'candidate' ? await seal('take.json',
        {schema: 'rig-create/candidate-take@1', clip: 'idle', model, sceneReport: null, duration: 1, loop: true}) : undefined;
      const selector = mode === 'candidate' ? {kind: 'candidate' as const, ...identity, receipt: await seal('receipt.json',
        {schema: 'rig-create/candidate-preview@1', ...identity, camera: 'unkeyed', model, take, sceneReport: null})} : undefined;
      const entry = join(canonicalRoot, 'review.json');
      const replacement = source === 'review.json' ? {...input, revision: 'v2'} : {...pose, width: '8'};
      await seal('review.json', input);
      await fs.writeFile(join(root, 'pose.json'), JSON.stringify(pose));
      const previousOpen = mode === 'previous' ? {side: 'previous' as const, atlas: 'audit.atlas'} : undefined;
      const options = {handoff: false as const, selector, previousOpen: previousOpen && {...previousOpen, capture: () => {}}};
      const stable = await loadReview(entry, options);
      expect(stable.reviewedSource.packageRevision).toBe('v1');
      expect(stable.referenceHashes?.pose).toBe(createHash('sha256').update(JSON.stringify(pose)).digest('hex'));
      // Isolate the mock inside a fixture process so it cannot affect the full test suite.
      const script = `
        import {mock} from 'bun:test';
        import * as fs from 'node:fs/promises';
        const original = {...fs};
        const target = ${JSON.stringify(target)};
        let swapped = false;
        mock.module('node:fs/promises', () => ({
          ...original,
          readFile: async (file, ...args) => {
            const bytes = await original.readFile(file, ...args);
            if (!swapped && file === target) {
              await original.writeFile(target, ${JSON.stringify(JSON.stringify(replacement))});
              swapped = true;
            }
            return bytes;
          },
        }));
        const {loadReview} = await import(${JSON.stringify(new URL('../src/manifest.ts', import.meta.url).href)});
        const selector = ${JSON.stringify(selector ?? null)};
        const previous = ${JSON.stringify(previousOpen ?? null)};
        let captured = false;
        const options = {handoff: false, selector: selector ?? undefined,
          previousOpen: previous && {...previous, capture: () => { captured = true; }}};
        const outcome = await loadReview(${JSON.stringify(entry)}, options).catch(error => error);
        console.log(JSON.stringify({swapped, captured, refusal: outcome instanceof Error ? outcome.message : null}));
      `;
      const child = Bun.spawnSync([process.execPath, '-e', script], {stdout: 'pipe', stderr: 'pipe', timeout: 3000});
      expect({exit: child.exitCode, stderr: child.stderr.toString()}).toEqual({exit: 0, stderr: ''});
      expect(JSON.parse(child.stdout.toString())).toEqual({swapped: true, captured: false,
        refusal: mode === 'previous' ? refusal + ' path=' + JSON.stringify(entry) : refusal});
    } finally {
      await fs.rm(root, {recursive: true, force: true});
    }
  });
}

test('scene admission uses the same model bytes as the package hash', async () => {
  const root = await fs.mkdtemp(join(tmpdir(), 'manifest-scene-audit-'));
  try {
    const canonicalRoot = await fs.realpath(root);
    await fs.cp(new URL('./fixtures/viewport-387/package', import.meta.url), canonicalRoot, {recursive: true});
    const {scene, direction, model} = await installSceneFixture(canonicalRoot);
    const entry = join(canonicalRoot, 'review.json');
    const target = join(canonicalRoot, scene.rig.model.path);
    const previousModel = await fs.readFile(target, 'utf8');
    const currentModel = JSON.stringify({...model, stage: {...model.stage, width: 96}});
    const hash = (bytes: string) => createHash('sha256').update(bytes).digest('hex');
    scene.rig.model.sha256 = hash(currentModel);
    direction.rig.model.sha256 = hash(currentModel);
    const sceneBytes = JSON.stringify(scene);
    direction.scene.sha256 = hash(sceneBytes);
    await fs.writeFile(target, currentModel);
    await fs.writeFile(join(canonicalRoot, 'scene.json'), sceneBytes);
    await fs.writeFile(join(canonicalRoot, 'direction.json'), JSON.stringify(direction));
    await expect(loadReview(entry, {handoff: false})).rejects.toThrow('SCENE_MODEL_MISMATCH');

    const script = `
      import {mock} from 'bun:test';
      import * as fs from 'node:fs/promises';
      const original = {...fs};
      let modelReads = 0;
      mock.module('node:fs/promises', () => ({...original, readFile: async (file, ...args) => {
        if (file === ${JSON.stringify(target)} && ++modelReads === 2)
          return Buffer.from(${JSON.stringify(previousModel)});
        return original.readFile(file, ...args);
      }}));
      const {loadReview} = await import(${JSON.stringify(new URL('../src/manifest.ts', import.meta.url).href)});
      const result = await loadReview(${JSON.stringify(entry)}, {handoff: false}).catch(error => error);
      console.log(JSON.stringify({modelReads, refusal: result instanceof Error ? result.message : null}));
    `;
    const child = Bun.spawnSync([process.execPath, '-e', script], {stdout: 'pipe', stderr: 'pipe', timeout: 3000});
    expect({exit: child.exitCode, stderr: child.stderr.toString()}).toEqual({exit: 0, stderr: ''});
    expect(JSON.parse(child.stdout.toString())).toEqual({modelReads: 1, refusal: 'SCENE_MODEL_MISMATCH: scene.frame'});
  } finally {
    await fs.rm(root, {recursive: true, force: true});
  }
});
