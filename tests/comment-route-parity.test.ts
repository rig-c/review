import {expect, test} from 'bun:test';
import {mkdtemp, realpath, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {json, type Row} from './comment-route-parity-wire.ts';
import {localLanes} from './comment-route-parity-local.ts';
import {jobLane} from './comment-route-parity-job.ts';

test('#1363 3F comment writer routes preserve native HTTP and persisted bytes', async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'review-comment-parity-'));
  const rows: Row[] = [];
  try {
    await localLanes(rows, root);
    await jobLane(rows, root);
    expect(new Set(rows.map(row => row.label)).size).toBe(rows.length);
    const receipt = process.env.REVIEW_COMMENT_ROUTE_PARITY_RECEIPT;
    if (receipt) await writeFile(receipt, rows.map(row => json(row)).join('\n') + '\n', {flag: 'wx', mode: 0o600});
    console.log('comment route parity: ' + rows.length + ' HTTP cases');
  } finally {await rm(root, {recursive: true, force: true});}
}, 55_000);
