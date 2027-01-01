import {Database} from 'bun:sqlite';
import {expect, test} from 'bun:test';
import {symlink, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {JobStore} from '../src/job-store.ts';
import {readPreviousBuildFile} from '../src/manifest.ts';
import {bindDomI18n, getLanguagePreference, getLinkLanguage, setLanguagePreference, setLinkLanguage, tr, unbindDomI18n} from '../web/i18n.ts';
import {createViewControls, inspectionViewSwitch} from '../web/view-controls.ts';
import {makeTestDoc} from './helpers/i18n-dom.ts';
import {lifecycleFixture, sha256} from './helpers/server-lifecycle.ts';

const {makeTempRoot} = lifecycleFixture();

test('read-only job storage accepts the same private database and rejects symlinks and sidecars', async () => {
  const root = await makeTempRoot(), directory = join(root, 'state');
  const writer = new JobStore(directory);
  const initial = writer.open('sample', () => ({step: 1}));
  writer.close();
  const open = (path: string) => new JobStore(path, {readonly: true});
  const reader = open(directory);
  try {
    expect(reader.isReadonly).toBe(true);
    expect(reader.get(initial.jobId)).toEqual(initial);
  } finally { reader.close(); }
  const alias = join(root, 'alias');
  await symlink(directory, alias);
  expect(() => open(alias)).toThrow('Private job storage could not be opened');
  await writeFile(join(directory, 'jobs.sqlite-journal'), '');
  expect(() => open(directory)).toThrow('Private job storage could not be opened');
});

test('a stored JSON exponent cannot overflow into a nonfinite job value on read', async () => {
  const store = new JobStore<{samples: number[]}>(await makeTempRoot());
  try {
    const {jobId} = store.open('sample', () => ({samples: [Number.MAX_VALUE, -1]}));
    expect(store.get(jobId).data.samples).toEqual([Number.MAX_VALUE, -1]);
    const db = new Database(join(store.root, 'jobs.sqlite'));
    try {
      db.query('UPDATE jobs SET document=? WHERE job_id=?').run('{"samples":[1e400]}', jobId);
    } finally { db.close(); }
    expect(() => store.get(jobId)).toThrow('Stored job state is invalid');
  } finally { store.close(); }
});

test('previous asset reads require a nonnegative whole count of bytes already consumed', async () => {
  const root = await makeTempRoot();
  const file = {path: 'tile.png', sha256: sha256('tile')};
  await writeFile(join(root, file.path), 'tile');
  expect(readPreviousBuildFile(root, file, 0).toString()).toBe('tile');
  for (const count of [-1, -Infinity, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    expect(() => readPreviousBuildFile(root, file, count)).toThrow('JOB_PREVIOUS_BUILD_INVALID');
  }
});

test('Korean view refresh preserves the raw refusal and skips repeated accessibility writes', () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const observer = Object.getOwnPropertyDescriptor(globalThis, 'MutationObserver');
  const preference = getLanguagePreference(), link = getLinkLanguage();
  const {doc} = makeTestDoc();
  Object.defineProperty(globalThis, 'document', {configurable: true, value: doc});
  try {
    // Enable synchronous translation at write time without relying on an earlier suite.
    Object.defineProperty(globalThis, 'MutationObserver', {configurable: true, value: class {
      observe() {}
      disconnect() {}
    }});
    setLinkLanguage(null);
    setLanguagePreference('ko');
    bindDomI18n(document);
    const reason = 'REFERENCE_ABSENT: not supplied';
    expect(tr(reason)).not.toBe(reason);
    const controls = createViewControls({layout: 'rigStep1', viewSwitch: inspectionViewSwitch(undefined, true)});
    const buttons = [...controls.viewSwitch.querySelectorAll('button')];
    const difference = buttons.find(button => button.dataset.view === 'difference')!;
    controls.setMode('rig');
    controls.setDisabled('difference', reason);
    expect(difference.getAttribute('aria-description')).toBe(reason);
    expect(difference.title).toBe(reason);
    const writes: string[] = [];
    const write = difference.setAttribute.bind(difference);
    difference.setAttribute = (name, value) => {
      writes.push(name);
      write(name, value);
    };
    controls.setMode('rig');
    controls.setDisabled('difference', reason);
    expect(writes).toEqual([]);
    expect(difference.getAttribute('aria-description')).toBe(reason);
    controls.setDisabled('difference', null);
    controls.setMode('difference');
    expect(difference.getAttribute('aria-description')).toBeNull();
    expect(difference.getAttribute('aria-pressed')).toBe('true');
  } finally {
    unbindDomI18n();
    if (observer) Object.defineProperty(globalThis, 'MutationObserver', observer);
    else Reflect.deleteProperty(globalThis, 'MutationObserver');
    setLinkLanguage(link);
    setLanguagePreference(preference);
    if (previous) Object.defineProperty(globalThis, 'document', previous);
    else Reflect.deleteProperty(globalThis, 'document');
  }
});
