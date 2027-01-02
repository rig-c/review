import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  HandoffError,
  checkHandoffFlags,
  parseHandoffDeclaration,
  resolveHandoff,
} from '../src/handoff.ts';
import { readRegularBytes } from '../src/handoff-paths.ts';
import { digest, partsDraftEditable, readProject } from '../src/interview-project.ts';
import { validateSet } from '../src/interview-project-rules.ts';

const ISO = '2024-05-01T00:00:00Z';
const NOW = Date.parse('2024-05-02T00:00:00Z');

function withTempDir(prefix: string, run: (dir: string) => void | Promise<void>) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  const finish = () => rmSync(dir, { recursive: true, force: true });
  try {
    const result = run(dir);
    if (result instanceof Promise) return result.finally(finish);
    finish();
  } catch (error) {
    finish();
    throw error;
  }
}

function makeOptionSet(overrides: Record<string, unknown> = {}) {
  return {
    schema: 'rig-create/interview-options@1',
    id: 'opt-wave-b',
    question: 'reference',
    stage: 'interview',
    drafted_by: 'agent',
    drafted_at: ISO,
    assembly: { rule: 'single' },
    asks: [
      {
        id: 'ask-one',
        prompt: 'Choose one',
        options: [
          { id: 'v1', kind: 'value', label: 'One', effect: 'E1', recommended: true, reason: 'Best', fragment: 'a' },
          { id: 'v2', kind: 'value', label: 'Two', effect: 'E2', recommended: false, fragment: 'b' },
          { id: 'other', kind: 'other', label: 'Other', effect: 'Custom', recommended: false },
          { id: 'auto', kind: 'auto', label: 'Auto', effect: 'Delegate', recommended: false },
        ],
      },
    ],
    ...overrides,
  };
}

test('validateSet refuses sparse arrays across asks, options, constraints, tuples, and concat fragments', () => {
  const base = makeOptionSet();
  expect(validateSet(base, 'reference', ['interview']).id).toBe('opt-wave-b');

  const sparseAsks = new Array(1);
  sparseAsks.push(base.asks[0]);
  expect(() => validateSet({ ...base, asks: sparseAsks }, 'reference', ['interview'])).toThrow('INTERVIEW_OPTIONS_INVALID');

  const sparseOptions = [...base.asks[0]!.options];
  delete sparseOptions[1];
  expect(() => validateSet({
    ...base,
    asks: [{ ...base.asks[0], options: sparseOptions }],
  }, 'reference', ['interview'])).toThrow('INTERVIEW_OPTIONS_INVALID');

  const sparseTuple = new Array(1);
  expect(() => validateSet({
    ...base,
    constraints: [{ asks: ['ask-one'], allowed: [sparseTuple] }],
  }, 'reference', ['interview'])).toThrow('INTERVIEW_OPTIONS_INVALID');

  const sparseNames = new Array(1);
  expect(() => validateSet({
    ...base,
    constraints: [{ asks: sparseNames, allowed: [['v1']] }],
  }, 'reference', ['interview'])).toThrow('INTERVIEW_OPTIONS_INVALID');

  const sparseAllowed = new Array(1);
  expect(() => validateSet({
    ...base,
    constraints: [{ asks: ['ask-one'], allowed: sparseAllowed }],
  }, 'reference', ['interview'])).toThrow('INTERVIEW_OPTIONS_INVALID');

  const sparseConstraints = new Array(1);
  expect(() => validateSet({ ...base, constraints: sparseConstraints }, 'reference', ['interview'])).toThrow('INTERVIEW_OPTIONS_INVALID');

  const sparseFragment = new Array(1);
  expect(() => validateSet({
    ...base,
    assembly: { rule: 'concat' },
    asks: [{
      ...base.asks[0],
      options: base.asks[0]!.options.map(opt => (opt.kind === 'value' ? { ...opt, fragment: sparseFragment } : opt)),
    }],
  }, 'reference', ['interview'])).toThrow('INTERVIEW_OPTIONS_INVALID');
});

test('validateSet checks own properties instead of inherited prototype fields', () => {
  const base = makeOptionSet();
  const inheritedFragment = Object.setPrototypeOf(
    { id: 'other', kind: 'other', label: 'Other', effect: 'Custom', recommended: false },
    { fragment: 'leaked' },
  );
  const withInheritedOnOther = {
    ...base,
    asks: [{
      ...base.asks[0],
      options: base.asks[0]!.options.map(opt => (opt.id === 'other' ? inheritedFragment : opt)),
    }],
  };
  expect(validateSet(withInheritedOnOther, 'reference', ['interview']).id).toBe('opt-wave-b');

  const inheritedOnValue = Object.setPrototypeOf(
    { id: 'v2', kind: 'value', label: 'Two', effect: 'E2', recommended: false },
    { fragment: 'leaked' },
  );
  const withMissingOwnFragment = {
    ...base,
    asks: [{
      ...base.asks[0],
      options: base.asks[0]!.options.map(opt => (opt.id === 'v2' ? inheritedOnValue : opt)),
    }],
  };
  expect(() => validateSet(withMissingOwnFragment, 'reference', ['interview'])).toThrow('INTERVIEW_OPTIONS_INVALID');

  const inheritedConstraints = Object.setPrototypeOf({ ...base }, { constraints: 'bad' });
  expect(validateSet(inheritedConstraints, 'reference', ['interview']).id).toBe('opt-wave-b');
});

test('partsDraftEditable handles non-object inputs and non-finite instants safely', () => {
  expect(partsDraftEditable(null as unknown as Record<string, unknown>, NOW)).toBe(false);
  expect(partsDraftEditable([] as unknown as Record<string, unknown>, NOW)).toBe(false);
  expect(partsDraftEditable({ stage: 'parts' }, -Infinity)).toBe(false);
  expect(partsDraftEditable({ stage: 'parts' }, Number.NaN)).toBe(false);
  expect(partsDraftEditable({ stage: 'parts' }, NOW)).toBe(true);
});

test('readProject refuses duplicate or path-escaping part names in bound parts manifests', () =>
  withTempDir('wave-b-parts-', root => {
    mkdirSync(join(root, 'parts-dir', 'parts'), { recursive: true });
    mkdirSync(join(root, 'evidence'), { recursive: true });
    const pngBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    const writeBound = (rel: string, content: string | Buffer) => {
      writeFileSync(join(root, rel), content);
      return { path: rel, sha256: digest(content) };
    };
    const evidence = writeBound('evidence/parts-review.json', '{}');
    const structure = writeBound('evidence/structure.json', '{}');
    const headPng = writeBound('parts-dir/parts/head.png', pngBytes);

    const runManifest = (partsList: unknown[]) => {
      const manifest = writeBound('parts-dir/parts.json', JSON.stringify({ parts: partsList }));
      const parts = { path: 'parts-dir', files: [manifest, headPng] };
      const setObj = {
        ...makeOptionSet({ question: 'bones', stage: 'rigging-interview' }),
        context: {
          kind: 'parts',
          accepted_parts: { signoff_at: ISO, evidence },
          structure,
          draft_id: 'd1',
          parts,
        },
      };
      const setRef = writeBound('evidence/set.json', JSON.stringify(setObj));
      writeFileSync(join(root, 'project.json'), JSON.stringify({
        schema: 'rig-create/project@0',
        signoffs: [{ stage: 'parts-review', checkpoint: null, by: 'owner', at: ISO, draft_id: 'd1', evidence, structure }],
        drafts: [{ id: 'd1', at: ISO, parts }],
        interview: {
          order: { spec: 'rig-create/stage-order@2', choices_adopted_at: ISO },
          waypoints: [{ id: 'bones', pending_options: setRef }],
        },
      }));
      return readProject(root, NOW);
    };

    expect(runManifest([{ name: 'head' }]).questions[0]?.images.map(img => img.name)).toEqual(['head']);
    expect(() => runManifest([{ name: 'head' }, { name: 'head' }])).toThrow('INTERVIEW_OPTIONS_STALE');
    expect(() => runManifest([{ name: '../head' }])).toThrow('INTERVIEW_OPTIONS_STALE');
    expect(() => runManifest([{ name: 'sub/head' }])).toThrow('INTERVIEW_OPTIONS_STALE');
  }));

test('checkHandoffFlags ignores inherited prototype properties', () => {
  const inheritedConfig = Object.create({ config: 'cfg.json', source: 'a.png' }) as Record<string, string>;
  expect(checkHandoffFlags(inheritedConfig)).toBeNull();
  const inheritedWithOwnSource = Object.setPrototypeOf({ source: 'a.png' }, { config: 'cfg.json', full: 'full' });
  expect(checkHandoffFlags(inheritedWithOwnSource)).toBe('--source: requires --config <path>');
  expect(checkHandoffFlags({ config: 'cfg.json', source: 'a.png', full: 'full' })).toBeNull();
});

test('parseHandoffDeclaration rejects non-string optional paths and non-plain containers', () => {
  expect(() => parseHandoffDeclaration(null)).toThrow(HandoffError);
  expect(() => parseHandoffDeclaration(['config.json'])).toThrow(HandoffError);
  expect(() => parseHandoffDeclaration({ config: 'cfg.json', parts: 42 })).toThrow('producer.parts');
  expect(parseHandoffDeclaration({ config: 'cfg.json', full: undefined })).toEqual({ config: 'cfg.json' });
});

test('handoff path checks reject DEL control bytes and symlinked requirements inside root', () =>
  withTempDir('wave-b-handoff-', async root => {
    writeFileSync(join(root, 'real-req.json'), '{}');
    writeFileSync(join(root, 'config.json'), JSON.stringify({ requirements: 'real-req.json' }));
    const ok = await resolveHandoff(root, { config: 'config.json' }, undefined);
    expect(ok.handoff?.record.config.path).toBe('config.json');

    await expect(resolveHandoff(root, { config: 'bad\x7fname.json' }, undefined))
      .rejects.toMatchObject({ code: 'HANDOFF_PATH_INVALID', field: 'producer.config' });

    writeFileSync(join(root, 'config.json'), JSON.stringify({ requirements: 'bad\x7freq.json' }));
    await expect(resolveHandoff(root, { config: 'config.json' }, undefined))
      .rejects.toMatchObject({ code: 'HANDOFF_PATH_INVALID', field: 'config requirements' });

    symlinkSync(join(root, 'real-req.json'), join(root, 'linked-req.json'));
    writeFileSync(join(root, 'config.json'), JSON.stringify({ requirements: 'linked-req.json' }));
    await expect(resolveHandoff(root, { config: 'config.json' }, undefined))
      .rejects.toMatchObject({ code: 'HANDOFF_PATH_INVALID', field: 'config requirements' });

    mkdirSync(join(root, 'sub'));
    writeFileSync(join(root, 'sub', 'config.json'), JSON.stringify({ requirements: '../real-req.json' }));
    await expect(resolveHandoff(root, { config: 'sub/config.json' }, undefined))
      .rejects.toMatchObject({ code: 'HANDOFF_PATH_INVALID', field: 'config requirements' });
  }));

test('readRegularBytes refuses symlinks and directories via O_NOFOLLOW and fstat', () =>
  withTempDir('wave-b-fd-', async root => {
    const file = join(root, 'data.json');
    const link = join(root, 'data-link.json');
    const dir = join(root, 'subdir');
    writeFileSync(file, '{"ok":true}');
    symlinkSync(file, link);
    mkdirSync(dir);

    expect((await readRegularBytes(file, 'data')).toString('utf8')).toBe('{"ok":true}');
    await expect(readRegularBytes(link, 'data-link'))
      .rejects.toMatchObject({ code: 'HANDOFF_SYMLINK_ESCAPE', field: 'data-link' });
    await expect(readRegularBytes(dir, 'subdir'))
      .rejects.toMatchObject({ code: 'HANDOFF_INPUT_INVALID', field: 'subdir' });
    await expect(readRegularBytes(join(root, 'absent.json'), 'absent'))
      .rejects.toMatchObject({ code: 'HANDOFF_INPUT_MISSING', field: 'absent' });
  }));
