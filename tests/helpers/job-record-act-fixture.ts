import { afterEach } from 'bun:test';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type PendingAskV3, type RecordSubject } from '../../src/job-contract.ts';

export function useRecordActTempDirs() {
  const tempDirs: string[] = [];

  function makeTempDir(prefix: string): string {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      rmSync(dir, { recursive: true, force: true });
    }
  });
  return makeTempDir;
}

export function buildPendingRecordAsk(
  publicationId: string,
  askId: string,
  subject: RecordSubject,
  source: PendingAskV3['source'],
  status: PendingAskV3['status'] = 'pending',
): PendingAskV3 {
  return {
    askId,
    publicationId,
    subject,
    status,
    source,
  };
}
