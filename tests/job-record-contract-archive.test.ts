import { test } from 'bun:test';
import { runRecordBrowserPreflightSetupCheck } from './job-record-browser.ts';
import './job-record-contract-archive-reader.ts';

test('#588 browser packet preflight: shared archive reader fixture passes non-browser publish and retired-verb setup check with duplicate-free closureFiles', async () => {
  await runRecordBrowserPreflightSetupCheck();
});
