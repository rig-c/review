/** Ordinary Nova browser proof, or an interactive loopback fixture with --serve. */
import {resolve} from 'node:path';
import {type BrowserMode, createFixture} from './helpers/mesh-act-fixture.ts';
import {runBrowser} from './helpers/mesh-act-scenario.ts';

const serving = Bun.argv.includes('--serve');
if (Bun.argv.includes('--gate')) throw new Error('--gate has been removed. This fixture uses the production writer.');
const outputIndex = Bun.argv.indexOf('--out');
const output = resolve(outputIndex < 0 ? 'artifacts/job-mesh-act-952' : Bun.argv[outputIndex + 1]!);

if (serving) {
  const fixture = await createFixture('chest-only');
  let stop!: () => void;
  const stopped = new Promise<void>(resolve => { stop = resolve; });
  process.on('SIGINT', stop);
  try {
    console.log('EN ' + fixture.owner('en'));
    console.log('KO ' + fixture.owner('ko'));
    await stopped;
  } finally {
    try { await fixture.close(); } finally { process.off('SIGINT', stop); }
  }
} else {
  const modesIndex = Bun.argv.indexOf('--modes');
  const requestedModes = modesIndex >= 0 ? Bun.argv[modesIndex + 1]!.split(',') as BrowserMode[] :
    ['mesh-only', 'with-comment', 'no-mesh', 'stale-draft', 'chest-only', 'chest-optional', 'chest-readonly'] as const;
  for (const language of ['en', 'ko'] as const) {
    for (const mode of requestedModes) {
      await runBrowser(output, language, mode);
    }
  }
}
