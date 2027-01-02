import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const targets = ['files', 'parts', 'package-snapshot', 'record'].map(name =>
  fileURLToPath(new URL('../../src/job-source-' + name + '.ts', import.meta.url)));
const readTargets = () => targets.map(path => readFileSync(path, 'utf8'));
const digest = (texts: string[]) => createHash('sha256').update(JSON.stringify(texts)).digest('hex');
export const aggregateDigest = () => digest(readTargets());

// Transform only the disposable child's module loads. Hash all inputs in the same order in both processes.
export function installAggregateProbe(mode: 'record' | 'referenced' | 'retained', variant: 'guarded' | 'bypass') {
  const original = readTargets();
  const patched = [...original];
  const limit = 128 * 1024;
  function replace(index: number, needle: string, replacement: string) {
    const text = patched[index]!;
    assert.equal(text.split(needle).length, 2, needle);
    patched[index] = text.replace(needle, replacement);
  }
  replace(0, 'const maxSourceBytes = 256 * 1024 * 1024;', `const maxSourceBytes = ${limit};`);
  assert.ok(patched[0]!.includes('const maxFileBytes = 64 * 1024 * 1024;'));
  assert.ok(patched[1]!.includes('width > Math.floor(maxFileBytes / 4 / height)'));
  if (mode === 'record') {
    replace(3, '  maxSourceFiles, type JobFileIdentity,', '  type JobFileIdentity,');
    patched[3] += '\nconst maxSourceFiles = 6;\n';
    assert.ok(patched[3]!.includes('inventory.files.length > maxSourceFiles'));
  }
  const predicates = ['total > maxSourceBytes', 'size > maxSourceBytes', 'retainedBytes > maxSourceBytes'];
  predicates.forEach((predicate, i) => {
    const bypass = variant === 'bypass' && (mode === 'record') === (i === 2);
    replace(i + 1, predicate, bypass ? 'false' : predicate);
    assert.equal(patched[i + 1]!.split(predicate).length, bypass ? 1 : 2);
  });
  const loaded = new Set<string>();
  Bun.plugin({name: 'aggregate-limit-child-only', setup(builder) {
    builder.onLoad({filter: /\/src\/job-source-(files|parts|package-snapshot|record)\.ts$/}, ({path}) => {
      assert.ok(targets.includes(path) && !loaded.has(path), path);
      loaded.add(path);
      return {contents: patched[targets.indexOf(path)]!, loader: 'ts'};
    });
  }});
  return () => {
    assert.deepEqual([...loaded].sort(), [...targets].sort(), 'AGGREGATE_TARGET_NOT_LOADED');
    const hashes = {originalSha256: digest(original), transformedSha256: digest(patched)};
    console.log(JSON.stringify({stage: 'target-loaded', mode, variant, sourcePaths: targets, ...hashes, loweredLimit: limit}));
    return {...hashes, loads: loaded.size};
  };
}
