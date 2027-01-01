import {expect, test} from 'bun:test';
import {mkdtemp, readFile, rm, symlink, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {loadOpenReview} from '../src/open.ts';
import {freshSession, sessionFile} from '../src/session.ts';
import {main, parseForegroundTargets, parseOpenTargets} from '../src/cli.ts';
import {
  APPLIED_DELTA_SCHEMA, APPLIED_PATCH_SCHEMA, APPLIED_REGIONS_SCHEMA,
  appliedCheckRefusal, appliedSummary, checkSummary, parseAppliedContext,
} from '../src/applied-context.ts';
import {CONFIG_PATCH_SCHEMA} from '../src/config-patch.ts';
import {MESH_EDIT_BASIS, MESH_EDIT_SCHEMA} from '../src/mesh-edit.ts';

test('open consumes a leading option and its literal --help value before scanning for help', async () => {
  await expect(main(['open', '--animation', '--help', 'out', '--unknown'])).rejects.toThrow('OPEN_OPTION_INVALID --unknown');
  expect(parseOpenTargets(['--animation', '--help', 'out'])).toEqual([{input: 'out', animation: '--help'}]);
});

test('strip treats --help in the animation value as data', async () => {
  await expect(main(['strip', 'out', '--animation', '--help', '--json'])).rejects.toThrow('explicit --reference');
});

test('interview-only open refuses an indexed animation just as it refuses a common one', () => {
  const args = ['root', '--project', 'root'];
  expect(() => parseOpenTargets([...args, '--animation', 'walk'])).toThrow('OPEN_OPTION_INVALID --project');
  expect(() => parseOpenTargets([...args, '--animation-for', '1', 'walk'])).toThrow('OPEN_OPTION_INVALID --project');
});

test('control measures the command limit in UTF-8 bytes before parsing', async () => {
  const json = JSON.stringify({type: 'theme', value: 'light'});
  const atLimit = json.padEnd(8192);
  await expect(main(['control', 'out', '--command', atLimit, '--bad', 'x'])).rejects.toThrow('Unknown control option');
  const over = JSON.stringify({type: 'theme', value: '한'.repeat(2800)});
  expect(over.length).toBeLessThan(8192);
  await expect(main(['control', 'out', '--command', over])).rejects.toThrow('--command: JSON exceeds 8 KiB');
});

for (const args of [['check', 'out'], ['check', 'compare', 'a', 'b'], ['parts', 'out']]) {
  test(args.join(' ') + ' does not convert a blank port to the free-port sentinel', async () => {
    await expect(main([...args, '--port', '  ', '--bad', 'x'])).rejects.toThrow('--port: expected integer');
    await expect(main([...args, '--port', '0', '--bad', 'x'])).rejects.toThrow('Unknown');
  });
}

test('foreground port and control revision retain their numeric boundaries', async () => {
  for (const n of ['NaN', 'Infinity', '-1', '9007199254740992']) {
    expect(() => parseForegroundTargets(['a', 'b', '--port', n])).toThrow('OPEN_OPTION_INVALID --port');
    await expect(main(['control', 'out', '--expected-revision', n])).rejects.toThrow('--expected-revision');
  }
  expect(parseForegroundTargets(['a', 'b', '--port', '65535'])?.port).toBe(65535);
});

const hash = 'f'.repeat(64);
const base = {
  buildId: hash, configHash: hash, modelHash: hash, line: null,
  producer: {package: '@rig-c/parts', version: '2'}, compiler: {package: '@rig-c/core', version: '3'},
};
const regions = {...base, schema: APPLIED_REGIONS_SCHEMA, part: 'panel', regions: [], entrySha256: hash};
const delta = {
  ...base, schema: APPLIED_DELTA_SCHEMA, part: 'panel', deltaSha256: hash, op: 'remesh', files: null,
  delta: {schema: MESH_EDIT_SCHEMA, basis: MESH_EDIT_BASIS, slot: 'panel', source: {hash}, ops: [{op: 'move', v: 1, from: [0, 1], to: [2, 3]}]},
};
const patch = {
  ...base, schema: APPLIED_PATCH_SCHEMA, patchSha256: hash, check: null, diff: null,
  patch: {schema: CONFIG_PATCH_SCHEMA, config_sha256: hash, producer: {name: 'parts', version: '2'},
    op: {cmd: 'rig', args: []}, ops: [{op: 'remove', path: '/assemble/cuts/0'}]},
};

test('producer verdict, gate and bar status must come from the check document itself', () => {
  const doc: unknown = Object.assign(Object.create({PASS: true, gate_spine_html_green: true}), {
    MESH: Object.create({status: 'PASS'}), QUALITY: {status: 'FAIL'},
  });
  const summary = checkSummary(doc, 0, [], null);
  expect(summary).toMatchObject({pass: null, gate: null});
  expect(summary.bars).toEqual({QUALITY: 'FAIL'});
});

test('mesh submission cannot take a successful check from the prototype', () => {
  const check: unknown = Object.create({pass: true, exitCode: 0});
  expect(appliedCheckRefusal({...regions, check})).toStartWith('EDIT_SUBMIT_UNCHECKED');
  expect(appliedCheckRefusal(regions)).toBeNull();
});

test('inherited optional evidence cannot appear in an applied summary', () => {
  const record: unknown = Object.assign(Object.create({bust: {}}), regions);
  expect(appliedSummary(record)).toBeNull();
  expect(appliedSummary(regions)).toStartWith('regions on panel');
});

test('a comma in one recomposite key cannot stand for two measurement fields', () => {
  const after = {'error_px,hole_count': 1, mean_abs: 0, uncovered_error_px: 0, within_share: 1};
  const assembled = {wallMs: 0, partsChanged: [], seamPairs: [], recomposite: {before: null, after}};
  expect(() => parseAppliedContext({...patch, op: 'build', assembled})).toThrow('recomposite.after');
});

test('document diffs follow producer order even when a document is absent', () => {
  const images = {changed: 0, unchanged: 0, names: []};
  const documents = ['rig.json', 'sets.json'].map(file => ({file, count: 1, paths: ['']}));
  expect(() => parseAppliedContext({...regions, files: {documents, images}})).not.toThrow();
  expect(() => parseAppliedContext({...regions, files: {documents: documents.reverse(), images}})).toThrow('documents[1].file');
});

test('a sparse diff cannot claim a recorded path', () => {
  const paths = new Array<string>(1);
  expect(() => parseAppliedContext({...patch, diff: {count: 1, paths}})).toThrow('applied.diff');
  expect(() => parseAppliedContext({...patch, diff: {count: 1, paths: ['']}})).not.toThrow();
});

test('a delta must own its source hash', () => {
  const source: unknown = Object.create({hash});
  expect(() => parseAppliedContext({...delta, delta: {...delta.delta, source}})).toThrow('applied.delta');
  expect(() => parseAppliedContext(delta)).not.toThrow();
});

for (const [label, entries] of [['hole', new Array<unknown>(1)], ['null', [null]], ['nonfinite', [{x: Infinity}]]] as const) {
  test('region lists reject a ' + label + ' entry', () => {
    expect(() => parseAppliedContext({...regions, regions: entries})).toThrow('applied.regions');
  });
  test('delta lists reject a ' + label + ' entry', () => {
    expect(() => parseAppliedContext({...delta, delta: {...delta.delta, ops: entries}})).toThrow('applied.delta');
  });
}

test('legacy empty regions, null records and own bar names survive, extra fields and invalid counts refuse', () => {
  const bars = {['__proto__']: 'PASS', constructor: 'FAIL'};
  const check = {...checkSummary({PASS: true}, 0, [], null), bars};
  for (const record of [null, regions, patch, {...regions, check}]) expect(() => parseAppliedContext(record)).not.toThrow();
  for (const key of Object.keys(bars)) expect(() => parseAppliedContext({...regions, [key]: 1})).toThrow('expected exactly');
  for (const count of [-1, NaN, Infinity, 2 ** 53]) {
    expect(() => parseAppliedContext({...patch, diff: {count, paths: []}})).toThrow('applied.diff');
  }
});

test('a patch cannot count a missing operation', () => {
  const ops = new Array<unknown>(1);
  expect(() => parseAppliedContext({...patch, patch: {...patch.patch, ops}})).toThrow('applied.patch');
});

test('correction lookup refuses a linked current session before falling back to sent comments', async () => {
  const stateDir = await mkdtemp(join(tmpdir(), 'review-correction-'));
  try {
    const input = 'examples/demo/review.json';
    const pkg = await loadOpenReview({input}, {stateDir});
    const file = sessionFile(pkg, stateDir);
    const other = join(stateDir, 'elsewhere.json');
    const bytes = JSON.stringify(freshSession(pkg));
    const lookup = () => main(['feedback', input, '--correction', 'missing'], {stateDir});
    await expect(lookup()).rejects.toThrow('CORRECTION_ITEM_INVALID');
    await writeFile(other, bytes);
    await symlink(other, file);
    await expect(lookup()).rejects.toThrow(/ELOOP|EMLINK|symlink/i);
    expect(await readFile(other, 'utf8')).toBe(bytes);
  } finally {
    await rm(stateDir, {recursive: true, force: true});
  }
});

test('required applied fields must survive JSON serialization', () => {
  const hidden = Object.defineProperty({...regions}, 'part', {enumerable: false});
  expect(() => parseAppliedContext(hidden)).toThrow('expected exactly');
});
