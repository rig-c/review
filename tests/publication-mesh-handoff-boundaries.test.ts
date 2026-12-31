import {expect, test} from 'bun:test';
import {parseHandoffDeclaration} from '../src/handoff.ts';
import {meshEditDigest, parseMeshEdits} from '../src/job-api.ts';
import type {JobMeshEditValue} from '../src/job-contract.ts';
import {openUrl} from '../src/open.ts';
import {instanceAccess} from '../web/instance-access.ts';
import {jobFixture} from './helpers/job-api-fixture.ts';
import {useTemporaryReviewState} from './helpers/temporary-review-state.ts';

useTemporaryReviewState();

const shadows = ['constructor', '__proto__', 'toString'];

test('first display requires a live publication and the exact published source hash', async () => {
  const f = await jobFixture();
  try {
    const pending = {publicationId: 'future', pageId: 'page', sourceHash: '0'.repeat(64)};
    const ack = (input: typeof pending) => f.session.ackDisplayed(input);
    expect(() => ack(pending)).toThrow('JOB_DISPLAY_MISMATCH');
    const {publicationId, source} = await f.publish();
    const current = {...pending, publicationId, sourceHash: source.sourceHash};
    expect(() => ack({...current, sourceHash: pending.sourceHash})).toThrow('JOB_DISPLAY_MISMATCH');
    expect(ack(current)).toMatchObject({publicationId, pageId: 'page'});
  } finally { await f.close(); }
});

test('display metadata rejects shadow fields while permitting a valid page named constructor', async () => {
  const f = await jobFixture();
  try {
    const {publicationId, source} = await f.publish();
    const input = {publicationId, sourceHash: source.sourceHash, pageId: 'constructor'};
    for (const key of shadows) {
      expect(() => f.session.ackDisplayed({...input, [key]: true})).toThrow('JOB_REQUEST_INVALID');
      expect(f.session.ackDisplayed(input).displayedNonce).toMatch(/^[a-f0-9]{64}$/);
    }
  } finally { await f.close(); }
});

const edit: JobMeshEditValue = {
  slot: 'mesh', skin: 'default', attachment: 'triangle', basis: 'setup',
  source: {vertexCount: 3, triangleCount: 1, hullLength: 3, hash: 'a'.repeat(64),
    frame: {width: 8, height: 8}, positions: [[0, 0], [4, 0], [0, 4]]},
  ops: [{op: 'move', v: 0, from: [0, 0], to: [1, 1]}],
};
const seal = (value: JobMeshEditValue) => ({edit: value, sha256: meshEditDigest(value)});

test('an edit cannot reuse the seal for another attachment', () => {
  const changed = {...edit, attachment: 'other'};
  expect(() => parseMeshEdits([{...seal(edit), edit: changed}])).toThrow('JOB_ACT_INVALID');
  expect(parseMeshEdits([seal(changed)])).toEqual([seal(changed)]);
});

test('recomputing the digest cannot authorize shadow keys in mesh source metadata', () => {
  for (const key of shadows) {
    const changed = {...edit, source: {...edit.source, [key]: 1}};
    expect(() => parseMeshEdits([seal(changed)])).toThrow('JOB_ACT_INVALID');
    expect(parseMeshEdits([seal(edit)])).toEqual([seal(edit)]);
  }
});

test('zero-width attested frames fail at the positive width boundary', () => {
  const frame = (width: number) => seal({...edit, source: {...edit.source, frame: {width, height: 8}}});
  expect(() => parseMeshEdits([frame(0)])).toThrow('JOB_ACT_INVALID');
  expect(parseMeshEdits([frame(8)])).toEqual([frame(8)]);
});

test('producer handoff accepts a literal config but refuses extra own keys', () => {
  const valid = {config: 'config.json'};
  for (const key of shadows) {
    expect(() => parseHandoffDeclaration({...valid, [key]: 'other.json'})).toThrow('HANDOFF_PATH_INVALID');
    expect(parseHandoffDeclaration(valid)).toEqual(valid);
  }
});

const record = {origin: 'http://127.0.0.1:4318', key: 'b'.repeat(64),
  contentHash: 'c'.repeat(64), capability: 'd'.repeat(64)};

test('managed handoff rejects malformed instance segments before taking a capability', () => {
  const href = openUrl(record, record.origin);
  for (const key of [...shadows, record.key.slice(1)]) {
    expect(() => instanceAccess(href.replace(record.key, key), null, () => {})).toThrow('Instance path invalid');
    expect(instanceAccess(href, null, () => {}).capability).toBe(record.capability);
  }
});

test('a short fragment cannot seed saved state and a valid fragment restores only its instance', () => {
  const slots = new Map<string, string>();
  const storage = {getItem: (k: string) => slots.get(k) ?? null, setItem: (k: string, v: string) => {slots.set(k, v);}};
  let stripped = '';
  const open = (href: string) => instanceAccess(href, storage, url => {stripped = url;});
  expect(open(openUrl({...record, capability: record.capability.slice(1)})).capability).toBeNull();
  expect(slots.size).toBe(0);
  expect(open(openUrl(record)).capability).toBe(record.capability);
  expect(new URL(stripped).hash).toBe('');
  expect(open(stripped.replace(record.key, 'e'.repeat(64))).capability).toBeNull();
  expect(open(stripped).capability).toBe(record.capability);
});
