import {afterEach, expect, test} from 'bun:test';
import {Database} from 'bun:sqlite';
import {readFile, symlink, writeFile} from 'node:fs/promises';
import {join, sep} from 'node:path';
import {startJobHost} from '../src/job-host.ts';
import {baseOptions, createJobHostAttachFixtures, stateImage} from './helpers/job-host-attach.ts';

const {createFixture, hosts, cleanup} = createJobHostAttachFixtures();
afterEach(cleanup);

async function liveAttachment() {
  const fixture = await createFixture();
  const options = baseOptions(fixture);
  const owner = await startJobHost(options);
  hosts.push(owner);
  const expected = owner.attachment!;
  const attach = async (stateDir = options.stateDir, root = options.root) => {
    const handle = await startJobHost({...options, root, stateDir, reuseOnly: {expected}});
    hosts.push(handle);
    return handle.reused;
  };
  return {attach, expected, scratch: fixture.scratch};
}

test('strict attach checks the state directory entry even with a directory suffix', async () => {
  const {attach, expected, scratch} = await liveAttachment();
  const alias = join(scratch, 'state-link');
  await symlink(expected.binding.stateDir, alias, 'dir');
  const before = await stateImage(expected.binding.stateDir);
  for (const suffix of ['', sep, sep + '.']) {
    await expect(attach(alias + suffix)).rejects.toMatchObject({code: 'JOB_SOURCE_UNRETAINABLE'});
  }
  expect(await attach(expected.binding.stateDir + sep)).toBe(true);
  expect(await stateImage(expected.binding.stateDir)).toEqual(before);
});

test('strict attach checks the root directory entry even with a directory suffix', async () => {
  const {attach, expected, scratch} = await liveAttachment();
  const alias = join(scratch, 'root-link');
  await symlink(expected.binding.root, alias, 'dir');
  for (const suffix of ['', sep, sep + '.']) {
    await expect(attach(undefined, alias + suffix)).rejects.toMatchObject({code: 'JOB_ROOT_REPLACED'});
  }
  expect(await attach(undefined, expected.binding.root + sep)).toBe(true);
});

test('a malformed descriptor seed is a record read failure, never a null vs null mismatch', async () => {
  const {attach, expected} = await liveAttachment();
  const path = join(expected.binding.stateDir, 'job-ui', expected.jobId + '.json');
  const record = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
  await writeFile(path, JSON.stringify({...record, seeded: {seed: 'invalid'}}));
  await expect(attach()).rejects.toMatchObject({code: 'JOB_HOST_ATTACH_REFUSED', reason: 'read', phase: 'record'});
});

test('a malformed stored seed cannot escape as a non-string mismatch field', async () => {
  const {attach, expected} = await liveAttachment();
  const db = new Database(join(expected.binding.stateDir, 'jobs.sqlite'));
  try {
    db.query("UPDATE jobs SET document=json_set(document,'$.seededIdentity',123) WHERE job_id=?").run(expected.jobId);
  } finally { db.close(); }
  const before = await stateImage(expected.binding.stateDir);
  await expect(attach()).rejects.toMatchObject({code: 'JOB_HOST_ATTACH_REFUSED', reason: 'read', phase: 'state'});
  expect(await stateImage(expected.binding.stateDir)).toEqual(before);
});

test('a refused final probe leaves the owner available and the existing state unchanged', async () => {
  const {attach, expected} = await liveAttachment();
  const path = join(expected.binding.stateDir, 'job-ui', expected.jobId + '.json');
  const bytes = await readFile(path, 'utf8');
  // Same inode and JSON values, different bytes from the listener's published descriptor.
  await writeFile(path, bytes + ' ');
  const before = await stateImage(expected.binding.stateDir);
  await expect(attach()).rejects.toMatchObject({code: 'JOB_HOST_ATTACH_REFUSED', reason: 'replaced', phase: 'acceptance'});
  expect(await stateImage(expected.binding.stateDir)).toEqual(before);
  await writeFile(path, bytes);
  expect(await attach()).toBe(true);
});
